// Plants of the new growth engine in a small world of their own, and what they come to, beside the numbers of the
// rework prototype: node dev/growth-lab.mjs [lone] [drought] [resistance] [free] [crowd], by default all. Each series
// of plants runs in a process of its own.
import { execFile } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createLightMap, createOwnIndex } from '../engine/light.mjs';
import { createPlant, takeTurn } from '../growth/plant.mjs';
import { changeSpecies } from '../growth/species.mjs';
import { GRASS } from '../growth/species/grass.mjs';
import { STOCK } from '../growth/species/stock.mjs';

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

/** What falls on a cell per s and the most it holds: of a lone plant, and where many share it or roots are cheap. */
const MEAGRE = Object.freeze({ rain: 0.03, full: 0.06 });
const RICH = Object.freeze({ rain: 0.2, full: 0.12 });

// The world

/** @typedef {{plant: Plant, x: number, y: number, turn: Turn | null}} Grown `turn` the last one */
/**
 * @typedef {object} Lab
 * @property {number} time s
 * @property {number} rain water per cell and s, may be changed at any time; 0 is a drought
 * @property {number} full the most a cell holds
 * @property {number} side cells along a side of the ground
 * @property {Float64Array} water per cell
 * @property {import('../engine/light.mjs').LightMap} map
 * @property {import('../engine/light.mjs').OwnIndex} own
 * @property {Grown[]} grown the living plants
 */

/**
 * @param {{size_mm?: number, rain?: number, full?: number, extinction?: number}} [options] plants stand at x and y
 *   from 0 to `size_mm`
 * @returns {Lab} with wet ground
 */
export function createLab({ size_mm: size = 100, rain = MEAGRE.rain, full = MEAGRE.full, extinction = 0.8 } = {}) {
  const side = Math.ceil((size + 2 * MARGIN_MM) / CELL_MM);
  const range = [-MARGIN_MM, side * CELL_MM - MARGIN_MM];
  const map = createLightMap({ x: range, y: range }, extinction);
  return {
    time: 0, rain, full, side, water: new Float64Array(side * side).fill(full), map, own: createOwnIndex(map),
    grown: [],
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
function cellsOf({ side }, { plant: { species }, x, y }, rings) {
  if (rings === 0) return [];
  const reach = species.root.reach_m * MM_PER_M * Math.sqrt(rings);
  const most = Math.ceil(reach / CELL_MM);
  const [column, row] = [x, y].map((at) => Math.floor((at + MARGIN_MM) / CELL_MM));
  const cells = [];
  for (let j = row - most; j <= row + most; j++) {
    for (let i = column - most; i <= column + most; i++) {
      const isReached = Math.hypot((i + 0.5) * CELL_MM - MARGIN_MM - x, (j + 0.5) * CELL_MM - MARGIN_MM - y) <= reach;
      if ((i === column && j === row) || isReached) cells.push(j * side + i);
    }
  }
  if (cells.some((cell) => !(cell >= 0 && cell < side * side)) || column - most < 0 || column + most >= side) {
    throw new Error(`cellsOf: ${rings} rings at ${x}, ${y} mm reach beyond the ground; raise MARGIN_MM`);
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

// The series. Each returns plain numbers, as it runs in a process of its own.

const SPECIES = { grass: GRASS, stock: STOCK };
const MIDDLE_MM = 50;

/** A plant alone in a world. */
function alone(species, seed, options) {
  const lab = createLab(options);
  return { lab, grown: addPlant(lab, species, seed, MIDDLE_MM, MIDDLE_MM) };
}

const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;
const seedsUpTo = (count) => Array.from({ length: count }, (_, i) => i + 1);

/** Means, by key, of what `describe` says of several plants; of none there are none. */
const meansOf = (all) =>
  Object.fromEntries(Object.keys(all[0] ?? {}).map((key) => [key, mean(all.map((each) => each[key]))]));

/** Means of the living, as a bare dead stem says nothing of how plants grow, and how many of all died. */
const meansAt60 = (species, count, options) => {
  const living = seedsUpTo(count).map((seed) => liveAlone(species, seed, [60, 60], options))
    .filter(({ hasDied }) => !hasDied);
  return { ...meansOf(living.map(({ plant }) => describe(plant))), died: count - living.length, count };
};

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
  let print = printOf(plant);
  let lastChange = 0;
  const watch = ({ time, grown: [living] }) => {
    const { leaves, flowers } = describe(plant);
    if (leavesAtBloom === null && flowers > 0) leavesAtBloom = leaves;
    if (time > times[0] && living?.turn.hasRested) rested++;
    const printed = printOf(plant);
    if (printed !== print) [print, lastChange] = [printed, time];
  };
  runUntil(lab, times[0], watch);
  const early = describe(plant);
  const earlyPrint = print;
  runUntil(lab, times[1], watch);
  const hasDied = lab.grown.length === 0;
  return {
    plant, hasDied, early, isSame: !hasDied && print === earlyPrint, lastChange, leavesAtBloom,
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

const loneMeans = (species, count, options) => {
  const lives = seedsUpTo(count).map((seed) => liveAlone(species, seed, [60, 240], options))
    .filter(({ hasDied }) => !hasDied);
  const blooms = lives.map(({ leavesAtBloom }) => leavesAtBloom).filter((leaves) => leaves !== null);
  return {
    early: meansOf(lives.map(({ early }) => early)),
    late: meansOf(lives.map(({ plant }) => describe(plant))),
    same: lives.filter(({ isSame }) => isSame).length, died: count - lives.length, count, bloomed: blooms.length,
    leavesAtBloom: blooms.length === 0 ? NaN : mean(blooms), fewestAtBloom: Math.min(...blooms),
    rested: mean(lives.map(({ rested }) => rested)), lastChange: mean(lives.map((life) => life.lastChange)),
    latestChange: Math.max(...lives.map((life) => life.lastChange)),
  };
};

const CROWD_MM = 50;
const CROWD_SIDE = 9;
/** Plants at the edge get light and water from outside, so the two outer rows are not counted. */
const CROWD_EDGE = 2;

const SERIES = {
  lone: (name) => loneMeans(SPECIES[name], 40),
  drought: (name, dry) => {
    const all = seedsUpTo(20).map((seed) => surviveDrought(SPECIES[name], seed, Number(dry)));
    return {
      left: mean(all.map(({ left }) => left)), back: mean(all.map(({ back }) => back)),
      died: all.filter(({ hasDied }) => hasDied).length, count: all.length,
    };
  },
  resistance: (name, factor) => {
    const species = SPECIES[name];
    const changed = changeSpecies(species, { stem: { resistance: species.stem.resistance * Number(factor) } });
    return meansAt60(changed, 20);
  },
  free: (name) => loneMeans(freed(SPECIES[name]), 6, RICH),
  apart: (name) => meansAt60(SPECIES[name], 20, RICH),
  crowd: (name, extinction, seed) => {
    const lab = createLab({ size_mm: CROWD_SIDE * CROWD_MM, ...RICH, extinction: Number(extinction) });
    const isInner = (i) => i >= CROWD_EDGE && i < CROWD_SIDE - CROWD_EDGE;
    const inner = [];
    for (let j = 0; j < CROWD_SIDE; j++) {
      for (let i = 0; i < CROWD_SIDE; i++) {
        const each = addPlant(lab, SPECIES[name], 1000 * Number(seed) + j * CROWD_SIDE + i, (i + 0.5) * CROWD_MM,
          (j + 0.5) * CROWD_MM);
        if (isInner(i) && isInner(j)) inner.push(each.plant);
      }
    }
    runUntil(lab, 60);
    return meansOf(inner.map(describe));
  },
};

// The tables

const run = promisify(execFile);
const MOST_PROCESSES = 16;
let running = 0;
const waiting = [];

/** Runs a series in a process of its own, as soon as one is free. */
async function inProcess(...args) {
  if (running >= Math.min(MOST_PROCESSES, availableParallelism())) await new Promise((start) => waiting.push(start));
  running++;
  try {
    const { stdout } = await run(process.execPath, [fileURLToPath(import.meta.url), '--series', ...args.map(String)]);
    return JSON.parse(stdout);
  } finally {
    running--;
    waiting.shift()?.();
  }
}

const NAMES = Object.keys(SPECIES);
const fixed = (value) => (Number.isFinite(value) ? value.toFixed(1) : 'none');
const percent = (share) => `${Math.round(100 * share)}%`;
const deaths = ({ died, count }) => (died > 0 ? `, ${died} of ${count} die` : '');
const size = ({ leaves, flowers, height, rings }) => [leaves, flowers, height, rings].map(fixed).join(', ');
/** @returns {string[][]} one row per label: the label, then per species what was found and the prototype's number */
const rowsOf = (rows, found) => rows.map(([label, show, ...before]) =>
  [label, ...NAMES.flatMap((_, i) => [show(found[i]), before[i]])]);
const perName = (work) => Promise.all(NAMES.map(work));

const TABLES = {
  async lone() {
    return rowsOf([
      ['Leaves, flowers, height (cm), rings at 60 s', (all) => size(all.early) + deaths(all), '10.2, 1.4, 7.4',
        '12.4, 5.5, 14.6'],
      ['the same at 240 s', ({ late }) => size(late), 'same', 'same'],
      ['Identical at 60 and 240 s', ({ same, count }) => `${same} of ${count}`, '20 of 20', '20 of 20'],
      ['Last change (s), mean, latest', ({ lastChange, latestChange }) =>
        `${fixed(lastChange)}, ${fixed(latestChange)}`, '', ''],
      ['Plants that bloom', ({ bloomed, count }) => `${bloomed} of ${count}`, '19 of 20', '20 of 20'],
      ['Leaves at first bloom, fewest', ({ leavesAtBloom, fewestAtBloom }) =>
        `${fixed(leavesAtBloom)}, ${fixed(fewestAtBloom)}`, '5.7, 5', '9.7, 8'],
      ['Turns rested from 60 to 240 s', ({ rested }) => percent(rested), '', ''],
    ], await perName((name) => inProcess('lone', name)));
  },
  async drought() {
    const before = { 4: ['96%, 98%', '29%, 97%'], 10: ['all die', 'all die'] };
    return Promise.all([2, 4, 6, 10].map(async (dry) => {
      const found = await perName((name) => inProcess('drought', name, dry));
      const show = ({ left, back, died, count }) =>
        `${percent(left)}, ${percent(back)}${deaths({ died, count })}`;
      return rowsOf([[`Leaves left after ${dry} s dry, 30 s later`, show, ...(before[dry] ?? ['', ''])]], found)[0];
    }));
  },
  async resistance() {
    const before = { 0.25: '27', 1: '15', 4: '5' };
    return Promise.all([0.25, 1, 4].map(async (factor) => rowsOf(
      [[`Height (cm), stem resistance x${factor}`, (all) => fixed(all.height) + deaths(all), '', before[factor]]],
      await perName((name) => inProcess('resistance', name, factor)))[0]));
  },
  async free() {
    return rowsOf([
      ['Free branching, cheap rings: leaves, flowers, height, rings', (all) => size(all.late) + deaths(all),
        '13.5 leaves', '17.8 leaves'],
      ['Identical at 60 and 240 s', ({ same, count }) => `${same} of ${count}`, 'yes', 'yes'],
    ], await perName((name) => inProcess('free', name)));
  },
  async crowd() {
    const kinds = [['crowded', 0.8, ['8.0', '17.9']], ['crowded without shade', 0, ['7.4', '16.5']]];
    const apart = rowsOf(
      [['In wet ground: leaves, flowers, height, rings, alone', (all) => size(all) + deaths(all), '', '']],
      await perName((name) => inProcess('apart', name)));
    const crowded = await Promise.all(kinds.map(async ([label, extinction, heights]) => {
      const found = await perName(async (name) => {
        const parts = await Promise.all(seedsUpTo(3).map((seed) => inProcess('crowd', name, extinction, seed)));
        return meansOf(parts);
      });
      return rowsOf([[label, size, ...heights.map((height) => `height ${height}`)]], found)[0];
    }));
    return [...apart, ...crowded];
  },
};

function print(rows) {
  const table = [['', ...NAMES.flatMap((name) => [name, 'prototype'])], ...rows];
  const widths = table[0].map((_, i) => Math.max(...table.map((row) => row[i].length)));
  for (const row of table) console.log(row.map((cell, i) => cell.padEnd(widths[i])).join('  ').trimEnd());
}

async function main([first, ...rest]) {
  if (first === '--series') {
    const [name, ...args] = rest;
    console.log(JSON.stringify(SERIES[name](...args)));
    return;
  }
  const names = first === undefined ? Object.keys(TABLES) : [first, ...rest];
  const unknown = names.find((name) => !Object.hasOwn(TABLES, name));
  if (unknown !== undefined) throw new Error(`run is ${unknown}; choose from ${Object.keys(TABLES).join(', ')}`);
  print((await Promise.all(names.map((name) => TABLES[name]()))).flat());
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
