"""Bake of one leaf of any species: the reference leaf at ages 0 to 7 P in steps of 0.25.

Version 1, one organ, in the format of ../vat/vat_format.md, frame {up: +Z, unit: m}. The leaf is one grid: the sheath
rows from the shoot base up, then the blade rows from the collar to the tip. Stage times are the leaf's ages in
phyllochrons (P). Blocks:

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

species_params holds `params` (the decline and what else the species records), `geometry` (the mesh constants; its
collar_bend is a shader uniform) and `v_collar`.
"""
from __future__ import annotations

import argparse
import sys
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path

import leaf_curves as lc
import leaf_mesh as lm
import reference as ref
from decline import KIND_SHEATH

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "vat"))
from vat_writer import Block, Domain, Frame, Storage, Timing, VatPlant, write_vat  # noqa: E402

SPECIES_VERSION = 1
STAGE_AGES: tuple[float, ...] = tuple(i * 0.25 for i in range(29))  # at 7 P the sheath radius has stopped growing
FRAME = Frame("+Z", "m")


@dataclass(frozen=True)
class LeafSpecies:
    """What tells the leaf of one species from another's."""
    name: str                       # species of the file, also its name: <name>.vat.glb
    curves: lc.CurveParams
    mesh: lm.GeometryParams
    outline: lm.Outline
    v_collar: float                 # v of the collar in the textures
    u_share: Callable[[float], float]  # share of the texture's width that the blade covers at fraction s
    params: Mapping[str, float]     # recorded as species_params.params
    geometry: Mapping[str, object]  # recorded as species_params.geometry

    @property
    def output(self) -> str:
        return f"{self.name}.vat.glb"


def leaf_faces(p: lm.GeometryParams) -> tuple[lm.Quad, ...]:
    """The quads of one leaf grid."""
    n = p.cross_segments + 1
    return lm.grid_faces([range(r * n, (r + 1) * n) for r in range(p.sheath_rows + p.blade_segments + 1)])


def leaf_uvs(leaf: LeafSpecies) -> tuple[lm.UV, ...]:
    """u across the leaf, centred, over u_share of the texture (the sheath as wide as the blade's foot); v proportional
    to the length within the sheath and the blade, v_collar at the collar."""
    p, v_collar = leaf.mesh, leaf.v_collar
    uvs = []
    for i, (kind, s) in enumerate(zip(ref.vertex_kinds(p), ref.vertex_s(p))):
        across = (i % (p.cross_segments + 1)) / p.cross_segments - 0.5
        u = 0.5 + across * leaf.u_share(0.0 if kind == KIND_SHEATH else s)
        uvs.append((u, v_collar * s if kind == KIND_SHEATH else v_collar + (1.0 - v_collar) * s))
    return tuple(uvs)


def bake(leaf: LeafSpecies) -> VatPlant:
    p = leaf.mesh
    faces = leaf_faces(p)
    stages = [ref.reference_leaf(age, p, leaf.curves, leaf.outline) for age in STAGE_AGES]
    count = p.leaf_vertex_count

    def block(name: str, domain: Domain, timing: Timing, storage: Storage, values: Sequence[float | int],
              components: Sequence[str], unit: str) -> Block:
        return Block(name, domain, timing, len(components), storage, values,
                     {"components": list(components), "unit": unit})

    xyz = ("x", "y", "z")
    blocks = (
        block("position", "vertex", "stage", "f16", [c for stage in stages for v in stage.positions for c in v], xyz,
              "m"),
        block("normal", "vertex", "stage", "oct16",
              [c for stage in stages for v in lm.vertex_normals(stage.positions, faces) for c in v], xyz, "1"),
        block("organ", "vertex", "static", "u32", [0] * count, ["organ"], "index"),
        block("kind", "vertex", "static", "u32", list(ref.vertex_kinds(p)), ["kind"], "index"),
        block("s", "vertex", "static", "f32", list(ref.vertex_s(p)), ["s"], "1"),
        block("uv", "vertex", "static", "f32", [c for uv in leaf_uvs(leaf) for c in uv], ["u", "v"], "1"),
        block("collar", "organ", "stage", "f32", [c for stage in stages for c in stage.start.point], xyz, "m"),
        block("direction", "organ", "stage", "f32", [c for stage in stages for c in stage.direction], xyz, "1"),
        block("arch", "organ", "stage", "f32", [stage.shape.arch_rad for stage in stages], ["arch"], "rad"),
        block("sheath_length", "organ", "stage", "f32", [stage.shape.sheath_length_m for stage in stages],
              ["sheath_length"], "m"),
        block("blade_length", "organ", "stage", "f32", [stage.start.length_m for stage in stages], ["blade_length"],
              "m"),
    )
    return VatPlant(species=leaf.name, species_version=SPECIES_VERSION, frame=FRAME, organ_ids=("leaf",),
                    species_params={"params": dict(leaf.params), "geometry": dict(leaf.geometry),
                                    "v_collar": leaf.v_collar},
                    stage_times=STAGE_AGES, triangles=lm.triangulate(faces), preview_stage=len(STAGE_AGES) - 1,
                    blocks=blocks)


def bake_main(leaf: LeafSpecies, description: str | None, argv: Sequence[str] | None = None) -> int:
    """The command line of a species' bake script."""
    parser = argparse.ArgumentParser(description=description, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("out_dir", type=Path, help=f"folder for {leaf.output}")
    args = parser.parse_args(argv)
    args.out_dir.mkdir(parents=True, exist_ok=True)
    path = args.out_dir / leaf.output
    write_vat(bake(leaf), path)
    print(f"wrote {path}: {path.stat().st_size} bytes")
    return 0
