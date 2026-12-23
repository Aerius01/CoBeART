"""Single-leaf VAT bake: the reference leaf at ages 0 to 7 P in steps of 0.25.

Species `grass_leaf`, version 1, one organ, in the format of ../vat/vat_format.md, frame {up: +Z, unit: m}. The leaf
is one grid: the sheath rows from the shoot base up, then the blade rows from the collar to the tip. Stage times are
the leaf's ages in phyllochrons (P). Blocks:

| Block | Domain, timing | Storage | Meaning |
| --- | --- | --- | --- |
| position | vertex, stage | f16 | healthy position, m (wilting is applied in the shader) |
| normal | vertex, stage | oct16 | area-weighted vertex normal on the underside; +Z where a vertex has no face area |
| organ | vertex, static | u32 | organ index, always 0 |
| kind | vertex, static | u32 | 0 sheath, 1 blade |
| s | vertex, static | f32 | fraction along the organ: sheath row height fraction, blade row free-blade fraction |
| uv | vertex, static | f32 | u across the leaf, v along the whole leaf, the collar at species_params.v_collar |
| collar | organ, stage | f32 | blade midrib start at blade row 0, on the wrap wall, m |
| direction | organ, stage | f32 | the healthy blade direction, unit |
| arch | organ, stage | f32 | the healthy arch, rad |
| sheath_length | organ, stage | f32 | collar height along the shoot axis, m |
| blade_length | organ, stage | f32 | m |

species_params holds `params` (recorded_params), `geometry` (leaf_mesh.GeometryParams; its collar_bend is a
shader uniform) and `v_collar`.

Regenerate the committed file (../../assets/organs/grass_leaf.vat.glb), from dev/:
    ~/miniconda3/envs/splat-env/bin/python organ/bake_grass_leaf.py ../assets/organs
"""
from __future__ import annotations

import argparse
import dataclasses
import sys
from collections.abc import Sequence
from pathlib import Path

import leaf_curves as lc
import leaf_mesh as lm
import reference as ref
from decline import KIND_SHEATH, DeclineParams

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "vat"))  # the one import from outside dev/organ
from vat_writer import Block, Domain, Frame, Storage, Timing, VatPlant, write_vat  # noqa: E402

SPECIES = "grass_leaf"
SPECIES_VERSION = 1
STAGE_AGES: tuple[float, ...] = tuple(i * 0.25 for i in range(29))  # at 7 P the sheath radius has stopped growing
FRAME = Frame("+Z", "m")
DECLINE = DeclineParams(DECLINE_RESIDUAL=0.7, SHRIVEL_FRACTION=1.0, ANGLE_SENESCENT_DEG=12.0, SHRIVEL_ANGLE_DEG=25.0,
                        SHRIVEL_ARCH_RAD=0.8)
OUTPUT = "grass_leaf.vat.glb"


def recorded_params() -> dict[str, float]:
    """species_params.params: DECLINE, and five values of a whole plant's vitality that are recorded only (nothing
    reads them). The order of the keys is part of the file's bytes."""
    d = dataclasses.asdict(DECLINE)
    return {"V_DEAD": 0.15, "DECLINE_AGE_SPREAD": 0.4, "DECLINE_AGE_REF": 3.0, "DECLINE_JITTER": 0.1, **d,
            "DECLINE_SPLAY_DEG": 25.0}


def leaf_faces(p: lm.GeometryParams) -> tuple[lm.Quad, ...]:
    """The quads of one leaf grid."""
    n = p.cross_segments + 1
    return lm.grid_faces([range(r * n, (r + 1) * n) for r in range(p.sheath_rows + p.blade_segments + 1)])


def leaf_uvs(p: lm.GeometryParams) -> tuple[lm.UV, ...]:
    """u across the leaf; v proportional to the length within the sheath and the blade, lc.V_COLLAR at the collar."""
    uvs = []
    for i, (kind, s) in enumerate(zip(ref.vertex_kinds(p), ref.vertex_s(p))):
        u = (i % (p.cross_segments + 1)) / p.cross_segments
        uvs.append((u, lc.V_COLLAR * s if kind == KIND_SHEATH else lc.V_COLLAR + (1.0 - lc.V_COLLAR) * s))
    return tuple(uvs)


def bake(p: lm.GeometryParams) -> VatPlant:
    faces = leaf_faces(p)
    stages = [ref.reference_leaf(age, p) for age in STAGE_AGES]
    count = p.leaf_vertex_count

    def block(name: str, domain: Domain, timing: Timing, storage: Storage, values: Sequence[float | int],
              components: Sequence[str], unit: str) -> Block:
        return Block(name, domain, timing, len(components), storage, values,
                     {"components": list(components), "unit": unit})

    xyz = ("x", "y", "z")
    blocks = (
        block("position", "vertex", "stage", "f16", [c for leaf in stages for v in leaf.positions for c in v], xyz,
              "m"),
        block("normal", "vertex", "stage", "oct16",
              [c for leaf in stages for v in lm.vertex_normals(leaf.positions, faces) for c in v], xyz, "1"),
        block("organ", "vertex", "static", "u32", [0] * count, ["organ"], "index"),
        block("kind", "vertex", "static", "u32", list(ref.vertex_kinds(p)), ["kind"], "index"),
        block("s", "vertex", "static", "f32", list(ref.vertex_s(p)), ["s"], "1"),
        block("uv", "vertex", "static", "f32", [c for uv in leaf_uvs(p) for c in uv], ["u", "v"], "1"),
        block("collar", "organ", "stage", "f32", [c for leaf in stages for c in leaf.start.point], xyz, "m"),
        block("direction", "organ", "stage", "f32", [c for leaf in stages for c in leaf.direction], xyz, "1"),
        block("arch", "organ", "stage", "f32", [leaf.shape.arch_rad for leaf in stages], ["arch"], "rad"),
        block("sheath_length", "organ", "stage", "f32", [leaf.shape.sheath_length_m for leaf in stages],
              ["sheath_length"], "m"),
        block("blade_length", "organ", "stage", "f32", [leaf.start.length_m for leaf in stages], ["blade_length"],
              "m"),
    )
    return VatPlant(species=SPECIES, species_version=SPECIES_VERSION, frame=FRAME, organ_ids=("leaf",),
                    species_params={"params": recorded_params(), "geometry": dataclasses.asdict(p),
                                    "v_collar": lc.V_COLLAR},
                    stage_times=STAGE_AGES, triangles=lm.triangulate(faces), preview_stage=len(STAGE_AGES) - 1,
                    blocks=blocks)


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("out_dir", type=Path, help=f"folder for {OUTPUT}")
    args = parser.parse_args(argv)
    args.out_dir.mkdir(parents=True, exist_ok=True)
    path = args.out_dir / OUTPUT
    write_vat(bake(ref.MESH), path)
    print(f"wrote {path}: {path.stat().st_size} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
