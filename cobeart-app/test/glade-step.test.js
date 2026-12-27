// Glade simulation step (public/worlds/glade/sim/step.mjs, an ES module): wiring and the books of water and energy.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSim, run, presetWith, follow } = require('./helpers/glade-sim');

/** 60 x 60 cells at h = 50 mm: room for a glade of about 1.2 m radius around the centre. */
const ARENA = { x: [-1500, 1500], y: [-1500, 1500], z: [0, 2500] };
/** 40 x 40 cells: small, so that long runs stay cheap. */
const PATCH = { x: [-1000, 1000], y: [-1000, 1000], z: [0, 2500] };
/** Marker height of a flat foot (BRIEF.md section 1). */
const FOOT_Z = 100;

test('resolveFoot: no sighting and a sighting older than foot_timeout_ms mean no foot', async () => {
  const { resolveFoot } = await loadSim();
  const params = await presetWith('walking', { foot_timeout_ms: 200 });
  const sighting = { x: 10, y: -20, z: 100, receivedMs: 1000 };
  assert.equal(resolveFoot(null, 5000, params), null);
  assert.deepEqual(resolveFoot(sighting, 1000, params), { x: 10, y: -20, z: 100 });
  assert.deepEqual(resolveFoot(sighting, 1200, params), { x: 10, y: -20, z: 100 });
  assert.equal(resolveFoot(sighting, 1200.5, params), null);
});

test('resetState gives an empty state and a scratch for its grid', async () => {
  const { resetState } = await loadSim();
  const { state, scratch } = resetState(await presetWith('walking', {}), ARENA);
  assert.deepEqual([state.count, state.nextId, state.tick], [0, 0, 0]);
  assert.ok(state.grid.density.every((d) => d === 0));
  assert.equal(scratch.field.nx, state.grid.nx);
  assert.equal(scratch.seeds.ny, state.grid.ny);
});

/** A foot that rests, then walks a circle, then is lifted long enough for plants to die, then returns. */
const stillWalkingLifted = (t) => {
  if (t < 2) return { x: 0, y: 0, z: FOOT_Z };
  if (t < 4) return { x: 500 * Math.cos(t), y: 500 * Math.sin(t), z: FOOT_Z + 50 * Math.abs(Math.sin(6 * t)) };
  if (t < 55) return null;
  return { x: -400, y: 300, z: FOOT_Z };
};

for (const preset of ['walking', 'standing']) {
  test(`${preset}: both books close at every step over 60 s, with plants added and removed`, async () => {
    const sim = await loadSim();
    // Ground that dries out while the foot is away, or a standing glade would outlive the test.
    const params = await presetWith(preset, { ground_half_life_s: 5 });
    const species = sim.createGrass(params.grass);
    const { state, scratch } = sim.resetState(params, PATCH);
    const books = follow(sim, state);
    let spawned = 0;
    let removed = 0;
    for (let k = 1; k <= 3600; k++) {
      const count = state.count;
      const stats = sim.step(state, stillWalkingLifted(k * params.dt), params, [species], scratch);
      spawned += stats.spawned;
      removed += count + stats.spawned - state.count;
      books.check(stats, `step ${k}`);
    }
    console.log(`${preset}: worst relative imbalance ${books.worst().toExponential(1)}`);
    assert.ok(spawned > 100 && removed > 20, `spawned ${spawned}, removed ${removed}`);
  });
}

test('presets switched back and forth keep every plant and what it holds, and the books close', async () => {
  const sim = await loadSim();
  let params = sim.PRESETS.walking;
  let speciesList = sim.createSpeciesList(params);
  const { state, scratch } = sim.resetState(params, PATCH);
  const books = follow(sim, state);
  for (let k = 0; k < 960; k++) {
    if (k > 0 && k % 120 === 0) {
      params = sim.switchedParams(sim.PRESETS[(k / 120) % 2 === 1 ? 'standing' : 'walking'], params);
      speciesList = sim.createSpeciesList(params);
      const before = state.plants.plant.map((plant) => [plant, plant.water, sim.plantEnergy(plant), plant.time]);
      // The first step after the switch gives a tenth of the plants a turn; the others keep what they hold.
      books.check(sim.step(state, null, params, speciesList, scratch), `switch at step ${k}`);
      const now = new Map(state.plants.plant.map((plant) => [plant, plant]));
      let kept = 0;
      for (const [plant, water, energy, time] of before) {
        if (!now.has(plant) || plant.time !== time) continue;
        assert.deepEqual([plant.water, sim.plantEnergy(plant)], [water, energy]);
        kept++;
      }
      assert.ok(kept > 0.85 * before.length, `${kept} of ${before.length} plants kept`);
      continue;
    }
    books.check(sim.step(state, { x: 0, y: 0, z: FOOT_Z }, params, speciesList, scratch), `step ${k}`);
  }
  assert.ok(state.count > 50);
});

test('new values of size and extinction take effect without a reset, and the map stays exact', async () => {
  const sim = await loadSim();
  const params = await presetWith('standing', {});
  const { state, scratch } = sim.resetState(params, PATCH);
  const species = sim.createGrass(params.grass);
  for (let k = 0; k < 300; k++) sim.step(state, { x: 0, y: 0, z: FOOT_Z }, params, [species], scratch);
  // On the floor, the first of the 25 levels of each column.
  const shade = () => state.light.shade.reduce((sum, a, i) => sum + (i % 25 === 0 ? a : 0), 0);
  const before = shade();
  const large = { ...params, plant_scale: 1.5, size_jitter: 0 };
  // Without plants growing in between: one turn for every plant.
  for (let k = 0; k < 10; k++) sim.step(state, null, large, [species], scratch);
  assert.ok(shade() > 2 * before && shade() < 2.7 * before, `shade went from ${before} to ${shade()}`);
  for (let k = 0; k < 6000 && state.count > 0; k++) {
    state.grid.density.fill(0);
    sim.step(state, null, large, [species], scratch);
  }
  assert.equal(state.count, 0);
  assert.ok(state.light.shade.every((a) => a === 0));
});

test('min_spacing_mm does not affect deposit, diffuse, spill or decay', async () => {
  const sim = await loadSim();
  const run2 = async (spacing) => {
    // lambda_max below validation on purpose: no cell ever spawns.
    const params = await presetWith('walking', { ground_half_life_s: 5, min_spacing_mm: spacing });
    const { state, scratch } = sim.resetState(params, ARENA);
    const quiet = { ...params, lambda_max: 0 };
    const species = sim.createGrass(params.grass);
    for (let k = 0; k < 300; k++) {
      sim.step(state, { x: 200 * Math.cos(k / 60), y: 0, z: 0 }, quiet, [species], scratch);
    }
    return state;
  };
  const narrow = await run2(0);
  const wide = await run2(400);
  assert.equal(narrow.count + wide.count, 0);
  assert.ok(narrow.grid.density.some((d) => d > narrow.grid.h), 'the ground must be charged');
  assert.deepEqual(narrow.grid.density, wide.grid.density);
});

test('the pool grows past its initial capacity in a step and stays id-ordered', async () => {
  const sim = await loadSim();
  const params = await presetWith('walking', { lambda_max: 5000 });
  const { state, scratch } = sim.resetState(params, ARENA);
  const species = sim.createGrass(params.grass);
  state.grid.density.fill(params.water_cap);
  for (let k = 0; k < 120 && state.count <= sim.INITIAL_CAPACITY; k++) {
    sim.step(state, { x: 0, y: 0, z: 0 }, { ...params, min_spacing_mm: 0 }, [species], scratch);
  }
  assert.ok(state.count > sim.INITIAL_CAPACITY, `count ${state.count}`);
  assert.ok(state.capacity >= state.count);
  assert.equal(state.plants.plant.length, state.count);
  for (let i = 1; i < state.count; i++) assert.ok(state.plants.id[i] > state.plants.id[i - 1], `id order at ${i}`);
});

test('h = 25 and h = 50 give matching ground water and plant count (G20)', async () => {
  const { totalWater } = await loadSim();
  const totals = { 25: { ground: 0, plants: 0 }, 50: { ground: 0, plants: 0 } };
  const seeds = [1, 2, 3];
  for (const h of [25, 50]) {
    for (const seed of seeds) {
      const params = await presetWith('walking', { h, seed, water_input: 200, lambda_max: 20, min_spacing_mm: 15 });
      const state = await run(params, PATCH, 8, () => ({ x: 0, y: 0, z: FOOT_Z }));
      totals[h].ground += totalWater(state.grid) / seeds.length;
      totals[h].plants += state.count / seeds.length;
    }
  }
  const groundGap = Math.abs(totals[25].ground - totals[50].ground) / totals[50].ground;
  const plantGap = Math.abs(totals[25].plants - totals[50].plants) / totals[50].plants;
  assert.ok(totals[50].plants > 100, `the run must grow a glade (${totals[50].plants} plants)`);
  assert.ok(groundGap < 0.05, `ground water differs by ${(groundGap * 100).toFixed(2)}%: ${JSON.stringify(totals)}`);
  assert.ok(plantGap < 0.1, `plant count differs by ${(plantGap * 100).toFixed(2)}%: ${JSON.stringify(totals)}`);
});

test('resting plants keep both books through live changes of values and presets', async () => {
  const sim = await loadSim();
  const standing = await presetWith('standing', {});
  // Without seeds: grass that sows blindly always has a seed to pay for, and never rests.
  const params = { ...standing, grass: { ...standing.grass, seed_worth: 0 } };
  const { createGrass } = await import('../public/worlds/glade/species/grass.mjs');
  const { state, scratch } = sim.resetState(params, PATCH);
  const book = follow(sim, state);
  let now = params;
  let species = createGrass(now.grass);
  let turns = 0;
  let rested = 0;
  const changes = {
    1500: { plant_scale: 1.2 * params.plant_scale }, 1800: { size_jitter: 0 }, 2100: { dt: 1 / 30 },
    2250: { extinction: 0.7 }, 2400: {},
  };
  for (let k = 0; k < 2700; k++) {
    if (Object.hasOwn(changes, k)) {
      now = { ...params, ...changes[k] };
      species = createGrass(now.grass);
    }
    const before = state.plants.plant.slice(0, state.count).map((plant) => [plant, plant.prices, plant.time]);
    book.check(sim.step(state, { x: 0, y: 0, z: FOOT_Z }, now, [species], scratch), `step ${k}`);
    for (const [plant, prices, time] of before) {
      if (plant.time === time || plant.dead) continue;
      turns++;
      if (plant.prices === prices) rested++;
    }
  }
  assert.ok(rested > 0.05 * turns, `${rested} of ${turns} turns rested`);
});

/** A preset with a share of flowers, and the species as the world builds them. */
async function flowerGlade(preset, share) {
  const sim = await loadSim();
  const params = await presetWith(preset, { flower_share: share });
  return { sim, params, speciesList: sim.createSpeciesList(params) };
}

/** Standing the foot rests in the middle, walking it circles. */
const flowerFoot = (preset, t) => (preset === 'standing' ? { x: 0, y: 0, z: FOOT_Z } :
  { x: 500 * Math.cos(t), y: 500 * Math.sin(t), z: FOOT_Z });

for (const preset of ['walking', 'standing']) {
  test(`${preset}: the books of a stock glade balance over 20 s`, async () => {
    const { sim, params, speciesList } = await flowerGlade(preset, 1);
    const { state, scratch } = sim.resetState(params, PATCH);
    const books = follow(sim, state);
    for (let k = 1; k <= 1200; k++) {
      books.check(sim.step(state, flowerFoot(preset, k * params.dt), params, speciesList, scratch), `step ${k}`);
    }
    console.log(`stock ${preset}: ${state.count} plants, worst imbalance ${books.worst().toExponential(1)}`);
    assert.ok(state.count > 20, `${state.count} plants`);
  });

  test(`${preset}: the books of a mixed glade balance, and every plant lives by its own species`, async () => {
    const { sim, params, speciesList } = await flowerGlade(preset, 0.5);
    const { state, scratch } = sim.resetState(params, PATCH);
    const books = follow(sim, state);
    let sown = 0;
    for (let k = 1; k <= 1200; k++) {
      const stats = sim.step(state, flowerFoot(preset, k * params.dt), params, speciesList, scratch);
      books.check(stats, `step ${k}`);
      sown += stats.sown;
    }
    const { kind, plant } = state.plants;
    const counts = [0, 0];
    let flowers = 0;
    plant.forEach((each, i) => {
      counts[kind[i]]++;
      flowers += each.flowers.length;
      if (kind[i] === sim.KINDS.grass) assert.equal(each.flowers.length + each.pieces.length, 0, `grass in slot ${i}`);
      const { species } = each.rest;
      assert.ok(species === null || species === speciesList[kind[i]], `slot ${i} decided as another species`);
    });
    console.log(`mixed ${preset}: ${counts[0]} grass, ${counts[1]} stock, ${sown} sown, worst imbalance ` +
      `${books.worst().toExponential(1)}`);
    assert.ok(counts[0] > 20 && counts[1] > 20 && sown > 20 && flowers > 20, `${counts}, ${sown}, ${flowers}`);
  });

  test(`${preset}: a stock glade built through the params is that of the stock at the preset's rates`, async () => {
    const { sim, params, speciesList } = await flowerGlade(preset, 1);
    const { STOCK_RATES, createStock, stockDefaults } = await import('../public/worlds/glade/species/stock.mjs');
    const direct = [speciesList[0], createStock({ ...stockDefaults(), ...STOCK_RATES[preset] })];
    const grown = (of) => {
      const { state, scratch } = sim.resetState(params, PATCH);
      for (let k = 1; k <= 600; k++) sim.step(state, flowerFoot(preset, k * params.dt), params, of, scratch);
      return state;
    };
    const [a, b] = [grown(speciesList), grown(direct)];
    assert.ok(a.count > 10, `${a.count} plants`);
    assert.equal(a.count, b.count);
    // What a plant holds and is made of, not its scratch arrays, whose unused ends are not its state.
    const read = ({ water, energy, units, time, dead, symbols }) => ({ water, energy, units, time, dead, symbols });
    for (let i = 0; i < a.count; i++) {
      assert.deepStrictEqual(read(a.plants.plant[i]), read(b.plants.plant[i]), `plant ${i}`);
    }
    assert.deepStrictEqual(a.grid.density, b.grid.density);
  });
}
