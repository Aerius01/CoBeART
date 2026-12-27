"""Single-leaf bake of the grass, species `grass_leaf`: blocks and parameters as leaf_bake.py describes.

Regenerate the committed file (../../assets/organs/grass_leaf.vat.glb), from dev/:
    ~/miniconda3/envs/splat-env/bin/python organ/bake_grass_leaf.py ../assets/organs
"""
from __future__ import annotations

import dataclasses
import sys

import leaf_curves as lc
import leaf_mesh as lm
import reference as ref
from decline import DeclineParams
from leaf_bake import LeafSpecies, bake_main

DECLINE = DeclineParams(DECLINE_RESIDUAL=0.7, SHRIVEL_FRACTION=1.0, ANGLE_SENESCENT_DEG=12.0, SHRIVEL_ANGLE_DEG=25.0,
                        SHRIVEL_ARCH_RAD=0.8)


def recorded_params() -> dict[str, float]:
    """species_params.params: DECLINE, and five values of a whole plant's vitality that are recorded only (nothing
    reads them). The order of the keys is part of the file's bytes."""
    d = dataclasses.asdict(DECLINE)
    return {"V_DEAD": 0.15, "DECLINE_AGE_SPREAD": 0.4, "DECLINE_AGE_REF": 3.0, "DECLINE_JITTER": 0.1, **d,
            "DECLINE_SPLAY_DEG": 25.0}


GRASS_LEAF = LeafSpecies(name="grass_leaf", curves=lc.CurveParams(), mesh=ref.MESH, outline=lm.leaf_width,
                         v_collar=lc.V_COLLAR, u_share=lambda s: 1.0, params=recorded_params(),
                         geometry=dataclasses.asdict(ref.MESH))


if __name__ == "__main__":
    sys.exit(bake_main(GRASS_LEAF, __doc__))
