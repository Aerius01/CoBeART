"""The committed reference clump."""
from __future__ import annotations

import json
from dataclasses import asdict
from pathlib import Path

import pytest

from organ_support import ORGAN_DIR, export_grass

import leaf_curves  # noqa: E402,F401  (puts ../plant on the path)
import grass_geometry as gg  # noqa: E402
from clump import clump_json, clump_records  # noqa: E402
from leaf_curves import leaf_shape  # noqa: E402
from placement import LeafRecord  # noqa: E402


@pytest.fixture(scope="module")
def records(tmp_path_factory: pytest.TempPathFactory) -> tuple[LeafRecord, ...]:
    return clump_records(gg.load_table(export_grass(tmp_path_factory.mktemp("organs") / "grass.json")))


def test_committed_clump_is_reproduced_byte_for_byte(records: tuple[LeafRecord, ...], tmp_path: Path) -> None:
    out = export_grass(tmp_path / "again.json")
    again = clump_json(clump_records(gg.load_table(out)))
    assert clump_json(records) == again
    assert (ORGAN_DIR / "clump.json").read_text(encoding="utf-8") == again


def test_clump_is_the_measured_plant(records: tuple[LeafRecord, ...]) -> None:
    committed = json.loads((ORGAN_DIR / "clump.json").read_text(encoding="utf-8"))["leaves"]
    assert len(committed) == len(records) == 29
    assert list(committed[0]) == list(asdict(records[0]))
    assert "twist_rad" not in committed[0]
    # Enclosure as measured in the roadmap; 14 leaves have any senescence, 10 of them more than half.
    blade = {r.id: r.scale * leaf_shape(r.age).blade_length_m for r in records}
    fraction = [min(r.enclosed_m / blade[r.id], 1.0) for r in records]
    assert [sum(f > t for f in fraction) for t in (0.05, 0.25)] == [11, 7]
    assert sum(f >= 1.0 for f in fraction) == 4
    assert [sum(r.health < t for r in records) for t in (1.0, 0.5)] == [14, 10]
    assert all(0.0 <= r.fade < 1.0 and 0.0 <= r.health <= 1.0 and 0.0 <= r.phase < 1.0 for r in records)
