// Glade simulation step (public/worlds/glade/sim/step.mjs, an ES module): wiring and energy accounting.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSim, run } = require('./helpers/glade-sim');

/** 60 x 60 cells at h = 50 mm: room for a glade of about 1.2 m radius around the centre. */
const ARENA = { x: [-1500, 1500], y: [-1500, 1500], z: [0, 2500] };
/** 40 x 40 cells: small, so that long runs stay cheap. */
const PATCH = { x: [-1000, 1000], y: [-1000, 1000], z: [0, 2500] };
/** Marker height of a flat foot (BRIEF.md section 1). */
const FOOT_Z = 100;

const presetWith = async (preset, overrides) => ({ ...(await loadSim()).PRESETS[preset], ...overrides });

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
  assert.equal(scratch.plants.ny, state.grid.ny);
});

/** A foot that rests, then walks a circle, then is lifted long enough for plants to die, then returns. */
const stillWalkingLifted = (t) => {
  if (t < 2) return { x: 0, y: 0, z: FOOT_Z };
  if (t < 4) return { x: 500 * Math.cos(t), y: 500 * Math.sin(t), z: FOOT_Z + 50 * Math.abs(Math.sin(6 * t)) };
  if (t < 55) return null;
  return { x: -400, y: 300, z: FOOT_Z };
};

for (const preset of ['walking', 'standing']) {
  test(`${preset}: the energy books close at every step over 60 s, with plants added and removed`, async () => {
    const { totalEnergy, totalPlantEnergy } = await loadSim();
    const params = await presetWith(preset, {});
    let deposited = 0;
    let consumed = 0;
    let decayed = 0;
    let spawned = 0;
    let removed = 0;
    let count = 0;
    let worst = 0;
    await run(params, PATCH, 60, stillWalkingLifted, (state, t, stats, species) => {
      deposited += stats.deposited;
      consumed += stats.consumed;
      decayed += stats.decayed;
      spawned += stats.spawned;
      removed += count + stats.spawned - state.count;
      count = state.count;
      const books = totalEnergy(state.grid) + totalPlantEnergy(state, species);
      worst = Math.max(worst, Math.abs(books - (deposited - consumed - decayed)) / Math.max(books, 1));
    });
    assert.ok(spawned > 100 && removed > 100, `spawned ${spawned}, removed ${removed}`);
    assert.ok(worst < 1e-6, `worst relative imbalance ${worst}`);
  });
}

test('a preset switch mid-run keeps every plant and its energy, and they go on with the new rates', async () => {
  const sim = await loadSim();
  const params = await presetWith('walking', {});
  const { state, scratch } = sim.resetState(params, PATCH);
  const species = sim.createGrass(params.grass);
  for (let k = 0; k < 120; k++) sim.step(state, { x: 0, y: 0, z: FOOT_Z }, params, species, scratch);
  assert.ok(state.count > 50);
  const next = sim.switchedParams(sim.PRESETS.standing, params);
  const nextSpecies = sim.createGrass(next.grass);
  const ids = Array.from(state.plants.id.subarray(0, state.count));
  const plants = state.plants.plant.slice();
  const energy = sim.totalPlantEnergy(state, species);
  assert.ok(Math.abs(sim.totalPlantEnergy(state, nextSpecies) - energy) < 1e-12, 'the switch itself moves no energy');
  const ground = sim.totalEnergy(state.grid);
  const stats = sim.step(state, null, next, nextSpecies, scratch);
  assert.deepEqual(Array.from(state.plants.id.subarray(0, ids.length)), ids);
  assert.ok(plants.every((plant, i) => state.plants.plant[i] === plant));
  const books = sim.totalEnergy(state.grid) + sim.totalPlantEnergy(state, nextSpecies);
  assert.ok(Math.abs(books - (ground + energy - stats.consumed - stats.decayed)) < 1e-9 * books);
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
      sim.step(state, { x: 200 * Math.cos(k / 60), y: 0, z: 0 }, quiet, species, scratch);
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
  state.grid.density.fill(params.E_cap);
  for (let k = 0; k < 120 && state.count <= sim.INITIAL_CAPACITY; k++) {
    sim.step(state, { x: 0, y: 0, z: 0 }, { ...params, min_spacing_mm: 0 }, species, scratch);
  }
  assert.ok(state.count > sim.INITIAL_CAPACITY, `count ${state.count}`);
  assert.ok(state.capacity >= state.count);
  assert.equal(state.plants.plant.length, state.count);
  for (let i = 1; i < state.count; i++) assert.ok(state.plants.id[i] > state.plants.id[i - 1], `id order at ${i}`);
});

test('h = 25 and h = 50 give matching ground energy and plant count (G20)', async () => {
  const { totalEnergy } = await loadSim();
  const totals = { 25: { ground: 0, plants: 0 }, 50: { ground: 0, plants: 0 } };
  const seeds = [1, 2, 3];
  for (const h of [25, 50]) {
    for (const seed of seeds) {
      const params = await presetWith('walking', { h, seed, input_power: 200, lambda_max: 20, min_spacing_mm: 15 });
      const state = await run(params, PATCH, 8, () => ({ x: 0, y: 0, z: FOOT_Z }));
      totals[h].ground += totalEnergy(state.grid) / seeds.length;
      totals[h].plants += state.count / seeds.length;
    }
  }
  const groundGap = Math.abs(totals[25].ground - totals[50].ground) / totals[50].ground;
  const plantGap = Math.abs(totals[25].plants - totals[50].plants) / totals[50].plants;
  assert.ok(totals[50].plants > 100, `the run must grow a glade (${totals[50].plants} plants)`);
  assert.ok(groundGap < 0.05, `ground energy differs by ${(groundGap * 100).toFixed(2)}%: ${JSON.stringify(totals)}`);
  assert.ok(plantGap < 0.1, `plant count differs by ${(plantGap * 100).toFixed(2)}%: ${JSON.stringify(totals)}`);
});
