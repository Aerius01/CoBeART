// Seeds from plants (GM15, GM17, GM32, GM33): the seed as a project of the plant, what its seedling holds, where it can
// land, and what is lost where it cannot.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  L, DT, loadEngine, makeSpecies, fixedSpecies, shootSymbol, createBed, step, feed, allLeaves, close, held,
  checkBooks, forgetRest, decidedIn,
} = require('./helpers/glade-engine-species.js');
const { makeStemmed } = require('./helpers/glade-engine-lives.js');
const { loadSim, presetWith, follow } = require('./helpers/glade-sim');

const MAIN = shootSymbol(0, [0, 0, 0], 0, 0);
const seedsOf = (engine, plant) => engine.openProjects(plant).filter(({ action }) => action === 'seed');
const seedOf = (engine, plant) => seedsOf(engine, plant)[0];

/** A plant of one leaf at no place to build at, which can pay only roots, that bring nothing, and seeds. */
function seeder(engine, values = {}) {
  const defaults = { seedWater: 0.1, seedEnergy: 2, seedWorth: 3.6 };
  const species = fixedSpecies([MAIN, L()], { ...defaults, ...values });
  return { species, plant: engine.createPlant(species, 1), bed: createBed(engine, species, { extinction: 0 }) };
}

/** Its price: the store of a seedling, its first leaf and its first root unit. */
const PRICE = 2 + 1 + 1;

test('a seed costs all its seedling holds, returns its worth, is paid over a phyllochron and then waits', async () => {
  const engine = await loadEngine();
  const { species, plant, bed } = seeder(engine);
  const rate = PRICE / species.phyllochron_s;
  const dt = 0.05;
  const rng = [...plant.rng];
  plant.energy = 15;
  let steps = 0;
  while (!engine.hasRipeSeed(plant)) {
    const paid = seedOf(engine, plant)?.paid ?? 0;
    const before = held(engine, plant);
    const result = feed(engine, plant, species, bed, 1, dt);
    checkBooks(engine, plant, before, result, result.water, `step ${steps}`);
    const seed = seedOf(engine, plant);
    assert.deepEqual([seed.cost, seed.light], [PRICE, null]);
    close(seed.ratio, 3.6 / ((PRICE - paid) * plant.prices.energy.value), `return with ${paid} paid`);
    close(seed.paid - paid, Math.min(rate * dt, PRICE - paid), 'payment');
    steps++;
  }
  assert.equal(steps, Math.ceil(species.phyllochron_s / dt));

  // Ripe, it takes no more and no second one opens; the store fills to its cap, where photosynthesis stops.
  let full = 0;
  for (let k = 0; k < 200; k++) {
    const { energy } = plant;
    // Every turn a full decision: a resting turn makes its upkeep again even at a full store.
    forgetRest(plant);
    const result = feed(engine, plant, species, bed);
    close(plant.energy, energy + result.energyMade - result.energyUsed, 'nothing is paid', 1e-11);
    assert.deepEqual(seedsOf(engine, plant), [{ action: 'seed', cost: PRICE, paid: PRICE, ratio: 0, light: null }]);
    assert.ok(plant.energy <= species.energy.store_max + 1e-9, `${plant.energy} stored`);
    if (result.energyMade === 0) full++;
  }
  assert.ok(full > 10, `${full} steps without photosynthesis`);
  close(engine.plantEnergy(plant), plant.energy + 1 + 1 + PRICE, 'the plant holds it');

  const free = plant.freeSlots.length;
  assert.equal(engine.releaseSeed(plant), PRICE);
  assert.equal(plant.freeSlots.length, free + 1, 'its slot is free again');
  assert.deepEqual([plant.seed, engine.hasRipeSeed(plant)], [null, false]);
  close(engine.plantEnergy(plant), plant.energy + 1 + 1, 'and it has left');
  assert.throws(() => engine.releaseSeed(plant), /no ripe seed/);
  feed(engine, plant, species, bed);
  assert.ok(seedOf(engine, plant).paid > 0 && !engine.hasRipeSeed(plant), 'the next one opens');
  assert.throws(() => engine.releaseSeed(plant), /no ripe seed/);
  assert.deepEqual([...plant.rng], rng, 'none of this draws from the stream of the plant');
});

test('a seed is paid before or after a root by its return, and not at all when worth less than its price', async () => {
  const engine = await loadEngine();
  for (const [worth, first] of [[50, 'seed'], [14, 'root']]) {
    const { species, plant, bed } = seeder(engine, { seedWorth: worth, uptake: 0.055, seedWater: 0 });
    // Less than either could take in this step.
    plant.energy = 0.3;
    step(engine, plant, species, bed, { water: 0.0075 * DT, supply: 0.001, supplyOneMore: 0.055 });
    const open = Object.fromEntries(engine.openProjects(plant).map((project) => [project.action, project]));
    assert.ok(open.root.ratio > 1 && open.seed.ratio > 1, 'both are worth paying');
    const last = first === 'seed' ? 'root' : 'seed';
    assert.ok(open[first].ratio > open[last].ratio, JSON.stringify(open));
    assert.ok(open[first].paid > 0 && open[last].paid === 0, JSON.stringify(open));
  }
  const { species, plant, bed } = seeder(engine, { seedWorth: 0.1 });
  plant.energy = 15;
  for (let k = 0; k < 20; k++) feed(engine, plant, species, bed);
  assert.equal(seedOf(engine, plant).paid, 0);
});

test('a seed paid into keeps its cost, and its seedling holds that, whatever seed_store is then', async () => {
  const engine = await loadEngine();
  for (const later of [0, 10]) {
    const { species, plant, bed } = seeder(engine);
    plant.energy = 15;
    feed(engine, plant, species, bed);
    assert.ok(seedOf(engine, plant).paid > 0 && !engine.hasRipeSeed(plant));
    // The store of the later species is smaller than what the seed brings along.
    const changed = { ...species, seedling: { ...species.seedling, energy: later },
      energy: { ...species.energy, store_max: 1 } };
    const rich = { ...changed, energy: species.energy };
    while (!engine.hasRipeSeed(plant)) feed(engine, plant, rich, bed);
    const paid = engine.releaseSeed(plant);
    assert.equal(paid, PRICE);
    const child = engine.createPlant(changed, 7, paid);
    assert.deepEqual([child.energy, child.units, child.rootEnergy, engine.livingSize(child)], [2, 1, 1, 1]);
    close(engine.plantEnergy(child), paid, 'the seedling holds what was paid');
    assert.equal(engine.createPlant(changed, 7).energy, later, 'one without a parent has the store of now');
    feed(engine, plant, rich, bed);
    assert.equal(seedOf(engine, plant).cost, later + 2, 'the next seed has the price of now');
  }
});

test('an unpaid seed takes the cost of the present values at the next step, a paid one keeps its own', async () => {
  const engine = await loadEngine();
  // Worth less than its price, so it is not paid.
  const { species, plant, bed } = seeder(engine, { seedWorth: 0.1 });
  plant.energy = 15;
  /** A step with a seedling store of `store` and seeds worth `worth`; no energy moves but what it books. */
  const at = (store, worth) => {
    const of = { ...species, seedling: { ...species.seedling, energy: store }, seeds: { ...species.seeds, worth } };
    const before = held(engine, plant);
    const result = feed(engine, plant, of, bed);
    checkBooks(engine, plant, before, result, result.water, `store ${store}, worth ${worth}`);
    const { cost, paid } = seedOf(engine, plant);
    return [cost, paid];
  };
  assert.deepEqual(at(2, 0.1), [PRICE, 0]);
  assert.deepEqual(at(15, 0.1), [17, 0]);
  assert.deepEqual(at(0, 0.1), [2, 0]);
  assert.deepEqual(at(2, 0.1), [PRICE, 0]);
  const [cost, paid] = at(2, 3.6);
  assert.ok(cost === PRICE && paid > 0 && paid < PRICE, `${paid} of ${cost}`);
  assert.equal(at(15, 3.6)[0], PRICE);
});

test('a seed lost with its parent, unfinished or ripe, is booked and brings nothing back', async () => {
  const engine = await loadEngine();
  for (const ripe of [false, true]) {
    const { species, plant, bed } = seeder(engine);
    plant.energy = 15;
    for (let k = 0; k < (ripe ? 5 : 1); k++) feed(engine, plant, species, bed);
    const { paid } = seedOf(engine, plant);
    assert.ok(ripe ? paid === PRICE : paid > 0 && paid < PRICE);
    plant.water = 0;
    allLeaves(plant)[0].health = 0.01;
    const before = engine.plantEnergy(plant);
    const { energy } = plant;
    const result = step(engine, plant, species, bed);
    assert.ok(plant.dead);
    close(result.energyLost + result.energyUsed, before, 'all it held', 1e-11);
    // Its store, what the dead leaf did not give back, the first root unit and the seed.
    close(result.energyLost + result.energyUsed, energy + 1 + 1 + paid, 'with the seed', 1e-11);
    assert.deepEqual([plant.seed, engine.hasRipeSeed(plant), engine.openProjects(plant)], [null, false, []]);
    assert.equal(engine.plantEnergy(plant), 0);
    const slots = plant.values.length / engine.VALUE_STRIDE;
    assert.equal(new Set(plant.freeSlots).size, slots, 'every slot is free again');
    assert.equal(plant.freeSlots.length, slots);
  }
});

test('a worth of 0 opens no seed, and pauses one under way', async () => {
  const engine = await loadEngine();
  const none = seeder(engine, { seedWorth: 0 });
  for (let k = 0; k < 10; k++) feed(engine, none.plant, none.species, none.bed);
  assert.deepEqual([none.plant.seed, seedsOf(engine, none.plant)], [null, []]);
  const { species, plant, bed } = seeder(engine);
  plant.energy = 15;
  feed(engine, plant, species, bed);
  const { paid } = seedOf(engine, plant);
  assert.ok(paid > 0 && paid < PRICE);
  const off = { ...species, seeds: { ...species.seeds, worth: 0 } };
  for (let k = 0; k < 10; k++) feed(engine, plant, off, bed);
  assert.equal(seedOf(engine, plant).paid, paid);
});

test('a first leaf not of the stated area is refused, and so is a payment below the body of a seedling', async () => {
  const engine = await loadEngine();
  const varying = makeSpecies();
  const { axiom } = varying;
  varying.axiom = (draw) => {
    const build = axiom(draw);
    const produce = (d) => build.produce(d).map((s) => (s.kind === 'L' ? { ...s, size: 0.4 + 0.1 * d() } : s));
    return { ...build, produce };
  };
  assert.throws(() => engine.createPlant(varying, 1), (error) => error instanceof engine.SpeciesError &&
    /^species test grass: seedling\.leaf_area is 0\.4, but the axiom .* L symbols of size 0\.4\d+/.test(error.message));
  const species = makeSpecies();
  assert.throws(() => engine.createPlant(species, 1, 1.3), /paid is 1.3; a seedling of test grass needs at least 1.4/);
  assert.equal(engine.createPlant(species, 1, engine.bodyWorth(species)).energy, 0);
});

/** Cell area in m² at h 50. */
const AREA = 0.05 * 0.05;
const square = (half) => ({ x: [-half, half], y: [-half, half], z: [0, 2500] });

/** A step so long that every plant takes its engine step in each; beyond validation on purpose. */
const EVERY_STEP = 1 / 6;

/**
 * A state of the standing preset with plants at `places`; `grass` and the other overrides change its values, `dt`
 * unchecked.
 */
async function setUp(places, { grass = {}, arena = square(1000), dt = 1 / 60, ...overrides } = {}) {
  const sim = await loadSim();
  const { startSeed } = await import('../public/worlds/glade/engine/seeds.mjs');
  const { PAID, SIZE, VALUE_STRIDE } = await import('../public/worlds/glade/engine/slots.mjs');
  const defaults = await presetWith('standing', overrides);
  const params = { ...defaults, grass: { ...defaults.grass, ...grass } };
  const species = sim.createGrass(params.grass);
  const { state, scratch } = sim.resetState(params, arena);
  params.dt = dt;
  places.forEach(([x, y], i) => sim.appendPlant(state, [species], 0, x, y, 100 + i));
  state.grid.density.fill(params.water_cap);
  /** Gives plant `i` a ripe seed at the price of `of`, as if it had paid for it. */
  const ripen = (i, of = species) => {
    const plant = state.plants.plant[i];
    startSeed(plant, of);
    const o = plant.seed.slot * VALUE_STRIDE;
    plant.values[o + PAID] = plant.values[o + SIZE];
  };
  const sow = (of = species, by = params) => sim.sow(state, by, [of], scratch.seeds);
  return { sim, params, species, state, scratch, ripen, sow };
}

test('seeds land uniformly within seed_range_mm of their parent, which pays all their seedlings hold', async () => {
  const t = await setUp([[100, -50]], { min_spacing_mm: 0, water_cap: 4000 });
  const { state, sim } = t;
  const n = 3000;
  const range = 800;
  const near = t.sim.createGrass({ ...t.params.grass, seed_range_mm: range });
  const [parent] = state.plants.plant;
  const own = sim.plantEnergy(parent);
  for (let k = 0; k < n; k++) {
    t.ripen(0);
    const before = sim.plantEnergy(parent);
    assert.equal(t.sow(near).sown, 1);
    close(before - sim.plantEnergy(parent), sim.plantEnergy(state.plants.plant[k + 1]), `seed ${k}`);
    state.grid.density.fill(400);
  }
  assert.equal(sim.plantEnergy(parent), own);
  close(sim.plantEnergy(state.plants.plant[1]), 20 + 0.09 + 1, 'store, first leaf and first root unit');
  const share = new Array(10).fill(0);
  const turn = new Array(10).fill(0);
  for (let i = 1; i <= n; i++) {
    const [dx, dy] = [state.plants.x[i] - 100, state.plants.y[i] + 50];
    const r = Math.hypot(dx, dy);
    assert.ok(r <= range + 1e-3, `${r} mm`);
    share[Math.min(9, Math.floor(10 * (r / range) ** 2))]++;
    turn[Math.min(9, Math.floor(10 * (Math.atan2(dy, dx) / (2 * Math.PI) + 0.5)))]++;
  }
  // Four standard deviations of a tenth of the seeds.
  for (const bins of [share, turn]) {
    for (const count of bins) assert.ok(Math.abs(count - n / 10) < 4 * Math.sqrt(n * 0.09), `${bins}`);
  }
});

test('a seed that falls outside the arena is lost with its energy, and none is moved to the edge', async () => {
  const t = await setUp([[-1000, -1000]], { min_spacing_mm: 0, grass: { seed_range_mm: 400 } });
  let landed = 0;
  const n = 1200;
  for (let k = 0; k < n; k++) {
    t.ripen(0);
    const { sown, energyLost } = t.sow();
    assert.equal(t.sim.hasRipeSeed(t.state.plants.plant[0]), false, 'no try keeps the seed');
    assert.equal(energyLost, sown === 0 ? t.sim.seedCostOf(t.species) : 0);
    landed += sown;
    t.state.grid.density.fill(400);
  }
  // A quarter of the disc lies in the arena.
  assert.ok(Math.abs(landed - n / 4) < 4 * Math.sqrt(n * 3 / 16), `${landed} of ${n}`);
  const { x, y } = t.state.plants;
  for (let i = 1; i < t.state.count; i++) assert.ok(x[i] >= -1000 && y[i] >= -1000);
  assert.ok(x.subarray(1, t.state.count).every((v) => v > -1000), 'a plant on the very edge');
});

/** What a failed try must leave as it was. */
const everything = ({ state, sim }) => ({
  density: [...state.grid.density], count: state.count, nextId: state.nextId,
  held: state.plants.plant.map((plant) => sim.plantEnergy(plant)),
});

test('on dry ground, too close to a plant or in a cell that cannot pay, a try costs the seed and nothing else',
  async () => {
    const cases = {
      dry: async () => {
        const t = await setUp([[0, 0]], { min_spacing_mm: 0 });
        t.state.grid.density.fill(t.params.water_spawn_min);
        return t;
      },
      // Every place in reach lies within the spacing of the parent.
      close: () => setUp([[0, 0]], { min_spacing_mm: 400, grass: { seed_range_mm: 390 } }),
      poor: async () => {
        const t = await setUp([[0, 0]], { min_spacing_mm: 0 });
        // Beyond validation on purpose: more than a cell above water_spawn_min holds.
        t.species.seedling.water = 1.01 * 300 * AREA;
        t.state.grid.density.fill(300);
        return t;
      },
    };
    for (const [name, make] of Object.entries(cases)) {
      const t = await make();
      const before = everything(t);
      for (let k = 0; k < 50; k++) {
        t.ripen(0);
        assert.deepEqual(t.sow(), { sown: 0, energyLost: t.sim.seedCostOf(t.species) }, name);
        assert.equal(t.state.plants.plant[0].seed, null, name);
      }
      assert.deepEqual(everything(t), before, name);
    }
    // Just above the threshold and with enough water, it lands.
    const { sow, state, ripen, params, species, sim } = await setUp([[0, 0]],
      { min_spacing_mm: 0, grass: { seed_range_mm: 500 } });
    ripen(0);
    species.seedling.water = 1.01 * params.water_spawn_min * AREA;
    state.grid.density.fill(1.02 * params.water_spawn_min);
    assert.equal(sow().sown, 1);
    const cell = sim.cellOf(state.grid, state.plants.x[1], state.plants.y[1]);
    state.grid.density.forEach((rho, c) =>
      close(rho, (c === cell ? 0.01 : 1.02) * params.water_spawn_min, `cell ${c}`, 1e-9));
    assert.equal(state.plants.plant[1].water, species.seedling.water, 'the seedling has the water of its cell');
  });

test('a plant tries one place per engine step, with two draws from the stream of the glade', async () => {
  const { nextU32 } = await import('../public/worlds/glade/sim/rng.mjs');
  // On ground too dry for a seed, wet enough for the plants.
  const t = await setUp([[0, 0], [300, 0], [600, 0]]);
  const { state, sim } = t;
  state.grid.density.fill(t.params.water_spawn_min / 2);
  const expected = Uint32Array.from(state.rng);
  let tries = 0;
  for (let k = 0; k < 60; k++) {
    for (const i of [0, 1, 2]) if (!sim.hasRipeSeed(state.plants.plant[i])) t.ripen(i);
    const times = state.plants.plant.map((plant) => plant.time);
    assert.equal(sim.step(state, null, t.params, [t.species], t.scratch).spawned, 0);
    const stepped = state.plants.plant.filter((plant, i) => plant.time !== times[i]).length;
    for (let draw = 0; draw < 2 * stepped; draw++) nextU32(expected, expected);
    assert.deepEqual([...state.rng], [...expected], `step ${k}`);
    tries += stepped;
  }
  assert.equal(tries, 18);
  // Seeds that are switched off are not even tried.
  const off = sim.createGrass({ ...t.params.grass, seed_worth: 0 });
  state.grid.density.fill(400);
  for (let k = 0; k < 10; k++) assert.equal(t.sow(off, t.params).sown, 0);
  assert.deepEqual([...state.rng], [...expected]);
});

test('seeds and automatic seedlings of one step keep the spacing, also where several land in one cell', async () => {
  const spacing = 12;
  const t = await setUp(Array.from({ length: 60 }, (_, i) => [-85 + 17 * (i % 10), -45 + 17 * Math.floor(i / 10)]),
    { arena: square(100), min_spacing_mm: spacing, dt: EVERY_STEP, water_cap: 4000, lambda_max: 5000,
      grass: { seed_range_mm: 150 } });
  const { state, sim, params, species, scratch } = t;
  let shared = 0;
  let mixed = 0;
  for (let k = 0; k < 40; k++) {
    // The offspring of the round before goes, so that there is room again.
    state.count = 60;
    state.plants.plant.length = 60;
    for (let i = 0; i < 60; i++) t.ripen(i);
    state.grid.density.fill(4000);
    const { sown } = t.sow();
    const spawned = sim.spawn(state, params, [species], scratch.seeds);
    const { x, y } = state.plants;
    const cells = new Map();
    for (let i = 60; i < state.count; i++) {
      for (let j = 0; j < i; j++) {
        const d = Math.hypot(x[i] - x[j], y[i] - y[j]);
        assert.ok(d >= spacing, `round ${k}: plants ${i} and ${j} are ${d} mm apart`);
      }
      const cell = sim.cellOf(state.grid, x[i], y[i]);
      if (i < 60 + sown) cells.set(cell, (cells.get(cell) ?? 0) + 1);
      else if (cells.has(cell)) mixed++;
    }
    assert.equal(state.count, 60 + sown + spawned);
    shared += [...cells.values()].filter((count) => count > 1).length;
  }
  assert.ok(shared > 20 && mixed > 20, `${shared} cells with several seeds, ${mixed} with both kinds`);
});

test('a lone plant that a high root or seed price met only briefly still roots and seeds', async () => {
  const ends = [];
  for (const first of [{}, { root_cost_power: 8 }, { seed_store: 15 }]) {
    const t = await setUp([[0, 0]]);
    const { sim, state, params, species, scratch } = t;
    const early = sim.createGrass({ ...params.grass, ...first });
    const [plant] = state.plants.plant;
    let released = 0;
    for (let k = 0; k < 30 * 60; k++) {
      state.grid.density.fill(params.water_cap);
      sim.feed(state, params, [k < 30 ? early : species], scratch.plants);
      if (!sim.hasRipeSeed(plant)) continue;
      sim.releaseSeed(plant);
      released++;
    }
    assert.ok(released > 0, `no seed after ${JSON.stringify(first)}`);
    ends.push({ units: plant.units, released });
  }
  console.log(`lone plant after 30 s: ${JSON.stringify(ends)}`);
  assert.ok(ends[0].units > 1);
  assert.deepEqual(ends.map(({ units }) => units), Array(3).fill(ends[0].units));
});

test('a parent is found again after plants before it were removed, and while the pool grows', async () => {
  const t = await setUp([[-800, -800], [-800, 800], [0, 0], [800, 800]], 
    { dt: EVERY_STEP, grass: { seed_range_mm: 150 } });
  const { state, sim, params } = t;
  t.ripen(2);
  state.plants.plant[0].gone = true;
  state.plants.plant[1].gone = true;
  const quiet = { ...params, lambda_max: 0 };
  for (let k = 0; k < 20 && state.nextId === 4; k++) sim.step(state, null, quiet, [t.species], t.scratch);
  const [parent, other, child] = [0, 1, 2].map((i) => [state.plants.x[i], state.plants.y[i]]);
  assert.deepEqual([parent, other], [[0, 0], [800, 800]]);
  assert.ok(Math.hypot(...child) <= 150 + 1e-3 && Math.hypot(...child) >= params.min_spacing_mm, `${child}`);

  // Seeds sown across the capacity: what they hold and where they lie belongs to their parents.
  const big = await setUp([], { arena: square(3000), min_spacing_mm: 0, grass: { seed_range_mm: 100 } });
  const parents = Array.from({ length: 40 }, (_, k) => 10 * k);
  for (let i = 0; i < big.sim.INITIAL_CAPACITY - 5; i++) {
    big.sim.appendPlant(big.state, [big.species], 0, -2800 + 80 * (i % 70), -2800 + 90 * Math.floor(i / 70), i);
  }
  parents.forEach((i) => big.ripen(i, big.sim.createGrass({ ...big.params.grass, seed_store: i / 100 })));
  const first = big.state.count;
  assert.equal(big.sow().sown, 40);
  assert.ok(big.state.capacity > big.sim.INITIAL_CAPACITY);
  parents.forEach((i, k) => {
    const { x, y, plant } = big.state.plants;
    close(big.sim.plantEnergy(plant[first + k]), i / 100 + 1.09, `child of ${i}`);
    assert.ok(Math.hypot(x[first + k] - x[i], y[first + k] - y[i]) <= 100 + 1e-3, `child of ${i}`);
    assert.equal(big.state.plants.plant[first + k].dead, false);
  });
});

test('plants\' seeds are sown before the automatic ones, and only those count as energy from nowhere', async () => {
  const t = await setUp([[0, 0]], { dt: EVERY_STEP, lambda_max: 5000, grass: { seed_range_mm: 900 } });
  const { state, sim } = t;
  const cheap = sim.createGrass({ ...t.params.grass, seed_store: 0.5 });
  t.ripen(0);
  // The books start after the seed, which the test gives.
  const books = follow(sim, state);
  const holdings = sim.plantEnergy(state.plants.plant[0]);
  const stats = sim.step(state, null, t.params, [cheap], t.scratch);
  books.check(stats, 'the step');
  const { sown, spawned, energySeeded } = stats;
  assert.ok(sown === 1 && spawned > 10, `${sown} of ${spawned}`);
  const held = state.plants.plant.map((plant) => sim.plantEnergy(plant));
  assert.equal(held.length, 1 + spawned);
  close(held[1], 21.09, 'the first new plant is the parent\'s');
  held.slice(2).forEach((energy) => close(energy, 1.59, 'the others are automatic'));
  close(energySeeded, 1.59 * (spawned - 1), 'energy from nowhere', 1e-9);
  assert.ok(holdings > 22);
});

test('under changing values every seedling holds what its own parent paid, and both books close', async () => {
  const sim = await loadSim();
  const walking = await presetWith('walking', {});
  const standing = await presetWith('standing', {});
  const { state, scratch } = sim.resetState(walking, square(800));
  const books = follow(sim, state);
  const seen = { sown: 0, prices: new Set(), otherStore: 0, lost: 0, blind: 0 };
  for (let k = 0; k < 40 * 60; k++) {
    // Another store and cap every 0.7 s, another preset every 5 s, and no foot for the last 12 s.
    const base = Math.floor(k / 300) % 2 === 0 ? walking : standing;
    const store = (Math.floor(k / 42) % 7) / 2;
    const params = { ...base, ground_half_life_s: k < 28 * 60 ? 600 : 1,
      grass: { ...base.grass, seed_store: store, seed_worth: 3.6, energy_cap: 4 + (Math.floor(k / 42) % 3) * 8 } };
    const species = sim.createGrass(params.grass);
    // The step in its parts, to see the seeds between them.
    const foot = k < 28 * 60 ? { x: 0, y: 0, z: 100 } : null;
    const waterDeposited = sim.deposit(state.grid, foot, params, scratch.field);
    sim.diffuse(state.grid, params, scratch.field);
    sim.spill(state.grid, params, scratch.field);
    const waterDecayed = sim.decay(state.grid, params);
    const seeding = state.plants.plant.filter((plant) => plant.seed !== null);
    const fed = sim.feed(state, params, [species], scratch.plants);
    seen.lost += seeding.filter((plant) => plant.dead).length;
    const ripe = state.plants.plant.filter((plant) => sim.hasRipeSeed(plant));
    const paid = ripe.map((plant) => sim.openProjects(plant).find(({ action }) => action === 'seed').paid);
    const holdings = ripe.map((plant) => sim.plantEnergy(plant));
    const count = state.count;
    const { sown, energyLost } = sim.sow(state, params, [species], scratch.seeds);
    const children = state.plants.plant.slice(count);
    assert.equal(children.length, sown);
    ripe.forEach((plant, i) => {
      assert.equal(plant.seed, null, `step ${k}: parent ${i} keeps its seed`);
      close(holdings[i] - sim.plantEnergy(plant), paid[i], `step ${k}, loss of parent ${i}`, 1e-11);
    });
    // The seedlings stand in the order of their parents, and what those paid for the others is lost.
    let next = 0;
    for (const child of children) {
      while (next < paid.length && Math.abs(paid[next] - sim.plantEnergy(child)) > 1e-11) next++;
      assert.ok(next < paid.length, `step ${k}: no parent paid ${sim.plantEnergy(child)}`);
      seen.prices.add(paid[next++].toFixed(6));
    }
    const sum = (list) => list.reduce((total, x) => total + x, 0);
    close(energyLost, sum(paid) - sum(children.map((child) => sim.plantEnergy(child))), `step ${k}: lost seeds`, 1e-9);
    seen.blind += ripe.length - sown;
    sim.spawn(state, params, [species], scratch.seeds);
    const energySeeded = state.plants.plant.slice(count + sown).reduce((sum, plant) => sum + sim.plantEnergy(plant), 0);
    books.check({ waterDeposited, waterDecayed, ...fed, energyLost: fed.energyLost + energyLost, energySeeded },
      `step ${k}`);
    seen.sown += sown;
    seen.otherStore += children.filter((child) => Math.abs(child.energy - store) > 0.1).length;
  }
  console.log(`changing glade: ${seen.sown} sown, ${seen.otherStore} paid at another price, ${seen.lost} lost with ` +
    `their plant, worst relative imbalance ${books.worst().toExponential(1)}`);
  assert.ok(seen.sown > 30 && seen.otherStore > 10 && seen.lost > 10 && seen.prices.size > 4 && seen.blind > 30,
    JSON.stringify(seen));
});

test('a plant with a ripe seed rests, and takes a full decision at the turn after the seed left', async () => {
  const engine = await loadEngine();
  const { species, plant, bed } = seeder(engine);
  plant.energy = 15;
  for (let k = 0; k < 200; k++) feed(engine, plant, species, bed);
  const decides = () => decidedIn(plant, () => feed(engine, plant, species, bed));
  assert.ok(engine.hasRipeSeed(plant));
  assert.equal(decides(), false, 'ripe and well supplied, it rests');
  engine.releaseSeed(plant);
  assert.equal(decides(), true, 'the next turn decides');
  assert.ok(seedOf(engine, plant).paid > 0, 'and starts the next seed');
});

test('the energy of blind seeds that find no room is in the books of the step', async () => {
  const sim = await loadSim();
  const { validateSpecies } = await loadEngine();
  const species = validateSpecies(makeStemmed({ seedEnergy: 0.75, seedRange: 700 }));
  const params = await presetWith('walking', {});
  const { state, scratch } = sim.resetState(params, square(300));
  const books = follow(sim, state);
  let blind = 0;
  for (let k = 1; k <= 20 * 60; k++) {
    const holding = state.plants.plant.filter((plant) => plant.seed !== null);
    const stats = sim.step(state, { x: 0, y: 0, z: 100 }, params, [species], scratch);
    books.check(stats, `step ${k}`);
    blind += holding.filter((plant) => plant.seed === null && !plant.dead).length - stats.sown;
  }
  assert.ok(blind > 20, `${blind} blind seeds`);
});

test('a seed that no longer pays for a seedling of its species is lost with its energy', async () => {
  const sim = await loadSim();
  const { createStock, stockDefaults } = await import('../public/worlds/glade/species/stock.mjs');
  const cheap = { ...stockDefaults(), seed_store: 0, seed_range_mm: 300 };
  const params = await presetWith('standing', { min_spacing_mm: 0, lambda_max: 1 });
  const [small, large] = [createStock(cheap), createStock({ ...cheap, leaf_mm: 200 })];
  const { state, scratch } = sim.resetState(params, square(1000));
  sim.appendPlant(state, [small], 0, 0, 0, 100);
  const parent = state.plants.plant[0];
  // The plant grows and pays a seed at the small size; nothing is sown meanwhile.
  for (let k = 0; k < 60 * 60 && !sim.hasRipeSeed(parent); k++) {
    state.grid.density.fill(params.water_cap);
    sim.feed(state, params, [small], scratch.plants);
  }
  assert.ok(sim.hasRipeSeed(parent), 'no ripe seed within 60 s');
  const paid = sim.paidForSeed(parent);
  assert.ok(paid < large.seedling.leaf_area + 1, `${paid} paid, ${large.seedling.leaf_area} of leaf now`);
  // One turn in every step, so the parent is due.
  params.dt = EVERY_STEP;
  const books = follow(sim, state);
  const stats = sim.step(state, null, params, [large], scratch);
  books.check(stats, 'the step');
  assert.equal(stats.sown, 0);
  assert.ok(stats.energyLost >= paid - 1e-9, `${stats.energyLost} lost, ${paid} paid`);
  assert.ok(!sim.hasRipeSeed(parent));
});

test('a plant\'s seeds grow into its own species, whatever the share of the automatic ones', async () => {
  const sim = await loadSim();
  for (const [kind, share] of [[sim.KINDS.grass, 1], [sim.KINDS.stock, 0]]) {
    // Below validation on purpose: no automatic seeds.
    const params = { ...await presetWith('walking', { flower_share: share }), lambda_max: 0 };
    const speciesList = sim.createSpeciesList(params);
    const { state, scratch } = sim.resetState({ ...params, lambda_max: 1 }, square(1000));
    sim.appendPlant(state, speciesList, kind, 0, 0, 100);
    for (let k = 0; k < 60 * 60 && state.count < 5; k++) {
      state.grid.density.fill(params.water_cap);
      sim.step(state, null, params, speciesList, scratch);
    }
    assert.equal(state.count, 5);
    const { plant, kind: kinds } = state.plants;
    assert.deepEqual([...kinds.subarray(0, 5)], Array(5).fill(kind));
    assert.deepEqual(plant.map(({ rest }) => rest.species).filter((of) => of !== null && of !== speciesList[kind]), []);
  }
});
