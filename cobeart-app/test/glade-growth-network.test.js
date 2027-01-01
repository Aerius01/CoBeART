// Water and energy of a Glade plant, checked against slow sums that share no code with growth/network.mjs.

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { loadGrowth, straightStem, randomTree, chanceFrom } = require('./helpers/glade-growth-plants.js');

const LEAST = 0.2;
const WET = { wetness: 1, share: 1e6 };
let growth, net;

before(async () => {
  growth = await loadGrowth();
  net = await import('../public/worlds/glade/growth/network.mjs');
});

const near = (actual, expected, tolerance, what) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual}, expected ${expected}`);
const sum = (numbers) => numbers.reduce((a, b) => a + b, 0);

/** Makes a tree a plant, with random light, health and use of light. */
function asPlant(tree, chance, rings) {
  for (const organ of growth.organsOf(tree)) {
    Object.assign(organ, { light: chance(), health: chance(), makesEnergy: chance() < 0.7 });
  }
  return Object.assign(tree, { rings, energy: 1 });
}

const randomPlant = (species, seed, chance, { steps = 100, rings = 1 + Math.floor(chance() * 6) } = {}) =>
  asPlant(randomTree(growth, species, seed, { steps }), chance, rings);

function wayDown(piece) {
  const way = [];
  for (let at = piece; at.parent !== null; at = at.parent) way.push(at);
  return way;
}

const needOf = ({ leaf, flower }, organ) => {
  if (organ.kind === 'flower') return flower.water;
  return leaf.water * (leaf.length_m * leaf.width_m) / (0.2 * 0.013) * (organ.makesEnergy ? 1 : 1 - leaf.photo_share);
};

/** Flow and pressure when exactly these pieces and organs drink, by walking from each of them to the ground. */
function slowWater({ species, rings }, pieces, organs, atBase) {
  const flow = new Map();
  const pass = (from, water) => wayDown(from).forEach((piece) => flow.set(piece, (flow.get(piece) ?? 0) + water));
  for (const piece of pieces) pass(piece, species.stem.water * piece.length_m);
  for (const organ of organs) pass(organ.piece, needOf(species, organ));
  const total = rings * species.root.water + species.stem.water * sum([...pieces].map(({ length_m }) => length_m)) +
    sum([...organs].map((organ) => needOf(species, organ)));
  const atCrown = atBase - total / (species.root.conductance * rings);
  const pressureAt = (piece) => atCrown -
    sum(wayDown(piece).map((each) => species.stem.resistance * each.length_m * (flow.get(each) ?? 0)));
  return { total, pressureAt };
}

const isPossible = (plant, pieces, organs, soil) => {
  const { total, pressureAt } = slowWater(plant, pieces, organs, Math.min(1, soil.wetness / 0.4));
  return total <= soil.share && [...pieces].every((piece) => pressureAt(piece) >= LEAST);
};

/** No number on any piece or organ may be NaN. */
function assertNoNaN(plant) {
  for (const each of [...plant.pieces, ...growth.organsOf(plant)]) {
    for (const [key, value] of Object.entries(each)) assert.ok(!Number.isNaN(value), `${key} is NaN`);
  }
}

test('pressure, flow and resistance equal a slow walk to the ground', () => {
  for (let seed = 0; seed < 200; seed++) {
    const chance = chanceFrom(growth, seed);
    const plant = randomPlant(growth.SPECIES[seed % 2], seed, chance);
    const { species, pieces, rings } = plant;
    const wetness = chance();
    // Any draws, so that far more than what could be served is solved too.
    for (const piece of pieces) piece.draw = chance() < 0.3 ? 0 : chance() * 0.02;
    const total = net.solvePressure(plant, net.atBase(wetness));
    near(total, sum(pieces.map(({ draw }) => draw)) + rings * species.root.water, 1e-9, 'total');
    for (const piece of pieces) {
      const above = (low) => sum(pieces.filter((each) => each === low || wayDown(each).includes(low))
        .map(({ draw }) => draw));
      const way = wayDown(piece);
      const atRoots = 1 / (species.root.conductance * rings);
      near(piece.pressure, Math.min(1, wetness / 0.4) - total * atRoots -
        sum(way.map((low) => species.stem.resistance * low.length_m * above(low))), 1e-9, 'pressure');
      near(piece.resistance, atRoots + sum(way.map(({ length_m }) => species.stem.resistance * length_m)), 1e-9,
        'resistance');
    }
  }
});

test('the ground gives full pressure from a wetness of 0.4', () => {
  assert.deepEqual([0, 0.2, 0.4, 1].map(net.atBase), [0, 0.5, 1, 1]);
});

test('with plenty all are served without asking for a rank', () => {
  for (let seed = 0; seed < 60; seed++) {
    const chance = chanceFrom(growth, seed);
    const plant = randomPlant(growth.SPECIES[seed % 2], seed, chance, { steps: 30, rings: 20 });
    const organs = growth.organsOf(plant);
    const { drunk, areRootsServed } = net.serveWater(plant, WET, () => assert.fail('asked for a rank'));
    assert.ok(areRootsServed && [...plant.pieces, ...organs].every(({ isServed }) => isServed));
    const slow = slowWater(plant, new Set(plant.pieces), new Set(organs), 1);
    near(drunk, slow.total, 1e-9, 'drunk');
    for (const piece of plant.pieces) near(piece.pressure, slow.pressureAt(piece), 1e-9, 'pressure');
  }
});

test('in a shortage water goes by rank, as far as ground and pressure allow', () => {
  const seen = { refused: 0, partly: 0, byShare: 0, byPressure: 0, barePieces: 0 };
  for (let seed = 0; seed < 400; seed++) {
    const chance = chanceFrom(growth, seed);
    const plant = randomPlant(growth.SPECIES[seed % 2], seed, chance, { steps: 20 + Math.floor(chance() * 150) });
    const organs = growth.organsOf(plant);
    const everything = slowWater(plant, new Set(plant.pieces), new Set(organs), 1).total;
    const byShare = seed % 4 < 2;
    const soil = byShare
      ? { wetness: 1, share: everything * chance() }
      : { wetness: 0.08 + 0.4 * chance(), share: seed % 8 < 6 ? 1e6 : everything * chance() };
    // Few different ranks, so that many are equal.
    const ranks = new Map(organs.map((organ) => [organ, Math.floor(chance() * 8) - 2]));
    const { drunk, areRootsServed } = net.serveWater(plant, soil, (organ) => ranks.get(organ));
    assertNoNaN(plant);
    const pieces = new Set(plant.pieces.filter(({ isServed }) => isServed));
    const served = new Set(organs.filter(({ isServed }) => isServed));
    assert.equal(pieces.has(plant.pieces[0]), areRootsServed);
    if (!areRootsServed) {
      assert.equal(isPossible(plant, new Set(), new Set(), soil) &&
        Math.min(1, soil.wetness / 0.4) - plant.species.root.water / plant.species.root.conductance >= LEAST, false);
      assert.deepEqual([drunk, pieces.size, served.size], [0, 0, 0]);
      continue;
    }

    assert.ok(drunk <= soil.share);
    const slow = slowWater(plant, pieces, served, Math.min(1, soil.wetness / 0.4));
    near(drunk, slow.total, 1e-9, 'drunk');
    for (const piece of plant.pieces) {
      near(piece.pressure, slow.pressureAt(piece), 1e-9, 'pressure');
      if (piece.isServed) assert.ok(piece.pressure >= LEAST);
      if (piece.isServed && piece.parent !== null) assert.ok(piece.parent.isServed);
      const carried = [piece.leaf, piece.flower].filter((organ) => organ?.isServed);
      near(piece.draw, (piece.isServed ? plant.species.stem.water * piece.length_m : 0) +
        sum(carried.map((organ) => needOf(plant.species, organ))), 1e-12, 'draw');
    }

    const withWay = (list) => new Set([plant.pieces[0], ...list.flatMap(({ piece }) => wayDown(piece))]);
    organs.forEach((organ, i) => {
      near(organ.need, needOf(plant.species, organ), 1e-15, 'need');
      if (organ.isServed) return void assert.ok(organ.piece.isServed);
      const before = organs.filter((other, k) => other.isServed &&
        (ranks.get(other) > ranks.get(organ) || (ranks.get(other) === ranks.get(organ) && k < i)));
      const tried = [...before, organ];
      assert.ok(!isPossible(plant, withWay(tried), new Set(tried), soil), 'an organ was passed over');
      seen.refused++;
    });
    for (const piece of plant.pieces) {
      if (piece.isServed || !piece.parent.isServed) continue;
      assert.ok(!isPossible(plant, new Set([...pieces, piece]), served, soil), 'a piece was passed over');
    }
    const needed = withWay([...served]);
    seen.barePieces += [...pieces].filter((piece) => !needed.has(piece)).length;
    if (served.size > 0 && served.size < organs.length) { seen.partly++; seen[byShare ? 'byShare' : 'byPressure']++; }
  }
  assert.ok(Object.values(seen).every((count) => count > 30), JSON.stringify(seen));
});

test('pressures at full need are those with every served leaf photosynthesising, and the plant stays as it was', () => {
  const seen = { lower: 0, unserved: 0, dry: 0 };
  for (let seed = 0; seed < 200; seed++) {
    const chance = chanceFrom(growth, seed);
    const plant = randomPlant(growth.SPECIES[seed % 2], seed, chance, { steps: 20 + Math.floor(chance() * 100) });
    const organs = growth.organsOf(plant);
    const soil = { wetness: 0.6 * chance(), share: 1e6 };
    const { areRootsServed } = net.serveWater(plant, soil, () => chance());
    const flowsOf = () =>
      plant.pieces.map(({ draw, flow, pressure, resistance }) => [draw, flow, pressure, resistance]);
    const before = flowsOf();
    const pressures = net.pressuresAtFullNeed(plant, net.atBase(soil.wetness));
    assert.deepEqual(flowsOf(), before);
    net.pressuresAtFullNeed(plant, 1);
    assert.deepEqual(flowsOf(), before, 'after a look at other ground');
    if (!areRootsServed) {
      for (const piece of plant.pieces) assert.equal(pressures.get(piece), net.atBase(soil.wetness));
      seen.dry++;
      continue;
    }
    const served = (list) => list.filter(({ isServed }) => isServed);
    const full = served(organs).map((organ) => ({ ...organ, makesEnergy: true }));
    const slow = slowWater(plant, served(plant.pieces), full, net.atBase(soil.wetness));
    for (const piece of plant.pieces) {
      near(pressures.get(piece), slow.pressureAt(piece), 1e-9, 'pressure');
      seen.lower += pressures.get(piece) < piece.pressure - 1e-6;
    }
    seen.unserved += full.length < organs.length;
  }
  assert.ok(Object.values(seen).every((count) => count > 10), JSON.stringify(seen));
});

test('a bare tip is served in a shortage that refuses an organ', () => {
  // Leaves on places 1 to 3 and a bare fourth piece; what lacks is more than the tip uses and less than a leaf does.
  const plant = asPlant(straightStem(growth, growth.GRASS, 4, { leaves: [1, 2, 3] }), () => 0.5, 3);
  const { drunk } = net.serveWater(plant, WET, () => 0);
  net.serveWater(plant, { wetness: 1, share: drunk - 0.0005 }, ({ piece }) => piece.place);
  assert.deepEqual(growth.organsOf(plant).map(({ isServed }) => isServed), [false, true, true]);
  assert.ok(plant.pieces.every(({ isServed }) => isServed));
});

test('equal ranks are served in the order of their pieces', () => {
  const plant = asPlant(straightStem(growth, growth.GRASS, 3, { leaves: [1, 2, 3] }), () => 0.5, 3);
  const { drunk } = net.serveWater(plant, WET, () => 0);
  net.serveWater(plant, { wetness: 1, share: drunk - 1e-6 }, () => 0);
  assert.deepEqual(growth.organsOf(plant).map(({ isServed }) => isServed), [true, true, false]);
});

test('without rings or on dry ground nothing is served or drunk', () => {
  for (const [rings, soil] of [[0, WET], [0, { wetness: 0, share: 0 }], [3, { wetness: 0, share: 1 }],
    [3, { wetness: 1, share: 0 }], [3, { wetness: 0.08, share: 1 }]]) {
    for (const species of growth.SPECIES) {
      const plant = randomPlant(species, 7, chanceFrom(growth, 7), { rings });
      const given = net.serveWater(plant, soil, () => 1);
      assert.deepEqual(given, { drunk: 0, areRootsServed: false });
      const organs = growth.organsOf(plant);
      assert.ok(organs.length > 0 && [...plant.pieces, ...organs].every(({ isServed }) => isServed === false));
      for (const { flow, pressure, draw, resistance } of plant.pieces) {
        assert.deepEqual([flow, draw, pressure], [0, 0, rings === 0 ? 0 : net.atBase(soil.wetness)]);
        assert.equal(resistance === Infinity, rings === 0);
      }
      const spent = net.spendEnergy(plant, 0.1);
      assert.equal(spent.income, 0);
      assertNoNaN(plant);
      assert.ok(Object.values(spent).every(Number.isFinite));
      if (rings === 0 || soil.wetness < 0.1) assert.equal(net.supplyWith(plant, soil, rings), 0);
    }
  }
});

/** Pressure at the top of an upright stem of `count` pieces with one organ there, by closed sums over its pieces. */
function topPressure({ stem, root }, count, need, rings) {
  const { water: w, resistance, length_m: long, tuft_length_m: short } = stem;
  const low = Math.min(count, stem.tuft_pieces), high = count - low;
  const triangle = (n) => n * (n + 1) / 2;
  const total = need + w * (low * short + high * long) + root.water * rings;
  const inTuft = resistance * short * (low * (need + w * high * long) + w * short * triangle(low));
  const above = resistance * long * (high * need + w * long * triangle(high));
  return 1 - total / (root.conductance * rings) - inTuft - above;
}

test('a stem with one organ at its top is served up to the length found by hand', () => {
  for (const species of growth.SPECIES) {
    for (const kind of ['leaves', 'flowers']) {
      for (const rings of [1, 4]) {
        const need = kind === 'flowers' ? species.flower.water : species.leaf.water * species.leaf.size;
        let byHand = 0;
        while (topPressure(species, byHand + 1, need, rings) >= LEAST) byHand++;
        assert.ok(byHand > species.stem.tuft_pieces + 3, `only ${byHand}`);
        for (const [more, expected] of [[-1, true], [0, true], [1, false], [9, false]]) {
          const count = byHand + more;
          const plant = asPlant(straightStem(growth, species, count, { [kind]: [count] }), () => 0.5, rings);
          net.serveWater(plant, WET, () => 1);
          assert.equal(growth.organsOf(plant)[0].isServed, expected, `${species.name}, ${kind}, ${count} pieces`);
        }
      }
    }
  }
});

test('the supply equals a slow recomputation and never falls with more rings', () => {
  for (let seed = 0; seed < 200; seed++) {
    const chance = chanceFrom(growth, seed);
    const plant = randomPlant(growth.SPECIES[seed % 2], seed, chance);
    const { species } = plant;
    net.serveWater(plant, { wetness: 0.2 + chance(), share: 1e6 }, () => chance());
    const organs = growth.organsOf(plant).filter(({ isServed }) => isServed);
    const pieces = plant.pieces.filter(({ isServed }) => isServed);
    const soil = { wetness: 0.15 + 0.5 * chance(), share: seed % 3 === 0 ? chance() * 0.3 : 1e6 };
    let last = 0;
    for (let rings = 1; rings < 10; rings++) {
      const supply = net.supplyWith(plant, soil, rings);
      const { conductance, water } = species.root;
      const flow = sum(organs.map((organ) => needOf(species, organ))) +
        species.stem.water * sum(pieces.map(({ length_m }) => length_m));
      const { pressureAt } = slowWater(plant, new Set(pieces), new Set(organs), 1);
      const room = Math.min(1, soil.wetness / 0.4) - LEAST - water / conductance;
      const factors = organs.map(({ piece }) =>
        room / (flow / (conductance * rings) + pressureAt(plant.pieces[0]) - pressureAt(piece)));
      const mean = sum(organs.map((organ, i) => needOf(species, organ) * factors[i])) /
        sum(organs.map((organ) => needOf(species, organ)));
      const expected = organs.length > 0 ? flow * mean : room * conductance * rings;
      near(supply, room > 0 ? Math.min(soil.share, expected + water * rings) : 0, 1e-9, 'supply');
      assert.ok(supply >= last, `${rings} rings give ${supply}, one less ${last}`);
      last = supply;
    }
  }
});

test('with one organ the supply is the flow at which its pressure reaches the limit', () => {
  for (const species of growth.SPECIES) {
    const plant = asPlant(straightStem(growth, species, 12, { flowers: [12] }), () => 0.5, 2);
    net.serveWater(plant, WET, () => 1);
    for (const rings of [1, 2, 3]) {
      const soil = { wetness: 0.3, share: 1e6 };
      const supply = net.supplyWith(plant, soil, rings);
      const factor = (supply - species.root.water * rings) / plant.pieces[0].flow;
      const pieces = plant.pieces.map((piece) => ({ ...piece, draw: piece.draw * factor }));
      const scaled = { ...plant, rings, pieces };
      scaled.pieces.forEach((piece, i) => { piece.parent = i === 0 ? null : scaled.pieces[i - 1]; });
      near(net.solvePressure(scaled, net.atBase(soil.wetness)), supply, 1e-12, 'flow');
      near(scaled.pieces.at(-1).pressure, LEAST, 1e-12, 'pressure');
    }
  }
});

test('a plant without flow is offered what its roots let through', () => {
  const plant = asPlant(growth.createTree(growth.STOCK, 1, 0), () => 0.5, 1);
  // Before its first turn nothing has been written on the plant.
  near(net.supplyWith(plant, WET, 2), 0.8 * growth.STOCK.root.conductance * 2, 1e-12, 'supply');
  assert.equal(net.supplyWith(plant, { wetness: 1, share: 0.01 }, 2), 0.01);
  assert.equal(net.supplyWith(plant, WET, 0), 0);
});

test('the energy books balance over random lives', () => {
  const seen = { full: 0, empty: 0, above: 0, between: 0 };
  for (let seed = 0; seed < 60; seed++) {
    const chance = chanceFrom(growth, seed);
    const plant = randomPlant(growth.SPECIES[seed % 2], seed, chance, { steps: 40 });
    const { species, pieces, rings } = plant;
    const length = sum(pieces.map(({ length_m }) => length_m));
    const organs = growth.organsOf(plant);
    const size = (species.leaf.length_m * species.leaf.width_m) / (0.2 * 0.013);
    const store = species.store.base + species.store.per_ring * rings + species.store.per_m * length;
    near(net.storeOf(plant), store, 1e-12, 'store');
    const upkeep = species.root.upkeep * rings + species.stem.upkeep * length +
      sum(organs.map(({ kind }) => (kind === 'leaf' ? species.leaf.upkeep * size : species.flower.upkeep)));
    near(net.upkeepOf(plant), upkeep, 1e-12, 'upkeep');
    for (let turn = 0; turn < 60; turn++) {
      if (turn % 20 === 0) plant.energy = [0, store * 1.2, store * chance()][(turn / 20 + seed) % 3];
      const sun = Math.floor(turn / 10) % 2 === 0 ? 0 : 6;
      for (const organ of organs) Object.assign(organ, { light: sun * chance(), isServed: chance() < 0.9 });
      const before = plant.energy;
      const dt = 0.05 + chance();
      const spent = net.spendEnergy(plant, dt);
      const income = sum(organs.map((organ) => (organ.kind === 'leaf' && organ.isServed && organ.makesEnergy
        ? species.leaf.income * size * organ.light * organ.health : 0)));
      near(spent.income, income, 1e-12, 'income');
      near(spent.made, income * dt, 1e-12, 'made');
      near(spent.paid, Math.min(before + income * dt, upkeep * dt), 1e-12, 'paid');
      near(plant.energy, before + spent.made - spent.lost - spent.paid, 1e-12, 'energy');
      near(spent.missed, 1 - spent.paid / (upkeep * dt), 1e-12, 'missed');
      assert.ok(plant.energy >= 0 && spent.lost >= 0 && plant.energy <= Math.max(store, before) + 1e-12);
      // Nothing is lost while there is room.
      if (spent.lost > 1e-12) near(plant.energy, Math.max(store, before), 1e-12, 'a store that lost energy');
      assert.ok(organs.every(({ missedEnergy }) => missedEnergy === spent.missed));
      const charge = Math.min(1, before / (0.25 * store));
      assert.ok(pieces.every((piece) => piece.charge === pieces[0].charge));
      near(pieces[0].charge, charge, 1e-12, 'charge');
      if (before > store) seen.above++;
      else if (spent.lost > 0) seen.full++;
      else if (spent.missed > 0) seen.empty++;
      else seen.between++;
    }
  }
  assert.ok(Object.values(seen).every((count) => count > 50), JSON.stringify(seen));
});

test('with a resistance the charge equals a slow walk, and organs cut off miss all', () => {
  const seen = { cutOff: 0, reached: 0 };
  for (let seed = 0; seed < 60; seed++) {
    const chance = chanceFrom(growth, seed);
    const resistance = 30 * chance();
    const species = growth.changeSpecies(growth.SPECIES[seed % 2], { stem: { energy_resistance: resistance } });
    const plant = randomPlant(species, seed, chance);
    const { pieces } = plant;
    const organs = growth.organsOf(plant);
    for (const organ of organs) organ.isServed = chance() < 0.5;
    plant.energy = net.storeOf(plant) * 0.4 * chance();
    const base = Math.min(1, plant.energy / (0.25 * net.storeOf(plant)));
    const { missed } = net.spendEnergy(plant, 0.2);
    const size = (species.leaf.length_m * species.leaf.width_m) / (0.2 * 0.013);
    const shortfall = (piece) => species.stem.upkeep * piece.length_m +
      (piece.leaf === null ? 0 : species.leaf.upkeep * size - (piece.leaf.isServed && piece.leaf.makesEnergy
        ? species.leaf.income * size * piece.leaf.light * piece.leaf.health : 0)) +
      (piece.flower === null ? 0 : species.flower.upkeep);
    const through = (low) => sum(pieces.filter((each) => wayDown(each).includes(low)).map(shortfall));
    for (const piece of pieces) {
      near(piece.charge, base - sum(wayDown(piece).map((low) => resistance * low.length_m * through(low))), 1e-9,
        'charge');
    }
    for (const { piece, missedEnergy } of organs) {
      assert.equal(missedEnergy, piece.charge < 0.05 ? 1 : missed);
      seen[piece.charge < 0.05 ? 'cutOff' : 'reached']++;
    }
  }
  assert.ok(Object.values(seen).every((count) => count > 30), JSON.stringify(seen));
});
