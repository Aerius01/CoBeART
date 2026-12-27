"""Stand-in textures of the grass leaf: per variant a healthy and a withered 128 x 1024 RGBA8 PNG.

Row 0 is v = 0 (the sheath base); the sheath is the rows above v_collar, the blade the rest. Alpha is plain (not
premultiplied) and colour continues under transparent pixels. Only tips, tears and frays are cut out: the leaf's
outline is the mesh. Painted files with the same names and variants.json replace these without code changes.

Regenerate the committed files (../../assets/organs/grass_leaf/), from dev/:
    ~/miniconda3/envs/splat-env/bin/python organ/textures.py ../assets/organs/grass_leaf
"""
from __future__ import annotations

import argparse
import json
import struct
import sys
import zlib
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from numpy.typing import NDArray

from leaf_curves import V_COLLAR

Floats = NDArray[np.float64]
Mask = NDArray[np.bool_]

# The colours of the grass: green blade and sheath, and their withered browns.
LEAF_TOP = (0.16, 0.42, 0.10)
STEM = (0.42, 0.52, 0.20)
BROWN_TOP = (0.55, 0.42, 0.22)
BROWN_STEM = (0.62, 0.50, 0.30)


@dataclass(frozen=True)
class TextureParams:
    width: int = 128
    height: int = 1024
    seed: int = 1
    supersample: int = 3  # per axis, for the anti-aliased cut-out edge


# A cut takes u (0..1 across) and t (0 at the collar, 1 at the tip) and says which points are cut away.
Cut = Callable[[Floats, Floats, np.random.Generator], Mask]


def _jagged(u: Floats, rng: np.random.Generator, teeth: int) -> Floats:
    """Piecewise linear noise in [0, 1] across the leaf."""
    return np.interp(u, np.linspace(0.0, 1.0, teeth), rng.random(teeth))


def cut_pointed(u: Floats, t: Floats, rng: np.random.Generator) -> Mask:
    return t > 1.0 - 0.04 * np.abs(2.0 * u - 1.0)


def cut_split(u: Floats, t: Floats, rng: np.random.Generator) -> Mask:
    depth = np.clip((t - 0.86) / 0.14, 0.0, 1.0)
    return np.abs(u - 0.52 - 0.03 * np.sin(60.0 * t)) < 0.2 * depth


def cut_frayed(u: Floats, t: Floats, rng: np.random.Generator) -> Mask:
    edge = t > 0.88 + 0.12 * _jagged(u, rng, 17)
    slits = np.zeros_like(edge)
    for centre in (0.22, 0.47, 0.73):
        start = 0.8 + 0.08 * rng.random()
        slits |= (t > start) & (np.abs(u - centre) < 0.04 * np.clip((t - start) / (1.0 - start), 0.0, 1.0))
    return edge | slits


def cut_torn(u: Floats, t: Floats, rng: np.random.Generator) -> Mask:
    bite = (u / (0.3 + 0.12 * _jagged(t, rng, 200))) ** 2 + ((t - 0.68) / 0.045) ** 2 < 1.0
    return bite | cut_pointed(u, t, rng)


VARIANTS: tuple[tuple[str, Cut], ...] = (("pointed", cut_pointed), ("split_tip", cut_split),
                                         ("frayed", cut_frayed), ("torn", cut_torn))

STAGES = ("healthy", "withered")


def noise(rng: np.random.Generator, p: TextureParams, cells: tuple[int, int]) -> Floats:
    """Smooth value noise in [-1, 1], cells = (rows, columns)."""
    grid = rng.uniform(-1.0, 1.0, (cells[0] + 1, cells[1] + 1))
    y = np.linspace(0.0, cells[0] - 1e-9, p.height)
    x = np.linspace(0.0, cells[1] - 1e-9, p.width)
    yi, xi = y.astype(int), x.astype(int)
    fy, fx = (y - yi)[:, None], (x - xi)[None, :]
    top = grid[yi][:, xi] * (1 - fx) + grid[yi][:, xi + 1] * fx
    bottom = grid[yi + 1][:, xi] * (1 - fx) + grid[yi + 1][:, xi + 1] * fx
    return top * (1 - fy) + bottom * fy


def _colour(withered: bool, p: TextureParams, rng: np.random.Generator) -> Floats:
    """RGB (height, width, 3) in [0, 1]: sheath and blade colours, midrib, veins, mottling and blotches."""
    u = (np.arange(p.width) + 0.5) / p.width
    v = (np.arange(p.height) + 0.5) / p.height
    blade_mix = np.clip((v - V_COLLAR) / 0.04 + 0.5, 0.0, 1.0)[:, None, None]
    sheath = np.array(BROWN_STEM if withered else STEM)
    blade = np.array(BROWN_TOP if withered else LEAF_TOP)
    rgb = np.broadcast_to(sheath * (1 - blade_mix) + blade * blade_mix, (p.height, p.width, 3)).copy()
    midrib = np.exp(-(((u - 0.5) / 0.025) ** 2))[None, :, None]
    veins = np.cos(2.0 * np.pi * 14.0 * u)[None, :, None]
    mottle = noise(rng, p, (64, 8))[:, :, None]
    rgb *= 1.0 + 0.18 * midrib + 0.05 * veins + (0.12 if withered else 0.06) * mottle
    blotch = np.clip((noise(rng, p, (40, 6)) - (0.25 if withered else 0.55)) * 3.0, 0.0, 1.0)[:, :, None]
    spot = np.array((0.34, 0.24, 0.12) if withered else (0.36, 0.46, 0.12))
    return np.clip(rgb + (spot - rgb) * 0.6 * blotch, 0.0, 1.0)


def write_manifest(out_dir: Path, size: tuple[int, int], v_collar: float, variants: Sequence[str],
                   stages: Sequence[str]) -> Path:
    """variants.json of a leaf's textures, whose files are <variant>_<stage>.png; `stages` run from health 1 to 0,
    evenly spaced."""
    path = out_dir / "variants.json"
    path.write_text(json.dumps({"size": list(size), "v_collar": v_collar, "variants": list(variants),
                                "stages": list(stages)}) + "\n", encoding="utf-8")
    return path


def _alpha(cut: Cut, withered: bool, p: TextureParams, seed: tuple[int, ...]) -> Floats:
    """Coverage (height, width) in [0, 1] of the leaf; the sheath is never cut."""
    n = p.supersample
    u = (np.arange(p.width * n) + 0.5) / (p.width * n)
    v = (np.arange(p.height * n) + 0.5) / (p.height * n)
    t = (v - V_COLLAR) / (1.0 - V_COLLAR)
    uu, tt = np.meshgrid(u, t)
    gone = cut(uu, tt, np.random.default_rng(seed))
    if withered:  # a few nibbles out of the dry margins
        rng = np.random.default_rng((*seed, 1))
        for side, centre in zip(rng.integers(0, 2, 5), rng.uniform(0.4, 0.95, 5)):
            gone |= ((uu - side) / 0.18) ** 2 + ((tt - centre) / 0.012) ** 2 < 1.0
    gone &= tt > 0.0
    return 1.0 - gone.reshape(p.height, n, p.width, n).mean(axis=(1, 3))


def leaf_texture(variant: int, withered: bool, p: TextureParams = TextureParams()) -> NDArray[np.uint8]:
    """RGBA8 image (height, width, 4) of VARIANTS[variant]; both states share the variant's cut seed."""
    cut = VARIANTS[variant][1]
    rgb = _colour(withered, p, np.random.default_rng((p.seed, variant, int(withered), 2)))
    alpha = _alpha(cut, withered, p, (p.seed, variant))
    return np.rint(np.dstack((rgb, alpha)) * 255.0).astype(np.uint8)


def encode_png(image: NDArray[np.uint8]) -> bytes:
    """An (height, width, 4) uint8 array as a PNG file, first array row first."""
    height, width, channels = image.shape
    if channels != 4 or image.dtype != np.uint8:
        raise ValueError(f"encode_png needs an RGBA uint8 image, got {channels} channels of {image.dtype}")

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    scanlines = b"".join(b"\0" + row.tobytes() for row in image)
    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(scanlines, 9)) \
        + chunk(b"IEND", b"")


def write_textures(out_dir: Path, p: TextureParams = TextureParams()) -> tuple[Path, ...]:
    """Write every variant's two PNGs and variants.json into out_dir; returns the files."""
    out_dir.mkdir(parents=True, exist_ok=True)
    written = []
    for index, (name, _) in enumerate(VARIANTS):
        for state, withered in zip(STAGES, (False, True)):
            path = out_dir / f"{name}_{state}.png"
            path.write_bytes(encode_png(leaf_texture(index, withered, p)))
            written.append(path)
    manifest = write_manifest(out_dir, (p.width, p.height), V_COLLAR, [name for name, _ in VARIANTS], STAGES)
    return (*written, manifest)


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("out_dir", type=Path, help="folder for the PNGs and variants.json")
    args = parser.parse_args(argv)
    for path in write_textures(args.out_dir):
        print(f"wrote {path}: {path.stat().st_size} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
