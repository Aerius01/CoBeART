"""The mesh of one leaf: cross-section rows, quads and vertex normals. Pure Python, stdlib only.

Each leaf is one continuous surface: its sheath wraps the shoot axis from the shoot base up to the collar, and its
blade continues the wrap above the collar, leaves the collar along the shoot axis, turns to its angle and arches in its
leaf plane while the wrap opens to the curled blade. Wilting is not baked; the leaf shader applies it.

Units are metres and radians, Z up.
"""
from __future__ import annotations

import math
from collections.abc import Callable, Sequence
from dataclasses import dataclass

from decline import cross, rotate, smoothstep, to_tiller_frame, unit

Vec3 = tuple[float, float, float]
UV = tuple[float, float]
Quad = tuple[int, int, int, int]
Row = list[Vec3]
UP: Vec3 = (0.0, 0.0, 1.0)  # normal of a vertex with no face area (zero-width leaves); oct16 needs one


@dataclass(frozen=True)
class GeometryParams:
    """Every constant of the mesh code. The bake writes all of them into species_params.geometry."""
    blade_segments: int = 16             # quads along a blade (blade_segments + 1 vertex rows, the first at the collar)
    cross_segments: int = 8              # quads across a leaf (cross_segments + 1 vertices per row)
    sheath_rows: int = 3                 # vertex rows of the sheath below the collar row (from the tiller base up)
    sheath_taper: float = 1.2            # wrap radius at the tiller base relative to the collar radius
    collar_open: float = 0.2             # blade fraction over which the collar wrap opens to the curl
    collar_bend: float = 0.15            # blade fraction over which the midrib turns from the tiller axis to its angle
    sheath_width_factor: float = 1.3     # a wrap's arc is at most this times the blade width, else it splits
    blade_row_power: float = 1.6         # blade row i sits at s = (i / blade_segments)^power
    curl_base_rad: float = 0.35          # cross-section arc at the tip: 0.35 + 2.6 * (1 - s)^1.5
    curl_gain_rad: float = 2.6
    curl_power: float = 1.5
    outline_base: float = 0.5            # width profile: w * min(1, 0.5 + 1.6 s) * (1 - s)^0.6
    outline_rise: float = 1.6
    outline_taper: float = 0.6
    min_width_m: float = 0.0004          # floor of the width profile near the tip
    rolled_turn: float = 0.97            # the wrap (sheath, collar, rolled blade) is this fraction of a full turn
    roll_transition: float = 0.3         # blade fraction over which a rolled blade opens
    twist_range_rad: float = 0.5         # unused by the single leaf; kept because the bake records it
    sheath_radius_min_m: float = 0.0008  # sheath radius at age 0 (before the size factor)
    sheath_radius_per_age_m: float = 0.00025
    sheath_radius_max_m: float = 0.0025

    def __post_init__(self) -> None:
        for name in ("blade_segments", "cross_segments", "sheath_rows"):
            if getattr(self, name) < 1:
                raise ValueError(f"GeometryParams.{name} must be >= 1, got {getattr(self, name)}")
        for name in ("collar_open", "collar_bend"):
            if not 0.0 < getattr(self, name) <= 1.0:
                raise ValueError(f"GeometryParams.{name} must be in (0, 1], got {getattr(self, name)}")
        if self.sheath_taper < 1.0:
            raise ValueError(f"GeometryParams.sheath_taper must be >= 1 (wider at the base), got {self.sheath_taper}")
        for name in ("sheath_width_factor", "blade_row_power"):
            if getattr(self, name) <= 0.0:
                raise ValueError(f"GeometryParams.{name} must be positive, got {getattr(self, name)}")
        if not 0.0 < self.rolled_turn < 1.0:
            raise ValueError(f"GeometryParams.rolled_turn must be in (0, 1), got {self.rolled_turn}")
        if self.roll_transition <= 0.0:
            raise ValueError(f"GeometryParams.roll_transition must be positive, got {self.roll_transition}")
        if not 0.0 < self.sheath_radius_min_m <= self.sheath_radius_max_m:
            raise ValueError("GeometryParams needs 0 < sheath_radius_min_m <= sheath_radius_max_m, got "
                             f"{self.sheath_radius_min_m} and {self.sheath_radius_max_m}")
        if self.sheath_radius_per_age_m < 0.0:
            raise ValueError(f"GeometryParams.sheath_radius_per_age_m must be >= 0, got {self.sheath_radius_per_age_m}")

    @property
    def blade_vertex_count(self) -> int:
        return (self.blade_segments + 1) * (self.cross_segments + 1)

    @property
    def sheath_vertex_count(self) -> int:
        return self.sheath_rows * (self.cross_segments + 1)

    @property
    def leaf_vertex_count(self) -> int:
        return self.sheath_vertex_count + self.blade_vertex_count


@dataclass(frozen=True)
class Leaf:
    """The values of one leaf that shape its surface."""
    attach: Vec3     # the collar on the shoot axis
    azimuth_rad: float
    angle_from_axis_rad: float
    sheath_length_m: float
    blade_length_m: float
    blade_width_m: float
    unroll: float
    arch_rad: float


@dataclass(frozen=True)
class Tiller:
    """The shoot a leaf sits on."""
    base: Vec3
    direction: Vec3


def lerp(a: float, b: float, f: float) -> float:
    return a + (b - a) * f


def curl_angle(s: float, p: GeometryParams) -> float:
    """Cross-section arc angle: rolled at the base as if it had wrapped the stem, near flat at the tip."""
    return p.curl_base_rad + p.curl_gain_rad * (1.0 - s) ** p.curl_power


def leaf_width(w: float, s: float, p: GeometryParams) -> float:
    """Narrow base, widest at about a third, long taper to the tip."""
    return max(w * min(1.0, p.outline_base + s * p.outline_rise) * (1.0 - s) ** p.outline_taper, p.min_width_m)


Outline = Callable[[float, float, GeometryParams], float]  # (blade width, s, constants) -> width at fraction s


def unroll_blend(s: float, unroll: float, p: GeometryParams) -> float:
    """How open the blade is at fraction s: 0 rolled, 1 the mature reference profile.

    The opening window [a, a + T] (T = roll_transition) slides from beyond the tip (a = 1, unroll 0: rolled
    everywhere) to below the collar (a = -T, unroll 1: open everywhere), so the rolled part shrinks from the tip down.
    """
    a = 1.0 - unroll * (1.0 + p.roll_transition)
    return smoothstep((s - a) / p.roll_transition)


def sheath_radius(age: float, elongation_age: float, p: GeometryParams) -> float:
    """Sheath tube radius at this leaf age: it grows with age, so older sheaths enclose younger ones."""
    size = smoothstep(age / elongation_age)
    return min(p.sheath_radius_min_m + p.sheath_radius_per_age_m * age, p.sheath_radius_max_m) * size


def leaf_side(leaf: Leaf, tiller: Tiller) -> Vec3:
    """The leaf's arch axis: the normal of its leaf plane, (-sin az, cos az, 0) in the tiller's frame."""
    az = leaf.azimuth_rad
    return unit(to_tiller_frame((-math.sin(az), math.cos(az), 0.0), tiller.direction))


def collar_open_blend(s: float, unroll: float, p: GeometryParams) -> float:
    """How open the leaf is at blade fraction s: 0 the wrap, 1 the reference curl and outline."""
    return min(smoothstep(s / p.collar_open), unroll_blend(s, unroll, p))


def midrib_direction(tiller_axis: Vec3, side: Vec3, angle: float, arch: float, s: float, p: GeometryParams) -> Vec3:
    """Blade midrib tangent at fraction s: along the tiller axis at the collar, turned to `angle` by
    collar_bend, plus the arch: rotate(tiller_axis, side, angle * smoothstep(s / collar_bend) + arch * s^2)."""
    return rotate(tiller_axis, side, angle * smoothstep(s / p.collar_bend) + arch * s * s)


def _add(a: Sequence[float], b: Sequence[float], k: float = 1.0) -> Vec3:
    return (a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k)


def _arc_row(midrib: Vec3, d: Vec3, wside: Vec3, theta: float, radius: float, p: GeometryParams) -> Row:
    """One cross-section: an arc of angle theta and this radius through the midrib point, across the tangent d,
    curling toward the upper side cross(wside, d); a wrap of rolled_turn turns is centred `radius` from the midrib."""
    nrm = unit(cross(wside, d))
    row = []
    for j in range(p.cross_segments + 1):
        phi = (j / p.cross_segments - 0.5) * theta
        row.append(_add(_add(midrib, wside, radius * math.sin(phi)), nrm, radius * (1.0 - math.cos(phi))))
    return row


@dataclass(frozen=True)
class LeafRows:
    """One leaf's grid of positions: sheath rows (tiller base up, below the collar) and blade rows (emergence point to
    tip), cross_segments + 1 positions each; the midrib is column cross_segments // 2."""
    sheath: tuple[Row, ...]
    blade: tuple[Row, ...]


def blade_row_fractions(p: GeometryParams) -> tuple[float, ...]:
    """Free-blade fraction s of each blade row: (i / blade_segments)^blade_row_power, dense near emergence."""
    return tuple((i / p.blade_segments) ** p.blade_row_power for i in range(p.blade_segments + 1))


def wrap_angle(radius: float, blade_width: float, p: GeometryParams) -> float:
    """Arc angle of a wrap of this radius: rolled_turn of a full turn, or less (a split sheath) where that
    arc would be longer than sheath_width_factor times the blade width."""
    closed = 2.0 * math.pi * p.rolled_turn
    cap = p.sheath_width_factor * blade_width
    return closed if radius * closed <= cap else cap / radius


def leaf_rows(leaf: Leaf, tiller: Tiller, collar_radius: float, p: GeometryParams,
              emergence_m: float | None = None, outline: Outline = leaf_width) -> LeafRows:
    """The continuous surface of one leaf from its values, its shoot and its collar wrap radius.

    Reads leaf.attach (the collar on the shoot axis), sheath_length_m, azimuth_rad, angle_from_axis_rad,
    blade_length_m, blade_width_m, unroll and arch_rad, and tiller.base and tiller.direction. emergence_m is the height
    along the shoot axis at which the blade leaves the enclosing sheaths (default the own collar). outline is the
    width profile of the blade (default the grass's). Every row is an arc
    through the midrib that curls toward the shoot axis, of at most wrap_angle (a split sheath where the wrap would be
    wider than the blade allows):
    - sheath row k (height fraction k / sheath_rows of the own sheath) is the wrap of radius collar_radius *
      lerp(sheath_taper, 1, k / sheath_rows) around the shoot axis, its midrib on the outer wall at the leaf's azimuth;
    - the blade runs straight up the axis, wrapped at collar_radius, from the collar to the emergence point (the band
      from the last sheath row to blade row 0, at most the blade's length), then over its free length: blade row i
      sits at free fraction s_i (blade_row_fractions), the midrib follows midrib_direction(s) from the outer wall
      (midpoint rule between rows), the cross-section opens from the wrap to the curl and outline by collar_open_blend
      b: arc angle lerp(wrap, curl, b), radius lerp(collar_radius, curl radius, b^2) (the margins first slide around
      the stem), the arc no wider than lerp(wrap width, blade width, b).
    """
    axis = unit(tiller.direction)
    side = leaf_side(leaf, tiller)
    out = cross(side, axis)  # toward the leaf's azimuth, perpendicular to the tiller axis
    inward = (-side[0], -side[1], -side[2])  # the width direction at the collar (the reference's d x Z)
    width = leaf.blade_width_m

    sheath = []
    for k in range(p.sheath_rows):
        f = k / p.sheath_rows
        radius = collar_radius * lerp(p.sheath_taper, 1.0, f)
        midrib = _add(_add(tiller.base, axis, leaf.sheath_length_m * f), out, radius)
        sheath.append(_arc_row(midrib, axis, inward, wrap_angle(radius, width, p), radius, p))

    own = leaf.sheath_length_m
    enclosed = min(max((own if emergence_m is None else emergence_m) - own, 0.0), leaf.blade_length_m)
    free = leaf.blade_length_m - enclosed
    wrap = wrap_angle(collar_radius, width, p)
    path = _add(_add(leaf.attach, axis, enclosed), out, collar_radius)
    fractions = blade_row_fractions(p)
    blade = []
    for i, s in enumerate(fractions):
        d = midrib_direction(axis, side, leaf.angle_from_axis_rad, leaf.arch_rad, s, p)
        blend = collar_open_blend(s, leaf.unroll, p)
        theta = lerp(wrap, curl_angle(s, p), blend)
        blade_width = outline(width, s, p)
        # The radius eases late, so the opening margins first slide around the stem instead of flaring out, but the
        # arc never gets wider than the straight blend from the wrap's width to the blade's.
        radius = lerp(collar_radius, blade_width / curl_angle(s, p), blend * blend)
        if theta > 0.0:  # a zero-width (collapsed) leaf has no arc to bound
            radius = min(radius, lerp(wrap * collar_radius, blade_width, blend) / theta)
        blade.append(_arc_row(path, d, inward, theta, radius, p))
        if i < p.blade_segments:
            s_mid = 0.5 * (s + fractions[i + 1])  # midpoint rule between rows
            path = _add(path, midrib_direction(axis, side, leaf.angle_from_axis_rad, leaf.arch_rad, s_mid, p),
                        free * (fractions[i + 1] - s))
    if free <= 0.0:  # the whole blade is still inside older sheaths: it is the wrap at its tip, zero area
        blade = [blade[0]] * len(blade)
    return LeafRows(sheath=tuple(sheath), blade=tuple(blade))


def grid_faces(rows: Sequence[Sequence[int]]) -> tuple[Quad, ...]:
    """Quads (a[j], c[j], c[j+1], a[j+1]) between successive rows of vertex indices; their normals point to the
    underside of the leaf: outward on the sheath and the collar wrap, down on an arched blade at rest."""
    return tuple((a[j], c[j], c[j + 1], a[j + 1]) for a, c in zip(rows, rows[1:]) for j in range(len(a) - 1))


def triangulate(faces: Sequence[Quad]) -> tuple[int, ...]:
    """Flat triangle indices: quad (a, b, c, d) becomes (a, b, c), (a, c, d), keeping the winding."""
    return tuple(i for a, b, c, d in faces for i in (a, b, c, a, c, d))


def _sub(a: Vec3, b: Vec3) -> Vec3:
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def area_normal_sums(positions: Sequence[Vec3], faces: Sequence[Quad]) -> tuple[Vec3, ...]:
    """Per vertex, the sum of the vector areas of its incident quads (0.5 (c - a) x (d - b), the winding's side)."""
    sums = [[0.0, 0.0, 0.0] for _ in positions]
    for a, b, c, d in faces:
        n = cross(_sub(positions[c], positions[a]), _sub(positions[d], positions[b]))
        for v in (a, b, c, d):
            acc = sums[v]
            acc[0] += 0.5 * n[0]
            acc[1] += 0.5 * n[1]
            acc[2] += 0.5 * n[2]
    return tuple((s[0], s[1], s[2]) for s in sums)


def vertex_normals(positions: Sequence[Vec3], faces: Sequence[Quad]) -> tuple[Vec3, ...]:
    """Area-weighted unit vertex normals on the underside (grid_faces winding); UP where a vertex has no face area."""
    normals = []
    for s in area_normal_sums(positions, faces):
        length = math.sqrt(s[0] * s[0] + s[1] * s[1] + s[2] * s[2])
        normals.append(UP if length == 0.0 else (s[0] / length, s[1] / length, s[2] / length))
    return tuple(normals)
