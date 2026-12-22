// Glade grass field (public/worlds/glade/render/grass/field.mjs): per-plant state across pool compaction.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../public/worlds/glade/render/grass/field.mjs');

const STAGE_TIMES = [0, 0.5, 1.5, 3];
const STRIDE = 12;
const WIND = { wind_speed_mps: 5, wind_direction_deg: 30, gust_mps: 4 };
const KEPT = ['rotation', 'scale', 'freq', 'leanX', 'leanY', 'velX', 'velY'];

/** A plant pool of [id, energy, peak] rows; position and seed follow the id. */
const pool = (rows) => ({
  x: Float32Array.from(rows, ([id]) => 100 * id),
  y: Float32Array.from(rows, ([id]) => 70 * id),
  energy: Float32Array.from(rows, (r) => r[1] ?? 1),
  peak: Float32Array.from(rows, (r) => r[2] ?? 1),
  id: Uint32Array.from(rows, ([id]) => id),
  seed: Uint32Array.from(rows, ([id]) => 1000 + id),
});

const slot = (field, i) => Object.fromEntries(KEPT.map((key) => [key, field[key][i]]));

const blow = (field, stepGrassWind, frames) => {
  for (let k = 0; k < frames; k++) stepGrassWind(field, WIND, true, 1 / 60);
};

/** A field of 200 plants, spread over about 20 m so that several gust patches cover them, with the wind fully in. */
const meadow = ({ createGrassField, syncGrassField }) => {
  const rows = Array.from({ length: 200 }, (_, id) => [id]);
  const field = createGrassField(1);
  syncGrassField(field, pool(rows), rows.length, 0.2);
  return field;
};

const windOf = (field) => Array.from({ length: field.count }, (_, i) => [field.windX[i], field.windY[i]]);

const changes = (before, after) => before.map(([x, y], i) => Math.hypot(after[i][0] - x, after[i][1] - y));

test('a plant keeps its rotation, size and lean when an older plant is removed', async () => {
  const { createGrassField, syncGrassField, stepGrassWind } = await load();
  const field = createGrassField();
  syncGrassField(field, pool([[0], [1], [2]]), 3, 0.2);
  blow(field, stepGrassWind, 30);
  const before = [slot(field, 1), slot(field, 2)];
  assert.notEqual(before[0].leanX, 0);
  assert.notEqual(before[0].leanX, before[1].leanX);

  syncGrassField(field, pool([[1], [2], [3]]), 3, 0.2);
  assert.equal(field.count, 3);
  assert.deepEqual([slot(field, 0), slot(field, 1)], before);
  assert.deepEqual([...field.id.subarray(0, 3)], [1, 2, 3]);
});

test('a new plant starts at rest, also in a slot a dead plant used', async () => {
  const { createGrassField, syncGrassField, stepGrassWind } = await load();
  const field = createGrassField();
  syncGrassField(field, pool([[0], [1]]), 2, 0.2);
  blow(field, stepGrassWind, 30);
  syncGrassField(field, pool([[1], [2]]), 2, 0.2);
  assert.deepEqual([field.leanX[1], field.leanY[1], field.velX[1], field.velY[1]], [0, 0, 0, 0]);
});

test('look comes from the seed, within range, and size_jitter applies live', async () => {
  const { createGrassField, syncGrassField } = await load();
  const rows = Array.from({ length: 200 }, (_, id) => [id]);
  const a = createGrassField();
  const b = createGrassField();
  syncGrassField(a, pool(rows), rows.length, 0.2);
  syncGrassField(b, pool(rows), rows.length, 0.2);
  assert.deepEqual(a.rotation, b.rotation);
  for (let i = 0; i < rows.length; i++) {
    assert.ok(a.rotation[i] >= 0 && a.rotation[i] <= 2 * Math.PI);
    assert.ok(Math.abs(a.sizeUnit[i]) <= 1);
    assert.ok(a.freq[i] >= 0.8499 && a.freq[i] <= 1.1501);
  }
  assert.ok(new Set(a.rotation.subarray(0, rows.length)).size > 190);
  const rotation = a.rotation[5];
  syncGrassField(a, pool(rows), rows.length, 0.5);
  assert.equal(a.rotation[5], rotation);
  assert.equal(a.scale[5], Math.fround(1 + 0.5 * a.sizeUnit[5]));
});

test('growing past the capacity keeps every plant', async () => {
  const { createGrassField, syncGrassField, stepGrassWind } = await load();
  const field = createGrassField();
  const initial = field.capacity;
  syncGrassField(field, pool([[0], [1]]), 2, 0.2);
  blow(field, stepGrassWind, 20);
  const before = [slot(field, 0), slot(field, 1)];
  const rows = Array.from({ length: initial + 10 }, (_, id) => [id]);
  syncGrassField(field, pool(rows), rows.length, 0.2);
  assert.ok(field.capacity >= rows.length);
  assert.equal(field.instances.length, field.capacity * STRIDE);
  assert.deepEqual([slot(field, 0), slot(field, 1)], before);
});

test('a reset field carries nothing over', async () => {
  const { createGrassField, syncGrassField, stepGrassWind } = await load();
  const old = createGrassField();
  syncGrassField(old, pool([[0], [1]]), 2, 0.2);
  blow(old, stepGrassWind, 30);
  // After a reset the ids restart at 0.
  const fresh = createGrassField();
  assert.equal(fresh.count, 0);
  syncGrassField(fresh, pool([[0], [1]]), 2, 0.2);
  for (const key of ['leanX', 'leanY', 'velX', 'velY', 'windX', 'windY']) {
    assert.deepEqual([...fresh[key].subarray(0, 2)], [0, 0]);
  }
});

test('the gust pattern travels downwind at gust_travel_mps', async () => {
  const { createGrassField, stepGrassWind, GRASS_WIND } = await load();
  const field = createGrassField();
  const dt = 1 / 60;
  const travel = GRASS_WIND.gust_travel_mps * 1000 * dt;
  const near = (got, want) => assert.ok(Math.abs(got - want) < 1e-9, `${got} != ${want}`);
  stepGrassWind(field, { ...WIND, wind_direction_deg: 0 }, true, dt);
  near(field.gustX, travel);
  near(field.gustY, 0);
  stepGrassWind(field, { ...WIND, wind_direction_deg: 90 }, true, dt);
  near(field.gustX, travel);
  near(field.gustY, travel);
});

test('a larger plant leans further than a smaller one in the same steady wind', async () => {
  const { createGrassField, syncGrassField, stepGrassWind } = await load();
  const field = createGrassField(1);
  syncGrassField(field, pool([[0], [1]]), 2, 0);
  field.scale.set([0.7, 1.3]);
  // Without gusts both plants see the same wind, wherever they stand.
  for (let k = 0; k < 900; k++) stepGrassWind(field, { ...WIND, gust_mps: 0 }, true, 1 / 60);
  const [small, large] = [0, 1].map((i) => Math.hypot(field.leanX[i], field.leanY[i]));
  assert.ok(large > small + 0.05, `lean of the large plant ${large} rad, of the small one ${small} rad`);
});

test('switching the wind off fades it out over WIND_FADE_S', async () => {
  const api = await load();
  const { stepGrassWind, WIND_FADE_S } = api;
  const field = meadow(api);
  const dt = 1 / 60;
  stepGrassWind(field, WIND, true, dt);
  let before = windOf(field);
  let normal = 0;
  for (let k = 0; k < 60; k++) {
    stepGrassWind(field, WIND, true, dt);
    const after = windOf(field);
    normal = Math.max(normal, ...changes(before, after));
    before = after;
  }
  const full = before.map((w) => Math.hypot(...w));
  const frames = Math.round(WIND_FADE_S / dt);
  for (let k = 0; k < frames; k++) {
    stepGrassWind(field, WIND, false, dt);
    const after = windOf(field);
    // Gusts keep travelling during the fade, so a plant's full wind may be up to the largest gusty speed.
    const limit = (dt / WIND_FADE_S) * Math.max(...full, WIND.wind_speed_mps + WIND.gust_mps) + normal;
    changes(before, after).forEach((change, i) => {
      assert.ok(change <= limit, `plant ${i} changes by ${change} m/s in frame ${k}, limit ${limit}`);
    });
    before = after;
  }
  assert.equal(field.windGain, 0);
  assert.ok(before.every(([x, y]) => x === 0 && y === 0));
});

test('a field created with the wind on blows fully from its first step', async () => {
  const { createGrassField, syncGrassField, stepGrassWind } = await load();
  const field = createGrassField(1);
  syncGrassField(field, pool([[0]]), 1, 0);
  stepGrassWind(field, { ...WIND, gust_mps: 0 }, true, 1 / 60);
  assert.ok(Math.abs(Math.hypot(field.windX[0], field.windY[0]) - WIND.wind_speed_mps) < 1e-5);
});

test('wind off settles the plants upright', async () => {
  const { createGrassField, syncGrassField, stepGrassWind } = await load();
  const field = createGrassField();
  syncGrassField(field, pool([[0]]), 1, 0.2);
  blow(field, stepGrassWind, 120);
  assert.ok(Math.hypot(field.leanX[0], field.leanY[0]) > 0.05);
  for (let k = 0; k < 900; k++) stepGrassWind(field, WIND, false, 1 / 60);
  assert.ok(Math.hypot(field.leanX[0], field.leanY[0]) < 1e-4);
  assert.deepEqual([field.windX[0], field.windY[0]], [0, 0]);
});

test('after a long run a small direction change does not make the gusts jump', async () => {
  const api = await load();
  const field = meadow(api);
  // 600 s of gust travel.
  for (let k = 0; k < 36000; k++) api.stepGrassWind(field, WIND, true, 1 / 60);
  let before = windOf(field);
  let normal = 0;
  for (let k = 0; k < 60; k++) {
    api.stepGrassWind(field, WIND, true, 1 / 60);
    const after = windOf(field);
    normal = Math.max(normal, ...changes(before, after));
    before = after;
  }
  api.stepGrassWind(field, { ...WIND, wind_direction_deg: WIND.wind_direction_deg + 1 }, true, 1 / 60);
  changes(before, windOf(field)).forEach((change, i) => {
    const rotation = Math.hypot(...before[i]) * Math.PI / 180;
    assert.ok(change <= normal + rotation + 1e-5, `plant ${i} jumps by ${change} m/s (normal step ${normal})`);
  });
});

test('wind_direction_deg turns the wind', async () => {
  const api = await load();
  const field = meadow(api);
  api.stepGrassWind(field, { wind_speed_mps: 5, wind_direction_deg: 90, gust_mps: 0 }, true, 1 / 60);
  for (const [x, y] of windOf(field)) {
    assert.ok(Math.abs(x) < 1e-6 && Math.abs(y - 5) < 1e-6, `wind (${x}, ${y}) != (0, 5)`);
  }
});

test('gust_mps changes the wind', async () => {
  const api = await load();
  const calm = meadow(api);
  const gusty = meadow(api);
  api.stepGrassWind(calm, { ...WIND, gust_mps: 0 }, true, 1 / 60);
  api.stepGrassWind(gusty, WIND, true, 1 / 60);
  assert.ok(Math.max(...changes(windOf(calm), windOf(gusty))) > 0.1);
});

test('v and t for a growing, a wilting and a dead plant', async () => {
  const { createGrassField, syncGrassField, stepGrassWind, packGrassInstances } = await load();
  const field = createGrassField();
  const plants = pool([[0, 0.25, 0.25], [1, 0.4, 0.8], [2, 0.1, 1]]);
  syncGrassField(field, plants, 3, 0);
  blow(field, stepGrassWind, 30);
  packGrassInstances(field, plants, 2, STAGE_TIMES);
  const near = (got, want) => assert.ok(Math.abs(got - want) < 1e-6, `${got} != ${want}`);
  const expected = [
    { t: 0.75, v: 1, i0: 1, w: 0.25 },
    { t: 2.4, v: 0.5, i0: 2, w: 0.6 },
    { t: 3, v: 0.1, i0: 3, w: 0 },
  ];
  expected.forEach(({ t, v, i0, w }, i) => {
    const o = i * STRIDE;
    assert.equal(field.instances[o], 100 * i);
    assert.equal(field.instances[o + 1], 70 * i);
    assert.equal(field.instances[o + 2], field.rotation[i]);
    assert.equal(field.instances[o + 3], 2000);
    ['leanX', 'leanY', 'windX', 'windY'].forEach((key, k) => {
      assert.notEqual(field[key][i], 0, `${key} of plant ${i}`);
      assert.equal(field.instances[o + 4 + k], field[key][i], `slot ${4 + k} holds ${key}`);
    });
    near(field.instances[o + 8], t);
    near(field.instances[o + 9], v);
    assert.equal(field.instances[o + 10], i0);
    near(field.instances[o + 11], w);
  });
});

test('a bake with another point of no return is rejected, naming both values', async () => {
  const { assertBakeDeath } = await load();
  assert.doesNotThrow(() => assertBakeDeath(0.15, 0.15));
  assert.throws(() => assertBakeDeath(0.2, 0.15), /0\.2.*0\.15/);
});
