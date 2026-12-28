// Roots (GM14, GM29, GM31, GM33): the root project and its return, its upkeep, the ground the units reach and draw
// from, the books while the root values change, and what a full store gets for a dropped leaf.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  L, loadEngine, fixedSpecies, shootSymbol, createBed, step, feed, allLeaves, close, held, checkBooks, forgetRest,
  setRoof,
} = require('./helpers/glade-engine-species.js');
const { loadSim, addPlant, presetWith, follow, withoutEars } = require('./helpers/glade-sim');

const MAIN = shootSymbol(0, [0, 0, 0], 0, 0);
/** A 1 x 1 m arena of 20 x 20 cells. */
const PATCH = { x: [0, 1000], y: [0, 1000], z: [0, 2500] };
/** Cell area in m². */
const AREA = 0.05 * 0.05;

const rootOf = (engine, plant) => engine.openProjects(plant).find((project) => project.action === 'root');

/** A plant of one leaf that can grow nothing but roots, with no water stored: scarce enough to make a root pay. */
function rootedPlant(engine, values = {}) {
  const defaults = { uptake: 0.055, rootUpkeep: 0.02, seedWater: 0 };
  const species = fixedSpecies([MAIN, L()], { ...defaults, ...values });
  return { species, plant: engine.createPlant(species, 1), bed: createBed(engine, species, { extinction: 0 }) };
}

/** A step that pays the leaf's water, on ground that could give the units `supply` and one more `supplyOneMore`. */
const watered = (engine, { plant, species, bed }, supply, supplyOneMore, dt = 0.1) => {
  const { flows } = species.organs.leaf;
  const water = (flows.water + flows.photoWater) * dt;
  return { ...step(engine, plant, species, bed, { water, supply, supplyOneMore, dt }), water };
};

test('the root project returns the water one more unit brings, less its upkeep, and is paid into a unit', async () => {
  const engine = await loadEngine();
  const set = rootedPlant(engine, { seedEnergy: 15 });
  const { plant, species } = set;
  const rate = 8 / (3 * species.phyllochron_s);
  assert.equal(plant.units, 1);
  close(engine.plantEnergy(plant), 15 + 1 + 1, 'store, first leaf and first unit');
  assert.equal(rootOf(engine, plant), undefined);
  let steps = 0;
  let partly = 0;
  while (plant.units === 1 && steps < 200) {
    steps++;
    const paid = rootOf(engine, plant)?.paid ?? 0;
    const before = held(engine, plant);
    const result = watered(engine, set, 0.01, 0.06);
    checkBooks(engine, plant, before, result, result.water, `step ${steps}`);
    assert.equal(result.births, 0);
    const root = rootOf(engine, plant);
    if (root === undefined) break;
    assert.equal(root.cost, 8);
    assert.equal(root.light, null);
    const { energy: e, water: w } = plant.prices;
    const left = 8 - paid;
    const delay = left / rate;
    const worth = (w.value / w.interest) * (1 + w.interest) ** -delay * (0.06 - 0.01) -
      (e.value / e.interest) * (1 + e.interest) ** -delay * 0.02;
    close(root.ratio, worth / (left * e.value), `return with ${left} left`);
    assert.ok(root.paid - paid <= rate * 0.1 + 1e-12, `paid ${root.paid - paid} in a step`);
    if (root.paid > 0) partly++;
  }
  assert.equal(plant.units, 2);
  assert.ok(partly > 1 && steps === Math.ceil(3 * species.phyllochron_s / 0.1),
    `paid over ${partly} of ${steps} steps`);
  close(plant.rootEnergy, 9, 'energy in the roots');
  assert.equal(plant.root, null);
  watered(engine, set, 0.01, 0.06);
  assert.equal(rootOf(engine, plant).cost, 27, 'the next unit');
  assert.equal(engine.openProjects(plant).filter((project) => project.action === 'root').length, 1);
});

test('a unit that would bring no water is worth minus its upkeep, also where the wider ground holds less', async () => {
  const engine = await loadEngine();
  const set = rootedPlant(engine, { seedEnergy: 15 });
  watered(engine, set, 0.05, 0.01);
  const { energy: e } = set.plant.prices;
  const delay = 3 * set.species.phyllochron_s;
  const root = rootOf(engine, set.plant);
  close(root.ratio, -(e.value / e.interest) * (1 + e.interest) ** -delay * 0.02 / (8 * e.value), 'return');
  assert.equal(root.paid, 0);
});

test('a root project keeps its cost, and a change of cost_power moves no energy', async () => {
  const engine = await loadEngine();
  const set = rootedPlant(engine, { seedEnergy: 15 });
  watered(engine, set, 0.01, 0.06);
  assert.equal(rootOf(engine, set.plant).cost, 8);
  const cheap = { ...set, species: { ...set.species, roots: { ...set.species.roots, cost_power: 1 } } };
  for (let k = 0; k < 100 && set.plant.units === 1; k++) {
    const before = held(engine, set.plant);
    const result = watered(engine, cheap, 0.01, 0.06);
    checkBooks(engine, set.plant, before, result, result.water, `cheap step ${k}`);
    if (set.plant.units === 1) assert.equal(rootOf(engine, set.plant).cost, 8);
  }
  close(set.plant.rootEnergy, 9, 'the unit cost what it was opened with');
  watered(engine, cheap, 0.01, 0.06);
  assert.equal(rootOf(engine, set.plant).cost, 3, 'unit 3 at power 1');
  close(set.plant.rootEnergy, 9, 'and the power does not revalue the old ones');
});

test('an unpaid root takes the cost of the present values at the next step, a paid one keeps its own', async () => {
  const engine = await loadEngine();
  const set = rootedPlant(engine, { seedEnergy: 15 });
  const { plant, species } = set;
  /** A step with `cost_power`, on ground where one unit more brings `more`; no energy moves but what it books. */
  const at = (costPower, more) => {
    const of = { ...set, species: { ...species, roots: { ...species.roots, cost_power: costPower } } };
    const before = held(engine, plant);
    const result = watered(engine, of, 0.01, more);
    checkBooks(engine, plant, before, result, result.water, `cost power ${costPower}, ${more} with one more`);
    const { cost, paid } = rootOf(engine, plant);
    return [cost, paid];
  };
  // A unit that would bring nothing is not paid.
  assert.deepEqual(at(3, 0.01), [8, 0]);
  assert.deepEqual(at(8, 0.01), [256, 0]);
  assert.deepEqual(at(1, 0.01), [2, 0]);
  assert.deepEqual(at(3, 0.01), [8, 0]);
  const [cost, paid] = at(3, 0.06);
  assert.ok(cost === 8 && paid > 0 && paid < 8, `${paid} of ${cost}`);
  assert.deepEqual(at(8, 0.01), [8, paid]);
});

test('the upkeep of the roots is paid, priced and leaves its room in the store', async () => {
  const engine = await loadEngine();
  // Three units cost more upkeep than the leaf does, and one more would bring nothing.
  const set = rootedPlant(engine, { rootUpkeep: 0.05, seedWater: 0.1 });
  const { plant, species } = set;
  Object.assign(plant, { units: 3, rootEnergy: 36 });
  for (let k = 0; k < 20; k++) feed(engine, plant, species, set.bed);
  const before = { water: plant.water, energy: plant.energy, income: plant.income, inflow: plant.inflow, units: 3 };
  const result = feed(engine, plant, species, set.bed);
  const upkeep = (species.organs.leaf.flows.upkeep + 3 * 0.05) / 6;
  close(result.energyUsed, upkeep, 'upkeep of leaf and roots');
  const inflow = (before.inflow + result.water * 6) / 2;
  const expected = engine.price((plant.water + result.waterUsed + Math.max(inflow, 3 * 0.055) * 3) / (0.0075 * 3), 0.5,
    0.02, species.decisions.rates);
  close(plant.prices.water.value, expected.value * 1.225 / 0.0075, 'water value', 1e-6);
  const wanted = (species.organs.leaf.flows.upkeep + 3 * 0.05 + 1 / species.phyllochron_s) * 3;
  const price = engine.price((before.energy + before.income * 3) / wanted, 0, 0.3, species.decisions.rates);
  close(plant.prices.energy.value, price.value, 'energy value', 1e-9);
  // Room for what it makes only if the roots' upkeep, which leaves the store in the same step, counts.
  plant.energy = species.energy.store_max - result.energyMade + upkeep / 2;
  // A full decision, not the resting turn that a nearly full store would get.
  forgetRest(plant);
  assert.equal(feed(engine, plant, species, set.bed).energyMade, result.energyMade);
});

test('without energy for all, the roots are served first and the leaf goes without its upkeep', async () => {
  const engine = await loadEngine();
  const set = rootedPlant(engine, { rootUpkeep: 0.07, income: 1e-9, photoShare: 0, seedEnergy: 0 });
  const { plant } = set;
  Object.assign(plant, { units: 3, rootEnergy: 36 });
  // Energy for the upkeep of one root unit of three, and none for the leaf.
  plant.energy = 0.07 * 0.5;
  watered(engine, set, 0, 0, 0.5);
  close(allLeaves(plant)[0].health, 1 - 0.5 / 20, 'health of the leaf');
  close(plant.rootHealth, 1 - (2 / 3) * 0.5 / 20, 'health of the roots');
});

test('a plant asks for the uptake of all its units, and a death takes them with what was paid', async () => {
  const engine = await loadEngine();
  const set = rootedPlant(engine, { seedEnergy: 15, photoShare: 0 });
  const { plant, species, bed } = set;
  Object.assign(plant, { units: 4, rootEnergy: 100, need: 100 });
  close(engine.demand(plant, species, 0.5), 4 * 0.055 * 0.5, 'demand');
  Object.assign(plant, { units: 1, rootEnergy: 1 });
  watered(engine, set, 0.01, 0.06);
  const { paid } = rootOf(engine, plant);
  assert.ok(paid > 0);
  plant.water = 0;
  allLeaves(plant)[0].health = 0.01;
  const energy = plant.energy;
  const before = engine.plantEnergy(plant);
  const result = step(engine, plant, species, bed, { dt: 0.1 });
  assert.ok(plant.dead);
  close(result.energyLost + result.energyUsed, before, 'all of it is gone', 1e-11);
  assert.ok(result.energyLost > energy + paid);
  assert.deepEqual([plant.units, plant.rootEnergy, plant.root, plant.energy], [0, 0, null, 0]);
  assert.deepEqual(engine.openProjects(plant), []);
  assert.equal(engine.demand(plant, species, 1), 0);
  assert.equal(engine.plantEnergy(plant), 0);
});

/** The cells within the reach of `units`, and of one more, by looking at every cell. */
function searchAll(grid, x, y, reachMm, units) {
  const within = (n) => Array.from(grid.density.keys()).filter((c) => {
    const dx = grid.x0 + (c % grid.nx + 0.5) * grid.h - x;
    const dy = grid.y0 + (Math.floor(c / grid.nx) + 0.5) * grid.h - y;
    return dx * dx + dy * dy <= (reachMm * Math.sqrt(n)) ** 2;
  });
  const ix = Math.min(grid.nx - 1, Math.floor((x - grid.x0) / grid.h));
  const iy = Math.min(grid.ny - 1, Math.floor((y - grid.y0) / grid.h));
  const own = iy * grid.nx + ix;
  const near = within(units);
  if (near.length === 0) near.push(own);
  const wider = new Set([...near, ...within(units + 1)]);
  return { near: near.sort((a, b) => a - b), all: [...wider].sort((a, b) => a - b) };
}

const sorted = (cells) => [...cells].sort((a, b) => a - b);

test('the reached cells are those a search of the whole grid finds, also at the edges and for h 200', async () => {
  const sim = await loadSim();
  let alone = 0;
  for (const h of [50, 200]) {
    const { grid } = sim.createState({ ...sim.defaultParams(), h }, { ...PATCH, x: [0, 1200], y: [0, 800] });
    const points = [[0, 0], [1200, 800], [1, 799], [1199, 1], [600, 400], [625, 425], [337.5, 12], [999, 401]];
    for (const [x, y] of points) {
      for (const reachMm of [0, 20, 56, 130, 400]) {
        for (const units of [1, 2, 5, 9]) {
          const { cells, near } = sim.findReach(grid, x, y, reachMm, units);
          const expected = searchAll(grid, x, y, reachMm, units);
          const what = `h ${h}, at ${x}, ${y}, reach ${reachMm}, ${units} units`;
          assert.deepEqual(sorted(cells.subarray(0, near)), expected.near, what);
          assert.deepEqual(sorted(cells), expected.all, what);
          if (near === 1 && expected.near.length === 1 && reachMm < 30) alone++;
        }
      }
    }
  }
  assert.ok(alone > 0);
});

test('the first unit draws from the four cells around the plant, the others evenly from those reached', async () => {
  const sim = await loadSim();
  const { grid } = sim.createState(sim.defaultParams(), PATCH);
  grid.density.fill(1000);
  const bil = sim.createBilinear();
  // On the centre of cell 210, so the first unit draws from it alone.
  const { cells, near } = sim.findReach(grid, 525, 525, 56, 4);
  close(sim.drawRoots(grid, 525, 525, 4, cells, near, 0.4, bil), 0.4, 'taken');
  const asked = 0.3 / near;
  for (let c = 0; c < grid.density.length; c++) {
    const reached = cells.subarray(0, near).includes(c) ? asked : 0;
    close(grid.density[c], 1000 - (reached + (c === 210 ? 0.1 : 0)) / AREA, `cell ${c}`, 1e-9);
  }
  // A short cell gives what it has, and no other makes up for it.
  grid.density.fill(1000);
  grid.density[cells[1]] = 0.001 / AREA;
  close(sim.drawRoots(grid, 525, 525, 4, cells, near, 0.4, bil), 0.4 - asked + 0.001, 'taken from a short cell');
  assert.equal(grid.density[cells[1]], 0);
  grid.density.fill(1000);
  close(sim.drawRoots(grid, 525, 525, 1, cells, near, 0.4, bil), 0.4, 'one unit');
  assert.equal(grid.density.filter((d) => d !== 1000).length, 1);
});

/** A state of the standing preset with plants at `places`, and what the tests drive it with. */
async function setUp(places, grass = {}) {
  const sim = await loadSim();
  const defaults = await presetWith('standing', {});
  const params = { ...defaults, grass: { ...defaults.grass, ...grass } };
  const species = sim.createGrass(params.grass);
  const state = sim.createState(params, PATCH);
  const scratch = sim.createPlantScratch(state);
  for (const [x, y] of places) addPlant(sim, state, species, x, y);
  return { sim, params, species, state, scratch };
}

/** Gives plant `i` as many units as `units`, as if it had paid 1 each. */
function root(state, i, units) {
  Object.assign(state.plants.plant[i], { units, rootEnergy: units });
}

test('a drink asks for the uptake of all units', async () => {
  const t = await setUp([[525, 525]]);
  const { sim, state, species } = t;
  root(state, 0, 4);
  state.plants.plant[0].need = 100;
  state.grid.density.fill(1e6);
  const before = sim.totalWater(state.grid);
  // The plant's turn, owed 40 steps.
  state.tick = 39;
  state.plants.owed[0] = 39 / 240;
  sim.feed(state, { ...t.params, dt: 1 / 240 }, [species], t.scratch);
  close(before - sim.totalWater(state.grid), 4 * species.roots.uptake / 6, 'drunk', 1e-9);
});

/** Throws unless the cells every living plant draws from are those found anew for where it is and what it has. */
function assertCells({ sim, state }, reachMm, what) {
  const pool = state.plants;
  assert.ok(pool.cells.length <= state.count, `${what}: ${pool.cells.length} lists`);
  for (let i = 0; i < state.count; i++) {
    const { dead, units } = pool.plant[i];
    if (dead) continue;
    const cells = sim.reachCells(state, i, reachMm);
    const fresh = sim.findReach(state.grid, pool.x[i], pool.y[i], reachMm, units);
    assert.deepEqual([pool.near[i], [...cells]], [fresh.near, [...fresh.cells]], `${what}: plant in slot ${i}`);
  }
}

test('cells stay with their plants through removal and growth of the pool, and follow reach and units', async () => {
  const places = Array.from({ length: 8 }, (_, i) => [60 + 115 * i, 90 + 100 * i]);
  const t = await setUp(places);
  const { sim, state, species } = t;
  const still = { ...t.params, dt: 1 / 240 };
  /** One engine interval, so that every plant has its turn. */
  const run = (of = species) => {
    for (let k = 0; k < sim.engineInterval(still.dt); k++) sim.feed(state, still, [of], t.scratch);
  };
  state.plants.plant.forEach((_, i) => root(state, i, 1 + i % 4));
  run();
  assert.equal(state.plants.cells.filter(Boolean).length, 8);
  assertCells(t, 56, 'at the start');
  for (const i of [0, 3]) state.plants.plant[i].gone = true;
  run();
  assert.equal(state.count, 6);
  assertCells(t, 56, 'after compaction');
  // A slot that was freed is used again by a plant elsewhere with as many units.
  root(state, 5, 1);
  run();
  state.plants.plant[5].gone = true;
  run();
  addPlant(sim, state, species, 800, 120);
  assertCells(t, 56, 'in a used slot');
  sim.ensureCapacity(state, state.capacity + 1);
  assertCells(t, 56, 'after growth');
  const wide = sim.createGrass({ ...t.params.grass, root_reach_mm: 130 });
  run(wide);
  assert.ok(state.plants.near[0] > 10, `${state.plants.near[0]} cells`);
  assertCells(t, 130, 'after a change of reach');
  root(state, 1, 9);
  run(wide);
  assertCells(t, 130, 'after new units');
});

/** A species with other root values every time, the extremes of cost and reach among them. */
const ROOT_SETS = [
  {}, { root_uptake: 0.5, root_upkeep: 0.08 }, { root_reach_mm: 200, root_cost_power: 1 }, { root_upkeep: 0.5 },
  { root_reach_mm: 0, root_cost_power: 6 }, { root_uptake: 0.001, root_upkeep: 0.005 },
  { root_uptake: 3, root_cost_power: 2 },
];

/** Runs the standing glade under a foot and then without, changing the root values every half second. */
async function changingRun() {
  const t = await setUp([]);
  const { sim, state, params } = t;
  const all = ROOT_SETS.map((values) => sim.createGrass({ ...params.grass, ...values }));
  const books = follow(sim, state);
  const scratch = sim.createStepScratch(state);
  // From the lift on the ground dries quickly, so that plants die with what they hold.
  const dry = { ...params, ground_half_life_s: 1 };
  const seen = { units: 0, openAtLoss: 0, gone: 0 };
  for (let k = 0; k < 45 * 60; k++) {
    const species = all[Math.floor(k / 30) % all.length];
    const foot = k < 20 * 60 ? { x: 500, y: 500, z: 100 } : null;
    const rooted = state.plants.plant.filter((plant) => !plant.dead && plant.root !== null)
      .map((plant) => ({ plant, units: plant.units }));
    const { count } = state;
    books.check(sim.step(state, foot, foot ? params : dry, [species], scratch), `step ${k}`);
    seen.openAtLoss += rooted.filter(({ plant, units }) => plant.units < units).length;
    seen.gone += Math.max(0, count - state.count);
    assert.ok(state.grid.density.every((d) => d >= 0), `a cell below zero at step ${k}`);
    for (let i = 0; i < state.count; i++) {
      const plant = state.plants.plant[i];
      seen.units = Math.max(seen.units, plant.units);
    }
    if (k % 300 === 299) assertCells(t, species.roots.reach_mm, `step ${k}`);
  }
  return { seen, state, strings: state.plants.plant.map(sim.plantString), density: [...state.grid.density] };
}

test('both books close after every step while the root values change and plants die, and runs are equal', async () => {
  const one = await changingRun();
  assert.ok(one.seen.units > 3 && one.seen.openAtLoss > 0 && one.seen.gone > 0, JSON.stringify(one.seen));
  const two = await changingRun();
  assert.deepEqual([two.strings, two.density], [one.strings, one.density]);
});

/**
 * Living area of a lone plant on ground held at `density` water/m². With `pinned` its units draw from the cells of a
 * single one, so that they add uptake and no reach.
 */
async function scarceSize(density, pinned) {
  const t = await setUp([[525, 525]]);
  const { sim, state, params, scratch } = t;
  // Seeds would take the energy that shows what the water allows.
  const species = withoutEars(t.species);
  const one = sim.findReach(state.grid, 525, 525, species.roots.reach_mm, 1);
  for (let k = 0; k < 40 * 60; k++) {
    state.grid.density.fill(density);
    if (pinned) {
      const pool = state.plants;
      pool.cells[0] = one.cells.subarray(0, one.near);
      pool.near[0] = one.near;
      pool.foundUnits[0] = pool.plant[0].units;
      pool.foundReach[0] = species.roots.reach_mm;
    }
    sim.feed(state, params, [species], scratch);
  }
  return { size: sim.livingSize(state.plants.plant[0]), units: state.plants.plant[0].units };
}

test('on scarce water a plant whose units reach further grows larger than one whose units only take faster',
  async () => {
    const reaching = await scarceSize(12, false);
    const taking = await scarceSize(12, true);
    console.log(`scarce water: ${reaching.size.toFixed(1)} leaves on ${reaching.units} units that reach, ` +
      `${taking.size.toFixed(1)} on ${taking.units} that do not`);
    assert.ok(reaching.size > 1.2 * taking.size, `${reaching.size} against ${taking.size}`);
  });

/**
 * Plants with a leaf at the end of each of `shoots` shoots that has an older one below it, under `shade`, one step
 * after their store was set `below` the cap. Returns what the step dropped and the worth of each older leaf.
 */
function dropUnder(engine, shoots, shade, below) {
  const side = [{ kind: '[' }, shootSymbol(1, [0.3, 0, 0], 0, 0), L(0.8), L(0.6), { kind: ']' }];
  const symbols = [MAIN, L(0.8), L(0.6), ...(shoots === 2 ? side : [])];
  const species = fixedSpecies(symbols, { seedWater: 0.1, seedEnergy: 15 });
  const plant = engine.createPlant(species, 1);
  const bed = createBed(engine, species);
  for (let k = 0; k < 12; k++) feed(engine, plant, species, bed);
  engine.addCanopy(bed.map, shade);
  plant.energy = species.energy.store_max - below;
  const stored = plant.energy;
  const older = plant.shoots.map((shoot) => shoot.leaves[0]);
  const result = feed(engine, plant, species, bed);
  const room = Math.max(0, species.energy.store_max - (stored + result.energyMade - result.energyUsed));
  return { drops: result.drops, room, plant, species, older };
}

test('a full store drops no leaf for a gain it cannot take', async () => {
  const engine = await loadEngine();
  const { flows } = fixedSpecies([MAIN, L()]).organs.leaf;
  const seen = { keptFull: 0, droppedWithRoom: 0, droppedFull: 0 };
  for (let shade = 0; shade <= 3; shade += 0.05) {
    const full = dropUnder(engine, 1, shade, -1);
    const empty = dropUnder(engine, 1, shade, 5);
    assert.equal(full.room, 0);
    // The store of the full plant takes nothing back, so it drops only what is worth less than nothing.
    if (full.drops === 1) {
      seen.droppedFull++;
      const worth = engine.yieldWorth(engine.presentValues(full.plant.prices, 0), flows, 0, 0.8);
      assert.ok(worth < 0, `shade ${shade}`);
    } else if (empty.drops === 1) {
      seen.keptFull++;
    }
    if (empty.drops === 1) seen.droppedWithRoom++;
  }
  assert.ok(seen.keptFull > 0 && seen.droppedWithRoom > seen.keptFull, JSON.stringify(seen));
});

test('leaves dropped in one step share the room in the store', async () => {
  const engine = await loadEngine();
  let shared = 0;
  for (let shade = 0; shade <= 3; shade += 0.01) {
    const [full, narrow, ample] = [-1, 0.18, 5].map((below) => dropUnder(engine, 2, shade, below));
    // There is room for less than one leaf gives back, so the first leaf dropped takes it all and any other must be
    // worth less than nothing, as beside a full store.
    assert.ok(narrow.room < 0.24, `room ${narrow.room}`);
    assert.ok(narrow.drops <= full.drops + 1, `shade ${shade}: ${narrow.drops} drops, ${full.drops} when full`);
    if (ample.drops === full.drops + 2) shared++;
  }
  assert.ok(shared > 0, 'no shade at which both leaves are worth something, yet less than what they give back');
});

test('with the root values at their slider minimum a plant without water or light is still gone in time', async () => {
  const engine = await loadEngine();
  const { SPECIES, SPECIES_NAMES } = await loadSim();
  // In the dark its store is kept empty, as what its dropped leaves give back would pay the upkeep for hours.
  const cases = { dry: { share: 0 }, dark: { share: 1 } };
  for (const name of SPECIES_NAMES) {
    const { values, defaults, rates, create } = SPECIES[name];
    const least = Object.fromEntries(['root_upkeep', 'root_water']
      .map((key) => [key, values.find((spec) => spec.key === key).min]));
    for (const [preset, own] of Object.entries(rates)) {
      for (const [end, { share }] of Object.entries(cases)) {
        const species = create({ ...defaults(), ...own, ...least });
        const plant = engine.createPlant(species, 1);
        const bed = createBed(engine, species, { widens: true });
        for (let k = 0; k < 60; k++) feed(engine, plant, species, bed);
        assert.ok(!plant.dead && plant.units > 0, `${name} ${preset}`);
        if (end === 'dark') setRoof(engine, bed, true);
        let steps = 0;
        for (; !plant.gone && steps < 1800; steps++) {
          if (end === 'dark') plant.energy = 0;
          feed(engine, plant, species, bed, share);
        }
        assert.ok(plant.gone, `${name} ${preset} ${end}: ${plant.units} root units after ${steps} steps`);
      }
    }
  }
});
