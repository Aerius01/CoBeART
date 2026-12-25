// Times the simulation step in a full standing glade: node dev/step-bench.mjs. The foot rests in the middle of a
// 6 x 6 m arena for 30 s; the figures are of the last 3 s, and of the slowest 5 s from 10 s on, when the glade grows
// fastest. Run it with nothing else on the machine.
import { PRESETS } from '../params.mjs';
import { decay, deposit, diffuse, spill } from '../sim/field.mjs';
import { engineInterval, feed, isDue } from '../sim/plants.mjs';
import { sow, spawn } from '../sim/seeding.mjs';
import { resetState, step } from '../sim/step.mjs';
import { createGrass } from '../species/grass.mjs';

const ARENA = { x: [-3000, 3000], y: [-3000, 3000], z: [0, 2500] };
const FOOT = { x: 0, y: 0, z: 100 };
const SECONDS = 30;
const MEASURED_S = 3;
const STRETCH_S = 5;
const STRETCHES_FROM_S = 10;

const params = PRESETS.standing;
const species = createGrass(params.grass);
const { state, scratch } = resetState(params, ARENA);
const steps = Math.round(SECONDS / params.dt);
const measured = Math.round(MEASURED_S / params.dt);

/** Runs `work` and returns the ms it took. */
const time = (work) => {
  const start = performance.now();
  work();
  return performance.now() - start;
};

const meanOf = (values) => values.reduce((sum, ms) => sum + ms, 0) / values.length;

const all = Array.from({ length: steps }, () => time(() => step(state, FOOT, params, species, scratch)));
const times = all.slice(-measured);
const sorted = times.toSorted((a, b) => a - b);
const mean = meanOf(times);
const leaves = state.plants.plant.reduce((sum, plant) => sum + plant.leaves.length, 0);
console.log(`${state.count} plants, ${leaves} leaves`);
console.log(`step: mean ${mean.toFixed(2)} ms, median ${sorted[measured >> 1].toFixed(2)} ms, ` +
  `worst ${sorted.at(-1).toFixed(2)} ms`);

const stretch = Math.round(STRETCH_S / params.dt);
const from = Math.round(STRETCHES_FROM_S / params.dt);
const slowest = Array.from({ length: steps - stretch - from + 1 }, (_, k) => {
  const window = all.slice(from + k, from + k + stretch);
  return { start: from + k, mean: meanOf(window), worst: Math.max(...window) };
}).reduce((a, b) => (b.mean > a.mean ? b : a));
console.log(`slowest ${STRETCH_S} s from ${STRETCHES_FROM_S} s on: mean ${slowest.mean.toFixed(2)} ms, worst ` +
  `${slowest.worst.toFixed(2)} ms, at ${(slowest.start * params.dt).toFixed(1)} to ` +
  `${((slowest.start + stretch) * params.dt).toFixed(1)} s`);

// The split, over further steps of the same glade, and the share of turns that rested: a plant that decides gets new
// prices.
const split = { ground: 0, plants: 0, sow: 0, spawn: 0 };
let turns = 0;
let rested = 0;
for (let k = 0; k < measured; k++) {
  split.ground += time(() => {
    deposit(state.grid, FOOT, params, scratch.field);
    diffuse(state.grid, params, scratch.field);
    spill(state.grid, params, scratch.field);
    decay(state.grid, params);
  });
  const next = { ...state, tick: state.tick + 1 };
  const due = state.plants.plant.slice(0, state.count)
    .filter((plant, i) => isDue(next, i, engineInterval(params.dt)) && !plant.dead)
    .map((plant) => ({ plant, prices: plant.prices }));
  split.plants += time(() => feed(state, params, species, scratch.plants));
  turns += due.length;
  rested += due.filter(({ plant, prices }) => plant.prices === prices).length;
  split.sow += time(() => sow(state, params, species, scratch.seeds));
  split.spawn += time(() => spawn(state, params, species, scratch.seeds));
}
console.log(`split, mean ms: ${Object.entries(split).map(([part, ms]) => `${part} ${(ms / measured).toFixed(2)}`)
  .join(', ')}`);
console.log(`turns rested: ${((100 * rested) / turns).toFixed(1)}%`);
