// Prices and worth of the new growth engine: equal to the rework prototype's, monotonic and finite at the edges.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadGrowth } = require('./helpers/glade-growth-plants');
const fixture = require('./fixtures/glade-growth-worth.json');

/** A full leaf's area over the prototype's 10 cm2: energy amounts and worths scale by it. */
const K = 10 / 14.352;

async function load() {
  const [growth, worth] = await Promise.all([loadGrowth(), import('../public/worlds/glade/growth/worth.mjs')]);
  return { ...growth, ...worth };
}

/** The species with the fixture's values converted without rounding. */
function exactly({ changeSpecies }, species, { leaf, stem, flower, root, seed, mind }) {
  return changeSpecies(species, {
    leaf: {
      // The width gives the drawn blade the area of the prototype's leaf.
      length_m: leaf.length / 100, width_m: leaf.width * 0.7 * 26 / 14.352 / 100, income: leaf.income,
      upkeep: leaf.upkeep, water: leaf.water / K, photo_share: leaf.photoShare, cost: leaf.cost,
    },
    stem: { upkeep: stem.upkeep * 100 * K, water: stem.water * 100 },
    flower: {
      cost: flower.cost * K, upkeep: flower.upkeep * K, water: flower.water, worth: flower.worth,
      seed_rate: flower.seedRate,
    },
    root: { cost: root.cost * K, cost_power: root.costPower, upkeep: root.upkeep * K, water: root.water },
    seed: { wish: seed.wish / K, steepness: seed.steepness, offset: seed.offset, cost: seed.seedCost * K },
    mind: {
      rate: mind.rate, hunger: mind.hunger, horizon_s: mind.horizon, energy_floor: mind.energyFloor,
      water_floor: mind.waterFloor,
    },
  });
}

function equals(actual, expected, label) {
  assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.abs(expected), `${label}: ${actual} is not ${expected}`);
}

test('every function equals the prototype\'s after conversion', async () => {
  const lab = await load();
  const species = {
    grass: exactly(lab, lab.GRASS, fixture.species.grass),
    stock: exactly(lab, lab.STOCK, fixture.species.stock),
  };
  assert.equal(fixture.cases.length, 200);
  fixture.cases.forEach(({ species: name, in: given, out }, i) => {
    const its = species[name];
    const check = (label, actual, expected) => equals(actual, expected, `case ${i} (${name}) ${label}`);
    const now = lab.pricesOf(its, {
      energy: given.energy * K, income: given.income * K, upkeep: given.upkeep * K, supply: given.supply,
      wanted: given.wanted,
    });
    check('energy value', now.energy.value, out.prices.energy.value);
    check('energy rate', now.energy.rate, out.prices.energy.rate);
    check('water value', now.water.value, out.prices.water.value * K);
    check('water rate', now.water.rate, out.prices.water.rate);
    const prices = { energy: out.prices.energy, water: { ...out.prices.water, value: out.prices.water.value * K } };
    const { light, delay, need, taken } = given;
    check('seedNeed', lab.seedNeed(its, given.leafArea * K, given.flowers), out.seedNeed);
    check('seedNeed of the others', lab.seedNeed(its, given.leafArea * K, Math.max(0, given.flowers - 1)),
      out.otherNeed);
    assert.equal(lab.leafPays(its, prices, light), out.leafPays, `case ${i} leafPays`);
    check('leafWorth', lab.leafWorth(its, prices, light, delay), out.leafWorth * K);
    check('flowerWorth', lab.flowerWorth(its, prices, { need, light, taken, delay }), out.flowerWorth * K);
    check('pieceBurden', lab.pieceBurden(its, prices, given.length / 100), out.pieceBurden * K);
    check('ringCost', lab.ringCost(its, given.ring), out.ringCost * K);
    check('ringWorth', lab.ringWorth(its, prices, given.moreWater, 1), out.ringWorth * K);
    check('leafWorthPerWater', lab.leafWorthPerWater(its, prices, light), out.leafRank * K);
    check('flowerWorthPerWater', lab.flowerWorthPerWater(its, prices, { need: given.rankNeed, light }),
      out.flowerRank * K);
  });
});

test('the fixture reaches every branch', () => {
  const some = (label, condition) => {
    const count = fixture.cases.filter(condition).length;
    assert.ok(count >= 5 && count <= 195, `${label}: ${count} of 200`);
  };
  some('photosynthesis pays', ({ out }) => out.leafPays);
  some('dark leaf', (c) => c.in.light < 0.15);
  some('no leaves', (c) => c.in.leafArea === 0);
  some('no upkeep', (c) => c.in.upkeep === 0);
  some('no supply', (c) => c.in.supply === 0);
  some('water met', (c) => c.in.supply > c.in.wanted);
  some('wish met', (c) => c.in.leafArea > 0 && c.out.seedNeed < 0.2);
  some('wish unmet', (c) => c.out.seedNeed > 0.9);
  some('scarce energy', (c) => c.out.prices.energy.value > 1);
  some('plentiful energy', (c) => c.out.prices.energy.value < 0.31);
  some('flower pays', (c) => c.out.flowerWorth > 0);
  some('ring pays', (c) => c.out.ringWorth > 0);
});

const STATE = { energy: 2, income: 1, upkeep: 1, supply: 0.02, wanted: 0.04 };
const series = (count, from, to) => Array.from({ length: count }, (_, i) => from + (to - from) * i / (count - 1));

/** Never the wrong way, and the right way from end to end. */
function assertFalls(values, label) {
  values.slice(1).forEach((value, i) => assert.ok(value <= values[i], `${label} rises at ${i + 1}: ${value}`));
  assert.ok(values.at(-1) < values[0], `${label} does not fall`);
}
const assertRises = (values, label) => assertFalls(values.map((value) => -value), `minus ${label}`);

test('prices fall as the store or the supply grows', async () => {
  const lab = await load();
  for (const species of lab.SPECIES) {
    for (const [key, price, most] of [['energy', 'energy', 100], ['income', 'energy', 30], ['supply', 'water', 2]]) {
      const prices = series(200, 0, most).map((amount) => lab.pricesOf(species, { ...STATE, [key]: amount })[price]);
      assertFalls(prices.map(({ value }) => value), `value over ${key}`);
      assertFalls(prices.map(({ rate }) => rate), `rate over ${key}`);
    }
  }
});

test('worths and the wish are monotonic', async () => {
  const lab = await load();
  for (const species of lab.SPECIES) {
    for (const state of [STATE, { ...STATE, energy: 0, income: 0, supply: 0 }, { ...STATE, supply: 1, energy: 50 }]) {
      const prices = lab.pricesOf(species, state);
      assertFalls(series(40, 0, 39).map((flowers) => lab.seedNeed(species, 5, flowers)), 'need over flowers');
      assertRises(series(100, 0.1, 40).map((area) => lab.seedNeed(species, area, 3)), 'need over leaf area');
      assertRises(series(200, 0, 100).map((light) => lab.leafWorth(species, prices, light, 1)), 'leaf over light');
      assertFalls(series(100, 0, 30).map((delay) => lab.leafWorth(species, prices, 100, delay)), 'leaf over delay');
      const flower = (flowers, delay) => lab.flowerWorth(species, prices,
        { need: lab.seedNeed(species, 5, flowers), light: 1, taken: 0, delay });
      const further = series(20, 0, 19).map((flowers) => flower(flowers, 0));
      assert.ok(further.slice(1).every((worth, i) => worth < further[i]), `each further flower is worth less: ${further}`);
    }
    const rich = lab.pricesOf(species, { ...STATE, supply: 1, energy: 50 });
    assertFalls(series(100, 0, 30).map((delay) => lab.flowerWorth(species, rich, { need: 1, light: 100, taken: 0, delay })),
      'flower over delay');
    const costs = series(20, 1, 20).map((ring) => lab.ringCost(species, ring));
    assertRises(costs, 'ring cost');
    const steps = costs.slice(1).map((cost, i) => cost - costs[i]);
    assertRises(steps, 'ring cost per ring');
  }
});

test('averaged prices arrive by 1 - 1/e after the averaging time, in any steps', async () => {
  const { averaged } = await load();
  const from = { energy: { value: 0.3, rate: 0.18 }, water: { value: 2, rate: 0.2 } };
  const to = { energy: { value: 2.5, rate: 0.4 }, water: { value: 90, rate: 0.5 } };
  const kept = structuredClone([from, to]);
  for (const memory of [3, 30]) {
    for (const steps of [1, 6, 90, 1800]) {
      let usual = from;
      for (let i = 0; i < steps; i++) usual = averaged(usual, to, memory / steps, memory);
      for (const key of ['energy', 'water']) {
        for (const part of ['value', 'rate']) {
          const arrived = (usual[key][part] - from[key][part]) / (to[key][part] - from[key][part]);
          assert.ok(Math.abs(arrived - (1 - Math.exp(-1))) < 1e-9, `${steps} steps, ${key} ${part}: ${arrived}`);
        }
      }
    }
  }
  assert.deepEqual([from, to], kept);
  const first = averaged(null, to, 0.2, 30);
  assert.deepEqual(first, to);
  assert.ok(first !== to && first.energy !== to.energy && first.water !== to.water);
});

test('nothing held, needed, brought or grown stays finite', async () => {
  const lab = await load();
  const states = [];
  for (const energy of [0, 5]) {
    for (const income of [0, 5]) {
      for (const upkeep of [0, 5]) {
        for (const supply of [0, 5]) {
          for (const wanted of [0, 5]) states.push({ energy, income, upkeep, supply, wanted });
        }
      }
    }
  }
  for (const species of lab.SPECIES) {
    const plenty = lab.pricesOf(species, { ...STATE, energy: 1e9, supply: 1e9 });
    // A price is divided by, so even without a floor it stays above 0.
    const floorless = lab.changeSpecies(species, { mind: { energy_floor: 0, water_floor: 0 } });
    const free = lab.pricesOf(floorless, { ...STATE, upkeep: 0, wanted: 0 });
    assert.ok(free.energy.value > 0 && free.water.value > 0, JSON.stringify(free));
    for (const state of states) {
      const prices = lab.pricesOf(species, state);
      // No need means plenty.
      if (state.upkeep === 0) assert.deepEqual(prices.energy, plenty.energy);
      if (state.wanted === 0) assert.deepEqual(prices.water, plenty.water);
      const need = lab.seedNeed(species, 0, 3);
      assert.equal(need, 0);
      const values = [
        prices.energy.value, prices.energy.rate, prices.water.value, prices.water.rate,
        lab.seedNeed(species, 0, 0), lab.seedNeed(species, 1e-12, 50),
        lab.leafWorth(species, prices, 0, 0), lab.flowerWorth(species, prices, { need, light: 0, taken: 0, delay: 0 }),
        lab.pieceBurden(species, prices, 0), lab.ringWorth(species, prices, 0, 1),
        lab.leafWorthPerWater(species, prices, 0), lab.flowerWorthPerWater(species, prices, { need, light: 0 }),
      ];
      assert.ok(values.every(Number.isFinite), `${JSON.stringify(state)}: ${values}`);
    }
  }
});
