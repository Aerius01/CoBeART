"""Stand-in images of the Virginia stock: the leaf in three variants and three stages, and the petal's masks.

Leaf, stock_leaf/<variant>_<stage>.png, 128 x 512 RGBA8: as in textures.py (row 0 is v = 0, the foot of the stalk;
plain alpha; colour continues under transparent pixels), with the stages healthy, yellow and withered. The leaf is not
distorted: the image is as wide as the widest place of the blade. The outline is the mesh; the image cuts the teeth out
of it, so the tips of the teeth lie on the mesh's edge.

Petal, stock_flower/petal.png, 256 x 256 RGBA8: one petal seen from above, not distorted, the throat at row 0 and the
outer edge at the last row, one flower radius wide and high (bake_stock_flower.petal_uv). It holds masks, no colours;
the shader mixes them, in this order:
- R, pigment: 0.5 (128) is the flower's own colour, more is darker (the veins reach about 0.8), less is paler, e.g.
  `colour * (1.0 + 0.9 * (0.5 - R))`.
- G, white streaks: share of white over that, `mix(colour, white, G)`. White too between the streaks near the throat.
- B, yellow throat: share of yellow-green over that, `mix(colour, yellow, B)`.
- A, outline: 1 on the petal, cut at 0.5. It lies just inside the mesh and rounds its corners; R, G and B go on beyond.
A repainted file keeps the size of the petal in the image and may be of any resolution.

Regenerate the committed files (../../assets/organs/stock_leaf/ and stock_flower/), from dev/:
    ~/miniconda3/envs/splat-env/bin/python organ/stock_textures.py ../assets/organs
"""
from __future__ import annotations

import argparse
import sys
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from numpy.typing import NDArray

import flower_mesh as fm
from bake_stock_flower import PETAL_IMAGE_WIDTH
from bake_stock_leaf import V_COLLAR, width_share
from textures import Floats, Mask, TextureParams, encode_png, noise, write_manifest

LEAF = TextureParams(width=128, height=512, seed=2)
PETAL = TextureParams(width=256, height=256, seed=3)

Rgb = tuple[float, float, float]
Tooth = tuple[int, float]  # side (0 or 1) and blade fraction of its tip


@dataclass(frozen=True)
class LeafVariant:
    name: str
    teeth: tuple[Tooth, ...]
    bite: Tooth | None = None  # side and blade fraction of an insect's bite


@dataclass(frozen=True)
class LeafStage:
    name: str
    blade: Rgb
    stalk: Rgb
    midrib: Rgb
    near_midrib: Rgb   # colour of the blade beside the midrib
    spot: Rgb
    spots: float       # share of the blade that the spots cover, roughly


LEAF_VARIANTS: tuple[LeafVariant, ...] = (
    LeafVariant("few_teeth", ((0, 0.52), (0, 0.74), (1, 0.60), (1, 0.82))),
    LeafVariant("toothed", ((0, 0.42), (0, 0.58), (0, 0.75), (1, 0.47), (1, 0.63), (1, 0.79))),
    LeafVariant("bitten", ((0, 0.46), (0, 0.62), (0, 0.80), (1, 0.54), (1, 0.70)), (1, 0.40)),
)
# The hue of the photo's sunlit leaves, brighter (GF41).
LEAF_STAGES: tuple[LeafStage, ...] = (
    LeafStage("healthy", (0.46, 0.67, 0.26), (0.56, 0.68, 0.32), (0.68, 0.79, 0.44), (0.41, 0.62, 0.22),
              (0.56, 0.68, 0.26), 0.15),
    LeafStage("yellow", (0.96, 0.82, 0.24), (0.80, 0.80, 0.34), (0.80, 0.82, 0.40), (0.62, 0.72, 0.24),
              (0.80, 0.52, 0.16), 0.22),
    LeafStage("withered", (0.80, 0.68, 0.42), (0.76, 0.66, 0.44), (0.88, 0.78, 0.54), (0.76, 0.63, 0.38),
              (0.60, 0.45, 0.25), 0.35),
)

TOOTH_DEPTH = 0.075   # of the blade's width
TOOTH_RISE = 0.10     # blade fraction over which the edge runs out to a tooth's tip
TOOTH_FALL = 0.018    # and falls back beyond it


THROAT = 0.2  # radii up to which the petal keeps the corners of its mesh, where it meets its neighbours


def _smooth(x: Floats) -> Floats:
    x = np.clip(x, 0.0, 1.0)
    return x * x * (3.0 - 2.0 * x)


def _centres(count: int) -> Floats:
    return (np.arange(count) + 0.5) / count


def _shares(t: Floats) -> Floats:
    """Width of the blade over its full width; that of the stalk below the collar."""
    return np.array([width_share(min(max(s, 0.0), 1.0)) for s in t.tolist()])


def _coverage(gone: Mask, p: TextureParams) -> Floats:
    n = p.supersample
    return 1.0 - gone.reshape(p.height, n, p.width, n).mean(axis=(1, 3))


def leaf_alpha(variant: LeafVariant, p: TextureParams = LEAF) -> Floats:
    """Coverage of a leaf: its edge drawn in, but for the teeth, whose tips stay on the mesh's edge."""
    u, v = _centres(p.width * p.supersample), _centres(p.height * p.supersample)
    t = (v - V_COLLAR) / (1.0 - V_COLLAR)
    gone = np.zeros((len(v), len(u)), dtype=bool)
    for side in (0, 1):
        reach = np.zeros_like(t)  # 1 at the tip of a tooth
        for tooth_side, tip in variant.teeth:
            if tooth_side == side:
                rise = np.clip(1.0 - (tip - t) / TOOTH_RISE, 0.0, 1.0) ** 1.8
                fall = np.clip(1.0 - (t - tip) / TOOTH_FALL, 0.0, 1.0)
                reach = np.maximum(reach, np.where(t <= tip, rise, fall))
        inset = TOOTH_DEPTH * _smooth((t - 0.15) / 0.2) * _smooth((1.0 - t) / 0.2) * (1.0 - reach)
        distance = (u if side == 0 else 1.0 - u)[None, :] - 0.5 * (1.0 - _shares(t))[:, None]
        gone |= (distance < inset[:, None]) & (inset > 0.0)[:, None]
        if variant.bite is not None and variant.bite[0] == side:
            gone |= (distance / 0.20) ** 2 + ((t - variant.bite[1])[:, None] / 0.045) ** 2 < 1.0
    return _coverage(gone, p)


def _lateral_veins(u: Floats, t: Floats) -> Floats:
    """1 on the side veins, which leave the midrib forward and curve along the edge."""
    away = np.minimum(np.abs(2.0 * u - 1.0)[None, :] / np.maximum(_shares(t), 0.05)[:, None], 1.0)
    along = (t[:, None] - 0.24 * away ** 1.4) * 9.0 + np.where(u < 0.5, 0.0, 0.5)[None, :]
    line = np.abs(along - np.rint(along)) / 9.0
    return np.exp(-(line / 0.006) ** 2) * np.sqrt(1.0 - away) * _smooth((t[:, None] - 0.1) / 0.15)


def leaf_colour(stage: LeafStage, p: TextureParams, rng: np.random.Generator) -> Floats:
    """RGB (height, width, 3) in [0, 1]."""
    u, v = _centres(p.width), _centres(p.height)
    t = (v - V_COLLAR) / (1.0 - V_COLLAR)
    away = np.abs(2.0 * u - 1.0)

    def over(rgb: Floats, colour: Rgb, share: Floats) -> Floats:
        return rgb + (np.array(colour) - rgb) * share[:, :, None]

    mottle = noise(rng, p, (40, 8))
    rgb = np.broadcast_to(np.array(stage.blade), (p.height, p.width, 3)).copy()
    rgb = over(rgb, stage.near_midrib, np.clip(np.exp(-(away[None, :] / 0.38) ** 2) + 0.25 * mottle, 0.0, 1.0))
    rgb = over(rgb, stage.spot, 0.6 * np.clip((noise(rng, p, (26, 7)) - 1.0 + 2.0 * stage.spots) * 3.0, 0.0, 1.0))
    rgb = over(rgb, stage.midrib, 0.35 * _lateral_veins(u, t))
    rgb = over(rgb, stage.midrib, np.exp(-(away[None, :] / (0.022 + 0.04 * (1.0 - _smooth(t / 0.8))[:, None])) ** 2))
    rgb = over(rgb, stage.stalk, np.broadcast_to(1.0 - _smooth((t[:, None] - 0.04) / 0.2), mottle.shape))
    return np.clip(rgb * (1.0 + 0.05 * mottle[:, :, None]), 0.0, 1.0)


def leaf_image(variant: int, stage: int, p: TextureParams = LEAF) -> NDArray[np.uint8]:
    """RGBA8 image (height, width, 4); every stage of a variant has the same outline."""
    rgb = leaf_colour(LEAF_STAGES[stage], p, np.random.default_rng((p.seed, variant)))
    return _to_bytes(np.dstack((rgb, leaf_alpha(LEAF_VARIANTS[variant], p))))


def _to_bytes(image: Floats) -> NDArray[np.uint8]:
    return np.rint(np.clip(image, 0.0, 1.0) * 255.0).astype(np.uint8)


def _between(a: fm.Point, b: fm.Point, share: float) -> fm.Point:
    return a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share


def petal_outline() -> tuple[fm.Point, ...]:
    """The mesh's outline with its corners cut round (Chaikin), but for those at the throat, where the petals meet."""
    points = [fm.PETAL_POINTS[i] for i in fm.PETAL_OUTLINE]
    for share in (0.19, 0.25, 0.25, 0.25):  # of an edge cut off at each end; little at first keeps the corners broad
        cut = []
        for a, b in zip(points, (*points[1:], points[0])):
            cut.append(a if a[0] < THROAT else _between(a, b, share))
            if b[0] >= THROAT:
                cut.append(_between(b, a, share))
        points = cut
    return tuple(points)


def petal_alpha(p: TextureParams = PETAL) -> Floats:
    """Coverage of the petal."""
    x = _centres(p.height * p.supersample)[:, None]
    y = ((_centres(p.width * p.supersample) - 0.5) * PETAL_IMAGE_WIDTH)[None, :]
    outline = petal_outline()
    inside = np.zeros((x.shape[0], y.shape[1]), dtype=bool)
    for (ax, ay), (bx, by) in zip(outline, (*outline[1:], outline[0])):  # crossings of the ray along +y
        if ax != bx:
            inside ^= ((ax > x) != (bx > x)) & (y < ay + (by - ay) * (x - ax) / (bx - ax))
    inside |= (x < 0.09) & (np.abs(y) < 0.12)  # the throat: no pinholes where the petals meet
    return _coverage(~inside, p)


def _rays(angle: Floats, radius: Floats, centres: Sequence[float], width: Floats | float) -> Floats:
    """The strongest of the rays from the throat at these angles, each of this half-width in radii."""
    return np.max([np.exp(-((angle - c) * radius / width) ** 2) for c in centres], axis=0)


def petal_masks(p: TextureParams = PETAL) -> Floats:
    """R pigment, G white, B yellow (height, width, 3) in [0, 1]."""
    x = _centres(p.height)[:, None] + 0.12  # the veins start below the throat, so they spread like a hand
    y = ((_centres(p.width) - 0.5) * PETAL_IMAGE_WIDTH)[None, :]
    throat = np.hypot(x - 0.12, y)
    radius, angle = np.hypot(x, y), np.arctan2(y, x)
    angle = angle + 0.016 * noise(np.random.default_rng((p.seed, 1)), p, (4, 3))
    reach = 1.0 - _smooth((throat - 0.45) / 0.45)
    main = _rays(angle, radius, (-0.40, -0.19, 0.02, 0.22, 0.38), 0.007)
    fine = _rays(angle, radius, (-0.49, -0.31, -0.10, 0.12, 0.31, 0.47), 0.005)
    veins = _smooth((throat - 0.16) / 0.14) * (0.27 * main * reach + 0.13 * fine * reach)
    mottle = noise(np.random.default_rng((p.seed, 2)), p, (6, 6))
    rim = _smooth((throat - 0.55) / 0.45)
    pigment = 0.46 + 0.05 * rim + 0.03 * mottle + veins
    streaks = _rays(angle, radius, (-0.42, -0.28, -0.10, 0.10, 0.29, 0.43), 0.020)
    ends = 0.47 + 0.05 * np.cos(9.0 * angle)
    streaks *= 0.85 * (1.0 - _smooth((throat - 0.2) / (ends - 0.2)))
    white = np.maximum(1.0 - _smooth((throat - 0.13) / 0.15), streaks)
    yellow = 1.0 - _smooth((throat - 0.06) / 0.09)
    return np.clip(np.dstack((pigment, white, yellow)), 0.0, 1.0)


def petal_image(p: TextureParams = PETAL) -> NDArray[np.uint8]:
    return _to_bytes(np.dstack((petal_masks(p), petal_alpha(p))))


def write_images(out_dir: Path) -> tuple[Path, ...]:
    """Write the leaf's images with their variants.json and the petal below out_dir; returns the files."""
    leaf_dir, flower_dir = out_dir / "stock_leaf", out_dir / "stock_flower"
    leaf_dir.mkdir(parents=True, exist_ok=True)
    flower_dir.mkdir(parents=True, exist_ok=True)
    images = {leaf_dir / f"{variant.name}_{stage.name}.png": leaf_image(v, s)
              for v, variant in enumerate(LEAF_VARIANTS) for s, stage in enumerate(LEAF_STAGES)}
    images[flower_dir / "petal.png"] = petal_image()
    for path, image in images.items():
        path.write_bytes(encode_png(image))
    manifest = write_manifest(leaf_dir, (LEAF.width, LEAF.height), V_COLLAR, [v.name for v in LEAF_VARIANTS],
                              [s.name for s in LEAF_STAGES])
    return (*images, manifest)


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("out_dir", type=Path, help="the folder assets/organs")
    args = parser.parse_args(argv)
    for path in write_images(args.out_dir):
        print(f"wrote {path}: {path.stat().st_size} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
