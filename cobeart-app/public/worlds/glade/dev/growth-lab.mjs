// What plants of the new growth engine come to, beside the numbers of the rework prototype:
// node dev/growth-lab.mjs [lone] [drought] [resistance] [free] [crowd], by default all. Each series of plants runs in a
// process of its own, in the world of growth-world.mjs.
import { execFile } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { changeSpecies } from '../growth/species.mjs';
import { GRASS } from '../growth/species/grass.mjs';
import { STOCK } from '../growth/species/stock.mjs';
import { addPlant, createLab, describe, freed, liveAlone, runUntil, surviveDrought } from './growth-world.mjs';

/** Wet ground, for where many plants share it or roots are cheap. */
const RICH = Object.freeze({ rain: 0.2, full: 0.12 });

// The series. Each returns plain numbers, as it runs in a process of its own.

const SPECIES = { grass: GRASS, stock: STOCK };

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

await main(process.argv.slice(2));
