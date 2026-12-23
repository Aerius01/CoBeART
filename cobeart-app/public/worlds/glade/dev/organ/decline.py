"""How a leaf wilts, and the vector helpers of the leaf tool. Pure functions, stdlib only.

Each leaf has a health h (1 healthy, 0 dead) and one look maps h onto the leaf's healthy shape. The leaf shader
mirrors `look` in GLSL (../../render/glsl.mjs leafLook; tests/test_shader_mirror.py holds the two together). The
parameters are recorded in the bake (species_params.params), from which the renderer reads them; the fields about a
whole plant's vitality are not read by anything, and stay because the committed bake records them.
"""
from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass, fields

EPS = 1e-9

Vec3 = tuple[float, float, float]
UP: Vec3 = (0.0, 0.0, 1.0)
KIND_SHEATH, KIND_BLADE = 0, 1


@dataclass(frozen=True)
class DeclineParams:
    V_DEAD: float               # vitality at which a whole plant was dead
    DECLINE_AGE_SPREAD: float   # how much earlier (in v) the oldest leaves died than the youngest
    DECLINE_AGE_REF: float      # leaf age (P) at which the age spread was full
    DECLINE_JITTER: float       # scale of a leaf's draw on its death point
    DECLINE_RESIDUAL: float     # size of a dead leaf relative to its healthy size
    SHRIVEL_FRACTION: float     # final fraction of health over which a leaf shrivels to the residual size
    ANGLE_SENESCENT_DEG: float  # extra angle from the shoot axis at health 0
    SHRIVEL_ANGLE_DEG: float    # further extra angle reached at the end of the shrivel
    SHRIVEL_ARCH_RAD: float     # extra arch reached at the end of the shrivel
    DECLINE_SPLAY_DEG: float    # outward lean a shoot reached at V_DEAD

    def __post_init__(self) -> None:
        for f in fields(self):
            value = getattr(self, f.name)
            if not math.isfinite(value):
                raise ValueError(f"DeclineParams.{f.name} must be finite, got {value}")
        if not 0.0 <= self.DECLINE_RESIDUAL <= 1.0:
            raise ValueError(f"DeclineParams.DECLINE_RESIDUAL must be in [0, 1], got {self.DECLINE_RESIDUAL}")
        if not 0.0 < self.SHRIVEL_FRACTION <= 1.0:
            raise ValueError(f"DeclineParams.SHRIVEL_FRACTION must be in (0, 1], got {self.SHRIVEL_FRACTION}")


@dataclass(frozen=True)
class Look:
    size_scale: float       # factor on the healthy sheath length, blade length and width
    extra_angle_rad: float  # added to the healthy angle from the shoot axis
    extra_arch_rad: float   # added to the healthy arch
    browning: float         # 0 green, 1 brown


def smoothstep(x: float) -> float:
    x = min(max(x, 0.0), 1.0)
    return x * x * (3.0 - 2.0 * x)


def look(h: float, p: DeclineParams) -> Look:
    """Deformation of a leaf's healthy shape at health h; identity at h = 1."""
    if not (math.isfinite(h) and 0.0 <= h <= 1.0):
        raise ValueError(f"health must be in [0, 1], got {h}")
    shrivel = smoothstep(1.0 - h / p.SHRIVEL_FRACTION)
    return Look(
        size_scale=1.0 + (p.DECLINE_RESIDUAL - 1.0) * shrivel,
        extra_angle_rad=math.radians(p.ANGLE_SENESCENT_DEG * (1.0 - h) + p.SHRIVEL_ANGLE_DEG * shrivel),
        extra_arch_rad=p.SHRIVEL_ARCH_RAD * shrivel,
        browning=1.0 - h,
    )


# Vector helpers (Z up).

def unit(v: Sequence[float]) -> Vec3:
    """v normalised; +Z for a zero vector."""
    n = math.sqrt(sum(c * c for c in v))
    if n <= EPS:
        return UP
    return (v[0] / n, v[1] / n, v[2] / n)


def cross(a: Sequence[float], b: Sequence[float]) -> Vec3:
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def rotate(v: Sequence[float], axis: Sequence[float], angle: float) -> Vec3:
    """Rodrigues rotation of v about a unit axis."""
    c, s = math.cos(angle), math.sin(angle)
    k = cross(axis, v)
    dot = sum(axis[i] * v[i] for i in range(3))
    return (v[0] * c + k[0] * s + axis[0] * dot * (1 - c),
            v[1] * c + k[1] * s + axis[1] * dot * (1 - c),
            v[2] * c + k[2] * s + axis[2] * dot * (1 - c))


def dir_from(azimuth: float, from_vertical: float) -> Vec3:
    """Unit vector at this azimuth, tilted from +Z by from_vertical."""
    s = math.sin(from_vertical)
    return (math.cos(azimuth) * s, math.sin(azimuth) * s, math.cos(from_vertical))


def to_tiller_frame(v: Sequence[float], tiller_axis: Sequence[float]) -> Vec3:
    """Apply the minimal rotation taking +Z onto the shoot axis (identity for a vertical axis)."""
    k = cross(UP, tiller_axis)
    s = math.sqrt(sum(c * c for c in k))
    if s < EPS:
        return (v[0], v[1], v[2])
    return rotate(v, (k[0] / s, k[1] / s, k[2] / s), math.atan2(s, tiller_axis[2]))
