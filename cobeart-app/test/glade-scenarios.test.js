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
      shade: Array.from(s.light.total),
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

// The numbers of the glade come from a prototype of the plants that was written apart from this simulation, as means
// over 3 seeds; here one seed runs.
test('standing, foot still for 30 s: about 3,250 plants out to 2.9 m, and both books close', async () => {
  const sim = await loadSim();
  const params = await presetWith('standing', {});
  const species = sim.createGrass(params.grass);
  const { state, scratch } = sim.resetState(params, ARENA);
  const books = follow(sim, state);
  for (let k = 1; k <= 1800; k++) {
    books.check(sim.step(state, still(), params, species, scratch), `step ${k}`);
  }
  console.log(`standing: ${state.count} plants, r90 ${gladeRadius(state).toFixed(0)} mm, ` +
    `worst relative imbalance ${books.worst().toExponential(1)}`);
  within(state.count, 3247, 'plants');
  within(gladeRadius(state), 2921, 'r90 in mm');
});

test('walking, foot still for 20 s: about 660 plants out to 1.3 m, at most 1% of them 20 s after the lift, none ' +
  'after 35 s, and then no shade', async () => {
  const sim = await loadSim();
  const params = await presetWith('walking', {});
  const species = sim.createGrass(params.grass);
  const { state, scratch } = sim.resetState(params, ARENA);
  const books = follow(sim, state);
  const second = Math.round(1 / params.dt);
  const at = {};
  for (let k = 1; k <= 55 * second; k++) {
    books.check(sim.step(state, k <= 20 * second ? still() : null, params, species, scratch), `step ${k}`);
    if (k % second === 0) at[k / second] = { count: state.count, radius: gladeRadius(state) };
  }
  console.log(`walking: ${at[20].count} plants, r90 ${at[20].radius.toFixed(0)} mm, ${at[35].count} left after 15 s, ` +
    `${at[40].count} after 20 s, worst relative imbalance ${books.worst().toExponential(1)}`);
  within(at[20].count, 663, 'plants');
  within(at[20].radius, 1295, 'r90 in mm');
  assert.ok(at[40].count <= 0.01 * at[20].count, `${at[40].count} plants left 20 s after the lift`);
  assert.equal(state.count, 0);
  assert.equal(state.plants.plant.length, 0);
  assert.ok(state.light.area.every((a) => a === 0) && state.light.total.every((a) => a === 0), 'shade is left');
});

test('crowded plants reach about 12.5 full-size leaves and stop growing, in both presets', async () => {
  const sim = await loadSim();
  for (const [preset, seconds, size] of [['standing', 50, 12.8], ['walking', 25, 12.2]]) {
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
