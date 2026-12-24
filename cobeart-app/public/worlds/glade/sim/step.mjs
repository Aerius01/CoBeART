// Glade simulation step: one fixed tick of the field and plant operators on the state (GL grill G21, GE47).
// Pure module: no DOM, window or WebGL, so node --test can import it.
import { createFieldScratch, decay, deposit, diffuse, spill } from './field.mjs';
import { plantEnergy } from '../engine/plant.mjs';
import { createPlantScratch, feed, sow, spawn } from './plants.mjs';
import { createState } from './state.mjs';

/**
 * Per-operator scratch for one grid shape, not part of the state (G13).
 * @typedef {object} StepScratch
 * @property {import('./field.mjs').FieldScratch} field
 * @property {import('./plants.mjs').PlantScratch} plants
 */

/**
 * Accounting of one step. The water of the ground, the plants and what is held for them changes by `waterDeposited -
 * waterDecayed - waterUsed - waterLost`, the energy of the plants by `energyMade + energySeeded - energyUsed -
 * energyLost`.
 * @typedef {object} StepStats
 * @property {number} waterDeposited added to the ground by the foot
 * @property {number} waterDecayed left the ground through its half-life
 * @property {number} waterUsed by leaves
 * @property {number} waterLost with plants that died
 * @property {number} energyMade by photosynthesis
 * @property {number} energySeeded all that new plants without a parent hold, which comes from nowhere
 * @property {number} energyUsed for upkeep
 * @property {number} energyLost with leaves, projects and plants that died
 * @property {number} spawned plants appended this step, from both kinds of seeds
 * @property {number} sown those of them from plants' seeds; what they hold was their parents'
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
 * @param {import('./state.mjs').GladeState} state whose grid and light map it is built for
 * @returns {StepScratch}
 */
export function createStepScratch(state) {
  return { field: createFieldScratch(state.grid), plants: createPlantScratch(state) };
}

/**
 * One step on `state`, changed in place: deposit, diffuse, spill, decay, feed, sow and spawn.
 * @param {import('./state.mjs').GladeState} state
 * @param {import('./field.mjs').Foot} foot
 * @param {import('../params.mjs').GladeParams} params
 * @param {import('../engine/species.mjs').Species} species built from `params.grass`
 * @param {StepScratch} scratch
 * @returns {StepStats}
 */
export function step(state, foot, params, species, scratch) {
  const waterDeposited = deposit(state.grid, foot, params, scratch.field);
  diffuse(state.grid, params, scratch.field);
  spill(state.grid, params, scratch.field);
  const waterDecayed = decay(state.grid, params);
  const books = feed(state, params, species, scratch.plants);
  const sown = sow(state, params, species, scratch.plants);
  const automatic = spawn(state, params, species, scratch.plants);
  let energySeeded = 0;
  for (let i = state.count - automatic; i < state.count; i++) energySeeded += plantEnergy(state.plants.plant[i]);
  return { waterDeposited, waterDecayed, ...books, energySeeded, spawned: sown + automatic, sown };
}

/**
 * A fresh state seeded from `params.seed` plus its scratch; for start, `R` and structural edits.
 * @param {import('../params.mjs').GladeParams} params
 * @param {import('../params.mjs').Arena} arena
 * @returns {Simulation}
 */
export function resetState(params, arena) {
  const state = createState(params, arena);
  return { state, scratch: createStepScratch(state) };
}

/**
 * The water the plants store and what is held for them.
 * @param {import('./state.mjs').GladeState} state
 * @returns {number}
 */
export function totalPlantWater(state) {
  const { plant, held } = state.plants;
  let sum = 0;
  for (let i = 0; i < state.count; i++) sum += plant[i].water + held[i];
  return sum;
}

/**
 * The energy in the plants: stores, living leaves and the paid parts of open projects.
 * @param {import('./state.mjs').GladeState} state
 * @returns {number} full-size leaves
 */
export function totalPlantEnergy(state) {
  return state.plants.plant.reduce((sum, plant) => sum + plantEnergy(plant), 0);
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
