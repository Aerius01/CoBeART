// Shared helpers for the Glade simulation tests. Not a test file: it does not match test/**/*.test.js.

/** @typedef {{ x: number[], y: number[], z: number[] }} Arena Arena bounds in mm. */
/** @typedef {{ x: number, y: number, z: number } | null} Foot */

/** The simulation modules of Glade, merged; the module names do not clash. */
const loadSim = async () => ({
  ...await import('../../public/worlds/glade/params.mjs'),
  ...await import('../../public/worlds/glade/species/grass.mjs'),
  ...await import('../../public/worlds/glade/species/index.mjs'),
  ...await import('../../public/worlds/glade/engine/plant.mjs'),
  ...await import('../../public/worlds/glade/engine/needs.mjs'),
  ...await import('../../public/worlds/glade/engine/seeds.mjs'),
  ...await import('../../public/worlds/glade/engine/projects.mjs'),
  ...await import('../../public/worlds/glade/sim/state.mjs'),
  ...await import('../../public/worlds/glade/sim/field.mjs'),
  ...await import('../../public/worlds/glade/sim/plants.mjs'),
  ...await import('../../public/worlds/glade/sim/seeding.mjs'),
  ...await import('../../public/worlds/glade/sim/step.mjs'),
});

/**
 * Appends a plant of the first kind at (x, y) mm as spawning would, without charging the ground (writes `state`).
 * @param {Awaited<ReturnType<typeof loadSim>>} sim
 * @param {object} state simulation state
 * @param {object} species
 * @param {number} x
 * @param {number} y
 * @param {{ seed?: number }} [options]
 * @returns {number} the new plant's slot
 */
const addPlant = (sim, state, species, x, y, { seed = state.nextId } = {}) =>
  sim.appendPlant(state, [species], 0, x, y, seed);

/** The preset's params for grass alone, with `overrides`. */
const presetWith = async (preset, overrides) =>
  ({ ...(await loadSim()).PRESETS[preset], flower_share: 0, ...overrides });

/**
 * Runs the loop for `seconds`, with the foot given per time, calling `each(state, t, stats)` after every step.
 * @param {object} params simulation parameters
 * @param {Arena} arena
 * @param {number} seconds
 * @param {(t: number) => Foot} footAt
 * @param {(state: object, t: number, stats: object) => void} [each]
 * @returns {Promise<object>} the state
 */
const run = async (params, arena, seconds, footAt, each = () => {}) => {
  const sim = await loadSim();
  const speciesList = sim.createSpeciesList(params);
  const { state, scratch } = sim.resetState(params, arena);
  const n = Math.round(seconds / params.dt);
  for (let k = 1; k <= n; k++) {
    const t = k * params.dt;
    const stats = sim.step(state, footAt(t), params, speciesList, scratch);
    each(state, t, stats);
  }
  return state;
};

/**
 * @param {object} species the grass
 * @returns {object} it without the option of an ear, so that its plants make no seeds
 */
const withoutEars = (species) => ({
  ...species,
  rules: { ...species.rules, B: (bud, ctx) => [species.rules.B(bud, ctx)].flat()[0] },
});

/** Distance from the origin below which 90% of the live plants stand. */
const gladeRadius = (state) => {
  const d = Array.from({ length: state.count }, (_, i) => Math.hypot(state.plants.x[i], state.plants.y[i]));
  d.sort((p, q) => p - q);
  return d.length === 0 ? 0 : d[Math.floor(0.9 * (d.length - 1))];
};

/**
 * Follows the water and the energy of a run against what its steps say they moved.
 * @param {Awaited<ReturnType<typeof loadSim>>} sim
 * @param {object} state
 * @returns {{ check: (stats: object, what: string) => void, worst: () => number }} `check` after every step
 */
const follow = (sim, state) => {
  const holdings = () => ({
    water: sim.totalWater(state.grid) + sim.totalPlantWater(state), energy: sim.totalPlantEnergy(state),
  });
  const booked = holdings();
  const flow = { water: booked.water, energy: booked.energy };
  let worst = 0;
  const check = (stats, what) => {
    booked.water += stats.waterDeposited - stats.waterDecayed - stats.waterUsed - stats.waterLost;
    booked.energy += stats.energyMade + stats.energySeeded - stats.energyUsed - stats.energyLost;
    flow.water += stats.waterDeposited;
    flow.energy += stats.energyMade + stats.energySeeded;
    const held = holdings();
    for (const key of ['water', 'energy']) {
      const off = Math.abs(held[key] - booked[key]) / (1 + flow[key]);
      worst = Math.max(worst, off);
      if (!(off <= 1e-8)) throw new Error(`${what}: ${held[key]} ${key} held, ${booked[key]} booked`);
    }
  };
  return { check, worst: () => worst };
};

module.exports = { loadSim, addPlant, presetWith, run, withoutEars, gladeRadius, follow };
