"""Flower bake of the Virginia stock, species `stock_flower`, version 1: one flower from bud to wilted.

One organ, in the format of ../vat/vat_format.md, frame {up: +Z, unit: "flower radius"}: the unit is the radius of the
open flower, the origin its centre, +Z the way it faces; the stalk ends at z = -0.8. flower_mesh.py has the shape.

Stage times: 0 to 1 in steps of 0.05 are the share of `opening_age` that has passed (stage k at k / 20; a closed bud up
to 0.45, colour at its tip from 0.3), and the last stage, at 2, is wilted. The renderer blends the stage of the age with
the last one by lost health.

| Block | Domain, timing | Storage | Meaning |
| --- | --- | --- | --- |
| position | vertex, stage | f16 | flower radii |
| normal | vertex, stage | oct16 | outward on the calyx, on the upper (inner) side of the petals |
| organ | vertex, static | u32 | always 0 |
| part | vertex, static | u32 | 0 calyx, 1 petal |
| uv | vertex, static | f32 | petal: place in petal.png (petal_uv); calyx: u around it, 0 to 1 and back, v along it |

On the calyx v is 0 at the stalk and 1 at the mouth.
Triangles are counter-clockwise seen from the side of the normal: a back face is the underside of a petal.
species_params holds `stalk_z`, `opening_stages` (index of the open stage; the wilted one follows), `shows_colour` and
`unfolds` (times).

Regenerate the committed file (../../assets/organs/stock_flower.vat.glb), from dev/:
    ~/miniconda3/envs/splat-env/bin/python organ/bake_stock_flower.py ../assets/organs
"""
from __future__ import annotations

import argparse
import sys
from collections.abc import Sequence
from pathlib import Path

import flower_mesh as fm

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "vat"))
from vat_writer import Block, Domain, Frame, Storage, Timing, VatPlant, write_vat  # noqa: E402

SPECIES = "stock_flower"
SPECIES_VERSION = 1
OPENING_STAGES = 20
STAGE_TIMES: tuple[float, ...] = (*(k / OPENING_STAGES for k in range(OPENING_STAGES + 1)), fm.WILTED)
PART_CALYX, PART_PETAL = 0, 1
OUTPUT = f"{SPECIES}.vat.glb"

PETAL_IMAGE_WIDTH = 1.0  # radii across petal.png; its height is one radius


def petal_uv(x: float, y: float) -> tuple[float, float]:
    """Place in petal.png of the petal's point x radii from the throat and y to its side. The image is not distorted."""
    return 0.5 + y / PETAL_IMAGE_WIDTH, x


def _uvs() -> list[tuple[float, float]]:
    """Every second petal shows the image mirrored, so that the four are not copies."""
    calyx = [(1.0 - abs(1.0 - 2.0 * i / fm.CALYX_SIDES), height) for height in fm.CALYX_HEIGHTS
             for i in range(fm.CALYX_SIDES)]
    return calyx + [petal_uv(x, y if k % 2 == 0 else -y) for k in range(len(fm.PETALS)) for x, y in fm.PETAL_POINTS]


def bake() -> VatPlant:
    stages = [fm.flower_positions(t) for t in STAGE_TIMES]

    def block(name: str, timing: Timing, storage: Storage, values: Sequence[float | int], components: Sequence[str],
              unit: str, domain: Domain = "vertex") -> Block:
        return Block(name, domain, timing, len(components), storage, values,
                     {"components": list(components), "unit": unit})

    xyz = ("x", "y", "z")
    petals = fm.VERTEX_COUNT - fm.CALYX_COUNT
    blocks = (
        block("position", "stage", "f16", [c for stage in stages for v in stage for c in v], xyz, "flower radius"),
        block("normal", "stage", "oct16", [c for stage in stages for v in fm.vertex_normals(stage) for c in v], xyz,
              "1"),
        block("organ", "static", "u32", [0] * fm.VERTEX_COUNT, ["organ"], "index"),
        block("part", "static", "u32", [PART_CALYX] * fm.CALYX_COUNT + [PART_PETAL] * petals, ["part"], "index"),
        block("uv", "static", "f32", [c for uv in _uvs() for c in uv], ["u", "v"], "1"),
    )
    return VatPlant(species=SPECIES, species_version=SPECIES_VERSION, frame=Frame("+Z", "flower radius"),
                    organ_ids=("flower",),
                    species_params={"stalk_z": fm.STALK_Z, "opening_stages": OPENING_STAGES,
                                    "shows_colour": fm.SHOWS_COLOUR, "unfolds": fm.UNFOLDS},
                    stage_times=STAGE_TIMES, triangles=[v for triangle in fm.TRIANGLES for v in triangle],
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
