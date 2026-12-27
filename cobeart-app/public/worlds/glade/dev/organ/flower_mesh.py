"""The mesh of the stock's flower from bud to wilted. Pure Python, stdlib only.

Unit: the radius of the open flower. Origin: the centre of the open flower, +Z the way it faces. The calyx is a tube of
rings from z = -0.8, where the stalk begins, up to its mouth. The four petals are one flat outline each, bent along
their middle line and rolled across it: rolled up they are the bud inside the calyx, then its coloured tip, and they
unfold into a slightly cupped disc.

Time t: 0 to 1 is the share of the opening that has passed, 2 is wilted.
"""
from __future__ import annotations

import math
import random
from collections.abc import Sequence
from dataclasses import dataclass

from decline import smoothstep
from leaf_mesh import Vec3, lerp

Point = tuple[float, float]
Curve = tuple[Point, ...]  # knots (x, value), linear between them
Triangle = tuple[int, int, int]

STALK_Z = -0.8
WILTED = 2.0
SHOWS_COLOUR = 0.3   # t from which the petals stand out of the calyx
PETALS_GROW = 0.2    # t from which the petals grow inside the closed calyx
CALYX_OPENS = 0.25   # t from which its tip parts
UNFOLDS = 0.45       # t up to which the bud stays closed
SEED = 5
LEAST_ROLL_RADIUS = 0.05  # a furled petal is not rolled tighter, also where its tip reaches the axis

# One half of the petal's outline, (along, across) in radii, from the throat to the notch; the other half mirrors it.
PETAL_SIDE: tuple[Point, ...] = ((0.085, 0.10), (0.24, 0.165), (0.47, 0.365), (0.71, 0.47), (0.90, 0.42),
                                 (0.985, 0.225))
PETAL_NOTCH: Point = (0.945, 0.0)
PETAL_MIDS: tuple[Point, ...] = ((0.24, 0.0), (0.47, 0.0), (0.72, 0.0))
_N = len(PETAL_SIDE)
PETAL_POINTS: tuple[Point, ...] = ((0.0, 0.0), *PETAL_SIDE, *((x, -y) for x, y in PETAL_SIDE), PETAL_NOTCH, *PETAL_MIDS)
# The outline as indices into PETAL_POINTS, counter-clockwise seen from above: right side out, left side back.
PETAL_OUTLINE: tuple[int, ...] = (0, *range(_N + 1, 2 * _N + 1), 2 * _N + 1, *range(_N, 0, -1))


def _petal_triangles() -> tuple[Triangle, ...]:
    """18 triangles, counter-clockwise seen from above (the inner side of the bud)."""
    left = range(1, _N + 1)
    right = range(_N + 1, 2 * _N + 1)
    notch = 2 * _N + 1
    mid = range(notch + 1, notch + 4)
    bands = [t for k in range(2) for t in (
        (right[k + 1], right[k + 2], mid[k + 1]), (right[k + 1], mid[k + 1], mid[k]),
        (mid[k], mid[k + 1], left[k + 1]), (left[k + 1], mid[k + 1], left[k + 2]))]
    rim = (right[3], right[4], right[5], notch, left[5], left[4], left[3])
    return ((0, right[0], left[0]), (right[0], mid[0], left[0]), (right[0], right[1], mid[0]),
            (left[0], mid[0], left[1]), *bands, *((mid[2], a, b) for a, b in zip(rim, rim[1:])))


PETAL_TRIANGLES = _petal_triangles()

# Angle of the petal's middle line from the axis (degrees) over its length: 0 up, 90 outward, more hangs down.
FURLED_DEG: Curve = ((0.0, 80.0), (0.08, 60.0), (0.16, 7.0), (0.62, 13.0), (0.73, -30.0), (0.86, -85.0), (1.0, -85.0))
OPEN_DEG: Curve = ((0.0, 72.0), (0.25, 80.0), (0.70, 88.0), (1.0, 100.0))
WILTED_DEG: Curve = ((0.0, 80.0), (0.20, 100.0), (0.45, 150.0), (1.0, 172.0))
LINE_STEPS = 40

CALYX_SIDES = 6
# Rings of the calyx: height as a share of its length, and radius closed (bud) and open, over the bud's radius.
CALYX_HEIGHTS = (0.0, 0.14, 0.45, 0.82, 1.0)
CALYX_CLOSED = (0.40, 0.88, 1.0, 0.68, 0.06)
CALYX_OPEN = (0.45, 1.0, 0.88, 0.77, 0.88)


@dataclass(frozen=True)
class PetalPose:
    """How one petal stands at one time."""
    azimuth: float
    start_z: float
    length: float            # over the open one
    width: float             # over the open one
    angles_deg: Curve
    roll: float              # 1 rolled around the flower's axis, 0 flat
    arch: float              # curvature across an open petal, its sides bent down
    overlap: float           # by how much one edge lies outside and the other inside the neighbours
    wave: tuple[float, ...]  # lift of the points of the outline, in radii


@dataclass(frozen=True)
class PetalTraits:
    """What makes the four petals of the one baked flower differ."""
    azimuth: float
    length: float
    lead: float  # how much sooner it is open
    wave: tuple[float, ...]


def _traits() -> tuple[PetalTraits, ...]:
    """Two pairs that stand a little closer together, with small differences from a fixed seed."""
    rng = random.Random(SEED)
    traits = []
    for degrees, length, lead in zip((40.0, 141.0, 219.0, 320.0), (1.0, 0.965, 0.985, 0.95), (0.0, 0.05, 0.025, 0.07)):
        wave = tuple(rng.uniform(-0.035, 0.035) if x > 0.7 and y != 0.0 else 0.0 for x, y in PETAL_POINTS)
        traits.append(PetalTraits(math.radians(degrees + rng.uniform(-2.0, 2.0)), length, lead, wave))
    return tuple(traits)


PETALS = _traits()


def curve_at(curve: Curve, x: float) -> float:
    """The curve at x, held constant outside its knots."""
    if x <= curve[0][0]:
        return curve[0][1]
    for (x0, y0), (x1, y1) in zip(curve, curve[1:]):
        if x <= x1:
            return lerp(y0, y1, (x - x0) / (x1 - x0))
    return curve[-1][1]


def blend(a: Curve, b: Curve, f: float) -> Curve:
    """The curve f of the way from a to b."""
    knots = sorted({x for x, _ in (*a, *b)})
    return tuple((x, lerp(curve_at(a, x), curve_at(b, x), f)) for x in knots)


def _middle_line(pose: PetalPose, x: float) -> tuple[float, float, float]:
    """Distance from the axis, height and angle (rad) of the middle line at outline coordinate x."""
    r, z = 0.0, pose.start_z
    step = x / LINE_STEPS
    for i in range(LINE_STEPS):
        angle = math.radians(curve_at(pose.angles_deg, (i + 0.5) * step))
        r += math.sin(angle) * step * pose.length
        z += math.cos(angle) * step * pose.length
    return r, z, math.radians(curve_at(pose.angles_deg, x))


def petal_positions(pose: PetalPose) -> tuple[Vec3, ...]:
    """The points of PETAL_POINTS on the posed petal."""
    ca, sa = math.cos(pose.azimuth), math.sin(pose.azimuth)
    out = []
    for (x, y), lift in zip(PETAL_POINTS, pose.wave):
        r, z, angle = _middle_line(pose, x)
        across = y * pose.length * pose.width
        curvature = pose.roll / max(r, LEAST_ROLL_RADIUS) - (1.0 - pose.roll) * pose.arch
        turn = across * curvature
        if abs(turn) > 1e-9:
            side, up = math.sin(turn) / curvature, (1.0 - math.cos(turn)) / curvature
        else:
            side, up = across, 0.0
        up += lift - pose.overlap * y
        r += -math.cos(angle) * up  # the inner side of an upright petal faces the axis
        z += math.sin(angle) * up
        out.append((ca * r - sa * side, sa * r + ca * side, z))
    return tuple(out)


def calyx_length(t: float) -> float:
    return lerp(0.22, 0.77, smoothstep(t / 0.5))


def petal_pose(t: float, traits: PetalTraits) -> PetalPose:
    """The petal at 0 <= t <= 1."""
    opened = smoothstep((t - UNFOLDS) / (1.0 - UNFOLDS - traits.lead))
    emerged = smoothstep((t - PETALS_GROW) / (UNFOLDS - PETALS_GROW))
    mouth = STALK_Z + calyx_length(t)
    return PetalPose(azimuth=traits.azimuth, start_z=lerp(mouth - lerp(0.15, 0.2, emerged), -0.03, opened),
                     length=lerp(lerp(0.07, 0.62, emerged), traits.length, opened), width=lerp(0.56, 1.0, opened),
                     angles_deg=blend(FURLED_DEG, OPEN_DEG, opened), roll=(1.0 - opened) ** 1.5, arch=0.35,
                     overlap=0.05 * (1.0 - opened), wave=tuple(w * opened for w in traits.wave))


def wilted_pose(traits: PetalTraits) -> PetalPose:
    """A petal that hangs down beside the calyx, shrunken and with its edges rolled in."""
    return PetalPose(azimuth=traits.azimuth, start_z=-0.04, length=0.72 * traits.length, width=0.62,
                     angles_deg=WILTED_DEG, roll=0.0, arch=2.6, overlap=0.0, wave=tuple(1.6 * w for w in traits.wave))


def calyx_positions(t: float) -> tuple[Vec3, ...]:
    """The rings of the calyx from the stalk up, CALYX_SIDES points each."""
    radius = lerp(0.08, 0.13, smoothstep(t / UNFOLDS)) * (0.7 if t == WILTED else 1.0)
    opened = smoothstep((t - CALYX_OPENS) / 0.15)
    out = []
    for height, closed, wide in zip(CALYX_HEIGHTS, CALYX_CLOSED, CALYX_OPEN):
        r = radius * lerp(closed, wide, opened)
        z = STALK_Z + calyx_length(t) * height
        turns = (2.0 * math.pi * i / CALYX_SIDES for i in range(CALYX_SIDES))
        out.extend((r * math.cos(a), r * math.sin(a), z) for a in turns)
    return tuple(out)


def _calyx_triangles() -> tuple[Triangle, ...]:
    """Counter-clockwise seen from outside."""
    out = []
    for ring in range(len(CALYX_HEIGHTS) - 1):
        for i in range(CALYX_SIDES):
            a, b = ring * CALYX_SIDES + i, ring * CALYX_SIDES + (i + 1) % CALYX_SIDES
            out += [(a, b, b + CALYX_SIDES), (a, b + CALYX_SIDES, a + CALYX_SIDES)]
    return tuple(out)


CALYX_COUNT = len(CALYX_HEIGHTS) * CALYX_SIDES
CALYX_TRIANGLES = _calyx_triangles()
TRIANGLES: tuple[Triangle, ...] = (*CALYX_TRIANGLES, *(
    (a + base, b + base, c + base) for base in (CALYX_COUNT + k * len(PETAL_POINTS) for k in range(len(PETALS)))
    for a, b, c in PETAL_TRIANGLES))
VERTEX_COUNT = CALYX_COUNT + len(PETALS) * len(PETAL_POINTS)


def _raw_positions(t: float) -> tuple[Vec3, ...]:
    poses = [wilted_pose(p) if t == WILTED else petal_pose(t, p) for p in PETALS]
    return (*calyx_positions(t), *(v for pose in poses for v in petal_positions(pose)))


# Cupping draws the rim in a little: the petals are spread by this much so that the open flower has radius 1.
_SPREAD = 1.0 / max(math.hypot(x, y) for x, y, _ in _raw_positions(1.0))


def flower_positions(t: float) -> tuple[Vec3, ...]:
    """Every vertex at time t in [0, 1] or at WILTED: the calyx, then petal after petal."""
    if not (0.0 <= t <= 1.0 or t == WILTED):
        raise ValueError(f"flower time must be in [0, 1] or {WILTED} (wilted), got {t}")
    raw = _raw_positions(t)
    return (*raw[:CALYX_COUNT], *((x * _SPREAD, y * _SPREAD, z) for x, y, z in raw[CALYX_COUNT:]))


def vertex_normals(positions: Sequence[Vec3]) -> tuple[Vec3, ...]:
    """Area-weighted unit normals: outward on the calyx, on the inner (upper) side of the petals."""
    sums = [[0.0, 0.0, 0.0] for _ in positions]
    for triangle in TRIANGLES:
        n = triangle_normal(positions, triangle)
        for v in triangle:
            for axis in range(3):
                sums[v][axis] += n[axis]
    out = []
    for v, (x, y, z) in enumerate(sums):
        length = math.sqrt(x * x + y * y + z * z)
        if length == 0.0:
            raise ValueError(f"flower vertex {v} has no face area")
        out.append((x / length, y / length, z / length))
    return tuple(out)


def triangle_normal(positions: Sequence[Vec3], triangle: Triangle) -> Vec3:
    """Twice the vector area of a triangle."""
    (ax, ay, az), (bx, by, bz), (cx, cy, cz) = (positions[v] for v in triangle)
    ux, uy, uz, vx, vy, vz = bx - ax, by - ay, bz - az, cx - ax, cy - ay, cz - az
    return (uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
