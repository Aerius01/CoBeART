"""The age curves against an L-Py export of grass.lpy with every jitter 0 (lpy env)."""
from __future__ import annotations

import json
from dataclasses import asdict, fields
from pathlib import Path
from typing import Any

import pytest

from organ_support import DEV_DIR, run_python

import leaf_curves as lc  # noqa: E402
from bake_grass_leaf import DECLINE  # noqa: E402
from decline import DeclineParams  # noqa: E402

# One main shoot that never turns a leaf over, sampled at every step of T_END = 12, DT = 0.05.
OVERRIDES = {"AZIMUTH_JITTER_RAD": 0.0, "SHEATH_JITTER": 0.0, "BLADE_JITTER": 0.0, "WIDTH_JITTER": 0.0,
             "ANGLE_JITTER_DEG": 0.0, "SENESCENCE_JITTER": 0.0, "MAX_TILLERS": 0, "LIVE_LEAVES": 100}
SCRIPT = """
import json, sys
from dataclasses import asdict
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import export_organs as eo
from openalea.lpy import Lsystem
model = Path(sys.argv[1]) / "grass.lpy"
lsystem = Lsystem(str(model), json.loads(sys.argv[2]))
info = eo.read_model_info(lsystem, model)
track = eo.derive_track(lsystem, info, 241)
Path(sys.argv[3]).write_text(json.dumps(eo.build_document(info, track)))
"""


@pytest.fixture(scope="module")
def plain(tmp_path_factory: pytest.TempPathFactory) -> dict[str, Any]:
    out = tmp_path_factory.mktemp("plain") / "plain.json"
    run_python("-c", SCRIPT, str(DEV_DIR / "lpy"), json.dumps(OVERRIDES), str(out))
    return json.loads(Path(out).read_text(encoding="utf-8"))


def test_curves_equal_lpy_without_jitter(plain: dict[str, Any]) -> None:
    rank = plain["params"]["RANK_PLATEAU"]
    leaves = [o for s in plain["samples"] for o in s["organs"] if o["kind"] == "leaf" and o["rank"] == rank]
    ages = sorted(o["age"] for o in leaves)
    assert ages[0] <= 0.05 and ages[-1] >= 7.0
    checked = [o for o in leaves if o["age"] <= 7.0]
    assert len(checked) >= 140
    for organ in checked:
        shape = lc.leaf_shape(organ["age"])
        for name, value in asdict(shape).items():
            assert organ[name] == pytest.approx(value, abs=1e-6), (name, organ["age"])


def test_constants_equal_the_model_externs(plain: dict[str, Any]) -> None:
    params = plain["params"]
    curve_names = {"sheath_m": "SHEATH_PLATEAU_M", "blade_m": "BLADE_PLATEAU_M", "width_m": "WIDTH_PLATEAU_M"}
    for f in fields(lc.CurveParams):
        assert getattr(lc.CurveParams(), f.name) == params[curve_names.get(f.name, f.name.upper())], f.name
    assert DECLINE == DeclineParams.from_mapping(params)


@pytest.mark.parametrize("age", [-0.1, float("nan")])
def test_bad_age_raises(age: float) -> None:
    with pytest.raises(ValueError, match="leaf age"):
        lc.leaf_shape(age)
