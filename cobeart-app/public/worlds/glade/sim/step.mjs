// Glade simulation step: one fixed tick of the field and plant operators on the state (GL grill G21, GE47).
// Pure module: no DOM, window or WebGL, so node --test can import it.
import { createFieldScratch, decay, deposit, diffuse, spill } from './field.mjs';
import { plantEnergy } from '../engine/plant.mjs';
import { createPlantScratch, feed, spawn } from './plants.mjs';
import { createState } from './state.mjs';

/**
 * Per-operator scratch for one grid shape, not part of the state (G13).
 * @typedef {object} StepScratch
 * @property {import('./field.mjs').FieldScratch} field
 * @property {import('./plants.mjs').PlantScratch} plants
 */

/**
 * Energy accounting of one step, in E. Ground + plantEnergy of all plants + what is held for them changes by
 * `deposited - decayed - consumed`.
 * @typedef {object} StepStats
 * @property {number} deposited energy the foot added to the ground
 * @property {number} consumed energy that left the system through plants (upkeep, leaf costs and deaths)
 * @property {number} decayed energy that left the ground through its half-life
 * @property {number} spawned plants appended this step
 */

/**
 * Latest sighting of the `foot_role` body: arena mm plus its receipt time on the local clock.
 * @typedef {{ x: number, y: number, z: number, receivedMs: number } | null} Sighting
 */

/**
 * @typedef {object} Simulation
 * @property {import('./state.mjs').GladeState} state
 * @property {StepScratch} scratch
 */

/**
 * @param {import('./state.mjs').Grid} grid
 * @param {number} capacity pool capacity to size the plant index for (it grows with the pool)
 * @returns {StepScratch}
 */
export function createStepScratch(grid, capacity) {
  return { field: createFieldScratch(grid), plants: createPlantScratch(grid, capacity) };
}

/**
 * One step on `state`, changed in place: deposit, diffuse, spill, decay, feed and spawn.
 * @param {import('./state.mjs').GladeState} state
 * @param {import('./field.mjs').Foot} foot
 * @param {import('../params.mjs').GladeParams} params
 * @param {import('../engine/species.mjs').Species} species built from `params.grass`
 * @param {StepScratch} scratch
 * @returns {StepStats}
 */
export function step(state, foot, params, species, scratch) {
  const deposited = deposit(state.grid, foot, params, scratch.field);
  diffuse(state.grid, params, scratch.field);
  spill(state.grid, params, scratch.field);
  const decayed = decay(state.grid, params);
  const consumed = feed(state, params, species, scratch.plants);
  const spawned = spawn(state, params, species, scratch.plants);
  return { deposited, consumed, spawned, decayed };
}

/**
 * A fresh state seeded from `params.seed` plus its scratch; for start, `R` and structural edits.
 * @param {import('../params.mjs').GladeParams} params
 * @param {import('../params.mjs').Arena} arena
 * @returns {Simulation}
 */
export function resetState(params, arena) {
  const state = createState(params, arena);
  return { state, scratch: createStepScratch(state.grid, state.capacity) };
}

/**
 * Energy stored in the plants and held for them, in E.
 * @param {import('./state.mjs').GladeState} state
 * @param {import('../engine/species.mjs').Species} species
 * @returns {number}
 */
export function totalPlantEnergy(state, species) {
  const { plant, held } = state.plants;
  let sum = 0;
  for (let i = 0; i < state.count; i++) sum += plantEnergy(plant[i], species)[0] + held[i];
  return sum;
}

/**
 * The foot for this step: the sighting's position, or null when there is none or it is older than
 * `foot_timeout_ms` on the receipt clock.
 * @param {Sighting} sighting
 * @param {number} nowMs same clock as `sighting.receivedMs` (performance.now())
 * @param {import('../params.mjs').GladeParams} params
 * @returns {import('./field.mjs').Foot}
 */
export function resolveFoot(sighting, nowMs, params) {
  if (sighting === null) return null;
  if (nowMs - sighting.receivedMs > params.foot_timeout_ms) return null;
  return { x: sighting.x, y: sighting.y, z: sighting.z };
}
