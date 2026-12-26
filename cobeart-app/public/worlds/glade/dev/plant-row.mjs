// The plant page's species and row of plants: fixed engine steps of plant time, staggered over the plants (GE10),
// supply, death and restart, the shade from above, and the readout of one plant. A finished seed lands at once and
// leaves the scene: nothing is sown from it. Pure module apart from the plants it steps in place.

import { addCanopy, createLightMap, createOwnIndex } from '../engine/light.mjs';
import { demand } from '../engine/needs.mjs';
import { createPlant, leafCount, livingSize, plantString, stepPlant } from '../engine/plant.mjs';
import { poseLeaves, writePoseClock } from '../engine/pose.mjs';
import { createPartRecords, poseLeafBases, poseParts } from '../engine/pose-parts.mjs';
import { PLANT_CLOCK, PLANT_FLOATS } from '../render/organ/leaf-layout.mjs';
import { openProjects } from '../engine/projects.mjs';
import { nextFlower } from '../engine/reproduction.mjs';
import { reachOf, uptakeOf } from '../engine/roots.mjs';
import { hasRipeSeed, releaseSeed, seedWaitsFor } from '../engine/seeds.mjs';
import { flowerOf } from '../engine/species.mjs';
import { isAlive, isLivingShoot } from '../engine/string.mjs';
import { PAID, VALUE_STRIDE } from '../engine/slots.mjs';
import { PLANT_STEPS_PER_S } from '../sim/plants.mjs';
import { GRASS_RATES, GRASS_VALUES, createGrass, grassDefaults } from '../species/grass.mjs';
import { STOCK_RATES, STOCK_VALUES, createStock, stockDefaults } from '../species/stock.mjs';

/** Plant time between two engine steps, s. */
export const STEP_S = 1 / PLANT_STEPS_PER_S;
const TIME_TOLERANCE = 1e-9;
/** A plant's own light map, wide enough for its leaves: the plants of the row do not shade each other. */
const GROUND = { x: [-500, 500], y: [-500, 500], z: [0, 2500] };
/** Upright and at the size of the model, as the page draws it. */
export const PLACE = Object.freeze({ x: 0, y: 0, rotation: 0, mmPerModelMetre: 1000 });

/** @typedef {import('../engine/species.mjs').Species} Species */

/**
 * A species the page can show.
 * @typedef {object} PageSpecies
 * @property {string} name
 * @property {readonly {key: string, group: string, min: number, max: number, step: number, unit?: string,
 *   description: string}[]} values its sliders
 * @property {Readonly<Record<'walking' | 'standing', Readonly<Record<string, number>>>>} rates its preset buttons
 * @property {() => Record<string, number>} defaults
 * @property {(values: Record<string, number>) => Species} create
 */

/** @type {PageSpecies[]} */
export const PAGE_SPECIES = [
  { name: 'grass', values: GRASS_VALUES, rates: GRASS_RATES, defaults: grassDefaults, create: createGrass },
  { name: 'stock', values: STOCK_VALUES, rates: STOCK_RATES, defaults: stockDefaults, create: createStock },
];

/**
 * @param {string} name
 * @returns {PageSpecies}
 */
export function speciesNamed(name) {
  const found = PAGE_SPECIES.find((entry) => entry.name === name);
  if (!found) {
    throw new Error(`species is ${name}; choose one of ${PAGE_SPECIES.map((entry) => entry.name).join(', ')}`);
  }
  return found;
}

/** @returns {boolean} whether the species has stem pieces or flowers, which are drawn without wind */
export const hasParts = ({ organs }) => organs.stem !== undefined || organs.flower !== undefined;

/**
 * @typedef {object} RowPlant
 * @property {import('../engine/plant.mjs').Plant} plant
 * @property {import('../engine/light.mjs').LightMap} map its own
 * @property {import('../engine/light.mjs').OwnIndex} own scratch of `map`
 * @property {number} seed
 * @property {number} start row time at which it was sown
 * @property {number} offset share of a step by which its decisions are ahead
 * @property {number} steps engine steps done
 * @property {number} organDeaths leaves, flowers and stem pieces that died of shortage
 * @property {number} organDrops those it dropped
 * @property {number} deaths of shortage in the last step
 * @property {number} taken water taken in the last step
 * @property {number} waterUsed in the last step
 * @property {number} energyUsed for upkeep in the last step
 * @property {number} energyMade in the last step
 * @property {number} energyLost in the last step, released seeds not included
 * @property {boolean} released whether the last step finished a seed, which left
 * @property {number} seedPaid energy the last step paid into its seed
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
 * @property {number | null} ratio return; projects above 1 are paid, best first, but of a place's options only the
 *   best, and of the flowers not begun yet only the best. Null for the seed of a species with `reproduction`, which
 *   has none: seedWaits of the readout tells why it is not paid
 * @property {number} paidShare 0 to 1
 * @property {number} cost energy, full-size leaves
 * @property {number | null} light full-size leaves; null for a project that serves no leaf or flower
 * @property {boolean} atMost whether `ratio` and `light` are only upper bounds
 */

/** @returns {RowPlant} */
function sow(species, seed, start, offset, shade) {
  const map = createLightMap(GROUND, species.extinction);
  addCanopy(map, shade);
  return {
    plant: createPlant(species, seed >>> 0), map, own: createOwnIndex(map), seed: seed >>> 0, start, offset, steps: 0,
    organDeaths: 0, organDrops: 0, deaths: 0, taken: 0,
    waterUsed: 0, energyUsed: 0, energyMade: 0, energyLost: 0, released: false, seedPaid: 0,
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

/** @returns {number} energy paid into the plant's seed, 0 without one */
const paidForSeed = ({ seed, values }) => (seed === null ? 0 : values[seed.slot * VALUE_STRIDE + PAID]);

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
  const paidBefore = paidForSeed(plant);
  const { deaths, drops, waterUsed, energyUsed, energyMade, energyLost } = stepPlant(plant, species, around, STEP_S);
  entry.steps++;
  entry.deaths = deaths;
  entry.organDeaths += deaths;
  entry.organDrops += drops;
  entry.taken = water;
  entry.waterUsed = waterUsed;
  entry.energyUsed = energyUsed;
  entry.energyMade = energyMade;
  entry.energyLost = energyLost;
  // A seed opened in this step started at 0. Read before a ripe one leaves.
  entry.seedPaid = paidForSeed(plant) - paidBefore;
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
 * Writes the leaf records of every plant, plant i for row i of the plant table, and its pose clock into that row. The
 * leaves on stem pieces have their bases at the moment of the pose.
 * @param {Row} row
 * @param {Species} species
 * @param {Float32Array} out at least rowLeafCount(row) records
 * @param {Float32Array} table the data of the plant table
 * @returns {number} records written
 */
export function poseRow(row, species, out, table) {
  return row.plants.reduce((index, entry, i) => {
    const { plant } = entry;
    const alpha = alphaOf(row, entry);
    writePoseClock(plant.clock - plant.shownClock, plant.lastClock, plant.lastDt / species.organs.leaf.fade_s,
      alpha, table, i * PLANT_FLOATS + PLANT_CLOCK);
    const end = poseLeaves(plant, species, i, out, index);
    poseLeafBases(plant, species, alpha, out, index);
    return end;
  }, 0);
}

/**
 * Writes the records of every plant's stem pieces and flowers at the moment of poseRow.
 * @param {Row} row
 * @param {Species} species
 * @param {import('../engine/pose-parts.mjs').PartRecords} [parts] emptied and filled, so that its arrays are kept
 * @returns {import('../engine/pose-parts.mjs').PartRecords} `parts`
 */
export function poseRowParts(row, species, parts = createPartRecords()) {
  parts.stemCount = 0;
  parts.flowerCount = 0;
  row.plants.forEach((entry, i) => poseParts(entry.plant, species, i, alphaOf(row, entry), parts));
  return parts;
}

const losesHealth = (organ) => isAlive(organ) && organ.health < organ.prevHealth;

/**
 * Sets apart what one plant is doing: dead (or gone), starving (a leaf, flower or stem piece lost health or died of
 * shortage in its last step), growing (some project is worth its price, or the last step finished a seed of a species
 * without `reproduction`), making seeds (all it pays for, of a species with `reproduction`: its last step paid for a
 * seed, or nothing keeps it from paying), else waiting.
 * @param {RowPlant} entry
 * @param {Species} species
 * @returns {'gone' | 'dead' | 'starving' | 'growing' | 'making seeds' | 'waiting'}
 */
export function statusOf({ plant, deaths, released, seedPaid }, species) {
  if (plant.gone) return 'gone';
  if (plant.dead) return 'dead';
  if (deaths > 0 || [plant.leaves, plant.flowers, plant.pieces].some((organs) => organs.some(losesHealth))) {
    return 'starving';
  }
  if (openProjects(plant).some(({ ratio }) => ratio > 1)) return 'growing';
  if (species.reproduction !== undefined) {
    return seedPaid > 0 || seedWaitsFor(plant, species) === null ? 'making seeds' : 'waiting';
  }
  return released ? 'growing' : 'waiting';
}

/**
 * The plant's open projects, best return first, ties in the plant's order, which is how it pays them. A seed without a
 * return comes last, as it is paid from what is left.
 * @param {import('../engine/plant.mjs').Plant} plant
 * @param {Species} species
 * @returns {ShownProject[]}
 */
const shownProjects = (plant, { reproduction }) => openProjects(plant)
  .map(({ action, cost, paid, ratio, light }) => ({
    action, ratio: action === 'seed' && reproduction !== undefined ? null : ratio, paidShare: paid / cost, cost, light,
    atMost: light !== null && ratio <= 1,
  }))
  // Two infinite returns subtract to NaN, which sort treats as a tie.
  .sort((a, b) => (b.ratio ?? -Infinity) - (a.ratio ?? -Infinity));

/**
 * The text of the readout's seed line.
 * @param {number | null} share of the seed's cost that is paid; null without a seed
 * @param {string | null} waits why nothing is paid for it, null if nothing keeps it waiting
 * @returns {string}
 */
export const seedText = (share, waits) =>
  `${share === null ? 'none' : `${(100 * share).toFixed(0)}% paid`}${waits === null ? '' : `, waits: ${waits}`}`;

/**
 * The text of a project's cells: action, return, share paid, cost, light.
 * @param {ShownProject} project
 * @returns {string[]}
 */
export function projectCells({ action, ratio, paidShare, cost, light, atMost }) {
  const mark = atMost ? '≤' : '';
  const shownRatio = ratio === Infinity ? '∞' : ratio?.toFixed(2) ?? '-';
  return [
    action, `${mark}${shownRatio}`, `${(100 * paidShare).toFixed(0)}%`,
    cost.toFixed(2), light === null ? '-' : `${mark}${light.toFixed(2)}`,
  ];
}

/** @returns {{living: number, fading: number}} */
const counted = (organs) => {
  const living = organs.filter(isAlive).length;
  return { living, fading: organs.length - living };
};

/**
 * The living stems of a plant, each with all that branches from it: how many there are, how many of them have an open
 * or opening flower and how many flowers these have on average, 0 without any.
 * @returns {{living: number, blooming: number, flowersEach: number}}
 */
function countedStems({ pieces, flowers }) {
  const firstOf = (piece) => (piece.below === null ? piece : firstOf(piece.below));
  const living = pieces.filter((piece) => piece.below === null && isAlive(piece)).length;
  const onStems = flowers.filter((flower) => isAlive(flower) && flower.below !== null);
  const blooming = new Set(onStems.map(({ below }) => firstOf(below))).size;
  return { living, blooming, flowersEach: blooming === 0 ? 0 : onStems.length / blooming };
}

const copyOf = (prices) => prices && { water: { ...prices.water }, energy: { ...prices.energy } };

/**
 * What a living plant that has decided once would give for its next flower at the prices of that decision: its need
 * for one, and the worth of one in full light against its cost, both at the price of energy (reproduction.mjs).
 * @returns {{need: number, worth: number, cost: number} | null}
 */
const shownBloom = (plant, species) => (species.reproduction === undefined || plant.dead || plant.prices === null ?
  null : {
    ...nextFlower(plant, species, plant.prices), cost: flowerOf(species).cost * plant.prices.energy.value,
  });

/**
 * Sizes and energy are in full-size leaves. `flowers`, `stems` and `pieces`, those of the stems, are null for a species
 * without them; `bloom`, `usual` and `seedWaits` for one without `reproduction`, for a dead plant and before the first
 * step.
 * @param {Row} row
 * @param {Species} species
 * @param {number} index the plant in the row
 */
export function readout(row, species, index) {
  const entry = row.plants[index];
  const { plant } = entry;
  const living = plant.leaves.filter(isAlive);
  const projects = shownProjects(plant, species);
  const seedProject = projects.find((project) => project.action === 'seed');
  return {
    seed: entry.seed,
    status: statusOf(entry, species),
    string: plantString(plant),
    livingLeaves: living.length,
    fadingLeaves: leafCount(plant) - living.length,
    shoots: plant.shoots.filter(isLivingShoot).length,
    flowers: species.organs.flower === undefined ? null : counted(plant.flowers),
    stems: species.organs.stem === undefined ? null : countedStems(plant),
    pieces: species.organs.stem === undefined ? null : counted(plant.pieces),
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
    prices: copyOf(plant.prices),
    usual: plant.dead ? null : copyOf(plant.usual),
    bloom: shownBloom(plant, species),
    projects,
    seedPaidShare: seedProject?.paidShare ?? null,
    // Paying may have used up what was spare.
    seedWaits: species.reproduction === undefined || plant.dead || plant.prices === null || entry.seedPaid > 0 ? null :
      seedWaitsFor(plant, species),
    seedsReleased: entry.seedsReleased,
    shade: row.shade,
    shadeLight: Math.exp(-species.extinction * row.shade),
    age: plant.time,
    organDeaths: entry.organDeaths,
    organDrops: entry.organDrops,
    plantDeaths: row.plantDeaths,
    gone: plant.gone,
  };
}
