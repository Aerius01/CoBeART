// The plant page's row of plants: fixed engine steps of plant time, staggered over the plants (GE10), supply, death and
// restart, and the readout of one plant. Pure module apart from the plants it steps in place.

import { createLightMap, createOwnIndex } from '../engine/light.mjs';
import {
  createPlant, demand, isAlive, leafCount, livingSize, openProjects, plantString, stepPlant,
} from '../engine/plant.mjs';
import { poseLeaves } from '../engine/pose.mjs';
import { PLANT_STEPS_PER_S } from '../sim/plants.mjs';

/** Plant time between two engine steps, s. */
export const STEP_S = 1 / PLANT_STEPS_PER_S;
const TIME_TOLERANCE = 1e-9;
/** A plant's own light map, wide enough for its leaves: the plants of the row do not shade each other. */
const GROUND = { x: [-500, 500], y: [-500, 500], z: [0, 2500] };
/** Upright and at the size of the model, as the page draws it. */
const PLACE = Object.freeze({ x: 0, y: 0, rotation: 0, mmPerModelMetre: 1000 });

/** @typedef {import('../engine/species.mjs').Species} Species */

/**
 * @typedef {object} RowPlant
 * @property {import('../engine/plant.mjs').Plant} plant
 * @property {import('../engine/light.mjs').LightMap} map its own
 * @property {import('../engine/light.mjs').OwnIndex} own scratch of `map`
 * @property {number} seed
 * @property {number} start row time at which it was sown
 * @property {number} offset share of a step by which its decisions are ahead
 * @property {number} steps engine steps done
 * @property {number} leafDeaths leaves that died of shortage
 * @property {number} leafDrops leaves it dropped
 * @property {number} deaths leaves that died in the last step
 * @property {number} taken water taken in the last step
 */

/**
 * @typedef {object} Row
 * @property {number} time plant time in s
 * @property {RowPlant[]} plants
 * @property {number} nextSeed the seed an automatic restart takes
 * @property {number} plantDeaths plants that are gone, replaced or not
 */

/** @returns {RowPlant} */
function sow(species, seed, start, offset) {
  const map = createLightMap(GROUND, species.extinction);
  return {
    plant: createPlant(species, seed >>> 0), map, own: createOwnIndex(map), seed: seed >>> 0, start, offset, steps: 0,
    leafDeaths: 0, leafDrops: 0, deaths: 0, taken: 0,
  };
}

/**
 * @param {Species} species
 * @param {{seed: number, count: number}} options seeds count up from `seed`
 * @returns {Row}
 */
export function createRow(species, { seed, count }) {
  return {
    time: 0,
    plants: Array.from({ length: count }, (_, i) => sow(species, seed + i, 0, i / count)),
    nextSeed: seed + count,
    plantDeaths: 0,
  };
}

/** One engine step of an entry, with `supply` of the water it asks for. */
function stepEntry(entry, species, supply) {
  const { plant, map, own } = entry;
  map.extinction = species.extinction;
  const water = supply * demand(plant, species, STEP_S);
  const around = { map, own, place: PLACE, water, supply: supply * species.water.uptake };
  const { deaths, drops } = stepPlant(plant, species, around, STEP_S);
  entry.steps++;
  entry.deaths = deaths;
  entry.leafDeaths += deaths;
  entry.leafDrops += drops;
  entry.taken = water;
}

const stepsAt = (row, entry) => (row.time - entry.start) / STEP_S + entry.offset;

/**
 * Advances the row by `dt` of plant time, taking every engine step this passes. A dead plant is stepped until gone,
 * then replaced under `autoRestart`. Changes the row in place.
 * @param {Row} row
 * @param {Species} species
 * @param {number} dt s of plant time
 * @param {{supply: number, autoRestart: boolean}} options supply as a share of the water a plant asks for
 */
export function advanceRow(row, species, dt, { supply, autoRestart }) {
  row.time += dt;
  for (let i = 0; i < row.plants.length; i++) {
    let entry = row.plants[i];
    const target = Math.floor(stepsAt(row, entry) + TIME_TOLERANCE);
    while (entry.steps < target && !entry.plant.gone) {
      stepEntry(entry, species, supply);
      if (entry.plant.gone) row.plantDeaths++;
    }
    if (entry.plant.gone && autoRestart) {
      entry = sow(species, row.nextSeed++, row.time, entry.offset);
      row.plants[i] = entry;
    }
  }
}

/** Where the entry is between its last step and its next one, for posing. */
export const alphaOf = (row, entry) => Math.min(1, Math.max(0, stepsAt(row, entry) - entry.steps));

/** The most records poseRow writes. */
export const rowLeafCount = (row) => row.plants.reduce((sum, { plant }) => sum + leafCount(plant), 0);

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
 * Sets apart what one plant is doing: dead (or gone), starving (a leaf lost health or died of shortage in its last
 * step), growing (some project is worth its price), else waiting.
 * @param {RowPlant} entry
 * @returns {string}
 */
export function statusOf({ plant, deaths }) {
  if (plant.gone) return 'gone';
  if (plant.dead) return 'dead';
  if (deaths > 0 || plant.leaves.some((leaf) => isAlive(leaf) && leaf.health < leaf.prevHealth)) return 'starving';
  return openProjects(plant).some(({ ratio }) => ratio > 1) ? 'growing' : 'waiting';
}

/**
 * Sizes and energy are in full-size leaves.
 * @param {Row} row
 * @param {Species} species
 * @param {number} index the plant in the row
 */
export function readout(row, species, index) {
  const entry = row.plants[index];
  const { plant } = entry;
  const living = plant.leaves.filter(isAlive);
  return {
    seed: entry.seed,
    status: statusOf(entry),
    string: plantString(plant),
    livingLeaves: living.length,
    fadingLeaves: leafCount(plant) - living.length,
    shoots: plant.shoots.filter((shoot) => shoot.leaves.some(isAlive)).length,
    size: livingSize(plant),
    water: plant.water,
    waterMax: species.water.reserve_max,
    takenPerS: entry.taken / STEP_S,
    energy: plant.energy,
    energyMax: species.energy.store_max,
    madePerS: plant.income,
    age: plant.time,
    leafDeaths: entry.leafDeaths,
    leafDrops: entry.leafDrops,
    plantDeaths: row.plantDeaths,
    gone: plant.gone,
  };
}
