// Long runs of the Glade simulation with the shipped presets: reproducibility, spacing and the glade each one grows.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { assertSameNumbers } = require('./helpers/same-numbers');
const { loadSim, run, gladeRadius, presetWith, follow, withoutEars } = require('./helpers/glade-sim');

/** The shipped 6 x 6 m arena. */
const ARENA = { x: [-3000, 3000], y: [-3000, 3000], z: [0, 2500] };
/** A smaller one for the runs that only need many plants, not a whole glade. */
const PATCH = { x: [-800, 800], y: [-800, 800], z: [0, 2500] };
/** A flat foot resting at the arena centre. */
const still = () => ({ x: 0, y: 0, z: 100 });
/** A foot walking a circle at 800 mm/s on the floor. */
const circle = (t) => ({ x: 600 * Math.cos((800 / 600) * t), y: 600 * Math.sin((800 / 600) * t), z: 0 });

const within = (got, want, what) =>
  assert.ok(Math.abs(got - want) <= 0.1 * want, `${what}: ${got}, expected ${want} within 10%`);

test('two runs with the same seed over 30 s give equal ground, shade, plants and positions, in both presets', async () => {
  const { plantString } = await loadSim();
  for (const preset of ['walking', 'standing']) {
    const snapshot = (s) => ({
      density: s.grid.density,
      shade: s.light.shade,
      strings: s.plants.plant.map(plantString),
      stores: s.plants.plant.map((plant) => [plant.water, plant.energy]),
      x: Array.from(s.plants.x.subarray(0, s.count)),
      y: Array.from(s.plants.y.subarray(0, s.count)),
    });
    const params = await presetWith(preset, { seed: 1 });
    const one = snapshot(await run(params, PATCH, 30, circle));
    const two = snapshot(await run(params, PATCH, 30, circle));
    assert.ok(one.strings.length > 100, `${preset}: ${one.strings.length} plants`);
    assertSameNumbers(two.density, one.density, `${preset}: ground`);
    assertSameNumbers(two.shade, one.shade, `${preset}: shade`);
    assert.deepEqual({ ...two, density: null, shade: null }, { ...one, density: null, shade: null }, preset);
    const other = snapshot(await run({ ...params, seed: 2 }, PATCH, 2, circle));
    assert.notDeepEqual(other.x, one.x);
  }
});

test('no two plants are closer than min_spacing_mm at 100 and 175 mm with h 50', async () => {
  for (const spacing of [100, 175]) {
    let seen = 0;
    const params = await presetWith('walking', { min_spacing_mm: spacing });
    const wide = (t) => ({ x: 2 * circle(t).x, y: 2 * circle(t).y, z: 0 });
    const last = await run(params, ARENA, 8, wide, (s) => {
      const { x, y, id } = s.plants;
      for (let i = s.count - 1; i >= 0 && id[i] >= seen; i--) {
        for (let j = 0; j < i; j++) {
          const d = Math.hypot(x[i] - x[j], y[i] - y[j]);
          assert.ok(d >= spacing, `plants ${id[i]} and ${id[j]} are ${d} mm apart, below ${spacing}`);
        }
      }
      seen = s.nextId;
    });
    assert.ok(seen > 100 && last.count > 50, `${seen} born, ${last.count} live`);
  }
});

/** Living area of the plants within `radius` mm of the centre, mean, in full-size leaves. */
const meanSize = ({ livingSize }, { plants, count }, radius = Infinity) => {
  const sizes = Array.from({ length: count }, (_, i) => i)
    .filter((i) => !plants.plant[i].dead && Math.hypot(plants.x[i], plants.y[i]) <= radius)
    .map((i) => livingSize(plants.plant[i]));
  return sizes.reduce((sum, size) => sum + size, 0) / sizes.length;
};

// The numbers are means of this simulation over 3 seeds, 6 for lone plants, with the ears and thirsty roots of GF57 and
// GF61; a glade runs with one seed here.

/** Living leaf area of the glade, in full-size leaves. */
const totalArea = ({ livingSize }, { plants, count }) =>
  plants.plant.slice(0, count).reduce((sum, plant) => sum + livingSize(plant), 0);

/**
 * Runs a still foot until `lift`, then none, for `seconds`, closing both books. Returns by whole second the plants, the
 * glade's radius and leaf area, then the seconds after the lift until a tenth of the area at the lift was left.
 * `each` sees the state after every step.
 */
async function liftedGlade(preset, lift, seconds, each = () => {}) {
  const sim = await loadSim();
  const params = await presetWith(preset, {});
  const species = sim.createGrass(params.grass);
  const { state, scratch } = sim.resetState(params, ARENA);
  const books = follow(sim, state);
  const second = Math.round(1 / params.dt);
  const at = {};
  let tenth = null;
  for (let k = 1; k <= seconds * second; k++) {
    books.check(sim.step(state, k <= lift * second ? still() : null, params, [species], scratch), `step ${k}`);
    each(state);
    if (k % second !== 0) continue;
    const t = k / second;
    at[t] = { count: state.count, radius: gladeRadius(state), area: totalArea(sim, state) };
    if (t > lift && tenth === null && at[t].area <= 0.1 * at[lift].area) tenth = t - lift;
  }
  return { state, at, tenth, worst: books.worst() };
}

test('standing, foot still for 30 s: 910, 2,010 and 2,890 plants out to 2.9 m that grow before their first ear, and ' +
  'both books close', async () => {
  const firstEars = new Map();
  const { state, at, worst } = await liftedGlade('standing', 30, 30, ({ plants: { plant, id }, count }) => {
    for (let i = 0; i < count; i++) {
      const { leaves, flowers } = plant[i].index;
      if (flowers.length > 0 && !firstEars.has(id[i])) firstEars.set(id[i], leaves.length);
    }
  });
  console.log(`standing: ${[10, 20, 30].map((t) => at[t].count).join(' / ')} plants, r90 ${at[30].radius.toFixed(0)} ` +
    `mm, ${(state.plants.plant.reduce((sum, plant) => sum + plant.units, 0) / state.count).toFixed(2)} root ` +
    `units, worst relative imbalance ${worst.toExponential(1)}`);
  for (const [t, count, area] of [[10, 909, 7629], [20, 2007, 20296], [30, 2887, 30394]]) {
    within(at[t].count, count, `plants at ${t} s`);
    within(at[t].area, area, `leaf area at ${t} s`);
  }
  within(at[30].radius, 2891, 'r90 in mm');
  // GF58: at least 80% of the leaf area the grass had without ears, and no plant that stops early to make one.
  assert.ok(at[30].count >= 2500 && at[30].area >= 27834, `${at[30].count} plants, ${at[30].area} leaves`);
  const leaves = [...firstEars.values()].sort((a, b) => a - b);
  const [tenth, median] = [0.1, 0.5].map((share) => leaves[Math.floor(share * leaves.length)]);
  assert.ok(leaves.length > 1000 && median >= 10 && tenth >= 4,
    `${tenth} and ${median} leaves of ${leaves.length} plants`);
});

test('walking, foot still for 20 s: about 730 plants out to 1.4 m, a tenth of their leaf area 9 s after the lift, at ' +
  'most 1% of them after 20 s, none after 35 s, and then no shade', async () => {
  const { state, at, tenth, worst } = await liftedGlade('walking', 20, 55);
  console.log(`walking: ${at[10].count} / ${at[20].count} plants, r90 ${at[20].radius.toFixed(0)} mm, a tenth after ` +
    `${tenth} s, ${at[35].count} left after 15 s, ${at[40].count} after 20 s, worst relative imbalance ` +
    `${worst.toExponential(1)}`);
  for (const [t, count, area] of [[10, 595, 5466], [20, 731, 6759]]) {
    within(at[t].count, count, `plants at ${t} s`);
    within(at[t].area, area, `leaf area at ${t} s`);
  }
  within(at[20].radius, 1361, 'r90 in mm');
  assert.ok(Math.abs(tenth - 9) <= 1, `a tenth of the leaf area after ${tenth} s`);
  assert.ok(at[40].count <= 0.01 * at[20].count, `${at[40].count} plants left 20 s after the lift`);
  assert.equal(state.count, 0);
  assert.equal(state.plants.plant.length, 0);
  assert.ok(state.light.shade.every((a) => a === 0), 'shade is left');
});

/**
 * One plant sown on ground that is kept wet, with no automatic seeds. `each(state, params, speciesList, seeds)` follows
 * every feed, `alter` changes the species. Returns over `seeds` the mean living area of the plants within 500 mm at the end, how many there are in
 * all, and the most root units of the first.
 */
async function sownAlone(preset, seconds, { grass = {}, seeds = 3, arena = PATCH, each = () => {}, alter = (of) => of } = {}) {
  const sim = await loadSim();
  const defaults = await presetWith(preset, {});
  const params = { ...defaults, grass: { ...defaults.grass, ...grass } };
  const species = alter(sim.createGrass(params.grass));
  let size = 0;
  let count = 0;
  let units = 0;
  for (let seed = 1; seed <= seeds; seed++) {
    const { state, scratch } = sim.resetState({ ...params, seed }, arena);
    sim.appendPlant(state, [species], 0, 20, 30, 1000 + seed);
    for (let k = 0; k < Math.round(seconds / params.dt); k++) {
      state.grid.density.fill(params.water_cap);
      sim.feed(state, params, [species], scratch.plants);
      each(state, params, [species], scratch.seeds);
    }
    size += meanSize(sim, state, 500) / seeds;
    count += state.count / seeds;
    units = Math.max(units, state.plants.plant[0].units);
  }
  return { size, count, units };
}

test('a lone plant buys roots, and with a single unit stays at half the size or less, in both presets', async () => {
  for (const [preset, seconds, rooted, single] of [['standing', 50, 16.3, 7.8], ['walking', 25, 13.2, 5.7]]) {
    const many = await sownAlone(preset, seconds, { alter: withoutEars });
    // Unit 2 then costs 1,024 leaves, which no plant pays.
    const one = await sownAlone(preset, seconds, { alter: withoutEars, grass: { root_cost_power: 10 } });
    console.log(`${preset}: a lone plant has ${many.size.toFixed(1)} full-size leaves and ${many.units} root units, ` +
      `with one unit ${one.size.toFixed(1)}`);
    assert.ok(many.units > 1 && one.units === 1, `${many.units} and ${one.units} units`);
    within(many.size, rooted, `${preset}: lone plant`);
    within(one.size, single, `${preset}: lone plant with one unit`);
  }
});

test('a lone plant whose every seed leaves the scene seeds from its surplus and keeps its size, ' +
  'in both presets', async () => {
  const { hasRipeSeed, releaseSeed } = await loadSim();
  for (const [preset, seconds, size] of [['standing', 50, 15.1], ['walking', 25, 12.1]]) {
    let released = 0;
    const each = ({ plants: { plant } }) => {
      if (!hasRipeSeed(plant[0])) return;
      releaseSeed(plant[0]);
      released++;
    };
    const alone = await sownAlone(preset, seconds, { seeds: 6, each });
    console.log(`${preset}: a lone plant that seeds has ${alone.size.toFixed(1)} full-size leaves, ` +
      `${(released / 6).toFixed(0)} seeds in ${seconds} s`);
    assert.equal(Math.round(alone.count), 1);
    within(alone.size, size, `${preset}: lone plant that seeds`);
  }
});

test('a lone grass plant in standing grows before it seeds: at least 5 full-size leaves after 5 s', async () => {
  const { hasRipeSeed, releaseSeed } = await loadSim();
  // Every seed leaves the scene, so that the plant goes on paying for the next one.
  const each = ({ plants: { plant } }) => {
    if (hasRipeSeed(plant[0])) releaseSeed(plant[0]);
  };
  const { size } = await sownAlone('standing', 5, { each });
  console.log(`standing: a lone plant has ${size.toFixed(1)} full-size leaves after 5 s`);
  assert.ok(size >= 5, `${size} full-size leaves`);
});

test('a single plant fills a square metre with its own seeds, of 10 to 12 full-size leaves each', async () => {
  const { sow } = await loadSim();
  const metre = { x: [-500, 500], y: [-500, 500], z: [0, 2500] };
  for (const [preset, seconds, size, count] of [['standing', 110, 11.4, 86], ['walking', 60, 10.5, 56]]) {
    const grown = await sownAlone(preset, seconds, { arena: metre, each: sow });
    console.log(`${preset}: ${grown.count.toFixed(0)} plants of ${grown.size.toFixed(1)} full-size leaves from one`);
    within(grown.size, size, `${preset}: living area`);
    // Few seeds are sown at the start, so that chance moves the number of 3 plants' offspring by a fifth.
    assert.ok(Math.abs(grown.count / count - 1) < 0.25, `${preset}: ${grown.count} plants, expected ${count}`);
  }
});

test('crowded plants reach their size, stop and keep no seed past its try, in both presets', async () => {
  const sim = await loadSim();
  for (const [preset, seconds, size] of [['standing', 50, 10.5], ['walking', 25, 9.5]]) {
    const params = await presetWith(preset, {});
    const species = sim.createGrass(params.grass);
    const { state, scratch } = sim.resetState(params, PATCH);
    const steps = Math.round(seconds / params.dt);
    let threeQuarters = 0;
    let sent = 0;
    for (let k = 1; k <= steps; k++) {
      const seeding = state.plants.plant.filter(({ seed }) => seed !== null);
      state.grid.density.fill(params.water_cap);
      sim.step(state, null, params, [species], scratch);
      sent += seeding.filter(({ seed, dead }) => seed === null && !dead).length;
      if (k === Math.round(0.75 * steps)) threeQuarters = meanSize(sim, state, 500);
    }
    const last = meanSize(sim, state, 500);
    console.log(`${preset}: crowded plants have ${last.toFixed(1)} full-size leaves, ` +
      `${threeQuarters.toFixed(1)} after three quarters`);
    within(last, size, `${preset}: living area`);
    assert.ok(Math.abs(last / threeQuarters - 1) < 0.05, `${preset}: from ${threeQuarters} to ${last}`);
    // They find no room for their seeds, which are lost.
    const { plant } = state.plants;
    assert.equal(plant.filter((each) => sim.hasRipeSeed(each)).length, 0, `${preset}: ripe seeds`);
    assert.ok(sent > 10 * plant.length, `${preset}: ${sent} seeds sent out by ${plant.length} plants`);
    const most = Math.max(...plant.map((each) => each.energy));
    assert.ok(most <= species.energy.store_max + 1e-9, `${preset}: a store of ${most}`);
  }
});

test('with half of the automatic seeds flowers, about half of the plants are, in both presets', async () => {
  const sim = await loadSim();
  for (const [preset, seconds, footAt] of [
    ['standing', 30, still],
    ['walking', 20, (t) => ({ x: 2200 * Math.sin(0.35 * t), y: 2200 * Math.sin(0.5 * t), z: 60 })],
  ]) {
    const { count, plants } = await run(await presetWith(preset, { flower_share: 0.5 }), ARENA, seconds, footAt);
    const kinds = Array.from(plants.kind.subarray(0, count)).filter((_, i) => !plants.plant[i].dead);
    const share = kinds.filter((kind) => kind === sim.KINDS.stock).length / kinds.length;
    console.log(`${preset}: ${(100 * share).toFixed(1)}% of ${kinds.length} plants are flowers`);
    assert.ok(kinds.length > 1000 && Math.abs(share - 0.5) < 0.07, `${preset}: ${share} of ${kinds.length}`);
  }
});
