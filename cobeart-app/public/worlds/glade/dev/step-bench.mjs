// Times the simulation step in a full glade: node dev/step-bench.mjs [grass|stock|mix] [standing|walking], by default
// the grass, standing; half of the automatic seeds of the mix are flowers. The arena is 6 x 6 m; standing, the foot
// rests in its middle, walking, it moves on a winding path. The figures are of the last 3 s, and of the slowest 5 s
// from 10 s on, when the glade grows fastest. Run it with nothing else on the machine.
import { PRESETS } from '../params.mjs';
import { decay, deposit, diffuse, spill } from '../sim/field.mjs';
import { engineInterval, feed, isDue } from '../sim/plants.mjs';
import { sow, spawn } from '../sim/seeding.mjs';
import { resetState, step } from '../sim/step.mjs';
import { SPECIES_NAMES, createSpeciesList } from '../species/index.mjs';

const ARENA = { x: [-3000, 3000], y: [-3000, 3000], z: [0, 2500] };
const MEASURED_S = 3;
const STRETCH_S = 5;
const STRETCHES_FROM_S = 10;
const PROGRESS_S = 5;

/** By meadow the flowers' share of the automatic seeds. */
const SHARES = { grass: 0, stock: 1, mix: 0.5 };
/** By meadow and preset the seconds to a full glade. */
const SECONDS = {
  grass: { standing: 30, walking: 30 },
  stock: { standing: 80, walking: 30 },
  mix: { standing: 80, walking: 30 },
};
/** By preset where the foot is after `t` seconds. */
const FEET = {
  standing: () => ({ x: 0, y: 0, z: 100 }),
  walking: (t) => ({ x: 2200 * Math.sin(0.35 * t), y: 2200 * Math.sin(0.5 * t), z: 60 }),
};

const [name = 'grass', preset = 'standing'] = process.argv.slice(2);
if (!Object.hasOwn(SHARES, name)) {
  throw new Error(`meadow is ${name}; choose one of ${Object.keys(SHARES).join(', ')}`);
}
if (!Object.hasOwn(FEET, preset)) {
  throw new Error(`preset is ${preset}; choose one of ${Object.keys(FEET).join(', ')}`);
}

const params = { ...PRESETS[preset], flower_share: SHARES[name] };
const speciesList = createSpeciesList(params);
const { state, scratch } = resetState(params, ARENA);
const steps = Math.round(SECONDS[name][preset] / params.dt);
const measured = Math.round(MEASURED_S / params.dt);
const footAt = (k) => FEET[preset](k * params.dt);

/** Runs `work` and returns the ms it took. */
const time = (work) => {
  const start = performance.now();
  work();
  return performance.now() - start;
};

const meanOf = (values) => values.reduce((sum, ms) => sum + ms, 0) / values.length;

/** How many plants live and what each has on average. */
function census() {
  const living = state.plants.plant.filter(({ dead }) => !dead);
  const per = (key) => (living.reduce((sum, { index }) => sum + index[key].length, 0) / living.length).toFixed(1);
  return `${living.length} living plants, ${per('leaves')} leaves and ${per('flowers')} flowers each`;
}

const progress = Math.round(PROGRESS_S / params.dt);
const all = [];
for (let k = 0; k < steps; k++) {
  all.push(time(() => step(state, footAt(k), params, speciesList, scratch)));
  if ((k + 1) % progress === 0) {
    const recent = meanOf(all.slice(-progress)).toFixed(2);
    console.log(`${((k + 1) * params.dt).toFixed(0)} s: ${census()}, step ${recent} ms`);
  }
}
const times = all.slice(-measured);
const sorted = times.toSorted((a, b) => a - b);
const leaves = state.plants.plant.reduce((sum, plant) => sum + plant.leaves.length, 0);
const counts = SPECIES_NAMES.map((each, kind) =>
  `${state.plants.kind.subarray(0, state.count).filter((of) => of === kind).length} ${each}`);
console.log(`${state.count} plants (${counts.join(', ')}), ${leaves} leaves`);
console.log(`step: mean ${meanOf(times).toFixed(2)} ms, median ${sorted[measured >> 1].toFixed(2)} ms, ` +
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
    deposit(state.grid, footAt(steps + k), params, scratch.field);
    diffuse(state.grid, params, scratch.field);
    spill(state.grid, params, scratch.field);
    decay(state.grid, params);
  });
  const next = { ...state, tick: state.tick + 1 };
  const due = state.plants.plant.slice(0, state.count)
    .filter((plant, i) => isDue(next, i, engineInterval(params.dt)) && !plant.dead)
    .map((plant) => ({ plant, prices: plant.prices }));
  split.plants += time(() => feed(state, params, speciesList, scratch.plants));
  turns += due.length;
  rested += due.filter(({ plant, prices }) => plant.prices === prices).length;
  split.sow += time(() => sow(state, params, speciesList, scratch.seeds));
  split.spawn += time(() => spawn(state, params, speciesList, scratch.seeds));
}
console.log(`split, mean ms: ${Object.entries(split).map(([part, ms]) => `${part} ${(ms / measured).toFixed(2)}`)
  .join(', ')}`);
console.log(`turns rested: ${((100 * rested) / turns).toFixed(1)}%, ${((1000 * split.plants) / turns).toFixed(1)} us ` +
  'per turn');
