// Glade plants (public/worlds/glade/sim/plants.mjs, an ES module): the two draws, engine steps, removal and spawning.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSim, addPlant } = require('./helpers/glade-sim');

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
  const scratch = sim.createPlantScratch(state.grid, state.capacity);
  const add = (x, y, options) => addPlant(sim, state, species, x, y, options);
  const feed = () => sim.feed(state, params, species, scratch);
  const books = () => sim.totalWater(state.grid) + sim.totalPlantEnergy(state, species);
  /** E one plant of living size 1 pays per step. */
  const upkeep = species.organs.leaf.upkeep[0] * params.dt;
  return { sim, params, state, species, scratch, add, feed, books, upkeep };
};

const absorbOf = ({ species, params }) => species.absorb_max[0] * params.dt;
const near = (got, want, what, tolerance = 1e-12) =>
  assert.ok(Math.abs(got - want) <= tolerance, `${what}: ${got} != ${want}`);

/** An engine step no plant of these tests reaches, so that one feed is the two draws alone. */
const NO_ENGINE_STEP = { dt: 1 / 240 };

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

test('every upkeep is drawn before any plant grows, however hungry the oldest is', async () => {
  const t = await setup(NO_ENGINE_STEP);
  const { state, upkeep } = t;
  for (let k = 0; k < 3; k++) t.add(AT, AT);
  const { size, held, reserve } = state.plants;
  reserve.fill(0); // All three want far more than their upkeep.
  const need = upkeep * size[0];
  state.grid.density[0] = (upkeep * (size[0] + size[1] + size[2])) / AREA;
  t.feed();
  for (let i = 0; i < 3; i++) near(held[i], upkeep * size[i], `plant ${i} got its upkeep`);
  near(state.grid.density[0], 0, 'ground', 1e-9);

  // With a little more, only the oldest grows.
  const spare = need / 3;
  held.fill(0);
  state.grid.density[0] = (3 * need + spare) / AREA;
  t.feed();
  near(held[0], need + spare, 'oldest');
  near(held[1], need, 'second');
  near(held[2], need, 'third');
});

test('short of upkeep, the oldest are served first', async () => {
  const t = await setup(NO_ENGINE_STEP);
  const { state, upkeep } = t;
  for (let k = 0; k < 3; k++) t.add(AT, AT);
  const { size, held } = state.plants;
  state.grid.density[0] = (1.5 * upkeep * size[0]) / AREA;
  t.feed();
  near(held[0], upkeep * size[0], 'oldest');
  near(held[1], 0.5 * upkeep * size[1], 'second');
  near(held[2], 0, 'third');
});

test('a plant draws its upkeep and what fills its reserve, at most absorb_max in all; a dead one nothing', async () => {
  const t = await setup(NO_ENGINE_STEP);
  const { state, upkeep, species } = t;
  const absorb = absorbOf(t);
  for (let k = 0; k < 4; k++) t.add(100 * k + AT, AT);
  const { size, held, reserve } = state.plants;
  const [reserveMax] = species.reserve_max;
  reserve[0] = 0;
  reserve[1] = reserveMax;
  reserve[2] = reserveMax - absorb / 100;
  size[3] = 0; // dead
  state.grid.density.fill(1e6);
  t.feed();
  near(held[0], absorb, 'empty reserve');
  near(held[1], upkeep * size[1], 'full reserve');
  near(held[2], upkeep * size[2] + absorb / 100, 'nearly full reserve');
  assert.equal(held[3], 0);
  near(reserve[0], absorb - upkeep * size[0], 'estimate rises by the draw less the upkeep');
  near(reserve[1], reserveMax, 'estimate of the full plant');
});

test('upkeep above absorb_max is asked only up to it', async () => {
  const t = await setup({ ...NO_ENGINE_STEP, grass: { absorb_max: 0.01, upkeep: 3 } });
  t.add(AT, AT);
  const { held, reserve, size } = t.state.plants;
  assert.ok(t.upkeep * size[0] > absorbOf(t), 'the case must be one of dear upkeep');
  const before = reserve[0] = 0.05;
  t.state.grid.density.fill(1e6);
  t.feed();
  near(held[0], absorbOf(t), 'taken');
  near(reserve[0], Math.max(0, before + absorbOf(t) - t.upkeep * size[0]), 'estimate');
});

test('an engine step gets all that was held and the time owed, and the estimate is re-read from the plant', async () => {
  const t = await setup();
  const { state, sim, species } = t;
  t.add(AT, AT);
  const pool = state.plants;
  state.grid.density.fill(1e6);
  const before = sim.totalWater(state.grid);
  const energy = sim.plantEnergy(pool.plant[0], species)[0];
  let consumed = 0;
  for (let k = 0; k < 9; k++) consumed += t.feed();
  assert.equal(pool.plant[0].time, 0, 'id 0 has its turn at tick 10');
  assert.ok(pool.held[0] > 0);
  near(pool.owed[0], 9 * t.params.dt, 'owed');
  consumed += t.feed();
  near(pool.plant[0].time, 10 * t.params.dt, 'the step got the time owed');
  assert.equal(pool.held[0], 0);
  assert.equal(pool.owed[0], 0);
  assert.equal(pool.reserve[0], pool.plant[0].reserve[0]);
  assert.equal(pool.size[0], sim.livingSize(pool.plant[0]));
  near(sim.plantEnergy(pool.plant[0], species)[0] + consumed, energy + before - sim.totalWater(state.grid),
    'the held energy went into the plant', 1e-9);
});

test('on ground that pays half the upkeep, the older plant keeps every leaf while the younger loses its own', async () => {
  const t = await setup();
  const { state, sim, upkeep } = t;
  // Same seed, so both are the same plant, with the same upkeep.
  t.add(AT, AT, { seed: 5 });
  t.add(AT, AT, { seed: 5 });
  grow(t, 4);
  const { plant, size, reserve } = state.plants;
  const leaves = () => plant.map((p) => p.leaves.filter(sim.isAlive).length);
  const [oldLeaves, youngLeaves] = leaves();
  assert.ok(oldLeaves > 3 && youngLeaves === oldLeaves, `both grown alike: ${leaves()}`);
  const ids = () => Array.from(state.plants.id.subarray(0, state.count));
  for (let k = 0; k < 600 && state.count === 2; k++) {
    state.grid.density[0] = (upkeep * size[0]) / AREA;
    t.feed();
    assert.ok(state.grid.density[0] < 1e-9, 'the older plant takes it all');
    assert.ok(plant[0].leaves.every((leaf) => leaf.death === null && leaf.health === 1), `step ${k}`);
  }
  assert.deepEqual(ids(), [0], 'the younger plant starved and was removed');
  assert.ok(reserve[0] >= 0);
});

test('the energy books close through death and removal, held energy included', async () => {
  const t = await setup();
  const { state, books } = t;
  for (let k = 0; k < 30; k++) t.add(AT + 100 * (k % 5), AT + 100 * (k % 3));
  grow(t, 3);
  const initial = books();
  let supplied = 0;
  let consumed = 0;
  let diedHolding = 0;
  for (let k = 0; k < 900; k++) {
    // A trickle that pays a fraction of the upkeep, so plants draw up to their death.
    if (k % 3 === 0) {
      for (let c = 0; c < 100; c++) state.grid.density[c] += 0.0002 / AREA;
      supplied += 0.02;
    }
    const holding = state.plants.plant.map((plant, i) => !plant.dead && state.plants.held[i] > 0);
    const plants = state.plants.plant.slice();
    consumed += t.feed();
    diedHolding += plants.filter((plant, i) => holding[i] && plant.dead).length;
    near(books(), initial + supplied - consumed, `step ${k}`, 1e-9 * initial);
  }
  assert.ok(diedHolding > 0, 'some plant must die holding energy');
  assert.ok(state.count < 30, `plants must be removed (${state.count} left)`);
});

test('compaction moves every per-slot value with its plant and drops the references of the gone', async () => {
  const t = await setup(NO_ENGINE_STEP);
  const { state, sim, species, upkeep } = t;
  for (let k = 0; k < 4; k++) t.add(100 * k + AT, AT);
  const pool = state.plants;
  // Plants 0 and 2 starve to their last faded leaf.
  for (const i of [0, 2]) {
    for (let k = 0; k < 200 && !pool.plant[i].gone; k++) sim.stepPlant(pool.plant[i], species, [0], 0.1);
    assert.ok(pool.plant[i].gone);
  }
  for (let i = 0; i < 4; i++) {
    pool.held[i] = i + 1;
    pool.owed[i] = (i + 1) / 1000;
    pool.size[i] = (i + 1) / 10;
    pool.reserve[i] = species.reserve_max[0] * ((i + 1) / 5);
  }
  const survivors = [1, 3].map((i) => ({
    x: pool.x[i], y: pool.y[i], id: pool.id[i], seed: pool.seed[i], held: pool.held[i],
    owed: pool.owed[i] + t.params.dt, size: pool.size[i], reserve: Math.max(0, pool.reserve[i] - upkeep * pool.size[i]),
    plant: pool.plant[i],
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

test('a new plant is paid for by its cell with grass.seed_energy and starts with nothing held or owed', async () => {
  const { sim, params, state, species, scratch } = await setup({ lambda_max: 5000, grass: { seed_energy: 0.03 } });
  state.grid.density.fill(1e6);
  // A used slot must not hand on its values.
  state.plants.held.fill(9);
  state.plants.owed.fill(9);
  const before = sim.totalWater(state.grid);
  assert.ok(sim.spawn(state, params, species, scratch) > 3);
  near(before - sim.totalWater(state.grid), 0.03 * state.count, 'ground paid', 1e-9);
  near(sim.totalPlantEnergy(state, species), 0.03 * state.count, 'plants hold it', 1e-12);
  const pool = state.plants;
  assert.equal(pool.plant.length, state.count);
  for (let i = 0; i < state.count; i++) {
    assert.equal(pool.held[i], 0);
    assert.equal(pool.owed[i], 0);
    assert.equal(pool.size[i], sim.livingSize(pool.plant[i]));
    assert.equal(pool.reserve[i], pool.plant[i].reserve[0]);
  }
});

test('a cell that cannot pay seed_energy does not spawn and keeps its water', async () => {
  const { sim, params, state, species, scratch } = await setup({ lambda_max: 5000 });
  // Beyond validation on purpose: the cell is above water_spawn_min but holds less than one seed.
  params.grass.seed_energy = 1;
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
  // The next call regrows the bucket index to the capacity it starts with and must see every plant in its bucket.
  const capacity = state.capacity;
  const seen = new Uint8Array(state.count);
  sim.spawn(state, params, species, scratch);
  assert.ok(scratch.cellItems.length >= capacity);
  for (let c = 0; c < state.grid.density.length; c++) {
    for (let k = scratch.cellStart[c]; k < scratch.cellStart[c + 1]; k++) {
      const i = scratch.cellItems[k];
      if (i >= seen.length) continue; // spawned by the last call, after the buckets were built
      assert.equal(sim.cellOf(state.grid, state.plants.x[i], state.plants.y[i]), c);
      seen[i]++;
    }
  }
  assert.ok(seen.every((v) => v === 1));
  // feed regrows its own scratch.
  t.feed();
  assert.equal(scratch.upkeepDrawn.length, state.capacity);
});

test('spawn throws when the scratch was built for another grid', async () => {
  const { sim, params, state, species } = await setup();
  const other = await setup({}, ARENA);
  assert.throws(() => sim.spawn(state, params, species, sim.createPlantScratch(other.state.grid, 16)),
    /createPlantScratch/);
  // Same cell count (100), different shape.
  const wide = await setup({}, { x: [0, 1000], y: [0, 250], z: [0, 2500] });
  assert.equal(wide.state.grid.density.length, state.grid.density.length);
  assert.throws(() => sim.spawn(state, params, species, sim.createPlantScratch(wide.state.grid, 16)),
    /20x5 grid but the grid is 10x10/);
});

/** Placement and main-shoot azimuth of the plants of seeds 0 to n - 1, as appendPlant and the engine make them. */
const placements = async (n) => {
  const sim = await loadSim();
  const species = sim.createGrass(sim.defaultParams().grass);
  return Array.from({ length: n }, (_, seed) => ({
    ...sim.plantPlacement(seed),
    azimuth: sim.createPlant(species, seed, [0.02]).shoots[0].symbol.azimuth,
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

test('the placement draws stay below their open ends as Float32, also at the largest draw', () => {
  const largest = (2 ** 24 - 1) / 2 ** 24;
  assert.ok(Math.fround(largest * 2 * Math.PI) < 2 * Math.PI);
  assert.ok(Math.fround(2 * largest - 1) < 1);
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
  for (let k = 0; k < 6; k++) sim.appendPlant(state, species, 100 * k + 50, 50, 500 + k, 0.02);
  const expected = () => Array.from({ length: state.count }, (_, i) => {
    const { rotation, sizeUnit } = sim.plantPlacement(state.plants.seed[i]);
    return [state.plants.id[i], state.plants.seed[i], Math.fround(rotation), Math.fround(sizeUnit)];
  });
  const actual = () => Array.from({ length: state.count }, (_, i) => (
    [state.plants.id[i], state.plants.seed[i], state.plants.rotation[i], state.plants.sizeUnit[i]]));
  assert.deepEqual(actual(), expected());

  state.plants.plant[2].gone = true;
  state.plants.plant[3].gone = true;
  sim.feed(state, sim.defaultParams(), species, sim.createPlantScratch(state.grid, state.capacity));
  assert.deepEqual([...state.plants.id.subarray(0, state.count)], [0, 1, 4, 5]);
  assert.deepEqual(actual(), expected());

  const capacity = state.capacity;
  sim.ensureCapacity(state, capacity + 1);
  assert.ok(state.capacity > capacity);
  assert.deepEqual(actual(), expected());
});
