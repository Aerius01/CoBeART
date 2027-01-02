// The plant page's row of plants of the new growth engine: each plant alone in a lab of growth-world.mjs, so that the
// plants of the row do not shade each other and grow as lone ones do, with its drawing and the records of all of them;
// rain, drought and shade, a changed species, death and restart, the readout of one plant and the species values that
// get a slider. Pure module apart from the rows it changes in place: no DOM, no WebGL.

import { addCanopy } from '../engine/light.mjs';
import { createDrawing, isGone, noteTurn, writePoseClock } from '../growth/drawing.mjs';
import { storeOf } from '../growth/network.mjs';
import { SpeciesError, changeSpecies } from '../growth/species.mjs';
import { GRASS, GRASS_TUFT } from '../growth/species/grass.mjs';
import { STOCK } from '../growth/species/stock.mjs';
import { organsOf } from '../growth/tree.mjs';
import { growthLook, growthShape } from '../render/organ/growth-look.mjs';
import { PLANT_CLOCK, PLANT_FLOATS } from '../render/organ/leaf-layout.mjs';
import { appendDrawing, createGroup, emptyGroup } from '../render/organ/part-groups.mjs';
import { PLANT_TINT, plantTint } from '../render/organ/part-layout.mjs';
import { MEAGRE, MIDDLE_MM, TURN_S, addPlant, createLab, turnLab } from './growth-world.mjs';

/** @typedef {import('../growth/species.mjs').Species} Species */
/** @typedef {import('../growth/plan.mjs').Option} Option */

/** By name. @type {Readonly<Record<string, Readonly<Species>>>} */
export const PAGE_SPECIES = Object.freeze(Object.fromEntries([GRASS, GRASS_TUFT, STOCK].map((s) => [s.name, s])));

/** What falls on a plant of a new row, water per cell and s. */
export const START_RAIN = MEAGRE.rain;
/**
 * Ground around each plant, mm. A lone plant at its start values needs far less than a lab has of itself, but sliders
 * can give it roots that reach much further.
 */
const GROUND_MARGIN_MM = 2000;
const TIME_TOLERANCE_S = 1e-9;
const MM_PER_M = 1000;

/**
 * @param {string} name
 * @returns {Readonly<Species>}
 */
export function speciesNamed(name) {
  if (!Object.hasOwn(PAGE_SPECIES, name)) {
    throw new Error(`species is ${name}; choose one of ${Object.keys(PAGE_SPECIES).join(', ')}`);
  }
  return PAGE_SPECIES[name];
}

/**
 * @typedef {object} RowPlant
 * @property {import('./growth-world.mjs').Lab} lab its own
 * @property {import('../growth/plant.mjs').Plant} plant
 * @property {import('../growth/drawing.mjs').Drawing} drawing
 * @property {number} seed
 * @property {readonly Option[]} options those of its last decision
 * @property {'none' | 'decided' | 'rested' | 'lost'} lastTurn what it did in its last turn; `lost`: something withered
 *   or it died, so it made no decision
 * @property {number} seedsReleased
 * @property {boolean} isGone whether it died and nothing of it is left to be seen
 */

/**
 * @typedef {object} Row
 * @property {Readonly<Species>} species of the living plants and of those sown later
 * @property {import('../render/organ/part-layout.mjs').PartShape} shape of `species`
 * @property {number} time plant time in s
 * @property {number} rest s of plant time not yet taken in a turn, below TURN_S
 * @property {number} rain water per cell and s, outside a drought
 * @property {boolean} isDry whether there is a drought
 * @property {number} shade leaf area index of the canopy above every plant
 * @property {RowPlant[]} plants by place
 * @property {number} nextSeed the seed an automatic restart takes
 * @property {number} plantDeaths plants that died, replaced or not
 * @property {import('../render/organ/part-layout.mjs').PartGroup} group the records of all plants, plant i for row i
 *   of the plant table, as their last turns left them
 */

function assertFrom0(name, value) {
  if (!(value >= 0 && Number.isFinite(value))) throw new Error(`${name} is ${value}; give a number of at least 0`);
}

/** @returns {RowPlant} */
function sow(row, seed) {
  const lab = createLab({ rain: row.isDry ? 0 : row.rain, margin_mm: GROUND_MARGIN_MM });
  addCanopy(lab.map, row.shade);
  const { plant } = addPlant(lab, row.species, seed >>> 0, MIDDLE_MM, MIDDLE_MM);
  return {
    lab, plant, drawing: createDrawing(), seed: seed >>> 0, options: [], lastTurn: 'none', seedsReleased: 0,
    isGone: false,
  };
}

/**
 * @param {Readonly<Species>} species
 * @param {{seed: number, count: number, rain?: number, isDry?: boolean, shade?: number,
 *   group?: import('../render/organ/part-layout.mjs').PartGroup}} options seeds count up from `seed`; `group` is that
 *   of the row this one replaces, which is emptied and taken over: a renderer uploads a group only if its version is
 *   new to it
 * @returns {Row}
 */
export function createRow(species, {
  seed, count, rain = START_RAIN, isDry = false, shade = 0, group = createGroup(),
}) {
  assertFrom0('rain', rain);
  assertFrom0('shade', shade);
  if (!(Number.isInteger(count) && count >= 1)) throw new Error(`createRow: count is ${count}; give at least 1 plant`);
  /** @type {Row} */
  const row = {
    species, shape: growthShape(species), time: 0, rest: 0, rain, isDry, shade, plants: [], nextSeed: seed + count,
    plantDeaths: 0, group,
  };
  emptyGroup(group);
  group.version++;
  row.plants = Array.from({ length: count }, (_, i) => sow(row, seed + i));
  return row;
}

/** @param {Row} row changed in place @param {number} rain water per cell and s, outside a drought */
export function setRain(row, rain) {
  assertFrom0('rain', rain);
  row.rain = rain;
  for (const { lab } of row.plants) lab.rain = row.isDry ? 0 : rain;
}

/** @param {Row} row changed in place @param {boolean} isDry whether no rain falls */
export function setDrought(row, isDry) {
  row.isDry = isDry;
  setRain(row, row.rain);
}

/** @param {Row} row changed in place @param {number} index leaf area over the ground, of a canopy above every plant */
export function setShade(row, index) {
  assertFrom0('shade', index);
  for (const { lab } of row.plants) {
    // The old one out and the new one in, which leaves the map exact; adding the difference would round.
    addCanopy(lab.map, -row.shade);
    addCanopy(lab.map, index);
  }
  row.shade = index;
}

/**
 * Makes `species` that of the living plants and of those sown later. Dead plants keep theirs. The leaves that the
 * plants have keep their length and angle, but what growthShape takes from a species is drawn anew at once on all
 * parts, also of dead plants that still fade: the width of blades, the radius of the stock's flowers, and how fast
 * flowers open and wilt. The light map keeps what was entered.
 * @param {Row} row changed in place
 * @param {Readonly<Species>} species with the name and `pace.build_s` of the row's: others take a new row
 */
export function setSpecies(row, species) {
  if (species.name !== row.species.name) {
    throw new Error(`setSpecies: the row grows ${row.species.name}, not ${species.name}; create a new row for it`);
  }
  // Drawn ages count in `build_s` while births are in seconds, so grown parts would turn young or old.
  if (species.pace.build_s !== row.species.pace.build_s) {
    throw new Error(`setSpecies: pace.build_s is ${species.pace.build_s}, but the plants of the row were built with ` +
      `${row.species.pace.build_s}; create a new row for it`);
  }
  row.species = species;
  row.shape = growthShape(species);
  for (const { plant, drawing } of row.plants) if (!drawing.isDead) plant.species = species;
}

function turnPlant(row, entry) {
  const { lab, plant, drawing } = entry;
  const { time } = lab;
  const grown = lab.grown[0];
  turnLab(lab);
  // A dead plant's lab is empty and only its time goes on.
  if (grown === undefined) return;
  const { turn } = grown;
  noteTurn(drawing, plant, turn, time, TURN_S);
  if (turn.options !== null) entry.options = turn.options;
  entry.lastTurn = turn.options !== null ? 'decided' : turn.hasRested ? 'rested' : 'lost';
  entry.seedsReleased += turn.ripe;
  if (turn.hasDied) row.plantDeaths++;
}

/** @param {Row} row @param {RowPlant} entry @returns {number} s in the plant's own time at which it is shown now */
export const momentOf = (row, { lab }) => Math.max(0, lab.time - TURN_S + row.rest);

function writeRowRecords(row) {
  const { group } = row;
  emptyGroup(group);
  row.plants.forEach(({ plant, drawing, isGone: gone }, i) => {
    if (!gone && drawing.dt > 0) appendDrawing(group, drawing, growthLook(plant.species), i);
  });
  group.version++;
}

/**
 * Advances the row by `dt` of plant time in whole turns, keeping the remainder, and writes the records anew if a turn
 * was taken.
 * @param {Row} row changed in place
 * @param {number} dt s of plant time
 * @param {{autoRestart: boolean}} options whether a new plant takes the place of one that is gone
 */
export function advanceRow(row, dt, { autoRestart }) {
  assertFrom0('dt', dt);
  row.time += dt;
  row.rest += dt;
  let hasTurned = false;
  while (row.rest >= TURN_S - TIME_TOLERANCE_S) {
    row.rest -= TURN_S;
    hasTurned = true;
    row.plants.forEach((entry, i) => {
      turnPlant(row, entry);
      // At the turn and not at the frame, so that a restart does not depend on how long frames are.
      entry.isGone ||= isGone(entry.drawing, entry.lab.time - TURN_S);
      if (entry.isGone && autoRestart) row.plants[i] = sow(row, row.nextSeed++);
    });
  }
  if (hasTurned) writeRowRecords(row);
}

/**
 * Writes the pose clock and tint of every plant into its row of the plant table.
 * @param {Row} row
 * @param {Float32Array} table the data of the plant table
 */
export function poseRow(row, table) {
  row.plants.forEach((entry, i) => {
    writePoseClock(entry.drawing, momentOf(row, entry), table, i * PLANT_FLOATS + PLANT_CLOCK);
    table[i * PLANT_FLOATS + PLANT_TINT] = plantTint(entry.seed);
  });
}

/** @param {RowPlant} entry @returns {number} how high its highest piece ends, mm; 0 once it is gone */
export const heightOf = ({ plant, isGone: gone }) =>
  (gone ? 0 : MM_PER_M * Math.max(...plant.pieces.map(({ end }) => end[2])));

const copyOf = (prices) => prices && { energy: { ...prices.energy }, water: { ...prices.water } };

/** A leaf or flower as plain numbers. One built in the last turn has no light and no water yet. */
const shownOrgan = (organ) =>
  organ && { isServed: organ.isServed ?? null, health: organ.health, light: organ.light ?? null };

/**
 * @param {number} index of the piece in the plant's pieces
 * @param {import('../growth/tree.mjs').Piece} piece
 * @returns {string} that number, the order of its axis and its place on it
 */
const pieceLabel = (index, { order, place }) => `#${index} o${order} p${place}`;

/**
 * The options of the last decision on pieces that still stand, best `net` first. `paid` is what lies towards the
 * option now, which is more than `cost - left` of the decision if the plant then paid for it, and 0 once built.
 */
function shownOptions({ plant, options, drawing }) {
  if (drawing.isDead) return [];
  const shown = [];
  for (const { piece, action, net, cost, left } of options) {
    const index = piece === null ? -1 : plant.pieces.indexOf(piece);
    if (piece !== null && index < 0) continue;
    const paid = piece === null ? plant.ringPaid : piece.paid[action];
    shown.push({ action, piece: piece === null ? null : pieceLabel(index, piece), net, cost, left, paid });
  }
  return shown.sort((a, b) => b.net - a.net);
}

/**
 * What one plant of the row is and weighs, as plain numbers and strings. Reading changes nothing.
 * @param {Row} row
 * @param {number} index its place
 */
export function readout(row, index) {
  const entry = row.plants[index];
  if (entry === undefined) {
    throw new Error(`readout: there is no plant at place ${index}; give 0 to ${row.plants.length - 1}`);
  }
  const { plant, drawing, lab } = entry;
  const organs = organsOf(plant);
  return {
    index,
    seed: entry.seed,
    status: entry.isGone ? 'gone' : drawing.isDead ? 'dead' : 'alive',
    lastTurn: entry.lastTurn,
    age: lab.time,
    energy: plant.energy,
    store: storeOf(plant),
    rings: plant.rings,
    ringPaid: plant.ringPaid,
    rootHealth: plant.rootHealth,
    seedsReleased: entry.seedsReleased,
    seedBegun: plant.seeds,
    prices: copyOf(plant.prices),
    usual: copyOf(plant.usual),
    leaves: organs.filter(({ kind }) => kind === 'leaf').length,
    flowers: organs.filter(({ kind }) => kind === 'flower').length,
    height: heightOf(entry),
    pieces: plant.pieces.map((piece, i) => ({
      label: pieceLabel(i, piece),
      health: piece.health,
      pressure: piece.pressure ?? null,
      leaf: shownOrgan(piece.leaf),
      flower: shownOrgan(piece.flower),
    })),
    options: shownOptions(entry),
  };
}

// The species values that get a slider

/** Times the start value that a slider reaches. */
const RANGE_FACTOR = 4;
/** The least that a slider of a whole number reaches, and that of another number that starts at 0. */
const LEAST_WHOLE_REACH = 10;
const ZERO_REACH = 1;
/** Decimal places that a slider's step lies below its reach. */
const STEP_PLACES = 4;

/**
 * @typedef {object} ValueControl
 * @property {string} key dotted path into the species, as `leaf.income` or `rules.branch.splay_rad.0`
 * @property {string} group the species' part
 * @property {string} name the rest of the path
 * @property {number} start
 * @property {number} min
 * @property {number} max
 * @property {number} step
 */

const numberPaths = (value, path) => (typeof value === 'number' ? [path]
  : value === null || typeof value !== 'object' ? []
    : Object.entries(value).flatMap(([key, part]) => numberPaths(part, [...path, key])));

const valueAt = (species, path) => path.reduce((value, key) => value[key], species);

/** The parts for changeSpecies that give `species` the `values`, each by its dotted key. */
function partsOf(species, values) {
  const parts = {};
  for (const [key, value] of Object.entries(values)) {
    const path = key.split('.');
    // changeSpecies replaces a value of a part whole, and under `rules` a value of an action.
    const depth = path[0] === 'rules' ? 3 : 2;
    let at = parts;
    for (const name of path.slice(0, depth - 1)) at = at[name] ??= {};
    const whole = path[depth - 1];
    if (path.length === depth) at[whole] = value;
    else {
      at[whole] ??= structuredClone(valueAt(species, path.slice(0, depth)));
      valueAt(at[whole], path.slice(depth, -1))[path.at(-1)] = value;
    }
  }
  return parts;
}

/**
 * @param {Readonly<Species>} species
 * @param {Record<string, number>} values by dotted key, as ValueControl has them
 * @returns {Readonly<Species>} with these, checked
 * @throws {SpeciesError} naming the value that is refused
 */
export const withValues = (species, values) => changeSpecies(species, partsOf(species, values));

/** @returns {string | null} why the species refuses that value, null if it takes it */
function refusalOf(species, key, value) {
  try {
    withValues(species, { [key]: value });
    return null;
  } catch (err) {
    if (!(err instanceof SpeciesError)) throw err;
    return err.message;
  }
}

/**
 * A slider for every number of the species that is given to it, in the order of its parts. What it derives is refused
 * as a given value, and a whole number is one that the species refuses a half for, so no names are listed here.
 * @param {Readonly<Species>} species at its start values
 * @returns {ValueControl[]}
 */
export function valueControls(species) {
  return numberPaths(species, []).flatMap((path) => {
    const key = path.join('.');
    const start = valueAt(species, path);
    if (refusalOf(species, key, start) !== null) return [];
    const isWhole = refusalOf(species, key, Math.floor(start) + 0.5)?.includes('whole') ?? false;
    const leastReach = isWhole ? LEAST_WHOLE_REACH : 0;
    const max = start === 0 ? (isWhole ? LEAST_WHOLE_REACH : ZERO_REACH)
      : Math.max(leastReach, RANGE_FACTOR * Math.abs(start));
    // Parsed and not raised to a power, which is not exact below 1: lil-gui shows as many places as the step has.
    const step = isWhole ? 1 : Number(`1e${Math.floor(Math.log10(max)) - STEP_PLACES}`);
    return [{ key, group: path[0], name: path.slice(1).join('.'), start, min: start < 0 ? -max : 0, max, step }];
  });
}
