"""The stand-in textures: sizes, alpha, colours, determinism and the committed files."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest

from organ_support import TEXTURE_DIR, decode_png

import textures as tx


@pytest.fixture(scope="module")
def manifest() -> dict[str, object]:
    return json.loads((TEXTURE_DIR / "variants.json").read_text(encoding="utf-8"))


def test_manifest(manifest: dict[str, object]) -> None:
    assert manifest["size"] == [128, 1024]
    assert manifest["v_collar"] == pytest.approx(0.08 / 0.28)
    assert manifest["stages"] == ["healthy", "withered"]
    variants = manifest["variants"]
    assert len(variants) >= 4 and {"split_tip", "frayed"} <= set(variants)


def test_every_variant_has_both_images_with_cut_outs(manifest: dict[str, object]) -> None:
    collar = int(manifest["v_collar"] * 1024)
    for name in manifest["variants"]:
        for state in manifest["stages"]:
            image = decode_png(TEXTURE_DIR / f"{name}_{state}.png")
            assert image.shape == (1024, 128, 4)
            alpha = image[:, :, 3]
            assert alpha.min() == 0 and alpha.max() == 255, (name, state)
            assert (alpha[:collar] == 255).all(), "the sheath is not cut"
            assert (alpha == 255).mean() > 0.9, "only tips, tears and frays are cut out"
            assert image[alpha == 0][:, :3].sum(axis=1).min() > 40, "colour continues under transparent pixels"


def test_rows_run_from_the_sheath_base_to_the_tip() -> None:
    image = decode_png(TEXTURE_DIR / "split_tip_healthy.png").astype(float)
    np.testing.assert_allclose(image[10:200, :, :3].mean(axis=(0, 1)) / 255, tx.STEM, atol=0.04)
    np.testing.assert_allclose(image[400:800, :, :3].mean(axis=(0, 1)) / 255, tx.LEAF_TOP, atol=0.04)
    assert image[-1, :, 3].min() == 0


def test_committed_files_are_reproduced_byte_for_byte(tmp_path: Path) -> None:
    first = tx.write_textures(tmp_path / "a")
    second = tx.write_textures(tmp_path / "b")
    assert sorted(p.name for p in first) == sorted(p.name for p in TEXTURE_DIR.iterdir())
    for one, two in zip(first, second):
        assert one.read_bytes() == two.read_bytes() == (TEXTURE_DIR / one.name).read_bytes(), one.name
