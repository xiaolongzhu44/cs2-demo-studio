<#
.SYNOPSIS
    Builds standalone Windows executable dist\CS2DemoStudio.exe for CS2 Demo Studio (FragClip Studio).
.DESCRIPTION
    1. Verifies frontend/dist exists (builds via npm run build if requested or missing).
    2. Verifies Python virtual environment (.venv) and PyInstaller availability.
    3. Cleans previous build/dist artifacts and runs PyInstaller with CS2DemoStudio.spec.
    4. Reports output executable path and size.
#>
param(
    [switch]$SkipFrontendBuild,
    [switch]$Clean
)

$ErrorActionPreference = "Stop"

$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$FrontendDir = Join-Path $ProjectRoot "frontend"
$FrontendDist = Join-Path $FrontendDir "dist"
$VenvPython = Join-Path $ProjectRoot ".venv\Scripts\python.exe"
$SpecFile = Join-Path $ProjectRoot "CS2DemoStudio.spec"
$DistExe = Join-Path $ProjectRoot "dist\CS2DemoStudio.exe"

Write-Host "=== CS2 Demo Studio (FragClip Studio) Windows Packager ===" -ForegroundColor Cyan
Write-Host "Project root: $ProjectRoot"

# 1. Frontend build check
if (-not $SkipFrontendBuild -or -not (Test-Path (Join-Path $FrontendDist "index.html"))) {
    if (-not (Test-Path $FrontendDir)) {
        throw "Frontend directory not found: $FrontendDir"
    }
    Write-Host "`n[1/4] Building frontend (Vite + React)..." -ForegroundColor Yellow
    Push-Location $FrontendDir
    try {
        if (-not (Test-Path (Join-Path $FrontendDir "node_modules"))) {
            npm install
            if ($LASTEXITCODE -ne 0) { throw "npm install failed with exit code $LASTEXITCODE" }
        }
        npm run build
        if ($LASTEXITCODE -ne 0) { throw "npm run build failed with exit code $LASTEXITCODE" }
    }
    finally {
        Pop-Location
    }
} else {
    Write-Host "`n[1/4] Skipping frontend build (using existing frontend/dist)." -ForegroundColor Yellow
}

if (-not (Test-Path (Join-Path $FrontendDist "index.html"))) {
    throw "frontend/dist/index.html is missing after build!"
}

# 2. Verify Python venv & PyInstaller
Write-Host "`n[2/4] Verifying Python environment..." -ForegroundColor Yellow
if (-not (Test-Path $VenvPython)) {
    throw "Project venv Python not found at $VenvPython"
}

Push-Location $ProjectRoot
try {
    & $VenvPython -c "import backend.app, demoparser2, webview, PyInstaller; print('Core imports OK')"
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to import core runtime/packaging modules from $VenvPython"
    }
}
finally {
    Pop-Location
}

# 3. Clean stale artifacts if requested
if ($Clean) {
    Write-Host "`n[3/4] Cleaning previous build/ and dist/ directories..." -ForegroundColor Yellow
    foreach ($dir in @((Join-Path $ProjectRoot "build"), (Join-Path $ProjectRoot "dist"))) {
        if (Test-Path $dir) {
            Remove-Item -Path $dir -Recurse -Force
        }
    }
} else {
    Write-Host "`n[3/4] Preparing PyInstaller build..." -ForegroundColor Yellow
}

# 4. Run PyInstaller
Write-Host "`n[4/4] Running PyInstaller with CS2DemoStudio.spec..." -ForegroundColor Yellow
Push-Location $ProjectRoot
try {
    & $VenvPython -m PyInstaller --noconfirm --clean $SpecFile
    if ($LASTEXITCODE -ne 0) {
        throw "PyInstaller failed with exit code $LASTEXITCODE"
    }
}
finally {
    Pop-Location
}

if (-not (Test-Path $DistExe)) {
    throw "Expected executable not found at $DistExe"
}

$exeInfo = Get-Item $DistExe
$sizeMB = [math]::Round($exeInfo.Length / 1MB, 2)
Write-Host "`n=== BUILD SUCCEEDED ===" -ForegroundColor Green
Write-Host "Executable : $($exeInfo.FullName)"
Write-Host "Size       : $sizeMB MB ($($exeInfo.Length) bytes)"
Write-Host "Timestamp  : $($exeInfo.LastWriteTime)"
