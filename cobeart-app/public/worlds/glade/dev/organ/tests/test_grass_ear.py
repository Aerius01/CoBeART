"""The seed head's bake: the committed file, and its shape from the closed brush to wilted."""
from __future__ import annotations

import numpy as np
import pytest
from numpy.typing import NDArray

from organ_support import ASSETS_DIR, Baked

import bake_grass_ear as be
import ear_mesh as em
from vat_writer import encode_vat

Floats = NDArray[np.float64]
UNFOLDS = 0.45


@pytest.fixture(scope="module")
def ear() -> Baked:
    return Baked("grass_ear.vat.glb")


def width(ear: Baked, time: float) -> float:
    points = ear.at("position", time)
    return float(np.hypot(points[:, 0], points[:, 1]).max())


def test_committed_bake_is_reproduced_byte_for_byte() -> None:
    first = encode_vat(be.bake())
    assert first == encode_vat(be.bake()) == (ASSETS_DIR / be.OUTPUT).read_bytes()


def test_layout_is_that_of_the_stock_flower(ear: Baked) -> None:
    plant, stock = ear.plant, Baked("stock_flower.vat.glb").plant
    assert (plant.species, plant.species_version) == ("grass_ear", 1)
    assert plant.frame == stock.frame
    assert plant.stage_times == stock.stage_times
    assert [(b.name, b.domain, b.timing, b.components, b.storage) for b in plant.blocks] == [
        (b.name, b.domain, b.timing, b.components, b.storage) for b in stock.blocks]
    assert plant.species_params == {"stalk_z": -0.8, "opening_stages": 20, "unfolds": UNFOLDS,
                                    "colouring": "seed_head"}
    assert len(ear.triangles) <= 250
    assert set(ear["part"][:, 0]) == {em.PART_BRANCH, em.PART_SPIKELET}


def test_head_stays_in_its_bounds_at_every_stage(ear: Baked) -> None:
    for time in ear.plant.stage_times:
        z = ear.at("position", time)[:, 2]
        assert z.min() == pytest.approx(-0.8, abs=3e-3), (time, "the stalk ends there")
        assert z.max() <= 0.86, time
        assert width(ear, time) <= 1.0, time


def test_brush_lengthens_closed_then_spreads_steadily(ear: Baked) -> None:
    times = ear.plant.stage_times[:-1]
    closed = [t for t in times if t <= UNFOLDS]
    assert max(width(ear, t) for t in closed) < 0.12
    assert (np.diff([ear.at("position", t)[:, 2].max() for t in closed]) > 0.0).all()
    assert (np.diff([width(ear, t) for t in times if t >= UNFOLDS]) > 0.0).all()
    assert width(ear, 1.0) > 0.75


def test_open_head_is_a_pyramid_with_its_spikelets_outside(ear: Baked) -> None:
    points = ear.at("position", 1.0)
    reach = np.hypot(points[:, 0], points[:, 1])
    low, middle, high = (reach[(points[:, 2] > a) & (points[:, 2] <= b)].max()
                         for a, b in ((-0.8, -0.3), (-0.3, 0.2), (0.45, 0.9)))
    assert low > middle > high
    spikelets = ear["part"][:, 0] == em.PART_SPIKELET
    assert np.median(reach[spikelets & (points[:, 2] < 0.2)]) > 0.35


def test_wilted_head_droops_and_closes_up(ear: Baked) -> None:
    assert width(ear, 2.0) < 0.85 * width(ear, 1.0)
    assert ear.at("position", 2.0)[:, 2].max() < ear.at("position", 1.0)[:, 2].max() - 0.05


def test_pieces_are_closed_bodies_with_normals_that_widen_them(ear: Baked) -> None:
    half_width = ear["uv"][:, 0]
    assert half_width.min() > 0.0 and ear["uv"][:, 1].min() == 0.0 and ear["uv"][:, 1].max() == 1.0
    for time in ear.plant.stage_times:
        points, normals = ear.at("position", time), ear.at("normal", time)
        a, b, c = (points[ear.triangles[:, k]] for k in range(3))
        faces = np.cross(b - a, c - a)
        outward = normals[ear.triangles].sum(axis=1)
        assert (np.einsum("ij,ij->i", faces, outward) > 0.0).all(), (time, "counter-clockwise from outside")
        # Moved along their normals the vertices of a ring stay a ring, wider by what they moved.
        rings = ear["uv"][:, 1] == 0.0
        rings &= ear["part"][:, 0] == em.PART_BRANCH
        ring = normals[rings].reshape(-1, em.SIDES, 3)
        assert np.abs(ring.sum(axis=1)).max() < 1e-3, time


def test_time_outside_the_bake_is_refused() -> None:
    with pytest.raises(ValueError, match=r"got 1\.5"):
        em.ear_vertices(1.5)
