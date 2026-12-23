// Long runs of the Glade simulation with the shipped presets: reproducibility, spacing and the glade each one grows.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSim, run, gladeRadius } = require('./helpers/glade-sim');

/** The shipped 6 x 6 m arena. */
const ARENA = { x: [-3000, 3000], y: [-3000, 3000], z: [0, 2500] };
/** A smaller one for the runs that only need many plants, not a whole glade. */
const PATCH = { x: [-800, 800], y: [-800, 800], z: [0, 2500] };
/** A flat foot resting at the arena centre. */
const still = () => ({ x: 0, y: 0, z: 100 });
/** A foot walking a circle at 800 mm/s on the floor. */
const circle = (t) => ({ x: 600 * Math.cos((800 / 600) * t), y: 600 * Math.sin((800 / 600) * t), z: 0 });

const presetWith = async (preset, overrides) => ({ ...(await loadSim()).PRESETS[preset], ...overrides });

const within = (got, want, what) =>
  assert.ok(Math.abs(got - want) <= 0.1 * want, `${what}: ${got}, expected ${want} within 10%`);

test('two runs with the same seed over 30 s give equal ground, strings and positions, in both presets', async () => {
  const { plantString } = await loadSim();
  for (const preset of ['walking', 'standing']) {
    const snapshot = (s) => ({
      density: Array.from(s.grid.density),
      strings: s.plants.plant.map(plantString),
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

// The reference numbers come from a prototype of the plant economy that was written apart from this simulation.
test('standing, foot still for 30 s: about 3,000 plants out to 2.8 m', async () => {
  const state = await run(await presetWith('standing', {}), ARENA, 30, still);
  within(state.count, 3000, 'plants');
  within(gladeRadius(state), 2800, 'r90 in mm');
});

test('walking, foot still for 20 s: about 435 plants out to 1.05 m, all gone 20 s after the lift', async () => {
  let atLift = null;
  const state = await run(await presetWith('walking', {}), ARENA, 40, (t) => (t <= 20 ? still() : null), (s, t) => {
    if (atLift === null && t >= 20 - 1e-9) atLift = { count: s.count, radius: gladeRadius(s) };
  });
  within(atLift.count, 435, 'plants');
  within(atLift.radius, 1050, 'r90 in mm');
  assert.equal(state.count, 0);
  assert.equal(state.plants.plant.length, 0);
});
