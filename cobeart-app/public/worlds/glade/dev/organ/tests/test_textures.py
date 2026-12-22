"""The stand-in textures: sizes, alpha, colours, determinism and the committed files."""
from __future__ import annotations

import json
import re
import struct
import zlib
from pathlib import Path

import numpy as np
import pytest
from numpy.typing import NDArray

from organ_support import DEV_DIR, TEXTURE_DIR

import textures as tx  # noqa: E402


def decode_png(path: Path) -> NDArray[np.uint8]:
    """An RGBA8 PNG with filter type 0 on every row (what textures.py writes)."""
    data = path.read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    width, height, depth, colour = struct.unpack(">IIBB", data[16:26])
    assert (depth, colour) == (8, 6), "8 bit RGBA"
    at, idat = 8, b""
    while at < len(data):
        length = struct.unpack(">I", data[at:at + 4])[0]
        if data[at + 4:at + 8] == b"IDAT":
            idat += data[at + 8:at + 8 + length]
        at += length + 12
    rows = np.frombuffer(zlib.decompress(idat), dtype=np.uint8).reshape(height, 1 + width * 4)
    assert not rows[:, 0].any()
    return rows[:, 1:].reshape(height, width, 4)


@pytest.fixture(scope="module")
def manifest() -> dict[str, object]:
    return json.loads((TEXTURE_DIR / "variants.json").read_text(encoding="utf-8"))


def test_manifest(manifest: dict[str, object]) -> None:
    assert manifest["size"] == [128, 1024]
    assert manifest["v_collar"] == pytest.approx(0.08 / 0.28)
    variants = manifest["variants"]
    assert len(variants) >= 4 and {"split_tip", "frayed"} <= set(variants)


def test_every_variant_has_both_images_with_cut_outs(manifest: dict[str, object]) -> None:
    collar = int(manifest["v_collar"] * 1024)
    for name in manifest["variants"]:
        for state in ("healthy", "withered"):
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


def test_colours_are_the_shaders() -> None:
    source = (DEV_DIR.parent / "render" / "grass" / "shader.mjs").read_text(encoding="utf-8")
    for name in ("LEAF_TOP", "STEM", "BROWN_TOP", "BROWN_STEM"):
        found = re.search(rf"const vec3 {name} = vec3\(([^)]*)\);", source)
        assert found, name
        assert tuple(float(c) for c in found.group(1).split(",")) == getattr(tx, name)


def test_committed_files_are_reproduced_byte_for_byte(tmp_path: Path) -> None:
    first = tx.write_textures(tmp_path / "a")
    second = tx.write_textures(tmp_path / "b")
    assert sorted(p.name for p in first) == sorted(p.name for p in TEXTURE_DIR.iterdir())
    for one, two in zip(first, second):
        assert one.read_bytes() == two.read_bytes() == (TEXTURE_DIR / one.name).read_bytes(), one.name
