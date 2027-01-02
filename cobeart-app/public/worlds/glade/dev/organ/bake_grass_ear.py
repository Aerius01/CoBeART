"""Bake of the grass's seed head, species `grass_ear`, version 1: one head from the closed brush to wilted.

One organ, in the format of ../vat/vat_format.md and read by the same shader as the stock's flower
(bake_stock_flower.py), with its frame {up: +Z, unit: "flower radius"} and its stage times: 0 to 1 in steps of 0.05 are
the share of `opening_age` that has passed (a closed brush up to 0.45, which then spreads), and the last stage, at 2, is
wilted. ear_mesh.py has the shape.

| Block | Domain, timing | Storage | Meaning |
| --- | --- | --- | --- |
| position | vertex, stage | f16 | flower radii |
| normal | vertex, stage | oct16 | away from the middle line of the axis, branch or spikelet; at a point along it |
| organ | vertex, static | u32 | always 0 |
| part | vertex, static | u32 | 0 axis and branches, 1 spikelets |
| uv | vertex, static | f32 | u half the thickness there once open, in flower radii; v along the piece, 0 at its foot |

Triangles are counter-clockwise seen from outside. species_params holds `stalk_z`, `opening_stages` and `unfolds` as in
the stock's flower, and `colouring`, "seed_head": the shader colours it without an image and keeps its thin parts
visible from far.

Regenerate the committed file (../../assets/organs/grass_ear.vat.glb), from dev/:
    ~/miniconda3/envs/splat-env/bin/python organ/bake_grass_ear.py ../assets/organs
"""
from __future__ import annotations

import argparse
import sys
from collections.abc import Sequence
from pathlib import Path

import ear_mesh as em
from bake_stock_flower import OPENING_STAGES, STAGE_TIMES
from flower_mesh import STALK_Z, UNFOLDS

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "vat"))
from vat_writer import Block, Frame, VatPlant, write_vat  # noqa: E402

SPECIES = "grass_ear"
SPECIES_VERSION = 1
COLOURING = "seed_head"
OUTPUT = f"{SPECIES}.vat.glb"


def bake() -> VatPlant:
    stages = [em.ear_vertices(t) for t in STAGE_TIMES]
    is_open = em.ear_vertices(1.0)
    xyz = {"components": ["x", "y", "z"]}
    blocks = (
        Block("position", "vertex", "stage", 3, "f16", [c for stage in stages for v in stage for c in v.position],
              {**xyz, "unit": "flower radius"}),
        Block("normal", "vertex", "stage", 3, "oct16", [c for stage in stages for v in stage for c in v.normal],
              {**xyz, "unit": "1"}),
        Block("organ", "vertex", "static", 1, "u32", [0] * em.VERTEX_COUNT, {"components": ["organ"], "unit": "index"}),
        Block("part", "vertex", "static", 1, "u32", [v.part for v in is_open],
              {"components": ["part"], "unit": "index"}),
        Block("uv", "vertex", "static", 2, "f32", [c for v in is_open for c in (v.half_width, v.along)],
              {"components": ["half_width", "along"], "unit": "flower radius, 1"}),
    )
    return VatPlant(species=SPECIES, species_version=SPECIES_VERSION, frame=Frame("+Z", "flower radius"),
                    organ_ids=("ear",),
                    species_params={"stalk_z": STALK_Z, "opening_stages": OPENING_STAGES, "unfolds": UNFOLDS,
                                    "colouring": COLOURING},
                    stage_times=STAGE_TIMES, triangles=[v for triangle in em.TRIANGLES for v in triangle],
                    preview_stage=OPENING_STAGES, blocks=blocks)


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("out_dir", type=Path, help=f"folder for {OUTPUT}")
    args = parser.parse_args(argv)
    args.out_dir.mkdir(parents=True, exist_ok=True)
    path = args.out_dir / OUTPUT
    write_vat(bake(), path)
    print(f"wrote {path}: {path.stat().st_size} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
