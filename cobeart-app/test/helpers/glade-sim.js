// Shared helpers for the Glade simulation tests. Not a test file: it does not match test/**/*.test.js.

/** @typedef {{ x: number[], y: number[], z: number[] }} Arena Arena bounds in mm. */
/** @typedef {{ x: number, y: number, z: number } | null} Foot */

const loadStep = () => import('../../public/worlds/glade/sim/step.mjs');

/**
 * Appends a plant at (x, y) mm with `energy` and `peak` (writes `state`).
 * @param {object} state simulation state
 * @param {number} x
 * @param {number} y
 * @param {number} energy
 * @param {number} [peak] highest energy the plant has held
 * @returns {number} the new plant's slot
 */
const addPlant = (state, x, y, energy, peak = energy) => {
  const i = state.count++;
  const p = state.plants;
  p.x[i] = x; p.y[i] = y; p.energy[i] = energy; p.id[i] = state.nextId++; p.seed[i] = i;
  p.peak[i] = peak;
  return i;
};

/**
 * Runs the double-buffered loop for `seconds`, with the foot given per time, calling `each(state, t, stats)` after
 * every step.
 * @param {object} params simulation parameters
 * @param {Arena} arena
 * @param {number} seconds
 * @param {(t: number) => Foot} footAt
 * @param {(state: object, t: number, stats: object) => void} [each]
 * @returns {Promise<object>} the latest state
 */
const run = async (params, arena, seconds, footAt, each = () => {}) => {
  const { resetState, step } = await loadStep();
  let { a, b, scratch } = resetState(params, arena);
  const n = Math.round(seconds / params.dt);
  for (let k = 1; k <= n; k++) {
    const t = k * params.dt;
    const stats = step(a, b, footAt(t), params, scratch);
    [a, b] = [b, a];
    each(a, t, stats);
  }
  return a;
};

module.exports = { addPlant, run };
