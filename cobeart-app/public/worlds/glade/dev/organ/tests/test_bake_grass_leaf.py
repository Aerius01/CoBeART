"""The single-leaf bake: determinism, the committed files, UVs and the JavaScript loader."""
from __future__ import annotations

import dataclasses
import json
import math
import subprocess

import pytest

from organ_support import ASSETS_DIR, DEV_DIR, TIMEOUT_S

import bake_stock_leaf
from bake_grass_leaf import GRASS_LEAF
import leaf_curves as lc
import leaf_bake as lb
import leaf_mesh as lm
import reference as ref
from decline import KIND_SHEATH
from vat_writer import decode_vat, encode_vat

NODE_SCRIPT = """
import { readFileSync } from 'node:fs';
const { parseVat, decodeBlock } = await import(process.argv[1]);
const bytes = readFileSync(process.argv[2]);
const vat = parseVat(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
for (const block of vat.blocks.values()) decodeBlock(block);
console.log(JSON.stringify({ species: vat.species, version: vat.speciesVersion, vertices: vat.vertexCount,
  organs: vat.organCount, stages: vat.stageTimes, blocks: [...vat.blocks.keys()], params: vat.speciesParams }));
"""


def test_committed_bake_is_reproduced_byte_for_byte() -> None:
    first = encode_vat(lb.bake(GRASS_LEAF))
    assert first == encode_vat(lb.bake(GRASS_LEAF))
    assert first == (ASSETS_DIR / GRASS_LEAF.output).read_bytes()


def test_javascript_loader_parses_the_bake() -> None:
    loader = DEV_DIR.parent / "render" / "vat.mjs"
    result = subprocess.run(["node", "--input-type=module", "-e", NODE_SCRIPT, str(loader),
                             str(ASSETS_DIR / GRASS_LEAF.output)],
                            capture_output=True, text=True, timeout=TIMEOUT_S)
    assert result.returncode == 0, result.stderr
    vat = json.loads(result.stdout)
    assert (vat["species"], vat["version"], vat["vertices"], vat["organs"]) == ("grass_leaf", 1, 40, 1)
    assert vat["stages"] == [i * 0.25 for i in range(29)]
    assert set(vat["blocks"]) == {"position", "normal", "organ", "kind", "s", "uv", "collar", "direction", "arch",
                                  "sheath_length", "blade_length"}
    assert vat["params"]["v_collar"] == pytest.approx(0.08 / 0.28)
    assert vat["params"]["geometry"]["collar_bend"] == 0.15
    assert vat["params"]["params"]["V_DEAD"] == 0.15


def test_mature_sheath_is_round() -> None:
    """The sheath's cross-section halfway up the committed full bake: it encloses an area and is as deep as wide."""
    plant = decode_vat((ASSETS_DIR / "grass_leaf.vat.glb").read_bytes())
    geometry = lm.GeometryParams(**plant.species_params["geometry"])
    positions = next(b.values for b in plant.blocks if b.name == "position")
    mature = positions[-3 * geometry.leaf_vertex_count:]
    n = geometry.cross_segments + 1
    assert geometry.sheath_rows == 1  # the sheath is then the band from row 0 to the collar row
    ring = [((mature[3 * j] + mature[3 * (j + n)]) / 2, (mature[3 * j + 1] + mature[3 * (j + n) + 1]) / 2)
            for j in range(n)]
    collar_radius = lm.sheath_radius(lb.STAGE_AGES[-1], lc.CurveParams().elongation_age, geometry)
    radius = collar_radius * (geometry.sheath_taper + 1.0) / 2
    area = abs(math.fsum(ax * by - bx * ay for (ax, ay), (bx, by) in zip(ring, ring[1:] + ring[:1]))) / 2
    assert area >= 1.5 * radius ** 2
    depth, width = (max(c) - min(c) for c in zip(*ring))  # the midrib lies toward +X
    assert depth / width == pytest.approx(1.0, abs=0.2)


@pytest.mark.parametrize("leaf", [GRASS_LEAF, dataclasses.replace(GRASS_LEAF, mesh=lm.GeometryParams()),
                                  bake_stock_leaf.STOCK_LEAF], ids=["grass", "fine grass", "stock"])
def test_v_follows_the_length_and_is_continuous_at_the_collar(leaf: lb.LeafSpecies) -> None:
    geometry, v_collar = leaf.mesh, leaf.v_collar
    uvs = lb.leaf_uvs(leaf)
    for (u, v), kind, s in zip(uvs, ref.vertex_kinds(geometry), ref.vertex_s(geometry)):
        assert 0.0 <= u <= 1.0
        assert v == pytest.approx(v_collar * s if kind == KIND_SHEATH else v_collar + (1 - v_collar) * s)
    collar = geometry.sheath_vertex_count  # the sheath's top is blade row 0: s = 1 above, s = 0 on the blade
    assert uvs[collar][1] == pytest.approx(v_collar)
    widest = max(leaf.u_share(s) for s in ref.vertex_s(geometry))
    assert max(u for u, _ in uvs) - min(u for u, _ in uvs) == pytest.approx(widest)
    left, right = uvs[collar][0], uvs[collar + geometry.cross_segments][0]
    assert (left, right) == pytest.approx((uvs[0][0], uvs[geometry.cross_segments][0]))
    assert left + right == pytest.approx(1.0)
