// The need of a plant to reproduce, in public/worlds/glade/engine/: what a flower is worth, which one it begins, how it
// pays for seeds, and that a glade of flowering plants loses no energy with the seeds that find no room.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  DT, L, FLOWER, SEEDS, loadEngine, makeSpecies, makeFlowering, addFlower, fixedSpecies, leafSymbol, flowerSymbol,
  shootSymbol, createBed, setRoof, coverOrgan, feed, run, optionsOf, close, held, checkBooks, liveThrough, decidedIn,
  seededRandom,
} = require('./helpers/glade-engine-species.js');
const {
  flowerWorthByHand, litByHand, makeStemmed, randomSettings, stemmedSettings,
} = require('./helpers/glade-engine-lives.js');
const { loadSim, presetWith, follow } = require('./helpers/glade-sim.js');

const MAIN = shootSymbol(0, [0, 0, 0], 0, 0);
const X = { kind: 'X' };
/** A flower on its own shoot, `aside` metres from the plant's first leaf. */
const bloomAt = (aside, size = 1) => [{ kind: '[' }, shootSymbol(1, [0, -aside, 0], 0, 0),
  { ...flowerSymbol(() => 0, 1, size), rank: 1 }, { kind: ']' }];

/** A plant of one leaf with the places X of `count`, which make what `offer` says, by default nothing. */
function sownWith(engine,
  { count = 1, offer = () => null, values = {}, flower = {}, reproduction = {}, extinction = 1 } = {}) {
  const species = addFlower(
    fixedSpecies([MAIN, L(), ...Array(count).fill(X)], { seedWater: 0.1, ...values }), flower, reproduction);
  species.rules.X = offer;
  return { species, plant: engine.createPlant(species, 1), bed: createBed(engine, species, { extinction }) };
}
/** Puts a flower that cost what it does now at the first place of the plant. */
function putFlower(engine, { species, plant }, aside = 0.3, size = 1) {
  const place = plant.symbols.find(({ kind }) => kind === 'X');
  engine.buildAt(plant, [{ place, symbols: [...bloomAt(aside, size), X], cost: size * species.organs.flower.cost }]);
  return plant.flowers.at(-1);
}

test('the need falls with the flowers a plant has for its leaves, by independent numbers', async () => {
  const engine = await loadEngine();
  const { reproduction } = makeFlowering();
  const at = (leafArea, others, curve = {}) =>
    engine.needToBloom({ index: { leafArea } }, { reproduction: { ...reproduction, ...curve } }, others);
  // A leaf wishes for 0.06 seeds per s and a flower makes 0.1. With b = e^-5 the need is (1 + b) / (1 + e^(8 x - 5)).
  close(at(5, 0), 1, 'no flower', 1e-15);
  close(at(5, 1), 0.9177426, 'x = 1/3', 1e-6);
  close(at(5, 1.875), 0.5033690, 'x = 5/8, the middle', 1e-6);
  close(at(5, 3), 0.0477454, 'x = 1', 1e-6);
  close(at(10, 6), 0.0477454, 'twice of both', 1e-6);
  close(at(5, 3, { least: 0.2 }), 0.2381963, 'x = 1 with a least need', 1e-6);
  close(at(5, 100, { least: 0.2 }), 0.2, 'far too many', 1e-12);
  assert.deepEqual([at(0, 0), at(0, 2, { least: 0.3 })], [0, 0.3], 'without a leaf');
});

test('a flower is worth its whole cost at an unmet need in full light, by independent numbers', async () => {
  const engine = await loadEngine();
  const species = makeFlowering({ seedEnergy: 2.6 });
  const prices = { energy: { value: 0.5, interest: 0.2 }, water: { value: 0.4, interest: 0.1 } };
  const worth = (over, need, lit, size, lost, delay = 0) => {
    const all = { ...prices, ...over };
    return engine.flowerWorth(species, all, engine.presentValues(all, delay), size, need, lit, lost);
  };
  // A seed costs 2.6 with a leaf of 0.4 and a root unit of 1, 4 in all, so a flower uses 0.15 + 0.1 * 4 = 0.55 per s
  // and costs 4 + 0.55 / 0.2 = 6.75 in all. Of size 0.5, with need 0.9 and 0.8 of it lit, that is 2.43, less 0.6875
  // of energy, 0.008 of water and 0.5 of lost light.
  close(worth({}, 0.9, 0.8, 0.5, 0.2), 1.2345, 'worth', 1e-12);
  // Two s later at an interest of 0.2 and 0.1.
  close(worth({}, 0.9, 0.8, 0.5, 0.2, 2), (2.43 - 0.6875 - 0.5) / 1.44 - 0.008 / 1.21, 'worth later', 1e-12);
  close(worth({}, 0.9, 0.8, 0.5, 0.2, 2),
    flowerWorthByHand(species, prices, { need: 0.9, lit: 0.8, taken: 0.2 / 1.225, size: 0.5, delay: 2 }), 'by hand');
  const unpriced = { energy: { value: 1, interest: 0.2 }, water: { value: 0, interest: 0.1 } };
  close(worth(unpriced, 1, 1, 1, 0), FLOWER.cost, 'with energy at 1 just its cost', 1e-12);
});

test('at an energy price of 1 a flower returns 1 whatever its upkeep and seeds cost, as both are taken off once',
  async () => {
    const engine = await loadEngine();
    for (const upkeep of [0, 0.15, 2]) {
      for (const seedEnergy of [0, 5]) {
        const species = makeFlowering({ seedEnergy }, { flows: { water: 1, upkeep } });
        const prices = { energy: { value: 1, interest: 0.3 }, water: { value: 0, interest: 0.3 } };
        const worth = engine.flowerWorth(species, prices, engine.presentValues(prices, 0), 1, 1, 1, 0);
        close(engine.projectReturn(worth, FLOWER.cost, 1), 1, `upkeep ${upkeep}, seed ${seedEnergy}`, 1e-12);
      }
    }
  });

test('a flower with nothing above has all its light, one under a canopy what that lets through', async () => {
  const engine = await loadEngine();
  for (const size of [1, 0.3]) {
    const sown = sownWith(engine);
    const { species, plant, bed } = sown;
    const flower = putFlower(engine, sown, 0.3, size);
    const lit = () => engine.litOnceGrown(plant, species, bed, plant.shoots.find(({ flowers }) =>
      flowers.includes(flower)).symbol, flower);
    for (const seconds of [0.3, 30]) {
      plant.energy = 15;
      run(engine, plant, species, bed, seconds);
      assert.equal(flower.settled, seconds === 30);
      const shade = bed.map.shade.slice();
      close(lit(), 1, `size ${size} after ${seconds} s more: open`, 0.01);
      engine.addCanopy(bed.map, 2);
      close(lit(), Math.exp(-2 * bed.map.extinction), 'under a canopy of 2', 0.01);
      engine.addCanopy(bed.map, -2);
      assert.deepEqual(bed.map.shade, shade, 'the map is as it was');
    }
  }
});

test('begun flowers count against the next one but not against themselves', async () => {
  const engine = await loadEngine();
  const offer = () => ({ action: 'flower', produce: () => bloomAt(0.3) });
  const sown = sownWith(engine, { count: 2, offer, reproduction: { wish: 0.1 } });
  const { species, plant, bed } = sown;
  const need = (others) => (1 + Math.exp(-5)) / (1 + Math.exp(8 * others - 5));
  let begun = 0;
  for (let k = 0; k < 4; k++) {
    plant.energy = 12;
    const paid = new Map(plant.index.flowerProjects.map(({ slot }) =>
      [slot, plant.values[slot * engine.VALUE_STRIDE + engine.PAID]]));
    const living = plant.flowers.length;
    feed(engine, plant, species, bed);
    plant.index.flowerProjects.forEach(({ slot }, i) => {
      const others = living + [...paid].filter(([other, amount]) => other !== slot && amount > 0).length;
      const left = 4 - (paid.get(slot) ?? 0);
      const light = -plant.values[slot * engine.VALUE_STRIDE + engine.LIGHT];
      const worth = flowerWorthByHand(species, plant.prices, { need: need(others), taken: light, size: 1,
        lit: litByHand(engine, bed, plant, slot), delay: left * species.phyllochron_s / 4 });
      close(plant.values[slot * engine.VALUE_STRIDE + engine.RATIO], worth / (left * plant.prices.energy.value),
        `step ${k}, flower ${i}`, 1e-9);
    });
    begun = Math.max(begun, engine.bloomSize(plant));
  }
  assert.equal(begun, 1, 'the second waits');
  close(engine.nextFlower(plant, species, plant.prices).need, need(1), 'readout', 1e-12);
});

test('of too many flowers as many are dropped at once as the others then meet the need', async () => {
  const engine = await loadEngine();
  const sown = sownWith(engine);
  const { species, plant, bed } = sown;
  // Each on a shoot of its own, beside a younger leaf.
  for (const aside of [0.15, 0.3, 0.45]) {
    const [start, shoot, flower, end] = bloomAt(aside);
    const place = plant.symbols.find(({ kind }) => kind === 'X');
    const leaf = { ...leafSymbol(() => 0, 2), size: 0.5 };
    engine.buildAt(plant, [{ place, symbols: [start, shoot, flower, leaf, end, X], cost: 4.5 }]);
  }
  plant.energy = 15;
  assert.equal(feed(engine, plant, { ...species, reproduction: { ...species.reproduction, wish: 10 } }, bed).drops, 0);
  // Beside two others the need for a flower is 0.007, beside one it is 0.5.
  const modest = { ...species.reproduction, wish: 0.16 / plant.index.leafArea };
  plant.energy = 15;
  for (const drops of [1, 0, 0]) {
    assert.equal(feed(engine, plant, { ...species, reproduction: modest }, bed).drops, drops);
  }
  assert.equal(plant.index.flowerSize, 2);
});

test('one flower or stem piece for one begins per decision, the best of those that could', async () => {
  const engine = await loadEngine();
  let [began, chose] = [0, 0];
  for (const seed of SEEDS) {
    const species = makeStemmed({ seedEnergy: 0.75 });
    const plant = engine.createPlant(species, seed);
    const bed = createBed(engine, species, { widens: true });
    const begins = () => plant.symbols.flatMap(optionsOf).filter((option) =>
      option.serves.kind === 'F' && engine.isBegun(plant, option));
    let before = new Set();
    for (let k = 0; k < 180; k++) {
      const flowers = plant.flowers.length;
      const pieces = plant.pieces.length;
      feed(engine, plant, species, bed);
      const now = begins();
      const fresh = now.filter((option) => !before.has(option));
      // What was built at once began and ended within the decision.
      const built = plant.flowers.length - flowers;
      assert.ok(fresh.length <= 1, `seed ${seed} step ${k}: ${fresh.length} begin`);
      if (fresh.length === 1 && built === 0 && plant.pieces.length === pieces) {
        began++;
        const ratioOf = ({ slot }) => plant.values[slot * engine.VALUE_STRIDE + engine.RATIO];
        const open = [...plant.index.flowerProjects, ...plant.index.stemProjects].filter((option) =>
          option.serves.kind === 'F' && !engine.isBegun(plant, option) && ratioOf(option) > 1);
        if (open.length > 0) chose++;
        assert.ok(open.every((option) => ratioOf(option) <= ratioOf(fresh[0])), 'a better one waits');
      }
      before = new Set(now);
    }
  }
  assert.ok(began > 50 && chose > 20, `${began} begun, ${chose} of several`);
});

test('of two candidates for a flower the one in more light is kept', async () => {
  const engine = await loadEngine();
  for (const darkFirst of [true, false]) {
    let draws = 0;
    const offer = () => ({ action: 'flower', produce: () =>
      bloomAt((draws++ === 0) === darkFirst ? 0.3 : -0.3).slice(0, 4) });
    const sown = sownWith(engine, { offer, values: { candidates: 2 } });
    const { species, plant, bed } = sown;
    // A lid over the one side.
    const other = sownWith(engine, { values: { seedEnergy: 15 } });
    const lid = putFlower(engine, other, 0.3);
    run(engine, other.plant, other.species, other.bed, 5);
    coverOrgan(engine, bed, other.plant, lid);
    feed(engine, plant, species, bed);
    assert.equal(draws, 2);
    const [project] = plant.index.flowerProjects;
    assert.equal(project.shoot.base[1], 0.3, 'the open side');
  }
});

test('seeds are paid only while a flower is open, no faster than flowers can make them, before growth, not from upkeep',
  async () => {
    const engine = await loadEngine();
    const random = seededRandom(5);
    const seen = { paid: 0, held: 0, closed: 0, limited: 0, scarce: 0, beforeGrowth: 0, belowHorizon: 0 };
    for (let life = 0; life < 40; life++) {
      const species = life % 2 ? randomSettings(random) : stemmedSettings(random);
      const { reproduction: { seed_rate: rate, reserve_s: reserve }, decisions: { horizon_s: horizon } } = species;
      const plant = engine.createPlant(species, life);
      const bed = createBed(engine, species, { widens: true });
      let before = held(engine, plant);
      let [paidBefore, cost] = [0, 0];
      // By hand: the share of the next seed its flowers could have made before, one seed at most.
      let pace = 0;
      let [store, upkeep] = [plant.energy, engine.upkeepOf(plant, species)];
      for (const result of liveThrough(engine, plant, species, bed)) {
        const what = `life ${life} at ${plant.time}`;
        checkBooks(engine, plant, before, result, result.water, what);
        const paid = engine.paidForSeed(plant) - paidBefore;
        if (plant.dead) break;
        const open = plant.flowers.filter(({ death, birth }) => death === null &&
          plant.clock - birth >= species.organs.flower.opening_age).reduce((sum, { size }) => sum + size, 0);
        const now = rate * open * (plant.time - before.time);
        if (paid > 0) {
          cost = plant.values[plant.seed.slot * engine.VALUE_STRIDE + engine.SIZE];
          const dt = plant.time - before.time;
          assert.ok(open > 0, `${what}: paid without an open flower`);
          assert.ok(paid <= cost * (pace + now) * (1 + 1e-9), `${what}: ${paid} in ${dt} s`);
          // The store when it paid, before it built anything, where nothing came back of a lost organ or project.
          if (result.deaths + result.drops === 0) {
            const left = store + result.energyMade - result.energyUsed - paid;
            assert.ok(left >= upkeep * reserve - 1e-9, `${what}: the upkeep is spent`);
            if (left < 0.9 * upkeep * horizon) seen.belowHorizon++;
          }
          if (plant.energy < 0.9 * upkeep * reserve) seen.beforeGrowth++;
          seen.paid++;
          if (paid > 0.999 * cost * now) seen.limited++;
          pace = Math.min(1, pace + now - paid / cost);
        } else if (plant.seed !== null && !engine.hasRipeSeed(plant)) {
          if (open === 0) seen.closed++;
          else seen.scarce++;
          pace = Math.min(1, pace + now);
        }
        if (plant.seed !== null && open === 0 && paidBefore > 0) seen.held++;
        if (engine.hasRipeSeed(plant)) engine.releaseSeed(plant);
        paidBefore = engine.paidForSeed(plant);
        before = { ...held(engine, plant), time: plant.time };
        [store, upkeep] = [plant.energy, engine.upkeepOf(plant, species)];
      }
    }
    assert.ok(seen.paid > 500 && seen.limited > 100 && seen.scarce > 20, JSON.stringify(seen));
    assert.ok(seen.beforeGrowth > 50 && seen.belowHorizon > 50, JSON.stringify(seen));
  });

test('flowers that could make many seeds at once save up the pace of at most one', async () => {
  const engine = await loadEngine();
  // So wished for that no flower is dropped.
  const sown = sownWith(engine, { reproduction: { wish: 10 } });
  const { species, plant, bed } = sown;
  for (const aside of [0.3, -0.3]) putFlower(engine, sown, aside);
  plant.energy = 15;
  run(engine, plant, species, bed, 1);
  const open = engine.openFlowerSize(plant, species);
  assert.ok(open > 0 && plant.seed !== null && !engine.hasRipeSeed(plant));
  const eager = { ...species, reproduction: { ...species.reproduction, seed_rate: 100 } };
  plant.energy = species.energy.store_max;
  engine.paySeed(plant, eager, open, engine.upkeepOf(plant, species), DT);
  assert.ok(engine.hasRipeSeed(plant));
  assert.equal(plant.seedPace, 1);
});

test('a plant that rests at a full store drops a leaf as soon as there is room for what comes back of it', async () => {
  const engine = await loadEngine();
  let dropped = 0;
  for (let shade = 0; shade < 2; shade += 0.1) {
    const [resting, deciding] = [true, false].map((mayRest) => {
      // With so large a store the price of energy does not see that some is missing.
      const species = addFlower(fixedSpecies([MAIN, L(), L()],
        { seedWater: 0.1, recover: 1, upkeep: 0.01, uptake: 1, photoShare: 0.5, store: 200 }));
      const plant = engine.createPlant(species, 1);
      const bed = createBed(engine, species);
      engine.addCanopy(bed.map, shade);
      for (let k = 0; k < 120; k++) {
        plant.energy = species.energy.store_max;
        feed(engine, plant, species, bed);
      }
      const rested = plant.rest.species !== null;
      if (!mayRest) plant.rest.species = null;
      plant.energy -= 2;
      return { rested, drops: feed(engine, plant, species, bed).drops };
    });
    assert.equal(resting.drops, deciding.drops, `under ${shade}`);
    if (resting.rested) dropped += resting.drops;
  }
  assert.ok(dropped > 0, 'no resting plant had a leaf to drop');
});

test('leaves of a flowering plant make the part of their energy that still fits its store, those of others none of it',
  async () => {
    const engine = await loadEngine();
    for (const flowering of [true, false]) {
      const species = fixedSpecies([MAIN, L()], { seedWater: 0.1 });
      if (flowering) addFlower(species);
      const plant = engine.createPlant(species, 1);
      const bed = createBed(engine, species);
      run(engine, plant, species, bed, 10);
      const { energy: { store_max: most }, organs: { leaf: { flows } } } = species;
      const upkeep = engine.upkeepOf(plant, species) * DT;
      plant.energy = most - 1;
      plant.rest.species = null;
      const whole = feed(engine, plant, species, bed);
      plant.energy = most + upkeep - 0.25 * whole.energyMade;
      plant.rest.species = null;
      const result = feed(engine, plant, species, bed);
      const share = flowering ? 0.25 : 0;
      close(result.energyMade, share * whole.energyMade, 'made');
      close(result.waterUsed, (flows.water + share * flows.photoWater) * DT, 'water');
    }
  });

test('a plant with energy makes as many seeds as its flowers can, up to one per turn, resting or not', async () => {
  const engine = await loadEngine();
  // Seeds per turn: a pace that fits no whole number of turns, and one no plant can keep up with.
  for (const [perTurn, expected] of [[0.4, 48], [0.7, 84], [1.6, 120]]) {
    for (const mayRest of [true, false]) {
      const sown = sownWith(engine, { values: { recover: 0 }, reproduction: { seed_rate: perTurn / DT } });
      const { species, plant, bed } = sown;
      putFlower(engine, sown);
      let [seeds, rested] = [0, 0];
      // The first turns let the flower open.
      for (let k = -60; k < 120; k++) {
        if (k === 0) [seeds, rested] = [0, 0];
        plant.energy = species.energy.store_max;
        if (!mayRest) plant.rest.species = null;
        if (!decidedIn(plant, () => feed(engine, plant, species, bed))) rested++;
        if (!engine.hasRipeSeed(plant)) continue;
        engine.releaseSeed(plant);
        seeds++;
      }
      assert.ok(mayRest ? rested > 100 : rested === 0, `${perTurn}: ${rested} turns rested`);
      assert.ok(Math.abs(seeds - expected) <= 1, `${perTurn}, ${rested} rested: ${seeds} seeds, not ${expected}`);
    }
  }
});

test('a resting plant whose leaves make all they can uses the water of just that', async () => {
  const engine = await loadEngine();
  // A large leaf in the shade beside a small one in the light: of all the leaves make the large one makes the most, and
  // it uses more water for its energy than the mean of both.
  const species = addFlower(fixedSpecies([MAIN, L(1), { kind: '[' }, shootSymbol(1, [0, 0.3, 0], 0, 0), L(0.2),
    { kind: ']' }, X], { seedWater: 0.1, seedEnergy: 8, recover: 0 }), {}, { seed_rate: 0.05 });
  species.rules.X = () => null;
  const plant = engine.createPlant(engine.validateSpecies(species), 1);
  const bed = createBed(engine, species);
  putFlower(engine, { species, plant });
  run(engine, plant, species, bed, 5);
  coverOrgan(engine, bed, plant, plant.leaves[0], 0.8);
  let [rested, off] = [0, 0];
  for (let k = 0; k < 200; k++) {
    if (engine.hasRipeSeed(plant)) engine.releaseSeed(plant);
    let result;
    if (decidedIn(plant, () => { result = feed(engine, plant, species, bed); })) continue;
    const { leaf, flower } = species.organs;
    const { waterPerEnergy, paying, income, photoWater } = plant.rest;
    if (plant.income !== income) continue;
    rested++;
    if ((income * waterPerEnergy) / paying < 0.99 * photoWater) off++;
    close(result.waterUsed, ((leaf.flows.water + leaf.flows.photoWater) * 1.2 + flower.flows.water) * DT, `turn ${k}`);
  }
  assert.ok(rested > 20 && off === rested, `${rested} turns, in ${off} the mean differs`);
});

test('a plant that paid for seeds and then loses all its light does not fall short of its upkeep for the reserve',
  async () => {
    const engine = await loadEngine();
    let checked = 0;
    for (const seed of SEEDS) {
      const species = makeStemmed({ seedEnergy: 0.75 }, {}, {}, { reserve_s: 2 });
      const { reserve_s: reserve } = species.reproduction;
      const plant = engine.createPlant(species, seed);
      const bed = createBed(engine, species, { widens: true });
      let paid = 0;
      // Until a turn in which it pays all it can spare and builds nothing.
      const paidAll = () => paid > 0 && Math.abs(plant.energy - engine.upkeepOf(plant, species) * reserve) < 1e-9;
      for (let k = 0; k < 240; k++) {
        const before = engine.paidForSeed(plant);
        // Hardly more than the upkeep it keeps, once it has made energy in this turn.
        const kept = engine.upkeepOf(plant, species) * reserve;
        if (k > 60) plant.energy = Math.max(0, Math.min(plant.energy, kept + 0.1 - plant.income * DT));
        feed(engine, plant, species, bed);
        paid = engine.paidForSeed(plant) - before;
        if (engine.hasRipeSeed(plant)) engine.releaseSeed(plant);
        if (k > 60 && paidAll()) break;
      }
      if (!paidAll()) continue;
      setRoof(engine, bed, true);
      for (let t = 0; t < reserve - DT; t += DT) {
        const result = feed(engine, plant, species, bed);
        assert.equal(result.energyMade, 0);
        assert.equal(result.deaths, 0, `seed ${seed}: an organ starved after ${t} s`);
        checked++;
      }
    }
    assert.ok(checked >= 34, `${checked} turns in the dark`);
  });

test('a lone plant blooms with at least 4 leaves at flower and seed prices from a quarter to 8 times', async () => {
  const engine = await loadEngine();
  for (const flowerPrice of [0.25, 1, 8]) {
    for (const seedPrice of [0.25, 1, 8]) {
      const species = makeStemmed({ seedEnergy: 0.75 * seedPrice }, { cost: FLOWER.cost * flowerPrice });
      for (const seed of SEEDS) {
        const plant = engine.createPlant(species, seed);
        const bed = createBed(engine, species, { widens: true });
        for (let k = 0; plant.flowers.length === 0; k++) {
          assert.ok(k < 180, `flower x${flowerPrice}, seed x${seedPrice}, seed ${seed}: no flower in 30 s`);
          feed(engine, plant, species, bed);
        }
        assert.ok(plant.index.leaves.length >= 4,
          `flower x${flowerPrice}, seed x${seedPrice}, seed ${seed}: blooms with ${plant.index.leaves.length} leaves`);
      }
    }
  }
});

test('why a seed waits is told', async () => {
  const engine = await loadEngine();
  const sown = sownWith(engine, { values: { seedEnergy: 1 } });
  const { species, plant, bed } = sown;
  plant.energy = 15;
  feed(engine, plant, species, bed);
  assert.deepEqual([engine.seedWaitsFor(plant, species), plant.seed], ['no open flower', null]);
  const flower = putFlower(engine, sown);
  while (plant.clock - flower.birth < species.organs.flower.opening_age - 0.6) feed(engine, plant, species, bed);
  assert.deepEqual([engine.seedWaitsFor(plant, species), plant.seed], ['no open flower', null]);
  run(engine, plant, species, bed, 1);
  plant.energy = 0.01;
  assert.equal(engine.seedWaitsFor(plant, species), 'no spare energy');
  plant.energy = 15;
  assert.equal(engine.seedWaitsFor(plant, species), null);
  while (!engine.hasRipeSeed(plant)) feed(engine, plant, species, bed);
  assert.equal(engine.seedWaitsFor(plant, species), 'ripe');
});

test('a started seed keeps what was paid while no flower is open', async () => {
  const engine = await loadEngine();
  const sown = sownWith(engine, { values: { seedEnergy: 4, recover: 1 } });
  const { species, plant, bed } = sown;
  putFlower(engine, sown);
  for (let k = 0; engine.paidForSeed(plant) === 0; k++) {
    assert.ok(k < 60);
    plant.energy = 15;
    feed(engine, plant, species, bed);
  }
  const paid = engine.paidForSeed(plant);
  // As if it had only just begun to open.
  const later = { ...species, organs: { ...species.organs, flower: { ...species.organs.flower, opening_age: 1e6 } } };
  for (let k = 0; k < 20; k++) feed(engine, plant, later, bed);
  assert.equal(engine.paidForSeed(plant), paid);
});

test('a resting plant decides when the light of its flower or of a flower it could build changes', async () => {
  const engine = await loadEngine();
  for (const stands of [true, false]) {
    const sown = sownWith(engine, { values: { income: 1.5, seedEnergy: 15 }, extinction: 0.5,
      offer: () => (stands ? null : { action: 'flower', produce: () => bloomAt(0.3).slice(0, 4) }),
      flower: stands ? {} : { flows: { water: 0.5, upkeep: 0.15 } } });
    const { species, plant, bed } = sown;
    if (stands) putFlower(engine, sown);
    run(engine, plant, species, bed, 60);
    const decides = () => decidedIn(plant, () => feed(engine, plant, species, bed));
    for (let k = 0; decides(); k++) assert.ok(k < 200, 'it does not rest');
    assert.equal(decides(), false);
    const slot = stands ? plant.flowers[0].slot : plant.index.flowerProjects[0].slot;
    coverOrgan(engine, bed, plant, { slot }, 0.4);
    assert.equal(decides(), true, stands ? 'a flower' : 'a flower to be');
  }
});

test('energy is wanted for a leaf of the stated size', async () => {
  const engine = await loadEngine();
  const wanted = [1, 0.25].map((leafSize) => {
    const { value } = engine.energyPrice(makeSpecies({ leafSize, horizon: 5 }), 0.1, 1, 0);
    return value;
  });
  // By hand: 1 of energy against (0.1 + size / phyllochron) * horizon, whose price falls with less wanted.
  const species = makeSpecies({ leafSize: 0.25 });
  const { rates, horizon_s: horizon, value_min: floor, scarcity } = species.decisions;
  const stock = 1 / ((0.1 + 0.25 / species.phyllochron_s) * horizon);
  const byHand = engine.price(stock, scarcity.energy, floor.energy, rates);
  close(engine.energyPrice(species, 0.1, 1, 0).value, byHand.value, 'value', 1e-12);
  assert.ok(wanted[1] < wanted[0]);
});

test('flowering plants of a glade send seeds out blindly, and the books close with the lost ones counted', async () => {
  const sim = await loadSim();
  const { validateSpecies } = await loadEngine();
  const params = await presetWith('standing', { min_spacing_mm: 75 });
  const species = validateSpecies(makeStemmed({ seedEnergy: 0.75, seedRange: 250 }));
  const { state, scratch } = sim.resetState(params, { x: [-600, 600], y: [-600, 600], z: [0, 2500] });
  const books = follow(sim, state);
  let [sown, blind] = [0, 0];
  for (let k = 1; k <= 40 * 60; k++) {
    const holds = state.plants.plant.filter((plant) => sim.hasRipeSeed(plant)).length;
    assert.equal(holds, 0, 'no seed is kept past its try');
    const foot = k < 33 * 60 ? { x: 300 * Math.cos(k / 200), y: 300 * Math.sin(k / 200), z: 100 } : null;
    const waterDeposited = sim.deposit(state.grid, foot, params, scratch.field);
    sim.diffuse(state.grid, params, scratch.field);
    sim.spill(state.grid, params, scratch.field);
    const waterDecayed = sim.decay(state.grid, params);
    const fed = sim.feed(state, params, [species], scratch.plants);
    const ripe = state.plants.plant.filter((plant) => sim.hasRipeSeed(plant));
    const holdings = ripe.reduce((sum, plant) => sum + sim.plantEnergy(plant), 0);
    const count = state.count;
    const { sown: rooted, energyLost: lost } = sim.sow(state, params, [species], scratch.seeds);
    const children = state.plants.plant.slice(count);
    const kept = [...ripe, ...children].reduce((sum, plant) => sum + sim.plantEnergy(plant), 0);
    close(lost, (ripe.length - rooted) * sim.seedCostOf(species), `step ${k}: each whole`, 1e-9);
    close(holdings - kept, lost, `step ${k}: energy of the lost seeds`, 1e-9);
    sown += rooted;
    blind += ripe.length - rooted;
    sim.spawn(state, params, [species], scratch.seeds);
    const automatic = state.plants.plant.slice(count + rooted);
    const energySeeded = automatic.reduce((sum, plant) => sum + sim.plantEnergy(plant), 0);
    const energyLost = fed.energyLost + lost;
    books.check({ waterDeposited, waterDecayed, ...fed, energyLost, energySeeded }, `step ${k}`);
  }
  console.log(`blind glade: ${sown} sown, ${blind} lost, worst relative imbalance ${books.worst().toExponential(1)}`);
  assert.ok(sown > 5 && blind > 50, `${sown} sown, ${blind} lost`);
});

test('the step of the glade counts the lost seeds in its books', async () => {
  const sim = await loadSim();
  const params = await presetWith('walking', {});
  const species = makeStemmed({ seedEnergy: 0.75, seedRange: 700 });
  const { state, scratch } = sim.resetState(params, { x: [-300, 300], y: [-300, 300], z: [0, 2500] });
  const books = follow(sim, state);
  let released = 0;
  for (let k = 1; k <= 20 * 60; k++) {
    const seeds = new Map(state.plants.plant.map((plant) => [plant, plant.seed]));
    const stats = sim.step(state, { x: 0, y: 0, z: 100 }, params, [species], scratch);
    books.check(stats, `step ${k}`);
    for (const [plant, seed] of seeds) if (seed !== null && plant.seed === null && !plant.dead) released++;
  }
  assert.ok(released > 20, `${released} seeds sent out`);
});
