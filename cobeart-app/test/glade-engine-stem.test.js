// Stem pieces in public/worlds/glade/engine/: where they stand and grow, what stands on them, their economy so far, and
// the shape of a flower in the light map.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  DT, L, SEEDS, FLOWER, STEM, loadEngine, makeSpecies, fixedSpecies, flowerSymbol, shootSymbol, createBed, isBare,
  step, feed, run, optionsOf, checkSlots, close, held, checkBooks, liveThrough, seededRandom, decidedIn,
} = require('./helpers/glade-engine-species.js');
const {
  randomSettings, withStems, growPiece, standsOf, checkBlades, compareRest, runWithPieces, smoothstep,
} = require('./helpers/glade-engine-lives.js');
const { posedLeaves, referenceLeaves } = require('./helpers/glade-leaf-records.js');

const MAIN = shootSymbol(0, [0, 0, 0], 0, 0);
const T = (length_m, azimuth, splay, size = 1) => ({ kind: 'T', length_m, thickness_m: 0.002, azimuth, splay, size });
const leafOf = (over = {}) => ({
  kind: 'L', rank: 1, size: 1, azimuth: 0, angle_offset: 0, scale: 1, sheath_m: 0.08, phase: 0, variant: 0, ...over,
});
const bloom = (over = {}) => ({ kind: 'F', rank: 1, size: 1, azimuth: 0.3, phase: 0, ...over });
/** A place where nothing grows by itself. */
const X = { kind: 'X' };

/** fixedSpecies of `symbols` whose places X offer what `offer` says, by default nothing. */
function placedSpecies(symbols, { values = {}, flower = {}, stem = {}, offer = () => null } = {}) {
  const species = fixedSpecies(symbols, { seedWater: 0.1, ...values });
  species.organs.flower = { ...FLOWER, ...flower };
  species.organs.stem = { ...STEM, ...stem };
  species.rules.X = offer;
  return species;
}

/** Puts `symbols` in the stead of the plant's place `n` of kind X. */
function put(engine, plant, n, symbols, cost = 1) {
  const place = plant.symbols.filter(({ kind }) => kind === 'X')[n];
  engine.buildAt(plant, [{ place, symbols, cost }]);
}

test('on a branched stem every leaf and flower stands where a separate calculation puts it, at every age',
  async () => {
    const engine = await loadEngine();
    // Leaves that only need water to make energy, in a species that gives nothing back, are never dropped.
    const values = { photoShare: 1, upkeep: 0, recover: 0, store: 60, seedEnergy: 50, candidates: 1 };
    let [checked, growing] = [0, 0];
    for (const seed of SEEDS) {
      const random = seededRandom(seed);
      const species = placedSpecies([MAIN, L(0.4), X, X], {
        values, flower: { worth: 50, opening_age: 1 + 4 * random() }, stem: { elongation_age: 0.5 + 5 * random() },
      });
      const angle = () => 2 * Math.PI * random();
      const piece = () => T(0.03 + 0.1 * random(), angle(), 1.2 * random(), 0.2 + 0.8 * random());
      const side = (...symbols) => [{ kind: '[' },
        shootSymbol(1, [0.01 * random(), 0.01 * random(), 0], angle(), random()), ...symbols, { kind: ']' }];
      const leaf = () => leafOf({ azimuth: angle(), sheath_m: random() < 0.5 ? 0 : 0.05, size: 0.5, scale: 0.7 });
      const plant = engine.createPlant(species, seed);
      const bed = createBed(engine, species, { mmPerModelMetre: 600 + 900 * random(), rotation: angle() });
      // A main stem of three pieces, a branch on it with a branch of its own, and a side shoot without a piece.
      const plan = [
        [1, () => [piece(), X, X, X]], [1, () => [leaf()]], [1, () => side(piece(), X, X, X)], [1, () => [leaf()]],
        [1, () => side(piece(), X, X)], [1, () => [leaf()]], [1, () => [bloom({ azimuth: angle() })]],
        [1, () => side(leaf())], [1, () => [piece(), X, X]], [1, () => [leaf()]],
        [1, () => [piece(), X]], [1, () => [bloom({ size: 0.4 })]], [0, () => [bloom()]],
      ];
      for (let k = 0; k < 90; k++) {
        if (k % 2 === 0 && k / 2 < plan.length) {
          const [n, symbols] = plan[k / 2];
          put(engine, plant, n, symbols());
        }
        if (k === 60) bed.place = { ...bed.place, mmPerModelMetre: 1.3 * bed.place.mmPerModelMetre };
        feed(engine, plant, species, bed);
        const what = `seed ${seed} step ${k}`;
        assert.ok([...plant.leaves, ...plant.flowers].every(engine.isAlive), `${what}: an organ is lost`);
        checkBlades(engine, plant, species, bed, what);
        const wanted = standsOf(plant.symbols, plant.clock, species.organs.stem.elongation_age);
        for (const organ of [...plant.leaves, ...plant.flowers, ...plant.pieces]) {
          const got = engine.standOf(plant, species, organ);
          const { base, azimuth, splay } = wanted.get(organ);
          close(Math.hypot(...base.map((x, d) => x - got.base[d])), 0, `${what}: ${organ.kind}${organ.seq}`, 1e-6);
          assert.deepEqual([got.azimuth, got.splay], [azimuth, splay], `${what}: direction`);
          checked++;
          if (plant.pieces.some(({ birth }) => plant.clock - birth < species.organs.stem.elongation_age)) growing++;
        }
      }
      assert.match(engine.plantString(plant), /T.*\[S1 T.*\[S1 T.*T.*T/);
      assert.equal(plant.pieces.length, 5);
      assert.ok(plant.settled, `seed ${seed}: it still grows`);
      // At any other age, too.
      const early = standsOf(plant.symbols, 4, species.organs.stem.elongation_age);
      for (const organ of plant.leaves) {
        assert.deepEqual(engine.standOf(plant, species, organ, 4).base.map((x) => x.toFixed(9)),
          early.get(organ).base.map((x) => x.toFixed(9)));
      }
    }
    assert.ok(growing > 1500 && checked - growing > 1500, `${growing} of ${checked} while pieces grew`);
  });

test('a piece put below what stands already moves it and its projects', async () => {
  const engine = await loadEngine();
  const species = placedSpecies([MAIN, L(1), X, L(0.5), { kind: 'A', rank: 2 }],
    { values: { photoShare: 1, upkeep: 0, recover: 0 } });
  const plant = engine.createPlant(species, 1);
  const bed = createBed(engine, species);
  run(engine, plant, { ...species, energy: { ...species.energy, store_max: 0 } }, bed, 3);
  assert.ok(plant.settled);
  plant.energy = 0;
  put(engine, plant, 0, [T(0.2, 1, 0.4)]);
  for (let k = 0; k < 10; k++) {
    feed(engine, plant, species, bed);
    assert.ok(checkBlades(engine, plant, species, bed, `step ${k}`) >= 1);
  }
});

test('leaves on a stem are enclosed only by older ones on their own piece, also with no sheath', async () => {
  const engine = await loadEngine();
  const species = placedSpecies([MAIN, L(1), X], { values: { photoShare: 1, upkeep: 0, recover: 0 } });
  const plant = engine.createPlant(species, 1);
  put(engine, plant, 0, [T(0.1, 0, 0.2), X, X, X]);
  put(engine, plant, 0, [leafOf({ sheath_m: 0.05 })]);
  put(engine, plant, 0, [leafOf({ sheath_m: 0, azimuth: 2 })]);
  put(engine, plant, 0, [T(0.1, 0, 0.2), X]);
  put(engine, plant, 0, [leafOf({ sheath_m: 0, azimuth: 3 })]);
  const below = plant.leaves[0].sheath_m;
  assert.ok(below > 0.05);
  assert.deepEqual(plant.leaves.map(({ enclosing_m }) => enclosing_m), [0, 0, 0.05, 0]);
});

/** Throws unless the records show the leaves at both ends of the step as the reference does. */
function checkRecords(engine, plant, species, what) {
  const got = new Float32Array(16 * plant.leaves.length);
  const want = new Float32Array(16 * plant.leaves.length);
  for (const alpha of [0, 1]) {
    const count = referenceLeaves(plant, species, alpha, 3, want, 0);
    assert.equal(posedLeaves(engine, plant, species, alpha, 3, got, 0), count, what);
    for (let i = 0; i < 16 * count; i++) {
      close(got[i], want[i], `${what}, alpha ${alpha}: slot ${i % 16} of leaf ${i >> 4}`,
        4e-7 * Math.max(1, Math.abs(want[i])));
    }
  }
}

test('whole lives with flowers, stems and options keep books, slots, light map and records', async () => {
  const engine = await loadEngine();
  const random = seededRandom(21);
  const seen = { pieces: 0, onStems: 0, flowersOnStems: 0, dropped: 0, died: 0, fadingStems: 0, bareShoots: 0 };
  for (let life = 0; life < 20; life++) {
    const species = withStems(randomSettings(random), random);
    const { flower, stem } = species.organs;
    // Other shapes and prices for the same plant: what stands moves, and what is paid keeps its cost.
    const other = { ...species, organs: { ...species.organs, flower: { ...flower, radius_m: 1.5 * flower.radius_m },
      stem: { ...stem, cost: 2 * stem.cost, elongation_age: 1.5 * stem.elongation_age } } };
    const plant = engine.createPlant(species, life);
    const bed = createBed(engine, species,
      { widens: true, rotation: 7 * random(), mmPerModelMetre: 700 + 600 * random() });
    let now = species;
    let i = 0;
    const steps = (function* steps() {
      for (let k = 0; k < 60; k++) {
        now = k % 20 < 10 ? species : other;
        yield feed(engine, plant, now, bed);
      }
      now = species;
      yield* liveThrough(engine, plant, species, bed);
      for (let k = 0; k < 1000 && !plant.gone; k++) yield feed(engine, plant, species, bed, 0);
    })();
    let before = held(engine, plant);
    for (const result of steps) {
      const what = `life ${life} step ${i++}`;
      checkBooks(engine, plant, before, result, result.water, what);
      checkSlots(engine, plant, what);
      if (i % 3 === 0) checkRecords(engine, plant, now, what);
      if (i % 5 === 0 && !plant.dead) seen.onStems += checkBlades(engine, plant, now, bed, what);
      if (plant.dead) assert.ok(isBare(bed), `${what}: the dead plant shades`);
      close(plant.index.stemSize, plant.dead ? 0 : plant.pieces.reduce((sum, { size }) => sum + size, 0), what);
      seen.flowersOnStems += plant.flowers.some(({ below, death }) => below !== null && death === null);
      seen.dropped += [...plant.leaves, ...plant.flowers].some(({ dropped, below }) => dropped === 1 && below !== null);
      seen.died += plant.flowers.some(({ death, dropped }) => death === plant.time && dropped === 0);
      seen.fadingStems += plant.dead && plant.pieces.length > 0 && plant.leaves.length + plant.flowers.length === 0;
      seen.bareShoots += plant.shoots.some(({ leaves, flowers, pieces }) =>
        pieces > 0 && leaves.length + flowers.length === 0);
      if (plant.pieces.length < 8 && random() < 0.08) seen.pieces += growPiece(engine, plant, now, random);
      before = held(engine, plant);
    }
    assert.ok(plant.gone, `life ${life} should have ended`);
    assert.equal(engine.plantEnergy(plant), 0);
    assert.equal(engine.plantString(plant), '');
    assert.equal(plant.freeSlots.length, checkSlots(engine, plant, `life ${life}`), 'every slot is free');
    assert.ok(isBare(bed), `life ${life} left shade`);
  }
  assert.ok(Object.values(seen).every((n) => n > 20), JSON.stringify(seen));
});

test('a flower shades by its drawn disc, and the leaf below catches less by the Beer law', async () => {
  const engine = await loadEngine();
  const species = placedSpecies([MAIN, L(1), T(0.4, 0, 0), X],
    { values: { photoShare: 1, upkeep: 0, recover: 0 }, flower: { worth: 50 } });
  for (const [size, mm] of [[1, 1000], [0.5, 1400], [0.3, 700]]) {
    const plant = engine.createPlant(species, 3);
    const bed = createBed(engine, species, { mmPerModelMetre: mm, rotation: 1 });
    run(engine, plant, species, bed, 3);
    engine.refreshLight(plant, species, bed);
    const leaf = plant.leaves[0].slot * engine.BLADE_STRIDE;
    const alone = [...plant.blades.subarray(leaf, leaf + 8)];
    // A side shoot carries it over the leaf.
    const middle = alone[1];
    const column = Math.floor(middle / 25);
    const [px, py] = [(column % bed.map.nx + 0.5) * 25 - 500, (Math.floor(column / bed.map.nx) + 0.5) * 25 - 500];
    const base = [(px * Math.cos(1) + py * Math.sin(1)) / mm, (py * Math.cos(1) - px * Math.sin(1)) / mm, 0];
    const free = engine.caughtArea(bed.map, plant.blades, leaf, true);
    put(engine, plant, 0, [{ kind: '[' }, shootSymbol(1, base, 0, 0), bloom({ size }), { kind: ']' }]);
    const radius = FLOWER.radius_m * Math.sqrt(size) * mm;
    for (let k = 0; k < 12; k++) {
      engine.refreshLight(plant, species, bed);
      const at = plant.flowers[0].slot * engine.BLADE_STRIDE;
      const open = smoothstep((plant.clock - plant.flowers[0].birth) / FLOWER.opening_age);
      const area = Math.PI * (radius * open) ** 2;
      close(engine.bladeArea(plant.blades, at) / 100, area, `area of size ${size}`, 0.01 * area + 0.02);
      assert.ok([...plant.blades.subarray(leaf, leaf + 8)].every((n, i) => n === alone[i]));
      // Per point of the leaf, the discs of the flower in its column lie above it.
      const cells = [0, 1, 2, 3].map((i) => Math.floor(plant.blades[at + i] / 25));
      const expected = [0, 1, 2, 3].reduce((sum, i) => {
        const above = cells.filter((c) => c === Math.floor(alone[i] / 25)).length * (area / 4);
        return sum + (alone[4 + i] / 100) * Math.exp(-above / 625);
      }, 0);
      const caught = engine.caughtArea(bed.map, plant.blades, leaf, true);
      close(caught, expected, 'light of the leaf', 1e-3 * expected);
      if (open === 1) assert.ok(caught < 0.95 * free, `it takes ${1 - caught / free}`);
      feed(engine, plant, species, bed);
    }
  }
});

/**
 * A stem with a full-grown leaf low on it and a place at its top. `over` is the base of a side shoot whose flower lies
 * above the middle of the leaf, `beside` that of one on the other side.
 */
const [OVER, BESIDE] = [[0.045, 0, 0], [-0.09, 0, 0]];
const LOW_LEAF = [MAIN, L(1), T(0.4, 0, 0), X];
function sowLowLeaf(engine, options) {
  const species = placedSpecies(LOW_LEAF, {
    ...options, values: { photoShare: 1, upkeep: 0, recover: 0.5, ...options.values },
  });
  const { produce } = species.axiom();
  species.axiom = () => ({
    action: 'fixed', produce: (draw) => produce(draw).map((s) => (s.kind === 'L' ? leafOf() : s)),
  });
  return { species, plant: engine.createPlant(species, 1), bed: createBed(engine, species) };
}
const flowerShoot = (base) => [{ kind: '[' }, shootSymbol(1, base, 0, 0), bloom(), { kind: ']' }];

test('a flower option over the best leaf of its plant returns less than the same beside it, by the light it takes',
  async () => {
    const engine = await loadEngine();
    const { species, plant, bed } = sowLowLeaf(engine, {
      offer: () => [['over', OVER], ['beside', BESIDE]].map(([action, base]) =>
        ({ action, produce: () => flowerShoot(base) })),
    });
    for (let k = 0; k < 15; k++) {
      plant.energy = 0;
      feed(engine, plant, species, bed);
    }
    const [over, beside] = engine.openProjects(plant);
    assert.deepEqual([over.action, beside.action], ['over', 'beside']);
    assert.ok(over.light < -0.1 && beside.light === 0, `${over.light} and ${beside.light}`);
    const { energy } = plant.prices;
    const later = (1 + energy.interest) ** -species.phyllochron_s / energy.interest;
    close(beside.ratio - over.ratio, (1.225 * -over.light * later) / over.cost, 'the income the leaf would lose');
    // What it says is what the leaf loses once the flower is open.
    const leaf = plant.leaves[0].slot * engine.BLADE_STRIDE;
    const [option] = optionsOf(plant.symbols.find(({ kind }) => kind === 'X'));
    const before = engine.caughtArea(bed.map, plant.blades, leaf, true);
    engine.enterBlade(bed.map, plant.blades, option.slot * engine.BLADE_STRIDE, 1);
    close((before - engine.caughtArea(bed.map, plant.blades, leaf, true)) / engine.fullLeafArea(1000), -over.light,
      'light taken', 1e-9);
  });

test('of the placements a flower draws the one that takes the least light is kept', async () => {
  const engine = await loadEngine();
  let draws = 0;
  const { species, plant, bed } = sowLowLeaf(engine, {
    values: { candidates: 4 },
    offer: () => ({ action: 'flower', produce: () => flowerShoot(draws++ === 2 ? BESIDE : OVER) }),
  });
  species.rules.X = ((offer) => (symbol) => (plant.clock < 4 ? null : offer(symbol)))(species.rules.X);
  run(engine, plant, species, bed, 2);
  feed(engine, plant, { ...species }, bed);
  assert.equal(draws, 4);
  assert.equal(plant.symbols.find(({ kind }) => kind === 'X').project.shoot.base, BESIDE);
});

test('a flower is dropped for the light its own leaves regain', async () => {
  const engine = await loadEngine();
  const drops = [OVER, BESIDE].map((base) => {
    const { species, plant, bed } = sowLowLeaf(engine, { flower: { worth: 50, flows: { water: 0.004, upkeep: 0 } } });
    put(engine, plant, 0, [{ kind: '[' }, shootSymbol(1, base, 0, 0), bloom(), X, { kind: ']' }], FLOWER.cost);
    // The flower is the oldest on its shoot, and a small leaf keeps it from being the last.
    put(engine, plant, 0, [leafOf({ size: 0.1, scale: 0.3, azimuth: Math.PI })]);
    run(engine, plant, species, bed, 3);
    plant.energy = 10;
    const plain = { ...species, organs: { ...species.organs, flower: { ...species.organs.flower, worth: 1.1 } } };
    return feed(engine, plant, plain, bed).drops;
  });
  assert.deepEqual(drops, [1, 0]);
});

test('a leaf that will rise out of the shade is kept, one that will not is dropped', async () => {
  const engine = await loadEngine();
  const drops = [0.6, 0.1].map((length) => {
    const species = placedSpecies([MAIN, T(length, 0, 0), X, X],
      { stem: { elongation_age: 200 }, values: { recover: 0.5 } });
    // A plant starts with a leaf; this one stands on the piece.
    species.axiom = () => ({
      action: 'fixed', produce: () => [MAIN, T(length, 0, 0), leafOf(), leafOf({ azimuth: 2 })],
    });
    species.seedling.leaf_area = 2;
    const plant = engine.createPlant(species, 1);
    const bed = createBed(engine, species);
    // Shade from 450 mm up, which no leaf on the short stem will pass.
    const cover = new Int32Array(engine.BLADE_STRIDE);
    for (let column = 0; column < 1600; column += 4) {
      for (let i = 0; i < 4; i++) {
        cover[i] = (column + i) * 25 + 1 + 15;
        cover[4 + i] = 62500 * 8;
      }
      engine.enterBlade(bed.map, cover, 0, 1);
    }
    for (const leaf of plant.leaves) leaf.birth = -5;
    let count = 0;
    for (let k = 0; k < 5; k++) count += feed(engine, plant, species, bed).drops;
    return count;
  });
  assert.deepEqual(drops, [0, 1]);
});

test('a seedling with stem pieces holds what its parent paid, and pays their upkeep', async () => {
  const engine = await loadEngine();
  const species = placedSpecies([MAIN, T(0.1, 0, 0.1, 0.5), L(1), T(0.1, 0, 0.1, 0.3)]);
  // A leaf, a root unit and 0.8 of a piece.
  close(engine.bodyWorth(species), 1 + 1 + 0.8 * 0.5, 'body');
  const plant = engine.createPlant(species, 1, 5);
  close(plant.energy, 5 - 2.4, 'store');
  close(engine.plantEnergy(plant), 5, 'all of what was paid');
  const result = feed(engine, plant, species, createBed(engine, species));
  close(result.energyUsed, (0.07 + 0.8 * 0.01) * DT, 'upkeep');
  close(result.waterUsed, 0.0075 * 0.4 * DT, 'no water for the stem, and none for photosynthesis yet', 0.0075 * DT);
  species.seedling.stem_size = 0.5;
  assert.throws(() => engine.createPlant(species, 1), /seedling\.stem_size is 0\.5, but the axiom produced T symbols/);
  delete species.seedling.stem_size;
  assert.throws(() => engine.createPlant(species, 1), /seedling\.stem_size is 0, but/);
});

test('stem pieces fade once their plant is dead, and it is gone only without them and what stood on them', async () => {
  const engine = await loadEngine();
  // The leaf fades longer than the stem in one case and shorter in the other.
  for (const [fade, stemFade] of [[1.4, 0.4], [0.4, 1.4]]) {
    const species = placedSpecies([MAIN, T(0.1, 0, 0), L(1), { kind: '[' }, shootSymbol(1, [0, 0, 0], 0, 0.2),
      T(0.1, 0, 0), X, { kind: ']' }], { values: { fade }, stem: { fade_s: stemFade } });
    const plant = engine.createPlant(species, 1);
    const bed = createBed(engine, species);
    run(engine, plant, species, bed, 1);
    Object.assign(plant, { water: 0, energy: 1 });
    plant.leaves[0].health = 0.01;
    const before = held(engine, plant);
    const result = step(engine, plant, species, bed);
    assert.ok(plant.dead);
    checkBooks(engine, plant, before, result, 0, 'death');
    assert.equal(engine.plantEnergy(plant), 0);
    assert.equal(engine.plantString(plant), 'S0 T L1 [S1 T]');
    const died = plant.time;
    const strings = new Set();
    while (!plant.gone) {
      assert.ok(plant.time - died < 3, 'it stays');
      step(engine, plant, species, bed);
      strings.add(engine.plantString(plant));
    }
    // Removed at the start of the first step after the last has faded.
    close(plant.time - died, 1.4 + DT, `fades ${fade} and ${stemFade}`, DT);
    assert.deepEqual([...strings], fade > stemFade ? ['S0 T L1 [S1 T]', ''] :
      ['S0 T L1 [S1 T]', 'S0 T [S1 T]', '']);
    assert.ok(isBare(bed));
  }
});

test('a shoot of stem pieces alone keeps its places while leaves elsewhere die, and its rules see rank 0', async () => {
  const engine = await loadEngine();
  const told = [];
  const species = placedSpecies([MAIN, L(1), L(1), { kind: '[' }, shootSymbol(1, [0, 0, 0], 0, 0.2), T(0.1, 0, 0), X,
    { kind: ']' }], { offer: (_, { newestRank }) => {
    told.push(newestRank);
    return { action: 'leaf', produce: () => [leafOf({ rank: 1 }), X] };
  } });
  const plant = engine.createPlant(species, 1);
  const bed = createBed(engine, species);
  plant.energy = 0;
  feed(engine, plant, species, bed);
  assert.deepEqual(told, [0]);
  plant.water = 0;
  plant.leaves[0].health = 0.01;
  assert.equal(step(engine, plant, species, bed).deaths, 1);
  assert.match(engine.plantString(plant), /\[S1 T X\]/);
  for (let k = 0; k < 40 && plant.leaves.length < 3; k++) feed(engine, plant, species, bed);
  assert.match(engine.plantString(plant), /\[S1 T L1( L1)* X\]/);
});

test('a rule may offer a stem piece, which is worth nothing yet and takes no payment', async () => {
  const engine = await loadEngine();
  const species = placedSpecies([MAIN, L(1), X], { offer: () => [
    { action: 'stem', produce: () => [T(0.1, 0, 0, 0.5), X] },
    { action: 'leaf', produce: () => [leafOf({ rank: 2 }), X] }] });
  const plant = engine.createPlant(species, 1);
  const bed = createBed(engine, species);
  plant.energy = 0;
  feed(engine, plant, species, bed);
  const shown = engine.openProjects(plant).find(({ action }) => action === 'stem');
  assert.deepEqual(shown, { action: 'stem', cost: 0.25, paid: 0, ratio: 0, light: null });
  checkSlots(engine, plant, 'with the option');
  const dearer = { ...species, organs: { ...species.organs, stem: { ...STEM, cost: 2 } } };
  feed(engine, plant, dearer, bed);
  assert.equal(engine.openProjects(plant).find(({ action }) => action === 'stem').cost, 1);
  run(engine, plant, species, bed, 20);
  assert.ok(plant.leaves.length > 2 && plant.pieces.length === 0, engine.plantString(plant));
  assert.throws(() => step(engine, plant, { ...species, organs: { leaf: species.organs.leaf } }, bed),
    /organs\.stem is missing/);
});

test('a plant with a growing piece does not rest, a resting one uses the upkeep of its pieces', async () => {
  const engine = await loadEngine();
  const species = placedSpecies([MAIN, L(1), X], { stem: { upkeep: 0.2, elongation_age: 12 } });
  const plant = engine.createPlant(species, 1);
  const bed = createBed(engine, species);
  const turn = () => {
    let result;
    const decided = decidedIn(plant, () => { result = feed(engine, plant, species, bed); });
    return { decided, result };
  };
  run(engine, plant, species, bed, 60);
  assert.equal(turn().decided, false, 'without a piece it rests');
  // Nothing stands on the piece, so no blade moves.
  put(engine, plant, 0, [T(0.1, 0, 0, 0.5)], 0.25);
  plant.rest.species = null;
  let resting;
  for (let k = 0; ; k++) {
    assert.ok(k < 200, 'it does not rest again');
    const age = plant.clock - plant.pieces[0].birth;
    const { decided, result } = turn();
    if (decided) continue;
    assert.ok(age >= 12, `it rests when the piece is ${age} old`);
    resting = result;
    break;
  }
  close(resting.energyUsed, (0.07 * plant.index.leafArea + 0.2 * 0.5) * DT, 'upkeep');
});

test('a plant with stems, flowers and options rests only where a full decision would do nothing', async () => {
  const engine = await loadEngine();
  const random = seededRandom(8);
  const settings = (draw) => withStems(randomSettings(draw), draw);
  const seen = compareRest(engine, random, 40, () => () => ({ shade: 0, share: 1 }), settings,
    runWithPieces(random, 0.05, 6));
  assert.ok(seen.withPieces > 300 && seen.withOptions > 300, `too few such turns: ${JSON.stringify(seen)}`);
  assert.ok(seen.dropped === 0 && seen.paid <= 0.01 * seen.rested && seen.bestRatio < 1.03, JSON.stringify(seen));
});

test('where light and ground drift, a resting plant with stems misses only what the gate allows', async () => {
  const engine = await loadEngine();
  const random = seededRandom(9);
  const settings = (draw) => withStems(randomSettings(draw), draw);
  const seen = compareRest(engine, random, 40, (draw) => {
    let [shade, share] = [0, 1];
    return () => {
      const move = (small, large) => (draw() < 0.05 ? large : small) * (draw() - 0.5);
      shade = Math.max(0, shade + move(0.02, 0.4));
      share = Math.min(1, Math.max(0.3, share + move(0.02, 0.6)));
      return { shade, share };
    };
  }, settings, runWithPieces(random, 0.05, 6));
  assert.ok(seen.withPieces > 50 && seen.decided > 1000, `too few such turns: ${JSON.stringify(seen)}`);
  assert.ok(seen.dropped + seen.paid <= 0.03 * seen.rested && seen.bestRatio < 1.15, JSON.stringify(seen));
});
