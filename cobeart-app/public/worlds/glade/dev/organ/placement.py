"""Leaf records and the placement of the reference leaf's vertices: the reference for the leaf shader."""
from __future__ import annotations

import math
from dataclasses import dataclass

import leaf_curves  # noqa: F401  (puts ../lpy and ../plant on the import path)
from decline import KIND_BLADE, KIND_SHEATH, rotate, to_tiller_frame

Vec3 = tuple[float, float, float]
SIDE: Vec3 = (0.0, 1.0, 0.0)  # the reference leaf's arch axis
UP: Vec3 = (0.0, 0.0, 1.0)


@dataclass(frozen=True)
class LeafRecord:
    """One living leaf of a clump (the interface of roadmap Phase 1)."""
    id: str
    base: Vec3
    axis: Vec3
    azimuth_rad: float
    angle_offset_rad: float
    scale: float           # blade length over the reference leaf's at this age
    sheath_offset_m: float  # own sheath length minus scale times the reference's at this age
    age: float
    enclosed_m: float      # emergence height minus own sheath length, not capped: clamp to the blade length
    health: float
    fade: float
    phase: float


@dataclass(frozen=True)
class BladeStart:
    """The reference leaf at the record's age: blade start (midrib of blade row 0) and blade length, both unscaled."""
    point: Vec3
    length_m: float


def place_vertex(position: Vec3, kind: int, s: float, start: BladeStart, leaf: LeafRecord) -> Vec3:
    """One vertex of the healthy reference leaf placed as `leaf`; the reference for the leaf shader.

    Inputs, in order: the vertex's position in the reference leaf frame (unscaled, at leaf.age), its kind (0 sheath,
    1 blade), its s (sheath height fraction or blade free-length fraction), the reference blade start at leaf.age,
    and the leaf record. Steps, in order:

    1. scale about the shoot base;
    2. raise along +Z: a blade vertex (and the blade start) by sheath_offset_m, a sheath vertex by
       s * sheath_offset_m, so the surface stays continuous;
    3. blade only: slide up by the enclosed length (clamped to [0, blade length]) and shorten uniformly about the
       blade start to the free length (a fully enclosed blade collapses to that point);
    4. blade only: turn about SIDE through the slid start by angle_offset_rad;
    5. rotate by azimuth_rad about +Z;
    6. apply the minimal rotation taking +Z onto the shoot axis;
    7. move to the base.
    """
    if kind not in (KIND_SHEATH, KIND_BLADE):
        raise ValueError(f"vertex kind must be {KIND_SHEATH} (sheath) or {KIND_BLADE} (blade), got {kind}")
    if not 0.0 <= s <= 1.0:
        raise ValueError(f"vertex s must be in [0, 1], got {s}")
    k = leaf.scale
    raised = leaf.sheath_offset_m * (s if kind == KIND_SHEATH else 1.0)
    p: Vec3 = (position[0] * k, position[1] * k, position[2] * k + raised)
    if kind == KIND_BLADE:
        blade = start.length_m * k
        enclosed = min(max(leaf.enclosed_m, 0.0), blade)
        free = 0.0 if blade == 0.0 else (blade - enclosed) / blade
        old = (start.point[0] * k, start.point[1] * k, start.point[2] * k + leaf.sheath_offset_m)
        offset = ((p[0] - old[0]) * free, (p[1] - old[1]) * free, (p[2] - old[2]) * free)
        turned = rotate(offset, SIDE, leaf.angle_offset_rad)
        p = (old[0] + turned[0], old[1] + turned[1], old[2] + enclosed + turned[2])
    p = to_tiller_frame(rotate(p, UP, leaf.azimuth_rad), leaf.axis)
    placed = (p[0] + leaf.base[0], p[1] + leaf.base[1], p[2] + leaf.base[2])
    if not all(math.isfinite(c) for c in placed):
        raise ValueError(f"leaf {leaf.id}: placed vertex is not finite: {placed}; check the record's values")
    return placed
