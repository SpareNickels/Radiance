# Builds the Windows installer and update packages with Velopack. Same script for a local build and for CI.
#
#   .\eng\pack.ps1                  # a DEV build: the version in progress (top of the changelog) + "-dev.<timestamp>"
#   .\eng\pack.ps1 -Release         # the real thing, version taken from the latest v* git tag (v0.10.0 -> 0.10.0)
#   .\eng\pack.ps1 -Version 0.10.1  # an explicit version (semver)
#   .\eng\pack.ps1 -Feed C:\RadianceFeed   # build straight into an update feed folder (see below)
#   .\eng\pack.ps1 -SkipFrontend    # reuse the UI already built into src\Radiance.Server\wwwroot
#
# Dev builds never need a tag or a version bump: "0.10.0-dev.2026..." sorts below the real 0.10.0 and above every earlier
# release, so a test install updates to the release when it ships. Each dev build is newer than the last, so updates between them work.
# -Feed is how you push a build to your own PC: point Radiance's update source (the RADIANCE_UPDATE_SOURCE environment variable)
# at the same folder, and the installed copy offers the new build. Building INTO the folder matters: Velopack makes small delta
# updates from the earlier versions it finds there, so keep them. Works for dev and release versions alike.
# Output: the -Feed folder if given, else artifacts\dev\ for dev builds, artifacts\releases\ for releases (Radiance-win-Setup.exe, the update packages and feed files).
# To keep deltas small between releases, run it with the previous release's files still in artifacts\releases.
param(
    [string]$Version,
    [switch]$Release,
    [string]$Feed,
    [string]$Channel = 'win',
    [switch]$SkipFrontend
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
$utf8 = New-Object System.Text.UTF8Encoding($false)
$changelog = [System.IO.File]::ReadAllText((Join-Path $root 'src\radiance-ui\src\content\changelog.md'), $utf8)

if (-not $Version) {
    if ($Release) {
        $tag = (git describe --tags --abbrev=0 --match 'v*' 2>$null)
        if (-not $tag) { throw 'No v* tag found. Tag the release first (git tag v0.10.0), or pass -Version.' }
        $Version = $tag.TrimStart('v')
    } else {
        $m = [regex]::Match($changelog, '(?m)^##\s+v(\d+\.\d+\.\d+)')
        if (-not $m.Success) { throw 'No version heading found at the top of the changelog.' }
        $tagged = git rev-parse -q --verify "refs/tags/v$($m.Groups[1].Value)^{commit}" 2>$null   # nothing (not an error) while the version has no tag yet
        if ($tagged -and $tagged -eq (git rev-parse HEAD)) { throw "v$($m.Groups[1].Value) is released and this is that commit. Add the next version's heading to the changelog first." }
        if ($tagged) { Write-Warning "Tag v$($m.Groups[1].Value) exists but HEAD has moved past it; treating $($m.Groups[1].Value) as still in progress." }
        $Version = '{0}-dev.{1}' -f $m.Groups[1].Value, [DateTime]::UtcNow.ToString('yyyyMMddHHmmss')
    }
}
$dev = $Version.Contains('-')
Write-Host "Packing Radiance $Version ($Channel)$(if ($dev) { ' [dev build]' })" -ForegroundColor Cyan

$publish = Join-Path $root 'artifacts\publish'
$releases = if ($Feed) { [System.IO.Path]::GetFullPath($Feed) } else { Join-Path $root $(if ($dev) { 'artifacts\dev' } else { 'artifacts\releases' }) }
if (Test-Path $publish) { Remove-Item $publish -Recurse -Force }
New-Item -ItemType Directory -Force $publish, $releases | Out-Null

# Build the UI first (Vite writes into src\Radiance.Server\wwwroot), so the publish below sees the finished files.
if (-not $SkipFrontend) {
    Push-Location (Join-Path $root 'src\radiance-ui')
    try {
        if (-not (Test-Path 'node_modules')) { npm ci; if ($LASTEXITCODE) { throw 'npm ci failed.' } }
        npm run build; if ($LASTEXITCODE) { throw 'UI build failed.' }
    } finally { Pop-Location }
}

# The server and the tray go into one folder: the same .NET runtime then serves both, so it is shipped once.
$common = @('-c', 'Release', '-r', 'win-x64', '--self-contained', '-o', $publish, "-p:Version=$Version", '-p:DebugType=None', '-p:DebugSymbols=false')
dotnet publish src\Radiance.Server @common '-p:SkipFrontend=true'; if ($LASTEXITCODE) { throw 'Server publish failed.' }
dotnet publish src\Radiance.Tray @common; if ($LASTEXITCODE) { throw 'Tray publish failed.' }

# License texts travel with the app (Apache 2.0 for Radiance, plus the notices third-party licenses require).
$lic = Join-Path $publish 'licenses'
New-Item -ItemType Directory -Force $lic | Out-Null
Copy-Item (Join-Path $root 'LICENSE'), (Join-Path $root 'NOTICE'), (Join-Path $root 'THIRD-PARTY-NOTICES.md') $lic
Copy-Item (Join-Path $root 'eng\licenses\*') $lic

# The newest changelog entry becomes the release notes shown in the update dialog.
$notes = Join-Path $root 'artifacts\release-notes.md'
$first = [regex]::Match($changelog, '(?ms)^## .*?(?=^## |\z)').Value.Trim()
[System.IO.File]::WriteAllText($notes, $first, $utf8)

dotnet tool restore | Out-Null
dotnet vpk pack `
    --packId Radiance --packVersion $Version --packTitle 'Radiance' --packAuthors 'SpareNickels' `
    --runtime win-x64 --packDir $publish --mainExe Radiance.exe --icon (Join-Path $root 'src\Radiance.Tray\Radiance.ico') `
    --outputDir $releases --channel $Channel --releaseNotes $notes
if ($LASTEXITCODE) { throw 'vpk pack failed.' }

Write-Host "`nDone. Files in $releases" -ForegroundColor Green
Get-ChildItem $releases | ForEach-Object { '{0,10:N1} MB  {1}' -f ($_.Length / 1MB), $_.Name }
