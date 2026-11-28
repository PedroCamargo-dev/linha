# Build the Linha Demucs sidecar on Windows and place it in resources/linha-sep/.
# Used locally and by GitHub Actions (windows-latest). Requires Python 3.9+.
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $Root

$Python = if ($env:PYTHON) { $env:PYTHON } else { "python" }

Write-Host "==> Creating isolated build venv"
& $Python -m venv .sidecar-venv
& .\.sidecar-venv\Scripts\Activate.ps1

Write-Host "==> Installing torch (CPU) + demucs"
python -m pip install --upgrade pip
python -m pip install --index-url https://download.pytorch.org/whl/cpu torch==2.4.1 torchaudio==2.4.1
python -m pip install -r python/requirements-sidecar.txt pyinstaller

Write-Host "==> Building sidecar with PyInstaller"
# Keep PyInstaller out of dist\ (that dir is Vite's frontend build).
pyinstaller --clean --noconfirm --distpath build\sidecar-dist --workpath build\sidecar-work python/linha-sep.spec

Write-Host "==> Installing sidecar into resources/linha-sep/"
$Src = "build\sidecar-dist\linha-sep"
if (-not (Test-Path $Src)) {
  Write-Error "sidecar onedir not found at $Src"
  exit 1
}
if (Test-Path resources\linha-sep) { Remove-Item -Recurse -Force resources\linha-sep }
New-Item -ItemType Directory -Force -Path resources\linha-sep | Out-Null
Copy-Item "$Src\*" resources\linha-sep\ -Recurse -Force

Write-Host "==> Done"
Get-ChildItem resources\linha-sep\ | Select-Object -First 10