"""The reference clump: the leaves of the seed 1 grass plant at 12 P (fade < 1) as leaf records, clump.json.

`phase` comes from the per-leaf draws of ../plant/grass_geometry.py. `enclosed_m` is the emergence height minus the
own sheath length in clump metres and is not capped: a reader clamps it to [0, blade length].

Regenerate the committed file, from dev/ (OUT is any scratch folder):
    ~/miniconda3/envs/lpy/bin/python lpy/export_organs.py lpy/grass.lpy OUT/grass.json --samples 49
    ~/miniconda3/envs/lpy/bin/python organ/clump.py OUT/grass.json organ/clump.json
"""
from __future__ import annotations

import argparse
import dataclasses
import json
import sys
from collections.abc import Sequence
from pathlib import Path

import leaf_curves as lc  # first: puts ../plant and ../lpy on the import path
import grass_geometry as gg
from decline import unit
from placement import LeafRecord

CLUMP_TIME = 12.0


def clump_records(table: gg.OrganTable, time: float = CLUMP_TIME) -> tuple[LeafRecord, ...]:
    """The living leaves (fade < 1) at `time`, in the table's (birth_time, id) order."""
    sample = gg.sample_at(table, time)
    emergence = gg.emergence_heights(sample)
    records = []
    for leaf in sample.leaves.values():
        if leaf.fade >= 1.0:
            continue
        shape = lc.leaf_shape(leaf.age)
        if shape.blade_length_m == 0.0:
            raise ValueError(f"leaf {leaf.id} has age {leaf.age}, where the reference blade has no length to scale; "
                             "pick a sample time after its birth")
        tiller = sample.tillers[leaf.tiller]
        scale = leaf.blade_length_m / shape.blade_length_m
        _, phase = gg._leaf_draws(table.seed, leaf.id, gg.GeometryParams())  # the plant generator's draws
        records.append(LeafRecord(
            id=leaf.id, base=tiller.base, axis=unit(tiller.direction), azimuth_rad=leaf.azimuth_rad,
            angle_offset_rad=leaf.angle_from_axis_rad - shape.angle_from_axis_rad, scale=scale,
            sheath_offset_m=leaf.sheath_length_m - scale * shape.sheath_length_m, age=leaf.age,
            enclosed_m=emergence[leaf.id] - leaf.sheath_length_m, health=1.0 - leaf.senescence, fade=leaf.fade,
            phase=phase))
    return tuple(records)


def clump_json(records: Sequence[LeafRecord]) -> str:
    return json.dumps({"leaves": [dataclasses.asdict(r) for r in records]}, indent=1) + "\n"


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("organs", type=Path, help="organ table (lpy/export_organs.py, schema v3)")
    parser.add_argument("out", type=Path, help="clump.json to write")
    args = parser.parse_args(argv)
    records = clump_records(gg.load_table(args.organs))
    args.out.write_text(clump_json(records), encoding="utf-8")
    print(f"wrote {args.out}: {len(records)} leaves")
    return 0


if __name__ == "__main__":
    sys.exit(main())
