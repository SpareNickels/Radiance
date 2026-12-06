# Runs Radiance the way it's served to other people (e.g. via the Cloudflare tunnel):
#   - Production environment: serves the BUILT UI from Radiance.Server\wwwroot (no Vite, no HMR proxy)
#   - its own port (default 4410), so dev can keep using :4400 / :4401 at the same time
# Usage:  .\run-prod.ps1                 # rebuild the UI, then run
#         .\run-prod.ps1 -SkipBuild      # reuse the existing wwwroot build
#         .\run-prod.ps1 -Port 4420
param(
    [int]$Port = 4410,
    [switch]$SkipBuild
)

$ui = Join-Path $PSScriptRoot 'radiance-ui'

if (-not $SkipBuild) {
    Push-Location $ui
    try {
        if (-not (Test-Path 'node_modules')) { npm ci; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE } }
        npm run build          # Vite writes into Radiance.Server\wwwroot
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    } finally { Pop-Location }
}

$env:ASPNETCORE_ENVIRONMENT = 'Production'
dotnet run --project (Join-Path $PSScriptRoot 'Radiance.Server') -c Release --no-launch-profile --urls "http://localhost:$Port"
