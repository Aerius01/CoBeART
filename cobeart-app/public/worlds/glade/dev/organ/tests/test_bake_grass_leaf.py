"""The single-leaf bake: determinism, the committed files, UVs and the JavaScript loader."""
from __future__ import annotations

import json
import math
import subprocess

import pytest

from organ_support import ASSETS_DIR, DEV_DIR, TIMEOUT_S

import bake_grass_leaf as bk  # noqa: E402
import reference as ref  # noqa: E402
from decline import KIND_SHEATH  # noqa: E402
import leaf_curves as lc  # noqa: E402
from leaf_curves import V_COLLAR  # noqa: E402
from vat_writer import decode_vat, encode_vat  # noqa: E402

NODE_SCRIPT = """
import { readFileSync } from 'node:fs';
const { parseVat, decodeBlock } = await import(process.argv[1]);
const bytes = readFileSync(process.argv[2]);
const vat = parseVat(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
for (const block of vat.blocks.values()) decodeBlock(block);
console.log(JSON.stringify({ species: vat.species, version: vat.speciesVersion, vertices: vat.vertexCount,
  organs: vat.organCount, stages: vat.stageTimes, blocks: [...vat.blocks.keys()], params: vat.speciesParams }));
"""


@pytest.mark.parametrize("name,geometry", bk.OUTPUTS)
def test_committed_bake_is_reproduced_byte_for_byte(name: str, geometry: object) -> None:
    first = encode_vat(bk.bake(geometry))
    assert first == encode_vat(bk.bake(geometry))
    assert first == (ASSETS_DIR / name).read_bytes()


@pytest.mark.parametrize("name,vertices", [("grass_leaf.vat.glb", 40), ("grass_leaf_light.vat.glb", 15)])
def test_javascript_loader_parses_the_bake(name: str, vertices: int) -> None:
    loader = DEV_DIR.parent / "render" / "grass" / "vat.mjs"
    result = subprocess.run(["node", "--input-type=module", "-e", NODE_SCRIPT, str(loader), str(ASSETS_DIR / name)],
                            capture_output=True, text=True, timeout=TIMEOUT_S)
    assert result.returncode == 0, result.stderr
    vat = json.loads(result.stdout)
    assert (vat["species"], vat["version"], vat["vertices"], vat["organs"]) == ("grass_leaf", 1, vertices, 1)
    assert vat["stages"] == [i * 0.25 for i in range(29)]
    assert set(vat["blocks"]) == {"position", "normal", "organ", "kind", "s", "uv", "collar", "direction", "arch",
                                  "sheath_length", "blade_length"}
    assert vat["params"]["v_collar"] == pytest.approx(0.08 / 0.28)
    assert vat["params"]["geometry"]["collar_bend"] == 0.15
    assert vat["params"]["params"]["V_DEAD"] == 0.15


def test_mature_sheath_is_round() -> None:
    """The sheath's cross-section halfway up the committed full bake: it encloses an area and is as deep as wide."""
    plant = decode_vat((ASSETS_DIR / "grass_leaf.vat.glb").read_bytes())
    geometry = ref.gg.GeometryParams(**plant.species_params["geometry"])
    positions = next(b.values for b in plant.blocks if b.name == "position")
    mature = positions[-3 * geometry.leaf_vertex_count:]
    n = geometry.cross_segments + 1
    assert geometry.sheath_rows == 1  # the sheath is then the band from row 0 to the collar row
    ring = [((mature[3 * j] + mature[3 * (j + n)]) / 2, (mature[3 * j + 1] + mature[3 * (j + n) + 1]) / 2)
            for j in range(n)]
    collar_radius = ref.gg.sheath_radius(bk.STAGE_AGES[-1], lc.CurveParams().elongation_age, geometry)
    radius = collar_radius * (geometry.sheath_taper + 1.0) / 2
    area = abs(math.fsum(ax * by - bx * ay for (ax, ay), (bx, by) in zip(ring, ring[1:] + ring[:1]))) / 2
    assert area >= 1.5 * radius ** 2
    depth, width = (max(c) - min(c) for c in zip(*ring))  # the midrib lies toward +X
    assert depth / width == pytest.approx(1.0, abs=0.2)


@pytest.mark.parametrize("geometry", [ref.MESH, ref.LIGHT_MESH, ref.gg.GeometryParams()])
def test_v_follows_the_length_and_is_continuous_at_the_collar(geometry: ref.gg.GeometryParams) -> None:
    uvs = bk.leaf_uvs(geometry)
    for (u, v), kind, s in zip(uvs, ref.vertex_kinds(geometry), ref.vertex_s(geometry)):
        assert 0.0 <= u <= 1.0
        assert v == pytest.approx(V_COLLAR * s if kind == KIND_SHEATH else V_COLLAR + (1 - V_COLLAR) * s)
    collar = geometry.sheath_vertex_count  # the sheath's top is blade row 0: s = 1 above, s = 0 on the blade
    assert uvs[collar][1] == pytest.approx(V_COLLAR * 1.0)
    assert [u for u, _ in uvs[:geometry.cross_segments + 1]][::geometry.cross_segments] == [0.0, 1.0]
