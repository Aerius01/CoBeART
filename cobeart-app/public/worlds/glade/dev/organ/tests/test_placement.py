"""The placement function against leaf_rows (../../plant/grass_geometry.py), on the clump and on a made-up leaf."""
from __future__ import annotations

import math
import statistics
from collections.abc import Sequence
from dataclasses import dataclass, replace
from pathlib import Path

import pytest

from organ_support import ASSETS_DIR, export_grass

import reference as ref  # noqa: E402
import grass_geometry as gg  # noqa: E402
from bake_grass_leaf import STAGE_AGES  # noqa: E402
from clump import CLUMP_TIME, clump_records  # noqa: E402
from decline import KIND_BLADE, dir_from, rotate, to_tiller_frame  # noqa: E402
from placement import BladeStart, LeafRecord, place_vertex  # noqa: E402
from vat_writer import decode_vat  # noqa: E402

MESHES = {"24": (ref.MESH, "grass_leaf.vat.glb"), "15": (ref.LIGHT_MESH, "grass_leaf_light.vat.glb")}
UNENCLOSED_MEDIAN_M, UNENCLOSED_MAX_M = 0.002, 0.008
STEP_BEND = 1e-9  # collar_bend this small turns leaf_rows' blade rigidly to its angle above row 0


@pytest.fixture(scope="module")
def table(tmp_path_factory: pytest.TempPathFactory) -> gg.OrganTable:
    return gg.load_table(export_grass(tmp_path_factory.mktemp("organs") / "grass.json"))


def flat(rows: gg.LeafRows) -> list[gg.Vec3]:
    return [q for row in (*rows.sheath, *rows.blade) for q in row]


def place_all(positions: Sequence[gg.Vec3], p: gg.GeometryParams, start: BladeStart,
              record: LeafRecord) -> list[gg.Vec3]:
    return [place_vertex(q, k, s, start, record)
            for q, k, s in zip(positions, ref.vertex_kinds(p), ref.vertex_s(p))]


def baked_leaf(path: Path, age: float) -> tuple[list[gg.Vec3], BladeStart]:
    """The committed bake at `age`, blended between its two stages as the shader will."""
    plant = decode_vat(path.read_bytes())
    blocks = {b.name: b.values for b in plant.blocks}
    age = min(age, STAGE_AGES[-1])
    i = min(int(age / 0.25), len(STAGE_AGES) - 2)
    w = (age - STAGE_AGES[i]) / 0.25

    def at(name: str) -> list[float]:
        values = blocks[name]
        n = len(values) // len(STAGE_AGES)
        return [(1 - w) * a + w * b for a, b in zip(values[i * n:(i + 1) * n], values[(i + 1) * n:(i + 2) * n])]

    flat_positions = at("position")
    positions = [(flat_positions[k], flat_positions[k + 1], flat_positions[k + 2])
                 for k in range(0, len(flat_positions), 3)]
    x, y, z = at("collar")
    return positions, BladeStart((x, y, z), at("blade_length")[0])


def blade_area(vertices: Sequence[gg.Vec3], p: gg.GeometryParams) -> float:
    n = p.cross_segments + 1
    blade = vertices[p.sheath_vertex_count:]
    area = 0.0
    for r in range(p.blade_segments):
        for j in range(p.cross_segments):
            a, b, c, d = (blade[r * n + j], blade[(r + 1) * n + j], blade[(r + 1) * n + j + 1], blade[r * n + j + 1])
            u, v = [c[k] - a[k] for k in range(3)], [d[k] - b[k] for k in range(3)]
            area += 0.5 * math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
    return area


@pytest.mark.parametrize("source", ["exact", "baked"])
@pytest.mark.parametrize("mesh", MESHES)
def test_clump_matches_leaf_rows(table: gg.OrganTable, mesh: str, source: str) -> None:
    p, bake_name = MESHES[mesh]
    sample = gg.sample_at(table, CLUMP_TIME)
    emergence = gg.emergence_heights(sample)
    distances: dict[str, list[float]] = {"unenclosed": [], "partly": [], "full": []}
    for record in clump_records(table):
        leaf = sample.leaves[record.id]
        twist, _ = gg._leaf_draws(table.seed, leaf.id, p)
        truth = flat(gg.leaf_rows(leaf, sample.tillers[leaf.tiller], gg.sheath_radius(leaf.age, 2.0, p), twist, p,
                                  emergence_m=emergence[leaf.id]))
        if source == "exact":
            reference = ref.reference_leaf(min(leaf.age, STAGE_AGES[-1]), p)
            positions, start = list(reference.positions), reference.start
        else:
            positions, start = baked_leaf(ASSETS_DIR / bake_name, leaf.age)
        placed = place_all(positions, p, start, record)
        group = ("unenclosed" if record.enclosed_m <= 0.0 else
                 "full" if record.enclosed_m >= leaf.blade_length_m else "partly")
        if group == "full":
            assert blade_area(placed, p) == pytest.approx(0.0, abs=1e-12), leaf.id
        distances[group].extend(math.dist(a, b) for a, b in zip(placed, truth))
    for group, values in distances.items():
        assert values, group
        print(f"{mesh} {source} {group}: n={len(values)} median {1000 * statistics.median(values):.2f} mm, "
              f"max {1000 * max(values):.2f} mm")
    assert statistics.median(distances["unenclosed"]) <= UNENCLOSED_MEDIAN_M
    assert max(distances["unenclosed"]) <= UNENCLOSED_MAX_M


@dataclass(frozen=True)
class Made:
    """A made-up leaf as a record and as the leaf_rows positions it must equal."""
    record: LeafRecord
    reference: ref.ReferenceLeaf
    truth: list[gg.Vec3]
    params: gg.GeometryParams
    side: gg.Vec3


def made_leaf(p: gg.GeometryParams, enclosed_fraction: float = 0.0) -> Made:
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
    truth = flat(gg.leaf_rows(leaf, tiller, k * gg.sheath_radius(age, 2.0, p), 0.0,
                              replace(step, min_width_m=k * p.min_width_m), emergence_m=sheath + enclosed))
    side = to_tiller_frame((-math.sin(azimuth), math.cos(azimuth), 0.0), axis)
    return Made(record, reference, truth, step, side)


@pytest.mark.parametrize("sheath_rows", [1, 3])
@pytest.mark.parametrize("mesh", MESHES)
def test_made_leaf_matches_leaf_rows(mesh: str, sheath_rows: int) -> None:
    made = made_leaf(replace(MESHES[mesh][0], sheath_rows=sheath_rows))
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
