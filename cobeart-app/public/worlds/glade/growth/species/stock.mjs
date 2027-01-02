// A flowering plant: a tuft of short pieces, a ring of leaning stems and flowers on stalks. Start values: those of the
// rework prototype, in the units of growth/species.mjs, but for what photos of Malcolmia maritima show otherwise
// (GF38): an upright stem in the middle, a ring that starts nearly flat and curves up evenly, no leaf above a flower.

import { createSpecies } from '../species.mjs';

const everywhere = { from: 1 };
const lowBuds = { from: 2, to: 6 };

export const STOCK = createSpecies({
  name: 'stock',
  leaf: {
    length_m: 0.06, width_m: 0.01395, angle_rad: 0.14, income: 1.2, upkeep: 0.2, water: 0.01722, photo_share: 0.5,
    cost: 1,
  },
  stem: {
    length_m: 0.032, tuft_length_m: 0.003, tuft_pieces: 6, resistance: 100, cost: 6.968, upkeep: 0.8361, water: 0.03,
    righting: 0.75, bend_rad: 0.12, energy_resistance: 0,
  },
  flower: {
    cost: 0.6968, upkeep: 0.03484, water: 0.005, radius_m: 0.0125, stalk_m: 0.018, stalk_splay_rad: 0.96, worth: 1,
    seed_rate: 0.1, open_s: 1.5,
  },
  root: {
    conductance: 0.1, reach_m: 0.056, cost: 0.2787, cost_power: 3, upkeep: 0.0209, water: 0.0008, strength: 4,
    wilt_s: 3,
  },
  seed: { wish: 0.3588, steepness: 8, offset: 5, cost: 1.742, reserve_s: 1, range_m: 0.25 },
  mind: {
    rate: 0.18, hunger: 0.1, horizon_s: 3, memory_s: 15, choice: 6, energy_floor: 0.3, water_floor: 0.02, recover: 0.3,
    start: 1.045,
  },
  pace: { build_s: 0.33, ring_s: 1, wilt_water_s: 1.2, wilt_energy_s: 10 },
  store: { base: 1.394, per_ring: 1.394, per_m: 3.484 },
  rules: {
    leaf: { main: { from: 1, to: 9 }, side: { from: 1, to: 3 } },
    // The main axis counts its flower places from above the tuft.
    flower: { main: { from: 10 }, side: { from: 4 } },
    stem: { main: everywhere, side: everywhere },
    // The middle stem is under way before the ring begins, or hardly any plant would have one.
    branch: { main: lowBuds, side: lowBuds, above: 4, most_order: 1, splay_rad: [1, 1.35] },
  },
});
