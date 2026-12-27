"""Shared helpers of the dev/organ tests."""
from __future__ import annotations

import struct
import zlib
from pathlib import Path

import numpy as np
from numpy.typing import NDArray

from vat_writer import decode_vat

ORGAN_DIR = Path(__file__).resolve().parent.parent
DEV_DIR = ORGAN_DIR.parent
ASSETS_DIR = DEV_DIR.parent / "assets" / "organs"
TEXTURE_DIR = ASSETS_DIR / "grass_leaf"
TIMEOUT_S = 120


def decode_png(path: Path) -> NDArray[np.uint8]:
    """An RGBA8 PNG with filter type 0 on every row (what textures.encode_png writes)."""
    data = path.read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    width, height, depth, colour = struct.unpack(">IIBB", data[16:26])
    assert (depth, colour) == (8, 6), "8 bit RGBA"
    at, idat = 8, b""
    while at < len(data):
        length = struct.unpack(">I", data[at:at + 4])[0]
        if data[at + 4:at + 8] == b"IDAT":
            idat += data[at + 8:at + 8 + length]
        at += length + 12
    rows = np.frombuffer(zlib.decompress(idat), dtype=np.uint8).reshape(height, 1 + width * 4)
    assert not rows[:, 0].any()
    return rows[:, 1:].reshape(height, width, 4)


class Baked:
    """A committed bake, its blocks as arrays: (vertices or organs, components), stage blocks with the stage first."""

    def __init__(self, name: str) -> None:
        self.plant = decode_vat((ASSETS_DIR / name).read_bytes())
        self.triangles = np.array(self.plant.triangles).reshape(-1, 3)
        self._blocks = {b.name: b for b in self.plant.blocks}

    def __getitem__(self, name: str) -> NDArray[np.float64]:
        block = self._blocks[name]
        values = np.array(block.values, dtype=np.float64)
        return values.reshape((len(self.plant.stage_times), -1, block.components) if block.timing == "stage"
                              else (-1, block.components))

    def at(self, name: str, time: float) -> NDArray[np.float64]:
        """A stage block at the stage of this time."""
        return self[name][self.plant.stage_times.index(time)]
