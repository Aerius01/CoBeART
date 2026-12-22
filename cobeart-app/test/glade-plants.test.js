// Glade plants (public/worlds/glade/sim/plants.mjs, an ES module): upkeep, growth, decline, death and spawning.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const ARENA = { x: [-3000, 3000], y: [-3000, 3000], z: [0, 2500] };
/** 10 x 10 cells at the default h = 50 mm. */
const SMALL = { x: [0, 500], y: [0, 500], z: [0, 2500] };

const loadPlants = () => import('../public/worlds/glade/sim/plants.mjs');
const loadState = () => import('../public/worlds/glade/sim/state.mjs');
const loadParams = () => import('../public/worlds/glade/params.mjs');

const setup = async (overrides = {}, arena = SMALL) => {
  const { createState } = await loadState();
  const { defaultParams } = await loadParams();
  const params = { ...defaultParams(), ...overrides };
  const state = createState(params, arena);
  const { createPlantScratch } = await loadPlants();
  return { params, state, scratch: createPlantScratch(state.grid, state.capacity) };
};

/** Appends a plant at (x, y) mm with `energy` (test helper, writes `state`). */
const addPlant = (state, x, y, energy, peak = energy) => {
  const i = state.count++;
  const p = state.plants;
  p.x[i] = x; p.y[i] = y; p.energy[i] = energy; p.id[i] = state.nextId++; p.seed[i] = i;
  p.peak[i] = peak;
  return i;
};

/**
 * Feeding rates pinned for the feeding tests (G22), all different so a test catches one rate used for another:
 * growth 1/r = 0.5 s, upkeep 0.5 E/s, wither 1/decline_rate = 1 s.
 */
const RATES = { r: 2, r_maintain: 0.5, decline_rate: 1 };

const AREA = 0.05 * 0.05;
const groundEnergy = (state) => state.grid.density.reduce((sum, d) => sum + d, 0) * (state.grid.h ** 2 / 1e6);
const plantEnergy = (state) => {
  let sum = 0;
  for (let i = 0; i < state.count; i++) sum += state.plants.energy[i];
  return sum;
};

test('drawAt takes the weighted shares; a short cell is not made up by the others', async () => {
  const { drawAt } = await loadPlants();
  const { createBilinear } = await loadState();
  const { state } = await setup();
  const g = state.grid;
  g.density.fill(100);
  // (50, 25): halfway between the centres of cells 0 and 1 on row 0, weight 0.5 each.
  assert.ok(Math.abs(drawAt(g, 50, 25, 0.1, createBilinear()) - 0.1) < 1e-12);
  assert.ok(Math.abs(g.density[0] - (100 - 0.05 / AREA)) < 1e-9);
  g.density[1] = 0.01 / AREA;
  const taken = drawAt(g, 50, 25, 0.1, createBilinear());
  assert.ok(Math.abs(taken - 0.06) < 1e-12, `took ${taken}`);
  assert.equal(g.density[1], 0);
});

test('a fed plant reaches 1 in about 1/r, peak following energy, then holds, consuming only its upkeep', async () => {
  const { feed } = await loadPlants();
  const { params, state, scratch } = await setup(RATES);
  state.grid.density.fill(1e6);
  addPlant(state, 25, 25, Math.fround(params.seed_energy));
  const growth = params.r * params.dt;
  const upkeep = params.r_maintain * params.dt;
  const expected = Math.ceil((1 - Math.fround(params.seed_energy)) / growth);
  let steps = 0;
  while (state.plants.energy[0] < 1 && steps < 1000) {
    const before = state.plants.energy[0];
    const consumed = feed(state, params, scratch);
    assert.ok(Math.abs(consumed - upkeep) < 1e-7, `consumed ${consumed} while growing ${before} -> upkeep only`);
    assert.equal(state.plants.peak[0], state.plants.energy[0], 'peak equals energy while only growing');
    steps++;
  }
  assert.ok(Math.abs(steps - expected) <= 1, `full after ${steps} steps, expected ${expected}`);
  assert.equal(state.plants.peak[0], 1);
  for (let k = 0; k < 100; k++) {
    const consumed = feed(state, params, scratch);
    assert.equal(state.plants.energy[0], 1);
    assert.ok(Math.abs(consumed - upkeep) < 1e-12);
  }
});

test('on empty ground a full plant withers to removal in about 1/decline_rate', async () => {
  const { feed } = await loadPlants();
  const { params, state, scratch } = await setup(RATES);
  addPlant(state, 25, 25, 1);
  const expected = Math.round(1 / (params.decline_rate * params.dt));
  let steps = 0;
  let consumed = 0;
  while (state.count > 0 && steps < 1000) {
    consumed += feed(state, params, scratch);
    steps++;
  }
  assert.ok(Math.abs(steps - expected) <= 1, `removed after ${steps} steps, expected ${expected}`);
  assert.ok(Math.abs(consumed - 1) < 1e-6, `consumed ${consumed}`);
});

test('a young plant short of growth declines; a mature plant with upkeep met but no growth holds', async () => {
  const { feed } = await loadPlants();
  const { params, state, scratch } = await setup(RATES);
  const upkeep = params.r_maintain * params.dt;
  const growth = params.r * params.dt;
  const young = addPlant(state, 25, 25, 0.8);
  const mature = addPlant(state, 25, 25, 0.8, 1);
  // Exactly both upkeeps on the four cells around (25, 25): all weight sits on cell 0 at the corner.
  state.grid.density[0] = 2 * upkeep / AREA;
  const consumed = feed(state, params, scratch);
  assert.equal(state.grid.density[0], 0);
  const decline = params.decline_rate * params.dt * growth / (upkeep + growth);
  assert.equal(state.plants.energy[young], Math.fround(0.8 - decline));
  assert.equal(state.plants.energy[mature], Math.fround(0.8));
  assert.equal(state.plants.peak[young], Math.fround(0.8));
  const stored = (Math.fround(0.8 - decline) - Math.fround(0.8));
  assert.ok(Math.abs(consumed - (2 * upkeep - stored)) < 1e-9, `consumed ${consumed}`);
});

test('feed regrows its scratch when the pool has outgrown it and serves plants beyond the old capacity', async () => {
  const { feed } = await loadPlants();
  const { ensureCapacity, INITIAL_CAPACITY } = await loadState();
  const { params, state, scratch } = await setup(RATES);
  const upkeep = params.r_maintain * params.dt;
  const growth = params.r * params.dt;
  const declineStep = params.decline_rate * params.dt;
  assert.equal(scratch.missedUpkeep.length, INITIAL_CAPACITY);
  ensureCapacity(state, 5000, 0);
  assert.ok(state.capacity > INITIAL_CAPACITY);

  // 4996 young plants on rich ground at (25, 25), then four at the centre of the last cell (475, 475), whose ground
  // holds exactly two upkeeps: the older two are served upkeep, the younger two are not (oldest first), and no
  // growth is left for any of them.
  state.grid.density.fill(1e6);
  for (let k = 0; k < 4996; k++) addPlant(state, 25, 25, 0.5);
  const lastCell = state.grid.nx * state.grid.ny - 1;
  state.grid.density[lastCell] = 2 * upkeep / AREA;
  const servedYoung = addPlant(state, 475, 475, 0.8);
  const servedMature = addPlant(state, 475, 475, 0.8, 1);
  const starvedMature = addPlant(state, 475, 475, 0.8, 1);
  const starvedYoung = addPlant(state, 475, 475, 0.8);
  assert.equal(state.count, 5000);

  feed(state, params, scratch);

  assert.equal(scratch.missedUpkeep.length, state.capacity, 'the scratch must follow the pool capacity');
  assert.equal(state.count, 5000);
  const e = state.plants.energy;
  // Fed plants, including the ones past slot 4096, grow by exactly one step of r * dt.
  for (const i of [0, 4095, 4096, 4500, 4995]) {
    assert.ok(Math.abs(e[i] - (0.5 + growth)) < 1e-6, `slot ${i}: ${e[i]}, expected ${0.5 + growth}`);
  }
  assert.equal(state.grid.density[lastCell], 0);
  // Upkeep met, growth missed: a young plant declines by the missed share of its demand, a mature plant holds.
  assert.ok(Math.abs(e[servedYoung] - (0.8 - declineStep * growth / (upkeep + growth))) < 1e-6);
  assert.equal(e[servedMature], Math.fround(0.8));
  // Nothing served: a young plant misses all of its demand, a mature plant all of its upkeep; both lose a full step.
  assert.ok(Math.abs(e[starvedYoung] - (0.8 - declineStep)) < 1e-6, `starved young ${e[starvedYoung]}`);
  assert.ok(Math.abs(e[starvedMature] - (0.8 - declineStep)) < 1e-6, `starved mature ${e[starvedMature]}`);
  assert.equal(state.plants.id[servedYoung], servedYoung);
});

test('a declined mature plant regrows on spare ground and stays mature', async () => {
  const { feed } = await loadPlants();
  const { params, state, scratch } = await setup(RATES);
  addPlant(state, 25, 25, 0.5, 1);
  state.grid.density.fill(1e6);
  feed(state, params, scratch);
  assert.equal(state.plants.energy[0], Math.fround(0.5 + params.r * params.dt));
  assert.equal(state.plants.peak[0], 1);
});

test('no demand cliff: a mature plant just below full declines at decline_rate scale like a full one', async () => {
  const { feed } = await loadPlants();
  const { params, state, scratch } = await setup(RATES);
  const upkeep = params.r_maintain * params.dt;
  const full = addPlant(state, 25, 25, 1);
  const nearlyFull = addPlant(state, 475, 475, Math.fround(0.999), 1);
  // Each plant's corner cell holds half its upkeep, so each misses half: decline_rate * dt / 2, no growth left.
  state.grid.density[0] = 0.5 * upkeep / AREA;
  state.grid.density[99] = 0.5 * upkeep / AREA;
  feed(state, params, scratch);
  const drop = params.decline_rate * params.dt * 0.5;
  assert.equal(state.plants.energy[full], Math.fround(1 - drop));
  assert.equal(state.plants.energy[nearlyFull], Math.fround(Math.fround(0.999) - drop));
  assert.ok(drop <= params.decline_rate * params.dt);
});

test('under shortage older plants are served their upkeep before any plant grows; removal keeps pool order', async () => {
  const { feed } = await loadPlants();
  /** Five young plants at 0.5 plus a nearly dead youngest one, all on cell 0, which holds `ground` E. */
  const shortage = async (ground) => {
    const { params, state, scratch } = await setup(RATES);
    for (let k = 0; k < 5; k++) addPlant(state, 25, 25, 0.5);
    addPlant(state, 25, 25, Math.fround(0.1 * params.decline_rate * params.dt));
    state.grid.density[0] = ground(params) / AREA;
    feed(state, params, scratch);
    assert.equal(state.count, 5, 'the youngest dies, the rest survive');
    assert.deepEqual(Array.from(state.plants.id.subarray(0, 5)), [0, 1, 2, 3, 4]);
    assert.equal(state.grid.density[0], 0);
    return { params, e: Array.from(state.plants.energy.subarray(0, 5)) };
  };
  const rates = (params) => ({
    upkeep: params.r_maintain * params.dt, growth: params.r * params.dt, declineStep: params.decline_rate * params.dt,
  });

  // Every upkeep plus one growth share: the growth goes to the oldest plant only.
  const fed = await shortage((p) => 6 * rates(p).upkeep + rates(p).growth);
  const a = rates(fed.params);
  assert.equal(fed.e[0], Math.fround(0.5 + a.growth), 'plant 0: upkeep and growth');
  for (let k = 1; k < 5; k++) {
    assert.equal(fed.e[k], Math.fround(0.5 - a.declineStep * a.growth / (a.upkeep + a.growth)), `plant ${k}: upkeep`);
  }

  // Upkeep for three plants: the three oldest keep it, the others get nothing, nobody grows.
  const short = await shortage((p) => 3 * rates(p).upkeep);
  const b = rates(short.params);
  for (let k = 0; k < 3; k++) {
    assert.equal(short.e[k], Math.fround(0.5 - b.declineStep * b.growth / (b.upkeep + b.growth)), `plant ${k}: upkeep`);
  }
  for (let k = 3; k < 5; k++) assert.equal(short.e[k], Math.fround(0.5 - b.declineStep), `plant ${k}: nothing`);
});

test('compaction carries each plant peak with it', async () => {
  const { feed } = await loadPlants();
  const { params, state, scratch } = await setup(RATES);
  addPlant(state, 25, 25, 1e-6, 1); // dead and removed at once
  addPlant(state, 25, 25, 0.9, 1);
  addPlant(state, 25, 25, 0.9, 0.95);
  feed(state, params, scratch);
  assert.equal(state.count, 2);
  assert.deepEqual(Array.from(state.plants.id.subarray(0, 2)), [1, 2]);
  assert.deepEqual(Array.from(state.plants.peak.subarray(0, 2)), [1, Math.fround(0.95)]);
});

test('peak survives pool growth and never falls while a plant wilts', async () => {
  const { feed } = await loadPlants();
  const { ensureCapacity, INITIAL_CAPACITY } = await loadState();
  const { params, state, scratch } = await setup(RATES);
  addPlant(state, 25, 25, 0.6, 0.9);
  addPlant(state, 475, 475, 0.5);
  ensureCapacity(state, INITIAL_CAPACITY + 1, state.count);
  assert.deepEqual(Array.from(state.plants.peak.subarray(0, 2)), [Math.fround(0.9), 0.5]);
  for (let k = 0; k < 10; k++) feed(state, params, scratch);
  assert.ok(state.plants.energy[0] < Math.fround(0.6), 'the plant must wilt');
  assert.deepEqual(Array.from(state.plants.peak.subarray(0, 2)), [Math.fround(0.9), 0.5]);
});

test('a starved plant fed again above V_DEAD recovers to v = 1 and then grows', async () => {
  const { feed } = await loadPlants();
  const { V_DEAD } = await loadParams();
  const { params, state, scratch } = await setup(RATES);
  addPlant(state, 25, 25, 0.5);
  const { energy, peak } = state.plants;
  for (let k = 0; k < 1000 && energy[0] > 0.2 * peak[0]; k++) feed(state, params, scratch);
  assert.ok(energy[0] > V_DEAD * peak[0]);
  state.grid.density.fill(1e6);
  let recovered = false;
  for (let k = 0; k < 100 && energy[0] < 1; k++) {
    feed(state, params, scratch);
    if (energy[0] <= 0.5) assert.equal(peak[0], 0.5, 'peak holds until energy passes it');
    else assert.equal(peak[0], energy[0]);
    recovered ||= energy[0] >= 0.5;
  }
  assert.ok(recovered);
  assert.equal(energy[0], 1);
  assert.equal(peak[0], 1);
});

test('a plant fed again at or below V_DEAD takes nothing from the ground and is removed', async () => {
  const { feed } = await loadPlants();
  const { V_DEAD } = await loadParams();
  // 0.15 * 0.625 is exactly 0.09375, a Float32 value, so the first plant sits exactly on the boundary.
  assert.equal(V_DEAD * 0.625, 0.09375);
  for (const [start, high] of [[0.09375, 0.625], [0.1, 1], [0.05, 0.5]]) {
    const { params, state, scratch } = await setup(RATES);
    addPlant(state, 25, 25, start, high);
    state.grid.density.fill(1e6);
    const loss = params.decline_rate * params.dt;
    let steps = 0;
    while (state.count > 0 && steps < 100) {
      const before = state.plants.energy[0];
      const consumed = feed(state, params, scratch);
      const after = state.count > 0 ? state.plants.energy[0] : 0;
      if (state.count > 0) assert.equal(after, Math.fround(before - loss), `start ${start}: loses decline_rate * dt`);
      assert.ok(Math.abs(consumed - (before - after)) < 1e-12, `start ${start}: consumed ${consumed}`);
      assert.ok(state.grid.density.every((d) => d === 1e6), `start ${start}: a dead plant draws nothing`);
      steps++;
    }
    assert.equal(state.count, 0, `start ${start} must be removed`);
  }
});

test('a wilted mature plant with upkeep met but no growth holds its energy', async () => {
  const { feed } = await loadPlants();
  const { params, state, scratch } = await setup(RATES);
  addPlant(state, 25, 25, 0.3, 1);
  const upkeep = params.r_maintain * params.dt;
  for (let k = 0; k < 20; k++) {
    state.grid.density[0] = upkeep / AREA;
    const consumed = feed(state, params, scratch);
    assert.equal(state.plants.energy[0], Math.fround(0.3));
    assert.equal(state.plants.peak[0], 1);
    assert.ok(Math.abs(consumed - upkeep) < 1e-12);
  }
});

test('a wilted plant just above V_DEAD still draws; one just below does not', async () => {
  const { feed } = await loadPlants();
  const { V_DEAD } = await loadParams();
  for (const [start, draws] of [[V_DEAD + 0.001, true], [V_DEAD - 0.001, false]]) {
    const { params, state, scratch } = await setup(RATES);
    addPlant(state, 25, 25, start, 1);
    state.grid.density.fill(1e6);
    feed(state, params, scratch);
    assert.equal(state.grid.density[0] < 1e6, draws, `energy ${start}`);
    assert.equal(state.plants.energy[0] > Math.fround(start), draws, `energy ${start}`);
  }
});

test('dead plants between living ones change nothing for the living, including when they are removed', async () => {
  const { feed } = await loadPlants();
  /** Living plants as [energy, peak]: young, mature, wilted, and short of ground in places. */
  const living = [[0.5, 0.5], [0.9, 1], [1, 1], [0.3, 1], [0.6, 0.7], [0.8, 0.8]];
  /** Dead plants, removed on different steps (decline_rate * dt is 1/60). */
  const dead = [0.001, 0.02, 0.05, 0.1, 0.149, 0.01];
  const build = async (withDead) => {
    const s = await setup(RATES);
    const ids = [];
    living.forEach(([e, p], k) => {
      // Ids of living plants are the same in both pools; each shares a cell with a dead one and other living ones.
      if (withDead) addPlant(s.state, 25 + 50 * (k % 2), 25, dead[k], 1);
      s.state.nextId = 100 + k;
      addPlant(s.state, 25 + 50 * (k % 2), 25, e, p);
      s.state.nextId = 200 + k;
      ids.push(100 + k);
    });
    // Little ground: some living plants miss upkeep or growth, so misaligned scratch values would show.
    s.state.grid.density[0] = 0.03 / AREA;
    s.state.grid.density[1] = 0.012 / AREA;
    return { ...s, ids: new Set(ids) };
  };
  const alone = await build(false);
  const mixed = await build(true);
  const view = ({ state, ids }) => {
    const out = [];
    for (let i = 0; i < state.count; i++) {
      if (ids.has(state.plants.id[i])) out.push([state.plants.id[i], state.plants.energy[i], state.plants.peak[i]]);
    }
    return out;
  };
  const counts = new Set();
  for (let k = 0; k < 40; k++) {
    feed(alone.state, alone.params, alone.scratch);
    feed(mixed.state, mixed.params, mixed.scratch);
    counts.add(mixed.state.count - alone.state.count);
    assert.deepEqual(view(mixed), view(alone), `step ${k}`);
    assert.deepEqual(mixed.state.grid.density, alone.state.grid.density, `ground at step ${k}`);
  }
  assert.ok(counts.size >= 4 && counts.has(0), `dead plants must leave on several steps: ${[...counts]}`);
});

/** Spawns over `steps` steps with every cell refilled to `rho` and the pool emptied each step. */
const spawnCount = async (rho, steps, overrides) => {
  const { spawn } = await loadPlants();
  const { params, state, scratch } = await setup({ min_spacing_mm: 0, ...overrides }, ARENA);
  let total = 0;
  for (let k = 0; k < steps; k++) {
    state.grid.density.fill(rho);
    state.count = 0;
    total += spawn(state, params, scratch);
  }
  return { total, params, cells: state.grid.density.length };
};

const assertPoisson = (observed, trials, lambda, params) => {
  const p = 1 - Math.exp(-lambda * AREA * params.dt);
  const mean = trials * p;
  const sd = Math.sqrt(trials * p * (1 - p));
  assert.ok(Math.abs(observed - mean) < 4 * sd, `observed ${observed}, expected ${mean.toFixed(1)} ± ${sd.toFixed(1)}`);
};

test('spawn rate matches lambda_max at and above E_cap, and the linear ramp halfway', async () => {
  const atCap = await spawnCount(1e6, 60);
  assertPoisson(atCap.total, 60 * atCap.cells, atCap.params.lambda_max, atCap.params);
  const { params } = await setup();
  const mid = await spawnCount((params.E_spawn_min + params.E_cap) / 2, 120);
  assertPoisson(mid.total, 120 * mid.cells, params.lambda_max / 2, mid.params);
});

test('cells at or below E_spawn_min neither spawn nor draw from the RNG', async () => {
  const { spawn } = await loadPlants();
  const { params, state, scratch } = await setup();
  state.grid.density.fill(params.E_spawn_min);
  const rng = Array.from(state.rng);
  assert.equal(spawn(state, params, scratch), 0);
  assert.deepEqual(Array.from(state.rng), rng);
});

test('a cell that cannot pay seed_energy does not spawn and keeps its energy', async () => {
  const { spawn } = await loadPlants();
  // seed_energy beyond validation on purpose: the cell is above E_spawn_min but holds less than one seed.
  const { params, state, scratch } = await setup({ lambda_max: 5000 });
  params.seed_energy = 1;
  state.grid.density.fill(300); // 0.75 E per cell
  for (let k = 0; k < 30; k++) assert.equal(spawn(state, params, scratch), 0);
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
  const { spawn } = await loadPlants();
  const { cellOf } = await loadState();
  const same = await setup({ lambda_max: 5000, min_spacing_mm: 50 });
  same.state.grid.density.fill(1e6);
  same.params.lambda_max = 1e6; // past validation: every cell hits in one step, so only same-step spawns can clash
  assert.ok(spawn(same.state, same.params, same.scratch) > 10);
  for (let i = 0; i < same.state.count; i++) {
    assert.equal(same.state.plants.peak[i], same.state.plants.energy[i], 'a new plant has v = 1');
    assert.equal(same.state.plants.energy[i], Math.fround(same.params.seed_energy));
  }
  assertSpacing(same.state, 50);

  // Wider than one cell: the search must reach four cells each way.
  const wide = await setup({ lambda_max: 5000, min_spacing_mm: 175 }, ARENA);
  wide.state.grid.density.fill(1e6);
  wide.params.lambda_max = 1e6;
  assert.ok(spawn(wide.state, wide.params, wide.scratch) > 100);
  assertSpacing(wide.state, 175);

  const { params, state, scratch } = await setup({ lambda_max: 5000, min_spacing_mm: 15 });
  state.grid.density.fill(1e6);
  for (let k = 0; k < 300; k++) spawn(state, params, scratch);
  assert.ok(state.count > 300, `only ${state.count} plants`);
  assertSpacing(state, params.min_spacing_mm);
  for (let i = 0; i < state.count; i++) {
    assert.equal(state.plants.id[i], i);
    assert.ok(cellOf(state.grid, state.plants.x[i], state.plants.y[i]) >= 0);
  }
});

/** Runs feed and spawn for `steps` steps on uneven ground and returns the summed consumption. */
const runMixed = async (steps) => {
  const { feed, spawn } = await loadPlants();
  const { params, state, scratch } = await setup({ lambda_max: 2000, min_spacing_mm: 15 });
  state.grid.density.forEach((_, c) => { state.grid.density[c] = 50 + (c * 37) % 600; });
  const initial = groundEnergy(state);
  let consumed = 0;
  let peak = 0;
  for (let k = 0; k < steps; k++) {
    consumed += feed(state, params, scratch);
    spawn(state, params, scratch);
    peak = Math.max(peak, state.count);
  }
  return { state, initial, consumed, peak };
};

test('energy is conserved across feeding and spawning, apart from consumption', async () => {
  const { state, initial, consumed, peak } = await runMixed(240);
  assert.ok(peak > 50 && state.count < peak, `peak ${peak}, final ${state.count}: expected growth then removals`);
  assert.ok(consumed > 0);
  const total = groundEnergy(state) + plantEnergy(state);
  assert.ok(Math.abs(total + consumed - initial) <= 1e-9 * initial,
    `ground + plants ${total} + consumed ${consumed} != initial ${initial}`);
  assert.ok(state.grid.density.every((d) => d >= 0));
});

test('the same seed gives the same result', async () => {
  const a = (await runMixed(300)).state;
  const b = (await runMixed(300)).state;
  assert.equal(a.count, b.count);
  for (const key of Object.keys(a.plants)) {
    assert.deepEqual(a.plants[key].subarray(0, a.count), b.plants[key].subarray(0, b.count), key);
  }
  assert.deepEqual(a.grid.density, b.grid.density);
  assert.deepEqual(a.rng, b.rng);
});

test('pool growth past INITIAL_CAPACITY during spawn keeps every plant and the scratch in sync', async () => {
  const { spawn, feed } = await loadPlants();
  const { INITIAL_CAPACITY, cellOf } = await loadState();
  const { params, state, scratch } = await setup({ lambda_max: 5000, min_spacing_mm: 0 }, ARENA);
  state.grid.density.fill(1e6);
  let spawned = 0;
  for (let k = 0; k < 3; k++) spawned += spawn(state, params, scratch);
  assert.ok(state.count > INITIAL_CAPACITY, `count ${state.count}`);
  assert.equal(state.count, spawned);
  assert.ok(state.capacity >= state.count);
  assert.ok(scratch.cellItems.length >= INITIAL_CAPACITY);
  for (let i = 0; i < state.count; i++) assert.equal(state.plants.id[i], i);
  // The next call regrows the bucket index to the capacity it starts with and must see every plant in its bucket.
  const capacity = state.capacity;
  const seen = new Uint8Array(state.count);
  spawn(state, params, scratch);
  assert.ok(scratch.cellItems.length >= capacity);
  const cells = state.grid.density.length;
  for (let c = 0; c < cells; c++) {
    for (let k = scratch.cellStart[c]; k < scratch.cellStart[c + 1]; k++) {
      const i = scratch.cellItems[k];
      if (i >= seen.length) continue; // spawned by the last call, after the buckets were built
      assert.equal(cellOf(state.grid, state.plants.x[i], state.plants.y[i]), c);
      seen[i]++;
    }
  }
  assert.ok(seen.every((v) => v === 1));
  const before = state.count;
  feed(state, params, scratch);
  assert.equal(state.count, before);
});

test('spawn throws when the scratch was built for another grid', async () => {
  const { spawn, createPlantScratch } = await loadPlants();
  const { params, state } = await setup();
  const other = await setup({}, ARENA);
  assert.throws(() => spawn(state, params, createPlantScratch(other.state.grid, 16)), /createPlantScratch/);
  // Same cell count (100), different shape.
  const wide = await setup({}, { x: [0, 1000], y: [0, 250], z: [0, 2500] });
  assert.equal(wide.state.grid.density.length, state.grid.density.length);
  assert.throws(() => spawn(state, params, createPlantScratch(wide.state.grid, 16)), /20x5 grid but the grid is 10x10/);
});
