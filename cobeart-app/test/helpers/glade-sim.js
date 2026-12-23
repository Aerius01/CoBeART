// Shared helpers for the Glade simulation tests. Not a test file: it does not match test/**/*.test.js.

/** @typedef {{ x: number[], y: number[], z: number[] }} Arena Arena bounds in mm. */
/** @typedef {{ x: number, y: number, z: number } | null} Foot */

/** The simulation modules of Glade, merged; the module names do not clash. */
const loadSim = async () => ({
  ...await import('../../public/worlds/glade/params.mjs'),
  ...await import('../../public/worlds/glade/species/grass.mjs'),
  ...await import('../../public/worlds/glade/engine/plant.mjs'),
  ...await import('../../public/worlds/glade/sim/state.mjs'),
  ...await import('../../public/worlds/glade/sim/field.mjs'),
  ...await import('../../public/worlds/glade/sim/plants.mjs'),
  ...await import('../../public/worlds/glade/sim/step.mjs'),
});

/**
 * Appends a plant at (x, y) mm as spawning would, without charging the ground (writes `state`).
 * @param {Awaited<ReturnType<typeof loadSim>>} sim
 * @param {object} state simulation state
 * @param {object} species
 * @param {number} x
 * @param {number} y
 * @param {{ seed?: number, energy?: number }} [options] `energy` is what the engine plant starts with
 * @returns {number} the new plant's slot
 */
const addPlant = (sim, state, species, x, y, { seed = state.nextId, energy = 0.02 } = {}) => {
  const i = state.count;
  sim.ensureCapacity(state, i + 1);
  const plant = sim.createPlant(species, seed, [energy]);
  const p = state.plants;
  p.x[i] = x; p.y[i] = y; p.id[i] = state.nextId++; p.seed[i] = seed;
  p.plant[i] = plant;
  p.held[i] = 0; p.owed[i] = 0;
  p.size[i] = sim.livingSize(plant);
  p.reserve[i] = plant.reserve[0];
  state.count++;
  return i;
};

/**
 * Runs the loop for `seconds`, with the foot given per time, calling `each(state, t, stats, species)` after every step.
 * @param {object} params simulation parameters
 * @param {Arena} arena
 * @param {number} seconds
 * @param {(t: number) => Foot} footAt
 * @param {(state: object, t: number, stats: object, species: object) => void} [each]
 * @returns {Promise<object>} the state
 */
const run = async (params, arena, seconds, footAt, each = () => {}) => {
  const sim = await loadSim();
  const species = sim.createGrass(params.grass);
  const { state, scratch } = sim.resetState(params, arena);
  const n = Math.round(seconds / params.dt);
  for (let k = 1; k <= n; k++) {
    const t = k * params.dt;
    const stats = sim.step(state, footAt(t), params, species, scratch);
    each(state, t, stats, species);
  }
  return state;
};

/** Distance from the origin below which 90% of the live plants stand. */
const gladeRadius = (state) => {
  const d = Array.from({ length: state.count }, (_, i) => Math.hypot(state.plants.x[i], state.plants.y[i]));
  d.sort((p, q) => p - q);
  return d.length === 0 ? 0 : d[Math.floor(0.9 * (d.length - 1))];
};

module.exports = { loadSim, addPlant, run, gladeRadius };
