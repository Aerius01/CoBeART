// Roots that drink and wither (GF61) and tips that outlive their shoot's leaves (GF60), in species with the need to
// reproduce, in public/worlds/glade/engine/.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  DT, L, SEEDS, SEEDLESS, STEM, loadEngine, makeSpecies, makeFlowering, addFlower, fixedSpecies, shootSymbol,
  leafSymbol, createBed, setRoof, isBare, step, feed, run, optionsOf, checkSlots, checkSizes, close, held, checkBooks, liveThrough,
  seededRandom,
} = require('./helpers/glade-engine-species.js');
const { randomSettings, stemmedSettings } = require('./helpers/glade-engine-lives.js');
const { loadSim, addPlant, presetWith } = require('./helpers/glade-sim.js');

const MAIN = shootSymbol(0, [0, 0, 0], 0, 0);
const APEX = { kind: 'A', rank: 2 };
const BUD = { kind: 'B', rank: 1, azimuth: 0 };
const T = { kind: 'T', length_m: 0.1, thickness_m: 0.002, azimuth: 0, splay: 0.2, size: 1 };
const ROOT_WATER = 0.003;

/**
 * A plant of `symbols`. Its places A and B build nothing, X a leaf, for which it keeps the
 * stem piece below.
 */
function planted(engine, symbols, values = {}) {
  const species = addFlower(fixedSpecies(symbols, { seedWater: 0.1, seedEnergy: 15, rootWater: ROOT_WATER, ...values }),
    {}, { ...SEEDLESS, least: 1 });
  species.organs.stem = { ...STEM, fade_s: 0.3 };
  species.rules.A = species.rules.B = () => null;
  species.rules.X = () => ({ action: 'leaf', produce: (draw) => [leafSymbol(draw, 2, 1)] });
  engine.validateSpecies(species);
  return { species, plant: engine.createPlant(species, 1), bed: createBed(engine, species) };
}

/** Gives the plant `count` root units at their cost, as if it had grown them. */
function giveRoots(plant, species, count) {
  plant.units = count;
  plant.rootEnergy = Array.from({ length: count }, (_, i) => (i + 1) ** species.roots.cost_power)
    .reduce((sum, cost) => sum + cost, 0);
}

test('roots use water and come first, and what they miss of it withers the outermost unit over wilt_s', async () => {
  const engine = await loadEngine();
  const { species, plant, bed } = planted(engine, [MAIN, L()], { wiltWater: 2, photoShare: 0 });
  giveRoots(plant, species, 3);
  let result = feed(engine, plant, species, bed);
  close(plant.need, 0.0075 + 3 * ROOT_WATER, 'need');
  // Half of what the roots need, and nothing for the leaf.
  plant.water = 0;
  result = step(engine, plant, species, bed, { water: 1.5 * ROOT_WATER * DT, supply: 0.15 });
  close(result.waterUsed, 1.5 * ROOT_WATER * DT, 'water');
  close(plant.rootHealth, 1 - (0.5 * DT) / 2, 'health of the outermost unit');
  close(plant.leaves[0].health, 1 - DT / 2, 'health of the leaf');

  plant.rootHealth = 0.01;
  engine.startRoot(plant, species);
  const { slot } = plant.root;
  plant.values[slot * engine.VALUE_STRIDE + engine.PAID] = 5;
  plant.water = 0;
  const before = held(engine, plant);
  result = step(engine, plant, species, bed, { supply: 0.15 });
  checkBooks(engine, plant, before, result, 0, 'the unit');
  assert.deepEqual([plant.units, plant.rootHealth, result.deaths], [2, 1, 0]);
  close(result.energyLost, 27 + 5, 'the third unit and what was paid for a fourth', 1e-9);
  close(plant.rootEnergy, 1 + 8, 'energy in the others', 1e-9);
  checkSlots(engine, plant, 'the unit');
});

test('roots that miss their upkeep wither over the time of energy, and their energy is booked as lost', async () => {
  const engine = await loadEngine();
  const { species, plant, bed } = planted(engine, [MAIN, L(), APEX], { rootUpkeep: 0.05, wiltEnergy: 4 });
  giveRoots(plant, species, 2);
  // It drops its leaf in the dark, and what is left makes nothing.
  setRoof(engine, bed, true);
  run(engine, plant, species, bed, 1);
  assert.equal(plant.index.leaves.length, 0);
  plant.energy = 0.05 * DT;
  let result = feed(engine, plant, species, bed);
  close(result.energyUsed, 0.05 * DT, 'the upkeep of one of two units', 1e-9);
  close(plant.rootHealth, 1 - (0.5 * DT) / 4, 'health', 1e-6);
  plant.rootHealth = 0.01;
  const before = held(engine, plant);
  result = feed(engine, plant, species, bed);
  checkBooks(engine, plant, before, result, result.water, 'the unit');
  assert.deepEqual([plant.units, plant.dead], [1, false]);
  close(result.energyLost, 8, 'the second unit', 1e-9);
});

test('the last root unit stays while a leaf, a flower or a stem piece lives', async () => {
  const engine = await loadEngine();
  const flower = { kind: 'F', rank: 1, size: 1, azimuth: 0, splay: 0, turn: 0, stalk_m: 0, phase: 0 };
  for (const [name, organ] of Object.entries({ leaf: L(), flower, piece: T })) {
    const { species, plant, bed } = planted(engine, [MAIN, L(), APEX], { wiltWater: 0.5, recover: 0 });
    // The organ is put in for the first leaf.
    if (name !== 'leaf') {
      engine.buildAt(plant, [{ place: plant.symbols.at(-1), symbols: [{ ...organ }, { kind: 'X' }], cost: 1 }]);
      plant.leaves[0].health = 0;
    }
    giveRoots(plant, species, 2);
    const living = () => [...plant.leaves, ...plant.flowers, ...plant.pieces].filter(({ death }) => death === null);
    for (let k = 0; k < 24; k++) {
      // It has nothing to build with either.
      for (const each of living()) if (each.kind === organ.kind) each.health = 1;
      Object.assign(plant, { water: 0, energy: 0 });
      step(engine, plant, species, bed, { supply: 0.15 });
      assert.ok(plant.units >= 1 && !plant.dead, `${name}, step ${k}`);
    }
    assert.deepEqual([plant.units, plant.rootHealth, living().map(({ kind }) => kind)], [1, 1, [organ.kind]], name);
  }
});

/** A plant of one leaf that a drought took, with its tip. */
function leafless(engine) {
  const { species, plant, bed } = planted(engine, [MAIN, L(), BUD, APEX], { recover: 0 });
  feed(engine, plant, species, bed);
  plant.leaves[0].health = 0.01;
  plant.water = 0;
  const { deaths } = step(engine, plant, species, bed, { supply: 0.15 });
  assert.equal(deaths, 1);
  return { species, plant, bed };
}

test('the tip outlives the leaves of a shoot without stem pieces, the buds go, and the plant grows again', async () => {
  const engine = await loadEngine();
  const { species, plant, bed } = leafless(engine);
  assert.equal(engine.plantString(plant), 'S0 [S0 L1] A2', 'the bud went with its leaf');
  assert.ok(!plant.dead && plant.energy > 5, 'it keeps its stores');
  assert.ok(isBare(bed));
  run(engine, plant, species, bed, 3);
  assert.equal(engine.plantString(plant), 'S0 A2', 'the leaf has faded');
  assert.ok(!plant.dead && plant.water > 0 && plant.units === 1);
  // Nothing keeps it from growing once it may.
  const growing = { ...species, rules: { ...species.rules, A: makeSpecies().rules.A } };
  run(engine, plant, growing, bed, 4);
  assert.ok(plant.index.leaves.length > 1, engine.plantString(plant));
  assert.match(engine.plantString(plant), /^S0 L2 B2 L3/);
});

/** A leaf on a shoot of its own, whose place builds nothing. */
const SIDE_LEAF = [{ kind: '[' }, shootSymbol(1, [0.3, 0, 0], 0, 0.2), L(), BUD, { kind: ']' }];

/** A plant with a leaf aside and a bare main shoot, whose tip has a leaf to build with `paid` in it. */
function withBareTip(engine, values = {}, paid = 0) {
  const { species, plant, bed } = planted(engine, [MAIN, ...SIDE_LEAF, { kind: 'X' }], values);
  plant.energy = 0;
  feed(engine, plant, species, bed);
  const [{ slot }] = plant.index.projects;
  plant.values[slot * engine.VALUE_STRIDE + engine.PAID] = paid;
  return { species, plant, bed, slot };
}

/** What a full-size leaf that is still to be paid for is worth beyond that at `prices`, by hand. */
function beyondByHand({ organs, phyllochron_s: phyllochron }, { energy, water }, light, paid) {
  const { flows, reference } = organs.leaf;
  const delay = (1 - paid) * phyllochron + reference.elongation_age * phyllochron;
  const forEver = ({ value, interest }) => value / interest / (1 + interest) ** delay;
  const photo = forEver(energy) * flows.income * light - forEver(water) * flows.photoWater;
  return Math.max(0, photo) - forEver(energy) * flows.upkeep - forEver(water) * flows.water -
    (1 - paid) * energy.value;
}

test('a bare tip is kept while the best that could grow from it is worth its price, and else goes with its place',
  async () => {
    const engine = await loadEngine();
    const seen = { kept: 0, dropped: 0, paidDropped: 0, payingDropped: 0, closest: Infinity };
    for (const paid of [0, 0.4, 0.8]) {
      // In deeper shade the leaf aside goes too.
      for (let shade = 0; shade < 1.5; shade += 0.02) {
        const { species, plant, bed, slot } = withBareTip(engine, { recover: 0.5 }, paid);
        engine.addCanopy(bed.map, shade);
        const light = engine.addedLight(species, bed, plant.blades, slot * engine.BLADE_STRIDE);
        // So that usual prices are those of the turn.
        plant.usual = null;
        plant.energy = 3;
        const before = held(engine, plant);
        const what = `paid ${paid} shade ${shade}`;
        const result = feed(engine, plant, species, bed);
        checkBooks(engine, plant, before, result, result.water, what);
        checkSlots(engine, plant, what);
        const { prices } = plant;
        const beyond = beyondByHand(species, prices, light, paid);
        const back = 0.5 * paid * prices.energy.value;
        const isKept = plant.symbols.some(({ kind }) => kind === 'X') || result.births > 0;
        assert.equal(isKept, beyond > back, `${what}: ${beyond} against ${back}`);
        seen.closest = Math.min(seen.closest, Math.abs(beyond - back));
        if (isKept) {
          seen.kept++;
          continue;
        }
        assert.equal(engine.plantString(plant), '[S1 L1 B1]', what);
        assert.deepEqual([result.drops, plant.index.projects.length], [0, 0], 'only a place went');
        close(result.energyLost, 0.5 * paid, `${what}: energy lost`, 1e-12);
        seen.dropped++;
        seen.paidDropped += paid > 0;
        seen.payingDropped += beyond > 0;
      }
    }
    assert.ok(seen.kept > 20 && seen.dropped > 20 && seen.paidDropped > 10 && seen.payingDropped > 3 &&
      seen.closest < 0.02, JSON.stringify(seen));
  });

test('a bare tip stays while it pays at usual prices or at those of the moment, and goes once it does at neither',
  async () => {
    const engine = await loadEngine();
    // The leaf aside only needs water for photosynthesis, so it is never dropped.
    const { species, plant, bed, slot } = withBareTip(engine, { photoShare: 1, upkeep: 0, recover: 0 });
    const light = engine.addedLight(species, bed, plant.blades, slot * engine.BLADE_STRIDE);
    const pays = (prices) => beyondByHand(species, prices, light, 0) > 0;
    /** A turn in which the plant holds `water`; what it pays for the leaf is taken back, so that it stays a place. */
    const turn = (water, supply) => {
      Object.assign(plant, { water, energy: 0, inflow: 0 });
      plant.values[slot * engine.VALUE_STRIDE + engine.PAID] = 0;
      plant.leaves[0].health = 1;
      step(engine, plant, species, bed, { supply });
      return [pays(plant.prices), pays(plant.usual)];
    };
    const hasTip = () => plant.symbols.some(({ kind }) => kind === 'X');
    for (let k = 0; k < 30; k++) turn(0.1, 0.15);
    // A drought, the first turn of which has the usual prices of the time before.
    for (let k = 0; k < 3; k++) {
      const [now, usual] = turn(0, 0);
      assert.ok(!now && usual && hasTip(), `dry turn ${k}`);
    }
    // The first good turn after a long one.
    Object.assign(plant.usual, structuredClone(plant.prices));
    const [now, usual] = turn(0.1, 0.15);
    assert.ok(now && !usual && hasTip(), 'after a long drought');
    // Dry again, with usual prices that tell of nothing else.
    assert.deepEqual(turn(0, 0), [false, false]);
    assert.ok(!hasTip(), engine.plantString(plant));
  });

test('while nothing else of the plant lives all its bare tips stay, whatever could grow from them', async () => {
  const engine = await loadEngine();
  const side = [{ kind: '[' }, shootSymbol(1, [0.1, 0, 0], 0, 0.2), { kind: 'X' }, { kind: ']' }];
  const { species, plant, bed } = planted(engine, [MAIN, L(), ...side, { kind: 'X' }], { recover: 0 });
  // Without light the leaf goes, and no other would pay.
  setRoof(engine, bed, true);
  const tips = () => plant.symbols.filter(({ kind }) => kind === 'X').length;
  plant.leaves[0].health = 0.01;
  Object.assign(plant, { water: 0, energy: 0 });
  step(engine, plant, species, bed, { supply: 0.15 });
  assert.equal(plant.index.leaves.length, 0);
  for (let k = 0; k < 30; k++) {
    plant.energy = 5;
    feed(engine, plant, species, bed);
    assert.deepEqual([tips(), plant.dead], [2, false], `step ${k}: ${engine.plantString(plant)}`);
    assert.ok(engine.openProjects(plant).filter(({ light }) => light !== null).every(({ ratio }) => ratio <= 1));
  }
  // It grows again from both once there is light.
  setRoof(engine, bed, false);
  run(engine, plant, species, bed, 3);
  assert.ok(plant.index.leaves.length >= 1, engine.plantString(plant));
});

test('a leafless plant without water loses its roots, dies and is gone at once with all it held', async () => {
  const engine = await loadEngine();
  const { species, plant, bed } = leafless(engine);
  run(engine, plant, species, bed, 3);
  assert.ok(!plant.dead);
  plant.water = 0;
  const all = engine.plantEnergy(plant);
  let [k, lost, used] = [0, 0, 0];
  for (; !plant.dead; k++) {
    assert.ok(k < 20, 'it lives on');
    const result = step(engine, plant, species, bed);
    lost += result.energyLost;
    used += result.energyUsed;
  }
  close(k * DT, 1, 'over wilt_s', DT + 1e-9);
  assert.ok(plant.gone && plant.symbols.length === 0 && plant.shoots.length === 0);
  close(lost + used, all, 'energy', 1e-9);
  assert.equal(plant.freeSlots.length, checkSlots(engine, plant, 'gone'));
});

test('a plant without roots or a tip is dead, and leaves the glade in the same step if nothing fades', async () => {
  const engine = await loadEngine();
  const { species, plant, bed } = planted(engine, [MAIN, BUD, L()]);
  plant.leaves[0].health = 0.01;
  plant.water = 0;
  step(engine, plant, species, bed);
  assert.deepEqual([plant.dead, plant.gone], [true, false], 'no tip is left; its leaf fades');

  const sim = await loadSim();
  const params = await presetWith('standing', {});
  const { state, scratch } = sim.resetState(params, { x: [-300, 300], y: [-300, 300], z: [0, 2500] });
  const poor = leafless(engine);
  run(engine, poor.plant, poor.species, poor.bed, 3);
  addPlant(sim, state, poor.species, 0, 0);
  state.plants.plant[0] = Object.assign(poor.plant, { water: 0 });
  // The ground is dry.
  let steps = 0;
  for (; state.count > 0; steps++) {
    assert.ok(steps < 60 * 3, 'it stays');
    assert.ok(!state.plants.plant[0].dead, 'a dead plant is still there');
    sim.feed(state, params, [poor.species], scratch.plants);
  }
  assert.ok(steps > 30, `gone after ${steps} steps`);
});

test('a tip is told from the last bud of a shoot whose tip went into a stem', async () => {
  const engine = await loadEngine();
  // As the tuft of the stock: its tip ends in a stem, and a bud is left as its last place.
  const { species, plant, bed } = planted(engine, [MAIN, L(), BUD, APEX, { kind: 'X' }]);
  const [apex, last] = plant.symbols.slice(-2);
  assert.deepEqual([apex.isTip, last.isTip], [false, true]);
  engine.buildAt(plant, [{ place: last, symbols: [{ ...T }], cost: 1 }]);
  assert.ok(plant.symbols.every(({ isTip }) => !isTip), engine.plantString(plant));
  for (const organ of [...plant.leaves, ...plant.pieces]) organ.health = 0.001;
  plant.water = 0;
  step(engine, plant, species, bed);
  assert.equal(plant.dead, true, engine.plantString(plant));
});

test('a build at the tip hands it on, and one at a bud makes a tip of its own shoot', async () => {
  const engine = await loadEngine();
  const species = makeFlowering();
  const plant = engine.createPlant(species, 3);
  const bed = createBed(engine, species, { widens: true });
  let branched = 0;
  for (let k = 0; k < 150; k++) {
    feed(engine, plant, species, bed);
    for (const { others } of plant.shoots) {
      // Set apart, or its leaves only fade.
      if (others.length === 0) continue;
      assert.deepEqual(others.filter(({ isTip }) => isTip).map(({ kind }) => kind), ['A'], engine.plantString(plant));
    }
    branched = Math.max(branched, plant.shoots.length);
  }
  assert.ok(branched > 3);
});

test('a shoot with stem pieces keeps the places on them, and loses the buds of its withered leaves', async () => {
  const engine = await loadEngine();
  const { species, plant, bed } = planted(engine, [MAIN, L(), BUD, T, { kind: 'X' }, L(), APEX],
    { recover: 0 });
  feed(engine, plant, species, bed);
  const [low, high] = plant.leaves;
  low.health = high.health = 0.01;
  Object.assign(plant, { water: 0, energy: 0 });
  step(engine, plant, species, bed, { supply: 0.15 });
  assert.ok(low.death !== null && high.death !== null);
  assert.equal(engine.plantString(plant), 'S0 L1 T X L1 A2', 'the bud of the low leaf alone went');
  // The piece takes its places with it, the tip too.
  plant.pieces[0].health = 0.001;
  step(engine, plant, species, bed, { supply: 0.15 });
  assert.equal(plant.dead, true, engine.plantString(plant));
});

test('a plant whose last leaf is dropped from a withered stem is dead in the same step, its tip with the stem',
  async () => {
    const engine = await loadEngine();
    const { species, plant, bed } = planted(engine, [MAIN, T, L(), APEX]);
    feed(engine, plant, species, bed);
    const [leaf] = plant.leaves;
    const [piece] = plant.pieces;
    // A piece at health 0 stays for as long as something lives on it.
    piece.health = 0;
    setRoof(engine, bed, true);
    const before = held(engine, plant);
    const result = feed(engine, plant, species, bed);
    assert.deepEqual([result.drops, result.deaths, leaf.dropped], [1, 1, engine.JUST_DROPPED]);
    assert.ok(leaf.health > 0 && piece.death === plant.time, `health ${leaf.health}`);
    assert.deepEqual([plant.dead, plant.units, plant.water, engine.plantEnergy(plant)], [true, 0, 0, 0],
      engine.plantString(plant));
    checkBooks(engine, plant, before, result, result.water, 'the death');
    checkSlots(engine, plant, 'the death');
  });

test('one root unit more is worth the water it brings less what it uses', async () => {
  const engine = await loadEngine();
  const prices = { water: { value: 2, interest: 0.2 }, energy: { value: 0.5, interest: 0.1 } };
  const worth = (water) => engine.rootWorth({ roots: { upkeep: 0.01, water } }, { supply: 0.1, supplyOneMore: 0.15 },
    prices, 1);
  // By hand: what flows for ever from 1 s on, at the interest of its resource.
  const later = ({ value, interest }) => value / (interest * (1 + interest));
  for (const water of [0, 0.01, 0.06]) {
    close(worth(water), (0.05 - water) * later(prices.water) - 0.01 * later(prices.energy), `water ${water}`, 1e-12);
  }
});

test('the water of roots is required; drawn is optional', async () => {
  const engine = await loadEngine();
  const species = makeFlowering();
  const withRoots = (roots) => ({ ...species, roots: { ...species.roots, ...roots } });
  engine.validateSpecies(withRoots({ water: 0.01 }));
  for (const water of [undefined, -1, NaN]) {
    assert.throws(() => engine.validateSpecies(withRoots({ water })), /roots\.water/);
  }
  for (const drawn of [undefined, true, false, 'yes', 1]) {
    const species = makeFlowering({}, drawn === undefined ? {} : { drawn });
    if (typeof drawn === 'string' || drawn === 1) assert.throws(() => engine.validateSpecies(species), /flower\.drawn/);
    else engine.validateSpecies(species);
  }
});

test('water of a plant without organs whose roots use none has a price', async () => {
  const engine = await loadEngine();
  const { value, interest } = engine.waterPrice(makeFlowering(), 0, 0, 0, 0);
  assert.ok(Number.isFinite(value) && value > 0 && Number.isFinite(interest) && interest > 0, `${value}, ${interest}`);
});

test('over whole lives in droughts roots wither, plants grow again or die, and the books close', async () => {
  const engine = await loadEngine();
  const random = seededRandom(21);
  const seen = { unitsLost: 0, leafless: 0, regrown: 0, goneAtOnce: 0 };
  for (let life = 0; life < 80; life++) {
    const species = engine.validateSpecies(life % 2 ? randomSettings(random) : stemmedSettings(random));
    const plant = engine.createPlant(species, life);
    const bed = createBed(engine, species, { widens: true });
    let [i, before, bare] = [0, held(engine, plant), false];
    const steps = (function* steps() {
      for (let round = 0; round < 6; round++) {
        for (let k = 0; k < 60; k++) yield feed(engine, plant, species, bed);
        for (let k = 0; k < 30 * random(); k++) yield feed(engine, plant, species, bed, random() < 0.5 ? 0 : 0.2);
      }
      yield* liveThrough(engine, plant, species, bed);
    })();
    let { units } = plant;
    for (const result of steps) {
      const what = `life ${life} step ${i++}`;
      checkBooks(engine, plant, before, result, result.water, what);
      checkSlots(engine, plant, what);
      checkSizes(plant, what);
      const organs = [...plant.leaves, ...plant.flowers, ...plant.pieces];
      const lives = organs.some(({ death }) => death === null);
      assert.ok(plant.rootHealth > 0 && plant.rootHealth <= 1, `${what}: root health ${plant.rootHealth}`);
      assert.ok(plant.dead ? plant.units === 0 && !lives : plant.units >= 1, `${what}: ${plant.units} units`);
      assert.ok(lives || plant.dead || plant.symbols.some(({ isTip }) => isTip), `${what}: nothing can grow`);
      for (const { symbol, others, pieces, leaves, flowers } of plant.shoots) {
        if ([...leaves, ...flowers, ...pieces].some(({ death }) => death === null)) continue;
        assert.ok(others.every(({ isTip }) => isTip), `${what}: S${symbol.order} keeps a bud`);
      }
      seen.unitsLost += !plant.dead && plant.units < units;
      seen.leafless += !plant.dead && !lives && !bare;
      seen.regrown += bare && lives;
      seen.goneAtOnce += bare && plant.gone && units > 0;
      bare = !plant.dead && !lives;
      ({ units } = plant);
      before = held(engine, plant);
    }
    assert.ok(plant.symbols.every((place) => optionsOf(place).length === 0) || !plant.dead);
  }
  assert.ok(Object.values(seen).every((n) => n >= 5), JSON.stringify(seen));
});
