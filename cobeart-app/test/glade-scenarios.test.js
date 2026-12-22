// Long runs of the Glade simulation on the 6 x 6 m arena with the shipped presets: reproducibility, spacing and counts.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const ARENA = { x: [-3000, 3000], y: [-3000, 3000], z: [0, 2500] };

const loadStep = () => import('../public/worlds/glade/sim/step.mjs');
const loadParams = () => import('../public/worlds/glade/params.mjs');

/** A foot resting at the arena centre on the floor. */
const still = () => ({ x: 0, y: 0, z: 0 });
/** A foot walking a 1.5 m circle at 800 mm/s on the floor. */
const circle = (t) => ({ x: 1500 * Math.cos((800 / 1500) * t), y: 1500 * Math.sin((800 / 1500) * t), z: 0 });

/**
 * Runs `preset` with `overrides` for `seconds` along `footAt`, calling `each(state, k)` after every step.
 * Returns the final state.
 */
const run = async (preset, overrides, seconds, footAt, each = () => {}) => {
  const { resetState, step } = await loadStep();
  const { PRESETS } = await loadParams();
  const params = { ...PRESETS[preset], ...overrides };
  let { a, b, scratch } = resetState(params, ARENA);
  const n = Math.round(seconds / params.dt);
  for (let k = 1; k <= n; k++) {
    step(a, b, footAt(k * params.dt), params, scratch);
    [a, b] = [b, a];
    each(a, k);
  }
  return a;
};

test('the same seed and foot path give identical states over 30 s in both presets', async () => {
  for (const preset of ['walking', 'standing']) {
    const snapshot = (s) => ({
      density: s.grid.density,
      count: s.count,
      nextId: s.nextId,
      rng: s.rng,
      plants: Object.fromEntries(Object.entries(s.plants).map(([key, v]) => [key, v.subarray(0, s.count)])),
    });
    // Seed 1, circle path.
    const one = await run(preset, { seed: 1 }, 30, circle);
    const two = await run(preset, { seed: 1 }, 30, circle);
    assert.ok(one.count > 100, `${preset}: ${one.count} plants`);
    assert.deepEqual(snapshot(two), snapshot(one), preset);
  }
});

test('no two plants are closer than min_spacing_mm at 100 and 175 mm with h 50', async () => {
  // Walking preset, circle path for 10 s, seeds 1 to 3; every newly born plant is checked against all live ones.
  for (const spacing of [100, 175]) {
    for (const seed of [1, 2, 3]) {
      let seen = 0;
      const last = await run('walking', { seed, min_spacing_mm: spacing }, 10, circle, (s) => {
        const { x, y, id } = s.plants;
        for (let i = s.count - 1; i >= 0 && id[i] >= seen; i--) {
          for (let j = 0; j < i; j++) {
            const d = Math.hypot(x[i] - x[j], y[i] - y[j]);
            assert.ok(d >= spacing, `seed ${seed}: plants ${id[i]} and ${id[j]} are ${d} mm apart, below ${spacing}`);
          }
        }
        seen = s.nextId;
      });
      assert.ok(seen > 100 && last.count > 50, `seed ${seed}: ${seen} born, ${last.count} live`);
    }
  }
});

test('a still foot at 100 mm spacing holds the measured plant counts at 30 s', async () => {
  // Foot at the arena centre at z = 0, seed 1. Ranges from the roadmap's "Measured before Phase 1" table.
  for (const [preset, low, high] of [['walking', 340, 460], ['standing', 1900, 2400]]) {
    const { count } = await run(preset, { seed: 1, min_spacing_mm: 100 }, 30, still);
    assert.ok(count >= low && count <= high, `${preset}: ${count} plants, expected ${low} to ${high}`);
  }
});
