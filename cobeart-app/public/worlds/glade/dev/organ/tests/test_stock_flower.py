"""The stock's flower bake: the committed file, and its shape from bud to wilted."""
from __future__ import annotations

import numpy as np
import pytest
from numpy.typing import NDArray

from organ_support import ASSETS_DIR, Baked, decode_png

import bake_stock_flower as bf
from vat_writer import encode_vat

Floats = NDArray[np.float64]


@pytest.fixture(scope="module")
def flower() -> Baked:
    return Baked("stock_flower.vat.glb")


def is_petal(flower: Baked) -> NDArray[np.bool_]:
    return flower["part"][:, 0] == bf.PART_PETAL


def petals(flower: Baked, time: float) -> Floats:
    """The points of the four petals: petal, point, xyz."""
    return flower.at("position", time)[is_petal(flower)].reshape(4, -1, 3)


def from_axis(points: Floats) -> Floats:
    return np.hypot(points[..., 0], points[..., 1])


def face_normals(flower: Baked, time: float) -> Floats:
    a, b, c = (flower.at("position", time)[flower.triangles[:, k]] for k in range(3))
    return np.cross(b - a, c - a)


def test_committed_bake_is_reproduced_byte_for_byte() -> None:
    first = encode_vat(bf.bake())
    assert first == encode_vat(bf.bake()) == (ASSETS_DIR / bf.OUTPUT).read_bytes()


def test_layout(flower: Baked) -> None:
    plant = flower.plant
    assert (plant.species, plant.species_version, plant.frame.up) == ("stock_flower", 1, "+Z")
    assert plant.stage_times == pytest.approx([*np.arange(21) / 20, 2.0])
    assert {(b.name, b.domain, b.timing, b.components, b.storage) for b in plant.blocks} == {
        ("position", "vertex", "stage", 3, "f16"), ("normal", "vertex", "stage", 3, "oct16"),
        ("organ", "vertex", "static", 1, "u32"), ("part", "vertex", "static", 1, "u32"),
        ("uv", "vertex", "static", 2, "f32")}
    assert len(flower.triangles) <= 120
    uv = flower["uv"]
    assert uv.min() >= 0.0 and uv.max() <= 1.0
    for time in plant.stage_times:
        calyx = flower.at("position", time)[~is_petal(flower)]
        assert calyx[:, 2].min() == pytest.approx(-0.8, abs=1e-3), "the stalk begins there"


def test_bud_stays_closed_and_grows(flower: Baked) -> None:
    tops = []
    for time in (t for t in flower.plant.stage_times if t <= 0.45):
        assert from_axis(petals(flower, time)).max() <= 0.35, time
        tops.append(flower.at("position", time)[:, 2].max())
    assert (np.diff(tops) > 0.0).all()


def test_colour_shows_at_the_tip_from_0_3(flower: Baked) -> None:
    def above_calyx(time: float) -> float:
        return petals(flower, time)[..., 2].max() - flower.at("position", time)[~is_petal(flower)][:, 2].max()

    assert all(above_calyx(t) < 0.0 for t in flower.plant.stage_times if t < 0.3)
    assert above_calyx(0.3) > 0.0
    for time in (t for t in flower.plant.stage_times if t < 0.3):  # and they do not stick out through its sides
        rings = flower.at("position", time)[~is_petal(flower)].reshape(5, 6, 3)
        flat_side = from_axis((rings + np.roll(rings, 1, axis=1)) / 2).min(axis=1)
        points = petals(flower, time).reshape(-1, 3)
        assert (from_axis(points) < np.interp(points[:, 2], rings[:, 0, 2], flat_side)).all(), time
    assert above_calyx(0.35) > 0.03
    assert above_calyx(0.45) > 0.2


def test_open_flower_has_radius_1_and_four_separate_petals_in_two_pairs(flower: Baked) -> None:
    points = petals(flower, 1.0)
    assert from_axis(points).max() == pytest.approx(1.0, abs=2e-3)
    assert np.abs(points[..., 2]).max() < 0.2, "nearly flat"
    sectors = []
    for petal in points:
        blade = petal[from_axis(petal) > 0.4]
        middle = np.arctan2(*blade.mean(axis=0)[1::-1])
        turn = (np.arctan2(blade[:, 1], blade[:, 0]) - middle + np.pi) % (2 * np.pi) - np.pi
        sectors.append((middle + turn.min(), middle + turn.max()))
    sectors.sort()
    gaps = np.array([b[0] - a[1] for a, b in zip(sectors, [*sectors[1:], tuple(x + 2 * np.pi for x in sectors[0])])])
    assert (gaps > 0.0).all(), "blades do not overlap"
    assert max(gaps[0], gaps[2]) < min(gaps[1], gaps[3]) or max(gaps[1], gaps[3]) < min(gaps[0], gaps[2])


def test_petals_have_a_notch_in_mesh_and_image(flower: Baked) -> None:
    v = flower["uv"][is_petal(flower)].reshape(4, -1, 2)
    for petal, uv in zip(petals(flower, 1.0), v):
        reach = from_axis(petal)
        rim = uv[:, 1] > 0.85
        middle = rim & (np.abs(uv[:, 0] - 0.5) < 0.02)
        assert middle.sum() == 1
        for side in (uv[:, 0] < 0.45, uv[:, 0] > 0.55):
            assert reach[rim & side].max() > reach[middle][0] + 0.03
    alpha = decode_png(ASSETS_DIR / "stock_flower" / "petal.png")[:, :, 3] >= 128
    end = np.where(alpha.any(axis=0), alpha.shape[0] - alpha[::-1].argmax(axis=0), 0)
    centre = alpha.shape[1] // 2
    assert min(end[:centre].max(), end[centre:].max()) > end[centre] + 3
    assert alpha.sum(axis=1).argmax() > 0.55 * alpha.shape[0], "broad in the outer half"
    assert alpha[int(0.2 * alpha.shape[0])].sum() < 0.45 * alpha.sum(axis=1).max(), "narrow claw"


def test_petals_hang_when_wilted(flower: Baked) -> None:
    rim = flower["uv"][is_petal(flower)].reshape(4, -1, 2)[..., 1] > 0.85
    wilted = petals(flower, 2.0)
    assert wilted[rim][:, 2].max() < -0.3
    assert from_axis(wilted).max() < 0.7


def test_no_triangle_is_flipped(flower: Baked) -> None:
    petal_faces = is_petal(flower)[flower.triangles[:, 0]]
    for time in (t for t in flower.plant.stage_times if 0.6 <= t <= 1.0):
        normals = face_normals(flower, time)
        shading = flower.at("normal", time)[flower.triangles]
        assert (np.einsum("ik,ijk->ij", normals, shading) > 0.0).all(), time
        centres = flower.at("position", time)[flower.triangles].mean(axis=1)
        outward = centres * (1.0, 1.0, 0.0) / np.maximum(from_axis(centres), 1e-9)[:, None]
        assert ((normals * outward).sum(axis=1)[~petal_faces] > 0.0).all(), "the calyx faces outward"
    later = face_normals(flower, 1.0)
    assert (later[petal_faces][:, 2] > 0.0).all(), "the open petals face up"
    for time in (t for t in reversed(flower.plant.stage_times) if 0.6 <= t < 1.0):  # and turn there without a jump
        normals = face_normals(flower, time)
        assert ((normals * later).sum(axis=1) > 0.0).all(), time
        later = normals


def test_petal_image_is_pale_and_yellow_at_the_throat_with_veins_and_streaks() -> None:
    image = decode_png(ASSETS_DIR / "stock_flower" / "petal.png") / 255.0
    pigment, white, yellow = (image[:, :, k] for k in range(3))
    centre = image.shape[1] // 2
    assert yellow[:10, centre].min() > 0.9 and yellow[60:].max() < 0.05
    assert white[:30, centre].min() > 0.9 and white[150:].max() < 0.05
    streaks = white[70, centre - 40:centre + 40]
    assert streaks.max() - streaks.min() > 0.3
    blade = pigment[100:150, centre - 50:centre + 50]
    assert np.median(blade) == pytest.approx(0.5, abs=0.06) and blade.max() > np.median(blade) + 0.15
