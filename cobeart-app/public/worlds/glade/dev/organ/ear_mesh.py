"""The mesh of the grass's seed head (an open panicle, after *Poa annua*). Pure Python, stdlib only.

Unit: the radius in which the open head is drawn, 31 mm. Origin: its centre, +Z the way it faces; the stalk ends at
z = -0.8. A thin axis carries fine branches in pairs or threes from its nodes, the longest at the bottom, and the
branches carry spikelets on their outer halves. Every piece is a body of three sides, closed or pointed, and not a flat
blade, which would vanish seen from its edge. The normal of a vertex points straight away from the middle line of its
body, so that the flower shader can widen what is thinner than a pixel by moving its vertices along it.

Time t: 0 to 1 is the share of the opening that has passed, 2 is wilted. Up to UNFOLDS the head is a narrow brush that
lengthens, then its branches spread.
"""
from __future__ import annotations

import math
import random
from collections.abc import Sequence
from dataclasses import dataclass
from functools import cache

from decline import Vec3, cross, dir_from, smoothstep, unit
from flower_mesh import STALK_Z, UNFOLDS, WILTED, Triangle
from leaf_mesh import lerp

SEED = 11
SIDES = 3
PART_BRANCH, PART_SPIKELET = 0, 1

AXIS_LENGTH = 1.44
AXIS_KNOTS = (0.0, 0.42, 0.76, 1.0)          # shares of its length
AXIS_HALF_WIDTHS = (0.017, 0.013, 0.010, 0.0)
# Angles of its three pieces from upright, degrees.
AXIS_CLOSED_DEG = (0.0, 1.0, 2.0)
AXIS_OPEN_DEG = (0.0, 3.0, 8.0)
AXIS_WILTED_DEG = (5.0, 20.0, 45.0)
NOD_AZIMUTH = 0.7
BRANCH_HALF_WIDTH = 0.007
BRANCH_REACHES = 0.1                          # into its last spikelet, as it ends in a point
SPIKELET_LENGTH = 0.18
SPIKELET_HALF_WIDTH = 0.033
SPIKELET_BELLY = 0.42                         # where it is widest, as a share of its length

BORN_LENGTH = 0.5                             # of axis and branches at t = 0, over the full one
BORN_SPIKELET = 0.7
WILTED_SPIKELET = 0.82
CLOSED_DEG = 4.0                              # of a branch from upright
WILTED_DEG = (26.0, 72.0)                     # of its inner and outer part
CLOSED_SPREAD = 0.3                           # of the spikelets from their branch, over the open one


@dataclass(frozen=True)
class Spikelet:
    at: float          # share of its branch
    spread_deg: float  # from the branch
    side: float        # angle about the branch, rad: 0 to its left, pi / 2 up
    size: float


@dataclass(frozen=True)
class Branch:
    at: float          # share of the axis
    azimuth: float
    length: float
    open_deg: float    # from upright
    bends: bool        # has a joint in its middle
    spikelets: tuple[Spikelet, ...]


@dataclass(frozen=True)
class Body:
    """Rings of SIDES vertices around a middle line; a ring of half width 0 is one vertex."""
    line: tuple[Vec3, ...]
    half_widths: tuple[float, ...]
    beside: Vec3       # the first vertex of a ring lies on this side of the line
    part: int


# Per node from the bottom: share of the axis, angle of the open branches, and length and spikelets of each branch.
NODES: tuple[tuple[float, float, tuple[tuple[float, int], ...]], ...] = (
    (0.13, 77.0, ((0.70, 4), (0.60, 3), (0.44, 2))),
    (0.35, 70.0, ((0.64, 4), (0.46, 2))),
    (0.55, 62.0, ((0.50, 3), (0.38, 2))),
    (0.72, 54.0, ((0.36, 2), (0.28, 2))),
    (0.86, 42.0, ((0.22, 2),)),
)
BENDS_FROM_LENGTH = 0.55
TOP_SPIKELETS: tuple[tuple[float, float], ...] = ((0.90, 32.0), (0.97, 28.0), (0.995, 3.0))  # share, spread
SPIKELETS_FROM = 0.45                         # share of a branch up to which it is bare
NODE_TURN = math.radians(29.0)                 # from node to node, so that long branches do not cover each other


def _spikelets(count: int, rng: random.Random) -> tuple[Spikelet, ...]:
    """The last one on the branch's end, the others to its left and right in turn."""
    def place(k: int) -> Spikelet:
        is_last = k == count - 1
        at = 1.0 if is_last else lerp(SPIKELETS_FROM, 1.0, k / (count - 1)) + rng.uniform(0.0, 0.06)
        side = (k % 2) * math.pi + rng.uniform(-0.9, 0.9)
        spread_deg = rng.uniform(0.0, 8.0) if is_last else rng.uniform(24.0, 38.0)
        return Spikelet(at, spread_deg, side, rng.uniform(0.88, 1.08))
    return tuple(place(k) for k in range(count))


def _branches() -> tuple[Branch, ...]:
    rng = random.Random(SEED)
    out = []
    for n, (at, open_deg, branches) in enumerate(NODES):
        for k, (length, count) in enumerate(branches):
            azimuth = n * NODE_TURN + k * 2.0 * math.pi / max(len(branches), 2) + rng.uniform(-0.2, 0.2)
            out.append(Branch(at + 0.012 * k, azimuth, length, open_deg + rng.uniform(-7.0, 7.0),
                              length > BENDS_FROM_LENGTH, _spikelets(count, rng)))
    return tuple(out)


BRANCHES = _branches()


def _along(line: Sequence[Vec3], knots: Sequence[float], at: float) -> tuple[Vec3, Vec3]:
    """The point at this share of a line with a vertex at each knot, and the direction there."""
    k = next(i for i in range(len(knots) - 1) if at <= knots[i + 1])
    a, b = line[k], line[k + 1]
    f = (at - knots[k]) / (knots[k + 1] - knots[k])
    return ((lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f)),
            unit((b[0] - a[0], b[1] - a[1], b[2] - a[2])))


def _step(start: Vec3, direction: Vec3, length: float) -> Vec3:
    return (start[0] + direction[0] * length, start[1] + direction[1] * length, start[2] + direction[2] * length)


def _spikelet_body(start: Vec3, along: Vec3, left: Vec3, spikelet: Spikelet, spread: float, size: float) -> Body:
    up = cross(along, left)
    c, s = math.cos(spikelet.side), math.sin(spikelet.side)
    out = (left[0] * c + up[0] * s, left[1] * c + up[1] * s, left[2] * c + up[2] * s)
    angle = math.radians(spikelet.spread_deg * spread)
    direction = unit(tuple(a * math.cos(angle) + o * math.sin(angle) for a, o in zip(along, out)))
    length = SPIKELET_LENGTH * spikelet.size * size
    half_width = SPIKELET_HALF_WIDTH * spikelet.size * size
    return Body((start, _step(start, direction, length * SPIKELET_BELLY), _step(start, direction, length)),
                (0.0, half_width, 0.0), cross(direction, cross(left, direction)), PART_SPIKELET)


def _bodies(t: float) -> tuple[Body, ...]:
    is_wilted = t == WILTED
    grown = smoothstep(min(t, 1.0) / UNFOLDS)
    size = WILTED_SPIKELET if is_wilted else lerp(BORN_SPIKELET, 1.0, grown)
    stretch = lerp(BORN_LENGTH, 1.0, grown)
    spread = smoothstep((t - UNFOLDS) / (1.0 - UNFOLDS))
    nod = AXIS_WILTED_DEG if is_wilted else tuple(
        lerp(a, b, spread) for a, b in zip(AXIS_CLOSED_DEG, AXIS_OPEN_DEG))
    axis = [(0.0, 0.0, STALK_Z)]
    for k, degrees in enumerate(nod):
        piece = (AXIS_KNOTS[k + 1] - AXIS_KNOTS[k]) * AXIS_LENGTH * stretch
        axis.append(_step(axis[-1], dir_from(NOD_AZIMUTH, math.radians(degrees)), piece))
    bodies = [Body(tuple(axis), AXIS_HALF_WIDTHS, (1.0, 0.0, 0.0), PART_BRANCH)]

    for branch in BRANCHES:
        inner = outer = lerp(CLOSED_DEG, branch.open_deg, spread)
        if is_wilted:
            inner, outer = WILTED_DEG if branch.bends else (WILTED_DEG[0], WILTED_DEG[0])
        elif branch.bends:
            inner, outer = inner - 5.0 * spread, outer + 5.0 * spread
        line = [_along(axis, AXIS_KNOTS, branch.at)[0]]
        pieces = (inner, outer) if branch.bends else (inner,)
        knots = tuple(k / len(pieces) for k in range(len(pieces) + 1))
        for degrees in pieces:
            line.append(_step(line[-1], dir_from(branch.azimuth, math.radians(degrees)),
                              branch.length * stretch / len(pieces)))
        thin_end = _step(line[-1], _along(line, knots, 1.0)[1], BRANCH_REACHES * stretch)
        left = (-math.sin(branch.azimuth), math.cos(branch.azimuth), 0.0)
        bodies.append(Body((*line[:-1], thin_end), (*(BRANCH_HALF_WIDTH for _ in pieces), 0.0), left, PART_BRANCH))
        for spikelet in branch.spikelets:
            start, along = _along(line, knots, spikelet.at)
            bodies.append(_spikelet_body(start, along, left, spikelet, lerp(CLOSED_SPREAD, 1.0, spread), size))

    for k, (at, degrees) in enumerate(TOP_SPIKELETS):
        start, along = _along(axis, AXIS_KNOTS, at)
        left = unit(cross(along, (0.0, 1.0, 0.0)))
        spikelet = Spikelet(at, degrees, 1.0 + k * math.pi, 1.0)
        bodies.append(_spikelet_body(start, along, left, spikelet, lerp(CLOSED_SPREAD, 1.0, spread), size))
    return tuple(bodies)


@dataclass(frozen=True)
class Vertex:
    position: Vec3
    normal: Vec3
    part: int
    half_width: float  # of its body there; at a point that of the ring next to it
    along: float       # share of its body, 0 at its foot


def _vertices(body: Body) -> tuple[Vertex, ...]:
    out = []
    last = len(body.line) - 1
    for k, (centre, half_width) in enumerate(zip(body.line, body.half_widths)):
        before, after = body.line[max(k - 1, 0)], body.line[min(k + 1, last)]
        along = unit((after[0] - before[0], after[1] - before[1], after[2] - before[2]))
        if half_width == 0.0:
            end = -1.0 if k == 0 else 1.0
            out.append(Vertex(centre, (end * along[0], end * along[1], end * along[2]), body.part,
                              body.half_widths[1 if k == 0 else k - 1], k / last))
            continue
        e2 = unit(cross(along, body.beside))
        e1 = cross(e2, along)
        for i in range(SIDES):
            c, s = math.cos(2.0 * math.pi * i / SIDES), math.sin(2.0 * math.pi * i / SIDES)
            normal = (e1[0] * c + e2[0] * s, e1[1] * c + e2[1] * s, e1[2] * c + e2[2] * s)
            out.append(Vertex(_step(centre, normal, half_width), normal, body.part, half_width, k / last))
    return tuple(out)


@cache
def ear_vertices(t: float) -> tuple[Vertex, ...]:
    """Every vertex at time t in [0, 1] or at WILTED, in the same order at all times."""
    if not (0.0 <= t <= 1.0 or t == WILTED):
        raise ValueError(f"seed head time must be in [0, 1] or {WILTED} (wilted), got {t}")
    return tuple(v for body in _bodies(t) for v in _vertices(body))


def _triangles() -> tuple[Triangle, ...]:
    """Counter-clockwise seen from outside. The foot of a branch is open: it lies on what carries it."""
    out: list[Triangle] = []
    first = 0
    for body in _bodies(1.0):
        for low, high in zip(body.half_widths, body.half_widths[1:]):
            second = first + (SIDES if low > 0.0 else 1)
            for i in range(SIDES):
                j = (i + 1) % SIDES
                if high > 0.0:
                    out.append((first + i if low > 0.0 else first, second + j, second + i))
                if low > 0.0:
                    out.append((first + i, first + j, second + j if high > 0.0 else second))
            first = second
        first += 1  # every body ends in a point
    return tuple(out)


TRIANGLES = _triangles()
VERTEX_COUNT = len(ear_vertices(1.0))
