// The plant page's row of plants: fixed engine steps of plant time, staggered over the plants (GE10), supply, death and
// restart, and the readout of one plant. Pure module apart from the plants it steps in place.

import { createPlant, demand, plantString, stepPlant } from '../engine/plant.mjs';
import { poseLeaves } from '../engine/pose.mjs';
import { GRASS_ACTIONS } from '../species/grass.mjs';

/** Plant time between two engine steps, s. */
export const STEP_S = 1 / 6;
const TIME_TOLERANCE = 1e-9;

/** @typedef {import('../engine/species.mjs').Species} Species */

/**
 * @typedef {object} RowPlant
 * @property {import('../engine/plant.mjs').Plant} plant
 * @property {number} seed
 * @property {number} start row time at which it was sown
 * @property {number} offset share of a step by which its decisions are ahead
 * @property {number} steps engine steps done
 * @property {number} leafDeaths
 * @property {number} births leaves born in the last step
 * @property {number} deaths leaves that died in the last step
 * @property {number} taken energy taken in the last step, E
 */

/**
 * @typedef {object} Row
 * @property {number} time plant time in s
 * @property {RowPlant[]} plants
 * @property {number} nextSeed the seed an automatic restart takes
 * @property {number} plantDeaths plants that are gone, replaced or not
 */

/** @returns {RowPlant} */
const sow = (species, seedEnergy, seed, start, offset) => ({
  plant: createPlant(species, seed >>> 0, [seedEnergy]), seed: seed >>> 0, start, offset, steps: 0, leafDeaths: 0,
  births: 0, deaths: 0, taken: 0,
});

/**
 * @param {Species} species
 * @param {{seed: number, count: number, seedEnergy: number}} options seeds count up from `seed`
 * @returns {Row}
 */
export function createRow(species, { seed, count, seedEnergy }) {
  return {
    time: 0,
    plants: Array.from({ length: count }, (_, i) => sow(species, seedEnergy, seed + i, 0, i / count)),
    nextSeed: seed + count,
    plantDeaths: 0,
  };
}

const stepsAt = (row, entry) => (row.time - entry.start) / STEP_S + entry.offset;

/**
 * Advances the row by `dt` of plant time, taking every engine step this passes. A dead plant is stepped until gone,
 * then replaced under `autoRestart`. Changes the row in place.
 * @param {Row} row
 * @param {Species} species
 * @param {number} dt s of plant time
 * @param {{supply: number, autoRestart: boolean, seedEnergy: number}} options supply as a share of the demand
 */
export function advanceRow(row, species, dt, { supply, autoRestart, seedEnergy }) {
  row.time += dt;
  for (let i = 0; i < row.plants.length; i++) {
    let entry = row.plants[i];
    const target = Math.floor(stepsAt(row, entry) + TIME_TOLERANCE);
    while (entry.steps < target && !entry.plant.gone) {
      const taken = demand(entry.plant, species, STEP_S).map((d) => supply * d);
      const { births, deaths } = stepPlant(entry.plant, species, taken, STEP_S);
      entry.steps++;
      entry.births = births;
      entry.deaths = deaths;
      entry.leafDeaths += deaths;
      entry.taken = taken[0];
      if (entry.plant.gone) row.plantDeaths++;
    }
    if (entry.plant.gone && autoRestart) {
      entry = sow(species, seedEnergy, row.nextSeed++, row.time, entry.offset);
      row.plants[i] = entry;
    }
  }
}

/** Where the entry is between its last step and its next one, for posing. */
export const alphaOf = (row, entry) => Math.min(1, Math.max(0, stepsAt(row, entry) - entry.steps));

/** The most records poseRow writes. */
export const rowLeafCount = (row) => row.plants.reduce((sum, { plant }) => sum + plant.leaves.length, 0);

/**
 * Writes the leaf records of every plant, plant i with plant index i.
 * @param {Row} row
 * @param {Species} species
 * @param {Float32Array} out at least rowLeafCount(row) records
 * @returns {number} records written
 */
export function poseRow(row, species, out) {
  return row.plants.reduce((index, entry, i) =>
    poseLeaves(entry.plant, species, alphaOf(row, entry), i, out, index), 0);
}

/**
 * Sets apart what one plant is doing: dead (or gone), starving (a leaf wilted or died in its last step), saving for a
 * build it cannot pay yet, else growing.
 * @param {RowPlant} entry
 * @returns {string}
 */
export function statusOf({ plant, deaths }) {
  if (plant.gone) return 'gone';
  if (plant.dead) return 'dead';
  if (deaths > 0 || plant.leaves.some((leaf) => leaf.death === null && leaf.health < leaf.prevHealth)) {
    return 'starving';
  }
  const pending = plant.symbols.find((symbol) => symbol.seq === plant.pending);
  return pending ? `saving for a ${GRASS_ACTIONS[pending.kind]}` : 'growing';
}

/**
 * @param {Row} row
 * @param {Species} species
 * @param {{leaf_cost: number}} values those of the species
 * @param {number} index the plant in the row
 */
export function readout(row, species, values, index) {
  const entry = row.plants[index];
  const { plant } = entry;
  const living = plant.leaves.filter((leaf) => leaf.death === null);
  return {
    seed: entry.seed,
    status: statusOf(entry),
    string: plantString(plant),
    livingLeaves: living.length,
    fadingLeaves: plant.leaves.length - living.length,
    shoots: plant.shoots.filter((shoot) => shoot.leaves.some((leaf) => leaf.death === null)).length,
    sizeE: living.reduce((sum, leaf) => sum + leaf.size, 0) * values.leaf_cost,
    fullSizeE: species.absorb_max[0] / (species.organs.leaf.upkeep[0] / species.organs.leaf.cost[0]),
    // A build that uses the reserve up can leave a rounding error below zero.
    reserveE: Math.max(0, plant.reserve[0]),
    reserveMaxE: species.reserve_max[0],
    takenPerS: entry.taken / STEP_S,
    age: plant.time,
    leafDeaths: entry.leafDeaths,
    plantDeaths: row.plantDeaths,
    gone: plant.gone,
  };
}
