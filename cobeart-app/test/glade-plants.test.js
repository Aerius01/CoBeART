// Glade plants (public/worlds/glade/sim/plants.mjs, an ES module): the two draws, engine steps, removal and spawning.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSim, addPlant, follow } = require('./helpers/glade-sim');

const ARENA = { x: [-3000, 3000], y: [-3000, 3000], z: [0, 2500] };
/** 10 x 10 cells at the default h = 50 mm. */
const SMALL = { x: [0, 500], y: [0, 500], z: [0, 2500] };
/** Cell area in m². */
const AREA = 0.05 * 0.05;
/** The centre of cell 0, where all the bilinear weight falls on that cell. */
const AT = 25;

/**
 * @param {object} [overrides] params, with `grass` merged into the walking grass values
 * @param {object} [arena]
 */
const setup = async ({ grass = {}, ...overrides } = {}, arena = SMALL) => {
  const sim = await loadSim();
  const params = { ...sim.defaultParams(), ...overrides, grass: { ...sim.defaultParams().grass, ...grass } };
  const state = sim.createState(params, arena);
  const species = sim.createGrass(params.grass);
  const scratch = sim.createPlantScratch(state);
  const add = (x, y, options) => addPlant(sim, state, species, x, y, options);
  const feed = () => sim.feed(state, params, species, scratch);
  /** Water a plant's leaves are expected to need per step. */
  const needOf = (i) => state.plants.need[i] * params.dt;
  return { sim, params, state, species, scratch, add, feed, needOf };
};

/** Water one root unit, a plant's at the start, takes per step. */
const absorbOf = ({ species, params }) => species.roots.uptake * params.dt;
const near = (got, want, what, tolerance = 1e-12) =>
  assert.ok(Math.abs(got - want) <= tolerance, `${what}: ${got} != ${want}`);

/** An engine step no plant of these tests reaches, so that one feed is the two draws alone. */
const NO_ENGINE_STEP = { dt: 1 / 240 };

/** Steps plant `i` of `t` without water until it is gone. */
const dry = ({ sim, state, params, species, scratch }, i) => {
  const around = {
    map: state.light, own: scratch.own, place: sim.placeOf(state.plants, i, params), water: 0, supply: 0,
    supplyOneMore: 0,
  };
  const plant = state.plants.plant[i];
  for (let k = 0; k < 500 && !plant.gone; k++) sim.stepPlant(plant, species, around, 0.1);
};

/** Grows the plants of `t` on rich ground for `seconds`, then empties the ground. */
const grow = (t, seconds) => {
  t.state.grid.density.fill(1e6);
  for (let k = 0; k < seconds / t.params.dt; k++) t.feed();
  t.state.grid.density.fill(0);
};

test('a plant takes an engine step six times a second, rounded to whole simulation steps', async () => {
  const { engineInterval } = await loadSim();
  assert.deepEqual([1 / 60, 1 / 240, 1 / 30, 1 / 15, 0.4].map(engineInterval), [10, 40, 5, 3, 1]);
});

test('drawAt takes the weighted shares; a short cell is not made up by the others', async () => {
  const { sim, state } = await setup();
  const g = state.grid;
  g.density.fill(100);
  // (50, 25): halfway between the centres of cells 0 and 1 on row 0, weight 0.5 each.
  near(sim.drawAt(g, 50, 25, 0.1, sim.createBilinear()), 0.1, 'taken');
  near(g.density[0], 100 - 0.05 / AREA, 'cell 0', 1e-9);
  g.density[1] = 0.01 / AREA;
  near(sim.drawAt(g, 50, 25, 0.1, sim.createBilinear()), 0.06, 'taken from a short cell');
  assert.equal(g.density[1], 0);
});

test('every need is drawn before any reserve is filled, however dry the oldest is', async () => {
  const t = await setup(NO_ENGINE_STEP);
  const { state } = t;
  for (let k = 0; k < 3; k++) t.add(AT, AT);
  const { held, water } = state.plants;
  water.fill(0); // All three want far more than they need now.
  const need = t.needOf(0);
  state.grid.density[0] = (3 * need) / AREA;
  t.feed();
  for (let i = 0; i < 3; i++) near(held[i], need, `plant ${i} got its need`);
  near(state.grid.density[0], 0, 'ground', 1e-9);

  // With a little more, only the oldest fills its reserve.
  const spare = need / 3;
  held.fill(0);
  state.grid.density[0] = (3 * need + spare) / AREA;
  t.feed();
  near(held[0], need + spare, 'oldest');
  near(held[1], need, 'second');
  near(held[2], need, 'third');
});

test('short of water, the oldest are served first', async () => {
  const t = await setup(NO_ENGINE_STEP);
  const { state } = t;
  for (let k = 0; k < 3; k++) t.add(AT, AT);
  const { held } = state.plants;
  state.grid.density[0] = (1.5 * t.needOf(0)) / AREA;
  t.feed();
  near(held[0], t.needOf(0), 'oldest');
  near(held[1], 0.5 * t.needOf(1), 'second');
  near(held[2], 0, 'third');
});

test('a plant draws its need and what fills its reserve, at most its uptake in all; a dead one nothing', async () => {
  const t = await setup(NO_ENGINE_STEP);
  const { state, species } = t;
  const absorb = absorbOf(t);
  for (let k = 0; k < 4; k++) t.add(100 * k + AT, AT);
  const { held, water, alive } = state.plants;
  const reserveMax = species.water.reserve_max;
  water[0] = 0;
  water[1] = reserveMax;
  water[2] = reserveMax - absorb / 100;
  alive[3] = 0;
  state.grid.density.fill(1e6);
  t.feed();
  near(held[0], absorb, 'empty reserve');
  near(held[1], t.needOf(1), 'full reserve');
  near(held[2], t.needOf(2) + absorb / 100, 'nearly full reserve');
  assert.equal(held[3], 0);
  // What is held counts as reserve, less what the leaves have used of it since.
  t.feed();
  near(held[1], 2 * t.needOf(1), 'full reserve, second step');
  near(held[2], 2 * t.needOf(2) + absorb / 100, 'filled reserve, second step');
});

test('a plant that starved draws nothing from ground that is wet again', async () => {
  const t = await setup();
  const { state } = t;
  t.add(AT, AT);
  grow(t, 2);
  const [plant] = state.plants.plant;
  for (let k = 0; k < 6000 && !plant.dead; k++) t.feed();
  assert.ok(plant.dead && !plant.gone);
  assert.equal(state.plants.alive[0], 0);
  state.grid.density.fill(1e6);
  for (let k = 0; k < 20; k++) {
    t.feed();
    assert.equal(state.plants.held[0], 0);
  }
  assert.ok(state.count === 1 && state.grid.density.every((d) => d === 1e6));
});

test('a need above the uptake is asked only up to it', async () => {
  const t = await setup({ ...NO_ENGINE_STEP, grass: { root_uptake: 0.01 } });
  t.add(AT, AT);
  const { held, need } = t.state.plants;
  need[0] = 1;
  t.state.grid.density.fill(1e6);
  t.feed();
  near(held[0], absorbOf(t), 'taken');
});

test('a plant of several units draws their uptake, from the cells around it and those its units reach', async () => {
  const t = await setup(NO_ENGINE_STEP);
  const { sim, state, species } = t;
  // Off the centre of a cell, so that the first unit draws from four.
  t.add(240, 260);
  const pool = state.plants;
  Object.assign(pool.plant[0], { units: 4, rootEnergy: 4 });
  pool.units[0] = 4;
  const { cells, near: reached } = sim.findReach(state.grid, 240, 260, species.roots.reach_mm, 4);
  const bil = sim.createBilinear();
  sim.bilinear(state.grid, 240, 260, bil);
  const expected = new Set([...bil.index, ...cells.subarray(0, reached)]);
  assert.ok(cells.some((c) => !expected.has(c)), 'one unit more would reach further');
  /** Feeds from full ground with the plant's `need` and nothing stored; returns the cells that changed. */
  const drawn = (need) => {
    pool.need[0] = need;
    pool.water[0] = 0;
    pool.held[0] = 0;
    pool.owed[0] = 0;
    state.grid.density.fill(1e6);
    t.feed();
    return new Set(Array.from(state.grid.density.keys()).filter((c) => state.grid.density[c] !== 1e6));
  };
  const most = 4 * absorbOf(t);
  assert.deepEqual(drawn(0), expected, 'for the reserve');
  near(pool.held[0], Math.min(most, species.water.reserve_max), 'held for the reserve');
  assert.deepEqual(drawn(100), expected, 'for the need');
  near(pool.held[0], most, 'held for the need');
});

test('an engine step gets all that was held and the time owed, and the pool is re-read from the plant', async () => {
  const t = await setup();
  const { state, sim } = t;
  t.add(AT, AT);
  const pool = state.plants;
  state.grid.density.fill(1e6);
  const before = sim.totalWater(state.grid);
  const start = pool.plant[0].water;
  let used = 0;
  for (let k = 0; k < 9; k++) used += t.feed().waterUsed;
  assert.equal(pool.plant[0].time, 0, 'id 0 has its turn at tick 10');
  assert.ok(pool.held[0] > 0);
  near(pool.owed[0], 9 * t.params.dt, 'owed');
  used += t.feed().waterUsed;
  near(pool.plant[0].time, 10 * t.params.dt, 'the step got the time owed');
  assert.deepEqual([pool.held[0], pool.owed[0]], [0, 0]);
  assert.deepEqual([pool.water[0], pool.need[0], pool.alive[0]], [pool.plant[0].water, pool.plant[0].need, 1]);
  near(pool.plant[0].water + used, start + before - sim.totalWater(state.grid), 'the held water went into the plant',
    1e-9);
});

test('the supply is the uptake of the units, or what lies in the cells they reach over the horizon', async () => {
  const t = await setup({ grass: { horizon_s: 5, root_uptake: 0.1, root_reach_mm: 56 } });
  const { sim, state, species } = t;
  const { horizon_s: horizon } = species.decisions;
  t.add(225, 225);
  const supply = () => sim.supplyOf(state, 0, species);
  state.grid.density.fill(1e6);
  assert.deepEqual(supply(), { supply: 0.1, supplyOneMore: 0.2 });
  state.grid.density.fill(0);
  assert.deepEqual(supply(), { supply: 0, supplyOneMore: 0 });
  // The plant stands on the centre of cell 44. One unit reaches its 4 neighbours at 50 mm, two units, 79 mm, also the
  // 4 diagonal ones at 71 mm.
  state.grid.density[44] = 40;
  state.grid.density[45] = 20;
  state.grid.density[55] = 80;
  state.grid.density[46] = 1e6;
  near(supply().supply, (60 * AREA) / horizon, 'one unit');
  near(supply().supplyOneMore, (140 * AREA) / horizon, 'one more');
  state.plants.alive[0] = 0;
  assert.deepEqual(supply(), { supply: 0, supplyOneMore: 0 });
});

test('on ground that pays one of two plants, the older misses nothing while the younger starves', async () => {
  // Roots that reach no further than their own cell, so that both plants draw from cell 0 alone.
  const t = await setup({ grass: { root_reach_mm: 0 } });
  const { state } = t;
  // Same seed, so both are the same plant with the same need.
  t.add(AT, AT, { seed: 5 });
  t.add(AT, AT, { seed: 5 });
  grow(t, 4);
  const { plant } = state.plants;
  for (const each of plant) assert.ok(t.sim.livingSize(each) > 2);
  for (let k = 0; k < 1200 && state.count === 2; k++) {
    state.grid.density[0] = Math.min(t.needOf(0), state.plants.units[0] * absorbOf(t)) / AREA;
    t.feed();
    assert.ok(state.grid.density[0] < 1e-9, 'the older plant takes it all');
    // It drops leaves, as nothing is left over to grow on, but none of its leaves goes short.
    assert.ok(plant[0].leaves.every((leaf) => leaf.dropped > 0 || leaf.health === 1), `step ${k}`);
  }
  assert.deepEqual(Array.from(state.plants.id.subarray(0, state.count)), [0], 'the younger plant starved');
});

test('both books close through death and removal, held water included, and no shade stays', async () => {
  const t = await setup();
  const { state, sim } = t;
  for (let k = 0; k < 30; k++) t.add(AT + 100 * (k % 5), AT + 100 * (k % 3));
  grow(t, 3);
  const books = follow(sim, state);
  let diedHolding = 0;
  for (let k = 0; k < 1800; k++) {
    // A trickle that pays a fraction of the need, so plants draw up to their death; then nothing.
    const supplied = k % 3 === 0 && k < 900 ? 0.02 : 0;
    for (let c = 0; c < 100; c++) state.grid.density[c] += supplied / 100 / AREA;
    const holding = state.plants.plant.map((plant, i) => !plant.dead && state.plants.held[i] > 0);
    const plants = state.plants.plant.slice();
    const stats = t.feed();
    diedHolding += plants.filter((plant, i) => holding[i] && plant.dead).length;
    books.check({ waterDeposited: supplied, waterDecayed: 0, energySeeded: 0, ...stats }, `step ${k}`);
  }
  assert.ok(diedHolding > 0, 'some plant must die holding water');
  assert.equal(state.count, 0);
  assert.ok(state.light.shade.every((a) => a === 0), 'shade is left');
});

test('the light map places a plant where, turned as and as large as the renderer draws it', async () => {
  const { sim, state, params, species } = await setup({ plant_scale: 1.3, size_jitter: 0.3 });
  const { createGrassField, packLeaves, syncGrassField } = await import('../public/worlds/glade/render/field.mjs');
  const { PLANT_FLOATS } = await import('../public/worlds/glade/render/organ/leaf-layout.mjs');
  for (let k = 0; k < 5; k++) sim.appendPlant(state, species, 90 * k + 30, 80 * k + 40, 500 + k);
  const field = createGrassField(4096);
  syncGrassField(field, state.plants, state.count, params.size_jitter);
  packLeaves(field, state.plants, species, sim.engineIntervalS(params.dt), params.plant_scale);
  for (let i = 0; i < state.count; i++) {
    const [x, y, rotation, mm] = field.table.data.subarray(i * PLANT_FLOATS);
    const place = sim.placeOf(state.plants, i, params);
    assert.ok(rotation > 0.01 && Math.abs(mm - 1300) > 1, `plant ${i} is turned by ${rotation}, ${mm} mm per m`);
    assert.deepEqual([place.x, place.y, place.rotation], [x, y, rotation]);
    near(place.mmPerModelMetre, mm, `size of plant ${i}`, 1e-3);
  }
});

test('extinction is live: the light map takes it from the species', async () => {
  const t = await setup();
  t.add(AT, AT);
  t.sim.feed(t.state, t.params, t.sim.createGrass({ ...t.params.grass, extinction: 0.35 }), t.scratch);
  assert.equal(t.state.light.extinction, 0.35);
});

test('compaction moves every per-slot value with its plant and drops the references of the gone', async () => {
  const t = await setup(NO_ENGINE_STEP);
  const { state, sim, species } = t;
  for (let k = 0; k < 4; k++) t.add(100 * k + AT, AT);
  const pool = state.plants;
  // Plants 0 and 2 starve to their last faded leaf.
  for (const i of [0, 2]) {
    dry(t, i);
    assert.ok(pool.plant[i].gone);
  }
  for (let i = 0; i < 4; i++) {
    pool.held[i] = i + 1;
    pool.owed[i] = (i + 1) / 1000;
    pool.water[i] = species.water.reserve_max * ((i + 1) / 5);
    pool.need[i] = 0;
  }
  const survivors = [1, 3].map((i) => ({
    x: pool.x[i], y: pool.y[i], id: pool.id[i], seed: pool.seed[i], held: pool.held[i],
    owed: pool.owed[i] + t.params.dt, water: pool.water[i], need: pool.need[i], alive: pool.alive[i],
    rotation: pool.rotation[i], sizeUnit: pool.sizeUnit[i], plant: pool.plant[i],
  }));
  t.feed();
  assert.equal(state.count, 2);
  assert.equal(pool.plant.length, 2);
  survivors.forEach(({ plant, ...values }, i) => {
    assert.equal(pool.plant[i], plant);
    for (const [key, value] of Object.entries(values)) near(pool[key][i], value, `${key} of survivor ${i}`);
  });
});

test('every plant steps at least every engine interval, spread over the ticks, also after dt changes', async () => {
  const t = await setup();
  const { state, sim, species } = t;
  const n = 120;
  for (let k = 0; k < n; k++) t.add(AT, AT);
  state.grid.density.fill(1e6);
  const times = new Array(n).fill(0);
  const last = new Array(n).fill(0);
  let tick = 0;
  let elapsed = 0;
  for (const dt of [1 / 60, 1 / 240, 1 / 30]) {
    const params = { ...t.params, dt };
    const interval = sim.engineInterval(dt);
    last.fill(tick);
    for (let k = 0; k < 3 * interval; k++) {
      sim.feed(state, params, species, t.scratch);
      tick++;
      elapsed += dt;
      assert.equal(state.count, n);
      state.plants.plant.forEach((plant, i) => {
        near(plant.time + state.plants.owed[i], elapsed, `time stepped and owed of plant ${i} at tick ${tick}`, 1e-9);
      });
      let stepped = 0;
      state.plants.plant.forEach((plant, i) => {
        if (plant.time === times[i]) return;
        assert.ok(tick - last[i] <= interval, `plant ${i} waited ${tick - last[i]} of ${interval} steps at dt ${dt}`);
        times[i] = plant.time;
        last[i] = tick;
        stepped++;
      });
      assert.equal(stepped, n / interval, `plants stepped in one tick at dt ${dt}`);
    }
    assert.ok(last.every((at) => tick - at < interval), `all plants had a turn at dt ${dt}`);
  }
});

/** Spawns over `steps` steps with every cell refilled to `rho` and the pool emptied each step. */
const spawnCount = async (rho, steps, overrides) => {
  const { sim, params, state, species, scratch } = await setup({ min_spacing_mm: 0, ...overrides }, ARENA);
  let total = 0;
  for (let k = 0; k < steps; k++) {
    state.grid.density.fill(rho);
    state.count = 0;
    state.plants.plant.length = 0;
    total += sim.spawn(state, params, species, scratch);
  }
  return { total, params, cells: state.grid.density.length };
};

const assertPoisson = (observed, trials, lambda, params) => {
  const p = 1 - Math.exp(-lambda * AREA * params.dt);
  const mean = trials * p;
  const sd = Math.sqrt(trials * p * (1 - p));
  assert.ok(Math.abs(observed - mean) < 4 * sd, `observed ${observed}, expected ${mean.toFixed(1)} ± ${sd.toFixed(1)}`);
};

test('spawn rate matches lambda_max at and above water_cap, and the linear ramp halfway', async () => {
  const atCap = await spawnCount(1e6, 30);
  assertPoisson(atCap.total, 30 * atCap.cells, atCap.params.lambda_max, atCap.params);
  const { params } = await setup();
  const mid = await spawnCount((params.water_spawn_min + params.water_cap) / 2, 60);
  assertPoisson(mid.total, 60 * mid.cells, params.lambda_max / 2, mid.params);
});

test('cells at or below water_spawn_min neither spawn nor draw from the RNG', async () => {
  const { sim, params, state, species, scratch } = await setup();
  state.grid.density.fill(params.water_spawn_min);
  const rng = Array.from(state.rng);
  assert.equal(sim.spawn(state, params, species, scratch), 0);
  assert.deepEqual(Array.from(state.rng), rng);
});

test('a new plant is paid for by its cell with grass.seed_water and starts with nothing held or owed', async () => {
  const { sim, params, state, species, scratch } = await setup({ lambda_max: 5000, grass: { seed_water: 0.03 } });
  state.grid.density.fill(1e6);
  // A used slot must not hand on its values.
  state.plants.held.fill(9);
  state.plants.owed.fill(9);
  const before = sim.totalWater(state.grid);
  assert.ok(sim.spawn(state, params, species, scratch) > 3);
  near(before - sim.totalWater(state.grid), 0.03 * state.count, 'ground paid', 1e-9);
  near(sim.totalPlantWater(state), 0.03 * state.count, 'plants hold it', 1e-12);
  const firstLeaf = sim.livingSize(state.plants.plant[0]);
  near(sim.totalPlantEnergy(state), (3 + firstLeaf) * state.count, 'first leaf, first root unit and store', 1e-9);
  const pool = state.plants;
  assert.equal(pool.plant.length, state.count);
  for (let i = 0; i < state.count; i++) {
    assert.equal(pool.held[i], 0);
    assert.equal(pool.owed[i], 0);
    assert.deepEqual([pool.water[i], pool.need[i], pool.alive[i]], [pool.plant[i].water, pool.plant[i].need, 1]);
  }
});

test('a cell that cannot pay seed_water does not spawn and keeps its water', async () => {
  const { sim, params, state, species, scratch } = await setup({ lambda_max: 5000 });
  // Beyond validation on purpose: the cell is above water_spawn_min but holds less than one seedling's water.
  species.seedling.water = 1;
  state.grid.density.fill(300); // 0.75 water per cell
  for (let k = 0; k < 30; k++) assert.equal(sim.spawn(state, params, species, scratch), 0);
  assert.ok(state.grid.density.every((d) => d === 300));
});

const assertSpacing = (state, spacing) => {
  const { x, y } = state.plants;
  for (let i = 0; i < state.count; i++) {
    for (let j = i + 1; j < state.count; j++) {
      const d = Math.hypot(x[i] - x[j], y[i] - y[j]);
      assert.ok(d >= spacing, `plants ${i} and ${j} are ${d} mm apart, below ${spacing}`);
    }
  }
};

test('spacing is never violated, including between plants spawned in the same step', async () => {
  for (const [spacing, arena, min] of [[50, SMALL, 10], [175, ARENA, 100]]) {
    const t = await setup({ lambda_max: 5000, min_spacing_mm: spacing }, arena);
    t.state.grid.density.fill(1e6);
    t.params.lambda_max = 1e6; // past validation: every cell hits in one step, so only same-step spawns can clash
    assert.ok(t.sim.spawn(t.state, t.params, t.species, t.scratch) > min);
    assertSpacing(t.state, spacing);
  }

  const { sim, params, state, species, scratch } = await setup({ lambda_max: 5000, min_spacing_mm: 15 });
  state.grid.density.fill(1e6);
  for (let k = 0; k < 300; k++) sim.spawn(state, params, species, scratch);
  assert.ok(state.count > 300, `only ${state.count} plants`);
  assertSpacing(state, params.min_spacing_mm);
  for (let i = 0; i < state.count; i++) assert.equal(state.plants.id[i], i);
});

test('pool growth past INITIAL_CAPACITY during spawn keeps every plant and the scratch in sync', async () => {
  const t = await setup({ lambda_max: 5000, min_spacing_mm: 0 }, ARENA);
  const { sim, params, state, species, scratch } = t;
  state.grid.density.fill(1e6);
  let spawned = 0;
  for (let k = 0; k < 3; k++) spawned += sim.spawn(state, params, species, scratch);
  assert.ok(state.count > sim.INITIAL_CAPACITY, `count ${state.count}`);
  assert.equal(state.count, spawned);
  assert.equal(state.plants.plant.length, spawned);
  assert.ok(state.capacity >= state.count);
  for (let i = 0; i < state.count; i++) assert.equal(state.plants.id[i], i);
  // The next call builds the index anew, extends it, and must have every plant once in its cell.
  sim.spawn(state, params, species, scratch);
  assert.ok(state.count > spawned);
  const seen = new Uint8Array(state.count);
  for (let c = 0; c < state.grid.density.length; c++) {
    for (let i = scratch.first[c]; i >= 0; i = scratch.next[i]) {
      assert.equal(sim.cellOf(state.grid, state.plants.x[i], state.plants.y[i]), c);
      seen[i]++;
    }
  }
  assert.ok(seen.every((v) => v === 1));
});

test('spawn throws when the scratch was built for another grid', async () => {
  const { sim, params, state, species } = await setup();
  const other = await setup({}, ARENA);
  assert.throws(() => sim.spawn(state, params, species, sim.createPlantScratch(other.state)),
    /createPlantScratch/);
  // Same cell count (100), different shape.
  const wide = await setup({}, { x: [0, 1000], y: [0, 250], z: [0, 2500] });
  assert.equal(wide.state.grid.density.length, state.grid.density.length);
  assert.throws(() => sim.spawn(state, params, species, sim.createPlantScratch(wide.state)),
    /20x5 grid but the grid is 10x10/);
});

/** Placement and main-shoot azimuth of the plants of seeds 0 to n - 1, as appendPlant and the engine make them. */
const placements = async (n) => {
  const sim = await loadSim();
  const species = sim.createGrass(sim.defaultParams().grass);
  return Array.from({ length: n }, (_, seed) => ({
    ...sim.plantPlacement(seed),
    azimuth: sim.createPlant(species, seed).shoots[0].symbol.azimuth,
  }));
};

/** Length of the mean unit vector of `angles`: near 0 for uniform angles, 1 when they are all equal. */
const resultant = (angles) => Math.hypot(angles.reduce((s, a) => s + Math.cos(a), 0),
  angles.reduce((s, a) => s + Math.sin(a), 0)) / angles.length;

test('equal seeds give equal rotation and size, spread uniformly over their ranges', async () => {
  const { plantPlacement } = await loadSim();
  const n = 20000;
  const all = Array.from({ length: n }, (_, seed) => plantPlacement(seed));
  assert.deepEqual(all.slice(0, 100), Array.from({ length: 100 }, (_, seed) => plantPlacement(seed)));
  for (const [key, low, high] of [['rotation', 0, 2 * Math.PI], ['sizeUnit', -1, 1]]) {
    const bins = new Array(10).fill(0);
    let sum = 0;
    for (const placement of all) {
      const value = Math.fround(placement[key]);
      assert.ok(value >= low && value < high, `${key} ${value}`);
      bins[Math.floor(((value - low) / (high - low)) * bins.length)]++;
      sum += value;
    }
    near(sum / n, (low + high) / 2, `mean ${key}`, 0.01 * (high - low));
    for (const count of bins) near(count, n / bins.length, `histogram of ${key}`, 0.1 * n / bins.length);
  }
});

test('the placement draws stay below their open ends as Float32, also at the largest draw', async () => {
  const { placementFromDraws } = await loadSim();
  // What nextFloat returns for the largest uint32.
  const largest = (2 ** 32 - 1) / 2 ** 32;
  const { rotation, sizeUnit } = placementFromDraws(largest, largest);
  assert.ok(Math.fround(rotation) < 2 * Math.PI, `rotation ${rotation}`);
  assert.ok(Math.fround(sizeUnit) < 1, `sizeUnit ${sizeUnit}`);
});

test('rotation and size are uncorrelated with the azimuth of the main shoot', async () => {
  const all = await placements(4000);
  assert.ok(resultant(all.map((p) => p.rotation - p.azimuth)) < 0.05);
  assert.ok(resultant(all.map((p) => p.rotation + p.azimuth)) < 0.05);
  assert.ok(resultant(all.map((p) => Math.PI * p.sizeUnit - p.azimuth)) < 0.05);
  assert.ok(resultant(all.map((p) => Math.PI * p.sizeUnit + p.azimuth)) < 0.05);
});

test('rotation and size stay with their plant through removal in the middle and growth of the pool', async () => {
  const { sim, state, species } = await setup();
  for (let k = 0; k < 6; k++) sim.appendPlant(state, species, 100 * k + 50, 50, 500 + k);
  const expected = () => Array.from({ length: state.count }, (_, i) => {
    const { rotation, sizeUnit } = sim.plantPlacement(state.plants.seed[i]);
    return [state.plants.id[i], state.plants.seed[i], Math.fround(rotation), Math.fround(sizeUnit)];
  });
  const actual = () => Array.from({ length: state.count }, (_, i) => (
    [state.plants.id[i], state.plants.seed[i], state.plants.rotation[i], state.plants.sizeUnit[i]]));
  assert.deepEqual(actual(), expected());

  state.plants.plant[2].gone = true;
  state.plants.plant[3].gone = true;
  sim.feed(state, sim.defaultParams(), species, sim.createPlantScratch(state));
  assert.deepEqual([...state.plants.id.subarray(0, state.count)], [0, 1, 4, 5]);
  assert.deepEqual(actual(), expected());

  const capacity = state.capacity;
  sim.ensureCapacity(state, capacity + 1);
  assert.ok(state.capacity > capacity);
  assert.deepEqual(actual(), expected());
});
