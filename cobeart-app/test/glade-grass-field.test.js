// Glade grass field (public/worlds/glade/render/field.mjs): per-plant state across pool compaction, the plant
// table and the leaf records.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSim, addPlant } = require('./helpers/glade-sim');

const load = async () => ({
  ...(await import('../public/worlds/glade/render/field.mjs')),
  ...(await import('../public/worlds/glade/render/wind.mjs')),
  ...(await import('../public/worlds/glade/render/organ/leaf-layout.mjs')),
  ...(await import('../public/worlds/glade/engine/pose.mjs')),
});

const MAX_TEXTURE = 4096;
const WIND = { wind_speed_mps: 5, wind_direction_deg: 30, gust_mps: 4 };
const KEPT = ['rotation', 'scale', 'freq', 'leanX', 'leanY', 'velX', 'velY'];

/** What syncGrassField reads of a pool, one plant per id; position, seed, rotation and size follow the id. */
const pool = (ids) => ({
  x: Float32Array.from(ids, (id) => 100 * id),
  y: Float32Array.from(ids, (id) => 70 * id),
  id: Uint32Array.from(ids),
  seed: Uint32Array.from(ids, (id) => 1000 + id),
  rotation: Float32Array.from(ids, (id) => (2.4 * id) % (2 * Math.PI)),
  sizeUnit: Float32Array.from(ids, (id) => ((0.37 * id) % 2) - 1),
});

const slot = (field, i) => Object.fromEntries(KEPT.map((key) => [key, field[key][i]]));

const blow = (field, stepGrassWind, frames) => {
  for (let k = 0; k < frames; k++) stepGrassWind(field, WIND, true, 1 / 60);
};

/** A field of 200 plants, spread over about 20 m so that several gust patches cover them, with the wind fully in. */
const meadow = ({ createGrassField, syncGrassField }) => {
  const rows = Array.from({ length: 200 }, (_, id) => id);
  const field = createGrassField(MAX_TEXTURE);
  field.windGain = 1;
  syncGrassField(field, pool(rows), rows.length, 0.2);
  return field;
};

const windOf = (field) => Array.from({ length: field.count }, (_, i) => [field.windX[i], field.windY[i]]);

const changes = (before, after) => before.map(([x, y], i) => Math.hypot(after[i][0] - x, after[i][1] - y));

test('a plant keeps its rotation, size and lean when an older plant is removed', async () => {
  const { createGrassField, syncGrassField, stepGrassWind } = await load();
  const field = createGrassField(MAX_TEXTURE);
  syncGrassField(field, pool([0, 1, 2]), 3, 0.2);
  blow(field, stepGrassWind, 30);
  const before = [slot(field, 1), slot(field, 2)];
  assert.notEqual(before[0].leanX, 0);
  assert.notEqual(before[0].leanX, before[1].leanX);

  syncGrassField(field, pool([1, 2, 3]), 3, 0.2);
  assert.equal(field.count, 3);
  assert.deepEqual([slot(field, 0), slot(field, 1)], before);
  assert.deepEqual([...field.id.subarray(0, 3)], [1, 2, 3]);
});

test('a new plant starts at rest, also in a slot a dead plant used', async () => {
  const { createGrassField, syncGrassField, stepGrassWind } = await load();
  const field = createGrassField(MAX_TEXTURE);
  syncGrassField(field, pool([0, 1]), 2, 0.2);
  blow(field, stepGrassWind, 30);
  syncGrassField(field, pool([1, 2]), 2, 0.2);
  assert.deepEqual([field.leanX[1], field.leanY[1], field.velX[1], field.velY[1]], [0, 0, 0, 0]);
});

test('rotation and size come from the pool, sway frequency from the seed, and size_jitter applies live', async () => {
  const { createGrassField, syncGrassField } = await load();
  const rows = Array.from({ length: 200 }, (_, id) => id);
  const plants = pool(rows);
  const a = createGrassField(MAX_TEXTURE);
  const b = createGrassField(MAX_TEXTURE);
  syncGrassField(a, plants, rows.length, 0.2);
  syncGrassField(b, plants, rows.length, 0.2);
  assert.deepEqual(a.freq, b.freq);
  assert.deepEqual(a.rotation.subarray(0, rows.length), plants.rotation);
  for (let i = 0; i < rows.length; i++) assert.ok(a.freq[i] >= 0.8499 && a.freq[i] <= 1.1501);
  assert.ok(new Set(a.freq.subarray(0, rows.length)).size > 190);
  assert.equal(a.scale[5], Math.fround(1 + 0.2 * plants.sizeUnit[5]));
  syncGrassField(a, plants, rows.length, 0.5);
  assert.equal(a.scale[5], Math.fround(1 + 0.5 * plants.sizeUnit[5]));
});

test('growing past the capacity keeps every plant', async () => {
  const { createGrassField, syncGrassField, stepGrassWind } = await load();
  const field = createGrassField(MAX_TEXTURE);
  const initial = field.capacity;
  syncGrassField(field, pool([0, 1]), 2, 0.2);
  blow(field, stepGrassWind, 20);
  const before = [slot(field, 0), slot(field, 1)];
  const rows = Array.from({ length: initial + 10 }, (_, id) => id);
  syncGrassField(field, pool(rows), rows.length, 0.2);
  assert.ok(field.capacity >= rows.length);
  assert.equal(field.table.count, field.capacity);
  assert.deepEqual([slot(field, 0), slot(field, 1)], before);
});

test('a cleared field carries no plant state over, and the wind blows on', async () => {
  const { createGrassField, clearGrassField, syncGrassField, stepGrassWind } = await load();
  const field = createGrassField(MAX_TEXTURE);
  syncGrassField(field, pool([0, 1]), 2, 0.2);
  blow(field, stepGrassWind, 30);
  assert.notEqual(field.leanX[0], 0);
  const wind = [field.windGain, field.gustX, field.gustY];
  assert.ok(wind.every((value) => value !== 0));

  clearGrassField(field);
  assert.equal(field.count, 0);
  assert.deepEqual([field.windGain, field.gustX, field.gustY], wind);
  // After a reset the ids restart at 0.
  syncGrassField(field, pool([0, 1]), 2, 0.2);
  const fresh = createGrassField(MAX_TEXTURE);
  syncGrassField(fresh, pool([0, 1]), 2, 0.2);
  for (const key of ['leanX', 'leanY', 'velX', 'velY', 'windX', 'windY', 'rotation', 'freq', 'scale']) {
    assert.deepEqual(field[key].subarray(0, 2), fresh[key].subarray(0, 2), key);
  }
});

test('the gust pattern travels downwind at gust_travel_mps', async () => {
  const { createGrassField, stepGrassWind, GRASS_WIND } = await load();
  const field = createGrassField(MAX_TEXTURE);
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
  const field = createGrassField(MAX_TEXTURE);
  field.windGain = 1;
  syncGrassField(field, pool([0, 1]), 2, 0);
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

test('wind off settles the plants upright', async () => {
  const { createGrassField, syncGrassField, stepGrassWind } = await load();
  const field = createGrassField(MAX_TEXTURE);
  syncGrassField(field, pool([0]), 1, 0.2);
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

/** A simulation state with `n` grown plants, synced into a field whose wind has blown. */
const grown = async (n) => {
  const api = await load();
  const sim = await loadSim();
  const params = sim.defaultParams();
  const species = sim.createGrass(params.grass);
  const { state, scratch } = sim.resetState(params, { x: [0, 500], y: [0, 500], z: [0, 2500] });
  for (let k = 0; k < n; k++) addPlant(sim, state, species, 50 * k + 25, 25);
  state.grid.density.fill(1e6);
  for (let k = 0; k < 123; k++) sim.feed(state, params, species, scratch.plants);
  const field = api.createGrassField(MAX_TEXTURE);
  const interval = sim.engineIntervalS(params.dt);
  const pack = (plantScale = 2) => {
    api.syncGrassField(field, state.plants, state.count, 0.2);
    api.packLeaves(field, state.plants, species, interval, plantScale);
  };
  return { api, sim, params, species, state, scratch, field, interval, pack };
};

/** The records poseLeaves writes for plant `i` of the state as plant index `i`, at its own alpha. */
const posed = ({ api, state, species, interval }, i) => {
  const plant = state.plants.plant[i];
  const out = new Float32Array(plant.leaves.length * api.LEAF_FLOATS);
  const alpha = Math.min(1, state.plants.owed[i] / interval);
  const end = api.poseLeaves(plant, species, alpha, i, out, 0);
  return [...out.subarray(0, end * api.LEAF_FLOATS)];
};

const assertRecords = (t, what) => {
  let o = 0;
  for (let i = 0; i < t.state.count; i++) {
    const want = posed(t, i);
    assert.ok(want.length > 0);
    assert.deepEqual([...t.field.records.subarray(o, o + want.length)], want, `${what}: leaves of plant ${i}`);
    o += want.length;
  }
  assert.equal(t.field.leafCount * t.api.LEAF_FLOATS, o, what);
};

test("a leaf's record is poseLeaves of its plant, pointing to its plant's row, after older plants are removed", async () => {
  const t = await grown(4);
  t.pack();
  assert.ok(t.state.plants.owed[0] > 0, 'the alpha must be inside (0, 1)');
  assertRecords(t, 'all plants');
  blow(t.field, t.api.stepGrassWind, 30);
  const before = [2, 3].map((i) => ({ lean: [t.field.leanX[i], t.field.leanY[i]], rotation: t.field.rotation[i] }));
  // Remove plants 0 and 1 as the simulation does, after a time without water.
  for (const i of [0, 1]) {
    const plant = t.state.plants.plant[i];
    const around = {
      map: t.state.light, own: t.scratch.plants.own, place: t.sim.placeOf(t.state.plants, i, t.params),
      water: 0, supply: 0, supplyOneMore: 0,
    };
    for (let k = 0; k < 500 && !plant.gone; k++) t.sim.stepPlant(plant, t.species, around, 0.1);
  }
  t.state.grid.density.fill(0);
  t.sim.feed(t.state, t.params, t.species, t.scratch.plants);
  assert.equal(t.state.count, 2);
  t.pack();
  assertRecords(t, 'after removal');
  const { data } = t.field.table;
  before.forEach(({ lean, rotation }, i) => {
    const o = i * t.api.PLANT_FLOATS;
    assert.equal(data[o], t.state.plants.x[i]);
    assert.equal(data[o + 1], t.state.plants.y[i]);
    assert.equal(data[o + 2], rotation);
    assert.equal(data[o + 3], Math.fround(1000 * 2 * t.field.scale[i]));
    assert.deepEqual([data[o + 4], data[o + 5]], lean);
    assert.ok(lean[0] !== 0);
  });
});

/**
 * Every leaf of the packed records, plant by plant: `top` is how high it reaches now, `formula` what packLeaves says
 * it sums, with the full reference sheath. Both in mm.
 * @returns {{ top: number, formula: number }[]}
 */
const leafHeights = ({ api, species, field }, plantScale) => {
  const { sheath_m: sheath, blade_m: blade, elongation_age: full } = species.organs.leaf.reference;
  const r = field.records;
  return Array.from({ length: field.leafCount }, (_, k) => {
    const o = k * api.LEAF_FLOATS;
    const [z, scale, age, enclosed, i, offset] = [2, 3, 7, 10, 12, 15].map((slot) => r[o + slot]);
    const t = Math.min(1, age / full);
    const mm = (metres) => metres * 1000 * plantScale * field.scale[i];
    return {
      top: mm(z + offset + scale * sheath * t * t * (3 - 2 * t) + enclosed + scale * blade),
      formula: mm(z + offset + scale * (sheath + blade) + enclosed),
    };
  });
};

const assertHeightBound = (t, plantScale) => {
  const leaves = leafHeights(t, plantScale);
  const { heightMm } = t.field;
  for (const [k, { top }] of leaves.entries()) {
    assert.ok(top <= heightMm, `leaf ${k} reaches ${top} mm, bound ${heightMm}`);
  }
  const largest = Math.max(...leaves.map((leaf) => leaf.formula));
  assert.ok(heightMm <= largest + 100, `bound ${heightMm} mm is loose, the largest leaf gives ${largest} mm`);
};

test('the leaf records grow by doubling and the height bound covers every leaf of old plants', async () => {
  const api = await load();
  const sim = await loadSim();
  const params = sim.defaultParams();
  // Long climbing sheaths, so that each term of the bound is well above its rounding step.
  const species = sim.createGrass({ ...params.grass, leaf_rise_mm: 20 });
  const { state, scratch } = sim.resetState(params, { x: [0, 500], y: [0, 500], z: [0, 2500] });
  const interval = sim.engineIntervalS(params.dt);
  for (let i = 0; i < 8; i++) {
    addPlant(sim, state, species, 50 * i + 25, 25);
    for (let k = 0; k < 60 / interval; k++) {
      const { uptake } = species.roots;
      sim.stepPlant(state.plants.plant[i], species, {
        map: state.light, own: scratch.plants.own, place: sim.placeOf(state.plants, i, params),
        water: uptake * interval, supply: uptake, supplyOneMore: uptake,
      }, interval);
    }
    state.plants.owed[i] = interval / 2;
  }
  const field = api.createGrassField(MAX_TEXTURE);
  field.records = new Float32Array(api.LEAF_FLOATS);
  api.syncGrassField(field, state.plants, state.count, 0.9);
  const t = { api, species, state, field, interval };
  for (const plantScale of [5, 8]) {
    api.packLeaves(field, state.plants, species, interval, plantScale);
    assertHeightBound(t, plantScale);
  }
  assert.ok(field.records.length >= field.leafCount * api.LEAF_FLOATS);
  assertRecords(t, 'grown array');
});

test('the height bound counts a raised base and a blade held up by an older, longer sheath', async () => {
  const api = await load();
  const sim = await loadSim();
  const species = sim.createGrass(sim.defaultParams().grass);
  const leaf = (birth, scale, sheath_m) => ({
    birth, scale, sheath_m, fadeStart: Infinity, dropped: 0, prevHealth: 1, health: 1, azimuth: 0, phase: 0, variant: 0,
    angle_offset: 0,
  });
  // A small old leaf on a 1 m sheath, then a full-size one whose own sheath is far shorter.
  const leaves = [leaf(0, 0.2, 1), leaf(1, 1, 0.1)];
  const plant = {
    shoots: [{ symbol: { base: [0, 0, 0.5], azimuth: 0, splay: 0 }, leaves }], leaves,
    clock: 10, lastClock: 0, time: 0, lastDt: 0, pose: new Float64Array(0),
  };
  api.snapshotPose(plant);
  const plants = { ...pool([0]), plant: [plant], owed: [1] };
  const field = api.createGrassField(MAX_TEXTURE);
  api.syncGrassField(field, plants, 1, 0);
  api.packLeaves(field, plants, species, 1, 3);
  assertHeightBound({ api, species, field }, 3);
});
