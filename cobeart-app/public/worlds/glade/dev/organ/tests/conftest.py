"""Puts the leaf tool and the VAT writer on the import path of its tests."""
from __future__ import annotations

import sys
from pathlib import Path

_DEV_DIR = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(_DEV_DIR / "organ"), str(_DEV_DIR / "vat")]
