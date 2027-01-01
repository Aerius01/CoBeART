// How plants choose among what pays, pay for it and build it, by single turns and over whole lives.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadGrowth, optionsIn, handTree, chanceFrom } = require('./helpers/glade-growth-plants');

const GLADE = '../public/worlds/glade';
const ARENA = { x: [-250, 250], y: [-250, 250] };
const TURN_S = 1 / 6;
const WET = { wetness: 1, share: 100 };
const CHEAP = { energy: { value: 0.5, rate: 0.2 }, water: { value: 2, rate: 0.2 } };

const near = (actual, expected, label, slack = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= slack, `${label}: ${actual} is not ${expected}`);

async function load() {
  const [growth, ...modules] = await Promise.all([loadGrowth(),
    ...['growth/shade', 'growth/network', 'growth/worth', 'growth/outlook', 'growth/plan', 'growth/choice',
      'engine/light']
      .map((file) => import(`${GLADE}/${file}.mjs`))]);
  return Object.assign({}, growth, ...modules);
}

function createAround(lib, time = 0) {
  const map = lib.createLightMap(ARENA, 1);
  return {
    map, own: lib.createOwnIndex(map), place: { x: 2, y: 5, rotation: 1, mmPerModelMetre: 1000 }, time,
    soil: WET, soilMore: WET, soilLess: WET,
  };
}

function plantOf(lib, tree, around, { rings = 2, energy = 1 } = {}) {
  const plant = Object.assign(tree, { rings, energy, ringPaid: 0, shade: lib.createShade() });
  for (const organ of lib.organsOf(plant)) {
    organ.makesEnergy = true;
    lib.enterOrgan(plant, around, organ);
  }
  prepare(lib, plant, around);
  return plant;
}

function prepare(lib, plant, around) {
  lib.growShade(plant, around);
  lib.readLight(plant, around);
  lib.serveWater(plant, around.soil, () => 1);
}

const optionWith = (ratio, rest = {}) =>
  ({ piece: null, action: 'ring', cost: 1, left: 1, ratio, net: ratio - 1, direction: null, ...rest });

/** Energy paid towards all that is not built yet. */
const paidOf = ({ pieces, ringPaid }) =>
  pieces.reduce((sum, { paid }) => sum + Object.values(paid).reduce((a, b) => a + b, 0), ringPaid);

test('options are drawn by their weights', async () => {
  const lib = await load();
  const chance = chanceFrom(lib, 5);
  const count = 100000;
  for (const ratios of [[2, 3, 5], [1.01, 1.5, 1.5, 1.2], [1.0001, 40], [7]]) {
    for (const choice of [0, 1, 6, 10, 100]) {
      const paying = ratios.map((ratio) => optionWith(ratio));
      const best = Math.max(...ratios);
      const weights = ratios.map((ratio) => Math.exp(choice * ((ratio - 1) / (best - 1) - 1)));
      const whole = weights.reduce((a, b) => a + b, 0);
      const drawn = new Map(paying.map((option) => [option, 0]));
      for (let i = 0; i < count; i++) {
        const option = lib.drawOption(paying, choice, chance);
        drawn.set(option, drawn.get(option) + 1);
      }
      paying.forEach((option, i) => {
        const share = choice === 0 ? 1 / ratios.length : weights[i] / whole;
        near(drawn.get(option) / count, share, `choice ${choice}, ratios ${ratios}, ${i}`, 0.01);
      });
    }
  }
});

test('at the strictest choice the best wins without chance, also against a near tie', async () => {
  const lib = await load();
  const noChance = () => assert.fail('asked for chance');
  const paying = [2, 2 + 1e-12, 2 - 1e-12, 1.5].map((ratio) => optionWith(ratio));
  for (let turn = 0; turn < 4; turn++) {
    const order = [...paying.slice(turn), ...paying.slice(0, turn)];
    assert.equal(lib.drawOption(order, lib.STRICTEST_CHOICE, noChance), paying[1]);
  }
  const withChoice = (choice) => lib.changeSpecies(lib.STOCK, { mind: { choice } });
  assert.equal(withChoice(lib.STRICTEST_CHOICE).mind.choice, lib.STRICTEST_CHOICE);
  assert.throws(() => withChoice(lib.STRICTEST_CHOICE + 1), /mind\.choice/);
});

/** All that a turn could change, without the light map. */
const stateOf = (plant) => structuredClone({ ...plant, species: null });

test('where nothing pays, or nothing is held, nothing changes', async () => {
  const lib = await load();
  for (const species of lib.SPECIES) {
    const around = createAround(lib);
    const plant = plantOf(lib, handTree(lib, species, [{ leaf: true }, {}]), around);
    const options = optionsIn(lib, plant, around, CHEAP);
    assert.ok(options.some(({ ratio }) => ratio > 1));
    const poor = options.map((option) => ({ ...option, ratio: Math.min(1, option.ratio) }));
    const before = stateOf(plant);
    const { changes } = around.map;
    assert.deepEqual(lib.invest(plant, around, poor, TURN_S), { spent: 0, isActive: false });
    assert.deepEqual(stateOf(plant), before);
    plant.energy = 0;
    assert.deepEqual(lib.invest(plant, around, options, TURN_S), { spent: 0, isActive: true });
    assert.deepEqual(stateOf(plant), { ...before, energy: 0 });
    assert.equal(around.map.changes, changes);
  }
});

test('a bare plant pays for the nearest leaf alone, or else for the nearest stem piece or branch', async () => {
  const lib = await load();
  for (const species of lib.SPECIES) {
    const around = createAround(lib);
    const spread = (axis, energy) => {
      const plant = plantOf(lib, handTree(lib, species, axis), around, { energy });
      const [, low, middle, top] = plant.pieces;
      const towards = { azimuth: 0, splay: 0, turn: 0, jitter: 0 };
      const growth = { cost: 0.5, direction: towards };
      for (const piece of plant.pieces) piece.directions = {};
      const options = [
        optionWith(9), optionWith(8, { piece: low, action: 'leaf', left: 0.9 }),
        optionWith(2, { piece: middle, action: 'leaf', left: 0.6 }),
        optionWith(1, { piece: top, action: 'leaf', left: 0.1 }),
        optionWith(7, { piece: low, action: 'branch', left: 0.4, ...growth }),
        optionWith(3, { piece: top, action: 'stem', left: 0.3, ...growth }),
      ];
      const payFor = (list) => {
        const before = plant.pieces.map(({ paid }) => ({ ...paid }));
        const ring = plant.ringPaid;
        lib.invest(plant, around, list, 0.01);
        const paid = plant.pieces.flatMap((piece, i) => Object.keys(piece.paid)
          .filter((action) => piece.paid[action] > before[i][action]).map((action) => `${action} ${i}`));
        return [...paid, ...(plant.ringPaid > ring ? ['ring'] : [])];
      };
      return { options, payFor };
    };
    const bare = spread([{}, {}, {}], 1);
    assert.deepEqual(bare.payFor(bare.options), ['leaf 2']);
    const withoutLeaf = bare.options.filter(({ action }) => action !== 'leaf');
    assert.deepEqual(bare.payFor(withoutLeaf), ['stem 3']);
    assert.deepEqual(bare.payFor(withoutLeaf.filter(({ action }) => action !== 'stem')), ['branch 1']);
    for (const organ of [{ leaf: true }, { flower: true }]) {
      const other = spread([{}, {}, {}, organ], 1);
      assert.deepEqual(other.payFor(other.options), ['leaf 1', 'branch 1', 'leaf 2', 'stem 3', 'ring']);
    }
  }
});

test('a plant with a leaf pays first for what its weights draw', async () => {
  const lib = await load();
  for (const species of lib.SPECIES) {
    const around = createAround(lib);
    const plant = plantOf(lib, handTree(lib, species, [{ leaf: true }, {}, {}]), around);
    const ratios = [2, 3, 5];
    const first = [0, 0, 0];
    const count = 20000;
    for (let i = 0; i < count; i++) {
      // Too little for a second one.
      plant.energy = 1e-6;
      const before = [plant.pieces[2].paid.leaf, plant.pieces[3].paid.leaf, plant.ringPaid];
      lib.invest(plant, around, [optionWith(ratios[0], { piece: plant.pieces[2], action: 'leaf', left: 0.5 }),
        optionWith(ratios[1], { piece: plant.pieces[3], action: 'leaf' }), optionWith(ratios[2])], TURN_S);
      const after = [plant.pieces[2].paid.leaf, plant.pieces[3].paid.leaf, plant.ringPaid];
      first[after.findIndex((paid, k) => paid > before[k])]++;
    }
    const weights = ratios.map((ratio) => Math.exp(species.mind.choice * ((ratio - 1) / 4 - 1)));
    const whole = weights.reduce((a, b) => a + b, 0);
    first.forEach((drawn, i) => near(drawn / count, weights[i] / whole, `${species.name}, option ${i}`, 0.01));
  }
});

test('a leaf takes its time to be paid, in full and with nothing left over', async () => {
  const lib = await load();
  for (const species of lib.SPECIES) {
    for (const dt of [TURN_S, 0.033, 0.0137, 1]) {
      const around = createAround(lib);
      const plant = plantOf(lib, handTree(lib, species, [{ leaf: true }, {}]), around, { energy: 5 });
      const piece = plant.pieces[2];
      const cost = species.leaf.cost * species.leaf.size;
      let turns = 0;
      let spent = 0;
      while (piece.leaf === null && turns < 1000) {
        const option = optionsIn(lib, plant, around, CHEAP)
          .find((each) => each.piece === piece && each.action === 'leaf');
        spent += lib.invest(plant, around, [option], dt).spent;
        turns++;
      }
      assert.equal(turns, Math.ceil(species.pace.build_s / dt - 1e-6), `${species.name}, dt ${dt}`);
      near(spent, cost, 'spent');
      near(5 - plant.energy, cost, 'left the store');
      assert.equal(piece.paid.leaf, 0);
      assert.ok(piece.leaf.slot >= 0 && piece.leaf.birth === around.time);
    }
  }
});

test('a cost that no store can pay at once is paid as income comes', async () => {
  const lib = await load();
  const around = createAround(lib);
  const plant = plantOf(lib, handTree(lib, lib.STOCK, [{ leaf: true }, {}]), around, { energy: 0 });
  let turns = 0;
  while (plant.rings === 2) {
    plant.energy += 0.1;
    const ring = { ...optionsIn(lib, plant, around, CHEAP).at(-1), ratio: 2 };
    lib.invest(plant, around, [ring], TURN_S);
    assert.ok(plant.energy >= 0 && turns++ < 1000);
  }
  // A ring of 7.5 energy at 0.1 per turn.
  assert.equal(turns, Math.ceil(lib.ringCost(lib.STOCK, 3) / 0.1 - 1e-6));
  assert.equal(plant.ringPaid, 0);
});

test('the first payment closes the other organ of the piece and settles a direction', async () => {
  const lib = await load();
  const species = lib.changeSpecies(lib.STOCK,
    { rules: { flower: { main: { from: 2 }, side: null } }, mind: { choice: 0 } });
  const first = { leaf: 0, flower: 0 };
  for (let seed = 1; seed <= 60; seed++) {
    const around = createAround(lib);
    const plant = plantOf(lib, handTree(lib, species, [{ leaf: true }, {}], { seed }), around, { energy: 50 });
    const piece = plant.pieces[2];
    const options = optionsIn(lib, plant, around, CHEAP).map((option) => ({ ...option, ratio: 2 }));
    const actions = options.filter((option) => option.piece === piece).map(({ action }) => action);
    assert.deepEqual(actions, ['leaf', 'flower', 'stem']);
    lib.invest(plant, around, options, TURN_S);
    const { leaf, flower } = piece.paid;
    assert.ok((leaf > 0) !== (flower > 0), `leaf ${leaf}, flower ${flower}`);
    first[leaf > 0 ? 'leaf' : 'flower']++;
    const { direction } = options.find((option) => option.piece === piece && option.action === 'stem');
    assert.deepEqual(piece.directions.stem, [direction]);
    prepare(lib, plant, around);
    const next = optionsIn(lib, plant, around, CHEAP).filter((option) => option.piece === piece);
    assert.deepEqual(next.map(({ action }) => action), [leaf > 0 ? 'leaf' : 'flower', 'stem']);
    assert.equal(next[1].direction, direction);
  }
  assert.ok(first.leaf > 10 && first.flower > 10, JSON.stringify(first));
});

test('a stem piece that is lost grows again in a new direction', async () => {
  const lib = await load();
  const around = createAround(lib);
  const plant = plantOf(lib, handTree(lib, lib.STOCK, [{ leaf: true }, {}]), around, { energy: 50 });
  const tip = plant.pieces[2];
  const findStem = () =>
    optionsIn(lib, plant, around, CHEAP).find(({ piece, action }) => piece === tip && action === 'stem');
  const { direction } = findStem();
  while (lib.isTip(tip)) lib.invest(plant, around, [{ ...findStem(), ratio: 2 }], TURN_S);
  lib.removeBranch(plant, tip.kids[0]);
  prepare(lib, plant, around);
  assert.ok(findStem() !== undefined && tip.directions.stem.length === 3);
  assert.ok(!tip.directions.stem.includes(direction));
});

/** A map with the plant's organs alone, entered at their present size. */
function filledAnew(lib, plant, around) {
  const fresh = { ...around, ...createAround(lib, around.time) };
  const copy = { ...plant, shade: lib.createShade() };
  const slots = lib.organsOf(plant).map((organ) => [organ, organ.slot]);
  for (const [organ] of slots) {
    organ.slot = -1;
    lib.enterOrgan(copy, fresh, organ);
  }
  for (const [organ, slot] of slots) organ.slot = slot;
  return fresh.map.shade;
}

/** The turn of a plant that loses nothing, in wet ground. */
function liveTurn(lib, plant, around, prices) {
  const { species } = plant;
  lib.growShade(plant, around);
  lib.readLight(plant, around);
  const organs = lib.organsOf(plant);
  for (const organ of organs) {
    if (organ.kind === 'leaf') organ.makesEnergy = prices === null || lib.leafPays(species, prices, organ.light);
  }
  lib.serveWater(plant, around.soil, ({ light }) => light);
  const { income, upkeep } = lib.spendEnergy(plant, TURN_S);
  const wanted = organs.reduce((sum, { kind }) =>
    sum + (kind === 'leaf' ? species.leaf.water * species.leaf.size : species.flower.water),
  species.root.water * plant.rings + plant.pieces.reduce((sum, { length_m: m }) => sum + species.stem.water * m, 0));
  return lib.pricesOf(species,
    { energy: plant.energy, income, upkeep, supply: lib.supplyWith(plant, around.soil, plant.rings), wanted });
}

test('over 100 lives what is built is what was planned and paid, and the books hold', async () => {
  const lib = await load();
  const built = { leaf: 0, flower: 0, stem: 0, branch: 0, ring: 0 };
  for (let life = 0; life < 100; life++) {
    const species = lib.SPECIES[life % 2];
    const around = createAround(lib);
    const plant = plantOf(lib, handTree(lib, species, [{ splay: 0.05, leaf: true }], { seed: life + 1 }), around,
      { rings: 1, energy: species.mind.start });
    /** The direction that the first payment settled, by piece and action. */
    const settled = new Map();
    let prices = null;
    for (let turn = 1; turn <= 120; turn++) {
      around.time = turn * TURN_S;
      prices = liveTurn(lib, plant, around, prices);
      const options = optionsIn(lib, plant, around, prices);
      const held = plant.energy;
      const paidBefore = paidOf(plant);
      const { length } = plant.pieces;
      const { rings } = plant;
      const before = options.map(({ piece, action }) => (piece === null ? plant.ringPaid : piece.paid[action]));
      const { spent, isActive } = lib.invest(plant, around, options, TURN_S);
      const label = `life ${life}, turn ${turn}`;

      assert.equal(isActive, options.some(({ ratio }) => ratio > 1));
      assert.equal(held - plant.energy, spent);
      assert.ok(plant.energy >= 0 && spent <= held, label);
      const fresh = plant.pieces.slice(length);
      const grownFrom = (piece, action) => fresh.find((each) =>
        each.parent === piece && (each.order > piece.order) === (action === 'branch'));
      let costs = 0;
      options.forEach(({ piece, action, cost, left, ratio, direction }, i) => {
        const isBuilt = action === 'ring' ? plant.rings > rings
          : direction === null ? piece[action] !== null : grownFrom(piece, action) !== undefined;
        const paid = isBuilt ? left : (piece === null ? plant.ringPaid : piece.paid[action]) - before[i];
        const limit = cost * TURN_S / (action === 'ring' ? species.pace.ring_s : species.pace.build_s);
        assert.ok(paid >= 0 && paid <= limit + 1e-8 * cost, `${label}: ${action} paid ${paid} of ${limit}`);
        if (ratio <= 1) assert.equal(paid, 0, `${label}: ${action} does not pay`);
        if (isBuilt) {
          built[action]++;
          costs += cost;
        }
        if (direction === null || paid === 0) return;
        const key = `${plant.pieces.indexOf(piece)} ${action}`;
        if (!settled.has(key)) settled.set(key, direction);
        assert.equal(direction, settled.get(key), `${label}: the direction stays`);
        if (!isBuilt) return;
        const shapeOf = ({ end, azimuth, splay, turn: axisTurn, jitter }) => [end, azimuth, splay, axisTurn, jitter];
        assert.deepEqual(shapeOf(grownFrom(piece, action)),
          shapeOf(lib.pieceFrom(species, piece, direction, action, 0)));
      });
      near(paidOf(plant) + costs - paidBefore, spent, `${label}: paid`, 1e-7);
      assert.ok(plant.pieces.every(({ leaf, flower, paid }) =>
        (leaf === null || flower === null) && (paid.leaf === 0 || paid.flower === 0)), label);
    }
    assert.deepEqual(around.map.shade, filledAnew(lib, plant, around), `life ${life}`);
  }
  for (const [what, count] of Object.entries(built)) assert.ok(count >= 50, `${what} built ${count} times`);
});
