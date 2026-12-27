// The growth step of public/worlds/glade/engine/: water, energy, light, decisions, wilting, dropping and the string.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  SEEDS, DT, L, loadEngine, makeSpecies, makeFlowering, fixedSpecies, shootSymbol, createBed, setRoof, isBare, step,
  feed, run, allLeaves, livingLeaves, optionsOf, checkSlots, checkSizes, expectedPrices, close, held, checkBooks,
  liveThrough,
  checkEveryStep, forgetRest, decidedIn, seededRandom,
} = require('./helpers/glade-engine-species.js');
const { posedLeaves } = require('./helpers/glade-leaf-records.js');

/** The open projects of places; the root project has no light. */
const placeProjects = (engine, plant) => engine.openProjects(plant).filter((project) => project.light !== null);

const MAIN = shootSymbol(0, [0, 0, 0], 0, 0);
const APEX = { kind: 'A', rank: 2 };
const BUD = { kind: 'B', rank: -2, azimuth: 0 };

/** A plant of `species` on its own bed. */
function sow(engine, species, seed = 1) {
  return { plant: engine.createPlant(species, seed), bed: createBed(engine, species) };
}

/** A full-grown blade of a neighbour up to 250 mm from (x, y), outside the arena too. */
function neighbourBlade(engine, map, x, y, random) {
  const blade = new Int32Array(engine.BLADE_STRIDE);
  const at = (centre) => centre + 500 * (random() - 0.5);
  engine.placeBlade(map, { x: at(x), y: at(y), rotation: 7 * random(), mmPerModelMetre: 1000 }, MAIN,
    { azimuth: 0, angle_offset: 0, scale: 0.5 + 0.6 * random(), sheath_m: 0.08 }, 4, 0, 1, blade, 0);
  return blade;
}

function records(engine, plant, species) {
  const out = new Float32Array(16 * engine.leafCount(plant));
  const end = posedLeaves(engine, plant, species, 1, 0, out, 0);
  return [...out.subarray(0, 16 * end)];
}

test('the same seed and feeding give the same plant, other seeds other plants', async () => {
  const engine = await loadEngine();
  const species = makeSpecies();
  const grown = (seed) => {
    const { plant, bed } = sow(engine, species, seed);
    run(engine, plant, species, bed, 15);
    run(engine, plant, species, bed, 3, 0.2);
    return [engine.plantString(plant), records(engine, plant, species), plant.water, plant.energy, [...bed.map.shade]];
  };
  const seen = new Set();
  for (const seed of SEEDS) {
    assert.deepEqual(grown(seed), grown(seed));
    seen.add(JSON.stringify(grown(seed)[1]));
  }
  assert.equal(seen.size, SEEDS.length);
  assert.match(engine.plantString(engine.createPlant(species, 1)), /^S0 L1 B1 A2$/);
});

test('the water and the energy books close at every step of a life, and death leaves nothing behind', async () => {
  const engine = await loadEngine();
  for (const seed of SEEDS) {
    const species = makeSpecies();
    const { plant, bed } = sow(engine, species, seed);
    const seen = { births: 0, deaths: 0, drops: 0 };
    let before = held(engine, plant);
    let i = 0;
    for (const result of liveThrough(engine, plant, species, bed)) {
      checkBooks(engine, plant, before, result, result.water, `seed ${seed} step ${i++}`);
      for (const key of Object.keys(seen)) seen[key] += result[key];
      before = held(engine, plant);
    }
    assert.ok(seen.births > 10 && seen.deaths > 5 && seen.drops > 0, `seed ${seed}: ${JSON.stringify(seen)}`);
    assert.ok(plant.dead && plant.gone, `seed ${seed} should have died`);
    assert.equal(engine.demand(plant, species, 1), 0);
    assert.equal(engine.plantEnergy(plant), 0);
    assert.equal(engine.plantString(plant), '');
    assert.ok(isBare(bed), `seed ${seed} left shade`);
  }
});

/** Throws unless the two hold the same objects in the same order. */
const sameItems = (actual, expected, message) =>
  assert.ok(actual.length === expected.length && actual.every((item, i) => item === expected[i]), message);

/** The shoots of a string, rebuilt apart from the engine, which refills a plant's own in place. */
function rebuiltShoots(symbols) {
  const shoots = [];
  const open = [];
  symbols.forEach((symbol, i) => {
    if (symbol.kind === 'S') {
      // A top-level S has no bracket to close it, so it replaces whatever was open.
      if (symbols[i - 1]?.kind !== '[') open.length = 0;
      shoots.push({ symbol, leaves: [], flowers: [], others: [], pieces: [] });
      open.push(shoots.at(-1));
    } else if (symbol.kind === ']') {
      open.pop();
    } else if (symbol.kind !== '[') {
      open.at(-1)[{ L: 'leaves', F: 'flowers' }[symbol.kind] ?? 'others'].push(symbol);
    }
  });
  for (const shoot of shoots) for (const key of ['leaves', 'flowers']) shoot[key].sort((a, b) => a.seq - b.seq);
  return shoots;
}

test('indexShoots refills the shoots it is given, however many they held', async () => {
  const engine = await loadEngine();
  const shoot = (seq) => ({ kind: 'S', seq });
  const leaf = (seq) => ({ kind: 'L', seq });
  const side = (s, ...rest) => [{ kind: '[' }, shoot(s), ...rest, { kind: ']' }];
  // A leaf before an older one, and a place that stands between side shoots.
  const long = [shoot(0), leaf(5), leaf(1), ...side(2, leaf(3), { kind: 'B' }), { kind: 'A' },
    ...side(6, leaf(7), leaf(8))];
  const short = [shoot(0), ...side(9, { kind: 'B' }), leaf(10)];
  const shoots = [];
  for (const symbols of [long, short, long, [], short]) {
    assert.equal(engine.indexShoots(symbols, shoots), shoots);
    assert.deepEqual(shoots, rebuiltShoots(symbols));
  }
});

test('after every step of whole lives shoots, leaves and index are what the string gives', async () => {
  const engine = await loadEngine();
  const check = (plant, what) => {
    const shoots = rebuiltShoots(plant.symbols);
    assert.equal(plant.shoots.length, shoots.length, `${what}: shoots`);
    shoots.forEach(({ symbol, leaves, others }, k) => {
      assert.equal(plant.shoots[k].symbol, symbol, `${what}: shoot ${k}`);
      sameItems(plant.shoots[k].leaves, leaves, `${what}: leaves of shoot ${k}`);
      sameItems(plant.shoots[k].others, others, `${what}: symbols of shoot ${k}`);
    });
    sameItems(plant.leaves, shoots.flatMap(({ leaves }) => leaves), `${what}: leaves`);

    sameItems(plant.flowers, shoots.flatMap(({ flowers }) => flowers), `${what}: flowers`);

    const { index } = plant;
    const isAlive = (organ) => organ.death === null;
    const livingShoots = shoots.map(({ leaves, flowers }) => [leaves.filter(isAlive), flowers.filter(isAlive)])
      .filter(([l, f]) => l.length + f.length > 0);
    const living = livingShoots.map(([l]) => l);
    const livingFlowers = livingShoots.map(([, f]) => f);
    const leaves = living.flat();
    sameItems(index.leaves, leaves, `${what}: living leaves`);
    assert.deepEqual(index.slots, leaves.map((leaf) => leaf.slot), `${what}: slots`);
    const flowers = livingFlowers.flat();
    sameItems(index.flowers, flowers, `${what}: living flowers`);
    assert.deepEqual(index.flowerSlots, flowers.map((flower) => flower.slot), `${what}: flower slots`);
    const startsOf = (lists) => [0, ...lists.map((_, s) => lists.slice(0, s + 1).flat().length)];
    assert.deepEqual(index.starts, startsOf(living), `${what}: starts`);
    if (plant.flowering) assert.deepEqual(index.flowerStarts, startsOf(livingFlowers), `${what}: flower starts`);
    const organs = [...leaves, ...flowers];
    assert.deepEqual(index.youngest, [...organs.keys()].sort((a, b) => organs[b].seq - organs[a].seq),
      `${what}: youngest`);
    checkSizes(plant, what);
    const sum = (list) => list.reduce((total, { size }) => total + size, 0);
    close(index.leafArea, sum(leaves), `${what}: leaf area`);
    close(index.flowerSize, sum(flowers), `${what}: flower size`);

    const others = plant.shoots.flatMap((shoot) => shoot.others.map((symbol) => ({ symbol, shoot })));
    const places = others.filter(({ symbol }) => symbol.project).map(({ symbol }) => symbol);
    const options = places.flatMap(optionsOf);
    for (const [key, kind] of [['projects', 'L'], ['flowerProjects', 'F']]) {
      const expected = options.filter(({ builds }) => builds.kind === kind);
      assert.equal(index[key].length, expected.length, `${what}: ${key}`);
      assert.deepEqual(new Set(index[key]), new Set(expected), `${what}: ${key}`);
      // Plants pay in this order; only places added since the lists were built stand out of it.
      if (!index.appended) sameItems(index[key], expected, `${what}: order of ${key}`);
    }
    assert.equal(index.choices, places.filter((place) => optionsOf(place).length > 1).length, `${what}: choices`);
    assert.deepEqual(index.projectSlots, index.projects.map(({ slot }) => slot), `${what}: project slots`);
    const idle = others.filter(({ symbol }) => !symbol.project);
    sameItems(index.idle.map(({ symbol }) => symbol), idle.map(({ symbol }) => symbol), `${what}: idle places`);
    sameItems(index.idle.map(({ shoot }) => shoot), idle.map(({ shoot }) => shoot), `${what}: idle shoots`);
  };
  checkEveryStep(engine, check);
  // With next to no reserve it withers before it drops all.
  checkEveryStep(engine, check, makeFlowering({ reserve: 1e-3 }));
});

test('a fully lit leaf at rest earns, uses and costs what the species says', async () => {
  const engine = await loadEngine();
  // Leaves alone on their shoot and no place to build at, so nothing else happens.
  const species = fixedSpecies([MAIN, L()], { extinction: 0 });
  const { plant, bed } = sow(engine, species);
  run(engine, plant, species, bed, 1);
  const energy = plant.energy;
  const result = feed(engine, plant, species, bed);
  const { flows } = species.organs.leaf;
  close(result.waterUsed, (flows.water + flows.photoWater) * DT, 'water used');
  close(result.energyUsed, flows.upkeep * DT, 'energy used');
  close(plant.energy - energy, result.energyMade - result.energyUsed, 'store');
  // The leaf's own scale and pitch are drawn, and light follows them; cost and use do not.
  assert.ok(result.energyMade > 0.6 * flows.income * DT && result.energyMade < 1.4 * flows.income * DT,
    `made ${result.energyMade}`);
  close(plant.income, result.energyMade / DT, 'income');
  close(plant.need, (flows.water + flows.photoWater) * engine.livingSize(plant), 'need');
});

test('a full store makes no energy and saves the water of photosynthesis', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([MAIN, L(), L(0.5)], { seedEnergy: 20, store: 20, seedWater: 0.1 });
  const { plant, bed } = sow(engine, species);
  run(engine, plant, species, bed, 2);
  const { flows } = species.organs.leaf;
  const size = engine.livingSize(plant);
  plant.energy = species.energy.store_max;
  forgetRest(plant);
  const full = feed(engine, plant, species, bed);
  assert.equal(full.energyMade, 0);
  close(full.waterUsed, flows.water * size * DT, 'only the water a leaf always needs');
  close(plant.need, flows.water * size, 'and it asks the ground for no more');
  plant.energy = species.energy.store_max / 2;
  const room = feed(engine, plant, species, bed);
  assert.ok(room.energyMade > 0);
  close(room.waterUsed, (flows.water + flows.photoWater) * size * DT, 'with room again it uses all');
});

test('a leaf that misses water makes no energy, also where photosynthesis costs no extra water', async () => {
  const engine = await loadEngine();
  for (const photoShare of [0, 0.6]) {
    const species = fixedSpecies([MAIN, L()], { photoShare, seedWater: 0.1 });
    const { plant, bed } = sow(engine, species);
    run(engine, plant, species, bed, 2);
    plant.water = 0;
    assert.equal(step(engine, plant, species, bed).energyMade, 0, `photo share ${photoShare}`);
  }
});

test('a leaf whose energy does not fit the store leaves the room to a smaller one', async () => {
  const engine = await loadEngine();
  // The big leaf is the younger one and is served first.
  const species = fixedSpecies([MAIN, L(0.2), L()], { seedWater: 0.1, extinction: 0 });
  const { plant, bed } = sow(engine, species);
  run(engine, plant, species, bed, 2);
  const { energyMade: both, energyUsed: upkeep } = feed(engine, plant, species, bed);
  plant.energy = species.energy.store_max + upkeep - both / 2;
  const { energyMade: made } = feed(engine, plant, species, bed);
  assert.ok(made > 0 && made < both / 2, `made ${made} of ${both}`);
  assert.equal(engine.livingSize(plant), 0.2 + 1, 'leaf sizes');
});

test('a plant short of water but rich in energy chooses not to photosynthesize', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([MAIN, L()], { seedEnergy: 15, seedWater: 0.1 });
  const { flows } = species.organs.leaf;
  const { plant, bed } = sow(engine, species);
  run(engine, plant, species, bed, 2);
  // Enough water for everything in this step, but no more to come.
  Object.assign(plant, { water: 2 * (flows.water + flows.photoWater) * DT, inflow: 0 });
  const dry = step(engine, plant, species, bed);
  assert.equal(dry.energyMade, 0);
  close(dry.waterUsed, flows.water * DT, 'water used');
  assert.equal(allLeaves(plant)[0].health, 1);
  // The same water with a poor store: energy is worth its water.
  Object.assign(plant, { water: 2 * (flows.water + flows.photoWater) * DT, inflow: 0, energy: 0.05, income: 0 });
  assert.ok(step(engine, plant, species, bed).energyMade > 0);
});

/** Seconds until the plant is dead, with its births on the way. */
function survive(engine, plant, species, bed, share, most) {
  const births = [];
  for (let t = 0; t < most; t += DT) {
    const result = feed(engine, plant, species, bed, share);
    if (plant.dead) return { seconds: t + DT, births };
    births.push(result.births);
  }
  return { seconds: most, births };
}

test('without light a watered plant stops growing, and outlives one without water at least five times', async () => {
  const engine = await loadEngine();
  const species = makeSpecies();
  const ratios = SEEDS.slice(0, 6).map((seed) => {
    const [dark, dry] = [0, 1].map(() => {
      const { plant, bed } = sow(engine, species, seed);
      run(engine, plant, species, bed, 25);
      return { plant, bed };
    });
    setRoof(engine, dark.bed, true);
    const withoutLight = survive(engine, dark.plant, species, dark.bed, 1, 300);
    const withoutWater = survive(engine, dry.plant, species, dry.bed, 0, 300);
    const late = withoutLight.births.slice(6).reduce((sum, n) => sum + n, 0);
    assert.equal(late, 0, `seed ${seed}: ${late} leaves born after a second of darkness`);
    setRoof(engine, dark.bed, false);
    assert.ok(isBare(dark.bed) && isBare(dry.bed), `seed ${seed} left shade`);
    return withoutLight.seconds / withoutWater.seconds;
  });
  console.log(`without light over without water: ${ratios.map((r) => r.toFixed(1)).join(', ')}`);
  assert.ok(Math.min(...ratios) >= 5, `ratios ${ratios}`);
});

/** Two grown leaves with a half-paid side shoot in the axil of the older one. */
function dropCase(engine) {
  const species = fixedSpecies([MAIN, L(0.8), BUD, L(0.6), { kind: 'X', rank: 1 }], { lean: 40 });
  species.rules.X = () => null;
  const { B } = species.rules;
  const { plant, bed } = sow(engine, species);
  species.rules.B = () => null;
  run(engine, plant, species, bed, 2);
  const budding = { ...species, rules: { ...species.rules, B } };
  feed(engine, plant, budding, bed, 1, budding.phyllochron_s / 2);
  return { species: budding, plant, bed, older: allLeaves(plant)[0], younger: allLeaves(plant)[1] };
}

test('a dropped leaf is out of the economy at once, with its place and its shade', async () => {
  const engine = await loadEngine();
  const { species, plant, bed, older, younger } = dropCase(engine);
  const [{ paid }] = engine.openProjects(plant);
  close(paid, 0.2, 'half of the side shoot is paid');
  setRoof(engine, bed, true);
  const before = held(engine, plant);
  const result = feed(engine, plant, species, bed);
  assert.deepEqual([result.drops, result.deaths, result.births], [1, 0, 0]);
  checkBooks(engine, plant, before, result, result.water, 'the drop');
  // 30% of the leaf and of what its bud's project had cost came back.
  close(result.energyLost, 0.7 * (0.8 + paid), 'energy lost');
  assert.equal(engine.isAlive(older), false);
  close(engine.livingSize(plant), 0.6, 'living size');
  assert.equal(engine.plantString(plant), 'S0 L1 L1 X1');
  assert.deepEqual(placeProjects(engine, plant), []);
  setRoof(engine, bed, false);
  // The map holds the younger leaf alone.
  const blade = new Int32Array(engine.BLADE_STRIDE);
  const { map } = createBed(engine, species);
  engine.refreshLight(plant, species, bed);
  engine.placeBlade(map, bed.place, plant.shoots[0].symbol, younger, plant.clock, younger.enclosing_m, 1, blade, 0);
  engine.enterBlade(map, blade, 0, 1);
  assert.deepEqual([...bed.map.shade], [...map.shade]);
  // The next step pays for the younger leaf alone.
  const next = feed(engine, plant, species, bed);
  close(next.energyUsed, species.organs.leaf.flows.upkeep * 0.6 * DT, 'upkeep after the drop');
});

/** Stores against the cap before a loss: full, nearly full, and above a cap that was lowered. */
const NEAR_CAP = [0, -0.1, 1];

/** Sets the store `offset` from the cap, steps, and checks that nothing came back past the cap. */
function loseBesideCap(engine, plant, species, offset, stepIt, what) {
  const cap = species.energy.store_max;
  plant.energy = cap + offset;
  const before = held(engine, plant);
  const result = stepIt();
  checkBooks(engine, plant, before, result, result.water ?? 0, what);
  const upkeep = result.energyUsed;
  close(plant.energy, offset > 0 ? cap + offset - upkeep : cap, `${what} at ${offset}: store`);
  assert.deepEqual(placeProjects(engine, plant), [], `${what}: the project is lost`);
  return result;
}

test('a drop beside a full store brings back no more than the store can take', async () => {
  const engine = await loadEngine();
  for (const offset of NEAR_CAP) {
    const { species, plant, bed } = dropCase(engine);
    assert.ok(engine.openProjects(plant)[0].paid > 0);
    setRoof(engine, bed, true);
    const result = loseBesideCap(engine, plant, species, offset, () => feed(engine, plant, species, bed), 'drop');
    assert.equal(result.drops, 1);
  }
});

test('a death beside a full store brings back no more than the store can take', async () => {
  const engine = await loadEngine();
  for (const offset of NEAR_CAP) {
    // The bud belongs to the oldest leaf, which starves; in the dark nothing is made or built.
    const species = fixedSpecies([MAIN, L(), BUD, L()], { photoShare: 0 });
    const { plant, bed } = sow(engine, species);
    for (let i = 0; i < 3; i++) feed(engine, plant, species, bed, 1, 0.05);
    assert.ok(engine.openProjects(plant)[0].paid > 0);
    setRoof(engine, bed, true);
    plant.water = 0;
    allLeaves(plant)[0].health = 0.01;
    const result = loseBesideCap(engine, plant, species, offset,
      () => step(engine, plant, species, bed, { dt: 0.05 }), 'death');
    assert.equal(result.deaths, 1);
  }
});

test('a damaged leaf that is dropped still takes wilt_s to wither', async () => {
  const engine = await loadEngine();
  const { species, plant, bed, older } = dropCase(engine);
  Object.assign(older, { health: 0.5, prevHealth: 0.5 });
  setRoof(engine, bed, true);
  assert.equal(feed(engine, plant, species, bed).drops, 1);
  const steps = Math.round(species.water.wilt_s / DT);
  for (let k = 1; k < steps; k++) feed(engine, plant, species, bed);
  close(older.health, 0.5 / steps, 'health a step before the end');
  feed(engine, plant, species, bed);
  assert.equal(older.health, 0);
});

test('a dropped leaf wilts over wilt_s and fades over fade_s, without leaning the shoot', async () => {
  const engine = await loadEngine();
  const { species, plant, bed, older } = dropCase(engine);
  setRoof(engine, bed, true);
  assert.equal(feed(engine, plant, species, bed).drops, 1);
  const out = new Float32Array(16 * 2);
  const seen = [];
  // Every tenth of a step, from the start of the step that dropped it.
  for (let k = 0; k < 14; k++) {
    if (k > 0) feed(engine, plant, species, bed);
    for (let frame = 0; frame < 10; frame++) {
      const count = posedLeaves(engine, plant, species, frame / 10, 0, out, 0);
      const lean = Math.hypot(out[4], out[5]);
      assert.ok(lean < 1e-6, `leans by ${lean} at step ${k}`);
      if (count === 2) seen.push([out[8], out[9]]);
    }
  }
  // Healthy for the step that drops it, then 1 s of wilting and 1 s of fading, to within a step each.
  const wilting = seen.filter(([health, fade]) => health < 1 && health > 0 && fade === 0).length / 60;
  const fading = seen.filter(([health, fade]) => health === 0 && fade > 0).length / 60;
  assert.ok(Math.abs(wilting - 1) < 0.04 && Math.abs(fading - 1) < 0.04, `wilted ${wilting} s, faded ${fading} s`);
  for (let i = 1; i < seen.length; i++) {
    assert.ok(seen[i - 1][0] - seen[i][0] < 0.02 && seen[i][0] <= seen[i - 1][0] + 1e-6, `health jumps at ${i}`);
    assert.ok(seen[i][1] - seen[i - 1][1] < 0.02 && seen[i][1] >= seen[i - 1][1], `fade jumps at ${i}`);
  }
  assert.equal(allLeaves(plant).includes(older), false);
});

test('the lean of a shoot with a damaged leaf does not jump when that leaf is dropped', async () => {
  const engine = await loadEngine();
  const { species, plant, bed, older } = dropCase(engine);
  // As if it had been short of water before.
  Object.assign(older, { health: 0.5, prevHealth: 0.5 });
  Object.assign(plant, { restless: true, poseStale: true });
  feed(engine, plant, species, bed, 1, 0.01);
  const out = new Float32Array(16 * 9);
  const leanAt = (alpha) => {
    posedLeaves(engine, plant, species, alpha, 0, out, 0);
    return Math.hypot(out[4], out[5]);
  };
  const before = leanAt(1);
  assert.ok(before > 0.02, `lean ${before}`);
  setRoof(engine, bed, true);
  assert.equal(feed(engine, plant, species, bed).drops, 1);
  close(leanAt(0), before, 'lean at the start of the drop', 1e-6);
  let last = before;
  for (let frame = 1; frame <= 10; frame++) {
    const lean = leanAt(frame / 10);
    assert.ok(lean <= last + 1e-6 && last - lean < 0.4 * before, `lean from ${last} to ${lean}`);
    last = lean;
  }
  close(last, 0, 'the healthy leaf stands straight', 1e-6);
});

test('a shoot never drops its last living leaf', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([MAIN, L(), L(), L(), APEX]);
  const { plant, bed } = sow(engine, species);
  setRoof(engine, bed, true);
  let drops = 0;
  for (let i = 0; i < 60 * 6 && !plant.dead; i++) {
    const result = feed(engine, plant, species, bed);
    drops += result.drops;
    if (!plant.dead) assert.ok(livingLeaves(plant).length >= 1);
  }
  assert.equal(drops, 2);
  assert.ok(plant.dead, 'the last leaf starves instead');
});

test('a leaf takes at least a phyllochron to build, and a paused project keeps what was paid', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([MAIN, L(), APEX]);
  const { plant, bed } = sow(engine, species);
  const dt = species.phyllochron_s / 10;
  const apex = plant.symbols.find((s) => s.kind === 'A');
  const paid = () => engine.openProjects(plant)[0].paid;
  for (let i = 1; i <= 4; i++) {
    assert.equal(feed(engine, plant, species, bed, 1, dt).births, 0);
    close(paid(), (i / 10) * 0.6, `paid after ${i} steps`);
  }
  const { project } = apex;
  // In the dark its leaf would catch nothing.
  setRoof(engine, bed, true);
  for (let i = 0; i < 20; i++) {
    feed(engine, plant, species, bed, 1, dt);
    close(paid(), 0.24, 'paid while paused');
    assert.ok(engine.openProjects(plant)[0].ratio <= 1);
  }
  setRoof(engine, bed, false);
  let births = 0;
  for (let i = 0; i < 6; i++) births += feed(engine, plant, species, bed, 1, dt).births;
  assert.equal(births, 1);
  assert.equal(apex.project, project, 'the same project was finished');
  const leaf = allLeaves(plant)[1];
  assert.equal(leaf.azimuth, project.serves.azimuth);
  assert.equal(engine.plantString(plant), 'S0 L1 L2 B2 A3');
});

test('a project lost with its place gives back the share of what was paid', async () => {
  const engine = await loadEngine();
  // The bud belongs to the oldest leaf, which starves.
  const species = fixedSpecies([MAIN, L(), BUD, L()], { photoShare: 0 });
  const { plant, bed } = sow(engine, species);
  for (let i = 0; i < 3; i++) feed(engine, plant, species, bed, 1, 0.05);
  const [{ paid }] = engine.openProjects(plant);
  assert.ok(paid > 0);
  Object.assign(plant, { water: 0 });
  allLeaves(plant)[0].health = 0.01;
  const result = step(engine, plant, species, bed, { dt: 0.05 });
  assert.equal(result.deaths, 1);
  close(result.energyLost, 0.7 * (1 + paid), 'energy lost');
  assert.deepEqual(placeProjects(engine, plant), []);
  assert.equal(engine.plantString(plant), 'S0 L1 L1');
});

test('a place draws its candidates once and keeps the one that adds the most light', async () => {
  const engine = await loadEngine();
  const candidates = 6;
  for (const seed of SEEDS) {
    const species = fixedSpecies([MAIN, L(), APEX], { candidates });
    const { produce } = species.rules.A({ rank: 2 }, {});
    const drawn = [];
    species.rules.A = () => ({
      action: 'leaf',
      produce: (draw) => {
        const symbols = produce(draw);
        drawn.push(symbols);
        return symbols;
      },
    });
    const { plant, bed } = sow(engine, species, seed);
    feed(engine, plant, species, bed, 1, 0.01);
    feed(engine, plant, species, bed, 1, 0.01);
    assert.equal(drawn.length, candidates);
    const { project } = plant.symbols.find((s) => s.kind === 'A');
    const fresh = engine.createPlant(species, seed);
    const other = createBed(engine, species);
    engine.refreshLight(fresh, species, other);
    const [first] = allLeaves(fresh);
    const lights = drawn.map(([leaf]) => {
      const blade = new Int32Array(engine.BLADE_STRIDE);
      engine.placeBlade(other.map, other.place, fresh.shoots[0].symbol, leaf, 100, first.sheath_m, 1, blade, 0);
      return engine.caughtArea(other.map, blade, 0, false) - engine.takenFromOwn(other.own, other.map, blade, 0);
    });
    assert.equal(drawn.indexOf(project.symbols), lights.indexOf(Math.max(...lights)), `seed ${seed}: ${lights}`);
  }
});

test('the light map always holds exactly the living leaves at their age, also at a new size or width', async () => {
  const engine = await loadEngine();
  let species = makeSpecies();
  const { plant, bed } = sow(engine, species, 3);
  const check = (what) => {
    engine.refreshLight(plant, species, bed);
    const { map } = createBed(engine, species);
    const blade = new Int32Array(engine.BLADE_STRIDE);
    for (const { symbol, leaves } of plant.shoots) {
      for (const leaf of leaves.filter(engine.isAlive)) {
        const age = Math.min(3, plant.clock - leaf.birth);
        engine.placeBlade(map, bed.place, symbol, leaf, age, leaf.enclosing_m,
          species.organs.leaf.reference.area_factor, blade, 0);
        engine.enterBlade(map, blade, 0, 1);
      }
    }
    assert.deepEqual([...bed.map.shade], [...map.shade], what);
    const once = [...bed.map.shade];
    engine.refreshLight(plant, species, bed);
    assert.deepEqual([...bed.map.shade], once, `${what}: a second refresh changed the map`);
  };
  for (let k = 0; k < 12; k++) {
    if (k === 5) species = makeSpecies({ areaFactor: 3 });
    if (k === 6) bed.place = { ...bed.place, mmPerModelMetre: 1300 };
    if (k === 9) species = makeSpecies({ areaFactor: 1.7 });
    run(engine, plant, species, bed, 1.5, k === 3 || k === 9 ? 0.1 : 1);
    check(`after ${1.5 * (k + 1)} s`);
  }
  assert.ok(livingLeaves(plant).length > 10);
});

test('prices follow the stores and the inflow, whose sudden changes count by half at each step', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([MAIN, L(), L(0.5)], { seedEnergy: 3 });
  const { plant, bed } = sow(engine, species);
  let inflow = 0;
  for (const water of [0.012, 0.012, 0, 0.004, 0]) {
    const before = { water: plant.water + water, energy: plant.energy, income: plant.income, units: plant.units };
    step(engine, plant, species, bed, { water, supply: 0.01 });
    inflow = (inflow + water / DT) / 2;
    close(plant.inflow, inflow, 'inflow');
    const expected = expectedPrices(engine, species, { ...before, inflow }, 1.5, 0.01);
    for (const resource of ['water', 'energy']) {
      for (const key of ['value', 'interest']) {
        close(plant.prices[resource][key], expected[resource][key], `${key} of ${resource}`, 1e-9);
      }
    }
  }
});

test('a young leaf photosynthesizes for the light it will catch full grown', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([MAIN, L()], { seedWater: 0.1, seedEnergy: 15 });
  const { flows } = species.organs.leaf;
  const { plant, bed } = sow(engine, species);
  feed(engine, plant, species, bed, 1, species.phyllochron_s / 2);
  const result = feed(engine, plant, species, bed);
  const { water, energy } = plant.prices;
  assert.ok(result.energyMade > 0);
  assert.ok((energy.value * result.energyMade) / DT < water.value * flows.photoWater, 'what it makes now does not pay');
  close(result.waterUsed, (flows.water + flows.photoWater) * DT, 'water used');
});

test('the room in the store counts the upkeep that leaves it in the same step', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([MAIN, L()], { seedWater: 0.1 });
  const { plant, bed } = sow(engine, species);
  run(engine, plant, species, bed, 2);
  const { energyMade: made, energyUsed: upkeep } = feed(engine, plant, species, bed);
  assert.ok(made > upkeep && upkeep > 0);
  const store = species.energy.store_max;
  plant.energy = store - made + upkeep / 2;
  forgetRest(plant);
  assert.equal(feed(engine, plant, species, bed).energyMade, made);
  close(plant.energy, store - upkeep / 2, 'store');
  plant.energy = store - made + 1.5 * upkeep;
  forgetRest(plant);
  assert.equal(feed(engine, plant, species, bed).energyMade, 0);
});

test('after a change of size a growing leaf is judged by its full-grown light at the new size', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([MAIN, L()], { seedWater: 0.1, seedEnergy: 15, extinction: 0 });
  const { flows } = species.organs.leaf;
  const { plant, bed } = sow(engine, species);
  bed.place.mmPerModelMetre = 250;
  run(engine, plant, species, bed, 3 * DT);
  assert.ok(plant.clock < 3, 'the leaf still grows');
  bed.place = { ...bed.place, mmPerModelMetre: 2500 };
  const result = feed(engine, plant, species, bed);
  close(result.waterUsed, (flows.water + flows.photoWater) * DT, 'it photosynthesizes');
});

/** Light in full-size leaves that the plant would catch more if `blade` joined its own `blades`, all in `map`. */
function addedLight(engine, map, full, blades, blade) {
  const lit = () => blades.reduce((sum, own) => sum + engine.caughtArea(map, own, 0, true), 0);
  const alone = lit();
  engine.enterBlade(map, blade, 0, 1);
  const added = engine.caughtArea(map, blade, 0, true) + lit() - alone;
  engine.enterBlade(map, blade, 0, -1);
  return added / full;
}

/** A fresh light map of the living leaves as they stood when the last step began; `add` also takes a lost leaf in. */
function rebuildLight(engine, plant, species, place) {
  const { map } = createBed(engine, species);
  const blades = [];
  const add = (shoot, leaf) => {
    const age = plant.clock - plant.lastClock - leaf.birth;
    // A leaf born in the step has no blade yet.
    if (age < -1e-9) return null;
    const blade = new Int32Array(engine.BLADE_STRIDE);
    engine.placeBlade(map, place, shoot, leaf, Math.min(3, Math.max(0, age)), leaf.enclosing_m,
      species.organs.leaf.reference.area_factor, blade, 0);
    engine.enterBlade(map, blade, 0, 1);
    blades.push(blade);
    return blade;
  };
  for (const { symbol, leaves } of plant.shoots) for (const leaf of leaves.filter(engine.isAlive)) add(symbol, leaf);
  return { map, blades, add };
}

/** Energy paid per open project, to be taken before a step. */
const paidParts = (engine, plant) => {
  const shown = engine.openProjects(plant);
  return new Map(plant.index.projects.map((project, i) => [project, shown[i].paid]));
};

/**
 * Compares the light and return of every open project after a step with those of the living leaves' fresh light map.
 * @param {Map<object, number>} paidBefore from paidParts
 * @returns {{blade: Int32Array, paid: number}[]} the projects above 1
 */
function checkProjects(engine, plant, species, place, paidBefore, what) {
  const { flows, reference } = species.organs.leaf;
  const { phyllochron_s: phyllochron } = species;
  const { map, blades } = rebuildLight(engine, plant, species, place);
  const full = engine.fullLeafArea(place.mmPerModelMetre, reference.area_factor);
  const shown = engine.openProjects(plant);
  const worthy = [];
  plant.index.projects.forEach((project, i) => {
    const { cost, light, ratio } = shown[i];
    const paid = paidBefore.get(project) ?? 0;
    const blade = new Int32Array(engine.BLADE_STRIDE);
    engine.placeBlade(map, place, project.shoot, project.serves, 3, project.enclosing_m, reference.area_factor,
      blade, 0);
    const expected = addedLight(engine, map, full, blades, blade);
    // It takes a phyllochron to pay in full, and then until the leaf has unfolded.
    const delay = ((cost - paid) / cost + reference.elongation_age) * phyllochron;
    const worth = engine.yieldWorth(engine.presentValues(plant.prices, delay), flows, expected, cost);
    const expectedRatio = worth / ((cost - paid) * plant.prices.energy.value);
    if (ratio > 1) {
      close(light, expected, `${what}: light of project ${i}`, 1e-6);
      close(ratio, expectedRatio, `${what}: return of project ${i}`, 1e-6 * ratio);
      worthy.push({ blade, paid });
    } else {
      assert.ok(light > expected - 1e-6 && ratio > expectedRatio - 1e-6 && expectedRatio <= 1,
        `${what}: project ${i} shows ${light} and ${ratio}, expected at least ${expected} and ${expectedRatio}`);
    }
  });
  return worthy;
}

/** Whether one of the projects would shade a leaf that the step took from the plant. */
function wouldShade(engine, plant, species, place, projects, { shoot, leaf }) {
  const { map, add } = rebuildLight(engine, plant, species, place);
  const blade = add(shoot, leaf);
  const before = engine.caughtArea(map, blade, 0, true);
  return projects.some((project) => {
    engine.enterBlade(map, project.blade, 0, 1);
    const after = engine.caughtArea(map, blade, 0, true);
    engine.enterBlade(map, project.blade, 0, -1);
    return before - after > 1;
  });
}

const livingWithShoot = (engine, plant) => plant.shoots.flatMap(({ symbol, leaves }) =>
  leaves.filter(engine.isAlive).map((leaf) => ({ shoot: symbol, leaf })));

test('in a step that drops a leaf, projects are valued by the light without it', async () => {
  const engine = await loadEngine();
  const species = makeSpecies();
  const seen = { drops: 0, overlaps: 0, partlyPaid: 0 };
  for (const seed of SEEDS) {
    const { plant, bed } = sow(engine, species, seed);
    for (let i = 0; i < 150; i++) {
      const paid = paidParts(engine, plant);
      const living = livingWithShoot(engine, plant);
      const result = feed(engine, plant, species, bed);
      if (result.drops === 0) continue;
      assert.equal(result.deaths, 0);
      const worthy = checkProjects(engine, plant, species, bed.place, paid, `seed ${seed} step ${i}`);
      seen.drops++;
      seen.partlyPaid += worthy.filter((project) => project.paid > 0).length;
      seen.overlaps += living.filter((entry) => !engine.isAlive(entry.leaf) &&
        wouldShade(engine, plant, species, bed.place, worthy, entry)).length;
    }
  }
  assert.ok(seen.overlaps > 0 && seen.partlyPaid > 0, JSON.stringify(seen));
});

test('in a step in which a leaf dies, projects are valued by the light without it', async () => {
  const engine = await loadEngine();
  const species = makeSpecies({ photoShare: 0 });
  const { flows } = species.organs.leaf;
  const seen = { deaths: 0, overlaps: 0 };
  for (const seed of SEEDS) {
    const { plant, bed } = sow(engine, species, seed);
    for (let k = 0; k < 10; k++) {
      run(engine, plant, species, bed, 1.5);
      const paid = paidParts(engine, plant);
      const living = livingWithShoot(engine, plant);
      // The oldest leaf, served last, is nearly dead and misses a tenth of its water.
      const oldest = living.reduce((a, b) => (b.leaf.seq < a.leaf.seq ? b : a));
      oldest.leaf.health = 0.001;
      plant.water = 0;
      const water = flows.water * (engine.livingSize(plant) - 0.1 * oldest.leaf.size) * DT;
      const result = step(engine, plant, species, bed, { water, supply: species.roots.uptake });
      assert.equal(result.deaths, 1);
      assert.equal(engine.isAlive(oldest.leaf), false);
      const worthy = checkProjects(engine, plant, species, bed.place, paid, `seed ${seed} death ${k}`);
      if (wouldShade(engine, plant, species, bed.place, worthy, oldest)) seen.overlaps++;
      seen.deaths++;
    }
  }
  assert.ok(seen.overlaps > 0, JSON.stringify(seen));
});

test('after a change of size, open projects are valued where their leaves would stand at the new size', async () => {
  const engine = await loadEngine();
  const species = makeSpecies();
  let worthy = 0;
  for (const seed of SEEDS.slice(0, 4)) {
    const { plant, bed } = sow(engine, species, seed);
    run(engine, plant, species, bed, 3);
    const paid = paidParts(engine, plant);
    const place = { ...bed.place, mmPerModelMetre: 1400 };
    feed(engine, plant, species, { ...bed, place });
    const kept = checkProjects(engine, plant, species, place, paid, `seed ${seed}`);
    worthy += kept.filter((project) => project.paid > 0).length;
  }
  assert.ok(worthy > 0, 'no project from before the change is worth paying');
});

test('a leaf is dropped once it is worth less than the energy that comes back of it', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([MAIN, L(0.8), L(0.6)], { seedWater: 0.1, seedEnergy: 15 });
  const { flows } = species.organs.leaf;
  const seen = { kept: 0, dropped: 0, keptBelowCost: 0 };
  for (let shade = 0; shade <= 3; shade += 0.1) {
    const { plant, bed } = sow(engine, species);
    run(engine, plant, species, bed, 2);
    const { map, own } = bed;
    engine.addCanopy(map, shade);
    const [older, younger] = allLeaves(plant).map((leaf) => {
      const blade = new Int32Array(engine.BLADE_STRIDE);
      engine.placeBlade(map, bed.place, MAIN, leaf, 3, leaf.enclosing_m, 1, blade, 0);
      return blade;
    });
    // What the plant catches more with the leaf than without it.
    engine.enterBlade(map, older, 0, -1);
    const light = addedLight(engine, map, engine.fullLeafArea(1000, 1), [younger], older);
    engine.enterBlade(map, older, 0, 1);
    const { drops } = feed(engine, plant, species, { map, own, place: bed.place });
    const worth = engine.yieldWorth(engine.presentValues(plant.prices, 0), flows, light, 0.8);
    const recovered = 0.3 * 0.8;
    assert.equal(drops, worth < recovered * plant.prices.energy.value ? 1 : 0, `shade ${shade}: worth ${worth}`);
    seen[drops === 1 ? 'dropped' : 'kept']++;
    if (drops === 0 && worth < recovered) seen.keptBelowCost++;
  }
  assert.ok(Object.values(seen).every((count) => count > 0), JSON.stringify(seen));
});

test('a leaf keeps the enclosing height it was born with', async () => {
  const engine = await loadEngine();
  const species = makeSpecies();
  const { plant, bed } = sow(engine, species, 2);
  const heights = new Map();
  for (let i = 0; i < 40 * 6; i++) {
    const old = new Set(allLeaves(plant));
    feed(engine, plant, species, bed, i > 150 && i < 156 ? 0 : 1);
    for (const { leaves } of plant.shoots) {
      leaves.forEach((leaf, k) => {
        if (!old.has(leaf)) {
          const older = leaves.slice(0, k).filter(engine.isAlive).map((l) => l.sheath_m);
          assert.equal(leaf.enclosing_m, Math.max(0, ...older));
          heights.set(leaf, leaf.enclosing_m);
        } else if (heights.has(leaf)) {
          assert.equal(leaf.enclosing_m, heights.get(leaf));
        }
      });
    }
  }
  assert.ok(heights.size > 20, `${heights.size} leaves`);
});

test('stepping with another species reprices nothing, and the books go on', async () => {
  const engine = await loadEngine();
  const slow = makeSpecies();
  const fast = makeSpecies({ uptake: 1.5, water: 0.075, photoShare: 0, income: 8.75, upkeep: 0.5, phyllochron: 0.16,
    base: 1, hunger: 0.4, horizon: 1, store: 10 });
  for (const seed of SEEDS) {
    const { plant, bed } = sow(engine, slow, seed);
    run(engine, plant, slow, bed, 12);
    for (let k = 0; k < 12; k++) {
      const species = k % 2 === 0 ? fast : slow;
      for (let i = 0; i < 9; i++) {
        const before = held(engine, plant);
        const result = feed(engine, plant, species, bed);
        checkBooks(engine, plant, before, result, result.water, `seed ${seed} switch ${k} step ${i}`);
      }
    }
    assert.ok(!plant.dead);
  }
});

test('starved leaves die oldest first in each shoot, one damaged at a time, and damage stays', async () => {
  const engine = await loadEngine();
  let regrown = 0;
  for (const seed of SEEDS) {
    const species = makeSpecies();
    const { plant, bed } = sow(engine, species, seed);
    run(engine, plant, species, bed, 30);
    const health = new Map();
    const died = new Set();
    const check = () => {
      for (const { leaves } of plant.shoots) {
        const kept = leaves.filter((leaf) => leaf.dropped === engine.NOT_DROPPED);
        const damaged = kept.filter((l) => l.death === null && l.health < 1);
        assert.ok(damaged.length <= 1, `seed ${seed}: ${damaged.length} damaged living leaves in one shoot`);
        for (const leaf of kept) {
          assert.ok(leaf.health <= (health.get(leaf) ?? 1), `seed ${seed}: health rose`);
          health.set(leaf, leaf.health);
          if (leaf.death === null || died.has(leaf)) continue;
          assert.equal(leaf.health, 0);
          assert.ok(leaves.every((o) => o.seq >= leaf.seq || o.death !== null), `seed ${seed}: an older leaf lives`);
          died.add(leaf);
        }
      }
    };
    const phase = (seconds, share) => {
      for (let i = 0; i < seconds * 6; i++) {
        feed(engine, plant, species, bed, share);
        check();
      }
    };
    // The reserve and dropped leaves carry a plant for a while.
    for (let i = 0; i < 90 && died.size === 0; i++) phase(DT, 0);
    assert.ok(died.size > 0, `seed ${seed}: nothing starved`);
    const reduced = livingLeaves(plant).length;
    if (reduced > 0) {
      regrown++;
      phase(20, 1);
      assert.ok(livingLeaves(plant).length > reduced, `seed ${seed}: did not grow back`);
    }
    phase(30, 0);
    assert.ok(plant.dead);
  }
  assert.ok(regrown >= 6, `only ${regrown} plants had a leaf left to grow back from`);
});

test('a leaf wilts by the share of water it misses, and by the share of energy the plant misses', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([MAIN, L(), { kind: '[' }, shootSymbol(1, [0, 0, 0], 1, 0), L(0.5), { kind: ']' }],
    { seedWater: 0, seedEnergy: 0, photoShare: 0, wiltWater: 2, wiltEnergy: 20, income: 1e-9 });
  const { flows } = species.organs.leaf;
  const { plant, bed } = sow(engine, species);
  const [older, younger] = allLeaves(plant);
  // Water for the younger leaf and half of the older one; energy for a quarter of the upkeep.
  plant.energy = 0.25 * flows.upkeep * 1.5 * 0.5;
  step(engine, plant, species, bed, { water: flows.water * (0.5 + 0.5) * 0.5, dt: 0.5 });
  const byEnergy = (0.75 * 0.5) / 20;
  close(younger.health, 1 - byEnergy, 'health of the younger leaf');
  close(older.health, 1 - (0.5 * 0.5) / 2 - byEnergy, 'health of the older leaf');
});

test('a dead leaf takes its bud at once, stays while it fades and is then removed', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([MAIN, L(), { kind: 'X', rank: 1 }, L(), { kind: 'X', rank: 1 }],
    { seedWater: 0, photoShare: 0 });
  species.rules.X = () => null;
  const { water } = species.organs.leaf.flows;
  const { plant, bed } = sow(engine, species);
  // Exactly the water of the younger leaf.
  const half = () => step(engine, plant, species, bed, { water: water * 0.5, dt: 0.5 });
  half();
  assert.equal(half().deaths, 1);
  assert.equal(engine.plantString(plant), 'S0 L1 L1 X1');
  half();
  half();
  assert.equal(engine.leafCount(plant), 2);
  half();
  assert.equal(engine.plantString(plant), 'S0 L1 X1');
});

test('places added while a dead leaf fades return to string order once it is removed', async () => {
  const engine = await loadEngine();
  // Too slow to build anything, so that only the fade rebuilds the lists.
  const species = fixedSpecies([MAIN, { kind: 'X', rank: 1 }, { kind: 'A', rank: 2 }, L(), L()],
    { seedWater: 0, photoShare: 0, phyllochron: 100 });
  species.rules.X = () => null;
  const later = { ...species, rules: { ...species.rules, X: species.rules.A } };
  const { water } = species.organs.leaf.flows;
  const { plant, bed } = sow(engine, species);
  const half = (as) => step(engine, plant, as, bed, { water: water * 0.5, dt: 0.5 });
  half(species);
  assert.equal(half(species).deaths, 1);
  half(later);
  const kinds = () => plant.index.projects.map(({ place }) => place.kind);
  assert.deepEqual(kinds(), ['A', 'X']);
  half(later);
  assert.equal(engine.leafCount(plant), 2);
  half(later);
  assert.equal(engine.leafCount(plant), 1);
  const places = plant.symbols.filter((symbol) => symbol.project);
  sameItems(plant.index.projects, places.map(({ project }) => project), `order of places: ${kinds()}`);
  assert.deepEqual(plant.index.projectSlots, places.map((symbol) => symbol.project.slot));
});

test('a dead leaf that still fades counts in neither the living size nor the demand', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([MAIN, L(), L(0.5)], { seedWater: 0, photoShare: 0 });
  const { water } = species.organs.leaf.flows;
  const { plant, bed } = sow(engine, species);
  assert.equal(step(engine, plant, species, bed, { water: water * 0.5, dt: 1 }).deaths, 1);
  assert.equal(engine.leafCount(plant), 2);
  assert.equal(engine.livingSize(plant), 0.5);
  step(engine, plant, species, bed, { water: species.water.reserve_max, dt: 0.01 });
  // With the reserve nearly full the demand is what the leaf uses and the little that is missing.
  const missing = species.water.reserve_max - plant.water;
  assert.ok(missing > 0 && missing < 1e-4);
  close(engine.demand(plant, species, 0.01), water * 0.5 * 0.01 + missing, 'demand');
});

test('a plant asks for at most its uptake, whatever its leaves need', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([MAIN, L(), L()], { uptake: 0.01 });
  const { plant } = sow(engine, species);
  close(engine.demand(plant, species, 0.5), 0.005, 'demand');
});

test('a plant that loses its last leaf is dead at once, loses what it holds and is gone when faded', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([MAIN, L(), APEX], { seedWater: 0 });
  const { plant, bed } = sow(engine, species);
  const before = held(engine, plant);
  const result = step(engine, plant, species, bed, { dt: 1 });
  assert.deepEqual([plant.dead, plant.gone, plant.energy, plant.water, result.births], [true, false, 0, 0, 0]);
  checkBooks(engine, plant, before, result, 0, 'death');
  assert.ok(isBare(bed));
  // Water still held for it is lost, too.
  assert.equal(step(engine, plant, species, bed, { water: 0.01, dt: 0.5 }).waterLost, 0.01);
  assert.deepEqual([plant.gone, engine.leafCount(plant)], [false, 1]);
  step(engine, plant, species, bed, { dt: 0.5 });
  step(engine, plant, species, bed, { dt: 0.5 });
  assert.deepEqual([plant.gone, engine.leafCount(plant)], [true, 0]);
});

/** Kills the living leaves of the shoot of `order` by hand-made damage and waits until it is gone. */
function starveShoot(engine, plant, species, bed, order) {
  const { water } = species.organs.leaf.flows;
  for (let i = 0; i < 40 && plant.shoots.some((s) => s.symbol.order === order); i++) {
    const doomed = plant.shoots.find((s) => s.symbol.order === order).leaves;
    const rest = livingLeaves(plant).filter((leaf) => !doomed.includes(leaf));
    // Exactly the water of the other leaves, which are younger and so are served first.
    Object.assign(plant, { water: 0 });
    step(engine, plant, species, bed, { water: water * rest.reduce((sum, l) => sum + l.size, 0) * 0.25, dt: 0.25 });
  }
}

test('a dead parent shoot leaves its side shoot with its base, axis and leaves, and it keeps growing', async () => {
  const engine = await loadEngine();
  const side = shootSymbol(1, [0.004, 0.001, 0], 1.2, 0.3);
  const species = fixedSpecies([MAIN, L(), { kind: '[' }, side, L(), { kind: 'A', rank: 2 }, { kind: ']' }],
    { photoShare: 0 });
  // Too impatient to build while the parent dies.
  const idle = structuredClone({ ...species, axiom: null, rules: null });
  Object.assign(idle, { axiom: species.axiom, rules: { A: () => null, B: () => null } });
  const { plant, bed } = sow(engine, idle);
  const [leaf] = plant.shoots[1].leaves;
  starveShoot(engine, plant, idle, bed, 0);
  assert.equal(engine.plantString(plant), '[S1 L1 A2]');
  assert.equal(plant.dead, false);
  assert.equal(plant.shoots[0].leaves[0], leaf);
  const out = new Float32Array(16);
  posedLeaves(engine, plant, idle, 1, 0, out, 0);
  const expected = Float32Array.of(...side.base, Math.sin(0.3) * Math.cos(1.2), Math.sin(0.3) * Math.sin(1.2));
  [...out.subarray(0, 3), out[4], out[5]].forEach((v, i) => close(v, expected[i], `base and axis ${i}`, 1e-7));
  run(engine, plant, species, bed, 5);
  assert.ok(plant.shoots[0].leaves.length > 3, `the side shoot stopped at ${engine.plantString(plant)}`);
  assert.match(engine.plantString(plant), /^\[S1 L\d+ .*A\d+.*\]/);
});

test('symbols after an emptied shoot stay with their own shoot, and its side shoot moves up in place', async () => {
  const engine = await loadEngine();
  // S1's leaf is the oldest; S2 hangs inside S1, and the main shoot goes on after S1's bracket.
  const species = fixedSpecies([MAIN,
    { kind: '[' }, shootSymbol(1, [0.01, 0, 0], 1, 0.2), L(),
    { kind: '[' }, shootSymbol(2, [0.02, 0, 0], 2, 0.4), L(), { kind: 'X', rank: 2 }, { kind: ']' },
    { kind: ']' }, L(), { kind: 'X', rank: 7 }], { photoShare: 0 });
  species.rules.X = () => null;
  const { plant, bed } = sow(engine, species);
  starveShoot(engine, plant, species, bed, 1);
  assert.equal(engine.plantString(plant), 'S0 [S2 L1 X2] L1 X7');
  assert.deepEqual(plant.shoots.map((s) => [s.symbol.order, s.symbol.base[0], s.leaves.length, s.others.length]),
    [[0, 0, 1, 1], [2, 0.02, 1, 1]]);
});

test('string and slots stay bounded over ten minutes of alternating feeding and shortage', async () => {
  const engine = await loadEngine();
  for (const seed of SEEDS.slice(0, 4)) {
    const species = makeSpecies();
    const { plant, bed } = sow(engine, species, seed);
    const longest = [0, 0];
    for (let cycle = 0; cycle < 20; cycle++) {
      for (let i = 0; i < 30 * 6 && !plant.dead; i++) {
        feed(engine, plant, species, bed, i < 20 * 6 ? 1 : 0.2);
        const half = cycle < 10 ? 0 : 1;
        longest[half] = Math.max(longest[half], plant.symbols.length);
        const slots = checkSlots(engine, plant, `seed ${seed} cycle ${cycle} step ${i}`);
        assert.ok(slots <= 128, `seed ${seed}: ${slots} slots`);
      }
      for (const { leaves, others } of plant.shoots) {
        const buds = others.filter((s) => s.kind === 'B').length;
        assert.ok(buds <= leaves.filter((l) => l.death === null).length, `seed ${seed}: buds outlive their leaves`);
        assert.ok(leaves.length > 0 || others.length > 0, `seed ${seed}: an empty shoot stayed`);
      }
    }
    assert.equal(plant.dead, false, `seed ${seed} died`);
    assert.ok(longest[1] < 300 && longest[1] < 1.3 * longest[0], `seed ${seed}: longest ${longest}`);
  }
});

test('a seed holds its slot while it is paid and once ripe, and releasing it frees the slot', async () => {
  const engine = await loadEngine();
  const species = makeSpecies({ seedWorth: 3.6 });
  const { plant, bed } = sow(engine, species);
  let released = 0;
  for (let i = 0; i < 60 * 6; i++) {
    feed(engine, plant, species, bed);
    checkSlots(engine, plant, `step ${i}`);
    if (!engine.hasRipeSeed(plant)) continue;
    engine.releaseSeed(plant);
    checkSlots(engine, plant, `release at step ${i}`);
    released++;
  }
  assert.ok(released > 0, 'no seed was paid');
});

test('stepPlant rejects amounts it cannot use', async () => {
  const engine = await loadEngine();
  const species = makeSpecies();
  const { plant, bed } = sow(engine, species);
  for (const dt of [0, -1, NaN]) assert.throws(() => step(engine, plant, species, bed, { dt }), /dt is .*above 0/);
  assert.throws(() => step(engine, plant, species, bed, { water: NaN }), /water is NaN; give a finite amount/);
  assert.throws(() => step(engine, plant, species, bed, { supply: -1 }), /supply is -1; give a finite amount/);
});

/** One turn with all the plant asks for; returns whether it took a full decision, and the step's result. */
function turn(engine, plant, species, bed, share = 1) {
  let result;
  const decided = decidedIn(plant, () => { result = feed(engine, plant, species, bed, share); });
  return { decided, result };
}

/** A lone plant of makeSpecies, or of `values`, that has stopped growing and rests, under a light canopy. */
async function resting(values = {}, seed = 1) {
  const engine = await loadEngine();
  const species = makeSpecies({ seedWater: 0.1, ...values });
  const { plant, bed } = sow(engine, species, seed);
  engine.addCanopy(bed.map, 0.2);
  run(engine, plant, species, bed, 60);
  // A turn that decided leaves the next to rest.
  turn(engine, plant, species, bed);
  assert.equal(turn(engine, plant, species, bed).decided, false, 'the plant rests');
  return { engine, species, plant, bed };
}

test('a resting turn books the water and upkeep, keeps the store and moves the clock and pose on as a decision does',
  async () => {
    const rested = await resting();
    const twin = await resting();
    const { engine, species, plant, bed } = rested;
    const { flows } = species.organs.leaf;
    for (let k = 0; k < 12; k++) {
      const before = { ...held(engine, plant), store: plant.energy, clock: plant.clock, time: plant.time };
      const shade = bed.map.shade.slice();
      const { decided, result } = turn(engine, plant, species, bed);
      assert.equal(decided, false);
      forgetRest(twin.plant);
      assert.equal(turn(twin.engine, twin.plant, twin.species, twin.bed).decided, true);
      checkBooks(engine, plant, before, result, result.water, `turn ${k}`);
      const size = engine.livingSize(plant);
      close(result.energyUsed, (flows.upkeep * size + species.roots.upkeep * plant.units) * DT, 'upkeep');
      assert.equal(result.energyMade, result.energyUsed);
      assert.equal(plant.energy, before.store);
      close(result.waterUsed, plant.need * DT, 'the water it asks for is what it uses');
      // What its leaves always need, and some of what photosynthesis would cost all of them.
      assert.ok(plant.need > flows.water * size && plant.need < (flows.water + flows.photoWater) * size,
        `need ${plant.need}`);
      close(plant.income, result.energyUsed / DT, 'income');
      close(plant.clock, before.clock + DT / species.phyllochron_s, 'clock');
      close(plant.time, before.time + DT, 'time');
      assert.deepEqual([plant.lastDt, plant.lastClock], [DT, DT / species.phyllochron_s]);
      assert.deepEqual(bed.map.shade, shade);
      assert.equal(plant.clock, twin.plant.clock);
      assert.equal(engine.plantString(plant), engine.plantString(twin.plant));
      const drawn = records(twin.engine, twin.plant, twin.species);
      const own = records(engine, plant, species);
      assert.equal(own.length, drawn.length);
      own.forEach((v, i) => {
        // The ages of the resting plant are summed from two numbers, each rounded to float32.
        const most = i % 16 === 7 ? 2.5e-7 * drawn[i] : 0;
        assert.ok(Math.abs(v - drawn[i]) <= most, `pose: slot ${i} is ${v}, not ${drawn[i]}`);
      });
    }
  });

test('the water a plant uses while resting stays near what full decisions use', async () => {
  for (const seed of SEEDS.slice(0, 4)) {
    const used = [];
    for (const forced of [false, true]) {
      const { engine, species, plant, bed } = await resting({}, seed);
      let water = 0;
      for (let k = 0; k < 600; k++) {
        if (forced) forgetRest(plant);
        water += turn(engine, plant, species, bed).result.waterUsed;
      }
      used.push(water);
    }
    assert.ok(Math.abs(used[0] / used[1] - 1) < 0.05, `seed ${seed}: ${used}`);
  }
});

test('a resting plant decides on the very next turn when its water, supply or store falls short', async () => {
  const cases = {
    'water stops': ({ engine, plant, species, bed }) =>
      engine.stepPlant(plant, species, { ...bed, water: 0, supply: 1, supplyOneMore: 1 }, DT),
    'ground cannot supply full photosynthesis': ({ engine, plant, species, bed }) => {
      const { flows } = species.organs.leaf;
      const supply = 0.99 * (flows.water + flows.photoWater) * engine.livingSize(plant);
      engine.stepPlant(plant, species, { ...bed, water: engine.demand(plant, species, DT), supply,
        supplyOneMore: supply }, DT);
    },
    'store below 95%': ({ engine, plant, species, bed }) => {
      plant.energy = 0.94 * species.energy.store_max;
      feed(engine, plant, species, bed);
    },
    'a new species object': ({ engine, plant, species, bed }) => feed(engine, plant, { ...species }, bed),
    'a larger plant': ({ engine, plant, species, bed }) =>
      feed(engine, plant, species, { ...bed, place: { ...bed.place, mmPerModelMetre: 1001 } }),
    'wider leaves': ({ engine, plant, bed }) =>
      feed(engine, plant, makeSpecies({ seedWater: 0.1, areaFactor: 2 }), bed),
    'another extinction': ({ engine, plant, species, bed }) => {
      bed.map.extinction *= 1.01;
      feed(engine, plant, species, bed);
    },
  };
  for (const [name, change] of Object.entries(cases)) {
    const set = await resting();
    assert.equal(decidedIn(set.plant, () => change(set)), true, name);
  }
});

test('a resting plant decides when the shade moves beyond the tolerance either way, or back again', async () => {
  const { engine, species, plant, bed } = await resting();
  const after = (index) => {
    engine.addCanopy(bed.map, index);
    return turn(engine, plant, species, bed).decided;
  };
  // Darker light may make it drop a leaf, which takes some turns to fade.
  const settle = () => {
    for (let k = 0; turn(engine, plant, species, bed).decided; k++) assert.ok(k < 100, 'it does not rest again');
  };
  assert.equal(after(0.02), false, 'within, darker');
  assert.equal(after(-0.04), false, 'within, lighter');
  assert.equal(after(0.06), true, 'darker');
  settle();
  assert.equal(after(-0.04), true, 'back to the old light, against the new reference');
  settle();
  assert.equal(after(-0.04), true, 'lighter');
});

test('slow drift of the shade adds up against the last full decision', async () => {
  for (const sign of [1, -1]) {
    const { engine, species, plant, bed } = await resting();
    const decided = [];
    for (let k = 0; k < 3; k++) {
      engine.addCanopy(bed.map, sign * 0.012);
      decided.push(turn(engine, plant, species, bed).decided);
    }
    assert.deepEqual(decided, [false, false, true], `sign ${sign}`);
  }
});

test('a resting plant that skips the sums of its shade decides on the same turns as one that always takes them',
  async () => {
    const engine = await loadEngine();
    const species = makeSpecies({ seedWater: 0.1 });
    // In the middle of a tile's edge, and at the edge of the arena, so that blades stand in its last columns.
    for (const [x, y] of [[100, 0], [495, -495]]) {
      const [one, twin] = [sow(engine, species), sow(engine, species)];
      for (const { bed } of [one, twin]) Object.assign(bed.place, { x, y });
      const random = seededRandom(7);
      const neighbours = [];
      const seen = { skipped: 0, summed: 0, decided: 0 };
      for (let k = 0; k < 2500; k++) {
        // Blades come and go around it, some within reach of its own, at times after its turn and at times before.
        for (let n = k < 200 || random() < 0.7 ? 0 : 1 + Math.floor(3 * random()); n > 0; n--) {
          const sign = neighbours.length > 0 && random() < 0.5 ? -1 : 1;
          if (sign > 0) neighbours.push(neighbourBlade(engine, one.bed.map, x, y, random));
          const [blade] = sign > 0 ? neighbours.slice(-1)
            : neighbours.splice(Math.floor(random() * neighbours.length), 1);
          for (const { bed } of [one, twin]) engine.enterBlade(bed.map, blade, 0, sign);
        }
        const before = one.plant.rest.lightSeen;
        const moved = one.bed.map.changes > before;
        twin.plant.rest.lightSeen = -1;
        const decided = [one, twin].map(({ plant, bed }) => turn(engine, plant, species, bed).decided);
        assert.equal(decided[0], decided[1], `turn ${k} at ${x}, ${y}`);
        if (decided[0]) seen.decided += k > 200;
        else if (one.plant.rest.lightSeen > before) seen.summed++;
        else if (moved) seen.skipped++;
      }
      assert.ok(Object.values(seen).every((n) => n > 20), JSON.stringify(seen));
      assert.deepEqual(one.bed.map.shade, twin.bed.map.shade);
    }
  });

test('a resting plant watches the tiles of its leaves and those of its projects', async () => {
  const engine = await loadEngine();
  const species = makeSpecies({ seedWater: 0.1 });
  const seen = { leavesAlone: 0, projectsAlone: 0 };
  for (let k = 0; k < 60; k++) {
    const place = { x: (5 * k) % 200, y: (37 * k) % 200 };
    const { plant, bed } = sow(engine, species, SEEDS[k % SEEDS.length]);
    Object.assign(bed.place, place);
    run(engine, plant, species, bed, 60);
    assert.ok(plant.rest.species, 'the plant rests');
    const boxOf = (slots) => {
      const columns = slots.flatMap((slot) => [0, 1, 2, 3].map((i) => Math.floor(plant.blades[slot * 8 + i] / 25)));
      const [xs, ys] = [columns.map((c) => Math.floor((c % 40) / 8)), columns.map((c) => Math.floor(c / 40 / 8))];
      return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    };
    const { slots, projectSlots } = plant.index;
    const [leaves, projects, all] = [slots, projectSlots, [...slots, ...projectSlots]].map(boxOf);
    assert.deepEqual(plant.rest.tiles, all, `at ${place.x}, ${place.y} mm`);
    seen.leavesAlone += JSON.stringify(projects) !== JSON.stringify(all);
    seen.projectsAlone += JSON.stringify(leaves) !== JSON.stringify(all);
  }
  assert.ok(Object.values(seen).every((n) => n > 0), JSON.stringify(seen));
});

test('the shade above the projects and above the leaves each count on their own', async () => {
  for (const [own, other] of [['slots', 'projectSlots'], ['projectSlots', 'slots']]) {
    const { engine, species, plant, bed } = await resting();
    const cells = (slots) => slots.flatMap((slot) => [0, 1, 2, 3].map((i) => plant.blades[slot * 8 + i]));
    const shared = new Set(cells(plant.index[other]));
    const alone = new Set(cells(plant.index[own]).filter((cell) => !shared.has(cell)));
    assert.ok(alone.size > 0, `no cell of its ${own} alone`);
    // 0.5 leaf area index on those cells, far above the tolerance on the mean.
    for (const cell of alone) bed.map.shade[cell] += 0.5 * engine.SHADE_PER_LAI;
    // Written past enterBlade, so the map must be told: a canopy of nothing notes a change everywhere.
    engine.addCanopy(bed.map, 0);
    assert.equal(turn(engine, plant, species, bed).decided, true, own);
  }
});

test('a plant whose leaves wilt or fade does not rest, however well it is supplied again', async () => {
  const { engine, species, plant, bed } = await resting();
  const supply = 1;
  const dry = () => engine.stepPlant(plant, species, { ...bed, water: 0, supply, supplyOneMore: supply }, DT);
  dry();
  plant.water = 0;
  dry();
  assert.ok(plant.restless, 'a leaf wilts');
  // Water again: the turn after a wilting one still decides.
  assert.equal(turn(engine, plant, species, bed).decided, true, 'after wilting');
  const fading = () => plant.leaves.some((leaf) => leaf.death !== null);
  for (let k = 0; !fading(); k++) {
    plant.water = 0;
    dry();
    assert.ok(k < 200 && !plant.dead, 'no leaf died');
  }
  for (let k = 0; fading(); k++) {
    assert.equal(turn(engine, plant, species, bed).decided, true, `turn ${k} of the fading`);
    assert.ok(k < 200, 'the dead leaf is never removed');
  }
});

test('a plant does not rest before its blades are grown in the light map', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([MAIN, L()], { seedWater: 0.1, seedEnergy: 20, extinction: 0 });
  const [one, twin] = [sow(engine, species), sow(engine, species)];
  let rested = 0;
  for (let k = 0; k < 30; k++) {
    one.plant.energy = species.energy.store_max;
    twin.plant.energy = species.energy.store_max;
    forgetRest(twin.plant);
    feed(engine, twin.plant, species, twin.bed);
    if (turn(engine, one.plant, species, one.bed).decided) continue;
    rested++;
    assert.deepEqual(one.bed.map.shade, twin.bed.map.shade, `turn ${k}`);
  }
  assert.ok(rested > 5, `${rested} turns rested`);
});

test('a plant whose leaves cannot make their upkeep again does not rest', async () => {
  const engine = await loadEngine();
  // One leaf, which is never dropped, under a roof, so that nothing else makes a turn decide.
  const species = fixedSpecies([MAIN, L()], { seedWater: 0.1, seedEnergy: 20 });
  const { plant, bed } = sow(engine, species);
  setRoof(engine, bed, true);
  for (let k = 0; k < 24; k++) {
    plant.energy = species.energy.store_max;
    assert.equal(turn(engine, plant, species, bed).decided, true, `turn ${k} in the dark`);
  }
});

/** One turn with all the plant asks for from ground that can give `supply`, and `supplyOneMore` with one more unit. */
function turnOn(engine, plant, species, bed, supply, supplyOneMore = supply) {
  const water = Math.min(engine.demand(plant, species, DT), supply * DT);
  const decided = decidedIn(plant, () => step(engine, plant, species, bed, { water, supply, supplyOneMore }));
  return { decided, water };
}

test('a plant that settled on a low supply grows on once the ground is wet again', async () => {
  const engine = await loadEngine();
  const { createGrass } = await import('../public/worlds/glade/species/grass.mjs');
  const { PRESETS } = await import('../public/worlds/glade/params.mjs');
  const species = createGrass({ ...PRESETS.standing.grass, seed_worth: 0 });
  const [gated, twin] = [sow(engine, species), sow(engine, species)];
  const turnBoth = (cap) => [gated, twin].map(({ plant, bed }, i) => {
    if (i === 1) forgetRest(plant);
    const supply = Math.min(engine.uptakeOf(species, plant.units), cap);
    const supplyOneMore = Math.min(engine.uptakeOf(species, plant.units + 1), cap);
    return { ...turnOn(engine, plant, species, bed, supply, supplyOneMore), supply };
  })[0];
  for (let k = 0; k < 540; k++) turnBoth(0.5 * species.roots.uptake);
  const settled = engine.livingSize(gated.plant);
  assert.ok(gated.plant.rest.species, 'its last decision did nothing');
  assert.equal(turnBoth(Infinity).decided, true, 'the supply rose');
  for (let k = 0; k < 360; k++) {
    const { plant } = gated;
    const before = { ...plant };
    const size = engine.livingSize(plant);
    const { decided, water, supply } = turnBoth(Infinity);
    if (decided) continue;
    // What its reserve and inflow make water worth is what its last decision saw.
    const held = { ...before, water: before.water + water, inflow: 0.5 * (before.inflow + water / DT) };
    const { value } = expectedPrices(engine, species, held, size, supply).water;
    assert.ok(Math.abs(value / plant.prices.water.value - 1) <= 0.02, `turn ${k}: ${value}`);
  }
  const [size, always] = [engine.livingSize(gated.plant), engine.livingSize(twin.plant)];
  assert.ok(always > 2 * settled, `the twin grows from ${settled} to ${always}`);
  assert.ok(Math.abs(size / always - 1) < 0.02, `${size} against ${always}`);
});

test('a resting plant decides when water turns dearer or cheaper to it', async () => {
  const uptake = (set) => set.engine.uptakeOf(set.species, set.plant.units);
  const full = ({ engine, plant, species }) => {
    const { flows } = species.organs.leaf;
    return (flows.water + flows.photoWater) * engine.livingSize(plant);
  };
  const cases = {
    'the supply falls, though it still covers the leaves': [(set) => 1.01 * full(set), () => {}],
    'the reserve has run low': [uptake, (set) => { set.plant.water = 0; }],
    'the inflow was far above the supply': [uptake, (set) => { set.plant.inflow = 3 * uptake(set); }],
  };
  for (const [name, [supply, change]] of Object.entries(cases)) {
    const set = await resting();
    change(set);
    assert.equal(turnOn(set.engine, set.plant, set.species, set.bed, supply(set)).decided, true, name);
  }
});

test('a resting plant rests on through a small change of the water price, and decides beyond it', async () => {
  for (const [share, decides] of [[0.998, false], [1.002, false], [0.98, true], [1.02, true]]) {
    const { engine, species, plant, bed } = await resting();
    const supply = share * engine.uptakeOf(species, plant.units);
    const size = engine.livingSize(plant);
    const water = Math.min(engine.demand(plant, species, DT), supply * DT);
    const held = { ...plant, water: plant.water + water, inflow: 0.5 * (plant.inflow + water / DT) };
    const moved = Math.abs(expectedPrices(engine, species, held, size, supply).water.value /
      plant.prices.water.value - 1);
    assert.ok(decides ? moved > 0.03 && moved < 0.2 : moved < 0.015, `the price moves by ${moved} at ${share}`);
    assert.equal(turnOn(engine, plant, species, bed, supply).decided, decides, `supply x${share}`);
  }
});

test('the water price of a resting turn counts the inflow with this turn averaged in', async () => {
  const { engine, species, plant, bed } = await resting();
  const supply = engine.uptakeOf(species, plant.units);
  // Above the supply before this turn's water is averaged in, below it after.
  plant.inflow = 1.2 * supply;
  assert.equal(turnOn(engine, plant, species, bed, supply).decided, false);
});

test('a resting plant decides when one more root unit would bring more, or less, than at its last decision',
  async () => {
    for (const [before, within, beyond] of [[0, 0.01, 0.03], [1, 0.99, 0.97]]) {
      // A unit so dear that none is ever bought.
      const { engine, species, plant, bed } = await resting({ costPower: 30 });
      const supply = engine.uptakeOf(species, plant.units);
      const gain = (share) => turnOn(engine, plant, species, bed, supply, supply + share * species.roots.uptake);
      for (let k = 0; gain(before).decided; k++) assert.ok(k < 100, 'it does not rest again');
      assert.equal(gain(within).decided, false, `from ${before} to ${within}`);
      assert.equal(gain(beyond).decided, true, `from ${before} to ${beyond}`);
    }
  });

test('a plant that may rest ends as large as one that always decides, where energy is worth little', async () => {
  const engine = await loadEngine();
  const { createGrass } = await import('../public/worlds/glade/species/grass.mjs');
  const { PRESETS } = await import('../public/worlds/glade/params.mjs');
  // Settled while the store still fills, energy is cheapest. With a low floor it then turns far dearer at rest.
  const cases = [
    ['standing', { energy_value_min: 0.01 }],
    ['walking', { horizon_s: 0.8, energy_value_min: 0.03, leaf_water: 0.004 }],
  ];
  for (const [preset, values] of cases) {
    const species = createGrass({ ...PRESETS[preset].grass, seed_worth: 0, ...values });
    const [size, always] = [false, true].map((forced) => SEEDS.reduce((sum, seed) => {
      const { plant, bed } = sow(engine, species, seed);
      bed.widens = true;
      for (let k = 0; k < 360; k++) {
        if (forced) forgetRest(plant);
        feed(engine, plant, species, bed);
      }
      return sum + engine.livingSize(plant) / SEEDS.length;
    }, 0));
    assert.ok(Math.abs(size / always - 1) < 0.1, `${preset} ${JSON.stringify(values)}: ${size} against ${always}`);
  }
});

test('a resting plant decides when energy turns dearer or cheaper to it, by its store and the upkeep it makes',
  async () => {
    const engine = await loadEngine();
    // One leaf and no place, so that no decision does anything.
    const species = fixedSpecies([MAIN, L()],
      { seedWater: 0.1, seedEnergy: 20, costPower: 30, upkeep: 0.3, energyFloor: 0.02 });
    // Store as a share of the cap and income as a multiple of the upkeep, at the last decision and at the next turn.
    const cases = {
      'the store fell': [[1, 1], [0.96, 1], true],
      'the store rose': [[0.96, 1], [1, 1], true],
      'the decision made more than the upkeep': [[1, 4], [1, 4], true],
      'the decision made nothing': [[1, 0], [1, 0], true],
      'only the income of the last turn changed': [[1, 1], [1, 4], false],
      'the store moved a little': [[1, 1], [0.997, 1], false],
    };
    for (const [name, [seen, now, decides]] of Object.entries(cases)) {
      const { plant, bed } = sow(engine, species);
      run(engine, plant, species, bed, 5);
      const size = engine.livingSize(plant);
      const upkeep = species.organs.leaf.flows.upkeep * size + species.roots.upkeep * plant.units;
      const put = ([store, income]) =>
        Object.assign(plant, { energy: store * species.energy.store_max, income: income * upkeep });
      put(seen);
      forgetRest(plant);
      turn(engine, plant, species, bed);
      assert.equal(plant.rest.species, species, `${name}: the decision did nothing`);
      put(now);
      const { value } = expectedPrices(engine, species, { ...plant, income: upkeep }, size, 0).energy;
      const moved = Math.abs(value / plant.prices.energy.value - 1);
      assert.ok(decides ? moved > 0.03 : moved < 0.015, `${name}: the price moves by ${moved}`);
      assert.equal(turn(engine, plant, species, bed).decided, decides, name);
    }
  });

test('a resting plant with a deeply shaded leaf that still pays uses no more water than its leaves can', async () => {
  const engine = await loadEngine();
  // Two leaves and no place, so that nothing but the leaves decides what it uses.
  // At a high floor the worth of energy hardly follows the income, which jumps between turns at a full store.
  const species = fixedSpecies([MAIN, L(), L()],
    { seedWater: 0.1, seedEnergy: 20, upkeep: 0.3, costPower: 30, energyFloor: 2 });
  // Of this seed the two blades hardly share a cell.
  const { plant, bed } = sow(engine, species, 2);
  run(engine, plant, species, bed, 5);
  const [bright, dark] = plant.index.slots.map((slot) => [0, 1, 2, 3].map((i) => plant.blades[slot * 8 + i]));
  for (const cell of new Set(dark)) if (!bright.includes(cell)) bed.map.shade[cell] += 3 * engine.SHADE_PER_LAI;
  // Written past enterBlade, so the map must be told.
  engine.addCanopy(bed.map, 0);
  plant.energy = species.energy.store_max;
  for (let k = 0; turn(engine, plant, species, bed).decided; k++) assert.ok(k < 100, 'it does not rest');
  const { flows } = species.organs.leaf;
  const size = engine.livingSize(plant);
  assert.equal(size, 2);
  const { result } = turn(engine, plant, species, bed);
  assert.ok(result.waterUsed > flows.water * size * DT, 'some leaf pays');
  assert.ok(result.waterUsed <= (flows.water + flows.photoWater) * size * DT * (1 + 1e-12),
    `${result.waterUsed / DT} of at most ${(flows.water + flows.photoWater) * size} per s`);
});
