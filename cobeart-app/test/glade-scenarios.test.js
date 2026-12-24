// Long runs of the Glade simulation with the shipped presets: reproducibility, spacing and the glade each one grows.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSim, run, gladeRadius, presetWith, follow } = require('./helpers/glade-sim');

/** The shipped 6 x 6 m arena. */
const ARENA = { x: [-3000, 3000], y: [-3000, 3000], z: [0, 2500] };
/** A smaller one for the runs that only need many plants, not a whole glade. */
const PATCH = { x: [-800, 800], y: [-800, 800], z: [0, 2500] };
/** A flat foot resting at the arena centre. */
const still = () => ({ x: 0, y: 0, z: 100 });
/** A foot walking a circle at 800 mm/s on the floor. */
const circle = (t) => ({ x: 600 * Math.cos((800 / 600) * t), y: 600 * Math.sin((800 / 600) * t), z: 0 });

const within = (got, want, what) =>
  assert.ok(Math.abs(got - want) <= 0.1 * want, `${what}: ${got}, expected ${want} within 10%`);

test('two runs with the same seed over 30 s give equal ground, shade, plants and positions, in both presets', async () => {
  const { plantString } = await loadSim();
  for (const preset of ['walking', 'standing']) {
    const snapshot = (s) => ({
      density: Array.from(s.grid.density),
      shade: Array.from(s.light.shade),
      strings: s.plants.plant.map(plantString),
      stores: s.plants.plant.map((plant) => [plant.water, plant.energy]),
      x: Array.from(s.plants.x.subarray(0, s.count)),
      y: Array.from(s.plants.y.subarray(0, s.count)),
    });
    const params = await presetWith(preset, { seed: 1 });
    const one = snapshot(await run(params, PATCH, 30, circle));
    const two = snapshot(await run(params, PATCH, 30, circle));
    assert.ok(one.strings.length > 100, `${preset}: ${one.strings.length} plants`);
    assert.deepEqual(two, one, preset);
    const other = snapshot(await run({ ...params, seed: 2 }, PATCH, 2, circle));
    assert.notDeepEqual(other.x, one.x);
  }
});

test('no two plants are closer than min_spacing_mm at 100 and 175 mm with h 50', async () => {
  for (const spacing of [100, 175]) {
    let seen = 0;
    const params = await presetWith('walking', { min_spacing_mm: spacing });
    const wide = (t) => ({ x: 2 * circle(t).x, y: 2 * circle(t).y, z: 0 });
    const last = await run(params, ARENA, 8, wide, (s) => {
      const { x, y, id } = s.plants;
      for (let i = s.count - 1; i >= 0 && id[i] >= seen; i--) {
        for (let j = 0; j < i; j++) {
          const d = Math.hypot(x[i] - x[j], y[i] - y[j]);
          assert.ok(d >= spacing, `plants ${id[i]} and ${id[j]} are ${d} mm apart, below ${spacing}`);
        }
      }
      seen = s.nextId;
    });
    assert.ok(seen > 100 && last.count > 50, `${seen} born, ${last.count} live`);
  }
});

/** Living area of the plants within `radius` mm of the centre, mean, in full-size leaves. */
const meanSize = ({ livingSize }, { plants, count }, radius = Infinity) => {
  const sizes = Array.from({ length: count }, (_, i) => i)
    .filter((i) => plants.alive[i] === 1 && Math.hypot(plants.x[i], plants.y[i]) <= radius)
    .map((i) => livingSize(plants.plant[i]));
  return sizes.reduce((sum, size) => sum + size, 0) / sizes.length;
};

// The numbers of the glade come from a prototype of the plants that was written apart from this simulation, with roots
// and without seeds from plants, as means over 3 seeds; here one seed runs, three for lone plants.

/** Living leaf area of the glade, in full-size leaves. */
const totalArea = ({ livingSize }, { plants, count }) =>
  plants.plant.slice(0, count).reduce((sum, plant) => sum + livingSize(plant), 0);

/**
 * Runs a still foot until `lift`, then none, for `seconds`, closing both books. Returns by whole second the plants, the
 * glade's radius and leaf area, then the seconds after the lift until a tenth of the area at the lift was left.
 */
async function liftedGlade(preset, lift, seconds) {
  const sim = await loadSim();
  const params = await presetWith(preset, {});
  const species = sim.createGrass(params.grass);
  const { state, scratch } = sim.resetState(params, ARENA);
  const books = follow(sim, state);
  const second = Math.round(1 / params.dt);
  const at = {};
  let tenth = null;
  for (let k = 1; k <= seconds * second; k++) {
    books.check(sim.step(state, k <= lift * second ? still() : null, params, species, scratch), `step ${k}`);
    if (k % second !== 0) continue;
    const t = k / second;
    at[t] = { count: state.count, radius: gladeRadius(state), area: totalArea(sim, state) };
    if (t > lift && tenth === null && at[t].area <= 0.1 * at[lift].area) tenth = t - lift;
  }
  return { state, at, tenth, worst: books.worst() };
}

test('standing, foot still for 30 s: about 1,250, 2,400 and 3,200 plants out to 2.9 m, and both books close', async () => {
  const { state, at, worst } = await liftedGlade('standing', 30, 30);
  console.log(`standing: ${[10, 20, 30].map((t) => at[t].count).join(' / ')} plants, r90 ${at[30].radius.toFixed(0)} ` +
    `mm, ${(state.plants.units.subarray(0, state.count).reduce((a, b) => a + b, 0) / state.count).toFixed(2)} root ` +
    `units, worst relative imbalance ${worst.toExponential(1)}`);
  within(at[10].count, 1253, 'plants at 10 s');
  within(at[20].count, 2401, 'plants at 20 s');
  within(at[30].count, 3211, 'plants at 30 s');
  within(at[30].radius, 2921, 'r90 in mm');
});

test('walking, foot still for 20 s: about 670 plants out to 1.3 m, a tenth of their leaf area 8 s after the lift, at ' +
  'most 1% of them after 20 s, none after 35 s, and then no shade', async () => {
  const { state, at, tenth, worst } = await liftedGlade('walking', 20, 55);
  console.log(`walking: ${at[10].count} / ${at[20].count} plants, r90 ${at[20].radius.toFixed(0)} mm, a tenth after ` +
    `${tenth} s, ${at[35].count} left after 15 s, ${at[40].count} after 20 s, worst relative imbalance ` +
    `${worst.toExponential(1)}`);
  within(at[10].count, 589, 'plants at 10 s');
  within(at[20].count, 669, 'plants at 20 s');
  within(at[20].radius, 1295, 'r90 in mm');
  assert.ok(Math.abs(tenth - 8) <= 1, `a tenth of the leaf area after ${tenth} s`);
  assert.ok(at[40].count <= 0.01 * at[20].count, `${at[40].count} plants left 20 s after the lift`);
  assert.equal(state.count, 0);
  assert.equal(state.plants.plant.length, 0);
  assert.ok(state.light.shade.every((a) => a === 0), 'shade is left');
});

/** Mean living area of one plant alone on ground that is kept wet, over 3 seeds, and its most root units. */
async function loneSize(preset, seconds, grass = {}) {
  const sim = await loadSim();
  const defaults = await presetWith(preset, {});
  const params = { ...defaults, grass: { ...defaults.grass, ...grass } };
  const species = sim.createGrass(params.grass);
  let size = 0;
  let units = 0;
  for (const seed of [1, 2, 3]) {
    const { state, scratch } = sim.resetState({ ...params, seed }, PATCH);
    sim.appendPlant(state, species, 20, 30, 1000 + seed);
    for (let k = 0; k < Math.round(seconds / params.dt); k++) {
      state.grid.density.fill(params.water_cap);
      sim.feed(state, params, species, scratch.plants);
    }
    size += sim.livingSize(state.plants.plant[0]) / 3;
    units = Math.max(units, state.plants.units[0]);
  }
  return { size, units };
}

test('a lone plant buys roots, and with a single unit stays at half the size, in both presets', async () => {
  for (const [preset, seconds, rooted, single] of [['standing', 50, 18.3, 8.6], ['walking', 25, 16.4, 6.6]]) {
    const many = await loneSize(preset, seconds);
    // Unit 2 then costs 1,024 leaves, which no plant pays.
    const one = await loneSize(preset, seconds, { root_cost_power: 10 });
    console.log(`${preset}: a lone plant has ${many.size.toFixed(1)} full-size leaves and ${many.units} root units, ` +
      `with one unit ${one.size.toFixed(1)}`);
    assert.ok(many.units > 1 && one.units === 1, `${many.units} and ${one.units} units`);
    within(many.size, rooted, `${preset}: lone plant`);
    within(one.size, single, `${preset}: lone plant with one unit`);
  }
});

test('crowded plants reach about 12.5 full-size leaves and stop growing, in both presets', async () => {
  const sim = await loadSim();
  for (const [preset, seconds, size] of [['standing', 50, 13.1], ['walking', 25, 12.2]]) {
    const params = await presetWith(preset, {});
    const species = sim.createGrass(params.grass);
    const { state, scratch } = sim.resetState(params, PATCH);
    const steps = Math.round(seconds / params.dt);
    let threeQuarters = 0;
    for (let k = 1; k <= steps; k++) {
      state.grid.density.fill(params.water_cap);
      sim.step(state, null, params, species, scratch);
      if (k === Math.round(0.75 * steps)) threeQuarters = meanSize(sim, state, 500);
    }
    const last = meanSize(sim, state, 500);
    console.log(`${preset}: crowded plants have ${last.toFixed(1)} full-size leaves, ` +
      `${threeQuarters.toFixed(1)} after three quarters`);
    within(last, size, `${preset}: living area`);
    assert.ok(Math.abs(last / threeQuarters - 1) < 0.05, `${preset}: from ${threeQuarters} to ${last}`);
  }
});
