// What plants of the new growth engine lose by withering and on purpose, what comes back, and when they are dead.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { assertSameNumbers } = require('./helpers/same-numbers');
const {
  loadGrowth, near, createAround, optionsIn, handTree, straightStem, randomTree, chanceFrom,
} = require('./helpers/glade-growth-plants');

const PLACE = { x: 3, y: -4, rotation: 0.4, mmPerModelMetre: 1000 };
/** Long after every organ has its full size. */
const LATE = 1000;
const TURNS = [1 / 6, 1 / 60];
const WELL = { areRootsServed: true, missed: 0 };

const sum = (list, of) => list.reduce((total, each) => total + of(each), 0);

/** An Around in which every organ born at 0 has its full size. */
const lateAround = (lib, options) => createAround(lib, { time: LATE, place: PLACE, ...options });

const pricesAt = (species, energy, water, rate = 0.18) =>
  ({ energy: { value: energy, rate }, water: { value: water * species.leaf.income / species.leaf.water, rate } });
/** Water costs next to nothing, energy little. */
const cheap = (species) => pricesAt(species, 0.3, 0.02);
/** Water so dear that no leaf pays. */
const dry = (species) => pricesAt(species, 0.3, 3);

/** Makes a tree a well plant in the light map, with its light read. */
function plantOf(lib, tree, around, state = {}) {
  Object.assign(tree, { rings: 2, energy: 0, ringPaid: 0, rootHealth: 1, usual: cheap(tree.species), ...state });
  tree.shade = lib.createShade();
  for (const organ of lib.organsOf(tree)) lib.enterOrgan(tree, around, organ);
  lib.readLight(tree, around);
  for (const piece of tree.pieces) piece.isServed = true;
  for (const organ of lib.organsOf(tree)) Object.assign(organ, { isServed: true, missedEnergy: 0 });
  return tree;
}

const setServed = (lib, plant, isServed, missedEnergy = 0) => {
  for (const piece of plant.pieces) piece.isServed = isServed;
  for (const organ of lib.organsOf(plant)) Object.assign(organ, { isServed, missedEnergy });
};

const optionOn = (piece, net, action = 'leaf') =>
  ({ piece, action, cost: 1, left: 1, ratio: 1 + net, net, direction: null });

/** What lies in the things of a plant by the prices of its species. */
const investedIn = (lib, { species: { leaf, flower, stem, root }, pieces, rings, ringPaid }) =>
  sum(pieces, (piece) => piece.length_m * stem.cost + sum(Object.values(piece.paid), (paid) => paid) +
    (piece.leaf === null ? 0 : leaf.cost * leaf.size) + (piece.flower === null ? 0 : flower.cost)) + ringPaid +
  sum(Array.from({ length: rings }, (_, i) => (i + 1) ** root.cost_power), (each) => each * root.cost);

const hasOrgan = (organ) => organ.piece[organ.kind] === organ;

/** A map with the present organs of the plant only. */
function assertMapOf(lib, plant, around, label) {
  const fresh = lateAround(lib, { time: around.time, extinction: around.map.extinction });
  const twin = { species: plant.species, pieces: plant.pieces, shade: lib.createShade() };
  const organs = lib.organsOf(plant);
  const slots = organs.map(({ slot }) => slot);
  for (const organ of organs) {
    organ.slot = -1;
    lib.enterOrgan(twin, fresh, organ);
  }
  organs.forEach((organ, i) => { organ.slot = slots[i]; });
  assertSameNumbers(around.map.shade, fresh.map.shade, label);
}

/** Withers with roots that are served or not, whatever the organs get. */
const witherWith = (lib, plant, around, { areRootsServed, missed }, dt) => {
  plant.pieces[0].isServed = areRootsServed;
  return lib.wither(plant, around, missed, dt);
};

/** Judges the outer ring in this ground, where a ring less has `soilLess`. */
const dropRingIn = (lib, plant, soil, soilLess = soil) =>
  lib.dropRing(plant, lib.outlookOf(plant, { soil, soilMore: soil, soilLess }));

/** A plant with a random history, store, payments and roots. */
function randomPlant(lib, species, seed, around, chance) {
  const tree = randomTree(lib, species, seed, { steps: 20 + Math.floor(chance() * 60) });
  // Their births within 2 s, so that some organs still grow.
  for (const organ of lib.organsOf(tree)) organ.birth = around.time - 2 * chance();
  for (const piece of tree.pieces) {
    if (chance() < 0.3) piece.paid.stem = 0.1 * chance();
    if (piece.leaf === null && piece.flower === null && chance() < 0.3) {
      piece.paid[chance() < 0.5 ? 'flower' : 'leaf'] = 0.2 * chance();
    }
  }
  const plant = plantOf(lib, tree, around, { rings: 1 + Math.floor(chance() * 4), ringPaid: chance() });
  plant.energy = [0, chance(), 1, 1.5][seed % 4] * lib.storeOf(plant);
  return plant;
}

const randomPrices = (species, chance) => pricesAt(species, 0.3 + 2 * chance(), 0.02 + chance(), 0.1 + 0.3 * chance());

const randomOptions = ({ pieces }, chance) => pieces.filter(() => chance() < 0.3).flatMap((piece) =>
  [optionOn(piece, 3 * chance() - 1.5), optionOn(piece, 3 * chance() - 1.5, 'stem')]).concat(optionOn(null, 9, 'ring'));

// Withering

test('organs wither in the stated times at long and short turns, and water and energy add up', async () => {
  const lib = await loadGrowth();
  for (const species of lib.SPECIES) {
    const { wilt_water_s: water, wilt_energy_s: energy } = species.pace;
    for (const dt of TURNS) {
      for (const [isServed, missed, time] of [
        [false, 0, water], [true, 1, energy], [true, 0.5, 2 * energy], [false, 1, 1 / (1 / water + 1 / energy)],
      ]) {
        const around = lateAround(lib);
        const plant = plantOf(lib, straightStem(lib, species, 2, { leaves: [1], flowers: [2] }), around);
        const organs = lib.organsOf(plant);
        setServed(lib, plant, isServed, missed);
        const lostAt = organs.map(() => null);
        for (let turn = 1; turn * dt < 3 * time && lostAt.includes(null); turn++) {
          const before = lib.organsOf(plant).length;
          const { hasLost } = witherWith(lib, plant, around, WELL, dt);
          if (lib.organsOf(plant).length < before) assert.ok(hasLost);
          organs.forEach((organ, i) => { if (!hasOrgan(organ)) lostAt[i] ??= turn * dt; });
        }
        const label = `${species.name}, dt ${dt}, served ${isServed}, missed ${missed}`;
        for (const at of lostAt) near(at, time, label, dt + 1e-9);
      }
    }
  }
});

test('a bare stem withers from its tip down, each piece in its time, by water or energy', async () => {
  const lib = await loadGrowth();
  const { wilt_water_s: water, wilt_energy_s: energy } = lib.STOCK.pace;
  for (const dt of TURNS) {
    for (const [isServed, missed, time] of [[false, 0, water], [true, 1, energy]]) {
      const around = lateAround(lib);
      const plant = plantOf(lib, straightStem(lib, lib.STOCK, 3), around, { rings: 0 });
      setServed(lib, plant, isServed);
      const stem = plant.pieces.slice(1);
      let lastLoss = 0;
      for (let turn = 1; stem.length > 0; turn++) {
        assert.ok(turn * dt < 4 * time, 'it goes on for ever');
        if (!witherWith(lib, plant, around, { areRootsServed: false, missed }, dt).hasLost) continue;
        stem.pop();
        assert.deepEqual(plant.pieces.slice(1), stem);
        near(turn * dt - lastLoss, time, `piece ${stem.length + 1}, dt ${dt}`, 2 * dt + 1e-9);
        lastLoss = turn * dt;
      }
      const { hasLost } = witherWith(lib, plant, around, { areRootsServed: false, missed }, 100);
      assert.equal(hasLost, false, 'the crown stays');
    }
  }
});

test('the roots lose their rings one by one, down to none', async () => {
  const lib = await loadGrowth();
  const { root: { wilt_s: water }, pace: { wilt_energy_s: energy } } = lib.STOCK;
  for (const dt of TURNS) {
    for (const [areRootsServed, missed, time] of [[false, 0, water], [true, 1, energy]]) {
      const around = lateAround(lib);
      const plant = plantOf(lib, straightStem(lib, lib.STOCK, 0), around, { rings: 3 });
      const losses = [];
      for (let turn = 1; turn * dt < 4 * time; turn++) {
        const { rings } = plant;
        const { hasLost } = witherWith(lib, plant, around, { areRootsServed, missed }, dt);
        assert.equal(hasLost, plant.rings < rings);
        if (hasLost) {
          losses.push(turn * dt);
          assert.equal(plant.rootHealth, 1);
        }
      }
      assert.equal(plant.rings, 0);
      assert.equal(losses.length, 3);
      losses.forEach((at, i) => near(at, (i + 1) * time, `ring ${3 - i}`, (i + 1) * dt + 1e-9));
    }
  }
});

test('what is served again recovers by 0.1 per s up to 1, and a served plant loses nothing', async () => {
  const lib = await loadGrowth();
  for (const dt of TURNS) {
    const around = lateAround(lib);
    const plant = plantOf(lib, straightStem(lib, lib.GRASS, 3, { leaves: [1, 2] }), around);
    const all = [...lib.organsOf(plant), plant.pieces[3]];
    setServed(lib, plant, false);
    const turns = Math.round(0.5 / dt);
    for (let i = 0; i < turns; i++) witherWith(lib, plant, around, { areRootsServed: false, missed: 0 }, dt);
    const low = 1 - 0.5 / lib.GRASS.pace.wilt_water_s;
    for (const { health } of all) near(health, low, 'after the drought');
    assert.equal(plant.pieces[1].health, 1, 'what carries something stands');
    near(plant.rootHealth, 1 - 0.5 / lib.GRASS.root.wilt_s, 'roots after the drought');
    setServed(lib, plant, true);
    for (let i = 0; i < 2 * turns; i++) witherWith(lib, plant, around, WELL, dt);
    for (const { health } of all) near(health, low + 0.1, '1 s later');
    for (let i = 0; i < 20 / dt; i++) {
      assert.deepEqual(witherWith(lib, plant, around, WELL, dt), { hasLost: false, returned: 0, lost: [] });
    }
    for (const { health } of all) assert.equal(health, 1);
    assert.equal(plant.rootHealth, 1);
    assert.equal(plant.pieces.length, 4);
  }
});

test('a drought takes the organs first and then the pieces from the tips down', async () => {
  const lib = await loadGrowth();
  for (let seed = 1; seed <= 10; seed++) {
    const around = lateAround(lib);
    const plant = plantOf(lib, randomTree(lib, lib.SPECIES[seed % 2], seed), around);
    for (let turn = 0; plant.pieces.length > 1; turn++) {
      assert.ok(turn < 10_000, 'it goes on for ever');
      const before = plant.pieces;
      const carrying = new Set(before.filter(({ leaf, flower }) => leaf ?? flower));
      setServed(lib, plant, false);
      witherWith(lib, plant, around, { areRootsServed: false, missed: 0 }, 1 / 6);
      const left = new Set(plant.pieces);
      for (const piece of before) {
        if (left.has(piece)) assert.ok(piece.parent === null || left.has(piece.parent));
        else assert.ok(!carrying.has(piece) || (piece.leaf === null && piece.flower === null));
      }
    }
    assert.ok(around.map.shade.every((units) => units === 0));
  }
});

// Books

test('the store gains the stated share of what was lost, as far as there is room, and the map follows', async () => {
  const lib = await loadGrowth();
  const seen = { full: 0, part: 0, whole: 0, over: 0 };
  const lost = {};
  for (let seed = 1; seed <= 120; seed++) {
    const species = lib.SPECIES[seed >> 2 & 1];
    const chance = chanceFrom(lib, seed);
    const acts = {
      wither: (plant, around) => {
        for (const organ of lib.organsOf(plant)) organ.isServed = chance() < 0.8;
        // One thing at a time, as the room for what comes back changes with each.
        const organs = lib.organsOf(plant).filter(({ isServed }) => !isServed).slice(1);
        for (const organ of organs) organ.isServed = true;
        return witherWith(lib, plant, around, WELL, 10);
      },
      witherRing: (plant, around) => witherWith(lib, plant, around, { areRootsServed: false, missed: 0 }, 10),
      dropWorst: (plant, around) =>
        lib.dropWorst(plant, around, randomOptions(plant, chance), randomPrices(species, chance)),
      dropRing: (plant) => {
        lib.serveWater(plant, { wetness: 1, share: 1 }, () => 1);
        const soil = { wetness: 1, share: 1e-3 };
        return dropRingIn(lib, plant, soil);
      },
    };
    for (const [name, act] of Object.entries(acts)) {
      const around = lateAround(lib);
      const plant = randomPlant(lib, species, seed, around, chance);
      const before = { energy: plant.energy, invested: investedIn(lib, plant) };
      const { hasLost, returned } = act(plant, around);
      const label = `${name}, seed ${seed}`;
      const gone = before.invested - investedIn(lib, plant);
      assert.equal(hasLost, gone > 0, label);
      near(plant.energy, before.energy + returned, label);
      const room = Math.max(0, lib.storeOf(plant) - before.energy);
      near(returned, Math.min(room, species.mind.recover * gone), label);
      assertMapOf(lib, plant, around, label);
      if (!hasLost) continue;
      lost[name] = (lost[name] ?? 0) + 1;
      seen[before.energy > lib.storeOf(plant) ? 'over' : returned < 1e-12 ? 'full'
        : returned < species.mind.recover * gone - 1e-9 ? 'part' : 'whole']++;
    }
  }
  assert.equal(Object.keys(lost).length, 4, JSON.stringify(lost));
  assert.ok(seen.whole > 20 && seen.over > 20 && seen.part > 0, JSON.stringify(seen));
});

test('books hold too when many things wither in one turn', async () => {
  const lib = await loadGrowth();
  for (let seed = 1; seed <= 20; seed++) {
    const around = lateAround(lib);
    const plant = randomPlant(lib, lib.SPECIES[seed % 2], seed, around, chanceFrom(lib, seed));
    const { energy } = plant;
    const invested = investedIn(lib, plant);
    setServed(lib, plant, false);
    const { returned } = witherWith(lib, plant, around, { areRootsServed: false, missed: 1 }, 20);
    assert.equal(plant.pieces.length, 1);
    near(plant.energy, energy + returned, `seed ${seed}`);
    assert.ok(returned <= plant.species.mind.recover * (invested - investedIn(lib, plant)) + 1e-9);
    assert.ok(around.map.shade.every((units) => units === 0));
  }
});

// Dropping on purpose: one case for each rule

/** A plant by hand that decides at `prices`, and at `usual` if given. */
function decides(lib, species, axis, { usual = cheap(species), ...state } = {}, around = lateAround(lib)) {
  const plant = plantOf(lib, handTree(lib, species, axis), around, { usual, ...state });
  const drop = (options = [], prices = usual) => {
    lib.readLight(plant, around);
    return lib.dropWorst(plant, around, options, prices).hasLost;
  };
  return { plant, around, drop };
}

const LEAF = { leaf: true };

test('a side branch of negative worth does not count against its parent', async () => {
  const lib = await loadGrowth();
  // The leaf carries its own stem with little to spare; the bare branch costs far more than that.
  const bare = Array.from({ length: 12 }, () => ({ splay: 1 }));
  const { plant, drop } = decides(lib, lib.STOCK, [{ leaf: true, branch: bare }]);
  const [, stem] = plant.pieces;
  const branch = plant.pieces.slice(2);
  const { usual } = plant;
  const worth = lib.leafWorth(lib.STOCK, usual, stem.leaf.grownLight, 0) -
    lib.pieceBurden(lib.STOCK, usual, stem.length_m);
  const burden = sum(branch, ({ length_m: length }) => lib.pieceBurden(lib.STOCK, usual, length));
  assert.ok(worth > 0 && burden > worth, `${worth}, ${burden}`);
  while (branch.length > 0) {
    assert.equal(drop(), true);
    branch.pop();
    assert.deepEqual(plant.pieces.slice(1), [stem, ...branch], 'the branch goes from its tip down');
  }
  assert.equal(drop(), false);
  assert.ok(stem.leaf !== null);
});

test('a side branch that pays keeps the piece that carries it', async () => {
  const lib = await loadGrowth();
  for (const leaf of [true, false]) {
    const { drop } = decides(lib, lib.STOCK, [{ branch: [{ splay: 0.3, leaf }] }]);
    assert.equal(drop(), !leaf);
  }
});

test('a bare stem stays while an option on it pays, and else goes from its tip down, one piece per turn', async () => {
  const lib = await loadGrowth();
  for (const species of lib.SPECIES) {
    const { plant, drop } = decides(lib, species, Array.from({ length: 9 }, () => ({})));
    const stem = [...plant.pieces];
    const tip = stem.at(-1);
    const enough = sum(stem, (piece) => lib.pieceBurden(species, plant.usual, piece.length_m) +
      species.mind.recover * species.stem.cost * piece.length_m * plant.usual.energy.value) + 0.01;
    assert.equal(drop([optionOn(tip, enough, 'stem'), optionOn(tip, -5), optionOn(null, 100, 'ring')]), false);
    // An option half way up holds what is below it.
    const middle = stem[5];
    for (let count = stem.length; count > 6; count--) {
      assert.equal(drop([optionOn(middle, enough)]), true);
      assert.deepEqual(plant.pieces, stem.slice(0, count - 1));
    }
    assert.equal(drop([optionOn(middle, enough)]), false);
    for (let count = 6; count > 1; count--) {
      assert.equal(drop([optionOn(middle, -enough), optionOn(null, 100, 'ring')]), true);
      assert.deepEqual(plant.pieces, stem.slice(0, count - 1));
    }
    assert.equal(drop(), false, 'the crown stays');
  }
});

test('more options are asked for only before a drop, once, and what they make worth keeping stays', async () => {
  const lib = await loadGrowth();
  const prepare = (axis) => {
    const { plant, around } = decides(lib, lib.STOCK, axis);
    let asked = 0;
    const drop = (...found) => lib.dropWorst(plant, around, [], plant.usual, () => {
      asked++;
      return found;
    }).hasLost;
    return { plant, drop, asked: () => asked };
  };

  const well = prepare([LEAF]);
  assert.equal(well.drop(), false);
  assert.equal(well.asked(), 0);

  // A stem with a side branch, both bare: two tips to go.
  const bare = [{ branch: [{ splay: 0.3 }] }, {}];
  const without = prepare(bare);
  const all = [...without.plant.pieces];
  assert.equal(without.drop(), true);
  assert.equal(without.asked(), 1);
  const first = all.findIndex((piece) => !without.plant.pieces.includes(piece));

  const held = prepare(bare);
  const pieces = [...held.plant.pieces];
  assert.equal(held.drop(optionOn(pieces[first], 100)), true);
  assert.equal(held.asked(), 1);
  assert.ok(held.plant.pieces.includes(pieces[first]), 'what an option found later holds stays');

  const kept = prepare(bare);
  assert.equal(kept.drop(...kept.plant.pieces.slice(1).map((piece) => optionOn(piece, 100))), false);
  assert.equal(kept.asked(), 1);
  assert.equal(kept.plant.pieces.length, all.length);
});

test('a leaf that still grows is judged full grown', async () => {
  const lib = await loadGrowth();
  const around = lateAround(lib, { time: 0.05 });
  const { plant, drop } = decides(lib, lib.STOCK, [LEAF], {}, around);
  const { leaf } = plant.pieces[1];
  assert.ok(lib.leafWorth(lib.STOCK, plant.usual, leaf.light, 0) < 0, 'by what it catches now it would go');
  assert.equal(drop(), false);
});

test('what pays at the usual prices or at those of the moment stays; what pays at neither goes', async () => {
  const lib = await loadGrowth();
  for (const axis of [[LEAF], [LEAF, LEAF], [LEAF, LEAF, { flower: true }]]) {
    for (const [usual, now, isLost] of [
      [cheap, dry, false], [dry, cheap, false], [cheap, cheap, false], [dry, dry, true],
    ]) {
      const { plant, drop } = decides(lib, lib.STOCK, axis, { usual: usual(lib.STOCK) });
      assert.equal(drop([], now(lib.STOCK)), isLost, `${axis.length} pieces, ${usual.name}, ${now.name}`);
      assert.equal(plant.pieces.length === axis.length + 1 && lib.organsOf(plant).length === axis.length, !isLost);
    }
  }
});

test('the light a leaf takes from the plant\'s others counts', async () => {
  const lib = await loadGrowth();
  // Upper leaves right above lower ones, in a light map that shades strongly.
  const around = lateAround(lib, { extinction: 6 });
  const axis = Array.from({ length: 6 }, (_, i) => ({ leaf: true, turn: -i * Math.PI * (3 - Math.sqrt(5)) }));
  const { plant } = decides(lib, lib.STOCK, axis, {}, around);
  const own = (organ, taken) => lib.leafWorth(lib.STOCK, plant.usual, organ.grownLight - taken, 0) -
    lib.STOCK.mind.recover * lib.STOCK.leaf.size * plant.usual.energy.value;
  const leaves = lib.organsOf(plant);
  const paysAlone = leaves.filter((leaf) => own(leaf, 0) > 0 && own(leaf, lib.takenByGrown(plant, around, leaf)) < 0);
  assert.ok(paysAlone.length > 0, 'no leaf takes more than it is worth; change the case');
  // Keep the pieces, so that only leaves can go.
  const options = plant.pieces.slice(1).map((piece) => optionOn(piece, 100));
  // Of equal ones the uppermost.
  const worst = leaves.reduce((a, b) =>
    (own(b, lib.takenByGrown(plant, around, b)) <= own(a, lib.takenByGrown(plant, around, a)) ? b : a));
  assert.equal(lib.dropWorst(plant, around, options, plant.usual).hasLost, true);
  assert.equal(hasOrgan(worst), false);
  assert.equal(lib.organsOf(plant).length, 5);
});

test('what comes back counts against keeping a thing', async () => {
  const lib = await loadGrowth();
  // At this light the leaf just pays; what its cost would bring back is worth more.
  const { plant, around } = decides(lib, lib.STOCK, [LEAF]);
  const { leaf } = plant.pieces[1];
  const options = [optionOn(plant.pieces[1], 100)];
  const back = lib.STOCK.mind.recover * lib.STOCK.leaf.size * plant.usual.energy.value;
  const worthAt = (light) => lib.leafWorth(lib.STOCK, plant.usual, light, 0);
  const lightFor = (worth) => {
    let low = 0;
    let high = 1;
    for (let i = 0; i < 60; i++) {
      const middle = (low + high) / 2;
      if (worthAt(middle) < worth) low = middle;
      else high = middle;
    }
    return high;
  };
  leaf.grownLight = lightFor(1.1 * back);
  assert.equal(lib.dropWorst(plant, around, options, plant.usual).hasLost, false);
  leaf.grownLight = lightFor(0.9 * back);
  assert.ok(worthAt(leaf.grownLight) > 0);
  assert.equal(lib.dropWorst(plant, around, options, plant.usual).hasLost, true);
});

test('a flower is judged by the need for it beside the others, built or begun', async () => {
  const lib = await loadGrowth();
  const axis = (flowers) => [LEAF, LEAF, LEAF, ...Array.from({ length: 8 }, (_, i) => ({ flower: i < flowers }))];
  const hold = (plant) => plant.pieces.map((piece) => optionOn(piece, 100));
  const keeps = (flowers, begun) => {
    const { plant, drop } = decides(lib, lib.STOCK, axis(flowers));
    for (const piece of plant.pieces.slice(-begun || Infinity)) piece.paid.flower = 0.01;
    return !drop(hold(plant));
  };
  assert.equal(keeps(1, 0), true);
  const most = [1, 2, 3, 4, 5, 6, 7].findLast((count) => keeps(count, 0));
  assert.ok(most < 7, 'the wish is never met; change the case');
  assert.equal(keeps(most + 1, 0), false);
  assert.equal(keeps(most, 1), false, 'one begun counts as one built');
});

/**
 * Light of an organ full grown and what it takes from the plant's leaves, by taking it out and putting it in full
 * grown. The plant is as before afterwards.
 */
function measure(lib, plant, around, organ) {
  const { piece, kind } = organ;
  const others = lib.organsOf(plant).filter((each) => each !== organ && each.kind === 'leaf');
  const caught = () => {
    lib.readLight(plant, around);
    return sum(others, ({ light }) => light);
  };
  lib.leaveOrgan(plant, around, organ);
  piece[kind] = null;
  const without = caught();
  piece[kind] = organ;
  lib.enterOrgan(plant, { ...around, time: organ.birth + LATE }, organ);
  const beside = caught();
  const { light } = organ;
  lib.leaveOrgan(plant, around, organ);
  lib.enterOrgan(plant, around, organ);
  lib.readLight(plant, around);
  return { light, taken: without - beside };
}

/** Everything that could be dropped with its value, by recursion and without the module's help. */
function slowValues(lib, plant, around, options, prices) {
  const { species, pieces, usual } = plant;
  const { leaf, flower, stem, mind } = species;
  const best = (at) => Math.max(at(usual), at(prices));
  const leaves = pieces.filter((piece) => piece.leaf).length;
  const flowers = pieces.filter((piece) => piece.flower || piece.paid.flower > 0).length;
  const need = lib.seedNeed(species, leaves * leaf.size, flowers - 1);
  const values = [];
  const visit = (piece) => {
    let value = Math.max(0, ...options.filter((option) => option.piece === piece).map(({ net }) => net));
    for (const kid of piece.kids) value += Math.max(0, visit(kid));
    for (const organ of [piece.leaf, piece.flower]) {
      if (organ === null) continue;
      const { light, taken } = measure(lib, plant, around, organ);
      const own = best((at) => (organ === piece.leaf
        ? lib.leafWorth(species, at, light - taken, 0) - mind.recover * leaf.cost * leaf.size * at.energy.value
        : lib.flowerWorth(species, at, { need, light, taken, delay: 0 }) -
          mind.recover * flower.cost * at.energy.value));
      values.push({ thing: organ, value: own });
      value += Math.max(0, own);
    }
    const invested = stem.cost * piece.length_m + sum(Object.values(piece.paid), (paid) => paid);
    value += best((at) => -lib.pieceBurden(species, at, piece.length_m) - mind.recover * invested * at.energy.value);
    if (piece.parent !== null) values.push({ thing: piece, value });
    return value;
  };
  visit(pieces[0]);
  return values;
}

test('on random plants the worst thing is dropped, one per turn, until all that is left pays', async () => {
  const lib = await loadGrowth();
  const dropped = { leaf: 0, flower: 0, piece: 0, growing: 0 };
  for (let seed = 1; seed <= 60; seed++) {
    const species = lib.SPECIES[seed % 2];
    const chance = chanceFrom(lib, 1000 + seed);
    const around = lateAround(lib, { extinction: 1 + 4 * chance() });
    const plant = randomPlant(lib, species, seed, around, chance);
    plant.usual = randomPrices(species, chance);
    const prices = randomPrices(species, chance);
    const options = randomOptions(plant, chance);
    const most = plant.pieces.length + lib.organsOf(plant).length;
    for (let turn = 0; ; turn++) {
      assert.ok(turn <= most, 'it goes on for ever');
      const values = slowValues(lib, plant, around, options, prices);
      const worst = Math.min(...values.map(({ value }) => value));
      const before = new Set([...plant.pieces, ...lib.organsOf(plant)]);
      const { hasLost } = lib.dropWorst(plant, around, options, prices);
      if (Math.abs(worst + 1e-6) > 1e-8) assert.equal(hasLost, worst < -1e-6, `seed ${seed}, turn ${turn}: ${worst}`);
      if (!hasLost) break;
      const after = new Set([...plant.pieces, ...lib.organsOf(plant)]);
      const gone = [...before].filter((thing) => !after.has(thing));
      // A piece goes with all it carries: the thing dropped is the one whose piece or parent stays.
      const [top, ...rest] = gone.filter((thing) => after.has(thing.kind ? thing.piece : thing.parent));
      assert.equal(rest.length, 0);
      near(values.find(({ thing }) => thing === top).value, worst, `seed ${seed}, turn ${turn}`);
      if (top.kind && plant.shade.growing.size > 0) dropped.growing++;
      dropped[top.kind ?? 'piece']++;
      lib.readLight(plant, around);
    }
    assert.equal(lib.dropWorst(plant, around, options, prices).hasLost, false);
    assertMapOf(lib, plant, around, `seed ${seed}`);
  }
  for (const [what, count] of Object.entries(dropped)) assert.ok(count > 5, `${what}: ${count}`);
});

// Rings

const serveAll = (lib, plant, soil) => lib.serveWater(plant, soil, () => 1);

test('a ring goes when a smaller root gets the same water and stays when it pays; the last never goes', async () => {
  const lib = await loadGrowth();
  const around = lateAround(lib);
  const wet = { wetness: 1, share: 100 };
  const axis = () => straightStem(lib, lib.STOCK, 4, { leaves: [1, 2, 3, 4] });
  const scarceWater = pricesAt(lib.STOCK, 0.3, 1);

  const limited = plantOf(lib, axis(), around, { rings: 4, usual: scarceWater });
  serveAll(lib, limited, wet);
  const share = { wetness: 1, share: lib.supplyWith(limited, wet, 1) / 2 };
  for (const rings of [3, 2, 1]) {
    assert.equal(dropRingIn(lib, limited, share).hasLost, true);
    assert.equal(limited.rings, rings);
  }
  assert.deepEqual(dropRingIn(lib, limited, share), { hasLost: false, returned: 0, lost: [] });

  // Even where its water is worth nothing.
  limited.usual = pricesAt(lib.STOCK, 1, 0);
  assert.equal(dropRingIn(lib, limited, wet).hasLost, false);

  const free = plantOf(lib, axis(), lateAround(lib), { rings: 4, usual: scarceWater });
  serveAll(lib, free, wet);
  assert.equal(dropRingIn(lib, free, wet).hasLost, false);
  free.usual = pricesAt(lib.STOCK, 1, 0);
  assert.equal(dropRingIn(lib, free, wet).hasLost, true, 'water that is worth nothing');
});

test('no ring is dropped for want of water while the roots are not served; withering takes it', async () => {
  const lib = await loadGrowth();
  const { root } = lib.STOCK;
  // Dry ground, and ground that holds less than the roots themselves take.
  for (const soil of [{ wetness: 0, share: 100 }, { wetness: 1, share: root.water }]) {
    const around = lateAround(lib);
    const plant = plantOf(lib, straightStem(lib, lib.STOCK, 2, { leaves: [1, 2] }), around, { rings: 3 });
    serveAll(lib, plant, soil);
    assert.equal(plant.pieces[0].isServed, false);
    assert.deepEqual(dropRingIn(lib, plant, soil), { hasLost: false, returned: 0, lost: [] });
    assert.equal(plant.rings, 3);
    assert.equal(witherWith(lib, plant, around, { areRootsServed: false, missed: 0 }, root.wilt_s).hasLost, true);
    assert.equal(plant.rings, 2);
  }
});

test('the harm of a dropped ring goes with it', async () => {
  const lib = await loadGrowth();
  const plant = plantOf(lib, straightStem(lib, lib.STOCK, 2, { leaves: [1, 2] }), lateAround(lib),
    { rings: 3, rootHealth: 0.5, usual: pricesAt(lib.STOCK, 1, 0) });
  const wet = { wetness: 1, share: 100 };
  serveAll(lib, plant, wet);
  assert.equal(dropRingIn(lib, plant, wet).hasLost, true);
  assert.equal(plant.rootHealth, 1);
});

test('a ring is judged at the usual prices, not at those of the moment', async () => {
  const lib = await loadGrowth();
  const worthless = pricesAt(lib.STOCK, 1, 0);
  const dear = pricesAt(lib.STOCK, 0.3, 1);
  const wet = { wetness: 1, share: 100 };
  for (const [usual, prices, isLost] of [[dear, worthless, false], [worthless, dear, true]]) {
    const plant = plantOf(lib, straightStem(lib, lib.STOCK, 2, { leaves: [1, 2] }), lateAround(lib),
      { usual, prices });
    serveAll(lib, plant, wet);
    assert.equal(dropRingIn(lib, plant, wet).hasLost, isLost);
  }
});

test('building a ring and dropping it never both pay at equal prices', async () => {
  const lib = await loadGrowth();
  const chance = chanceFrom(lib, 5);
  const seen = { build: 0, drop: 0 };
  for (let i = 0; i < 10000; i++) {
    const base = lib.SPECIES[i % 2];
    const times = (value, most) => value * (0.05 + most * chance());
    const species = lib.changeSpecies(base, {
      root: {
        conductance: times(base.root.conductance, 3), cost: times(base.root.cost, 1), cost_power: 3 * chance(),
        water: times(base.root.water, 3), upkeep: times(base.root.upkeep, 3),
      },
      stem: { resistance: times(base.stem.resistance, 3) },
    });
    const plant = randomTree(lib, species, 1 + i % 200, { steps: 10 + Math.floor(40 * chance()) });
    const rings = 1 + Math.floor(5 * chance());
    Object.assign(plant, { energy: 0, ringPaid: 0, usual: randomPrices(species, chance) });
    for (const organ of lib.organsOf(plant)) organ.makesEnergy = true;
    const [wetness, most, power] = [0.1 + 0.9 * chance(), 0.02 + 0.3 * chance() ** 2, chance()];
    const soilFor = (count) => ({ wetness, share: most * count ** power });
    const rank = new Map(lib.organsOf(plant).map((organ) => [organ, chance()]));
    const serve = (count) => {
      plant.rings = count;
      lib.serveWater(plant, soilFor(count), (organ) => rank.get(organ));
      return lib.organsOf(plant).map(({ isServed }) => isServed).join();
    };

    const around = lateAround(lib);
    plant.shade = lib.createShade();
    for (const organ of lib.organsOf(plant)) lib.enterOrgan(plant, around, organ);
    lib.readLight(plant, around);
    Object.assign(around, { soil: soilFor(rings), soilMore: soilFor(rings + 1), soilLess: soilFor(rings - 1) });

    const served = serve(rings);
    const supplyOf = (count) => lib.supplyWith(plant, { ...soilFor(count), wetness: 0.75 * wetness }, count);
    const fullOf = (count) => lib.supplyWith(plant, { ...soilFor(count), wetness: 1 }, count);
    const more = Math.min(supplyOf(rings + 1) - supplyOf(rings), fullOf(rings + 1) - fullOf(rings));
    // Nearly paid for, which is when building pays most easily.
    const cost = lib.ringCost(species, rings + 1);
    const left = 0.01 * cost;
    const builds = lib.ringWorth(species, plant.usual, more, species.pace.ring_s) > left * plant.usual.energy.value;
    plant.ringPaid = cost - left;
    assert.equal(optionsIn(lib, plant, around, plant.usual).at(-1).net > 0, builds, `case ${i}: the plan`);
    plant.ringPaid = 0;
    // What is measured is the way to the organs that drink, so the two compare only while the same ones do.
    if (serve(rings + 1) !== served) continue;
    const { hasLost } = dropRingIn(lib, plant, soilFor(rings + 1), soilFor(rings));
    assert.ok(!(builds && hasLost), `case ${i}`);
    seen.build += builds;
    seen.drop += hasLost;
  }
  assert.ok(seen.build > 300 && seen.drop > 300, JSON.stringify(seen));
});

// Death

test('a bare plant lives while it has a ring and its store covers what is left to pay for a leaf', async () => {
  const lib = await loadGrowth();
  for (const species of lib.SPECIES) {
    const leaf = species.leaf.cost * species.leaf.size;
    const perMetre = species.stem.cost;
    const bare = (count) => plantOf(lib, straightStem(lib, species, count), lateAround(lib));
    const limit = (plant, needed, label) => {
      plant.energy = needed + 1e-9;
      assert.equal(lib.isDead(plant), false, `${species.name}, ${label}: lives`);
      plant.energy = needed - 1e-9;
      assert.equal(lib.isDead(plant), true, `${species.name}, ${label}: dies`);
    };
    limit(bare(3), leaf, 'an empty piece');
    const begun = bare(3);
    begun.pieces[2].paid.leaf = leaf / 4;
    limit(begun, leaf * 3 / 4, 'a leaf begun');
    const first = perMetre * lib.pieceFrom(species, bare(0).pieces[0], { azimuth: 0, splay: 0 }, 'stem', 0).length_m;
    limit(bare(0), first + leaf, 'the crown alone');
    const sprout = bare(0);
    sprout.pieces[0].paid.stem = first / 2;
    limit(sprout, first / 2 + leaf, 'a first piece begun');
    const closed = bare(1);
    closed.pieces[1].paid.flower = 0.01;
    limit(closed, first + leaf, 'the only piece closed by a flower begun');

    const rootless = bare(3);
    Object.assign(rootless, { rings: 0, energy: 100 });
    assert.equal(lib.isDead(rootless), true, 'no ring');
    for (const organ of ['leaf', 'flower']) {
      const plant = plantOf(lib, handTree(lib, species, [{ [organ]: true }]), lateAround(lib), { rings: 0 });
      assert.equal(lib.isDead(plant), false, `a living ${organ}`);
    }
  }
});

test('the rules decide where a bare plant could get a leaf', async () => {
  const lib = await loadGrowth();
  const under = (rules) => lib.changeSpecies(lib.GRASS, { rules });
  const leaf = lib.GRASS.leaf.cost * lib.GRASS.leaf.size;
  const piece = lib.GRASS.stem.cost * lib.GRASS.stem.length_m;
  const isDeadWith = (species, count, energy) =>
    lib.isDead(plantOf(lib, straightStem(lib, species, count), lateAround(lib), { energy }));
  const check = (species, count, needed, label) => {
    assert.equal(isDeadWith(species, count, needed + 1e-9), false, label);
    assert.equal(isDeadWith(species, count, needed - 1e-9), true, label);
  };
  check(under({ leaf: { main: { from: 3 } } }), 1, 2 * piece + leaf, 'two pieces up');
  check(under({ leaf: { main: null } }), 3, piece + leaf, 'on a branch only');
  check(under({ leaf: { main: null, side: { from: 2 } } }), 3, 2 * piece + leaf, 'on the second piece of a branch');
  assert.equal(isDeadWith(under({ leaf: { main: null, side: null } }), 3, 1000), true, 'nowhere');
  const endsBelow = under({ leaf: { main: { from: 3 } }, stem: { main: { from: 1, to: 2 } }, branch: { main: null } });
  assert.equal(isDeadWith(endsBelow, 2, 1000), true, 'the stem ends below it');
  const lateSides = under({ leaf: { main: null }, stem: { side: { from: 2 } } });
  assert.equal(isDeadWith(lateSides, 3, 1000), true, 'no branch may begin');
});

test('a dead plant leaves the light map and has no rings', async () => {
  const lib = await loadGrowth();
  for (let seed = 1; seed <= 10; seed++) {
    const around = lateAround(lib);
    const plant = randomPlant(lib, lib.SPECIES[seed % 2], seed, around, chanceFrom(lib, seed));
    const { energy } = plant;
    lib.die(plant, around);
    assert.ok(around.map.shade.every((units) => units === 0));
    assert.deepEqual([plant.rings, plant.energy, lib.isDead(plant)], [0, energy, true]);
  }
});
