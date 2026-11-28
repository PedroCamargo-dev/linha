#!/usr/bin/env bash
# Build the Linha Demucs sidecar and place it in resources/linha-sep/.
# Used locally and by GitHub Actions (Linux). Requires Python 3.9+.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PYTHON="${PYTHON:-python3}"

echo "==> Creating isolated build venv"
"$PYTHON" -m venv .sidecar-venv
# shellcheck disable=SC1091
source .sidecar-venv/bin/activate

echo "==> Installing torch (CPU) + demucs"
pip install --upgrade pip
pip install --index-url https://download.pytorch.org/whl/cpu torch==2.4.1 torchaudio==2.4.1
pip install -r python/requirements-sidecar.txt pyinstaller

echo "==> Building sidecar with PyInstaller"
# Keep PyInstaller out of dist/ (that dir is Vite's frontend build).
pyinstaller --clean --noconfirm \
  --distpath build/sidecar-dist \
  --workpath build/sidecar-work \
  python/linha-sep.spec

echo "==> Installing sidecar into resources/linha-sep/"
rm -rf resources/linha-sep
mkdir -p resources/linha-sep
SRC="build/sidecar-dist/linha-sep"
if [ ! -d "$SRC" ]; then
  echo "ERROR: sidecar onedir not found at $SRC" >&2
  exit 1
fi
cp -r "$SRC"/. resources/linha-sep/
chmod +x resources/linha-sep/linha-sep

echo "==> Done:"
du -sh resources/linha-sep