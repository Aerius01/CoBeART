"""Shared helpers of the dev/organ tests."""
from __future__ import annotations

from pathlib import Path

ORGAN_DIR = Path(__file__).resolve().parent.parent
DEV_DIR = ORGAN_DIR.parent
ASSETS_DIR = DEV_DIR.parent / "assets" / "organs"
TEXTURE_DIR = ASSETS_DIR / "grass_leaf"
TIMEOUT_S = 120
