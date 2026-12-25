# Rebuilds the FT8/FT4 decoder (WebAssembly) and copies it into the UI.
#   eng\ft8wasm\build.ps1
# Needs: git and Docker. The compiler runs in a pinned emscripten image, so nothing is installed here.
# To upgrade, change the two pins below, rebuild, and run tests\ft8wasm.mjs (see README.md).
$ErrorActionPreference = 'Stop'
$Ft8LibRepo   = 'https://github.com/kgoba/ft8_lib.git'
$Ft8LibCommit = '9fec6ca39886edbf96f4f5e71edc76da5074e871'   # pinned: ft8_lib's FT4/FT8 codec (MIT)
$EmsdkImage   = 'emscripten/emsdk:4.0.10'                     # pinned compiler

$here = $PSScriptRoot
$src  = Join-Path $here '.cache\ft8_lib'
if (-not (Test-Path $src)) { git clone $Ft8LibRepo $src; if ($LASTEXITCODE) { throw 'git clone failed' } }
git -C $src fetch --quiet origin 2>$null
git -C $src checkout --quiet $Ft8LibCommit
if ($LASTEXITCODE) { throw "could not check out $Ft8LibCommit" }

Remove-Item -Recurse -Force (Join-Path $here 'out') -ErrorAction SilentlyContinue
docker run --rm -v "${here}:/work" $EmsdkImage sh /work/build.sh
if ($LASTEXITCODE) { throw 'emscripten build failed' }

$dest = Join-Path $here '..\..\src\radiance-ui\src\backends\ft8\wasm'
New-Item -ItemType Directory -Force $dest | Out-Null
Copy-Item (Join-Path $here 'out\ft8x.js'), (Join-Path $here 'out\ft8x.wasm') $dest -Force
Write-Host "Done: $((Resolve-Path $dest).Path)"
