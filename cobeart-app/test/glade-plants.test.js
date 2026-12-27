// Glade plants (public/worlds/glade/sim/plants.mjs and seeding.mjs, ES modules): drinks, engine steps, removal and
// spawning.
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
 * @param {object} [overrides] params, with `grass` merged into the walking grass values; no flowers by default
 * @param {object} [arena]
 */
const setup = async ({ grass = {}, ...overrides } = {}, arena = SMALL) => {
  const sim = await loadSim();
  const defaults = sim.defaultParams();
  const params = { ...defaults, flower_share: 0, ...overrides, grass: { ...defaults.grass, ...grass } };
  const state = sim.createState(params, arena);
  const species = sim.createGrass(params.grass);
  const scratch = sim.createPlantScratch(state);
  const seeds = sim.createSeedScratch(state);
  const add = (x, y, options) => addPlant(sim, state, species, x, y, options);
  const feed = () => sim.feed(state, params, [species], scratch);
  /** Water plant `i`'s leaves are expected to need over one engine interval. */
  const needOf = (i) => state.plants.plant[i].need * sim.engineIntervalS(params.dt);
  /**
   * The next feed is the turn of plant `i`, owed one engine interval, and of no plant with another id in it. Returns
   * the water that feed took from the ground.
   */
  const turn = (i) => {
    const n = sim.engineInterval(params.dt);
    state.tick = n - 1 - (state.plants.id[i] % n);
    state.plants.owed[i] = (n - 1) * params.dt;
    const before = sim.totalWater(state.grid);
    feed();
    return before - sim.totalWater(state.grid);
  };
  return { sim, params, state, species, scratch, seeds, add, feed, needOf, turn };
};

/** Water one root unit, a plant's at the start, can take over one engine interval. */
const absorbOf = ({ sim, species, params }) => species.roots.uptake * sim.engineIntervalS(params.dt);
const near = (got, want, what, tolerance = 1e-12) =>
  assert.ok(Math.abs(got - want) <= tolerance, `${what}: ${got} != ${want}`);

/** An engine step no plant of these tests reaches in its first feed. */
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

test('a plant drinks on its turn alone, just before its engine step, what it wants for the time owed', async () => {
  const t = await setup();
  const { state, sim, species, params } = t;
  t.add(AT, AT);
  const [plant] = state.plants.plant;
  state.grid.density.fill(1e6);
  const before = sim.totalWater(state.grid);
  const start = plant.water;
  for (let k = 0; k < 9; k++) assert.equal(t.feed().waterUsed, 0);
  assert.equal(plant.time, 0, 'id 0 has its turn at tick 10');
  assert.equal(sim.totalWater(state.grid), before);
  near(state.plants.owed[0], 9 * params.dt, 'owed');
  const wanted = sim.demand(plant, species, 10 * params.dt);
  const { waterUsed } = t.feed();
  near(plant.time, 10 * params.dt, 'the step got the time owed');
  assert.equal(state.plants.owed[0], 0);
  near(before - sim.totalWater(state.grid), wanted, 'drunk', 1e-9);
  near(plant.water + waterUsed, start + wanted, 'the drink went into the plant', 1e-12);
});

test('a plant drinks its need and what fills its reserve, at most its uptake in all; a dead one nothing', async () => {
  const t = await setup();
  const { state, species } = t;
  const absorb = absorbOf(t);
  for (let k = 0; k < 4; k++) t.add(100 * k + AT, AT);
  const { plant } = state.plants;
  const reserveMax = species.water.reserve_max;
  plant[0].water = 0;
  plant[1].water = reserveMax;
  plant[2].water = reserveMax - absorb / 100;
  plant[3].dead = true;
  plant[3].water = 0;
  const needs = [1, 2].map((i) => t.needOf(i));
  state.grid.density.fill(1e6);
  near(t.turn(0), absorb, 'empty reserve', 1e-9);
  near(t.turn(1), needs[0], 'full reserve', 1e-9);
  near(t.turn(2), needs[1] + absorb / 100, 'nearly full reserve', 1e-9);
  const ground = [...state.grid.density];
  assert.equal(t.turn(3), 0);
  assert.deepEqual([...state.grid.density], ground);
});

test('of two plants that share ground, the one whose turn comes first takes what is there', async () => {
  const t = await setup({ grass: { root_reach_mm: 0 } });
  const { state } = t;
  t.add(AT, AT, { seed: 5 });
  t.add(AT, AT, { seed: 5 });
  // What the younger will want at its turn, owed 9 steps.
  const wanted = t.sim.demand(state.plants.plant[1], t.species, 9 * t.params.dt);
  state.grid.density[0] = (1.5 * wanted) / AREA;
  const ground = () => state.grid.density[0] * AREA;
  for (let k = 0; k < 8; k++) t.feed();
  near(ground(), 1.5 * wanted, 'nobody has drunk');
  // Id 1 has its turn at tick 9, id 0 at tick 10; each is owed the steps up to its own turn.
  t.feed();
  near(ground(), 0.5 * wanted, 'the younger, owed 9 steps, comes first', 1e-9);
  t.feed();
  near(ground(), 0, 'the older gets the rest', 1e-9);
  near(state.plants.plant[1].inflow, 0.5 * wanted / (9 * t.params.dt), 'the first got all it wanted', 1e-9);
  assert.ok(state.grid.density[0] >= 0);
});

test('a plant that starved draws nothing from ground that is wet again', async () => {
  const t = await setup();
  const { state } = t;
  t.add(AT, AT);
  grow(t, 2);
  const [plant] = state.plants.plant;
  for (let k = 0; k < 6000 && !plant.dead; k++) t.feed();
  assert.ok(plant.dead && !plant.gone);
  state.grid.density.fill(1e6);
  for (let k = 0; k < 20; k++) t.feed();
  assert.ok(state.count === 1 && state.grid.density.every((d) => d === 1e6));
});

test('a need above the uptake is asked only up to it', async () => {
  const t = await setup({ grass: { root_uptake: 0.01 } });
  t.add(AT, AT);
  t.state.plants.plant[0].need = 1;
  t.state.grid.density.fill(1e6);
  near(t.turn(0), absorbOf(t), 'taken', 1e-9);
});

test('a plant drinks with the units and the reach it has at its turn, not those of its last one', async () => {
  const t = await setup();
  const { sim, state, params, species } = t;
  // Off the centre of a cell, so that the first unit draws from four.
  t.add(240, 260);
  const [plant] = state.plants.plant;
  const bil = sim.createBilinear();
  sim.bilinear(state.grid, 240, 260, bil);
  const expected = (units, reachMm) => {
    const { cells, near: reached } = sim.findReach(state.grid, 240, 260, reachMm, units);
    return [...new Set([...bil.index, ...(units > 1 ? cells.subarray(0, reached) : [])])].sort((a, b) => a - b);
  };
  /** Gives the plant `units` and `need`, empties its store and feeds its turn on full ground: the cells drunk from. */
  const drunk = (units, of, need) => {
    Object.assign(plant, { units, rootEnergy: units, root: null, need, water: 0 });
    state.grid.density.fill(1e6);
    state.tick = 9;
    state.plants.owed[0] = 9 * params.dt;
    const before = sim.totalWater(state.grid);
    sim.feed(state, params, [of], t.scratch);
    near(before - sim.totalWater(state.grid), sim.demand({ ...plant, units, need, water: 0 }, of,
      sim.engineIntervalS(params.dt)), `drunk by ${units} units`, 1e-9);
    return Array.from(state.grid.density.keys()).filter((c) => state.grid.density[c] !== 1e6);
  };
  const narrow = species.roots.reach_mm;
  const wide = sim.createGrass({ ...params.grass, root_reach_mm: 130 });
  assert.notDeepEqual(expected(1, narrow), expected(4, narrow));
  assert.notDeepEqual(expected(4, narrow), expected(4, 130));
  assert.deepEqual(drunk(1, species, 0), expected(1, narrow), 'one unit, for the reserve');
  assert.deepEqual(drunk(4, species, 0), expected(4, narrow), 'after growth');
  assert.deepEqual(drunk(4, species, 100), expected(4, narrow), 'for a need above the uptake');
  assert.deepEqual(drunk(4, wide, 0), expected(4, 130), 'after a change of reach');
});

test('a well-watered plant drinks its uptake for every second it lived, whenever sown and however dt changes',
  async () => {
    const t = await setup();
    const { sim, state, species, params } = t;
    // A reserve that never fills, so that a plant wants its whole uptake at every turn.
    species.water.reserve_max = 1000;
    state.grid.density.fill(1e6);
    const born = [];
    const drunk = [];
    let elapsed = 0;
    const add = () => {
      born.push(elapsed);
      drunk.push(0);
      // Far apart and reaching no further than their own cell, so that each drinks from its own.
      t.add(100 * (born.length - 1) + AT, AT);
    };
    species.roots.reach_mm = 0;
    let taken = 0;
    for (const [dt, steps] of [[1 / 60, 23], [1 / 240, 57], [1 / 30, 8], [1 / 15, 7], [1 / 60, 31]]) {
      for (let k = 0; k < steps; k++) {
        if (k % 11 === 3 && born.length < 5) add();
        const cells = born.map((_, i) => sim.cellOf(state.grid, state.plants.x[i], AT));
        const before = cells.map((c) => state.grid.density[c]);
        sim.feed(state, { ...params, dt }, [species], t.scratch);
        cells.forEach((c, i) => { drunk[i] += (before[i] - state.grid.density[c]) * AREA; });
        elapsed += dt;
        taken++;
      }
    }
    assert.equal(state.count, 5);
    drunk.forEach((water, i) => {
      assert.equal(state.plants.plant[i].units, 1, 'the uptake stayed that of one unit');
      const paid = elapsed - born[i] - state.plants.owed[i];
      near(water, species.roots.uptake * paid, `plant ${i}, over ${taken} steps`, 1e-6);
      assert.ok(paid > 1, `plant ${i} drank for only ${paid} s`);
    });
  });

test('a plant in a used slot inherits neither the time owed nor the cells of the plant before it', async () => {
  const t = await setup();
  const { sim, state, params, species } = t;
  const fourUnits = (i) => Object.assign(state.plants.plant[i], { units: 4, rootEnergy: 4 });
  t.add(AT, AT);
  t.add(475, 475);
  state.grid.density.fill(1e6);
  fourUnits(1);
  for (let k = 0; k < 15; k++) t.feed();
  state.plants.plant[1].gone = true;
  t.feed();
  assert.equal(state.count, 1);
  // As many units as the plant before it, elsewhere.
  t.add(225, 225);
  assert.equal(state.plants.owed[1], 0);
  fourUnits(1).water = 0;
  state.grid.density.fill(1e6);
  const before = sim.totalWater(state.grid);
  // Ids 0 and 2: only the new plant has its turn at tick 18.
  state.tick = 17;
  state.plants.owed[1] = 2 * params.dt;
  t.feed();
  near(before - sim.totalWater(state.grid), 4 * species.roots.uptake * 3 * params.dt, 'drunk', 1e-9);
  const { cells, near: reached } = sim.findReach(state.grid, 225, 225, species.roots.reach_mm, 4);
  const drunkFrom = Array.from(state.grid.density.keys()).filter((c) => state.grid.density[c] !== 1e6);
  assert.deepEqual(drunkFrom, [...cells.subarray(0, reached)].sort((p, q) => p - q));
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
  state.plants.plant[0].dead = true;
  assert.deepEqual(supply(), { supply: 0, supplyOneMore: 0 });
});

test('a plant is told the supply of the ground as it was before its drink', async () => {
  // Ground that holds less than the plant asks for, so that its drink leaves none. The horizon is short enough that
  // the supply, not the inflow, decides what water is worth.
  const make = async () => {
    const t = await setup({ grass: { horizon_s: 0.2, root_reach_mm: 0 } });
    t.add(AT, AT, { seed: 5 });
    t.state.plants.plant[0].water = 0;
    t.state.grid.density[0] = t.needOf(0) / 4 / AREA;
    return t;
  };
  const t = await make();
  const twin = await make();
  const { sim, state, species, params, scratch } = twin;
  // The twin takes the same engine step, told of the ground before any drink.
  const [plant] = state.plants.plant;
  const ground = sim.totalWater(state.grid);
  const around = {
    map: state.light, own: scratch.own, place: sim.placeOf(state.plants, 0, params), water: ground,
    ...sim.supplyOf(state, 0, species),
  };
  sim.stepPlant(plant, species, around, sim.engineIntervalS(params.dt));
  near(t.turn(0), ground, 'drunk', 1e-9);
  near(t.state.plants.plant[0].prices.water.value, plant.prices.water.value, 'worth of water', 1e-6);
});

test('on a trickle that pays one plant, the one whose turn follows the longer wait lives and the other starves',
  async () => {
    // Roots that reach no further than their own cell, so that both plants drink from cell 0 alone.
    const t = await setup({ grass: { root_reach_mm: 0 } });
    const { state } = t;
    // Same seed, so both are the same plant.
    t.add(AT, AT, { seed: 5 });
    t.add(AT, AT, { seed: 5 });
    grow(t, 4);
    for (const each of state.plants.plant) assert.ok(t.sim.livingSize(each) > 2);
    for (let k = 0; k < 1200 && state.count === 2; k++) {
      // What the leaves of one plant need in a step. Id 1 drinks 9 steps after id 0 did, id 0 one step after id 1.
      state.grid.density[0] += (state.plants.plant[1].need * t.params.dt) / AREA;
      t.feed();
      assert.ok(state.grid.density[0] >= 0);
    }
    assert.deepEqual(Array.from(state.plants.id.subarray(0, state.count)), [1]);
  });

/** Two plants that share their cells, on a trickle too small for both and then on nothing. */
test('plants that share scarce ground never take more than is there, and both books close after every step',
  async () => {
    // Without seeds, which take the energy a young plant would grow with.
    const t = await setup({ grass: { seed_worth: 0 } });
    const { state, sim } = t;
    // Grass dies with its last leaf. With this seed one of the two keeps a leaf on the trickle and drinks on.
    for (let k = 0; k < 2; k++) t.add(240, 260, { seed: 1 });
    grow(t, 3);
    const books = follow(sim, state);
    let drunk = 0;
    let emptied = 0;
    for (let k = 0; k < 600; k++) {
      const supplied = k < 400 ? 0.003 : 0;
      for (let c = 0; c < 100; c++) state.grid.density[c] += supplied / 100 / AREA;
      const before = sim.totalWater(state.grid);
      const stats = t.feed();
      const taken = before - sim.totalWater(state.grid);
      assert.ok(taken >= 0 && taken <= before + 1e-12, `step ${k}: ${taken} of ${before}`);
      assert.ok(state.grid.density.every((d) => d >= 0), `a cell below zero at step ${k}`);
      drunk += taken;
      if (taken > 0 && state.grid.density[sim.cellOf(state.grid, 240, 260)] === 0) emptied++;
      books.check({ waterDeposited: supplied, waterDecayed: 0, energySeeded: 0, ...stats }, `step ${k}`);
    }
    assert.ok(drunk > 0.1 && emptied > 10, `${drunk} drunk, emptied ${emptied} times`);
  });

test('both books close through death and removal, and no shade stays', async () => {
  const t = await setup();
  const { state, sim } = t;
  for (let k = 0; k < 30; k++) t.add(AT + 100 * (k % 5), AT + 100 * (k % 3));
  grow(t, 3);
  const books = follow(sim, state);
  for (let k = 0; k < 1800; k++) {
    // A trickle that pays a fraction of the need, so plants drink up to their death; then nothing.
    const supplied = k % 3 === 0 && k < 900 ? 0.02 : 0;
    for (let c = 0; c < 100; c++) state.grid.density[c] += supplied / 100 / AREA;
    const stats = t.feed();
    books.check({ waterDeposited: supplied, waterDecayed: 0, energySeeded: 0, ...stats }, `step ${k}`);
  }
  assert.equal(state.count, 0);
  assert.ok(state.light.shade.every((a) => a === 0), 'shade is left');
});

test('a plant that dies of want of energy on wet ground loses the water it drank, and the books close', async () => {
  const t = await setup();
  const { state, sim, species } = t;
  species.organs.leaf.flows.income = 1e-9;
  t.add(AT, AT);
  const [plant] = state.plants.plant;
  plant.energy = 0;
  plant.leaves[0].health = 0.001;
  state.grid.density.fill(1e6);
  const books = follow(sim, state);
  let lost = 0;
  for (let k = 0; k < 10; k++) {
    const stats = t.feed();
    lost += stats.waterLost;
    books.check({ waterDeposited: 0, waterDecayed: 0, energySeeded: 0, ...stats }, `step ${k}`);
  }
  assert.ok(plant.dead && lost > 0, `lost ${lost}`);
});

test('the light map places a plant where, turned as and as large as the renderer draws it', async () => {
  const { sim, state, params, species } = await setup({ plant_scale: 1.3, size_jitter: 0.3 });
  const { createMeadowField, writePlantTable, syncMeadowField } = await import('../public/worlds/glade/render/field.mjs');
  const { PLANT_FLOATS } = await import('../public/worlds/glade/render/organ/leaf-layout.mjs');
  for (let k = 0; k < 5; k++) sim.appendPlant(state, [species], 0, 90 * k + 30, 80 * k + 40, 500 + k);
  const field = createMeadowField(4096);
  syncMeadowField(field, state.plants, state.count, params.size_jitter);
  const speciesList = sim.createSpeciesList(params);
  writePlantTable(field, state.plants, speciesList, sim.engineIntervalS(params.dt), params.plant_scale);
  for (let i = 0; i < state.count; i++) {
    const [x, y, rotation, mm] = field.table.data.subarray(i * PLANT_FLOATS);
    const place = sim.placeOf(state.plants, i, params);
    assert.ok(rotation > 0.01 && Math.abs(mm - 1300) > 1, `plant ${i} is turned by ${rotation}, ${mm} mm per m`);
    assert.deepEqual([place.x, place.y, place.rotation], [x, y, rotation]);
    near(place.mmPerModelMetre, mm, `size of plant ${i}`, 1e-3);
  }
});

test('extinction is live: the light map takes it from the params', async () => {
  const t = await setup();
  t.add(AT, AT);
  t.sim.feed(t.state, { ...t.params, extinction: 0.35 }, [t.species], t.scratch);
  assert.equal(t.state.light.extinction, 0.35);
});

test('compaction moves every per-slot value with its plant and drops the references of the gone', async () => {
  const t = await setup(NO_ENGINE_STEP);
  const { state } = t;
  for (let k = 0; k < 4; k++) t.add(100 * k + AT, AT);
  const pool = state.plants;
  // Plants 0 and 2 starve to their last faded leaf.
  for (const i of [0, 2]) {
    dry(t, i);
    assert.ok(pool.plant[i].gone);
  }
  for (let i = 0; i < 4; i++) pool.owed[i] = (i + 1) / 1000;
  const survivors = [1, 3].map((i) => ({
    x: pool.x[i], y: pool.y[i], id: pool.id[i], seed: pool.seed[i], owed: pool.owed[i] + t.params.dt,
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

test('several plants gone in one step: every per-slot value moves in order, and no slot keeps an old one', async () => {
  const { sim, params, state, species, scratch } = await setup(NO_ENGINE_STEP, ARENA);
  const pool = () => state.plants;
  // No plant of these ids has its turn in the first feed, which therefore only counts the time and removes.
  for (const gone of [[0], [8], [0, 8], [0, 1, 4, 6, 8], [3, 4, 5], [1, 3, 5, 7], [], [0, 1, 2, 3, 4, 5, 6, 7, 8]]) {
    state.count = 0;
    state.tick = 0;
    state.nextId = 0;
    for (const key of sim.PLAIN_KEYS) pool()[key].length = 0;
    for (let i = 0; i < 9; i++) sim.appendPlant(state, [species], 0, 100 * i + AT, AT, i);
    for (let i = 0; i < 9; i++) {
      for (const key of sim.TYPED_KEYS) if (key !== 'id') pool()[key][i] = 10 * i + sim.TYPED_KEYS.indexOf(key);
      // The last slot has no cells yet, like a plant that has not had a turn.
      if (i < 8) pool().cells[i] = new Int32Array([i]);
    }
    const slotOf = (i) => ({
      plant: pool().plant[i], cells: pool().cells[i],
      ...Object.fromEntries(sim.TYPED_KEYS.map((key) => [key, pool()[key][i]])),
    });
    const before = Array.from({ length: 9 }, (_, i) => slotOf(i));
    for (const i of gone) pool().plant[i].gone = true;
    sim.feed(state, params, [species], scratch);
    const kept = before.filter((_, i) => !gone.includes(i));
    assert.equal(state.count, kept.length, `gone ${gone}`);
    for (const key of sim.PLAIN_KEYS) assert.ok(pool()[key].length <= kept.length, `gone ${gone}: ${key} too long`);
    assert.equal(pool().plant.length, kept.length, `gone ${gone}`);
    kept.forEach((slot, i) => {
      const { plant, cells, ...values } = slotOf(i);
      assert.equal(plant, slot.plant, `gone ${gone}: plant of slot ${i}`);
      assert.equal(cells, slot.cells, `gone ${gone}: cells of slot ${i}`);
      assert.deepEqual(values, { ...Object.fromEntries(sim.TYPED_KEYS.map((key) => [key, slot[key]])),
        owed: slot.owed + params.dt }, `gone ${gone}: slot ${i}`);
    });
  }
});

test('each plant keeps its kind when older ones go and when the pool grows', async () => {
  const { sim, params, state, scratch } = await setup(NO_ENGINE_STEP, ARENA);
  const speciesList = sim.createSpeciesList(params);
  const sown = [0, 1, 1, 0, 1, 0, 0, 1];
  sown.forEach((kind, i) => sim.appendPlant(state, speciesList, kind, 100 * i, 0, i));
  const kindOf = new Map(state.plants.plant.map((plant, i) => [plant, sown[i]]));
  const kinds = () => Array.from(state.plants.kind.subarray(0, state.count));
  assert.deepEqual(kinds(), sown);
  for (const i of [0, 3, 4]) state.plants.plant[i].gone = true;
  sim.feed(state, params, speciesList, scratch);
  assert.deepEqual(kinds(), [1, 1, 0, 0, 1]);
  assert.deepEqual(state.plants.plant.map((plant) => kindOf.get(plant)), kinds());
  sim.ensureCapacity(state, state.capacity + 1);
  assert.deepEqual(kinds(), [1, 1, 0, 0, 1]);
  // A used slot takes the kind of its new plant.
  assert.equal(sim.appendPlant(state, speciesList, 0, 900, 0, 9), 5);
  assert.equal(state.plants.kind[5], 0);
  assert.throws(() => sim.appendPlant(state, speciesList, 2, 0, 0, 1), /kind is 2; give an index into the 2 species/);
  assert.equal(state.count, 6);
});

test('supplyOf writes both supplies into the object it is given, zeros for a dead plant', async () => {
  const { sim, state, species, add } = await setup();
  add(AT, AT);
  state.grid.density.fill(100);
  const into = { supply: -1, supplyOneMore: -1 };
  assert.equal(sim.supplyOf(state, 0, species, into), into);
  assert.deepEqual(into, sim.supplyOf(state, 0, species));
  assert.ok(into.supply > 0 && into.supplyOneMore > 0);
  state.plants.plant[0].dead = true;
  assert.deepEqual(sim.supplyOf(state, 0, species, into), { supply: 0, supplyOneMore: 0 });
});

test('plants that take their turns in one feed each get their own water, supply and place', async () => {
  const spots = [[-2000, -2000, 50], [0, 0, 1000], [2000, 2000, 0]];
  const glade = async (which) => {
    const t = await setup({}, ARENA);
    // Every plant has its turn in every feed.
    t.params.dt = 0.4;
    for (const k of which) {
      const [x, y, density] = spots[k];
      t.state.grid.density[t.sim.cellOf(t.state.grid, x, y)] = density;
      t.add(x, y, { seed: 7 + k });
    }
    for (let k = 0; k < 8; k++) t.feed();
    return t.state;
  };
  const together = await glade([0, 1, 2]);
  for (const k of [0, 1, 2]) {
    const alone = await glade([k]);
    const [a, b] = [together.plants.plant[k], alone.plants.plant[0]];
    for (const key of ['water', 'energy', 'units', 'inflow', 'income', 'need', 'mmPerModelMetre', 'blades',
      'values', 'prices']) {
      assert.deepStrictEqual(a[key], b[key], `${key} of plant ${k}`);
    }
  }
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
      sim.feed(state, params, [species], t.scratch);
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
  const { sim, params, state, species, seeds } = await setup({ min_spacing_mm: 0, ...overrides }, ARENA);
  let total = 0;
  for (let k = 0; k < steps; k++) {
    state.grid.density.fill(rho);
    state.count = 0;
    state.plants.plant.length = 0;
    total += sim.spawn(state, params, [species], seeds);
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

test('the share of the automatic seeds that are flowers is within 3 points of the slider', async () => {
  for (const share of [0, 0.25, 0.5, 0.8, 1]) {
    const { sim, params, state, seeds } = await setup({ min_spacing_mm: 0, flower_share: share }, ARENA);
    const speciesList = sim.createSpeciesList(params);
    const counts = [0, 0];
    while (counts[0] + counts[1] < 2000) {
      state.grid.density.fill(1e6);
      state.count = 0;
      state.plants.plant.length = 0;
      sim.spawn(state, params, speciesList, seeds);
      for (const kind of state.plants.kind.subarray(0, state.count)) counts[kind]++;
    }
    const got = counts[sim.KINDS.stock] / (counts[0] + counts[1]);
    if (share === 0 || share === 1) assert.equal(got, share);
    else assert.ok(Math.abs(got - share) <= 0.03, `${got} of ${counts[0] + counts[1]} at a share of ${share}`);
  }
});

test('the species of an automatic seed takes one draw between its place and its room, none at a share of 0 or 1',
  async () => {
    const { nextFloat } = await import('../public/worlds/glade/sim/rng.mjs');
    for (const [share, draws] of [[0, 0], [0.5, 1], [1, 0]]) {
      const { sim, params, state, species, seeds } = await setup({ flower_share: share, min_spacing_mm: 400 });
      // A plant in the middle, so that no seed finds room.
      sim.appendPlant(state, [species], 0, 250, 250, 1);
      state.grid.density.fill(1e6);
      const expected = Uint32Array.from(state.rng);
      const p = 1 - Math.exp(-1e6 * AREA * params.dt);
      for (let c = 0; c < 100; c++) {
        if (nextFloat(expected, expected) < p) for (let k = 0; k < 2 + draws; k++) nextFloat(expected, expected);
      }
      // Past validation: nearly every cell has a seed.
      const crowded = { ...params, lambda_max: 1e6 };
      assert.equal(sim.spawn(state, crowded, sim.createSpeciesList(params), seeds), 0);
      assert.deepEqual([...state.rng], [...expected], `share ${share}`);
    }
  });

test('cells at or below water_spawn_min neither spawn nor draw from the RNG', async () => {
  const { sim, params, state, species, seeds } = await setup();
  state.grid.density.fill(params.water_spawn_min);
  const rng = Array.from(state.rng);
  assert.equal(sim.spawn(state, params, [species], seeds), 0);
  assert.deepEqual(Array.from(state.rng), rng);
});

test('a new plant is paid for by its cell with grass.seed_water and starts with nothing owed', async () => {
  const { sim, params, state, species, seeds } = await setup({ lambda_max: 5000, grass: { seed_water: 0.03 } });
  state.grid.density.fill(1e6);
  // A used slot must not hand on its values.
  state.plants.owed.fill(9);
  const before = sim.totalWater(state.grid);
  assert.ok(sim.spawn(state, params, [species], seeds) > 3);
  near(before - sim.totalWater(state.grid), 0.03 * state.count, 'ground paid', 1e-9);
  near(sim.totalPlantWater(state), 0.03 * state.count, 'plants hold it', 1e-12);
  const firstLeaf = sim.livingSize(state.plants.plant[0]);
  near(sim.totalPlantEnergy(state), (params.grass.seed_store + 1 + firstLeaf) * state.count,
    'first leaf, first root unit and store', 1e-9);
  const pool = state.plants;
  assert.equal(pool.plant.length, state.count);
  for (let i = 0; i < state.count; i++) assert.deepEqual([pool.owed[i], pool.foundUnits[i]], [0, 0]);
});

test('a cell that cannot pay seed_water does not spawn and keeps its water', async () => {
  const { sim, params, state, species, seeds } = await setup({ lambda_max: 5000 });
  // Beyond validation on purpose: the cell is above water_spawn_min but holds less than one seedling's water.
  species.seedling.water = 1;
  state.grid.density.fill(300); // 0.75 water per cell
  for (let k = 0; k < 30; k++) assert.equal(sim.spawn(state, params, [species], seeds), 0);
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
    assert.ok(t.sim.spawn(t.state, t.params, [t.species], t.seeds) > min);
    assertSpacing(t.state, spacing);
  }

  const { sim, params, state, species, seeds } = await setup({ lambda_max: 5000, min_spacing_mm: 15 });
  state.grid.density.fill(1e6);
  for (let k = 0; k < 300; k++) sim.spawn(state, params, [species], seeds);
  assert.ok(state.count > 300, `only ${state.count} plants`);
  assertSpacing(state, params.min_spacing_mm);
  for (let i = 0; i < state.count; i++) assert.equal(state.plants.id[i], i);
});

test('pool growth past INITIAL_CAPACITY during spawn keeps every plant and the scratch in sync', async () => {
  const t = await setup({ lambda_max: 5000, min_spacing_mm: 0 }, ARENA);
  const { sim, params, state, species, seeds } = t;
  state.grid.density.fill(1e6);
  let spawned = 0;
  for (let k = 0; k < 3; k++) spawned += sim.spawn(state, params, [species], seeds);
  assert.ok(state.count > sim.INITIAL_CAPACITY, `count ${state.count}`);
  assert.equal(state.count, spawned);
  assert.equal(state.plants.plant.length, spawned);
  assert.ok(state.capacity >= state.count);
  for (let i = 0; i < state.count; i++) assert.equal(state.plants.id[i], i);
  // The next call extends the index across the growth of the pool.
  sim.spawn(state, params, [species], seeds);
  assert.ok(state.count > spawned);
  // A search that roots nothing enters the last plants: every plant must then be once in its cell.
  assert.equal(sim.spawn(state, { ...params, min_spacing_mm: 1e4 }, [species], seeds), 0);
  const seen = new Uint8Array(state.count);
  for (let c = 0; c < state.grid.density.length; c++) {
    for (let i = seeds.first[c]; i >= 0; i = seeds.next[i]) {
      assert.equal(sim.cellOf(state.grid, state.plants.x[i], state.plants.y[i]), c);
      seen[i]++;
    }
  }
  assert.ok(seen.every((v) => v === 1));
});

test('spawn throws when the scratch was built for another grid', async () => {
  const { sim, params, state, species } = await setup();
  const other = await setup({}, ARENA);
  assert.throws(() => sim.spawn(state, params, [species], sim.createSeedScratch(other.state)),
    /createSeedScratch/);
  // Same cell count (100), different shape.
  const wide = await setup({}, { x: [0, 1000], y: [0, 250], z: [0, 2500] });
  assert.equal(wide.state.grid.density.length, state.grid.density.length);
  assert.throws(() => sim.spawn(state, params, [species], sim.createSeedScratch(wide.state)),
    /20x5 grid but the grid is 10x10/);
});

/** Every plant of the pool once in the index, in the chain of its cell. */
const assertIndexed = (sim, state, seeds) => {
  const seen = new Uint8Array(state.count);
  for (let c = 0; c < state.grid.density.length; c++) {
    for (let i = seeds.first[c]; i >= 0; i = seeds.next[i]) {
      assert.ok(i < state.count, `slot ${i} of ${state.count} in the index`);
      assert.equal(sim.cellOf(state.grid, state.plants.x[i], state.plants.y[i]), c, `cell of slot ${i}`);
      // Also ends the walk of a chain that runs in a circle.
      assert.equal(++seen[i], 1, `slot ${i} is in the index twice`);
    }
  }
  assert.deepEqual([...seen], new Array(state.count).fill(1));
};

/** A state of wet ground where `search` enters the plants into the index and roots nothing. */
const indexed = async () => {
  const t = await setup({ lambda_max: 5000, min_spacing_mm: 0 });
  const { sim, params, state, species, seeds } = t;
  state.grid.density.fill(1e6);
  const search = (scratch = seeds) => {
    assert.equal(sim.spawn(state, { ...params, min_spacing_mm: 1e4 }, [species], scratch), 0);
  };
  return { ...t, search };
};

/** Takes the plants in `slots` out at a feed in which no other plant changes its place in the index. */
const remove = ({ sim, state, species, params }, ...slots) => {
  for (const i of slots) state.plants.plant[i].gone = true;
  sim.feed(state, params, [species], sim.createPlantScratch(state));
};

test('the index follows a removal and a birth between two calls that leave the count as it was', async () => {
  const t = await indexed();
  const { sim, state, species, seeds, add, search } = t;
  for (let k = 0; k < 4; k++) add(100 * k + 25, 25);
  search();
  assertIndexed(sim, state, seeds);
  remove(t, 1);
  sim.appendPlant(state, [species], 0, 425, 425, 9);
  assert.equal(state.count, 4);
  search();
  assertIndexed(sim, state, seeds);
});

test('the index follows several removals between two calls, and more births than removals', async () => {
  const t = await indexed();
  const { sim, state, seeds, add, search } = t;
  for (let k = 0; k < 6; k++) add(75 * k + 25, 25);
  search();
  remove(t, 0, 2);
  remove(t, 1);
  for (let k = 0; k < 5; k++) add(75 * k + 25, 425);
  search();
  assertIndexed(sim, state, seeds);
});

test('a call enters only the plants appended since the last one', async () => {
  const { sim, state, seeds, add, search } = await indexed();
  add(25, 25);
  search();
  // Were slot 0 entered again from here, it would move to this cell.
  state.plants.x[0] = 425;
  add(225, 25);
  search();
  assert.equal(seeds.first[0], 0);
  assert.equal(seeds.first[sim.cellOf(state.grid, 225, 25)], 1);
});

test('the index keeps what it holds when a pool that grows between two calls lengthens it', async () => {
  const { sim, state, seeds, add, search } = await indexed();
  for (let k = 0; k < sim.INITIAL_CAPACITY; k++) add(25 + 50 * (k % 10), 25 + 50 * (Math.floor(k / 10) % 10));
  search();
  assert.equal(seeds.next.length, sim.INITIAL_CAPACITY);
  add(25, 25);
  search();
  assert.ok(seeds.next.length > sim.INITIAL_CAPACITY);
  assertIndexed(sim, state, seeds);
});

test('spawn sees a plant that sow rooted in the same step, also in an index already built', async () => {
  const { sim, params, state, species, seeds, add, search } = await indexed();
  add(25, 25);
  search();
  // The first plant gets a seed until one lands, which it may do anywhere but on its parent.
  const spacing = { ...params, min_spacing_mm: 60, dt: 1 / 6 };
  const sowing = sim.createGrass({ ...params.grass, seed_range_mm: 200 });
  const { startSeed } = await import('../public/worlds/glade/engine/seeds.mjs');
  const { PAID, SIZE, VALUE_STRIDE } = await import('../public/worlds/glade/engine/slots.mjs');
  const parent = state.plants.plant[0];
  state.tick = 0;
  let sown = 0;
  for (let k = 0; k < 100 && sown === 0; k++) {
    startSeed(parent, sowing);
    parent.values[parent.seed.slot * VALUE_STRIDE + PAID] = parent.values[parent.seed.slot * VALUE_STRIDE + SIZE];
    ({ sown } = sim.sow(state, spacing, [sowing], seeds));
  }
  assert.equal(sown, 1);
  assert.equal(seeds.indexed, 1, 'the seedling is entered at the next search');
  const [x, y] = [state.plants.x[1], state.plants.y[1]];
  const before = state.count;
  assert.ok(sim.spawn(state, spacing, [species], seeds) > 0);
  for (let i = before; i < state.count; i++) {
    assert.ok(Math.hypot(state.plants.x[i] - x, state.plants.y[i] - y) >= 60, `plant ${i} beside the seedling`);
  }
});

test('a min_spacing_mm changed between calls is applied to the plants already indexed', async () => {
  const { sim, params, state, species, seeds, add, search } = await indexed();
  add(25, 25);
  search();
  const wide = { ...params, min_spacing_mm: 300 };
  for (let k = 0; k < 50; k++) sim.spawn(state, wide, [species], seeds);
  assert.ok(state.count > 1);
  for (let i = 1; i < state.count; i++) {
    for (let j = 0; j < i; j++) {
      const d = Math.hypot(state.plants.x[i] - state.plants.x[j], state.plants.y[i] - state.plants.y[j]);
      assert.ok(d >= 300, `plants ${i} and ${j} are ${d} mm apart`);
    }
  }
});

test('a seed scratch built for another state of the same grid is refused', async () => {
  const { sim, params, state, species } = await setup();
  const other = await setup();
  for (const call of [sim.sow, sim.spawn]) {
    assert.throws(() => call(state, params, [species], other.seeds),
      /for another state; build one with createSeedScratch/);
  }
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
  for (let k = 0; k < 6; k++) sim.appendPlant(state, [species], 0, 100 * k + 50, 50, 500 + k);
  const expected = () => Array.from({ length: state.count }, (_, i) => {
    const { rotation, sizeUnit } = sim.plantPlacement(state.plants.seed[i]);
    return [state.plants.id[i], state.plants.seed[i], Math.fround(rotation), Math.fround(sizeUnit)];
  });
  const actual = () => Array.from({ length: state.count }, (_, i) => (
    [state.plants.id[i], state.plants.seed[i], state.plants.rotation[i], state.plants.sizeUnit[i]]));
  assert.deepEqual(actual(), expected());

  state.plants.plant[2].gone = true;
  state.plants.plant[3].gone = true;
  sim.feed(state, sim.defaultParams(), [species], sim.createPlantScratch(state));
  assert.deepEqual([...state.plants.id.subarray(0, state.count)], [0, 1, 4, 5]);
  assert.deepEqual(actual(), expected());

  const capacity = state.capacity;
  sim.ensureCapacity(state, capacity + 1);
  assert.ok(state.capacity > capacity);
  assert.deepEqual(actual(), expected());
});
