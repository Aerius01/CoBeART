// Shortage in species with the need to reproduce, in public/worlds/glade/engine/: usual prices, who is served first,
// withering and death, and life without leaves.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  DT, L, SEEDS, SEEDLESS, STEM, loadEngine, addFlower, fixedSpecies, shootSymbol, createBed, isBare, step,
  feed, run, optionsOf, checkSlots, checkSizes, close, held, checkBooks, seededRandom, decidedIn, coverOrgan,
  forgetRest, leafSymbol,
} = require('./helpers/glade-engine-species.js');
const {
  makeStemmed, randomSettings, stemmedSettings, litByHand, compareRest,
} = require('./helpers/glade-engine-lives.js');

const MAIN = shootSymbol(0, [0, 0, 0], 0, 0);
const X = { kind: 'X' };
/** With their scratch, which the modules replace as it grows; loadEngine holds that of its call. */
const loadSpending = () => import('../public/worlds/glade/engine/spending.mjs');
const loadLight = () => import('../public/worlds/glade/engine/plant-light.mjs');
const T = (size = 1) => ({ kind: 'T', length_m: 0.1, thickness_m: 0.002, azimuth: 0, splay: 0.2, size });
const side = (order, ...symbols) =>
  [{ kind: '[' }, shootSymbol(order, [0.01, 0, 0], 1, 0.2), ...symbols, { kind: ']' }];
const alive = (organs) => organs.filter(({ death }) => death === null);

/** Draws one time in two a species with next to no reserve of water, whose plants wither before they drop much. */
function drySettings(random) {
  const species = random() < 0.5 ? randomSettings(random) : stemmedSettings(random);
  if (random() < 0.5) species.water.reserve_max = 1e-3;
  return species;
}

/** Throws unless every price of the plant is a finite number above 0. */
function checkPrices({ prices, usual }, what) {
  for (const [name, { water, energy }] of Object.entries({ prices, usual })) {
    for (const value of [water.value, water.interest, energy.value, energy.interest]) {
      assert.ok(Number.isFinite(value) && value > 0, `${what}: ${name} ${JSON.stringify({ water, energy })}`);
    }
  }
}

/** Throws if anything living stands on a dead piece, or a living piece without health carries nothing living. */
function checkStanding({ leaves, flowers, pieces }, what) {
  const living = alive([...leaves, ...flowers, ...pieces]);
  for (const { below, kind, seq } of living) {
    assert.ok(below === null || below.death === null, `${what}: ${kind}${seq} stands on a dead piece`);
  }
  for (const piece of alive(pieces)) {
    assert.ok(piece.health > 0 || living.some(({ below }) => below === piece), `${what}: T${piece.seq} lives on`);
  }
}

test('through droughts of random depth and length the books close, prices stay finite and nothing hangs in the air',
  async () => {
    const engine = await loadEngine();
    const random = seededRandom(3);
    const seen = { died: 0, organsWithered: 0, piecesWithered: 0, spent: 0, leafless: 0, regrown: 0 };
    for (let life = 0; life < 150; life++) {
      const species = engine.validateSpecies(drySettings(random));
      const plant = engine.createPlant(species, life);
      const bed = createBed(engine, species, { widens: random() < 0.5 });
      let i = 0;
      let leafless = false;
      let before = held(engine, plant);
      const turn = (share) => {
        const what = `life ${life} step ${i++}`;
        const result = feed(engine, plant, species, bed, share, DT * (0.5 + random()));
        checkBooks(engine, plant, before, result, result.water, what);
        checkSlots(engine, plant, what);
        checkSizes(plant, what);
        before = held(engine, plant);
        if (plant.dead) return;
        checkPrices(plant, what);
        checkStanding(plant, what);
        const withered = [...plant.leaves, ...plant.flowers, ...plant.pieces]
          .filter(({ death, fadeStart }) => death === plant.time && fadeStart === death);
        seen.organsWithered += withered.filter(({ kind }) => kind !== 'T').length;
        seen.piecesWithered += withered.filter(({ kind }) => kind === 'T').length;
        seen.spent += alive(plant.pieces).some(({ health }) => health === 0);
        const none = plant.index.leaves.length === 0;
        seen.leafless += none && !leafless;
        seen.regrown += leafless && !none;
        leafless = none;
      };
      for (let k = 0; k < 90; k++) turn(1);
      for (let drought = 0; drought < 5; drought++) {
        const depth = random() < 0.4 ? 0 : 0.8 * random();
        for (let left = 1 + Math.floor(24 * random()); left > 0; left--) turn(depth);
        for (let k = 0; k < 40; k++) turn(1);
      }
      seen.died += plant.dead;
      if (plant.dead) assert.ok(isBare(bed), `life ${life} left shade`);
    }
    assert.ok(Object.values(seen).every((n) => n >= 5), JSON.stringify(seen));
  });

/**
 * By hand: what an organ is worth per unit of the scarce resource at `usual` prices, by the measure of serving.mjs, or
 * what one still to be built is, with `left` to pay for it and the piece `stem` below it.
 */
function worthByHand(engine, species, usual, ofWater, { kind, size }, light, left = 0, stem = 0) {
  const { leaf, flower, stem: piece } = species.organs;
  const e = usual.energy.value;
  const w = usual.water.value;
  let yields;
  let drinks;
  let eats;
  if (kind === 'L') {
    const photo = e * leaf.flows.income * light > w * leaf.flows.photoWater * size;
    yields = photo ? e * leaf.flows.income * light : 0;
    drinks = (leaf.flows.water + (photo ? leaf.flows.photoWater : 0)) * size;
    eats = leaf.flows.upkeep * size;
  } else {
    const { seedling, reproduction } = species;
    const seed = seedling.energy + seedling.leaf_area + 1 + (seedling.stem_size ?? 0) * (piece?.cost ?? 0);
    const seeds = reproduction.seed_rate * seed;
    yields = (light * (flower.cost * usual.energy.interest + flower.flows.upkeep + seeds) - e * seeds) * size;
    drinks = flower.flows.water * size;
    eats = flower.flows.upkeep * size;
  }
  yields -= e * left * usual.energy.interest;
  drinks += stem * (piece?.flows.water ?? 0);
  eats += stem * (piece?.flows.upkeep ?? 0);
  return ofWater ? (yields - e * eats) / drinks : (yields - w * drinks) / eats;
}

/** By hand: by living organ what it is worth per unit, a stem piece as much as the best on it or still to come. */
function worthsByHand(engine, potential, plant, species, bed, ofWater) {
  const { usual, blades, values } = plant;
  const { BLADE_STRIDE, VALUE_STRIDE } = engine;
  const worths = new Map();
  const bloom = engine.bloomSize(plant);
  plant.index.leaves.forEach((leaf, k) => {
    worths.set(leaf, worthByHand(engine, species, usual, ofWater, leaf, potential[k]));
  });
  for (const flower of plant.index.flowers) {
    const at = flower.slot * BLADE_STRIDE;
    engine.enterBlade(bed.map, blades, at, -1);
    const light = litByHand(engine, bed, plant, flower.slot) * engine.needToBloom(plant, species, bloom - flower.size);
    engine.enterBlade(bed.map, blades, at, 1);
    worths.set(flower, worthByHand(engine, species, usual, ofWater, flower, light));
  }
  const best = new Map(alive(plant.pieces).map((piece) => [piece, -Infinity]));
  const raise = (piece, worth) => {
    for (let at = piece; at !== null; at = at.below) best.set(at, Math.max(best.get(at), worth));
  };
  for (const [{ below }, worth] of [...worths]) raise(below, worth);
  for (const place of plant.symbols) {
    if (!place.below) continue;
    for (const option of optionsOf(place)) {
      const { builds, serves, slot } = option;
      const o = slot * VALUE_STRIDE;
      const isPiece = builds.kind === 'T';
      const price = serves.kind === 'L' ? serves.size : species.organs.flower.cost * serves.size;
      const paid = values[o + engine.PAID];
      const left = (isPiece ? species.organs.stem.cost * builds.size + price : price) - paid;
      const light = serves.kind === 'L' ? values[o + engine.LIGHT] : litByHand(engine, bed, plant, slot) *
        engine.needToBloom(plant, species, bloom - (paid > 0 ? serves.size : 0));
      raise(place.below, worthByHand(engine, species, usual, ofWater, serves, light, left, isPiece ? builds.size : 0));
    }
  }
  return new Map([...worths, ...best]);
}

test('in a shortage nothing goes without while something worth less per unit is served, by an independent order',
  async () => {
    const engine = await loadEngine();
    const spending = await loadSpending();
    const light = await loadLight();
    const random = seededRandom(8);
    const seen = { shorts: 0, partly: 0, kinds: { L: 0, F: 0, T: 0 }, pairs: 0, olderFirst: 0 };
    for (let life = 0; life < 60; life++) {
      const species = engine.validateSpecies(life % 4 ? stemmedSettings(random) : randomSettings(random));
      const plant = engine.createPlant(species, life);
      const bed = createBed(engine, species, { widens: true });
      run(engine, plant, species, bed, 8 + 12 * random());
      // Now and then in a drought already, which moves the usual prices.
      if (random() < 0.5) run(engine, plant, species, bed, 1, 0.3);
      if (plant.dead) continue;
      // Full grown, so that every blade lies where it is judged.
      for (let k = 0; k < 90 && !(plant.settled && !plant.dead); k++) {
        plant.energy = 0;
        feed(engine, plant, species, bed);
      }
      if (plant.dead || !plant.settled) continue;
      engine.refreshLight(plant, species, bed);
      const { leaves, flowers } = plant.index;
      const organs = [...leaves, ...flowers, ...plant.pieces];
      for (const ofWater of [true, false]) {
        const worths = worthsByHand(engine, light.potential, plant, species, bed, ofWater);
        const need = (ofWater ? engine.steadyWater : engine.upkeepOf)(plant, species) * DT;
        const roots = species.roots.upkeep * plant.units * DT;
        const share = random();
        Object.assign(plant, ofWater ? { water: share * need, energy: species.energy.store_max } :
          // Nothing is left for photosynthesis, so that no leaf makes any energy.
          { water: engine.steadyWater(plant, species) * DT, energy: roots + share * (need - roots) });
        const books = { waterUsed: 0, energyMade: 0, energyUsed: 0 };
        assert.equal(spending.spendByWorth(plant, species, bed, plant.prices, DT, books), true);
        const missed = [...(ofWater ? spending.missedWater : spending.missedEnergy)].slice(0, organs.length);
        const served = organs.map((organ, k) => ({ organ, missed: missed[k], worth: worths.get(organ) }))
          .filter(({ organ }) => organ.death === null);
        close(books[ofWater ? 'waterUsed' : 'energyUsed'], ofWater ? share * need : roots + share * (need - roots),
          'all is used', 1e-9);
        const what = `life ${life}, ${ofWater ? 'water' : 'energy'}`;
        for (const a of served) {
          assert.ok(a.missed >= 0 && a.missed <= 1, `${what}: missed ${a.missed}`);
          for (const b of served) {
            if (!(b.worth > a.worth + 1e-9 * Math.abs(a.worth))) continue;
            seen.pairs++;
            assert.ok(a.missed === 1 || b.missed === 0,
              `${what}: ${b.organ.kind}${b.organ.seq} worth ${b.worth} missed ${b.missed}, ` +
              `${a.organ.kind}${a.organ.seq} worth ${a.worth} missed ${a.missed}`);
            if (a.organ.seq > b.organ.seq && a.missed === 1) seen.olderFirst++;
          }
        }
        seen.shorts++;
        seen.partly += served.some((each) => each.missed > 0 && each.missed < 1);
        for (const { organ, missed: lost } of served) seen.kinds[organ.kind] += lost > 0;
      }
    }
    assert.ok(seen.shorts > 40 && seen.partly > 20 && seen.olderFirst > 1000 && seen.kinds.L > 50 &&
      seen.kinds.F > 10 && seen.kinds.T > 50, JSON.stringify(seen));
  });

test('the order is reckoned only where the store cannot cover all', async () => {
  const engine = await loadEngine();
  const species = makeStemmed();
  const plant = engine.createPlant(species, 2);
  const bed = createBed(engine, species, { widens: true });
  run(engine, plant, species, bed, 10);
  engine.refreshLight(plant, species, bed);
  // The list is one and the same in all calls.
  const order = engine.orderByWorth(plant, species, bed, 'water');
  assert.ok(order.length > 10);
  order.length = 0;
  for (let k = 0; k < 120; k++) {
    feed(engine, plant, species, bed);
    assert.equal(order.length, 0, `step ${k}, with water ${plant.water}`);
  }
  plant.water = 0;
  step(engine, plant, species, bed);
  assert.ok(order.length > 10, 'in a shortage it is');
});

test('usual prices start at the first ones, are the mean of a young life, and go on in a resting plant', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([MAIN, L(), X], { seedWater: 0.1 });
  addFlower(species, {}, { ...SEEDLESS, memory_s: 5 });
  species.rules.X = () => null;
  const plant = engine.createPlant(species, 1);
  const bed = createBed(engine, species);
  assert.equal(plant.usual, null);
  const fields = ({ water, energy }) => [water.value, water.interest, energy.value, energy.interest];
  let expected;
  let rested = 0;
  let moved = 0;
  let own;
  for (let k = 0; k < 300; k++) {
    // From plenty of energy to want and back, so that the prices move.
    if (k === 60) plant.energy = 0.5;
    if (k === 100) plant.energy = 15;
    if (!decidedIn(plant, () => feed(engine, plant, species, bed))) rested++;
    const now = fields(plant.prices);
    const share = 1 - Math.exp(-DT / Math.min(5, plant.time));
    expected = expected ? expected.map((value, i) => value + share * (now[i] - value)) : now;
    fields(plant.usual).forEach((value, i) => close(value, expected[i], `step ${k}, field ${i}`, 1e-9));
    moved = Math.max(moved, Math.abs(expected[2] - now[2]));
    assert.equal(plant.usual, own ??= plant.usual, 'one object for life');
  }
  assert.ok(rested > 50 && moved > 0.1, `${rested} turns at rest, moved by ${moved}`);
  // A species without the need has none.
  const grass = engine.createPlant(fixedSpecies([MAIN, L()], {}), 1);
  feed(engine, grass, fixedSpecies([MAIN, L()], {}), bed);
  assert.equal(grass.usual, null);
});

test('what a plant takes from its own leaves is judged where a growing organ will stand', async () => {
  const engine = await loadEngine();
  const random = seededRandom(5);
  let [checked, differs] = [0, 0];
  for (let life = 0; life < 12; life++) {
    const species = makeStemmed({}, {}, { elongation_age: 6 });
    const plant = engine.createPlant(species, life);
    const bed = createBed(engine, species, { widens: true, mmPerModelMetre: 700 + 600 * random() });
    run(engine, plant, species, bed, 5 + 4 * random());
    engine.refreshLight(plant, species, bed);
    const { map, place } = bed;
    const { blades, index: { leaves, flowers } } = plant;
    const { BLADE_STRIDE } = engine;
    const caughtByOthers = (own) => leaves.reduce((sum, leaf) => (leaf === own ? sum :
      sum + engine.caughtArea(map, blades, leaf.slot * BLADE_STRIDE, true)), 0);
    const later = new Int32Array(BLADE_STRIDE);
    for (const [k, organ] of [...leaves, ...flowers].entries()) {
      const at = organ.slot * BLADE_STRIDE;
      const shoot = engine.shootOf(plant, organ).symbol;
      const got = engine.takenOnceGrown(plant, species, bed, shoot, organ, Math.min(k, leaves.length));
      const now = engine.takenLight(species, bed, blades, at);
      engine.placeGrown(species, bed, shoot, organ.below, organ, organ.enclosing_m ?? 0, later, 0);
      engine.enterBlade(map, blades, at, -1);
      const without = caughtByOthers(organ);
      engine.enterBlade(map, later, 0, 1);
      const taken = without - caughtByOthers(organ);
      engine.enterBlade(map, later, 0, -1);
      engine.enterBlade(map, blades, at, 1);
      close(got, taken / engine.fullAreaOf(species, bed), `life ${life}, ${organ.kind}${organ.seq}`, 1e-6);
      checked++;
      if (!organ.settled && Math.abs(got - now) > 0.01) differs++;
    }
  }
  assert.ok(checked > 100 && differs > 20, `${checked} checked, ${differs} not as they are now`);
});

/** A plant of `symbols` with places X where nothing grows, in the light, with full stores. */
function planted(engine, symbols, { values = {}, reproduction = SEEDLESS, stem = {}, offer = () => null } = {}) {
  const species = addFlower(fixedSpecies(symbols, { seedWater: 0.1, seedEnergy: 15, recover: 0, ...values }), {},
    reproduction);
  species.organs.stem = { ...STEM, ...stem };
  species.rules.X = offer;
  return { species, plant: engine.createPlant(species, 1), bed: createBed(engine, species) };
}

test('a bare end withers before the pieces that carry something, and none before what stands on it', async () => {
  const engine = await loadEngine();
  // One stem ends in a leaf, the other in nothing, and there is enough water for the first and its leaf.
  const { species, plant, bed } = planted(engine, [MAIN, ...side(1, T(), T()), T(), T(), L()],
    { stem: { flows: { water: 0.004, upkeep: 0 } } });
  const [bareLow, bareHigh, low, high] = plant.pieces;
  const [leaf] = plant.leaves;
  const enough = (2 * 0.004 + 0.0075) * DT;
  const ends = [];
  for (let k = 0; k < 60 && bareLow.death === null; k++) {
    plant.water = 0;
    step(engine, plant, species, bed, { water: enough, supply: 0.15 });
    checkStanding(plant, `step ${k}`);
    for (const piece of [bareHigh, bareLow]) if (piece.death === plant.time) ends.push(piece);
  }
  assert.deepEqual(ends.map(({ seq }) => seq), [bareHigh.seq, bareLow.seq]);
  assert.deepEqual([low, high, leaf].map(({ health, death }) => [health, death]), Array(3).fill([1, null]));
});

test('a spent piece lives on while something living stands on it, and then its whole chain ends at once', async () => {
  const engine = await loadEngine();
  const { species, plant, bed } = planted(engine, [MAIN, ...side(1, L()), T(), T(), L()]);
  const [low, high] = plant.pieces;
  const [other, carried] = [...plant.leaves].sort((a, b) => a.seq - b.seq);
  low.health = high.health = 0.01;
  plant.water = 0;
  let result = step(engine, plant, species, bed, { supply: 0.15 });
  assert.deepEqual([low.health, high.health, low.death, high.death, result.deaths], [0, 0, null, null, 0]);
  // Water does not bring them back.
  run(engine, plant, species, bed, 1);
  assert.deepEqual([low.health, high.health, carried.death], [0, 0, null]);
  carried.health = 0.01;
  plant.water = 0;
  const before = held(engine, plant);
  result = step(engine, plant, species, bed, { supply: 0.15 });
  checkBooks(engine, plant, before, result, 0, 'the chain');
  assert.deepEqual([carried, high, low].map(({ death }) => death), Array(3).fill(plant.time));
  assert.deepEqual([low.fadeStart, high.fadeStart, result.deaths, other.death], [plant.time, plant.time, 3, null]);
  run(engine, plant, species, bed, STEM.fade_s + 1);
  assert.equal(plant.pieces.length, 0);
});

test('a plant that lost every leaf to a drought grows again from its stem pieces, and without pieces it is dead',
  async () => {
    const engine = await loadEngine();
    const leaf = { action: 'leaf', produce: () => [{ kind: 'L', rank: 1, size: 0.5, azimuth: 0, angle_offset: 0,
      scale: 0.7, sheath_m: 0, phase: 0, variant: 0 }] };
    for (const stems of [true, false]) {
      let dry = true;
      const { species, plant, bed } = planted(engine, [MAIN, ...(stems ? [T(), X] : []), L(), L()],
        { offer: () => (dry ? null : leaf), stem: { flows: { water: 0, upkeep: 0 } } });
      feed(engine, plant, species, bed);
      const first = [...plant.leaves];
      for (let k = 0; k < 8; k++) {
        plant.water = 0;
        step(engine, plant, species, bed, { supply: 0.15 });
      }
      assert.ok(first.every(({ death }) => death !== null), 'they withered');
      assert.equal(plant.dead, !stems);
      if (!stems) continue;
      assert.equal(plant.index.leaves.length, 0);
      checkPrices(plant, 'without a leaf');
      dry = false;
      // Another species object asks again.
      run(engine, plant, { ...species }, bed, 3);
      assert.ok(plant.index.leaves.length > 0 && !plant.dead, engine.plantString(plant));
    }
  });

test('stemmed plants stripped of their leaves by a drought grow leaves again once water returns', async () => {
  const engine = await loadEngine();
  let [stripped, regrown] = [0, 0];
  for (const seed of SEEDS) {
    // Little reserve, and stems that need next to no water and outlast the leaves.
    const species = makeStemmed({ reserve: 1e-3 }, {}, { flows: { water: 1e-6, upkeep: 0.01 } });
    const plant = engine.createPlant(species, seed);
    const bed = createBed(engine, species, { widens: true });
    run(engine, plant, species, bed, 20);
    for (let k = 0; k < 60 && plant.index.leaves.length > 0; k++) feed(engine, plant, species, bed, 0.01);
    if (plant.dead || plant.energy < 1) continue;
    assert.ok(plant.index.stemSize > 0);
    stripped++;
    run(engine, plant, species, bed, 15);
    regrown += plant.index.leaves.length > 0;
  }
  assert.ok(stripped >= 6 && regrown === stripped, `${regrown} of ${stripped} grew again`);
});

test('a plant of stem pieces alone does not live for ever without water, however much energy it holds', async () => {
  const engine = await loadEngine();
  const { species, plant, bed } = planted(engine, [MAIN, T(), T(), X, L()]);
  for (let k = 0; !plant.dead; k++) {
    assert.ok(k < 100, `it lives: ${engine.plantString(plant)}`);
    step(engine, plant, species, bed);
    if (!plant.dead) checkPrices(plant, `step ${k}`);
  }
});

test('the roots get their upkeep before any organ', async () => {
  const engine = await loadEngine();
  const spending = await loadSpending();
  const { species, plant, bed } = planted(engine, [MAIN, T(), L()], { values: { rootUpkeep: 0.05, wiltEnergy: 1 } });
  feed(engine, plant, species, bed);
  engine.refreshLight(plant, species, bed);
  const { flows } = species.organs.leaf;
  const dark = { ...species, organs: { ...species.organs, leaf: { ...species.organs.leaf,
    flows: { ...flows, income: 1e-12 } } } };
  plant.energy = 0.05 * DT;
  const books = { waterUsed: 0, energyMade: 0, energyUsed: 0 };
  spending.spendByWorth(plant, dark, bed, plant.prices, DT, books);
  close(books.energyUsed, 0.05 * DT, 'the upkeep of the roots');
  assert.deepEqual([...spending.missedEnergy].slice(0, 2), [1, 1], 'nothing is left for leaf and piece');
});

test('a gap of 1 s in the water costs a grown plant less than half its leaves', async () => {
  const engine = await loadEngine();
  const shares = SEEDS.map((seed) => {
    const species = makeStemmed();
    const plant = engine.createPlant(species, seed);
    const bed = createBed(engine, species, { widens: true });
    run(engine, plant, species, bed, 25);
    const before = plant.index.leaves.length;
    assert.ok(before >= 8, `seed ${seed}: ${before} leaves`);
    run(engine, plant, species, bed, 1, 0);
    return plant.index.leaves.length / before;
  });
  assert.ok(shares.every((share) => share > 0.5), shares.map((share) => share.toFixed(2)).join(' '));
});

test('a plant drops nothing it has just built because its usual prices still tell of a dearer time', async () => {
  const engine = await loadEngine();
  const random = seededRandom(5);
  let [born, dropped] = [0, 0];
  for (let life = 0; life < 40; life++) {
    const species = engine.validateSpecies(randomSettings(random));
    const plant = engine.createPlant(species, life);
    const bed = createBed(engine, species, { widens: true });
    for (let k = 0; k < 240 && !plant.dead; k++) {
      feed(engine, plant, species, bed);
      for (const flower of plant.flowers) {
        born += flower.birth === plant.clock;
        dropped += flower.death === plant.time && plant.clock - flower.birth < 1;
      }
    }
  }
  assert.ok(born > 50 && dropped <= 0.1 * born, `${dropped} of ${born} within a phyllochron`);
});

test('through droughts of random depth and length a resting plant misses only what the gate allows', async () => {
  const engine = await loadEngine();
  let allMade = 0;
  for (const settings of [randomSettings, stemmedSettings]) {
    const seen = compareRest(engine, seededRandom(12), 40, (random) => {
      let left = 0;
      let share = 1;
      return () => {
        if (left-- <= 0) {
          share = share < 1 ? 1 : random();
          left = Math.floor((share < 1 ? 6 : 40) * random());
        }
        return { shade: 0, share };
      };
    }, settings);
    assert.ok(seen.rested > 500 && seen.decided > 500, `too few such turns: ${JSON.stringify(seen)}`);
    allMade += seen.allMade;
    // Prices may move by 2% before a plant decides.
    assert.ok(seen.paidSeed > 50 && seen.withFading > 20, `few pay or fade: ${JSON.stringify(seen)}`);
    assert.ok(seen.dropped + seen.paid <= 0.01 * seen.rested && seen.bestRatio < 1.03, JSON.stringify(seen));
  }
  assert.ok(allMade > 20, `${allMade} turns in which the leaves made all they can`);
});

test('in the turn after its birth a leaf is served by the light it will catch full grown', async () => {
  const engine = await loadEngine();
  const species = addFlower(fixedSpecies([MAIN, L(), X], { seedWater: 0.1, recover: 0 }), {}, SEEDLESS);
  species.rules.X = () => null;
  const plant = engine.createPlant(species, 1);
  const bed = createBed(engine, species);
  run(engine, plant, species, bed, 5);
  const [old] = plant.leaves;
  coverOrgan(engine, bed, plant, old, 1);
  const place = plant.symbols.find(({ kind }) => kind === 'X');
  engine.buildAt(plant, [{ place, symbols: [leafSymbol(() => 0.5, 2, 1)], cost: 1 }]);
  const born = plant.leaves[1];
  forgetRest(plant);
  // Enough for one of the two.
  plant.water = (engine.steadyWater(plant, species) * DT) / 2;
  step(engine, plant, species, bed);
  assert.equal(born.birth, plant.clock - plant.lastClock);
  assert.equal(engine.bladeArea(plant.blades, born.slot * engine.BLADE_STRIDE), 0, 'it had a blade');
  const grown = new Int32Array(engine.BLADE_STRIDE);
  engine.placeBlade(bed.map, bed.place, plant.shoots[0].symbol, born, engine.MATURE_AGE, born.enclosing_m, 1, grown, 0);
  const light = engine.caughtArea(bed.map, grown, 0, false) / engine.fullLeafArea(bed.place.mmPerModelMetre, 1);
  const worthOf = (leaf, lit) => worthByHand(engine, species, plant.usual, true, leaf, lit);
  const [ofOld, ofBorn] = [worthOf(old, engine.potential[0]), worthOf(born, light)];
  assert.ok(ofBorn > ofOld && ofOld > worthOf(born, 0), `${ofBorn}, ${ofOld}, ${worthOf(born, 0)} without light`);
  assert.equal(born.health, 1, 'the one worth more went without');
  assert.ok(old.health < 1, 'the one worth less was served');
});
