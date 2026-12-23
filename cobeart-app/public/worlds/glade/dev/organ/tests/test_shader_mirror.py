"""The leaf shader's wilting (render/glsl.mjs) must be the Python rule of decline.py."""
from __future__ import annotations

import dataclasses
import math
import re
from types import SimpleNamespace

import pytest

from organ_support import DEV_DIR

import decline
from bake_grass_leaf import DECLINE

SHADER = DEV_DIR.parent / "render" / "glsl.mjs"
TEXT = SHADER.read_text(encoding="utf-8")


def found(pattern: str) -> str:
    match = re.search(pattern, TEXT, re.DOTALL)
    assert match, f"{SHADER} has nothing matching {pattern!r}"
    return match.group(1)


def test_struct_fields_are_python_fields_in_order() -> None:
    names = re.findall(r"\bfloat\s+(\w+)\s*;", found(r"struct\s+DeclineParams\s*\{(.*?)\};"))
    python = [f.name for f in dataclasses.fields(decline.DeclineParams)]
    assert names == [n for n in python if n in names], f"{SHADER}: DeclineParams has {names}, decline.py {python}"


@pytest.mark.parametrize("h", [0.0, 0.1, 0.35, 0.5, 0.9, 1.0])
def test_leaf_look_equals_python(h: float) -> None:
    deg_to_rad = float(found(r"const\s+float\s+DEG_TO_RAD\s*=\s*([0-9.eE+-]+)\s*;"))
    assert deg_to_rad == pytest.approx(math.pi / 180.0, rel=1e-12)
    smoothstep_body = found(r"float smoothstep01\(float x\) \{\s*x = clamp\(x, 0\.0, 1\.0\);\s*return (.*?);")
    shader = {f.name: getattr(DECLINE, f.name) for f in dataclasses.fields(DECLINE)}
    names: dict[str, object] = {
        "u_decline": SimpleNamespace(**shader), "DEG_TO_RAD": deg_to_rad, "h": h,
        "smoothstep01": lambda x: eval(smoothstep_body, {"x": min(max(x, 0.0), 1.0)}),
    }
    names["shrivel"] = eval(found(r"Look leafLook\(float h\) \{\s*float shrivel = (.*?);"), names)
    values = [eval(v.strip(), names) for v in found(r"return Look\((.*?)\);").split(",")]
    assert values == pytest.approx(list(dataclasses.astuple(decline.look(h, DECLINE))), abs=1e-12)
