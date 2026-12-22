"""Single-leaf VAT bake (GE Phase 1): the reference leaf at ages 0 to 7 P in steps of 0.25, in two meshes.

The blocks have the meanings of ../plant/grass_vat_profile.md; `blade_length` (organ, stage, m) is added. Species
`grass_leaf`, version 1, one organ.

Regenerate the committed files (../../assets/organs/grass_leaf.vat.glb and grass_leaf_light.vat.glb), from dev/:
    ~/miniconda3/envs/lpy/bin/python organ/bake_grass_leaf.py ../assets/organs
"""
from __future__ import annotations

import argparse
import dataclasses
import sys
from collections.abc import Sequence
from pathlib import Path

import reference as ref  # first: puts ../plant and ../lpy on the import path
import grass_geometry as gg
import leaf_curves as lc
from bake_grass_vat import FRAME, triangulate, vertex_normals  # puts ../vat on the import path
from decline import KIND_SHEATH, DeclineParams
from vat_writer import Block, Domain, Storage, Timing, VatPlant, write_vat

SPECIES = "grass_leaf"
SPECIES_VERSION = 1
STAGE_AGES: tuple[float, ...] = tuple(i * 0.25 for i in range(29))  # at 7 P the sheath radius has stopped growing
V_COLLAR = lc.CurveParams().sheath_m / (lc.CurveParams().sheath_m + lc.CurveParams().blade_m)
# The decline externs of ../lpy/grass.lpy, kept here because L-Py is deleted later (GE21).
DECLINE = DeclineParams(V_DEAD=0.15, DECLINE_AGE_SPREAD=0.4, DECLINE_AGE_REF=3.0, DECLINE_JITTER=0.1,
                        DECLINE_RESIDUAL=0.7, SHRIVEL_FRACTION=1.0, ANGLE_SENESCENT_DEG=12.0, SHRIVEL_ANGLE_DEG=25.0,
                        SHRIVEL_ARCH_RAD=0.8, DECLINE_SPLAY_DEG=25.0)
OUTPUTS: tuple[tuple[str, gg.GeometryParams], ...] = (("grass_leaf.vat.glb", ref.MESH),
                                                      ("grass_leaf_light.vat.glb", ref.LIGHT_MESH))


def leaf_faces(p: gg.GeometryParams) -> tuple[gg.Quad, ...]:
    """The quads of one leaf grid, wound as the plant generator's."""
    n = p.cross_segments + 1
    rows = [list(range(r * n, (r + 1) * n)) for r in range(p.sheath_rows + p.blade_segments + 1)]
    builder = gg._Builder()  # its grid() is the one definition of the winding
    builder.grid(rows, [0] * (len(rows) - 1))
    return tuple(builder.faces)


def leaf_uvs(p: gg.GeometryParams) -> tuple[gg.UV, ...]:
    """u across the leaf; v proportional to the length within the sheath and the blade, V_COLLAR at the collar."""
    uvs = []
    for i, (kind, s) in enumerate(zip(ref.vertex_kinds(p), ref.vertex_s(p))):
        u = (i % (p.cross_segments + 1)) / p.cross_segments
        uvs.append((u, V_COLLAR * s if kind == KIND_SHEATH else V_COLLAR + (1.0 - V_COLLAR) * s))
    return tuple(uvs)


def bake(p: gg.GeometryParams) -> VatPlant:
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
              [c for leaf in stages for v in vertex_normals(leaf.positions, faces) for c in v], xyz, "1"),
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
                    species_params={"params": dataclasses.asdict(DECLINE), "geometry": dataclasses.asdict(p),
                                    "v_collar": V_COLLAR},
                    stage_times=STAGE_AGES, triangles=triangulate(faces), preview_stage=len(STAGE_AGES) - 1,
                    blocks=blocks)


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("out_dir", type=Path, help="folder for the two .vat.glb files")
    args = parser.parse_args(argv)
    args.out_dir.mkdir(parents=True, exist_ok=True)
    for name, geometry in OUTPUTS:
        write_vat(bake(geometry), args.out_dir / name)
        print(f"wrote {args.out_dir / name}: {(args.out_dir / name).stat().st_size} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
