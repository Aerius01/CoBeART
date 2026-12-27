"""The reference leaf as a mesh: leaf_mesh.leaf_rows at the plateau sizes, per age.

Leaf frame: metres, shoot base at the origin, shoot axis +Z, azimuth 0 (the blade leans toward +X), no enclosing
sheath. Vertex order: the sheath rows from the shoot base up, then the blade rows from the collar to the tip,
cross_segments + 1 vertices per row.
"""
from __future__ import annotations

from dataclasses import dataclass

import leaf_curves as lc
import leaf_mesh as lm
from decline import KIND_BLADE, KIND_SHEATH, dir_from
from placement import BladeStart

# 5 vertices across so that the wrapped sheath is round (GE43); 3 would put both margins opposite the midrib.
MESH = lm.GeometryParams(blade_segments=6, cross_segments=4, sheath_rows=1)  # 40 vertices


@dataclass(frozen=True)
class ReferenceLeaf:
    positions: tuple[lm.Vec3, ...]
    shape: lc.LeafShape
    direction: lm.Vec3
    start: BladeStart  # the midrib vertex of blade row 0 and the blade length


def vertex_kinds(p: lm.GeometryParams) -> tuple[int, ...]:
    return (KIND_SHEATH,) * p.sheath_vertex_count + (KIND_BLADE,) * p.blade_vertex_count


def vertex_s(p: lm.GeometryParams) -> tuple[float, ...]:
    """Per vertex: the sheath row's height fraction, or the blade row's free-length fraction."""
    rows = [k / p.sheath_rows for k in range(p.sheath_rows)] + list(lm.blade_row_fractions(p))
    return tuple(s for s in rows for _ in range(p.cross_segments + 1))


def reference_record(age: float, curves: lc.CurveParams = lc.CurveParams()) -> lm.Leaf:
    """The reference leaf at `age` as the values leaf_rows reads."""
    shape = lc.leaf_shape(age, curves)
    return lm.Leaf(attach=(0.0, 0.0, shape.sheath_length_m), azimuth_rad=0.0,
                   angle_from_axis_rad=shape.angle_from_axis_rad, sheath_length_m=shape.sheath_length_m,
                   blade_length_m=shape.blade_length_m, blade_width_m=shape.blade_width_m, unroll=shape.unroll,
                   arch_rad=shape.arch_rad)


SHOOT = lm.Tiller(base=(0.0, 0.0, 0.0), direction=(0.0, 0.0, 1.0))


def reference_leaf(age: float, p: lm.GeometryParams, curves: lc.CurveParams = lc.CurveParams(),
                   outline: lm.Outline = lm.leaf_width) -> ReferenceLeaf:
    leaf = reference_record(age, curves)
    rows = lm.leaf_rows(leaf, SHOOT, lm.sheath_radius(age, curves.elongation_age, p), p, outline=outline)
    positions = tuple(q for row in (*rows.sheath, *rows.blade) for q in row)
    return ReferenceLeaf(positions=positions, shape=lc.leaf_shape(age, curves),
                         direction=dir_from(0.0, leaf.angle_from_axis_rad),
                         start=BladeStart(rows.blade[0][p.cross_segments // 2], leaf.blade_length_m))
