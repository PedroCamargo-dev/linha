#!/usr/bin/env python3
"""Linha Demucs sidecar.

This frozen (PyInstaller) executable impersonates a Python interpreter for the
two call patterns used by electron/separator.cjs:

  1) Probe:
        linha-sep -c "import demucs, torch; print(demucs.__version__, torch.__version__)"

  2) Separation:
        linha-sep -m demucs --out <dir> -n <model> <input>

Bundling demucs + torch here means the end user never needs Python installed.
Model weights are NOT bundled: demucs downloads them on the first separation
into the torch hub cache, so the first run needs internet once.
"""
import os
import sys


def _run_code(code: str) -> int:
    """Emulate `python -c "<code>"`."""
    try:
        exec(compile(code, "<linha-sep>", "exec"), {"__name__": "__main__"})
    except SystemExit as exc:
        return int(exc.code or 0)
    except Exception as exc:  # noqa: BLE001
        sys.stderr.write("%s: %s\n" % (type(exc).__name__, exc))
        return 1
    return 0


def _run_demucs(rest) -> int:
    """Emulate `python -m demucs <rest>`."""
    sys.argv = ["demucs"] + list(rest)
    try:
        from demucs.separate import main as demucs_main
    except Exception as exc:  # noqa: BLE001
        sys.stderr.write("failed to import demucs: %s\n" % exc)
        return 1
    try:
        demucs_main()
    except SystemExit as exc:
        return int(exc.code or 0)
    return 0


def main() -> int:
    # Keep the torch hub cache inside a stable, user-writable location so model
    # weights persist across runs (and don't land next to a read-only install).
    if not os.environ.get("TORCH_HOME"):
        base = os.path.expanduser("~")
        os.environ["TORCH_HOME"] = os.path.join(base, ".cache", "torch")

    argv = sys.argv[1:]
    if not argv:
        sys.stderr.write("linha-sep: missing arguments\n")
        return 2

    if argv[0] == "-c" and len(argv) >= 2:
        return _run_code(argv[1])

    if argv[0] == "-m" and len(argv) >= 2:
        if argv[1] == "demucs":
            return _run_demucs(argv[2:])
        sys.stderr.write("linha-sep: unsupported module %r\n" % argv[1])
        return 2

    sys.stderr.write("linha-sep: unsupported invocation: %r\n" % argv)
    return 2


if __name__ == "__main__":
    sys.exit(main())