// Flowers beside leaves, and places with several options, in public/worlds/glade/engine/.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  DT, L, loadEngine, makeSpecies, makeFlowering, fixedSpecies, flowerSymbol, shootSymbol, createBed, setRoof, isBare,
  step, feed, run, optionsOf, checkSlots, close, held, checkBooks, liveThrough, forgetRest, decidedIn, seededRandom,
} = require('./helpers/glade-engine-species.js');

const MAIN = shootSymbol(0, [0, 0, 0], 0, 0);
const APEX = { kind: 'A', rank: 2 };
const FLOWER = { cost: 4, flows: { water: 0.004, upkeep: 0.15 }, worth: 6, fade_s: 0.7 };

/** Water, light and energy of the species and of its flowers, each drawn from half to twice its usual value. */
function randomSettings(random) {
  const around = (value) => value * 2 ** (2 * random() - 1);
  const values = {
    uptake: around(0.15), water: around(0.0075), photoShare: random(), reserve: around(0.1), wiltWater: around(1),
    income: around(1.225), upkeep: around(0.07), store: around(20), wiltEnergy: around(20), seedWater: 0.1,
    recover: random(), candidates: 1 + Math.floor(3 * random()), phyllochron: around(0.33), base: around(0.17),
    hunger: around(0.1), horizon: around(3), rootUpkeep: around(0.02), fade: around(1),
    seedWorth: random() < 0.5 ? 0 : around(3.6), energyFloor: around(0.3),
  };
  const flower = {
    cost: around(4), flows: { water: around(0.004), upkeep: around(0.15) }, worth: around(3), fade_s: around(0.7),
  };
  return makeFlowering(values, flower, 0.3 + 0.7 * random());
}

/** fixedSpecies of a leaf and an apex that offers `actions` of 'leaf' and 'flower', each once. */
function apexSpecies(actions, values = {}, flower = {}) {
  const species = fixedSpecies([MAIN, L(), APEX], { seedWater: 0.1, ...values });
  species.organs.flower = { ...FLOWER, ...flower };
  const { A: leafOf } = species.rules;
  species.rules.A = (apex, ctx) => (apex.rank > 2 ? null : actions.map((action) => (action === 'flower' ?
    { action, produce: (draw) => [flowerSymbol(draw, 2, 0.5), { kind: 'A', rank: 3 }] } : leafOf(apex, ctx))));
  species.rules.B = () => null;
  return species;
}

/** The plant of `species` with a flower as its second organ, bought at once. */
function bloomed(engine, species) {
  const plant = engine.createPlant(species, 1);
  const bed = createBed(engine, species);
  for (let k = 0; plant.flowers.length === 0; k++) {
    assert.ok(k < 200, 'it does not flower');
    feed(engine, plant, species, bed);
  }
  return { plant, bed };
}

test('whole lives with flowers and options over random settings keep books, slots and light map', async () => {
  const engine = await loadEngine();
  const random = seededRandom(11);
  const seen = { flowers: 0, flowersDied: 0, flowersDropped: 0, undecided: 0, given: 0, lost: 0 };
  for (let life = 0; life < 40; life++) {
    const species = randomSettings(random);
    const { flower } = species.organs;
    // Another price for the same flowers: what is paid and built keeps its cost.
    const dearer = { ...species, organs: { ...species.organs, flower: { ...flower, cost: 1.5 * flower.cost } } };
    const plant = engine.createPlant(species, life);
    const bed = createBed(engine, species, { widens: true });
    let before = held(engine, plant);
    let i = 0;
    const steps = (function* steps() {
      for (let k = 0; k < 60; k++) yield feed(engine, plant, k % 20 < 10 ? species : dearer, bed);
      yield* liveThrough(engine, plant, species, bed);
      for (let k = 0; k < 1000 && !plant.gone; k++) yield feed(engine, plant, species, bed, 0);
    })();
    let choices = new Map();
    for (const result of steps) {
      const what = `life ${life} step ${i++}`;
      checkBooks(engine, plant, before, result, result.water, what);
      checkSlots(engine, plant, what);
      const places = plant.symbols.filter(({ project }) => project);
      for (const place of places) {
        const options = optionsOf(place);
        const paid = options.map(({ slot }) => plant.values[slot * engine.VALUE_STRIDE + engine.PAID]);
        if (options.length > 1) assert.ok(paid.every((p) => p === 0), `${what}: paid ${paid}, still undecided`);
        else if (choices.has(place)) seen.given++;
      }
      for (const place of choices.keys()) if (!plant.symbols.includes(place)) seen.lost++;
      choices = new Map(places.filter(({ project }) => project.next).map((place) => [place, true]));
      seen.undecided += choices.size;
      seen.flowers += plant.flowers.some(({ birth }) => birth === plant.clock);
      seen.flowersDied += plant.flowers.some(({ death, dropped }) => death === plant.time && dropped === 0);
      seen.flowersDropped += plant.flowers.some(({ dropped }) => dropped === 1);
      before = held(engine, plant);
    }
    assert.ok(plant.gone, `life ${life} should have ended`);
    assert.equal(engine.plantEnergy(plant), 0);
    assert.equal(plant.freeSlots.length, checkSlots(engine, plant, `life ${life}`), 'every slot is free');
    assert.ok(isBare(bed), `life ${life} left shade`);
  }
  assert.ok(Object.values(seen).every((n) => n > 20), JSON.stringify(seen));
});

test('a place changes its best option until the first payment, and not after', async () => {
  const engine = await loadEngine();
  // In the dark the leaf is worth nothing, in the light more than the flower.
  const species = apexSpecies(['leaf', 'flower'], { upkeep: 0, photoShare: 0, income: 20 }, { worth: 30 });
  const plant = engine.createPlant(species, 1);
  const bed = createBed(engine, species);
  plant.energy = 0;
  setRoof(engine, bed, true);
  feed(engine, plant, species, bed);
  const apex = plant.symbols.find(({ kind }) => kind === 'A');
  const ratios = () => Object.fromEntries(engine.openProjects(plant).map(({ action, ratio }) => [action, ratio]));
  const [leaf, flower] = optionsOf(apex);
  assert.deepEqual([leaf.action, flower.action], ['leaf', 'flower']);
  assert.ok(ratios().flower > 1 && ratios().leaf < 1, `the flower is best: ${JSON.stringify(ratios())}`);
  assert.equal(plant.index.choices, 1, 'without energy nothing is paid');

  setRoof(engine, bed, false);
  const free = plant.freeSlots.length;
  feed(engine, plant, species, bed);
  assert.deepEqual(optionsOf(apex), [leaf], 'the leaf got the first payment');
  assert.ok(engine.openProjects(plant)[0].paid > 0);
  assert.equal(plant.index.choices, 0);
  assert.equal(plant.freeSlots.length, free + 1, 'the slot of the flower is free');
  assert.ok(plant.freeSlots.includes(flower.slot));

  setRoof(engine, bed, true);
  plant.energy = 10;
  const { paid } = engine.openProjects(plant)[0];
  for (let k = 0; k < 20; k++) feed(engine, plant, species, bed);
  assert.ok(ratios().leaf < 1 && !('flower' in ratios()), 'the flower does not come back');
  assert.equal(engine.openProjects(plant)[0].paid, paid);
  setRoof(engine, bed, false);
  for (let k = 0; k < 20; k++) feed(engine, plant, species, bed);
  assert.match(engine.plantString(plant), /^S0 L1 L2 B2 A3$/);
});

test('of the options worth paying only the best is paid', async () => {
  const engine = await loadEngine();
  for (const [worth, best, other] of [[20, 'flower', 'leaf'], [2, 'leaf', 'flower']]) {
    const species = apexSpecies(['leaf', 'flower'], { income: 3, upkeep: 0.01 }, { worth });
    const plant = engine.createPlant(species, 1);
    const bed = createBed(engine, species);
    plant.energy = 20;
    // Valued without payments on a copy that holds nothing to pay with.
    const poor = engine.createPlant(species, 1);
    engine.refreshLight(poor, bed);
    engine.startProjects(poor, species, bed);
    engine.valueProjects(poor, species, bed,
      { water: { value: 1, interest: 0.2 }, energy: { value: 0.3, interest: 0.2 } });
    const shown = Object.fromEntries(engine.openProjects(poor).map(({ action, ratio }) => [action, ratio]));
    assert.ok(shown[best] > shown[other] && shown[other] > 1, `${best}: ${JSON.stringify(shown)}`);
    engine.enterBlade(bed.map, poor.blades, poor.leaves[0].slot * engine.BLADE_STRIDE, -1);
    feed(engine, plant, species, bed);
    const open = engine.openProjects(plant).filter(({ action }) => action !== 'root');
    assert.deepEqual(open.map(({ action }) => action), [best]);
    assert.ok(open[0].paid > 0);
  }
});

test('a flower returns its worth less upkeep and water, and an unpaid one follows a change of cost', async () => {
  const engine = await loadEngine();
  const species = apexSpecies(['flower'], {}, { worth: 1 });
  const plant = engine.createPlant(species, 1);
  const bed = createBed(engine, species);
  for (const cost of [4, 6]) {
    const changed = { ...species, organs: { ...species.organs, flower: { ...FLOWER, worth: 1, cost } } };
    feed(engine, plant, changed, bed);
    const [shown] = engine.openProjects(plant);
    assert.equal(shown.cost, 0.5 * cost);
    assert.equal(shown.light, null);
    const { energy, water } = plant.prices;
    const later = (interest) => (1 + interest) ** -species.phyllochron_s / interest;
    const used = 0.15 * energy.value * later(energy.interest) + 0.004 * water.value * later(water.interest);
    close(shown.ratio, (1 - used) / (cost * energy.value), `return at cost ${cost}`);
  }
});

test('a flower uses water and energy, and its water counts in what water is worth', async () => {
  const engine = await loadEngine();
  const species = apexSpecies(['flower'], { photoShare: 0 }, { worth: 50 });
  const { plant, bed } = bloomed(engine, species);
  const { water, inflow } = plant;
  const drink = 0.01;
  const result = step(engine, plant, species, bed, { water: drink, supply: 0.05 });
  const perS = 0.0075 * 1 + 0.004 * 0.5;
  close(result.waterUsed, perS * DT, 'water');
  close(result.energyUsed, (0.07 * 1 + 0.15 * 0.5) * DT, 'energy');
  close(plant.need, perS, 'need');
  const expected = engine.price((water + drink + Math.max(0.5 * (inflow + drink / DT), 0.05) * 3) / (perS * 3), 0.5,
    0.02, { base: 0.17, hunger: 0.1 });
  close(plant.prices.water.value, (expected.value * 1.225) / 0.0075, 'worth of water', 1e-9);
});

test('in a shortage the oldest leaf or flower goes first, a flower keeps its shoot, and the last one ends the plant',
  async () => {
    const engine = await loadEngine();
    const species = apexSpecies(['flower'], { recover: 0.5 }, { worth: 50 });
    const { plant, bed } = bloomed(engine, species);
    const [leaf] = plant.leaves;
    const [flower] = plant.flowers;
    plant.water = 0;
    leaf.health = 0.01;
    let result = step(engine, plant, species, bed);
    assert.deepEqual([result.deaths, plant.dead, flower.health], [1, false, 1]);
    for (let k = 0; plant.leaves.length > 0; k++) {
      assert.ok(k < 20, 'the leaf does not fade');
      feed(engine, plant, species, bed);
    }
    assert.equal(engine.plantString(plant), 'S0 F2 A3');
    Object.assign(plant, { water: 0, energy: 0 });
    flower.health = 0.01;
    result = step(engine, plant, species, bed);
    assert.deepEqual([result.deaths, plant.dead], [1, true]);
    // The flower cost 2, of which half came back and went with the plant, and its root unit is worth 1.
    close(result.energyLost, 3, 'energy lost');
    assert.ok(!plant.gone);
    for (let k = 0; k < 6; k++) step(engine, plant, species, bed);
    assert.ok(plant.gone);
  });

test('a rule is told the rank of the newest leaf or flower, also on a shoot whose leaves are gone', async () => {
  const engine = await loadEngine();
  const species = apexSpecies(['flower'], {}, { worth: 50 });
  const { A: offer } = species.rules;
  let told = [];
  species.rules.A = (apex, ctx) => {
    told.push(ctx.newestRank);
    return offer(apex, ctx);
  };
  const { plant, bed } = bloomed(engine, species);
  assert.deepEqual(told, [1], 'only the leaf');
  feed(engine, plant, species, bed);
  assert.deepEqual(told, [1, 2]);
  plant.leaves[0].health = 0.01;
  plant.water = 0;
  step(engine, plant, species, bed);
  for (let k = 0; plant.leaves.length > 0; k++) {
    assert.ok(k < 20, 'the leaf does not fade');
    feed(engine, plant, species, bed);
  }
  told = [];
  // Another species object asks again.
  feed(engine, plant, { ...species }, bed);
  assert.deepEqual(told, [2]);
});

test('a flower is dropped once it is worth less than what comes back, but not as the last on its shoot', async () => {
  const engine = await loadEngine();
  const species = apexSpecies(['flower'], { recover: 0.5, upkeep: 0 }, { worth: 50 });
  const { plant, bed } = bloomed(engine, species);
  const [leaf] = plant.leaves;
  const [flower] = plant.flowers;
  const worthless = { ...species, organs: { ...species.organs, flower: { ...FLOWER, worth: 0 } } };
  // The leaf is older, so the flower waits behind it.
  feed(engine, plant, worthless, bed);
  assert.deepEqual([leaf.death, flower.death], [null, null]);
  setRoof(engine, bed, true);
  plant.energy = 5;
  const dark = { ...worthless, organs: { ...worthless.organs,
    leaf: { ...species.organs.leaf, flows: { ...species.organs.leaf.flows, upkeep: 0.5 } } } };
  assert.equal(feed(engine, plant, dark, bed).drops, 1);
  assert.notEqual(leaf.death, null);
  for (let k = 0; k < 10; k++) assert.equal(feed(engine, plant, dark, bed).drops, 0, 'the last one stays');

  // With a younger leaf on the shoot it goes, at the share of its cost.
  setRoof(engine, bed, false);
  const leafy = apexSpecies(['flower'], { recover: 0.5, upkeep: 0 }, { worth: 50 });
  const { A: leafOf } = makeSpecies().rules;
  leafy.rules.A = (apex, ctx) => (apex.rank === 3 ? leafOf(apex, ctx) : species.rules.A(apex, ctx));
  const other = bloomed(engine, leafy);
  for (let k = 0; other.plant.leaves.length < 2; k++) {
    assert.ok(k < 100);
    feed(engine, other.plant, leafy, other.bed);
  }
  run(engine, other.plant, leafy, other.bed, 1);
  Object.assign(other.plant.leaves[0], { health: 0.01 });
  other.plant.water = 0;
  assert.equal(step(engine, other.plant, leafy, other.bed, { supply: 1 }).deaths, 1, 'the flower is now the oldest');
  other.plant.energy = 3;
  const result = feed(engine, other.plant, { ...leafy, organs: worthless.organs }, other.bed);
  assert.equal(result.drops, 1);
  assert.equal(other.plant.flowers[0].dropped, 1);
  close(result.energyLost, 0.5 * 2, 'half of its cost is lost');
});

/** Feeds a copy of `plant` that must decide. Throws unless `around` stays as it is. */
function decideOnCopy(engine, plant, species, bed, feedIt) {
  const { rest: { species: remembered }, index: { refusedBy } } = plant;
  // Rules cannot be cloned.
  plant.rest.species = null;
  plant.index.refusedBy = null;
  const copy = structuredClone(plant);
  plant.rest.species = remembered;
  plant.index.refusedBy = refusedBy;
  copy.index.refusedBy = refusedBy;
  forgetRest(copy);
  const result = feedIt(copy, { ...bed, map: structuredClone(bed.map) });
  return { copy, result };
}

const paidInto = (engine, plant) => engine.openProjects(plant).reduce((sum, { paid }) => sum + paid, plant.rootEnergy);

/**
 * Lives `lives` plants of random settings for 40 s and then through 120 turns in the surroundings `around(k)` gives,
 * a leaf area index overhead and the share of its water. Where a plant rests, a copy decides. Counts the resting turns
 * and those in which the copy dropped or paid something, with the best return then. Throws if anything else happened.
 */
function compareRest(engine, random, lives, around) {
  const seen = { rested: 0, withFlowers: 0, withOptions: 0, plants: 0, decided: 0, dropped: 0, paid: 0, bestRatio: 0 };
  for (let life = 0; life < lives; life++) {
    const species = randomSettings(random);
    const plant = engine.createPlant(species, life);
    const bed = createBed(engine, species, { widens: random() < 0.5 });
    run(engine, plant, species, bed, 40);
    const drift = around(random);
    let shade = 0;
    const options = seen.withOptions;
    for (let k = 0; k < 120 && !plant.dead; k++) {
      const next = drift();
      if (next.shade !== shade) {
        engine.addCanopy(bed.map, -shade);
        engine.addCanopy(bed.map, next.shade);
        shade = next.shade;
      }
      const feedIt = (each, where) => feed(engine, each, species, where, next.share);
      const copied = plant.rest.species && decideOnCopy(engine, plant, species, bed, feedIt);
      const before = paidInto(engine, plant);
      if (decidedIn(plant, () => feedIt(plant, bed))) {
        seen.decided++;
        continue;
      }
      const { copy, result } = copied;
      const what = `life ${life} turn ${k}`;
      assert.deepEqual([result.births, result.deaths, copy.units], [0, 0, plant.units], what);
      assert.ok([...copy.leaves, ...copy.flowers].every(({ death, health, prevHealth }) =>
        death !== null || health === prevHealth), `${what}: something wilts`);
      seen.rested++;
      if (plant.index.flowers.length > 0) seen.withFlowers++;
      if (plant.index.flowers.length > 0 && plant.index.choices > 0) seen.withOptions++;
      if (result.drops > 0) seen.dropped++;
      if (paidInto(engine, copy) === before) continue;
      seen.paid++;
      seen.bestRatio = Math.max(seen.bestRatio, ...engine.openProjects(copy).map(({ ratio }) => ratio));
    }
    if (seen.withOptions > options) seen.plants++;
  }
  return seen;
}

test('a plant with flowers and unpaid options rests only where a full decision would do nothing', async () => {
  const engine = await loadEngine();
  const seen = compareRest(engine, seededRandom(5), 40, () => () => ({ shade: 0, share: 1 }));
  assert.ok(seen.withOptions > 300 && seen.plants >= 5, `too few such turns: ${JSON.stringify(seen)}`);
  // The gate lets prices move by 2%. In one life a leaf at 0.99 passes 1 that way, while the plant's water rises.
  assert.ok(seen.dropped === 0 && seen.paid <= 0.01 * seen.rested && seen.bestRatio < 1.03, JSON.stringify(seen));
});

test('where light and ground drift, a resting plant misses only what the tolerances of the gate allow', async () => {
  const engine = await loadEngine();
  const seen = compareRest(engine, seededRandom(6), 60, (random) => {
    let [shade, share] = [0, 1];
    return () => {
      // Small moves, and now and then a jump.
      const move = (small, large) => (random() < 0.05 ? large : small) * (random() - 0.5);
      shade = Math.max(0, shade + move(0.02, 0.4));
      share = Math.min(1, Math.max(0.3, share + move(0.02, 0.6)));
      return { shade, share };
    };
  });
  assert.ok(seen.withOptions > 50 && seen.decided > 1000, `too few such turns: ${JSON.stringify(seen)}`);
  // Prices may move by 2% and the mean shade by 0.03 before a plant decides. In 400 such lives of 2948 resting turns a
  // copy dropped a leaf in 8, about as often as without flowers, and paid in 4, for returns up to 1.10.
  assert.ok(seen.dropped + seen.paid <= 0.03 * seen.rested && seen.bestRatio < 1.15, JSON.stringify(seen));
});

test('a resting plant uses the water and upkeep of its flowers, and decides when the ground cannot supply them',
  async () => {
    const engine = await loadEngine();
    const species = makeFlowering({ seedWater: 0.1 }, { worth: 1.6 });
    const plant = engine.createPlant(species, 1);
    const bed = createBed(engine, species, { widens: true });
    run(engine, plant, species, bed, 60);
    const { flows } = species.organs.leaf;
    /** What its leaves and its flowers need in full photosynthesis. */
    const needs = () => [(flows.water + flows.photoWater) * plant.index.leafArea, 0.004 * plant.index.flowerSize];
    const turn = (supply) => {
      let result;
      const water = engine.demand(plant, species, DT);
      const decided = decidedIn(plant, () => {
        result = step(engine, plant, species, bed, { water, supply });
      });
      return { decided, result };
    };
    const enough = () => needs()[0] + needs()[1];
    // Water is worth the same at both supplies but for a little, so only the supply decides.
    for (let k = 0; turn(1.001 * enough()).decided; k++) assert.ok(k < 200, 'it does not rest');
    const { decided, result } = turn(1.001 * enough());
    assert.equal(decided, false);
    const { leafArea, flowerSize } = plant.index;
    const flowerNeed = needs()[1];
    assert.ok(flowerSize > 1, `${flowerSize} of flowers`);
    // Its leaves use between nothing and all of the water of photosynthesis.
    const extra = result.waterUsed / DT - flows.water * leafArea - flowerNeed;
    assert.ok(extra > 0 && extra <= flows.photoWater * leafArea, `water for photosynthesis: ${extra}`);
    close(result.energyUsed, (0.07 * leafArea + 0.15 * flowerSize) * DT, 'energy');
    assert.equal(turn(enough() - 0.1 * flowerNeed).decided, true);
  });
