// A tuft of long narrow leaves, in two builds that are kept until they have been compared in the arena (GR33). Start
// values: those of the rework prototype, in the units of growth/species.mjs, but for what photos of Poa annua show
// otherwise: the ear stands on a stalk (GR34) that leans a little, and the side shoots lean further out.

import { changeSpecies, createSpecies } from '../species.mjs';

const everywhere = { from: 1 };
const ears = { from: 5 };
const tillers = { from: 1, to: 3 };

export const GRASS = createSpecies({
  name: 'grass',
  leaf: {
    length_m: 0.14, width_m: 0.005707, angle_rad: -0.36, income: 1.2, upkeep: 0.2, water: 0.01722, photo_share: 0.5,
    cost: 1,
  },
  stem: {
    length_m: 0.012, tuft_length_m: 0.012, tuft_pieces: 0, resistance: 200, cost: 8.361, upkeep: 0.8361, water: 0.03,
    righting: 0.8, bend_rad: 0.08, energy_resistance: 0,
  },
  flower: {
    cost: 1.045, upkeep: 0.03484, water: 0.003, radius_m: 0.004, stalk_m: 0.12, stalk_splay_rad: 0.25,
    worth: 0.8, seed_rate: 0.1, open_s: 1.5,
  },
  root: {
    conductance: 0.1, reach_m: 0.056, cost: 0.2787, cost_power: 3, upkeep: 0.0209, water: 0.0008, strength: 6,
    wilt_s: 3,
  },
  seed: { wish: 0.08611, steepness: 8, offset: 5, cost: 1.742, reserve_s: 2, range_m: 0.25 },
  mind: {
    rate: 0.18, hunger: 0.1, horizon_s: 3, memory_s: 30, choice: 10, energy_floor: 0.3, water_floor: 0.02, recover: 0.3,
    start: 1.045,
  },
  pace: { build_s: 0.33, ring_s: 1, wilt_water_s: 1.2, wilt_energy_s: 10 },
  store: { base: 1.394, per_ring: 2.09, per_m: 6.968 },
  rules: {
    leaf: { main: everywhere, side: everywhere },
    flower: { main: ears, side: ears },
    stem: { main: everywhere, side: everywhere },
    branch: { main: tillers, side: tillers, above: 2, most_order: 2, splay_rad: [0.15, 0.7] },
  },
});

/** The same grass, but the main axis starts with short pieces, so that its lower leaves stand close together. */
export const GRASS_TUFT = changeSpecies(GRASS, { name: 'grass tuft', stem: { tuft_pieces: 8, tuft_length_m: 0.002 } });
