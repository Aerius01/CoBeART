"""Shared helpers of the dev/organ tests."""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ORGAN_DIR = Path(__file__).resolve().parent.parent
DEV_DIR = ORGAN_DIR.parent
ASSETS_DIR = DEV_DIR.parent / "assets" / "organs"
TEXTURE_DIR = ASSETS_DIR / "grass_leaf"
if str(ORGAN_DIR) not in sys.path:
    sys.path.insert(0, str(ORGAN_DIR))

TIMEOUT_S = 120


def run_python(*args: str) -> None:
    result = subprocess.run([sys.executable, *args], capture_output=True, text=True, timeout=TIMEOUT_S)
    if result.returncode != 0:
        raise RuntimeError(f"{args[0]} failed ({result.returncode}): {result.stderr.strip()}")


def export_grass(out: Path) -> Path:
    """The seed 1 organ table at 49 samples, exported in a subprocess so no Lsystem lives in the test process."""
    run_python(str(DEV_DIR / "lpy" / "export_organs.py"), str(DEV_DIR / "lpy" / "grass.lpy"), str(out),
               "--samples", "49")
    return out
