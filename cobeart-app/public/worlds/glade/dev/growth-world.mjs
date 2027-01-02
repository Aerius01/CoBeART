// A small world for plants of the new growth engine, for dev/growth-lab.mjs and the tests: ground, light, and the lives
// of single plants in it.
import { createLightMap, createOwnIndex } from '../engine/light.mjs';
import { createPlant, takeTurn } from '../growth/plant.mjs';
import { changeSpecies } from '../growth/species.mjs';

/** @typedef {import('../growth/species.mjs').Species} Species */
/** @typedef {import('../growth/plant.mjs').Plant} Plant */
/** @typedef {import('../growth/plant.mjs').Turn} Turn */

/** Seconds between two turns of a plant, as in the world. */
export const TURN_S = 1 / 6;
const CELL_MM = 50;
const HALF_LIFE_S = 4;
const MM_PER_M = 1000;
/** Ground beyond the area of the plants, so that the roots of those at its edge find some. */
const MARGIN_MM = 250;

/** What falls on a cell per s and the most it holds, for a lone plant. */
export const MEAGRE = Object.freeze({ rain: 0.03, full: 0.06 });

/** @typedef {{plant: Plant, x: number, y: number, turn: Turn | null}} Grown `turn` the last one */
/**
 * @typedef {object} Lab
 * @property {number} time s
 * @property {number} rain water per cell and s, may be changed at any time; 0 is a drought
 * @property {number} full the most a cell holds
 * @property {number} side cells along a side of the ground
 * @property {number} margin_mm of ground on every side of the area of the plants
 * @property {Float64Array} water per cell
 * @property {import('../engine/light.mjs').LightMap} map
 * @property {import('../engine/light.mjs').OwnIndex} own
 * @property {Grown[]} grown the living plants
 */

/**
 * @param {{size_mm?: number, rain?: number, full?: number, extinction?: number, margin_mm?: number}} [options] plants
 *   stand at x and y from 0 to `size_mm`; `margin_mm` is a multiple of the cell size, so that the cells lie alike
 * @returns {Lab} with wet ground
 */
export function createLab({
  size_mm: size = 100, rain = MEAGRE.rain, full = MEAGRE.full, extinction = 0.8, margin_mm: margin = MARGIN_MM,
} = {}) {
  if (!(margin >= 0 && margin % CELL_MM === 0)) {
    throw new Error(`createLab: margin_mm is ${margin}; give a multiple of the cell size, ${CELL_MM} mm`);
  }
  const side = Math.ceil((size + 2 * margin) / CELL_MM);
  const range = [-margin, side * CELL_MM - margin];
  const map = createLightMap({ x: range, y: range }, extinction);
  return {
    time: 0, rain, full, side, margin_mm: margin, water: new Float64Array(side * side).fill(full), map,
    own: createOwnIndex(map), grown: [],
  };
}

const placeOf = ({ x, y }) => ({ x, y, rotation: 0, mmPerModelMetre: MM_PER_M });

/**
 * @param {Lab} lab
 * @param {Readonly<Species>} species
 * @param {number} seed
 * @param {number} x mm
 * @param {number} y mm
 * @returns {Grown}
 */
export function addPlant(lab, species, seed, x, y) {
  const plant = createPlant(species, seed, { map: lab.map, place: placeOf({ x, y }), time: lab.time });
  const grown = { plant, x, y, turn: null };
  lab.grown.push(grown);
  return grown;
}

/** The cells whose middle the roots reach with `rings`, at least the plant's own; none without rings. */
function cellsOf(lab, { plant: { species }, x, y }, rings) {
  if (rings === 0) return [];
  const { side, margin_mm: margin } = lab;
  const reach = species.root.reach_m * MM_PER_M * Math.sqrt(rings);
  const most = Math.ceil(reach / CELL_MM);
  const [column, row] = [x, y].map((at) => Math.floor((at + margin) / CELL_MM));
  const cells = [];
  for (let j = row - most; j <= row + most; j++) {
    for (let i = column - most; i <= column + most; i++) {
      const isReached = Math.hypot((i + 0.5) * CELL_MM - margin - x, (j + 0.5) * CELL_MM - margin - y) <= reach;
      if ((i === column && j === row) || isReached) cells.push(j * side + i);
    }
  }
  if (cells.some((cell) => !(cell >= 0 && cell < side * side)) || column - most < 0 || column + most >= side) {
    throw new Error(`cellsOf: ${rings} rings at ${x}, ${y} mm reach beyond the ground; give createLab a larger margin_mm`);
  }
  return cells;
}

/**
 * One turn of everything. All plants share what the cells held when it began, each cell by the strength of the roots in
 * it, so that their order does not matter.
 * @param {Lab} lab changed in place
 */
export function turnLab(lab) {
  const { water, full, rain, map, own } = lab;
  const kept = 2 ** (-TURN_S / HALF_LIFE_S);
  for (let i = 0; i < water.length; i++) water[i] = Math.min(full, water[i] * kept + rain * TURN_S);

  const held = water.slice();
  const strength = new Float64Array(water.length);
  const reached = lab.grown.map((each) => cellsOf(lab, each, each.plant.rings));
  lab.grown.forEach(({ plant: { species } }, k) => {
    for (const cell of reached[k]) strength[cell] += species.root.strength;
  });

  lab.grown.forEach((each, k) => {
    const { plant } = each;
    const { strength: ownStrength } = plant.species.root;
    const mine = new Set(reached[k]);
    /** What the plant may take out of a cell, which it may not have reached yet. */
    const partOf = (cell) => held[cell] * ownStrength / (strength[cell] + (mine.has(cell) ? 0 : ownStrength));
    const soilOf = (cells) => ({
      wetness: cells.length === 0 ? 0 : cells.reduce((sum, cell) => sum + held[cell], 0) / cells.length / full,
      share: cells.reduce((sum, cell) => sum + partOf(cell), 0) / TURN_S,
    });
    const soil = soilOf(reached[k]);
    each.turn = takeTurn(plant, {
      map, own, place: placeOf(each), time: lab.time, soil, soilMore: soilOf(cellsOf(lab, each, plant.rings + 1)),
      soilLess: soilOf(cellsOf(lab, each, Math.max(0, plant.rings - 1))),
    }, TURN_S);
    const taken = soil.share > 0 ? each.turn.drunk / soil.share : 0;
    for (const cell of reached[k]) water[cell] -= taken * partOf(cell);
  });
  lab.grown = lab.grown.filter(({ turn }) => !turn.hasDied);
  lab.time += TURN_S;
}

/**
 * @param {Lab} lab
 * @param {number} time s
 * @param {(lab: Lab) => void} [afterTurn]
 */
export function runUntil(lab, time, afterTurn = () => {}) {
  for (let left = Math.round((time - lab.time) / TURN_S); left > 0; left--) {
    turnLab(lab);
    afterTurn(lab);
  }
}

/**
 * @param {Plant} plant
 * @returns {{leaves: number, flowers: number, height: number, rings: number}} height in cm
 */
export function describe({ pieces, rings }) {
  const count = (kind) => pieces.filter((piece) => piece[kind] !== null).length;
  return {
    leaves: count('leaf'), flowers: count('flower'), height: 100 * Math.max(...pieces.map(({ end }) => end[2])), rings,
  };
}

/**
 * @param {Plant} plant
 * @returns {string} equal for two plants whose pieces, organs and rings are the same and stand at the same places
 */
export const printOf = ({ pieces, rings }) => JSON.stringify([rings, pieces.map(({ end, leaf, flower, parent }) =>
  [end, pieces.indexOf(parent), leaf?.azimuth ?? null, flower?.azimuth ?? null])]);

// Lives of single plants

/** x and y at which a lone plant stands. */
export const MIDDLE_MM = 50;

/** A plant alone in a world. */
function alone(species, seed, options) {
  const lab = createLab(options);
  return { lab, grown: addPlant(lab, species, seed, MIDDLE_MM, MIDDLE_MM) };
}

/**
 * @param {Readonly<Species>} species
 * @param {number} seed
 * @param {readonly [number, number]} times s
 * @param {Parameters<typeof createLab>[0]} [options]
 * @returns {{plant: Plant, hasDied: boolean, early: ReturnType<typeof describe>, isSame: boolean, lastChange: number,
 *   leavesAtBloom: number | null, rested: number}} the plant at the second time and whether it died before, how it was
 *   at the first time and whether it lives and is the same, the second in which it last built or lost anything, its
 *   leaves when its first flower was built, and the share of turns rested between the times
 */
export function liveAlone(species, seed, times, options) {
  const { lab, grown: { plant } } = alone(species, seed, options);
  let leavesAtBloom = null;
  let rested = 0;
  let lastPrint = printOf(plant);
  let lastChange = 0;
  const watch = ({ time, grown: [living] }) => {
    const { leaves, flowers } = describe(plant);
    if (leavesAtBloom === null && flowers > 0) leavesAtBloom = leaves;
    if (time > times[0] && living?.turn.hasRested) rested++;
    const printed = printOf(plant);
    if (printed !== lastPrint) [lastPrint, lastChange] = [printed, time];
  };
  runUntil(lab, times[0], watch);
  const early = describe(plant);
  const earlyPrint = lastPrint;
  runUntil(lab, times[1], watch);
  const hasDied = lab.grown.length === 0;
  return {
    plant, hasDied, early, isSame: !hasDied && lastPrint === earlyPrint, lastChange, leavesAtBloom,
    rested: rested * TURN_S / (times[1] - times[0]),
  };
}

/**
 * @param {Readonly<Species>} species
 * @param {number} seed
 * @param {number} dry s without rain, after 40 s
 * @returns {{left: number, back: number, hasDied: boolean}} leaves at its end and 30 s later, as shares of those before
 */
export function surviveDrought(species, seed, dry) {
  const { lab, grown: { plant } } = alone(species, seed);
  runUntil(lab, 40);
  const { rain } = lab;
  const before = describe(plant).leaves;
  lab.rain = 0;
  runUntil(lab, 40 + dry);
  const left = describe(plant).leaves / before;
  lab.rain = rain;
  runUntil(lab, 70 + dry);
  return { left, back: describe(plant).leaves / before, hasDied: lab.grown.length === 0 };
}

/**
 * @param {Readonly<Species>} species
 * @returns {Readonly<Species>} one that may branch anywhere, with rings that cost in step with their number
 */
export const freed = (species) => changeSpecies(species, {
  root: { cost_power: 1 },
  rules: { branch: { main: { from: 1 }, side: { from: 1 }, above: 0, most_order: 9 } },
});
