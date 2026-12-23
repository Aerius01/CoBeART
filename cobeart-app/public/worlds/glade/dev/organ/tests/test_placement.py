"""The placement function against leaf_mesh.leaf_rows, on a made-up leaf."""
from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass, replace

import pytest

import leaf_mesh as lm
import reference as ref
from decline import KIND_BLADE, dir_from, rotate, to_tiller_frame
from placement import BladeStart, LeafRecord, place_vertex

STEP_BEND = 1e-9  # collar_bend this small turns leaf_rows' blade rigidly to its angle above row 0


def flat(rows: lm.LeafRows) -> list[lm.Vec3]:
    return [q for row in (*rows.sheath, *rows.blade) for q in row]


def place_all(positions: Sequence[lm.Vec3], p: lm.GeometryParams, start: BladeStart,
              record: LeafRecord) -> list[lm.Vec3]:
    return [place_vertex(q, k, s, start, record)
            for q, k, s in zip(positions, ref.vertex_kinds(p), ref.vertex_s(p))]


def blade_area(vertices: Sequence[lm.Vec3], p: lm.GeometryParams) -> float:
    n = p.cross_segments + 1
    blade = vertices[p.sheath_vertex_count:]
    area = 0.0
    for r in range(p.blade_segments):
        for j in range(p.cross_segments):
            a, b, c, d = (blade[r * n + j], blade[(r + 1) * n + j], blade[(r + 1) * n + j + 1], blade[r * n + j + 1])
            u, v = [c[k] - a[k] for k in range(3)], [d[k] - b[k] for k in range(3)]
            area += 0.5 * math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
    return area


@dataclass(frozen=True)
class Made:
    """A made-up leaf as a record and as the leaf_rows positions it must equal."""
    record: LeafRecord
    reference: ref.ReferenceLeaf
    truth: list[lm.Vec3]
    params: lm.GeometryParams
    side: lm.Vec3


def made_leaf(p: lm.GeometryParams, enclosed_fraction: float = 0.0) -> Made:
    """Azimuth, tilted axis, angle offset, scale and sheath offset all non-zero; no twist."""
    age, k, offset, delta, azimuth = 3.3, 0.7, 0.012, 0.3, 2.1
    base, axis = (0.05, -0.03, 0.01), dir_from(-0.8, 0.35)
    step = replace(p, collar_bend=STEP_BEND)
    reference = ref.reference_leaf(age, step)
    shape = reference.shape
    sheath = k * shape.sheath_length_m + offset
    leaf = replace(ref.reference_record(age),
                   attach=tuple(base[i] + axis[i] * sheath for i in range(3)), azimuth_rad=azimuth,
                   angle_from_axis_rad=shape.angle_from_axis_rad + delta, sheath_length_m=sheath,
                   blade_length_m=k * shape.blade_length_m, blade_width_m=k * shape.blade_width_m)
    enclosed = enclosed_fraction * leaf.blade_length_m
    record = LeafRecord(id="made", base=base, axis=axis, azimuth_rad=azimuth, angle_offset_rad=delta, scale=k,
                        sheath_offset_m=offset, age=age, enclosed_m=enclosed, health=1.0, fade=0.0, phase=0.0)
    tiller = replace(ref.SHOOT, base=base, direction=axis)
    truth = flat(lm.leaf_rows(leaf, tiller, k * lm.sheath_radius(age, 2.0, p), 0.0,
                              replace(step, min_width_m=k * p.min_width_m), emergence_m=sheath + enclosed))
    side = to_tiller_frame((-math.sin(azimuth), math.cos(azimuth), 0.0), axis)
    return Made(record, reference, truth, step, side)


@pytest.mark.parametrize("sheath_rows", [1, 3])
def test_made_leaf_matches_leaf_rows(sheath_rows: int) -> None:
    made = made_leaf(replace(ref.MESH, sheath_rows=sheath_rows))
    p = made.params
    placed = place_all(made.reference.positions, p, made.reference.start, made.record)
    first = p.sheath_vertex_count
    mid = first + p.cross_segments // 2
    for i, (got, want) in enumerate(zip(placed, made.truth)):
        if first <= i <= first + p.cross_segments:  # leaf_rows leaves row 0 (s = 0) unturned; placement turns it
            arm = [want[c] - made.truth[mid][c] for c in range(3)]
            turned = rotate(arm, made.side, made.record.angle_offset_rad)
            want = tuple(made.truth[mid][c] + turned[c] for c in range(3))
        assert got == pytest.approx(want, abs=1e-9), i


@pytest.mark.parametrize("field,value", [("azimuth_rad", -2.1), ("angle_offset_rad", -0.3), ("sheath_offset_m", -0.012),
                                         ("scale", 0.8)])
def test_made_leaf_detects_a_wrong_value(field: str, value: float) -> None:
    made = made_leaf(ref.MESH)
    placed = place_all(made.reference.positions, made.params, made.reference.start,
                       replace(made.record, **{field: value}))
    assert max(math.dist(a, b) for a, b in zip(placed, made.truth)) > 0.005


@pytest.mark.parametrize("fraction", [0.4, 1.0, 1.7])
def test_enclosed_blade_slides_and_shortens(fraction: float) -> None:
    made = made_leaf(ref.MESH, fraction)
    p = made.params
    start = made.reference.start
    whole = place_all(made.reference.positions, p, start, replace(made.record, enclosed_m=0.0))
    placed = place_all(made.reference.positions, p, start, made.record)
    mid = p.sheath_vertex_count + p.cross_segments // 2
    assert placed[mid] == pytest.approx(made.truth[mid], abs=1e-9)
    assert placed[:p.sheath_vertex_count] == whole[:p.sheath_vertex_count]
    free = max(1.0 - fraction, 0.0)
    for i in range(p.sheath_vertex_count, p.leaf_vertex_count):
        assert math.dist(placed[i], placed[mid]) == pytest.approx(free * math.dist(whole[i], whole[mid]), abs=1e-9)
    if free == 0.0:
        assert blade_area(placed, p) == 0.0


def test_bad_vertex_inputs_raise() -> None:
    made = made_leaf(ref.MESH)
    with pytest.raises(ValueError, match="kind"):
        place_vertex((0.0, 0.0, 0.0), 2, 0.0, made.reference.start, made.record)
    with pytest.raises(ValueError, match="vertex s"):
        place_vertex((0.0, 0.0, 0.0), KIND_BLADE, 1.5, made.reference.start, made.record)
