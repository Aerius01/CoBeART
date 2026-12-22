"""The single-leaf bake: determinism, the committed files, UVs and the JavaScript loader."""
from __future__ import annotations

import json
import subprocess

import pytest

from organ_support import ASSETS_DIR, DEV_DIR, TIMEOUT_S

import bake_grass_leaf as bk  # noqa: E402
import reference as ref  # noqa: E402
from decline import KIND_SHEATH  # noqa: E402
from leaf_curves import V_COLLAR  # noqa: E402
from vat_writer import encode_vat  # noqa: E402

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


@pytest.mark.parametrize("name,vertices", [("grass_leaf.vat.glb", 24), ("grass_leaf_light.vat.glb", 15)])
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


@pytest.mark.parametrize("geometry", [ref.MESH, ref.LIGHT_MESH, ref.gg.GeometryParams()])
def test_v_follows_the_length_and_is_continuous_at_the_collar(geometry: ref.gg.GeometryParams) -> None:
    uvs = bk.leaf_uvs(geometry)
    for (u, v), kind, s in zip(uvs, ref.vertex_kinds(geometry), ref.vertex_s(geometry)):
        assert 0.0 <= u <= 1.0
        assert v == pytest.approx(V_COLLAR * s if kind == KIND_SHEATH else V_COLLAR + (1 - V_COLLAR) * s)
    collar = geometry.sheath_vertex_count  # the sheath's top is blade row 0: s = 1 above, s = 0 on the blade
    assert uvs[collar][1] == pytest.approx(V_COLLAR * 1.0)
    assert [u for u, _ in uvs[:geometry.cross_segments + 1]][::geometry.cross_segments] == [0.0, 1.0]
