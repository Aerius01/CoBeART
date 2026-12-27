"""The stock's leaf bake and its images: the committed files, the shape at drawing size, teeth and colours."""
from __future__ import annotations

import json
from itertools import groupby
from pathlib import Path

import numpy as np
import pytest
from numpy.typing import NDArray

from organ_support import ASSETS_DIR, Baked, decode_png

import stock_textures as st
from bake_stock_leaf import STOCK_LEAF, V_COLLAR, width_share
from leaf_bake import bake
from vat_writer import encode_vat

SCALE = 0.4  # drawing scale of a blade of 80 mm
STEM_RADIUS_M = 0.00075
FOLDER = ASSETS_DIR / "stock_leaf"


@pytest.fixture(scope="module")
def leaf() -> Baked:
    return Baked("stock_leaf.vat.glb")


@pytest.fixture(scope="module")
def grass() -> Baked:
    return Baked("grass_leaf.vat.glb")


@pytest.fixture(scope="module")
def blade(leaf: Baked) -> NDArray[np.float64]:
    """The full-grown blade in drawing size: rows, vertices across, xyz."""
    return SCALE * leaf["position"][-1][leaf["kind"][:, 0] == 1].reshape(-1, STOCK_LEAF.mesh.cross_segments + 1, 3)


def test_committed_files_are_reproduced_byte_for_byte(tmp_path: Path) -> None:
    first = encode_vat(bake(STOCK_LEAF))
    assert first == encode_vat(bake(STOCK_LEAF)) == (ASSETS_DIR / STOCK_LEAF.output).read_bytes()
    written = st.write_images(tmp_path / "a")
    again = st.write_images(tmp_path / "b")
    committed = [p for name in ("stock_leaf", "stock_flower") for p in (ASSETS_DIR / name).iterdir()]
    assert sorted(p.name for p in written) == sorted(p.name for p in committed)
    for one, two in zip(written, again):
        path = ASSETS_DIR / one.relative_to(tmp_path / "a")
        assert one.read_bytes() == two.read_bytes() == path.read_bytes(), one.name


def test_it_has_the_grass_leafs_blocks_and_middle_line(leaf: Baked, grass: Baked) -> None:
    assert (leaf.plant.species, leaf.plant.species_version) == ("stock_leaf", 1)
    assert leaf.plant.stage_times == grass.plant.stage_times

    def layout(baked: Baked) -> list[tuple[object, ...]]:
        return [(b.name, b.domain, b.timing, b.components, b.storage) for b in baked.plant.blocks]

    assert layout(leaf) == layout(grass)
    for name in ("sheath_length", "blade_length", "arch", "direction"):
        np.testing.assert_array_equal(leaf[name], grass[name], err_msg=name)
    assert len(leaf.triangles) <= len(grass.triangles)


def test_blade_is_14_mm_wide_and_widest_in_its_outer_half(leaf: Baked, blade: NDArray[np.float64]) -> None:
    width = np.linalg.norm(blade[:, -1] - blade[:, 0], axis=1)
    assert width.max() == pytest.approx(0.014, abs=0.0003)
    s = leaf["s"][leaf["kind"][:, 0] == 1].reshape(blade.shape[:2])[:, 0]
    assert 0.5 < s[width.argmax()] < 0.75
    assert width[0] < 0.2 * width.max(), "narrowed to a stalk"
    assert width[-1] < 0.05 * width.max(), "pointed"


def test_sheath_clasps_the_stem_without_a_collar(leaf: Baked, blade: NDArray[np.float64]) -> None:
    foot = SCALE * leaf["position"][-1][leaf["kind"][:, 0] == 0]
    ring = np.vstack((foot, blade[0]))
    distance = np.hypot(ring[:, 0], ring[:, 1])
    assert distance.min() > STEM_RADIUS_M and distance.max() < 1.6 * STEM_RADIUS_M
    middles = np.vstack([(row[:-1] + row[1:]) / 2 for row in (foot, blade[0])])
    assert np.hypot(middles[:, 0], middles[:, 1]).min() > STEM_RADIUS_M, "the stem shows through its flat faces"
    azimuth = np.arctan2(ring[:, 1], ring[:, 0])
    assert azimuth.max() - azimuth.min() < np.pi


@pytest.fixture(scope="module")
def images() -> dict[tuple[str, str], NDArray[np.float64]]:
    manifest = json.loads((FOLDER / "variants.json").read_text(encoding="utf-8"))
    assert manifest == {"size": [128, 512], "v_collar": V_COLLAR, "variants": ["few_teeth", "toothed", "bitten"],
                        "stages": ["healthy", "yellow", "withered"]}
    out = {(v, s): decode_png(FOLDER / f"{v}_{s}.png") / 255.0 for v in manifest["variants"]
           for s in manifest["stages"]}
    assert all(image.shape == (512, 128, 4) for image in out.values())
    return out


def test_each_side_has_two_to_four_teeth_that_reach_the_mesh(
        images: dict[tuple[str, str], NDArray[np.float64]]) -> None:
    t = ((np.arange(512) + 0.5) / 512 - V_COLLAR) / (1.0 - V_COLLAR)
    mesh_edge = np.array([64.0 * (1.0 - width_share(min(max(s, 0.0), 1.0))) for s in t])
    rows = (t > 0.36) & (t < 0.88)
    for variant in ("few_teeth", "toothed", "bitten"):
        alpha = images[variant, "healthy"][:, :, 3]
        for side in (alpha, alpha[:, ::-1]):
            inset = (side >= 0.5).argmax(axis=1) - mesh_edge
            touches = [is_tooth for is_tooth, _ in groupby(inset[rows] < 1.6)]
            assert 2 <= sum(touches) <= 4, variant
            assert inset[rows].max() > 5, "the edge between the teeth is drawn in"


def test_stages_share_the_outline_and_go_from_green_to_yellow_to_straw(
        images: dict[tuple[str, str], NDArray[np.float64]]) -> None:
    for variant in ("few_teeth", "toothed", "bitten"):
        healthy, yellow, withered = (images[variant, s] for s in ("healthy", "yellow", "withered"))
        np.testing.assert_array_equal(healthy[:, :, 3], yellow[:, :, 3])
        np.testing.assert_array_equal(healthy[:, :, 3], withered[:, :, 3])
        green, edge, middle, straw = (image[250:400, columns, :3].mean(axis=(0, 1)) for image, columns in (
            (healthy, slice(30, 98)), (yellow, slice(20, 36)), (yellow, slice(66, 74)), (withered, slice(30, 98))))
        assert green[1] > 1.3 * green[0] and green[1] > 2.0 * green[2]
        assert edge[0] > edge[1] > 2.0 * edge[2], "yellow"
        assert middle[1] > middle[0], "a rest of green at the midrib"
        assert straw[0] > straw[1] > straw[2] > 0.3
        for image in (healthy, yellow, withered):
            assert image[image[:, :, 3] == 0][:, :3].max(axis=1).min() > 0.3, "colour goes on where it is cut"
