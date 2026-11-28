# -*- mode: python ; coding: utf-8 -*-
# PyInstaller spec for the Linha Demucs sidecar (ONEDIR build).
#
# Onedir is intentional: torch is ~400MB and onefile would re-extract it on
# every launch, blowing past the app's 25s engine probe and making the first
# separation feel frozen. Onedir starts in a few seconds.
#
# Build (from python/):
#   pyinstaller --clean --noconfirm --distpath build/sidecar-dist \
#       --workpath build/sidecar-work python/linha-sep.spec

from PyInstaller.utils.hooks import collect_all, collect_submodules

datas = []
binaries = []
hiddenimports = []

# Demucs + its transitive audio deps ship data files and dynamic imports that
# PyInstaller can't see statically.
for pkg in ("demucs", "julius", "openunmix", "lameenc", "torchaudio", "soundfile"):
    try:
        d, b, h = collect_all(pkg)
        datas += d
        binaries += b
        hiddenimports += h
    except Exception:
        pass

# Torch is enormous; collect its submodules (C extensions). CPU build only.
hiddenimports += collect_submodules("torch")

a = Analysis(
    ["linha-sep.py"],
    pathex=["."],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    runtime_hooks=[],
    excludes=["tkinter", "matplotlib", "IPython", "pytest", "torch.distributed"],
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="linha-sep",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,
    disable_windowed_traceback=False,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name="linha-sep",
)