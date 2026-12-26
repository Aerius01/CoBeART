// The plant page's row of plants: fixed engine steps of plant time, staggered over the plants (GE10), supply, death and
// restart, the shade from above, and the readout of one plant. A finished seed lands at once and leaves the scene:
// nothing is sown from it. Pure module apart from the plants it steps in place.

import { addCanopy, createLightMap, createOwnIndex } from '../engine/light.mjs';
import { demand } from '../engine/needs.mjs';
import { createPlant, leafCount, livingSize, plantString, stepPlant } from '../engine/plant.mjs';
import { poseLeaves, writePoseClock } from '../engine/pose.mjs';
import { PLANT_CLOCK, PLANT_FLOATS } from '../render/organ/leaf-layout.mjs';
import { openProjects } from '../engine/projects.mjs';
import { reachOf, uptakeOf } from '../engine/roots.mjs';
import { hasRipeSeed, releaseSeed } from '../engine/seeds.mjs';
import { isAlive } from '../engine/string.mjs';
import { PLANT_STEPS_PER_S } from '../sim/plants.mjs';

/** Plant time between two engine steps, s. */
export const STEP_S = 1 / PLANT_STEPS_PER_S;
const TIME_TOLERANCE = 1e-9;
/** A plant's own light map, wide enough for its leaves: the plants of the row do not shade each other. */
const GROUND = { x: [-500, 500], y: [-500, 500], z: [0, 2500] };
/** Upright and at the size of the model, as the page draws it. */
export const PLACE = Object.freeze({ x: 0, y: 0, rotation: 0, mmPerModelMetre: 1000 });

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
 * @property {number} waterUsed by its leaves in the last step
 * @property {number} energyUsed for upkeep in the last step
 * @property {number} energyMade in the last step
 * @property {number} energyLost in the last step, released seeds not included
 * @property {boolean} released whether the last step finished a seed, which left
 * @property {number} seedsReleased since it was sown
 * @property {number} energyReleased with those seeds
 */

/**
 * @typedef {object} Row
 * @property {number} time plant time in s
 * @property {RowPlant[]} plants
 * @property {number} nextSeed the seed an automatic restart takes
 * @property {number} plantDeaths plants that are gone, replaced or not
 * @property {number} shade leaf area index of the canopy above every plant's map
 */

/**
 * An open project as the readout shows it.
 * @typedef {object} ShownProject
 * @property {string} action
 * @property {number} ratio return; above 1 it is being paid
 * @property {number} paidShare 0 to 1
 * @property {number} cost energy, full-size leaves
 * @property {number | null} light full-size leaves; null for a project without a leaf
 * @property {boolean} atMost whether `ratio` and `light` are only upper bounds
 */

/** @returns {RowPlant} */
function sow(species, seed, start, offset, shade) {
  const map = createLightMap(GROUND, species.extinction);
  addCanopy(map, shade);
  return {
    plant: createPlant(species, seed >>> 0), map, own: createOwnIndex(map), seed: seed >>> 0, start, offset, steps: 0,
    leafDeaths: 0, leafDrops: 0, deaths: 0, taken: 0,
    waterUsed: 0, energyUsed: 0, energyMade: 0, energyLost: 0, released: false,
    seedsReleased: 0, energyReleased: 0,
  };
}

/**
 * @param {Species} species
 * @param {{seed: number, count: number, shade?: number}} options seeds count up from `seed`; `shade` as in setShade
 * @returns {Row}
 */
export function createRow(species, { seed, count, shade = 0 }) {
  assertShade(shade);
  return {
    time: 0,
    plants: Array.from({ length: count }, (_, i) => sow(species, seed + i, 0, i / count, shade)),
    nextSeed: seed + count,
    plantDeaths: 0,
    shade,
  };
}

function assertShade(index) {
  if (!(index >= 0 && Number.isFinite(index))) {
    throw new Error(`shade is ${index}; give a leaf area index of at least 0`);
  }
}

/**
 * Shades every plant of the row, and those sown later, from above. Changes the row in place.
 * @param {Row} row
 * @param {number} index leaf area over the ground
 */
export function setShade(row, index) {
  assertShade(index);
  for (const { map } of row.plants) {
    addCanopy(map, -row.shade);
    addCanopy(map, index);
  }
  row.shade = index;
}

/**
 * One engine step of an entry, with `supply` of the water it asks for and, per root unit, of what one takes. A seed
 * this finishes is released in the same step, as the world's `sow` does.
 */
function stepEntry(entry, species, supply) {
  const { plant, map, own } = entry;
  map.extinction = species.extinction;
  const water = supply * demand(plant, species, STEP_S);
  const around = {
    map, own, place: PLACE, water, supply: supply * uptakeOf(species, plant.units),
    supplyOneMore: supply * uptakeOf(species, plant.units + 1),
  };
  const { deaths, drops, waterUsed, energyUsed, energyMade, energyLost } = stepPlant(plant, species, around, STEP_S);
  entry.steps++;
  entry.deaths = deaths;
  entry.leafDeaths += deaths;
  entry.leafDrops += drops;
  entry.taken = water;
  entry.waterUsed = waterUsed;
  entry.energyUsed = energyUsed;
  entry.energyMade = energyMade;
  entry.energyLost = energyLost;
  entry.released = hasRipeSeed(plant);
  if (!entry.released) return;
  entry.energyReleased += releaseSeed(plant);
  entry.seedsReleased++;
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
      entry = sow(species, row.nextSeed++, row.time, entry.offset, row.shade);
      row.plants[i] = entry;
    }
  }
}

/** Where the entry is between its last step and its next one, for posing. */
export const alphaOf = (row, entry) => Math.min(1, Math.max(0, stepsAt(row, entry) - entry.steps));

/** The records poseRow writes. */
export const rowLeafCount = (row) => row.plants.reduce((sum, { plant }) => sum + leafCount(plant), 0);

/**
 * Writes the leaf records of every plant, plant i for row i of the plant table, and its pose clock into that row.
 * @param {Row} row
 * @param {Species} species
 * @param {Float32Array} out at least rowLeafCount(row) records
 * @param {Float32Array} table the data of the plant table
 * @returns {number} records written
 */
export function poseRow(row, species, out, table) {
  return row.plants.reduce((index, entry, i) => {
    const { plant } = entry;
    writePoseClock(plant.clock - plant.shownClock, plant.lastClock, plant.lastDt / species.organs.leaf.fade_s,
      alphaOf(row, entry), table, i * PLANT_FLOATS + PLANT_CLOCK);
    return poseLeaves(plant, species, i, out, index);
  }, 0);
}

/**
 * Sets apart what one plant is doing: dead (or gone), starving (a leaf lost health or died of shortage in its last
 * step), growing (some project is worth its price, or the last step finished a seed), else waiting.
 * @param {RowPlant} entry
 * @returns {string}
 */
export function statusOf({ plant, deaths, released }) {
  if (plant.gone) return 'gone';
  if (plant.dead) return 'dead';
  if (deaths > 0 || plant.leaves.some((leaf) => isAlive(leaf) && leaf.health < leaf.prevHealth)) return 'starving';
  return released || openProjects(plant).some(({ ratio }) => ratio > 1) ? 'growing' : 'waiting';
}

/**
 * The plant's open projects, best return first, ties in the plant's order, which is how it pays them.
 * @param {import('../engine/plant.mjs').Plant} plant
 * @returns {ShownProject[]}
 */
const shownProjects = (plant) => openProjects(plant)
  .map(({ action, cost, paid, ratio, light }) => ({
    action, ratio, paidShare: paid / cost, cost, light, atMost: light !== null && ratio <= 1,
  }))
  // Two infinite returns subtract to NaN, which sort treats as a tie.
  .sort((a, b) => b.ratio - a.ratio);

/**
 * The text of the readout's seed line.
 * @param {number | null} share of the seed's cost that is paid; null without a seed
 * @returns {string}
 */
export const seedText = (share) => (share === null ? 'none' : `${(100 * share).toFixed(0)}% paid`);

/**
 * The text of a project's cells: action, return, share paid, cost, light.
 * @param {ShownProject} project
 * @returns {string[]}
 */
export function projectCells({ action, ratio, paidShare, cost, light, atMost }) {
  const mark = atMost ? '≤' : '';
  return [
    action, `${mark}${ratio === Infinity ? '∞' : ratio.toFixed(2)}`, `${(100 * paidShare).toFixed(0)}%`,
    cost.toFixed(2), light === null ? '-' : `${mark}${light.toFixed(2)}`,
  ];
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
  const projects = shownProjects(plant);
  const seedProject = projects.find((project) => project.action === 'seed');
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
    usedPerS: entry.waterUsed / STEP_S,
    rootUnits: plant.units,
    reachMm: reachOf(species.roots.reach_mm, plant.units),
    uptakePerS: uptakeOf(species, plant.units),
    energy: plant.energy,
    energyMax: species.energy.store_max,
    madePerS: plant.income,
    upkeepPerS: entry.energyUsed / STEP_S,
    prices: plant.prices && { water: { ...plant.prices.water }, energy: { ...plant.prices.energy } },
    projects,
    seedPaidShare: seedProject?.paidShare ?? null,
    seedsReleased: entry.seedsReleased,
    shade: row.shade,
    shadeLight: Math.exp(-species.extinction * row.shade),
    age: plant.time,
    leafDeaths: entry.leafDeaths,
    leafDrops: entry.leafDrops,
    plantDeaths: row.plantDeaths,
    gone: plant.gone,
  };
}
