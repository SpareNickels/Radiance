# Checks the whole repository: lint, types, tests, security audits and a warning-free build. The same script runs locally and in CI.
#
#   .\eng\check.ps1          # check everything; exits 1 if anything needs attention (this is what CI runs)
#   .\eng\check.ps1 -Fix     # first let the tools fix what they can (eslint --fix), then check
#   .\eng\check.ps1 -SkipUi  # only the .NET side (or -SkipDotnet for only the UI)
#
# Every step runs even if an earlier one fails, so one run shows everything that needs fixing.
param(
    [switch]$Fix,
    [switch]$SkipUi,
    [switch]$SkipDotnet
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$ui = Join-Path $root 'src\radiance-ui'
$results = [System.Collections.Generic.List[object]]::new()

function Step([string]$Name, [scriptblock]$Body) {
    Write-Host "`n=== $Name" -ForegroundColor Cyan
    $global:LASTEXITCODE = 0
    try { & $Body; $ok = ($LASTEXITCODE -eq 0) } catch { Write-Host $_.Exception.Message -ForegroundColor Red; $ok = $false }
    $results.Add([pscustomobject]@{ Step = $Name; Ok = $ok })
}

# ── Repository ────────────────────────────────────────────────────────────────
Step 'Changelog: newest entry has the expected heading' {
    $text = [System.IO.File]::ReadAllText((Join-Path $ui 'src\content\changelog.md'), [System.Text.Encoding]::UTF8)
    $first = [regex]::Match($text, '(?m)^## .*$').Value.TrimEnd("`r")  # a Windows checkout has CRLF line endings
    if ($first -notmatch "^## v\d+\.\d+\.\d+ - \w+ \d{1,2}, \d{4}`$") { Write-Host "Unexpected heading: '$first' (see docs/dev/changelog-format.md)"; $global:LASTEXITCODE = 1 }
}

Step 'Versions: the Velopack library and the vpk tool match' {
    $lib = [regex]::Match((Get-Content (Join-Path $root 'src\Radiance.Tray\Radiance.Tray.csproj') -Raw), 'Include="Velopack" Version="([^"]+)"').Groups[1].Value
    $tool = (Get-Content (Join-Path $root 'dotnet-tools.json') -Raw | ConvertFrom-Json).tools.vpk.version
    if ($lib -ne $tool) { Write-Host "Velopack is $lib but vpk is $tool."; $global:LASTEXITCODE = 1 }
}

# ── UI ────────────────────────────────────────────────────────────────────────
if (-not $SkipUi) {
    Push-Location $ui
    try {
        if (-not (Test-Path node_modules)) { Step 'UI: npm ci' { npm ci } }
        if ($Fix) { Step 'UI: eslint --fix' { npx eslint . --fix } }
        Step 'UI: lint' { npm run lint }
        Step 'UI: type check' { npm run typecheck }
        Step 'UI: tests' { npm test }
        Step 'UI: npm audit (production packages, high and above)' { npm audit --omit=dev --audit-level=high }
    } finally { Pop-Location }
}

# ── .NET ──────────────────────────────────────────────────────────────────────
if (-not $SkipDotnet) {
    Push-Location $root
    try {
        # One build node (-m:1): the server and the tests copy the same Data file, and in parallel the copies can collide.
        # Release output, so a running dev server (which locks bin\Debug) does not get in the way.
        # MSB3026 only says a locked file will be retried (a virus scan on a CI machine will do it). If every retry fails,
        # that is MSB3027, which is still an error.
        Step '.NET: build with warnings as errors' { dotnet build Radiance.sln -c Release -p:SkipFrontend=true -warnaserror -warnNotAsError:MSB3026 --nologo -v q -m:1 }
        Step '.NET: tests' { dotnet test tests/Radiance.Tests -c Release --no-build -p:SkipFrontend=true --nologo }
        Step '.NET: vulnerable packages' {
            $out = dotnet list Radiance.sln package --vulnerable --include-transitive | Out-String
            Write-Host $out
            if ($out -match 'has the following vulnerable packages') { $global:LASTEXITCODE = 1 }
        }
    } finally { Pop-Location }
}

Write-Host "`n=== Summary" -ForegroundColor Cyan
foreach ($r in $results) { Write-Host ('{0}  {1}' -f $(if ($r.Ok) { 'ok  ' } else { 'FAIL' }), $r.Step) -ForegroundColor $(if ($r.Ok) { 'Green' } else { 'Red' }) }
$bad = @($results | Where-Object { -not $_.Ok }).Count
if ($bad) { Write-Host "`n$bad step(s) need attention$(if (-not $Fix) { ' (try -Fix first)' })." -ForegroundColor Red; exit 1 }
Write-Host "`nAll checks passed." -ForegroundColor Green
