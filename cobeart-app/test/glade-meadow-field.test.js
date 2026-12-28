// Glade meadow field (public/worlds/glade/render/field.mjs): per-plant state across pool compaction, the plant
// table and the records of leaves, stem pieces and flowers of every species.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSim } = require('./helpers/glade-sim');
const { shaderLeaf, referenceLeaves } = require('./helpers/glade-leaf-records.js');
const { L, addFlower, createBed, feed, fixedSpecies, shootSymbol, loadEngine } = require('./helpers/glade-engine-species.js');

const load = async () => ({
  ...(await import('../public/worlds/glade/render/field.mjs')),
  ...(await import('../public/worlds/glade/render/wind.mjs')),
  ...(await import('../public/worlds/glade/render/organ/leaf-layout.mjs')),
  ...(await import('../public/worlds/glade/render/organ/part-layout.mjs')),
  ...(await import('../public/worlds/glade/render/organ/part-groups.mjs')),
  ...(await import('../public/worlds/glade/engine/pose.mjs')),
  ...(await import('../public/worlds/glade/engine/species.mjs')),
  ...(await import('../public/worlds/glade/species/index.mjs')),
});

const MAX_TEXTURE = 4096;
const WIND = { wind_speed_mps: 5, wind_direction_deg: 30, gust_mps: 4 };
const KEPT = ['rotation', 'scale', 'freq', 'leanX', 'leanY', 'velX', 'velY'];
/** What the field keeps of a plant's records, by its table row. */
const SHOWN = ['first', 'count', 'firstStem', 'stemCount', 'firstFlower', 'flowerCount', 'grownAt', 'calm', 'time',
  'shownClock', 'top', 'sinceShown', 'lastClock', 'lastDt'];

/** The kinds of plants, by their place in SPECIES_NAMES. */
const GRASS = 0;
const STOCK = 1;

/** The values of every species at their defaults, by name. */
const defaultsOf = ({ SPECIES, SPECIES_NAMES }) =>
  Object.fromEntries(SPECIES_NAMES.map((name) => [name, SPECIES[name].defaults()]));

test('GRASS and STOCK are the kinds of the species', async () => {
  const { KINDS } = await load();
  assert.deepEqual(KINDS, { grass: GRASS, stock: STOCK });
});

/** Appends a plant at (x, y) mm, without charging the ground (writes `state`). */
const append = (sim, state, speciesList, kind, x, y, seed = state.nextId) =>
  sim.appendPlant(state, speciesList, kind, x, y, seed);

/** The groups of all species in one list. */
const groupsOf = (field) => field.records.flatMap(({ groups }) => groups);

/** What syncMeadowField reads of a pool, one plant of the grass per id, from which all but the kind follow. */
const pool = (ids) => ({
  x: Float32Array.from(ids, (id) => 100 * id),
  y: Float32Array.from(ids, (id) => 70 * id),
  id: Uint32Array.from(ids),
  kind: new Uint8Array(ids.length),
  seed: Uint32Array.from(ids, (id) => 1000 + id),
  rotation: Float32Array.from(ids, (id) => (2.4 * id) % (2 * Math.PI)),
  sizeUnit: Float32Array.from(ids, (id) => ((0.37 * id) % 2) - 1),
});

const slot = (field, i) => Object.fromEntries([
  ...KEPT.map((key) => [key, field[key][i]]),
  ...SHOWN.map((key) => [key, field.shown[key][field.row[i]]]),
]);

const blow = (field, stepMeadowWind, frames) => {
  for (let k = 0; k < frames; k++) stepMeadowWind(field, WIND, true, 1 / 60);
};

/** A field of 200 plants, spread over about 20 m so that several gust patches cover them, with the wind fully in. */
const meadow = ({ createMeadowField, syncMeadowField }) => {
  const rows = Array.from({ length: 200 }, (_, id) => id);
  const field = createMeadowField(MAX_TEXTURE);
  field.windGain = 1;
  syncMeadowField(field, pool(rows), rows.length, 0.2);
  return field;
};

const windOf = (field) => Array.from({ length: field.count }, (_, i) => [field.windX[i], field.windY[i]]);

const changes = (before, after) => before.map(([x, y], i) => Math.hypot(after[i][0] - x, after[i][1] - y));

test('a plant keeps its rotation, size, lean and record step when an older plant is removed', async () => {
  const { createMeadowField, syncMeadowField, stepMeadowWind } = await load();
  const field = createMeadowField(MAX_TEXTURE);
  syncMeadowField(field, pool([0, 1, 2]), 3, 0.2);
  blow(field, stepMeadowWind, 30);
  // Packing sets these; by hand here, so that every plant has its own.
  SHOWN.forEach((key, k) => field.shown[key].set([k + 1, k + 2, k + 3]));
  const before = [slot(field, 1), slot(field, 2)];
  assert.notEqual(before[0].leanX, 0);
  assert.notEqual(before[0].leanX, before[1].leanX);

  syncMeadowField(field, pool([1, 2, 3]), 3, 0.2);
  assert.equal(field.count, 3);
  assert.deepEqual([slot(field, 0), slot(field, 1)], before);
  assert.deepEqual([...field.id.subarray(0, 3)], [1, 2, 3]);
});

test('a new plant starts at rest, also in a slot a dead plant used', async () => {
  const { createMeadowField, syncMeadowField, stepMeadowWind } = await load();
  const field = createMeadowField(MAX_TEXTURE);
  syncMeadowField(field, pool([0, 1]), 2, 0.2);
  blow(field, stepMeadowWind, 30);
  syncMeadowField(field, pool([1, 2]), 2, 0.2);
  assert.deepEqual([field.leanX[1], field.leanY[1], field.velX[1], field.velY[1]], [0, 0, 0, 0]);
});

test('the table row of a dead plant goes to a new one, also when the youngest dies', async () => {
  const { createMeadowField, syncMeadowField } = await load();
  const field = createMeadowField(MAX_TEXTURE);
  const rows = (ids) => {
    syncMeadowField(field, pool(ids), ids.length, 0.2);
    return [...field.row.subarray(0, ids.length)];
  };
  assert.deepEqual(rows([0, 1, 2]), [0, 1, 2]);
  assert.deepEqual(rows([0, 1]), [0, 1]);
  assert.deepEqual(rows([0, 1, 3]), [0, 1, 2]);
  assert.deepEqual(rows([1, 3, 4, 5]), [1, 2, 0, 3]);
});

test('the used rows of the table end with the last one a plant ever had, through growth and until a reset', async () => {
  const { createMeadowField, clearMeadowField, syncMeadowField } = await load();
  const field = createMeadowField(MAX_TEXTURE);
  const used = (ids) => {
    syncMeadowField(field, pool(ids), ids.length, 0.2);
    return field.table.used;
  };
  assert.deepEqual([field.table.used, used([0, 1, 2]), used([2]), used([2, 3])], [0, 3, 3, 3]);
  assert.equal(used([2, 3, ...Array.from({ length: field.capacity }, (_, k) => 4 + k)]), field.capacity / 2 + 2);
  assert.ok(field.row.subarray(0, field.count).every((row) => row < field.table.used));
  clearMeadowField(field);
  assert.deepEqual([field.table.used, used([0])], [0, 1]);
});

test('rotation and size come from the pool, sway frequency from the seed, and size_jitter applies live', async () => {
  const { createMeadowField, syncMeadowField } = await load();
  const rows = Array.from({ length: 200 }, (_, id) => id);
  const plants = pool(rows);
  const a = createMeadowField(MAX_TEXTURE);
  const b = createMeadowField(MAX_TEXTURE);
  syncMeadowField(a, plants, rows.length, 0.2);
  syncMeadowField(b, plants, rows.length, 0.2);
  assert.deepEqual(a.freq, b.freq);
  assert.deepEqual(a.rotation.subarray(0, rows.length), plants.rotation);
  for (let i = 0; i < rows.length; i++) assert.ok(a.freq[i] >= 0.8499 && a.freq[i] <= 1.1501);
  assert.ok(new Set(a.freq.subarray(0, rows.length)).size > 190);
  assert.equal(a.scale[5], Math.fround(1 + 0.2 * plants.sizeUnit[5]));
  syncMeadowField(a, plants, rows.length, 0.5);
  assert.equal(a.scale[5], Math.fround(1 + 0.5 * plants.sizeUnit[5]));
});

test('a plant keeps the tint of its seed in its table row, also where the table grows or a dead plant had the row',
  async () => {
    const { PLANT_FLOATS, PLANT_TINT, createMeadowField, plantTint, syncMeadowField } = await load();
    const field = createMeadowField(MAX_TEXTURE);
    const check = (ids) => {
      const plants = pool(ids);
      syncMeadowField(field, plants, ids.length, 0.2);
      ids.forEach((id, i) => assert.equal(field.table.data[field.row[i] * PLANT_FLOATS + PLANT_TINT],
        plantTint(plants.seed[i]), `plant ${id}`));
    };
    check([0, 1, 2]);
    check([1, 2, 3]);
    const { capacity } = field;
    check(Array.from({ length: capacity + 10 }, (_, k) => k + 1));
    assert.ok(field.capacity > capacity);
  });

test('growing past the capacity keeps every plant', async () => {
  const { createMeadowField, syncMeadowField, stepMeadowWind } = await load();
  const field = createMeadowField(MAX_TEXTURE);
  const initial = field.capacity;
  syncMeadowField(field, pool([0, 1]), 2, 0.2);
  blow(field, stepMeadowWind, 20);
  SHOWN.forEach((key, k) => field.shown[key].set([k + 1, k + 2]));
  const before = [slot(field, 0), slot(field, 1)];
  const rows = Array.from({ length: initial + 10 }, (_, id) => id);
  syncMeadowField(field, pool(rows), rows.length, 0.2);
  assert.ok(field.capacity >= rows.length);
  assert.equal(field.table.count, field.capacity);
  assert.deepEqual([slot(field, 0), slot(field, 1)], before);
});

test('a cleared field carries no plant state over, and the wind blows on', async () => {
  const { createMeadowField, clearMeadowField, syncMeadowField, stepMeadowWind } = await load();
  const field = createMeadowField(MAX_TEXTURE);
  syncMeadowField(field, pool([0, 1]), 2, 0.2);
  blow(field, stepMeadowWind, 30);
  assert.notEqual(field.leanX[0], 0);
  const wind = [field.windGain, field.gustX, field.gustY];
  assert.ok(wind.every((value) => value !== 0));

  clearMeadowField(field);
  assert.equal(field.count, 0);
  assert.deepEqual([field.windGain, field.gustX, field.gustY], wind);
  // After a reset the ids restart at 0.
  syncMeadowField(field, pool([0, 1]), 2, 0.2);
  const fresh = createMeadowField(MAX_TEXTURE);
  syncMeadowField(fresh, pool([0, 1]), 2, 0.2);
  for (const key of ['leanX', 'leanY', 'velX', 'velY', 'windX', 'windY', 'rotation', 'freq', 'scale']) {
    assert.deepEqual(field[key].subarray(0, 2), fresh[key].subarray(0, 2), key);
  }
});

test('the gust pattern travels downwind at gust_travel_mps', async () => {
  const { createMeadowField, stepMeadowWind, PLANT_WIND } = await load();
  const field = createMeadowField(MAX_TEXTURE);
  const dt = 1 / 60;
  const travel = PLANT_WIND.gust_travel_mps * 1000 * dt;
  const near = (got, want) => assert.ok(Math.abs(got - want) < 1e-9, `${got} != ${want}`);
  stepMeadowWind(field, { ...WIND, wind_direction_deg: 0 }, true, dt);
  near(field.gustX, travel);
  near(field.gustY, 0);
  stepMeadowWind(field, { ...WIND, wind_direction_deg: 90 }, true, dt);
  near(field.gustX, travel);
  near(field.gustY, travel);
});

test('a larger plant leans further than a smaller one in the same steady wind', async () => {
  const { createMeadowField, syncMeadowField, stepMeadowWind } = await load();
  const field = createMeadowField(MAX_TEXTURE);
  field.windGain = 1;
  syncMeadowField(field, pool([0, 1]), 2, 0);
  field.scale.set([0.7, 1.3]);
  // Without gusts both plants see the same wind, wherever they stand.
  for (let k = 0; k < 900; k++) stepMeadowWind(field, { ...WIND, gust_mps: 0 }, true, 1 / 60);
  const [small, large] = [0, 1].map((i) => Math.hypot(field.leanX[i], field.leanY[i]));
  assert.ok(large > small + 0.05, `lean of the large plant ${large} rad, of the small one ${small} rad`);
});

test('switching the wind off fades it out over WIND_FADE_S', async () => {
  const api = await load();
  const { stepMeadowWind, WIND_FADE_S } = api;
  const field = meadow(api);
  const dt = 1 / 60;
  stepMeadowWind(field, WIND, true, dt);
  let before = windOf(field);
  let normal = 0;
  for (let k = 0; k < 60; k++) {
    stepMeadowWind(field, WIND, true, dt);
    const after = windOf(field);
    normal = Math.max(normal, ...changes(before, after));
    before = after;
  }
  const full = before.map((w) => Math.hypot(...w));
  const frames = Math.round(WIND_FADE_S / dt);
  for (let k = 0; k < frames; k++) {
    stepMeadowWind(field, WIND, false, dt);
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
  const { createMeadowField, syncMeadowField, stepMeadowWind } = await load();
  const field = createMeadowField(MAX_TEXTURE);
  syncMeadowField(field, pool([0]), 1, 0.2);
  blow(field, stepMeadowWind, 120);
  assert.ok(Math.hypot(field.leanX[0], field.leanY[0]) > 0.05);
  for (let k = 0; k < 900; k++) stepMeadowWind(field, WIND, false, 1 / 60);
  assert.ok(Math.hypot(field.leanX[0], field.leanY[0]) < 1e-4);
  assert.deepEqual([field.windX[0], field.windY[0]], [0, 0]);
});

test('plants that have settled in still air are left alone, and move as before once the wind is back', async () => {
  const api = await load();
  const field = meadow(api);
  // Stepped plant by plant in every frame.
  const stepped = meadow(api);
  const frame = (ids, on, jitter = 0.2) => {
    stepped.settled = false;
    for (const each of [field, stepped]) {
      api.syncMeadowField(each, pool(ids), ids.length, jitter);
      api.stepMeadowWind(each, WIND, on, 1 / 60);
    }
    assert.deepEqual([field.gustX, field.gustY, field.windGain], [stepped.gustX, stepped.gustY, stepped.windGain]);
    for (const key of ['leanX', 'leanY', 'velX', 'velY', 'windX', 'windY']) {
      for (let i = 0; i < ids.length; i++) {
        const off = Math.abs(field[key][i] - stepped[key][i]);
        assert.ok(off <= 3e-5, `${key} of plant ${ids[i]} is ${off} off`);
      }
    }
  };
  let ids = Array.from({ length: 200 }, (_, id) => id);
  const frames = (count, on, jitter) => { for (let k = 0; k < count; k++) frame(ids, on, jitter); };
  frames(60, true);
  // The wind returns before it has faded, and before the plants stand still.
  frames(30, false);
  assert.ok(field.windGain > 0 && !field.settled);
  frames(60, true);
  frames(200, false);
  assert.ok(field.windGain === 0 && !field.settled);
  frames(60, true);
  frames(1500, false);
  assert.ok(field.settled);
  for (const key of ['leanX', 'leanY', 'velX', 'velY']) assert.ok(field[key].every((v) => v === 0), key);
  // While they rest some die, others are born, and all change their size.
  ids = [...ids.filter((id) => id % 3 > 0), ...Array.from({ length: 100 }, (_, k) => 200 + k)];
  frames(5, false, 0.4);
  assert.ok(field.settled);
  frames(120, true, 0.4);
  assert.ok(Math.hypot(field.leanX[199], field.leanY[199]) > 0.05, 'a plant born at rest leans');
  // A reset while the wind fades, then one at rest.
  for (const count of [30, 1500]) {
    frames(count, false);
    for (const each of [field, stepped]) api.clearMeadowField(each);
    ids = [0, 1, 2];
    frames(60, false);
    frames(60, true);
  }
});

test('after a long run a small direction change does not make the gusts jump', async () => {
  const api = await load();
  const field = meadow(api);
  // 600 s of gust travel.
  for (let k = 0; k < 36000; k++) api.stepMeadowWind(field, WIND, true, 1 / 60);
  let before = windOf(field);
  let normal = 0;
  for (let k = 0; k < 60; k++) {
    api.stepMeadowWind(field, WIND, true, 1 / 60);
    const after = windOf(field);
    normal = Math.max(normal, ...changes(before, after));
    before = after;
  }
  api.stepMeadowWind(field, { ...WIND, wind_direction_deg: WIND.wind_direction_deg + 1 }, true, 1 / 60);
  changes(before, windOf(field)).forEach((change, i) => {
    const rotation = Math.hypot(...before[i]) * Math.PI / 180;
    assert.ok(change <= normal + rotation + 1e-5, `plant ${i} jumps by ${change} m/s (normal step ${normal})`);
  });
});

test('wind_direction_deg turns the wind', async () => {
  const api = await load();
  const field = meadow(api);
  api.stepMeadowWind(field, { wind_speed_mps: 5, wind_direction_deg: 90, gust_mps: 0 }, true, 1 / 60);
  for (const [x, y] of windOf(field)) {
    assert.ok(Math.abs(x) < 1e-6 && Math.abs(y - 5) < 1e-6, `wind (${x}, ${y}) != (0, 5)`);
  }
});

test('gust_mps changes the wind', async () => {
  const api = await load();
  const calm = meadow(api);
  const gusty = meadow(api);
  api.stepMeadowWind(calm, { ...WIND, gust_mps: 0 }, true, 1 / 60);
  api.stepMeadowWind(gusty, WIND, true, 1 / 60);
  assert.ok(Math.max(...changes(windOf(calm), windOf(gusty))) > 0.1);
});

/** Both parts of packing, as the frame loop runs them. */
const pack = (api, sim, field, state, speciesList, dt, plantScale) => {
  api.packDueRecords(field, state, speciesList, dt);
  api.writePlantTable(field, state.plants, speciesList, sim.engineIntervalS(dt), plantScale);
};

/** The leaves of a field as the shader draws them, by the id of their plant, each plant's in record order. */
const drawnLeaves = ({ LEAF_FLOATS, PLANT_FLOATS, PLANT_CLOCK }, field) => {
  const idOfRow = new Map(Array.from({ length: field.count }, (_, i) => [field.row[i], field.id[i]]));
  const drawn = new Map([...idOfRow.values()].map((id) => [id, []]));
  field.records.forEach(({ groups }) => groups.forEach(({ records, leafCount }, g) => {
    for (let o = 0; o < leafCount * LEAF_FLOATS; o += LEAF_FLOATS) {
      const row = records[o + 19];
      const id = idOfRow.get(row);
      assert.notEqual(id, undefined, `group ${g} has a leaf of row ${row}, which no plant has`);
      assert.equal(id % groups.length, g, `plant ${id} lies in group ${g}`);
      const at = row * PLANT_FLOATS + PLANT_CLOCK;
      const leaf = shaderLeaf(records, o, field.table.data.subarray(at, at + 3));
      if (leaf) drawn.get(id).push(leaf);
    }
  }));
  return drawn;
};

/** Slot of a posed leaf with its plant's row, by which the leaves of a plant differ between two fields. */
const ROW = 12;

/** Throws unless the field draws every plant of the state as the CPU posed it before GM36 (loosely between steps). */
const assertDrawn = (api, field, state, speciesList, interval, what) => {
  const drawn = drawnLeaves(api, field);
  assert.equal(field.count, state.count, what);
  for (let i = 0; i < state.count; i++) {
    const plant = state.plants.plant[i];
    const want = new Float32Array(16 * plant.leaves.length);
    const alpha = Math.min(1, state.plants.owed[i] / interval);
    const count = referenceLeaves(api, plant, speciesList[state.plants.kind[i]], alpha, field.row[i], want, 0);
    const got = drawn.get(state.plants.id[i]);
    if (plant.lastDt === 0) {
      assert.deepEqual([got.length, plant.clock], [0, 0], `${what}: plant ${i} before its first step`);
      continue;
    }
    assert.equal(got.length, count, `${what}: leaves of plant ${i}`);
    // Records posed in the last step interpolate the shoot's axis (slots 4, 5) and the enclosed height (10) across it.
    const between = plant.shownClock === plant.clock && alpha > 0 && alpha < 1;
    got.flat().forEach((v, k) => {
      const tolerance = between && [4, 5, 10].includes(k % 16) ? 5e-3 : 1e-4;
      assert.ok(Math.abs(v - want[k]) <= tolerance * Math.max(1, Math.abs(v)),
        `${what}: plant ${i} leaf ${Math.floor(k / 16)} slot ${k % 16} is ${v}, was ${want[k]}`);
    });
  }
};

/** The first two texels of each plant are where it stands and how it moves. */
const assertPlaces = ({ PLANT_FLOATS }, field, state, plantScale) => {
  for (let i = 0; i < state.count; i++) {
    const o = field.row[i] * PLANT_FLOATS;
    assert.deepEqual([...field.table.data.subarray(o, o + 8)], [
      state.plants.x[i], state.plants.y[i], state.plants.rotation[i], Math.fround(1000 * plantScale * field.scale[i]),
      field.leanX[i], field.leanY[i], field.windX[i], field.windY[i],
    ], `plant ${i}`);
  }
};

test('through a random run of frames the leaves are always those of a full rewrite, and only due groups are written',
  async () => {
    const api = await load();
    const sim = await loadSim();
    const random = api.mulberry32(5);
    const pick = (list) => list[Math.floor(random() * list.length)];
    const arena = { x: [0, 1500], y: [0, 1500], z: [0, 2500] };
    // Ground that dries fast, so that plants die between the resets.
    let params = { ...sim.PRESETS.walking, flower_share: 0, plant_scale: 2, ground_half_life_s: 1 };
    let speciesList = api.createSpeciesList(params);
    let { state, scratch } = sim.resetState(params, arena);
    const field = api.createMeadowField(MAX_TEXTURE);
    const seen = { removed: 0, reused: 0, quiet: 0, resets: 0, intervals: 0, species: 0, born: 0, partial: 0 };
    let rows = new Map();
    let changed = true;
    for (let frame = 0; frame < 2600; frame++) {
      const event = frame > 0 && frame % 200 === 0 ? pick(['reset', 'dt', 'species']) : null;
      if (event === 'reset') {
        ({ state, scratch } = sim.resetState(params, arena));
        api.clearMeadowField(field);
        rows = new Map();
        seen.resets++;
      } else if (event === 'dt') {
        params = { ...params, dt: params.dt === 1 / 60 ? 1 / 30 : 1 / 60 };
        seen.intervals++;
      } else if (event === 'species') {
        const before = params;
        params = { ...params, grass: { ...params.grass, leaf_rise_mm: params.grass.leaf_rise_mm === 6 ? 12 : 6 } };
        speciesList = api.updatedSpeciesList(speciesList, before, params);
        seen.species++;
      }
      changed ||= event !== null;
      const steps = frame % 50 === 0 ? 0 : Math.floor(random() * 6);
      // A foot that comes and goes, so that plants are born and die all along.
      const foot = frame % 500 < 260 ? { x: 400 + (frame % 700), y: 750, z: 50 } : null;
      const interval = sim.engineInterval(params.dt);
      const due = new Set();
      for (let k = 0; k < steps; k++) {
        sim.step(state, foot, params, speciesList, scratch);
        due.add((interval - (state.tick % interval)) % interval);
      }
      api.syncMeadowField(field, state.plants, state.count, 0.2);
      api.stepMeadowWind(field, WIND, true, 1 / 60);
      const { groups: before = [] } = field.records[GRASS] ?? {};
      const versions = before.map((group) => group.version);
      pack(api, sim, field, state, speciesList, params.dt, params.plant_scale);

      const { groups } = field.records[GRASS];
      const written = groups.flatMap((group, g) => (group.version === versions[g] ? [] : [g]));
      const expected = changed ? groups.map((_, g) => g) : [...due].sort((a, b) => a - b);
      assert.deepEqual(written, expected, `frame ${frame} (${event}): groups written`);
      changed = false;
      seen.quiet += written.length === 0;
      seen.partial += written.length > 0 && written.length < interval;

      const whole = api.createMeadowField(MAX_TEXTURE);
      api.syncMeadowField(whole, state.plants, state.count, 0.2);
      pack(api, sim, whole, state, speciesList, params.dt, params.plant_scale);
      const [got, want] = [field, whole].map((f) => drawnLeaves(api, f));
      const bare = (leaves) => leaves.map((leaf) => leaf.toSpliced(ROW, 1));
      for (const [id, leaves] of want) assert.deepEqual(bare(got.get(id)), bare(leaves), `frame ${frame}: plant ${id}`);
      assert.deepEqual([field.leafCount, field.heightMm], [whole.leafCount, whole.heightMm], `frame ${frame}`);
      if (frame % 20 === 0) {
        assertDrawn(api, field, state, speciesList, sim.engineIntervalS(params.dt), `frame ${frame}`);
        assertPlaces(api, field, state, params.plant_scale);
      }

      // A plant keeps its row, no two share one, and rows of the dead are used again.
      const now = new Map(Array.from({ length: field.count }, (_, i) => [field.id[i], field.row[i]]));
      assert.equal(new Set(now.values()).size, field.count);
      const rowsBefore = new Set(rows.values());
      for (const [id, row] of now) {
        if (rows.has(id)) assert.equal(row, rows.get(id), `frame ${frame}: row of plant ${id}`);
        else {
          seen.born++;
          seen.reused += rowsBefore.has(row) || row < Math.max(-1, ...rowsBefore);
        }
      }
      seen.removed += [...rows.keys()].filter((id) => !now.has(id)).length;
      rows = now;
    }
    assert.ok(Object.values(seen).every((n) => n > 1), JSON.stringify(seen));
  });

test('in a standing glade the records that resting plants keep are those of a full rewrite, whatever happens to others',
  async () => {
    const api = await load();
    const sim = await loadSim();
    const random = api.mulberry32(9);
    const arena = { x: [0, 1000], y: [0, 1000], z: [0, 2500] };
    const grassOnly = (from) => ({ ...from, flower_share: 0 });
    let params = grassOnly(sim.PRESETS.standing);
    let speciesList = api.createSpeciesList(params);
    let { state, scratch } = sim.resetState(params, arena);
    const field = api.createMeadowField(MAX_TEXTURE);
    const switchTo = (preset) => {
      params = grassOnly(sim.switchedParams(sim.PRESETS[preset], params));
      speciesList = api.createSpeciesList(params);
    };
    const events = {
      2100: () => switchTo('walking'),
      2200: () => switchTo('standing'),
      2700: () => {
        params = { ...params, grass: { ...params.grass, leaf_rise_mm: 1.2 * params.grass.leaf_rise_mm } };
      },
      2701: () => { speciesList = api.createSpeciesList(params); },
      // Another dt with the same turns, then with others.
      3000: () => { params = { ...params, dt: 1 / 58 }; },
      3200: () => { params = { ...params, dt: 1 / 40 }; },
      3500: () => { params = { ...params, plant_scale: 1.2 * params.plant_scale }; },
      4400: () => {
        ({ state, scratch } = sim.resetState(params, arena));
        api.clearMeadowField(field);
      },
    };
    const seen = { kept: 0, moved: 0, woken: 0, severalTurns: 0, longest: 0 };
    let last = new Map();
    for (let frame = 0; frame < 5000; frame++) {
      events[frame]?.();
      const steps = frame % 400 === 399 ? 25 : random() < 0.1 ? 0 : 1 + (random() < 0.1);
      // The foot leaves towards the end, so that the glade dies back.
      const foot = frame < 3800 || frame > 4400 ? { x: 500, y: 500, z: 100 } : null;
      for (let k = 0; k < steps; k++) sim.step(state, foot, params, speciesList, scratch);
      api.syncMeadowField(field, state.plants, state.count, params.size_jitter);
      api.stepMeadowWind(field, WIND, frame % 1000 < 100, 1 / 60);
      const buffers = groupsOf(field).map((group) => [group.records, group.version]);
      pack(api, sim, field, state, speciesList, params.dt, params.plant_scale);
      groupsOf(field).forEach(({ records, version }, g) => {
        if (buffers[g]?.[0] === records) return;
        assert.notEqual(version, buffers[g]?.[1], `frame ${frame}: buffer of group ${g}`);
      });
      const now = new Map();
      for (let i = 0; i < state.count; i++) {
        const { clock, shownClock } = state.plants.plant[i];
        const id = state.plants.id[i];
        const first = field.shown.first[field.row[i]];
        now.set(id, { clock, shownClock, first });
        const before = last.get(id);
        if (!before || clock === before.clock) continue;
        if (shownClock === before.shownClock) {
          seen.kept++;
          seen.moved += first !== before.first;
          seen.severalTurns += steps > 20;
          seen.longest = Math.max(seen.longest, clock - shownClock);
        } else seen.woken += before.clock > before.shownClock;
      }
      last = now;
      if (frame % 9 > 0 && !(frame - 1 in events) && !(frame in events)) continue;

      const whole = api.createMeadowField(MAX_TEXTURE);
      api.syncMeadowField(whole, state.plants, state.count, params.size_jitter);
      pack(api, sim, whole, state, speciesList, params.dt, params.plant_scale);
      const [got, want] = [field, whole].map((f) => drawnLeaves(api, f));
      const bare = (leaves) => leaves.map((leaf) => leaf.toSpliced(ROW, 1));
      for (const [id, leaves] of want) assert.deepEqual(bare(got.get(id)), bare(leaves), `frame ${frame}: plant ${id}`);
      assert.deepEqual([field.leafCount, field.heightMm], [whole.leafCount, whole.heightMm], `frame ${frame}`);
      if (frame % 90 === 0) {
        assertDrawn(api, field, state, speciesList, sim.engineIntervalS(params.dt), `frame ${frame}`);
        assertPlaces(api, field, state, params.plant_scale);
      }
    }
    assert.ok(Object.values(seen).every((n) => n > 20), JSON.stringify(seen));
  });

/** A simulation state with `n` grown plants, synced into a field whose wind has blown. */
const grown = async (n) => {
  const api = await load();
  const sim = await loadSim();
  const params = sim.defaultParams();
  const speciesList = api.createSpeciesList(params);
  const { state, scratch } = sim.resetState(params, { x: [0, 500], y: [0, 500], z: [0, 2500] });
  for (let k = 0; k < n; k++) append(sim, state, speciesList, GRASS, 50 * k + 25, 25);
  state.grid.density.fill(1e6);
  for (let k = 0; k < 123; k++) sim.feed(state, params, speciesList, scratch.plants);
  const field = api.createMeadowField(MAX_TEXTURE);
  const packAll = () => {
    api.syncMeadowField(field, state.plants, state.count, 0.2);
    pack(api, sim, field, state, speciesList, params.dt, 2);
  };
  return {
    api, sim, params, speciesList, state, scratch, field, interval: sim.engineIntervalS(params.dt), pack: packAll,
  };
};

test('a plant keeps its table row and its lean there after older plants are removed', async () => {
  const t = await grown(4);
  t.pack();
  assert.ok(t.state.plants.owed[0] > 0, 'the alpha must be inside (0, 1)');
  assertDrawn(t.api, t.field, t.state, t.speciesList, t.interval, 'all plants');
  blow(t.field, t.api.stepMeadowWind, 30);
  const before = [2, 3].map((i) => [t.field.row[i], t.field.leanX[i], t.field.leanY[i], t.field.rotation[i]]);
  // Plants 0 and 1 are gone at their next turn.
  for (const i of [0, 1]) {
    const plant = t.state.plants.plant[i];
    const around = {
      map: t.state.light, own: t.scratch.plants.own, place: t.sim.placeOf(t.state.plants, i, t.params),
      water: 0, supply: 0, supplyOneMore: 0,
    };
    for (let k = 0; k < 500 && plant.leaves.length > 0 && !plant.dead; k++) {
      t.sim.stepPlant(plant, t.speciesList[GRASS], around, 0.1);
    }
    // Dead, it only fades: the last leaf goes in a step of the simulation.
    assert.ok(plant.dead && !plant.gone);
  }
  for (let k = 0; k < 600 && t.state.count > 2; k++) t.sim.feed(t.state, t.params, t.speciesList, t.scratch.plants);
  assert.equal(t.state.count, 2);
  t.pack();
  assertDrawn(t.api, t.field, t.state, t.speciesList, t.interval, 'after removal');
  assertPlaces(t.api, t.field, t.state, 2);
  const after = [0, 1].map((i) => [t.field.row[i], t.field.leanX[i], t.field.leanY[i], t.field.rotation[i]]);
  assert.deepEqual(after, before);
  assert.ok(before.every(([row, lean]) => row > 1 && lean !== 0));
});

test('a plant that takes over a table row shows its own leaves, although its clock stands where the dead one\'s did',
  async () => {
    const t = await grown(11);
    const { plants } = t.state;
    // Plants 0 and 10 have their turns together and are equally old.
    const only = (i) => Object.fromEntries(['id', 'kind', 'x', 'y', 'seed', 'rotation', 'sizeUnit', 'plant', 'owed']
      .map((key) => [key, plants[key].slice(i, i + 1)]));
    assert.equal(plants.plant[0].shownClock, plants.plant[10].shownClock);
    const show = (field, i, tick) => {
      const state = { ...t.state, plants: only(i), count: 1, tick };
      t.api.syncMeadowField(field, state.plants, 1, 0.2);
      pack(t.api, t.sim, field, state, t.speciesList, t.params.dt, 2);
      return drawnLeaves(t.api, field);
    };
    const old = show(t.field, 0, t.state.tick).get(0);
    const got = show(t.field, 10, t.state.tick + 10).get(10);
    assert.equal(t.field.row[0], 0);
    assert.deepEqual(got, show(t.api.createMeadowField(MAX_TEXTURE), 10, t.state.tick).get(10));
    assert.notDeepEqual(got, old);
  });

test('records that are kept find room in a spare buffer smaller than their group', async () => {
  // One plant per group.
  const t = await grown(10);
  t.pack();
  const before = drawnLeaves(t.api, t.field);
  t.field.records[GRASS].spare.records = new Float32Array(t.api.LEAF_FLOATS);
  // Every group has had its turn, but no plant has decided anything.
  pack(t.api, t.sim, t.field, { ...t.state, tick: t.state.tick + 10 }, t.speciesList, t.params.dt, 2);
  assert.deepEqual(drawnLeaves(t.api, t.field), before);
  assert.ok(before.get(0).length > 2, `${before.get(0).length} leaves`);
});

test('plant_scale and size_jitter act at once, without a leaf written', async () => {
  const t = await grown(3);
  t.pack();
  const versions = groupsOf(t.field).map((group) => group.version);
  const height = t.field.heightMm;
  t.api.syncMeadowField(t.field, t.state.plants, t.state.count, 0.6);
  pack(t.api, t.sim, t.field, t.state, t.speciesList, t.params.dt, 6);
  assert.deepEqual(groupsOf(t.field).map((group) => group.version), versions);
  assertPlaces(t.api, t.field, t.state, 6);
  assert.equal(t.field.scale[1], Math.fround(1 + 0.6 * t.state.plants.sizeUnit[1]));
  assert.ok(t.field.heightMm > 2 * height, `${t.field.heightMm} after ${height}`);
});

/**
 * How high the drawn leaves of the field reach, in mm, over the whole step the records describe, and at most once their
 * own sheath is full.
 */
const leafHeights = ({ api, species, field, state }, plantScale) => {
  const { sheath_m: sheath, blade_m: blade, elongation_age: full } = species.organs.leaf.reference;
  const heights = [];
  for (const { records, leafCount } of groupsOf(field)) {
    for (let o = 0; o < leafCount * api.LEAF_FLOATS; o += api.LEAF_FLOATS) {
      const i = field.row.indexOf(records[o + 19]);
      const { clock, shownClock, lastClock, lastDt } = state.plants.plant[i];
      const mm = (metres) => metres * 1000 * plantScale * field.scale[i];
      for (const alpha of [0, 0.25, 0.5, 0.75, 1]) {
        const back = alpha - 1;
        const leaf = shaderLeaf(records, o,
          [clock - shownClock + back * lastClock, alpha, (back * lastDt) / species.organs.leaf.fade_s]);
        if (!leaf) continue;
        const t = Math.min(1, leaf[7] / full);
        const extension = t * t * (3 - 2 * t);
        heights.push({
          top: mm(leaf[2] + leaf[15] + leaf[3] * sheath * extension + leaf[10] + leaf[3] * blade),
          full: mm(leaf[2] + Math.max(records[o + 7] + leaf[3] * sheath,
            leaf[15] + leaf[3] * sheath * extension + leaf[10]) + leaf[3] * blade),
        });
      }
    }
  }
  return heights;
};

const assertHeightBound = (t, plantScale) => {
  const leaves = leafHeights(t, plantScale);
  const { heightMm } = t.field;
  assert.ok(leaves.length > 0);
  for (const [k, { top }] of leaves.entries()) {
    assert.ok(top <= heightMm, `leaf ${k} reaches ${top} mm, bound ${heightMm}`);
  }
  const largest = Math.max(...leaves.map((leaf) => leaf.full));
  assert.ok(heightMm <= largest + 100, `bound ${heightMm} mm is loose, the largest leaf gives ${largest} mm`);
};

test('the leaf records grow by doubling and the height bound covers every leaf of old plants', async () => {
  const api = await load();
  const sim = await loadSim();
  const params = sim.defaultParams();
  // Long climbing sheaths, so that each term of the bound is well above its rounding step.
  const speciesList = api.createSpeciesList({ ...params, grass: { ...params.grass, leaf_rise_mm: 20 } });
  const species = speciesList[GRASS];
  const { state, scratch } = sim.resetState(params, { x: [0, 500], y: [0, 500], z: [0, 2500] });
  const interval = sim.engineIntervalS(params.dt);
  for (let i = 0; i < 8; i++) {
    append(sim, state, speciesList, GRASS, 50 * i + 25, 25);
    for (let k = 0; k < 60 / interval; k++) {
      const { uptake } = species.roots;
      sim.stepPlant(state.plants.plant[i], species, {
        map: state.light, own: scratch.plants.own, place: sim.placeOf(state.plants, i, params),
        water: uptake * interval, supply: uptake, supplyOneMore: uptake,
      }, interval);
    }
    state.plants.owed[i] = interval / 2;
  }
  const field = api.createMeadowField(MAX_TEXTURE);
  api.syncMeadowField(field, state.plants, state.count, 0.9);
  pack(api, sim, field, state, speciesList, params.dt, 1);
  for (const group of groupsOf(field)) group.records = new Float32Array(api.LEAF_FLOATS);
  api.clearMeadowField(field);
  api.syncMeadowField(field, state.plants, state.count, 0.9);
  const t = { api, species, state, field };
  for (const plantScale of [5, 8]) {
    pack(api, sim, field, state, speciesList, params.dt, plantScale);
    assertHeightBound(t, plantScale);
  }
  const lengths = field.records[GRASS].groups.map((group) => group.records.length / api.LEAF_FLOATS);
  assert.ok(lengths.every((n) => Number.isInteger(Math.log2(n))) && Math.max(...lengths) >= 8, `${lengths}`);
  assertDrawn(api, field, state, speciesList, interval, 'grown array');
});

test('the height bound counts a raised base and a blade held up by an older, longer sheath', async () => {
  const api = await load();
  const sim = await loadSim();
  const speciesList = api.createSpeciesList(sim.defaultParams());
  const leaf = (birth, scale, sheath_m) => ({
    birth, scale, sheath_m, fadeStart: Infinity, dropped: api.NOT_DROPPED, prevHealth: 1, health: 1, azimuth: 0,
    phase: 0, variant: 0, angle_offset: 0,
  });
  // A small old leaf on a 1 m sheath, then a full-size one whose own sheath is far shorter.
  const leaves = [leaf(0, 0.2, 1), leaf(1, 1, 0.1)];
  const plant = {
    shoots: [{ symbol: { base: [0, 0, 0.5], azimuth: 0, splay: 0 }, leaves }], leaves,
    clock: 10, shownClock: 10, lastClock: 0, time: 1, lastDt: 0.1, pose: new Float64Array(0),
  };
  api.snapshotPose(plant);
  const plants = { ...pool([0]), plant: [plant], owed: [1] };
  const state = { plants, tick: 0 };
  const field = api.createMeadowField(MAX_TEXTURE);
  api.syncMeadowField(field, plants, 1, 0);
  pack(api, sim, field, state, speciesList, 1 / 60, 3);
  assertHeightBound({ api, species: speciesList[GRASS], field, state }, 3);
});

/**
 * The stem pieces, flowers and leaf bases of a field at the present moment, by the id of their plant, without rows. For
 * a species without stems, whose leaves have no lifts, no leaf bases.
 */
const drawnParts = (api, field, speciesList) => {
  const drawn = new Map(Array.from({ length: field.count },
    (_, i) => [field.row[i], { stems: [], flowers: [], leaves: [] }]));
  const clockOf = (row) => {
    const at = row * api.PLANT_FLOATS + api.PLANT_CLOCK;
    return field.table.data.subarray(at, at + 3);
  };
  field.records.forEach(({ groups }, kind) => {
    const species = speciesList[kind];
    const shape = api.partShape(species);
    for (const group of groups) {
      const { stems, stemCount, flowers, flowerCount, records, leafCount, lifts, liftCount } = group;
      assert.equal(liftCount, species.organs.stem === undefined ? 0 : leafCount);
      for (const [kind, read, array, count, floats] of [
        ['stems', api.readStem, stems, stemCount, api.STEM_RECORD_FLOATS],
        ['flowers', api.readFlower, flowers, flowerCount, api.FLOWER_RECORD_FLOATS],
      ]) {
        for (let k = 0; k < count; k++) {
          const row = array[k * floats + 15];
          const part = read(array, k, clockOf(row), shape);
          drawn.get(row)[kind].push(part && { ...part, row: 0 });
        }
      }
      for (let k = 0; k < liftCount; k++) {
        const row = records[k * api.LEAF_FLOATS + 19];
        drawn.get(row).leaves.push(api.readLeafBase(records, lifts, k, clockOf(row), shape));
      }
    }
  });
  return new Map(Array.from({ length: field.count }, (_, i) => [field.id[i], drawn.get(field.row[i])]));
};

/** Throws unless both hold the same numbers in the same places, to the rounding of births moved in float32. */
const assertAlike = (got, want, what) => {
  if (typeof want === 'number') {
    assert.ok(Math.abs(got - want) <= Math.max(2e-3, 2e-5 * Math.abs(want)), `${what} is ${got}, expected ${want}`);
  } else if (want === null || typeof want !== 'object') {
    assert.equal(got, want, what);
  } else if (want instanceof Map) {
    assert.deepEqual([...got.keys()], [...want.keys()], what);
    for (const [key, value] of want) assertAlike(got.get(key), value, `${what}, ${key}`);
  } else {
    assert.deepEqual(got && Object.keys(got), Object.keys(want), what);
    for (const key of Object.keys(want)) assertAlike(got[key], want[key], `${what}, ${key}`);
  }
};

test('a glade of flowers keeps the records of plants that rest or only age, as a full rewrite gives them',
  async () => {
    const api = await load();
    const sim = await loadSim();
    const random = api.mulberry32(3);
    const params = { ...sim.PRESETS.standing, ...defaultsOf(api), flower_share: 1 };
    const speciesList = api.createSpeciesList(params);
    const { state, scratch } = sim.resetState(params, { x: [0, 1000], y: [0, 1000], z: [0, 2500] });
    const field = api.createMeadowField(MAX_TEXTURE);
    const packInto = (target) => {
      api.syncMeadowField(target, state.plants, state.count, params.size_jitter);
      pack(api, sim, target, state, speciesList, params.dt, params.plant_scale);
    };
    const seen = { kept: 0, aged: 0, removed: 0, stems: 0, flowers: 0 };
    let last = new Map();
    // In the end the foot leaves and the ground dries, so that the glade dies back.
    for (let frame = 0; frame < 3600; frame++) {
      if (frame === 2700) state.grid.density.fill(0);
      // At times many turns pass between two frames.
      const steps = frame % 100 === 99 ? 25 : random() < 0.1 ? 0 : 1 + (random() < 0.1);
      const foot = frame < 2700 ? { x: 500, y: 500, z: 100 } : null;
      for (let k = 0; k < steps; k++) sim.step(state, foot, params, speciesList, scratch);
      packInto(field);
      const now = new Map(state.plants.plant.slice(0, state.count)
        .map(({ clock, shownClock, nextSeq, restless }, i) =>
          [state.plants.id[i], { clock, shownClock, nextSeq, restless }]));
      for (const [id, before] of last) {
        const after = now.get(id);
        seen.removed += after === undefined;
        seen.kept += after !== undefined && after.clock > before.clock && after.shownClock === before.shownClock;
        seen.aged += after !== undefined && after.shownClock > before.shownClock && after.nextSeq === before.nextSeq &&
          !after.restless && !before.restless;
      }
      last = now;
      if (frame % 20 > 1) continue;
      const whole = api.createMeadowField(MAX_TEXTURE);
      packInto(whole);
      const [got, want] = [field, whole].map((f) => drawnParts(api, f, speciesList));
      assertAlike(got, want, `frame ${frame}`);
      const [gotLeaves, wantLeaves] = [field, whole].map((f) => drawnLeaves(api, f));
      const bare = (leaves) => leaves.map((leaf) => leaf.toSpliced(ROW, 1));
      for (const [id, leaves] of wantLeaves) {
        assertAlike(bare(gotLeaves.get(id)), bare(leaves), `frame ${frame}: leaves of plant ${id}`);
      }
      const { plant } = state.plants;
      for (let i = 0; i < state.count; i++) {
        if (plant[i].lastDt === 0) continue;
        const { stems, flowers, leaves } = got.get(state.plants.id[i]);
        assert.deepEqual([stems.length, flowers.length, leaves.length],
          [plant[i].pieces.length, plant[i].flowers.length, plant[i].leaves.length], `frame ${frame}: plant ${i}`);
      }
      assert.deepEqual([field.leafCount, field.stemCount, field.flowerCount, field.heightMm],
        [whole.leafCount, whole.stemCount, whole.flowerCount, whole.heightMm]);
      seen.stems = Math.max(seen.stems, field.stemCount);
      seen.flowers = Math.max(seen.flowers, field.flowerCount);
      // The bound covers the parts, which stand far above the leaves.
      for (let i = 0; i < state.count; i++) {
        const mm = 1000 * params.plant_scale * field.scale[i];
        for (const part of got.get(state.plants.id[i]).stems) {
          if (part) assert.ok(mm * (part.base[2] + part.length * part.direction[2]) <= field.heightMm);
        }
      }
    }
    assert.ok(Object.values(seen).every((n) => n > 30), JSON.stringify(seen));

    // The grass that takes over shows none of them.
    const fresh = sim.resetState(params, { x: [0, 1000], y: [0, 1000], z: [0, 2500] }).state;
    append(sim, fresh, speciesList, GRASS, 500, 500);
    api.clearMeadowField(field);
    assert.deepEqual([field.stemCount, field.flowerCount], [0, 0]);
    api.syncMeadowField(field, fresh.plants, fresh.count, 0.2);
    api.packDueRecords(field, fresh, speciesList, params.dt);
    assert.ok(groupsOf(field)
      .every(({ stemCount, flowerCount, liftCount }) => stemCount + flowerCount + liftCount === 0));
  });

/** One stock plant with room to grow, in a field of its own, and what steps and packs it. */
const lonePlant = async (seconds) => {
  const api = await load();
  const sim = await loadSim();
  const speciesList = api.createSpeciesList(defaultsOf(api));
  const species = speciesList[STOCK];
  const params = sim.PRESETS.standing;
  const { state, scratch } = sim.resetState(params, { x: [0, 500], y: [0, 500], z: [0, 2500] });
  append(sim, state, speciesList, STOCK, 250, 250, 1);
  const interval = sim.engineIntervalS(params.dt);
  const { uptake } = species.roots;
  const plant = state.plants.plant[0];
  const step = (share) => {
    sim.stepPlant(plant, species, {
      map: state.light, own: scratch.plants.own, place: sim.placeOf(state.plants, 0, params),
      water: share * uptake * interval, supply: share * uptake, supplyOneMore: share * uptake,
    }, interval);
    state.tick += sim.engineInterval(params.dt);
  };
  for (let k = 0; k < seconds / interval; k++) step(1);
  /** The parts and leaves of the plant halfway through its step, from `field` after packing. */
  const show = (field) => {
    state.plants.owed[0] = interval / 2;
    api.syncMeadowField(field, state.plants, 1, 0);
    pack(api, sim, field, state, speciesList, params.dt, 1);
    const id = state.plants.id[0];
    return [drawnParts(api, field, speciesList).get(id), drawnLeaves(api, field).get(id)];
  };
  return { api, state, plant, step, show };
};

/** Whether `a` and `b` have as many leaves, stem pieces and flowers, each given as those of a plant. */
const isSameCount = (a, b) => ['leaves', 'pieces', 'flowers'].every((key) => a[key].length === b[key].length);

/**
 * Takes health from a third of the plant's living organs as a dry step does, by hand: what a species' values make of a
 * dry step depends on its tuning, and this test needs the loss in a step of its own, with the plant calm again next.
 */
function hurt(plant) {
  const living = [...plant.leaves, ...plant.pieces, ...plant.flowers].filter(({ death }) => death === null);
  living.filter((_, k) => k % 3 === 0).forEach((organ) => {
    organ.prevHealth = organ.health;
    organ.health -= 0.3;
  });
  plant.restless = true;
  plant.shownClock = plant.clock;
}

test('a plant that lost health and lives on shows it, in the step after as well and when a step was not packed',
  async () => {
    const { api, plant, step, show } = await lonePlant(60);
    const packed = api.createMeadowField(MAX_TEXTURE);
    const skipping = api.createMeadowField(MAX_TEXTURE);
    const seen = { aged: 0, inStep: 0, after: 0, skipped: 0 };
    /** What the last packing of `skipping` met: whether the plant was calm, and its organs. */
    let atPacking = { calm: false, leaves: [], pieces: [], flowers: [] };
    const organsOf = ({ leaves, pieces, flowers }) =>
      ({ leaves: [...leaves], pieces: [...pieces], flowers: [...flowers] });
    let healthy = 0;
    for (let k = 0; k < 400 && seen.skipped < 5; k++) {
      const before = { calm: !plant.restless, ...organsOf(plant) };
      step(1);
      const isOnlyOlder = before.calm && !plant.restless && isSameCount(before, plant);
      seen.aged += isOnlyOlder;
      // Hurts it only where nothing but age changed since `skipping` was packed, in the step before: then the loss
      // alone tells its records from older ones.
      healthy = isOnlyOlder ? healthy + 1 : 0;
      const isHurt = healthy >= 3 && atPacking.calm && isSameCount(atPacking, before);
      if (isHurt) {
        hurt(plant);
        seen.inStep++;
      }
      assertAlike(show(packed), show(api.createMeadowField(MAX_TEXTURE)), `step ${k}, hurt: ${isHurt}`);
      if (isHurt) {
        // The step with the loss is not packed into `skipping`; in the next one the plant is calm.
        step(1);
        assertAlike(show(packed), show(api.createMeadowField(MAX_TEXTURE)), `step ${k}, after the loss`);
        seen.after++;
        seen.skipped += !plant.restless && isSameCount(atPacking, plant);
        healthy = 0;
      }
      assertAlike(show(skipping), show(api.createMeadowField(MAX_TEXTURE)), `step ${k} of the field that skips`);
      atPacking = { calm: !plant.restless, ...organsOf(plant) };
    }
    assert.ok(seen.skipped >= 5 && seen.after >= 5 && seen.aged > 10,
      `the case did not occur: ${JSON.stringify(seen)}`);
  });

test('a plant that takes over the row of an equal one is posed anew', async () => {
  const { api, state, step, show } = await lonePlant(60);
  const field = api.createMeadowField(MAX_TEXTURE);
  show(field);
  state.plants.id[0] += 10;
  step(1);
  assertAlike(show(field), show(api.createMeadowField(MAX_TEXTURE)), 'the new plant');
});

test('the height bound covers stems and flowers', async () => {
  const api = await load();
  const sim = await loadSim();
  const params = sim.PRESETS.standing;
  const stock = { ...api.SPECIES.stock.defaults(), stem_mm: 100, flower_mm: 100 };
  const speciesList = api.createSpeciesList({ ...params, stock });
  const species = speciesList[STOCK];
  const { state, scratch } = sim.resetState(params, { x: [0, 500], y: [0, 500], z: [0, 2500] });
  append(sim, state, speciesList, STOCK, 250, 250);
  const interval = sim.engineIntervalS(params.dt);
  const { uptake } = species.roots;
  for (let k = 0; k < 50 / interval; k++) {
    sim.stepPlant(state.plants.plant[0], species, {
      map: state.light, own: scratch.plants.own, place: sim.placeOf(state.plants, 0, params),
      water: uptake * interval, supply: uptake, supplyOneMore: uptake,
    }, interval);
  }
  const field = api.createMeadowField(MAX_TEXTURE);
  api.syncMeadowField(field, state.plants, 1, 0);
  pack(api, sim, field, state, speciesList, params.dt, 1);
  const { flowers } = drawnParts(api, field, speciesList).get(state.plants.id[0]);
  const top = 1000 * Math.max(...flowers.map(({ base, direction, stalk, radius }) =>
    base[2] + stalk * direction[2] + radius));
  assert.ok(top > 250, `the highest flower reaches ${top} mm`);
  assert.ok(field.heightMm >= top && field.heightMm <= top + 200, `bound ${field.heightMm} mm, highest ${top} mm`);
});

/**
 * A meadow of both species that this file steps by hand, each plant as its own species, from the engine alone. `add`
 * appends a plant, `step` gives those due at the next tick their step and drops the gone, whose slots the others take.
 * A plant has all the water it wants until `dryAt`, a tick, and none after.
 */
const handMixed = async (api, sim, speciesList) => {
  const { createLightMap } = await import('../public/worlds/glade/engine/light.mjs');
  const params = sim.PRESETS.standing;
  const { dt } = params;
  const interval = sim.engineInterval(dt);
  const keys = ['x', 'y', 'id', 'kind', 'seed', 'rotation', 'sizeUnit', 'owed', 'plant', 'dryAt'];
  const plants = Object.fromEntries(keys.map((key) => [key, []]));
  const state = { plants, count: 0, tick: 0, light: createLightMap({ x: [0, 1000], y: [0, 1000] }, 1) };
  const { scratch } = sim.resetState(params, { x: [0, 1000], y: [0, 1000], z: [0, 2500] });
  let nextId = 0;
  return {
    params, state,
    add(kind, x, y, dryAt) {
      const id = nextId++;
      const values = {
        x, y, id, kind, seed: 1000 + id, ...sim.plantPlacement(1000 + id), owed: 0, dryAt,
        plant: sim.createPlant(speciesList[kind], 1000 + id, null),
      };
      for (const key of keys) plants[key].push(values[key]);
      state.count++;
    },
    step() {
      state.tick++;
      for (let i = 0; i < state.count; i++) {
        plants.owed[i] += dt;
        if (!sim.isDue(state, i, interval)) continue;
        const species = speciesList[plants.kind[i]];
        const supply = state.tick < plants.dryAt[i] ? 10 * species.roots.uptake : 0;
        const water = supply === 0 ? 0 : sim.demand(plants.plant[i], species, plants.owed[i]);
        sim.stepPlant(plants.plant[i], species, {
          map: state.light, own: scratch.plants.own, place: sim.placeOf(plants, i, params),
          water, supply, supplyOneMore: supply,
        }, plants.owed[i]);
        plants.owed[i] = 0;
      }
      const living = plants.plant.map(({ gone }) => !gone);
      for (const key of keys) plants[key] = plants[key].filter((_, i) => living[i]);
      state.count = plants.id.length;
    },
  };
};

/** Throws if a record of the field is not of a plant of the species and turn of its group. */
const assertGrouped = (api, field, { plants }, what) => {
  const slots = new Map(Array.from({ length: field.count }, (_, i) => [field.row[i], i]));
  const kinds = [['records', 'leafCount', api.LEAF_FLOATS, 19], ['stems', 'stemCount', api.STEM_RECORD_FLOATS, 15],
    ['flowers', 'flowerCount', api.FLOWER_RECORD_FLOATS, 15]];
  field.records.forEach(({ groups }, kind) => groups.forEach((group, g) => {
    for (const [key, counted, floats, rowAt] of kinds) {
      for (let k = 0; k < group[counted]; k++) {
        const i = slots.get(group[key][k * floats + rowAt]);
        assert.deepEqual([plants.kind[i], plants.id[i] % groups.length], [kind, g],
          `${what}: ${key} ${k} of group ${g}`);
      }
    }
  }));
};

test('in a mix the records of each species are those packed from nothing, in groups of its own, as plants come and go',
  async () => {
    const api = await load();
    const sim = await loadSim();
    const random = api.mulberry32(11);
    // Fade times apart, so that the clock of a plant shows whose it is.
    const speciesList = [['grass', 1], ['stock', 2]].map(([name, fadeS]) =>
      api.SPECIES[name].create({ ...api.SPECIES[name].defaults(), fade_s: fadeS }));
    const meadowOf = await handMixed(api, sim, speciesList);
    const { state, params } = meadowOf;
    const add = () => meadowOf.add(random() < 0.5 ? GRASS : STOCK, 1000 * random(), 1000 * random(),
      state.tick + (random() < 0.5 ? 60 + 600 * random() : Infinity));
    for (let k = 0; k < 24; k++) add();
    const field = api.createMeadowField(MAX_TEXTURE);
    const packInto = (target) => {
      api.syncMeadowField(target, state.plants, state.count, params.size_jitter);
      pack(api, sim, target, state, speciesList, params.dt, params.plant_scale);
    };
    const seen = { gone: [0, 0], moved: 0, takenOver: 0, stems: 0, flowers: 0 };
    let kindOfRow = new Map();
    for (let k = 0; k < 1800; k++) {
      const what = `step ${k}`;
      const { id: ids, kind: kinds } = state.plants;
      meadowOf.step();
      const now = new Set(state.plants.id);
      ids.forEach((id, i) => { if (!now.has(id)) seen.gone[kinds[i]]++; });
      seen.moved += state.plants.id.some((id, i) => ids[i] !== id);
      if (random() < 0.03) add();
      packInto(field);
      const whole = api.createMeadowField(MAX_TEXTURE);
      packInto(whole);
      assertGrouped(api, field, state, what);
      const [got, want] = [field, whole].map((f) => drawnParts(api, f, speciesList));
      assertAlike(got, want, what);
      const [gotLeaves, wantLeaves] = [field, whole].map((f) => drawnLeaves(api, f));
      const bare = (leaves) => leaves.map((leaf) => leaf.toSpliced(ROW, 1));
      for (const [id, leaves] of wantLeaves) {
        assertAlike(bare(gotLeaves.get(id)), bare(leaves), `${what}: leaves of plant ${id}`);
      }
      assert.deepEqual([field.leafCount, field.stemCount, field.flowerCount, field.heightMm],
        [whole.leafCount, whole.stemCount, whole.flowerCount, whole.heightMm], what);
      const organs = { leaves: 0, pieces: 0, flowers: 0 };
      const rows = new Map();
      state.plants.plant.forEach((plant, i) => {
        rows.set(field.row[i], [state.plants.id[i], state.plants.kind[i]]);
        if (plant.lastDt === 0) return;
        const { drawn = true } = speciesList[state.plants.kind[i]].organs.flower;
        for (const key of Object.keys(organs)) if (key !== 'flowers' || drawn) organs[key] += plant[key].length;
        const alpha = Math.min(1, state.plants.owed[i] / sim.engineIntervalS(params.dt));
        const fade = field.table.data[field.row[i] * api.PLANT_FLOATS + api.PLANT_CLOCK + 2];
        assertAlike(fade, (alpha - 1) * plant.lastDt / speciesList[state.plants.kind[i]].organs.leaf.fade_s,
          `${what}: fade clock of plant ${i}`);
      });
      assert.deepEqual([field.leafCount, field.stemCount, field.flowerCount],
        [organs.leaves, organs.pieces, organs.flowers], what);
      for (const [row, [id, kind]] of rows) {
        const before = kindOfRow.get(row);
        seen.takenOver += before !== undefined && before[0] !== id && before[1] !== kind;
      }
      kindOfRow = new Map([...kindOfRow, ...rows]);
      seen.stems = Math.max(seen.stems, field.stemCount);
      seen.flowers = Math.max(seen.flowers, field.flowerCount);
    }
    assert.ok(seen.gone.every((n) => n > 3) && seen.moved > 5 && seen.takenOver > 1 && seen.stems > 20 &&
      seen.flowers > 5, JSON.stringify(seen));
  });

test('new values of one species write its records anew and leave those of the other', async () => {
  const api = await load();
  const sim = await loadSim();
  const [grass, stock] = api.createSpeciesList(defaultsOf(api));
  const mixed = await handMixed(api, sim, [grass, stock]);
  const { state, params } = mixed;
  for (let k = 0; k < 24; k++) mixed.add(k % 2, 40 * k + 20, 500, Infinity);
  for (let k = 0; k < 300; k++) mixed.step();
  const field = api.createMeadowField(MAX_TEXTURE);
  /** By kind, how many groups a packing with `speciesList` writes. */
  const written = (speciesList) => {
    const before = field.records.map(({ groups }) => groups.map(({ version }) => version));
    api.syncMeadowField(field, state.plants, state.count, 0.2);
    pack(api, sim, field, state, speciesList, params.dt, 1);
    return field.records.map(({ groups }, k) => groups.filter(({ version }, g) => version !== before[k]?.[g]).length);
  };
  const interval = sim.engineInterval(params.dt);
  assert.ok(interval > 2);
  assert.deepEqual(written([grass, stock]), [interval, interval]);
  assert.deepEqual(written([grass, stock]), [0, 0]);
  const otherGrass = api.SPECIES.grass.create({ ...api.SPECIES.grass.defaults(), leaf_rise_mm: 20 });
  const otherStock = api.SPECIES.stock.create({ ...api.SPECIES.stock.defaults(), leaf_mm: 60 });
  const height = field.heightMm;
  assert.deepEqual(written([otherGrass, stock]), [interval, 0]);
  assert.deepEqual(written([otherGrass, otherStock]), [0, interval]);
  mixed.step();
  assert.deepEqual(written([otherGrass, stock]), [1, interval]);
  assert.deepEqual(written([grass, stock]), [interval, 0]);
  assert.equal(field.heightMm, height);
  const whole = api.createMeadowField(MAX_TEXTURE);
  api.syncMeadowField(whole, state.plants, state.count, 0.2);
  pack(api, sim, whole, state, [grass, stock], params.dt, 1);
  const [got, want] = [field, whole].map((f) => drawnParts(api, f, [grass, stock]));
  assertAlike(got, want, 'back to the first values');
  // A cleared field, as after a reset, has nothing of either.
  api.clearMeadowField(field);
  assert.deepEqual(written([grass, stock]), [interval, interval]);
});

/** An ear as the engine takes a flower, on a stalk far longer than any leaf, so that a height that counts it shows. */
const EAR = { kind: 'F', rank: 1, size: 1, azimuth: 0, splay: 0, turn: 0, stalk_m: 1, phase: 0.5 };

/** The grass with flowers that are not drawn, and with roots that use water, or a dried-out plant would never go. */
const earedGrass = (api, values) => {
  const grass = api.SPECIES.grass.create(values);
  const roots = { ...grass.roots, water: 0.02 * grass.roots.uptake };
  return addFlower({ ...grass, roots, seeds: { ...grass.seeds }, organs: { ...grass.organs } },
    { drawn: false, radius_m: 0.001 });
};

/** Puts an ear into the axil of the leaf before the plant's first bud. */
const placeEar = ({ buildAt }, plant) => {
  const place = plant.symbols.find(({ kind }) => kind === 'B');
  const { rank, azimuth } = place;
  buildAt(plant, [{ place, symbols: [{ ...EAR }, { kind: 'B', rank, azimuth }], cost: 1 }]);
};

/** How far above its base the leaf records of the plant in table row `row` of group `group` reach, model metres. */
const leafTopOf = (api, field, group, row, reference) => {
  let top = 0;
  for (let k = field.shown.first[row]; k < field.shown.first[row] + field.shown.count[row]; k++) {
    top = Math.max(top, api.leafTop(group.records, k * api.LEAF_FLOATS, reference));
  }
  return top;
};

test('in a mix of eared grass and stock the ears have no record, height or count, and the records are those packed '
  + 'from nothing, as plants die and slots move', async () => {
  const api = { ...await load(), ...await loadEngine() };
  const sim = await loadSim();
  const random = api.mulberry32(13);
  const speciesList = [earedGrass(api, api.SPECIES.grass.defaults()),
    api.SPECIES.stock.create(api.SPECIES.stock.defaults())];
  const meadowOf = await handMixed(api, sim, speciesList);
  const { state, params } = meadowOf;
  const add = () => {
    const kind = random() < 0.5 ? GRASS : STOCK;
    meadowOf.add(kind, 1000 * random(), 1000 * random(),
      state.tick + (random() < 0.5 ? 60 + 600 * random() : Infinity));
    if (kind === GRASS) placeEar(api, state.plants.plant[state.count - 1]);
  };
  for (let k = 0; k < 24; k++) add();
  const field = api.createMeadowField(MAX_TEXTURE);
  const packInto = (target) => {
    api.syncMeadowField(target, state.plants, state.count, params.size_jitter);
    pack(api, sim, target, state, speciesList, params.dt, params.plant_scale);
  };
  const seen = { gone: 0, moved: 0, ears: 0, flowers: 0 };
  for (let k = 0; k < 1800; k++) {
    const what = `step ${k}`;
    const { id: ids, kind: kinds } = state.plants;
    meadowOf.step();
    const now = new Set(state.plants.id);
    seen.gone += ids.filter((id, i) => kinds[i] === GRASS && !now.has(id)).length;
    seen.moved += state.plants.id.some((id, i) => ids[i] !== id);
    if (random() < 0.03) add();
    packInto(field);
    const whole = api.createMeadowField(MAX_TEXTURE);
    packInto(whole);
    const [got, want] = [field, whole].map((f) => drawnParts(api, f, speciesList));
    assertAlike(got, want, what);
    const [gotLeaves, wantLeaves] = [field, whole].map((f) => drawnLeaves(api, f));
    const bare = (leaves) => leaves.map((leaf) => leaf.toSpliced(ROW, 1));
    for (const [id, leaves] of wantLeaves) {
      assertAlike(bare(gotLeaves.get(id)), bare(leaves), `${what}: leaves of plant ${id}`);
    }
    assert.deepEqual([field.leafCount, field.flowerCount, field.heightMm],
      [whole.leafCount, whole.flowerCount, whole.heightMm], what);
    let stockFlowers = 0;
    state.plants.plant.forEach((plant, i) => {
      if (plant.lastDt === 0) return;
      if (state.plants.kind[i] === STOCK) {
        stockFlowers += plant.flowers.length;
        return;
      }
      seen.ears += plant.flowers.length;
      const { groups } = field.records[GRASS];
      const group = groups[state.plants.id[i] % groups.length];
      const row = field.row[i];
      assert.equal(got.get(state.plants.id[i]).flowers.length, 0, `${what}: flower records of grass ${i}`);
      assert.equal(field.shown.top[row], Math.fround(leafTopOf(api, field, group, row,
        speciesList[GRASS].organs.leaf.reference)), `${what}: height of grass ${i}`);
      // The cheaper path, of a species of leaves alone, keeps no age.
      assert.ok(Number.isNaN(field.shown.time[row]), `${what}: grass ${i} was packed as a plant with parts`);
    });
    assert.equal(field.flowerCount, stockFlowers, `${what}: flower count`);
    seen.flowers = Math.max(seen.flowers, field.flowerCount);
  }
  assert.ok(field.records[GRASS].groups.every(({ flowers, lifts }) => flowers.length + lifts.length === 0));
  assert.ok(seen.gone > 3 && seen.moved > 5 && seen.ears > 100 && seen.flowers > 5, JSON.stringify(seen));
});

test('the leaves of an eared plant have the same records as without ears', async () => {
  const api = { ...await load(), ...await loadEngine() };
  const symbols = [shootSymbol(0, [0, 0, 0], 0, 0), L(), { kind: 'B', rank: 1, azimuth: 0 }, L(0.6), L(0.8)];
  const [eared, bare] = [true, false].map((hasEar) => {
    const species = addFlower(fixedSpecies(symbols, { seedWater: 0.1 }), { drawn: false });
    const plant = api.createPlant(species, 5);
    if (hasEar) placeEar(api, plant);
    const bed = createBed(api, species);
    for (let k = 0; k < 12; k++) feed(api, plant, species, bed);
    const group = api.createGroup();
    api.appendRecords(group, plant, species, 0);
    return { plant, group };
  });
  assert.deepEqual([eared.plant.flowers.length, bare.plant.flowers.length], [1, 0]);
  assert.deepEqual([eared.group.leafCount, eared.group.flowerCount, bare.group.leafCount], [3, 0, 3]);
  assert.deepEqual(eared.group.records.subarray(0, 3 * api.LEAF_FLOATS),
    bare.group.records.subarray(0, 3 * api.LEAF_FLOATS));
});
