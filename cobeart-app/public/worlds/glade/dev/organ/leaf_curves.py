"""The grass leaf's age curves (leaf_o of ../lpy/grass.lpy without jitter) at the plateau sizes, stdlib only."""
from __future__ import annotations

import math
import sys
from dataclasses import dataclass
from pathlib import Path

_DEV_DIR = Path(__file__).resolve().parent.parent
for _dir in (_DEV_DIR / "lpy", _DEV_DIR / "plant"):
    if str(_dir) not in sys.path:
        sys.path.insert(0, str(_dir))

from decline import smoothstep  # noqa: E402


@dataclass(frozen=True)
class CurveParams:
    """The reference leaf's plateau sizes and the externs of grass.lpy that leaf_o reads."""
    sheath_m: float = 0.08
    blade_m: float = 0.20
    width_m: float = 0.013
    elongation_age: float = 2.0
    mature_age: float = 2.0
    unroll_start_age: float = 0.6
    unroll_duration: float = 1.2
    angle_young_deg: float = 8.0
    angle_mature_deg: float = 20.0
    angle_old_deg: float = 48.0
    angle_spread_duration: float = 1.0
    arch_young_rad: float = 0.4
    arch_old_rad: float = 0.9
    arch_age: float = 3.0


# v of the collar in the leaf textures: the sheath's share of the reference leaf's length.
V_COLLAR = CurveParams().sheath_m / (CurveParams().sheath_m + CurveParams().blade_m)


@dataclass(frozen=True)
class LeafShape:
    """The healthy reference leaf at one age."""
    sheath_length_m: float
    blade_length_m: float
    blade_width_m: float
    unroll: float
    angle_from_axis_rad: float
    arch_rad: float


def leaf_shape(age: float, p: CurveParams = CurveParams()) -> LeafShape:
    """The reference leaf at `age` (phyllochrons); raises ValueError for a negative or non-finite age."""
    if not (math.isfinite(age) and age >= 0.0):
        raise ValueError(f"leaf age must be a finite number >= 0, got {age}")
    size = smoothstep(age / p.elongation_age)
    angle_deg = (p.angle_young_deg
                 + (p.angle_mature_deg - p.angle_young_deg) * smoothstep(age / p.mature_age)
                 + (p.angle_old_deg - p.angle_mature_deg)
                 * smoothstep((age - p.mature_age) / p.angle_spread_duration))
    arch = p.arch_young_rad + (p.arch_old_rad - p.arch_young_rad) * smoothstep(age / p.arch_age)
    return LeafShape(sheath_length_m=p.sheath_m * size, blade_length_m=p.blade_m * size,
                     blade_width_m=p.width_m * size,
                     unroll=smoothstep((age - p.unroll_start_age) / p.unroll_duration),
                     angle_from_axis_rad=math.radians(angle_deg), arch_rad=arch)
