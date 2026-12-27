"""Single-leaf bake of the Virginia stock, species `stock_leaf`: blocks and parameters as leaf_bake.py describes.

The leaf has the lengths, angles and arch of the grass leaf, so that the light map's blade is its middle line. Its own
are the width (14 mm on a blade of 80 mm, drawing scale 0.4) and the outline: a narrow stalk, widest beyond the middle,
pointed. The texture shows the leaf undistorted, as wide as the full blade (width_share). Three vertices across give
the fold along the midrib. The sheath is no tube but the foot of the stalk, a strip that clasps a good third of the
stem: the drawing squeezes it to 4 mm, where a closed tube would be a collar.

Regenerate the committed file (../../assets/organs/stock_leaf.vat.glb), from dev/:
    ~/miniconda3/envs/splat-env/bin/python organ/bake_stock_leaf.py ../assets/organs
"""
from __future__ import annotations

import dataclasses
import sys

import leaf_curves as lc
import leaf_mesh as lm
from decline import DeclineParams, smoothstep
from leaf_bake import LeafSpecies, bake_main

WIDTH_M = 0.0358      # along the fold; from edge to edge 14 mm at the drawing scale 0.4
STALK_SHARE = 0.17    # width of the stalk over that of the blade
STALK_END = 0.04      # blade fraction at which the stalk begins to widen
WIDEST = 0.62         # blade fraction of the full width
TIP_POWER = 2.2       # how long the blade stays broad beyond it
V_COLLAR = 0.0625     # the drawn sheath is 4 of 84 mm

MESH = lm.GeometryParams(blade_segments=11, cross_segments=2, sheath_rows=1, sheath_taper=1.1, collar_open=0.3,
                         sheath_width_factor=STALK_SHARE, blade_row_power=1.2, curl_base_rad=0.35, curl_gain_rad=1.0,
                         curl_power=1.0, sheath_radius_min_m=0.0025, sheath_radius_per_age_m=0.0,
                         sheath_radius_max_m=0.0025)
# A tuft leaf already leans 68 degrees at rest; the grass's droop would push it through the ground.
DECLINE = DeclineParams(DECLINE_RESIDUAL=0.75, SHRIVEL_FRACTION=1.0, ANGLE_SENESCENT_DEG=6.0, SHRIVEL_ANGLE_DEG=10.0,
                        SHRIVEL_ARCH_RAD=0.4)


def width_share(s: float) -> float:
    """Width of the blade at fraction s over its full width."""
    if s <= WIDEST:
        return STALK_SHARE + (1.0 - STALK_SHARE) * smoothstep((s - STALK_END) / (WIDEST - STALK_END))
    return 1.0 - ((s - WIDEST) / (1.0 - WIDEST)) ** TIP_POWER


def outline(width: float, s: float, p: lm.GeometryParams) -> float:
    return max(width * width_share(s), p.min_width_m)


def recorded_geometry() -> dict[str, object]:
    """The mesh constants without those of the grass's outline and of whole plants, and the outline of this leaf."""
    unused = ("outline_base", "outline_rise", "outline_taper", "twist_range_rad")
    used = {k: v for k, v in dataclasses.asdict(MESH).items() if k not in unused}
    return {**used, "stalk_share": STALK_SHARE, "stalk_end": STALK_END, "widest": WIDEST, "tip_power": TIP_POWER}


STOCK_LEAF = LeafSpecies(name="stock_leaf", curves=lc.CurveParams(width_m=WIDTH_M), mesh=MESH, outline=outline,
                         v_collar=V_COLLAR, u_share=width_share, params=dataclasses.asdict(DECLINE),
                         geometry=recorded_geometry())


if __name__ == "__main__":
    sys.exit(bake_main(STOCK_LEAF, __doc__))
