// Flowers beside leaves, and places with several options, in public/worlds/glade/engine/.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const {
  DT, L, FLOWER, SEEDLESS, loadEngine, addFlower, fixedSpecies, leafSymbol, flowerSymbol,
  shootSymbol, createBed, setRoof, coverOrgan, isBare, step, feed, run, optionsOf, checkSlots, close, held, checkBooks,
  liveThrough, decidedIn, seededRandom,
} = require('./helpers/glade-engine-species.js');
const { compareRest, flowerWorthByHand, litByHand, randomSettings } = require('./helpers/glade-engine-lives.js');

const MAIN = shootSymbol(0, [0, 0, 0], 0, 0);
const APEX = { kind: 'A', rank: 2 };

/** fixedSpecies of a leaf and an apex that offers `actions` of 'leaf' and 'flower', each once. */
function apexSpecies(actions, values = {}, flower = {}, reproduction = SEEDLESS) {
  const species = addFlower(fixedSpecies([MAIN, L(), APEX], { seedWater: 0.1, ...values }), flower, reproduction);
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
  for (let life = 0; life < 80; life++) {
    const species = randomSettings(random);
    // In most lives the ground is all the plant has, so that it withers before it can drop much.
    if (life % 4) species.water.reserve_max = 1e-3;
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
      for (let k = 0; k < 2000 && !plant.gone; k++) yield feed(engine, plant, species, bed, 0);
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
      seen.flowersDied += plant.flowers.some(({ death, dropped }) =>
        death === plant.time && dropped === engine.NOT_DROPPED);
      seen.flowersDropped += plant.flowers.some(({ dropped }) => dropped === engine.JUST_DROPPED);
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
  // To leaves that make nothing the flower is worth more, to others a leaf.
  const species = apexSpecies(['leaf', 'flower'], { upkeep: 0, photoShare: 0, income: 20 });
  // They only need water, so that the plant keeps its own.
  const barren = apexSpecies(['leaf', 'flower'], { upkeep: 0, photoShare: 1, income: 1e-9, recover: 0 });
  const plant = engine.createPlant(species, 1);
  const bed = createBed(engine, species);
  // Its last income says that energy is plentiful, but it has none to pay with.
  Object.assign(plant, { energy: 0, income: 100 });
  feed(engine, plant, barren, bed);
  const apex = plant.symbols.find(({ kind }) => kind === 'A');
  const ratios = () => Object.fromEntries(engine.openProjects(plant).map(({ action, ratio }) => [action, ratio]));
  const [leaf, flower] = optionsOf(apex);
  assert.deepEqual([leaf.action, flower.action], ['leaf', 'flower']);
  assert.ok(ratios().flower > 1 && ratios().leaf < 1, `the flower is best: ${JSON.stringify(ratios())}`);
  assert.equal(plant.index.choices, 1, 'without energy nothing is paid');

  const free = plant.freeSlots.length;
  feed(engine, plant, species, bed);
  assert.deepEqual(optionsOf(apex), [leaf], 'the leaf got the first payment');
  assert.ok(engine.openProjects(plant)[0].paid > 0);
  assert.equal(plant.index.choices, 0);
  assert.equal(plant.freeSlots.length, free + 1, 'the slot of the flower is free');
  assert.ok(plant.freeSlots.includes(flower.slot));

  plant.energy = 10;
  const { paid } = engine.openProjects(plant)[0];
  for (let k = 0; k < 20; k++) feed(engine, plant, barren, bed);
  assert.ok(ratios().leaf < 1 && !('flower' in ratios()), 'the flower does not come back');
  assert.equal(engine.openProjects(plant)[0].paid, paid);
  for (let k = 0; k < 20; k++) feed(engine, plant, species, bed);
  assert.match(engine.plantString(plant), /^S0 L1 L2 B2 A3$/);
});

test('of the options worth paying only the best is paid', async () => {
  const engine = await loadEngine();
  for (const [income, best, other] of [[0.7, 'flower', 'leaf'], [3, 'leaf', 'flower']]) {
    const species = apexSpecies(['leaf', 'flower'], { income, upkeep: 0.01 }, { cost: 1 });
    const plant = engine.createPlant(species, 1);
    const bed = createBed(engine, species);
    plant.energy = 20;
    // Valued without payments on a copy that holds nothing to pay with.
    const poor = engine.createPlant(species, 1);
    engine.refreshLight(poor, species, bed);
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

test('a flower returns its cost in all less what it uses, and unpaid follows a change of cost', async () => {
  const engine = await loadEngine();
  const species = apexSpecies(['flower'], { seedEnergy: 1 }, {}, {});
  const plant = engine.createPlant(species, 1);
  const bed = createBed(engine, species);
  for (const cost of [4, 6]) {
    const changed = { ...species, organs: { ...species.organs, flower: { ...FLOWER, cost } } };
    feed(engine, plant, changed, bed);
    const [shown] = engine.openProjects(plant);
    assert.equal(shown.cost, 0.5 * cost);
    // It lies on the ground, where only the start of the leaf is as low.
    assert.ok(shown.light <= 0 && shown.light > -0.001, `light ${shown.light}`);
    const [{ slot }] = plant.index.flowerProjects;
    const worth = flowerWorthByHand(changed, plant.prices,
      { lit: litByHand(engine, bed, plant, slot), taken: -shown.light, size: 0.5, delay: species.phyllochron_s });
    close(shown.ratio, worth / (0.5 * cost * plant.prices.energy.value), `return at cost ${cost}`, 1e-9);
  }
});

test('a flower uses water and energy, and its water counts in what water is worth', async () => {
  const engine = await loadEngine();
  const species = apexSpecies(['flower'], { photoShare: 0 });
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

test('in a shortage each leaf and flower wilts for itself, a flower keeps its shoot, and the last one leaves the roots',
  async () => {
    const engine = await loadEngine();
    // Its need for flowers does not fall with its leaves.
    const species = apexSpecies(['flower'], { recover: 0.5, rootWater: 0.003 }, {}, { ...SEEDLESS, least: 1 });
    const { plant, bed } = bloomed(engine, species);
    const [leaf] = plant.leaves;
    const [flower] = plant.flowers;
    Object.assign(plant, { water: 0, energy: 15 });
    leaf.health = 0.01;
    // The ground could give more, so that water has its usual price and nothing is dropped.
    let result = step(engine, plant, species, bed, { supply: 0.15 });
    assert.deepEqual([result.deaths, result.drops, plant.dead], [1, 0, false]);
    close(flower.health, 1 - DT, 'the younger flower wilts too');
    for (let k = 0; plant.leaves.length > 0; k++) {
      assert.ok(k < 20, 'the leaf does not fade');
      plant.energy = 15;
      feed(engine, plant, species, bed);
    }
    assert.equal(engine.plantString(plant), 'S0 F2 A3');
    Object.assign(plant, { water: 0, energy: 0 });
    flower.health = 0.01;
    result = step(engine, plant, species, bed);
    assert.deepEqual([result.deaths, plant.dead], [1, false]);
    let { energyLost } = result;
    close(energyLost, 1, 'half of what the flower cost');
    for (let k = 0; !plant.dead; k++) {
      assert.ok(k < 10, 'its roots do not wither');
      ({ energyLost } = step(engine, plant, species, bed));
    }
    // The half that came back, and the root unit is worth 1.
    close(energyLost, 2, 'energy lost');
    for (let k = 0; k < 6; k++) step(engine, plant, species, bed);
    assert.ok(plant.gone);
  });

test('a rule is told the rank of the newest leaf or flower, also on a shoot whose leaves are gone', async () => {
  const engine = await loadEngine();
  const species = apexSpecies(['flower'], {}, {}, { ...SEEDLESS, least: 1 });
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
  Object.assign(plant, { water: 0, energy: 15 });
  step(engine, plant, species, bed, { supply: 0.15 });
  for (let k = 0; plant.leaves.length > 0; k++) {
    assert.ok(k < 20, 'the leaf does not fade');
    plant.energy = 15;
    feed(engine, plant, species, bed);
  }
  told = [];
  // Another species object asks again.
  feed(engine, plant, { ...species }, bed);
  assert.deepEqual(told, [2]);
});

test('a flower or leaf is dropped once it is worth less than what comes back, also the last of a plant', async () => {
  const engine = await loadEngine();
  const species = apexSpecies(['flower'], { recover: 0.5, upkeep: 0 });
  const { plant, bed } = bloomed(engine, species);
  const [leaf] = plant.leaves;
  const [flower] = plant.flowers;
  for (let k = 0; k < 6; k++) {
    plant.energy = 10;
    assert.equal(feed(engine, plant, species, bed).drops, 0, 'in the light it stays');
  }
  // In the shade nobody sees it.
  coverOrgan(engine, bed, plant, flower);
  plant.energy = 10;
  const result = feed(engine, plant, species, bed);
  assert.deepEqual([result.drops, leaf.death, flower.death], [1, null, plant.time]);
  assert.equal(flower.dropped, engine.JUST_DROPPED);
  close(result.energyLost, 0.5 * 2, 'half of its cost is lost');

  // Nothing protects the last leaf (GF27), of which the tip and the roots are left (GF60).
  setRoof(engine, bed, true);
  plant.energy = 5;
  const dark = { ...species, organs: { ...species.organs,
    leaf: { ...species.organs.leaf, flows: { ...species.organs.leaf.flows, upkeep: 0.5 } } } };
  assert.equal(feed(engine, plant, dark, bed).drops, 1);
  assert.deepEqual([leaf.dropped, plant.dead, engine.plantString(plant)],
    [engine.DROPPED_LAST, false, 'S0 [S0 L1 F2] A3']);
});

test('a lit new leaf still inside a sheath is kept when it becomes the oldest of a flowering species', async () => {
  const engine = await loadEngine();
  // The younger one keeps the leaf from being the last of its shoot. With a leaf the plant has no flower yet.
  for (const [phyllochron, younger] of [[0.33, 'F'], [2, 'F'], [0.33, 'L'], [2, 'L']]) {
    const species = fixedSpecies([MAIN, L(), { kind: 'X' }, { kind: 'X' }], { phyllochron, seedWater: 0.1 });
    addFlower(species, {}, SEEDLESS);
    species.rules.X = () => null;
    const plant = engine.createPlant(species, 1);
    const bed = createBed(engine, species);
    run(engine, plant, species, bed, 10);
    const put = (symbol, cost) => engine.buildAt(plant,
      [{ place: plant.symbols.findLast(({ kind }) => kind === 'X'), symbols: [symbol], cost }]);
    const [old] = plant.leaves;
    put({ ...leafSymbol(() => 0.5, 2, 1), sheath_m: 0.03 }, 1);
    feed(engine, plant, species, bed);
    const young = plant.leaves[1];
    if (younger === 'F') put(flowerSymbol(() => 0, 3, 0.3), 0.3 * FLOWER.cost);
    else put(leafSymbol(() => 0.5, 3, 0.3), 0.3);
    assert.equal(plant.flowering, younger === 'F');
    Object.assign(plant, { water: 0, energy: 10 });
    old.health = 0.01;
    const areaOfYoung = () => engine.bladeArea(plant.blades, young.slot * engine.BLADE_STRIDE);
    // The ground could give more, so that water has its usual price.
    assert.equal(step(engine, plant, species, bed, { supply: 0.15 }).deaths, 1);
    assert.equal(areaOfYoung(), 0, 'it is still inside the sheath as the oldest');
    for (let k = 0; plant.values[young.slot * engine.VALUE_STRIDE + engine.SETTLED] !== 1; k++) {
      assert.ok(k < 100, 'the leaf does not grow up');
      assert.equal(young.death, null,
        `${phyllochron} s, ${younger}: dropped ${plant.clock - young.birth} phyllochrons old`);
      feed(engine, plant, species, bed);
    }
    assert.ok(young.death === null && areaOfYoung() > 0);
    assert.equal((younger === 'F' ? plant.flowers[0] : plant.leaves.at(-1)).death, null);
  }
});

test('a plant with flowers and unpaid options rests only where a full decision would do nothing', async () => {
  const engine = await loadEngine();
  const seen = compareRest(engine, seededRandom(5), 40, () => () => ({ shade: 0, share: 1 }));
  assert.ok(seen.withOptions > 300 && seen.plants >= 5, `too few such turns: ${JSON.stringify(seen)}`);
  // The gate lets prices move by 2%. Now and then a leaf at 0.99 passes 1 that way and stays there for the whole time.
  assert.ok(seen.paidSeed > 50 && seen.withFading > 20, `few pay or fade: ${JSON.stringify(seen)}`);
  assert.ok(seen.dropped === 0 && seen.paidLives <= 2 && seen.paid <= 0.05 * seen.rested && seen.bestRatio < 1.03,
    JSON.stringify(seen));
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
  // Prices may move by 2% and the mean shade by 0.03 before a plant decides. In 400 such lives of 6594 resting turns a
  // copy dropped a leaf in 8, about as often as without flowers, and paid in 2, for returns up to 1.01.
  assert.ok(seen.paidSeed > 50 && seen.withFading > 20, `few pay or fade: ${JSON.stringify(seen)}`);
  assert.ok(seen.dropped + seen.paid <= 0.03 * seen.rested && seen.bestRatio < 1.15, JSON.stringify(seen));
});

test('a resting plant uses the water and upkeep of its flowers, and decides when the ground cannot supply them',
  async () => {
    const engine = await loadEngine();
    // It rests once it has a ripe seed, which nobody takes.
    const species = apexSpecies(['flower'], { income: 1.5 }, {}, {});
    const plant = engine.createPlant(species, 1);
    const bed = createBed(engine, species);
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
    assert.equal(flowerSize, 0.5);
    // Its leaves use between nothing and all of the water of photosynthesis.
    const extra = result.waterUsed / DT - flows.water * leafArea - flowerNeed;
    assert.ok(extra > 0 && extra <= flows.photoWater * leafArea, `water for photosynthesis: ${extra}`);
    close(result.energyUsed, (0.07 * leafArea + 0.15 * flowerSize) * DT, 'energy');
    assert.equal(turn(enough() - 0.1 * flowerNeed).decided, true);
  });

test('an opening flower is as wide in the light map as the bake shows it, and shades by that disc', async () => {
  const engine = await loadEngine();
  const { decodeBlock, parseVat } = await import('../public/worlds/glade/render/vat.mjs');
  const { BUD_SWELLS } = await import('../public/worlds/glade/render/organ/part-layout.mjs');
  const bytes = readFileSync(path.join(__dirname, '../public/worlds/glade/assets/organs/stock_flower.vat.glb'));
  const vat = parseVat(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  const positions = decodeBlock(vat.blocks.get('position'));
  const stages = vat.speciesParams.opening_stages;
  assert.equal(stages, 20);
  const smoothstep = (x) => Math.min(1, x) ** 2 * (3 - 2 * Math.min(1, x));
  for (let stage = 0; stage <= stages; stage++) {
    const at = Array.from({ length: vat.vertexCount }, (_, v) => 3 * (stage * vat.vertexCount + v));
    const radius = Math.max(...at.map((o) => Math.hypot(positions[o], positions[o + 1])));
    const opened = stage / stages;
    close(engine.openingWidth(opened), radius * smoothstep(opened / BUD_SWELLS), `width at ${opened}`, 2e-3);
  }
  close(engine.openingWidth(0.475), (engine.openingWidth(0.45) + engine.openingWidth(0.5)) / 2, 'between stages');
  assert.equal(engine.openingWidth(7), 1);
  const points = new Float64Array(16);
  engine.flowerPoints([0, 0, 0], { size: 1, azimuth: 0, splay: 0, turn: 0, stalk_m: 0 }, FLOWER,
    0.45 * FLOWER.opening_age, points);
  close(points[3], Math.PI * (0.13 * FLOWER.radius_m) ** 2 / 4, 'a quarter of the bud\'s disc');
});
