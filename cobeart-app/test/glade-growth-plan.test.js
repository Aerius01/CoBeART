// What a plant finds to build, against the same steps built for real and worths written out by hand.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadGrowth, optionsIn, straightStem, randomTree, chanceFrom } = require('./helpers/glade-growth-plants');

const GLADE = '../public/worlds/glade';
const ARENA = { x: [-250, 250], y: [-250, 250] };
const ORGANS = ['leaf', 'flower'];
const LEAST_LEFT = 0.02 * 10 / 14.352;
/** s, after which every organ is full grown. */
const LONG = 100;
const WET = { wetness: 1, share: 100 };
/** Share of its wetness at which the ground is judged for what may be built. */
const DRIED = 0.75;

const near = (actual, expected, label) => {
  const slack = 1e-9 * Math.max(1, Math.abs(expected));
  assert.ok(Math.abs(actual - expected) <= slack, `${label}: ${actual} is not ${expected}`);
};

async function load() {
  const [growth, ...modules] = await Promise.all([loadGrowth(),
    ...['growth/shade', 'growth/network', 'growth/worth', 'growth/outlook', 'growth/plan', 'engine/light']
      .map((file) => import(`${GLADE}/${file}.mjs`))]);
  return Object.assign({}, growth, ...modules);
}

const pricesFrom = (chance) => ({
  energy: { value: 0.3 + 0.7 * chance(), rate: 0.18 + 0.05 * chance() },
  water: { value: 70 * (0.02 + 0.2 * chance() ** 2), rate: 0.18 + 0.05 * chance() },
});
/** Water that gets dearer, and is discounted faster, with what is wanted more. */
const dearerFrom = ({ energy, water }, chance) => {
  const [value, rate] = [60 * chance(), 3 * chance()];
  return (more) => ({ energy, water: { value: water.value * (1 + value * more), rate: water.rate + rate * more } });
};
const CHEAP = { energy: { value: 0.5, rate: 0.2 }, water: { value: 2, rate: 0.2 } };

/** Makes a tree a plant whose organs are full grown, in wet ground, lit and served. */
function plantOf(lib, tree, { rings = 2, soil = WET, rotation = 0 } = {}) {
  const map = lib.createLightMap(ARENA, 1);
  const around = {
    map, own: lib.createOwnIndex(map), place: { x: 3, y: -4, rotation, mmPerModelMetre: 1000 }, time: LONG,
    soil, soilMore: soil, soilLess: soil,
  };
  const plant = Object.assign(tree, { rings, energy: 1, ringPaid: 0, shade: lib.createShade() });
  for (const organ of lib.organsOf(plant)) {
    organ.birth = 0;
    organ.makesEnergy = true;
    lib.enterOrgan(plant, around, organ);
  }
  prepare(lib, plant, around);
  return { plant, around };
}

function prepare(lib, plant, around) {
  lib.readLight(plant, around);
  return lib.serveWater(plant, around.soil, () => 1);
}

/** Plants of both species, with payments on some steps and leaves that do not photosynthesise, by seed. */
function* randomPlants(lib, count) {
  for (const species of lib.SPECIES) {
    for (let seed = 1; seed <= count; seed++) {
      const chance = chanceFrom(lib, 1000 + seed);
      const tree = randomTree(lib, species, seed, { steps: 5 + 3 * (seed % 30) });
      const { plant, around } = plantOf(lib, tree, { rings: 3 + seed % 6, rotation: seed });
      for (const piece of plant.pieces) {
        if (piece.leaf === null && piece.flower === null && piece.place > 0 && chance() < 0.5) {
          piece.paid[chance() < 0.5 ? 'leaf' : 'flower'] = 0.3 * chance() * species.leaf.size;
        }
        for (const action of ['stem', 'branch']) if (chance() < 0.3) piece.paid[action] = 0.02 * chance();
      }
      plant.ringPaid = 0.1 * chance();
      for (const { leaf } of plant.pieces) if (leaf !== null) leaf.makesEnergy = chance() < 0.7;
      prepare(lib, plant, around);
      const prices = pricesFrom(chance);
      const pricesWith = dearerFrom(prices, chance);
      yield { species, seed, plant, around, prices, pricesWith, label: `${species.name} ${seed}` };
    }
  }
}

// The slow model: formulas written out, and light and pressure of what has really been built.

const later = (rate, s) => (1 + rate) ** -s;

function needByHand({ species: { leaf, flower, seed }, pieces }, without) {
  const leaves = pieces.filter((piece) => piece.leaf !== null).length * leaf.size;
  const isCounted = (piece) => piece !== without && (piece.flower !== null || piece.paid.flower > 0);
  const flowers = pieces.filter(isCounted).length;
  if (leaves === 0) return 0;
  const met = flowers * flower.seed_rate / (seed.wish * leaves);
  return (1 + Math.exp(-seed.offset)) / (1 + Math.exp(seed.steepness * met - seed.offset));
}

function worthByHand({ leaf, flower, seed, pace }, { energy, water }, kind, { need, light, taken }, delay) {
  const e = energy.value / energy.rate;
  const w = water.value / water.rate;
  if (kind === 'leaf') {
    const photo = e * leaf.income * (light - taken) - w * leaf.water * leaf.photo_share;
    const always = e * leaf.upkeep + w * leaf.water * (1 - leaf.photo_share);
    return leaf.size * (Math.max(0, photo) - always) * later(energy.rate, delay + pace.build_s + leaf.grown_s);
  }
  const used = flower.upkeep + flower.seed_rate * seed.cost;
  return (flower.worth * need * light * (flower.cost + used / energy.rate) -
    e * (used + leaf.income * leaf.size * taken) - w * flower.water) * later(energy.rate, delay + pace.build_s);
}

const costByHand = ({ leaf, flower }, kind) => (kind === 'leaf' ? leaf.cost * leaf.size : flower.cost);
const waterByHand = ({ leaf, flower }, kind) => (kind === 'leaf' ? leaf.water * leaf.size : flower.water);

/** Builds the organ, lets it grow, reads its light and takes it away again. */
function litOnceBuilt(lib, plant, around, piece, kind) {
  const organ = lib[kind === 'leaf' ? 'addLeaf' : 'addFlower'](plant, piece, around.time);
  lib.enterOrgan(plant, around, organ);
  const then = { ...around, time: around.time + LONG };
  lib.growShade(plant, then);
  lib.readLight(plant, then);
  const lit = { light: organ.light, taken: lib.takenByGrown(plant, then, organ) };
  lib.leaveOrgan(plant, around, organ);
  lib.removeOrgan(plant, piece, kind);
  return lit;
}

/**
 * Worth of an organ at the prices that its own water and what is `drawn` before it cause; what it takes counts only
 * where the light alone brings more than `least`.
 */
function builtWorth(lib, { plant, around, pricesWith }, piece, kind, need, { delay = 0, drawn = 0, least }) {
  const prices = pricesWith(drawn + waterByHand(plant.species, kind));
  const lit = { need, ...litOnceBuilt(lib, plant, around, piece, kind) };
  const alone = worthByHand(plant.species, prices, kind, { ...lit, taken: 0 }, delay);
  return alone > least ? worthByHand(plant.species, prices, kind, lit, delay) : alone;
}

/** Does `work` with the draws of a plant all of whose served leaves photosynthesise, and brings back the real ones. */
function atFullNeed(lib, plant, work) {
  const { leaf: { water, size, photo_share: share } } = plant.species;
  const off = plant.pieces.filter(({ leaf }) => leaf !== null && leaf.isServed && !leaf.makesEnergy);
  const draws = off.map(({ draw }) => draw);
  for (const piece of off) piece.draw += water * size * share;
  const result = work();
  off.forEach((piece, i) => { piece.draw = draws[i]; });
  lib.solvePressure(plant, 1);
  return result;
}

/**
 * Builds the stem of a plan piece by piece, with pressure from the network, and takes it down again.
 * @returns {{ratio: number, net: number, kind: string, ahead: number}[]} every stop that carries something
 */
const stopsByBuilding = (lib, state, option, direction) =>
  atFullNeed(lib, state.plant, () => stopsOf(lib, state, option, direction));

function stopsOf(lib, state, { piece, action }, direction) {
  const { plant, around, prices } = state;
  const { species } = plant;
  const { stem, pace } = species;
  const e = prices.energy.value;
  const need = needByHand(plant, null);
  const served = plant.pieces.filter(({ isServed }) => isServed);
  const stops = [];
  let cost = -piece.paid[action];
  let worth = 0;
  let delay = 0;
  let drawn = 0;
  let at = piece;
  let first = null;
  for (let ahead = 1; ahead <= 5; ahead++) {
    const towards = ahead === 1 ? direction
      : { ...direction, splay: direction.splay * stem.righting ** (ahead - 1), jitter: 0 };
    const next = lib.pieceFrom(species, at, towards, ahead === 1 ? action : 'stem', around.time);
    if (!lib.allows(species, 'stem', next.order, next.place)) break;
    at = lib.addPiece(plant, next);
    first ??= at;
    at.draw = stem.water * at.length_m;
    drawn += at.draw;
    cost += stem.cost * at.length_m;
    worth -= at.length_m * (e * stem.upkeep / prices.energy.rate + prices.water.value * stem.water / prices.water.rate);
    delay += pace.build_s;
    let best = null;
    for (const kind of ORGANS) {
      if (!lib.allows(species, kind, at.order, at.place)) continue;
      const use = waterByHand(species, kind);
      at.draw += use;
      lib.solvePressure(plant, 1);
      const holds = [...served, at].every(({ pressure }) => pressure >= 0.25);
      at.draw -= use;
      const price = costByHand(species, kind) * e;
      const value = builtWorth(lib, state, at, kind, need, { delay, drawn, least: price });
      if (holds && value > price && (best === null || value - price > best.value - best.price)) {
        best = { kind, use, value, price };
      }
    }
    if (best !== null) {
      at.draw += best.use;
      drawn += best.use;
      cost += best.price / e;
      worth += best.value;
      delay += pace.build_s;
      stops.push({ ratio: worth / (Math.max(LEAST_LEFT, cost) * e), net: worth - cost * e, kind: best.kind, ahead });
    }
    if (lib.allows(species, 'flower', at.order, at.place)) break;
  }
  if (first !== null) lib.removeBranch(plant, first);
  lib.readLight(plant, around);
  return stops;
}

/** Whether the pressure holds here and at all that is served with an organ's draw added, solved anew. */
const holdsWith = (lib, plant, piece, use) => atFullNeed(lib, plant, () => {
  piece.draw += use;
  lib.solvePressure(plant, 1);
  piece.draw -= use;
  return plant.pieces.every((each) => (!each.isServed && each !== piece) || each.pressure >= 0.22);
});

test('leaf and flower options equal the worth of the organ once built, by hand', async () => {
  const lib = await load();
  const seen = { leaf: 0, flower: 0, paying: 0, paid: 0, taking: 0 };
  for (const state of randomPlants(lib, 60)) {
    const { species, plant, around, prices, pricesWith, label } = state;
    const options = optionsIn(lib, plant, around, prices, pricesWith);
    const organs = options.filter(({ action }) => ORGANS.includes(action));
    const expected = plant.pieces.flatMap((piece) => ORGANS
      .filter((kind) => piece.place > 0 && piece.leaf === null && piece.flower === null &&
        piece.paid[kind === 'leaf' ? 'flower' : 'leaf'] === 0 && lib.allows(species, kind, piece.order, piece.place) &&
        holdsWith(lib, plant, piece, waterByHand(species, kind)))
      .map((kind) => [piece, kind]));
    assert.deepEqual(organs.map(({ piece, action }) => [plant.pieces.indexOf(piece), action]),
      expected.map(([piece, kind]) => [plant.pieces.indexOf(piece), kind]), label);
    for (const { piece, action, cost, left, ratio, net, direction } of organs) {
      const e = prices.energy.value;
      assert.equal(cost, costByHand(species, action));
      near(left, cost - piece.paid[action], label);
      const due = Math.max(LEAST_LEFT, left) * e;
      const worth = builtWorth(lib, state, piece, action, needByHand(plant, piece), { least: due });
      near(ratio, worth / due, `${label} ${action} ratio`);
      near(net, worth - left * e, `${label} ${action} net`);
      assert.equal(direction, null);
      seen[action]++;
      if (ratio > 1) seen.paying++;
      if (piece.paid[action] > 0) seen.paid++;
      if (litOnceBuilt(lib, plant, around, piece, action).taken > 0.01) seen.taking++;
    }
  }
  for (const [what, count] of Object.entries(seen)) assert.ok(count >= 20, `${what} seen ${count} times`);
});

test('a plan is the best of all stops of its directions, each as if built step by step', async () => {
  const lib = await load();
  const seen = { stem: 0, branch: 0, nothing: 0, further: 0, leaf: 0, flower: 0, paid: 0 };
  for (const state of randomPlants(lib, 30)) {
    const { species, plant, around, prices, pricesWith, label } = state;
    const options = optionsIn(lib, plant, around, prices, pricesWith)
      .filter(({ action }) => action === 'stem' || action === 'branch');
    const open = plant.pieces.flatMap((piece) => [
      ...(lib.isTip(piece) && lib.allows(species, 'stem', piece.order, piece.place + 1) ? [[piece, 'stem']] : []),
      ...(lib.mayBranch(species, piece) ? [[piece, 'branch']] : [])]);
    assert.deepEqual(options.map(({ piece, action }) => [plant.pieces.indexOf(piece), action]),
      open.map(([piece, action]) => [plant.pieces.indexOf(piece), action]));
    for (const option of options) {
      const { piece, action, cost, left, ratio, net, direction } = option;
      const directions = piece.directions[action];
      assert.equal(directions.length, 3);
      assert.ok(directions.includes(direction));
      const plans = directions.map((each) => stopsByBuilding(lib, state, option, each)
        .reduce((best, stop) => (stop.ratio > best.ratio ? stop : best), { ratio: 0, net: 0, ahead: 0 }));
      const best = plans.reduce((a, b) => (b.ratio > a.ratio ? b : a));
      near(ratio, best.ratio, `${label} ${action} ratio`);
      near(net, best.net, `${label} ${action} net`);
      near(plans[directions.indexOf(direction)].ratio, best.ratio, `${label} ${action} direction`);
      const long = action === 'stem' && piece.order === 0 && piece.place < species.stem.tuft_pieces
        ? species.stem.tuft_length_m : species.stem.length_m;
      near(cost, long * species.stem.cost, `${label} cost`);
      near(left, cost - piece.paid[action], `${label} left`);
      seen[action]++;
      if (piece.paid[action] > 0) seen.paid++;
      if (best.ahead === 0) seen.nothing++;
      else seen[best.kind]++;
      if (best.ahead > 1) seen.further++;
    }
  }
  for (const [what, count] of Object.entries(seen)) assert.ok(count >= 10, `${what} seen ${count} times`);
});

/** Resistance of the way from the ground that two pieces share, by walking down from both. */
function sharedResistance(a, b) {
  const way = new Set();
  for (let at = a; at !== null; at = at.parent) way.add(at);
  let at = b;
  while (!way.has(at)) at = at.parent;
  return at.resistance;
}

test('the spare draw of every piece equals the least over all served pieces', async () => {
  const lib = await load();
  const seen = { none: 0, some: 0, otherBranch: 0 };
  for (const { plant, label } of randomPlants(lib, 60)) {
    const served = plant.pieces.filter(({ isServed }) => isServed);
    const pressures = lib.pressuresAtFullNeed(plant, 1);
    for (const margin of [0, 0.02, 0.05]) {
      const spare = lib.spareDraws(plant, pressures, margin);
      assert.equal(spare.size, plant.pieces.length);
      for (const piece of plant.pieces) {
        const limits = served.map((each) =>
          Math.max(0, pressures.get(each) - 0.2 - margin) / sharedResistance(piece, each));
        const expected = Math.min(...limits);
        near(spare.get(piece), expected, `${label} piece ${plant.pieces.indexOf(piece)}`);
        seen[expected === 0 ? 'none' : 'some']++;
        if (piece.isServed && expected < limits[served.indexOf(piece)] * (1 - 1e-6)) seen.otherBranch++;
      }
    }
  }
  for (const [what, count] of Object.entries(seen)) assert.ok(count >= 100, `${what} seen ${count} times`);
});

test('what an option builds leaves all that was served with water, also once every leaf photosynthesises', async () => {
  const lib = await load();
  const seen = { leaf: 0, flower: 0, stem: 0, branch: 0, planned: 0 };
  for (const state of randomPlants(lib, 300)) {
    const { plant, around, prices, pricesWith, species, label } = state;
    const served = [...plant.pieces, ...lib.organsOf(plant)].filter(({ isServed }) => isServed);
    const offs = plant.pieces.map(({ leaf }) => leaf).filter((leaf) => leaf !== null && !leaf.makesEnergy);
    const check = (what) => {
      for (const leaf of offs) leaf.makesEnergy = true;
      prepare(lib, plant, around);
      for (const leaf of offs) leaf.makesEnergy = false;
      assert.equal(served.filter(({ isServed }) => !isServed).length, 0, `${label}: ${what} takes water from others`);
    };
    const add = { leaf: lib.addLeaf, flower: lib.addFlower };
    const carry = (piece, kind, what) => {
      const organ = add[kind](plant, piece, around.time);
      organ.makesEnergy = true;
      lib.enterOrgan(plant, around, organ);
      check(what);
      assert.ok(organ.isServed, `${label}: ${what} gets no water itself`);
      lib.leaveOrgan(plant, around, organ);
      lib.removeOrgan(plant, piece, kind);
    };
    for (const option of optionsIn(lib, plant, around, prices, pricesWith).filter(({ ratio }) => ratio > 1)) {
      const { piece, action, direction } = option;
      if (action === 'ring') continue;
      seen[action]++;
      if (direction === null) {
        carry(piece, action, action);
      } else {
        const [stop] = stopsByBuilding(lib, state, option, direction);
        assert.ok(stop !== undefined, `${label}: nothing could be served on the planned ${action}`);
        const added = lib.addPiece(plant, lib.pieceFrom(species, piece, direction, action, around.time));
        check(action);
        if (stop.ahead === 1) {
          carry(added, stop.kind, `${stop.kind} on a new ${action}`);
          seen.planned++;
        }
        lib.removeBranch(plant, added);
      }
      prepare(lib, plant, around);
    }
  }
  for (const [what, count] of Object.entries(seen)) assert.ok(count >= 20, `${what} seen ${count} times`);
});

test('the ring is worth the water it adds', async () => {
  const lib = await load();
  for (const { species, plant, around, prices, label } of randomPlants(lib, 10)) {
    Object.assign(around, { soil: { wetness: 0.4, share: 80 }, soilMore: { wetness: 0.3, share: 90 } });
    const { piece, action, cost, left, ratio, net, direction } = optionsIn(lib, plant, around, prices).at(-1);
    assert.deepEqual([piece, action, direction], [null, 'ring', null]);
    const { root } = species;
    near(cost, root.cost * (plant.rings + 1) ** root.cost_power, label);
    near(left, cost - plant.ringPaid, label);
    const gain = (wetness, wetnessMore) => lib.supplyWith(plant, { wetness: wetnessMore, share: 90 }, plant.rings + 1) -
      lib.supplyWith(plant, { wetness, share: 80 }, plant.rings);
    const more = Math.min(gain(0.4 * DRIED, 0.3 * DRIED), gain(1, 1));
    const worth = (prices.water.value * (more - root.water) / prices.water.rate -
      prices.energy.value * root.upkeep / prices.energy.rate) * later(prices.water.rate, 1);
    near(ratio, worth / (Math.max(LEAST_LEFT, left) * prices.energy.value), label);
    near(net, worth - left * prices.energy.value, label);
  }
});

test('an imagined stem ends at the fifth piece and at the first place for a flower', async () => {
  const lib = await load();
  const ratioWith = (rules) => {
    const species = lib.changeSpecies(lib.GRASS, { flower: { worth: 0 }, stem: { resistance: 1 }, rules });
    const { plant, around } = plantOf(lib, straightStem(lib, species, 1, { leaves: [1] }));
    const option = optionsIn(lib, plant, around, CHEAP).find(({ action }) => action === 'stem');
    return option.ratio;
  };
  const leafAt = (place) => ({ main: { from: place, to: place }, side: null });
  const never = { main: null, side: null };
  // The first new piece has place 2.
  assert.ok(ratioWith({ leaf: leafAt(6), flower: never }) > 0);
  assert.equal(ratioWith({ leaf: leafAt(7), flower: never }), 0);
  assert.ok(ratioWith({ leaf: leafAt(4), flower: { main: { from: 4 }, side: null } }) > 0);
  assert.equal(ratioWith({ leaf: leafAt(4), flower: { main: { from: 3 }, side: null } }), 0);
  // No piece may stand on the third place, so the leaf on the fourth is out of reach.
  assert.equal(ratioWith({ leaf: leafAt(4), flower: never, stem: { main: { from: 1, to: 2 }, side: null } }), 0);
});

test('a plan keeps more pressure in hand than a build', async () => {
  const lib = await load();
  const species = lib.changeSpecies(lib.GRASS, { rules: { flower: { main: null, side: null } } });
  const { leaf, root, stem } = species;
  const use = leaf.water * leaf.size;
  const rings = 2;
  /**
   * Pressure of dried ground that leaves `rest` at the end of a stem of `count` pieces with a leaf on its tip alone.
   */
  const groundFor = (count, rest) => {
    const length = stem.length_m;
    let loss = (root.water * rings + use + stem.water * length * count) / (root.conductance * rings);
    for (let i = 1; i <= count; i++) loss += stem.resistance * length * (use + stem.water * length * (count - i + 1));
    return rest + loss;
  };
  const optionsAt = (pressure, count) => {
    const soil = { wetness: 0.4 * pressure / DRIED, share: 100 };
    const { plant, around } = plantOf(lib, straightStem(lib, species, count), { rings, soil });
    return optionsIn(lib, plant, around, CHEAP);
  };
  const hasLeaf = (options) => options.some(({ piece, action }) => action === 'leaf' && piece.place === 3);
  assert.ok(hasLeaf(optionsAt(groundFor(3, 0.22 + 1e-9), 3)));
  assert.ok(!hasLeaf(optionsAt(groundFor(3, 0.22 - 1e-9), 3)));
  const stemRatio = (options) => options.find(({ action }) => action === 'stem').ratio;
  assert.ok(stemRatio(optionsAt(groundFor(4, 0.25 + 1e-9), 3)) > 0);
  assert.equal(stemRatio(optionsAt(groundFor(4, 0.25 - 1e-9), 3)), 0);
});

test('a piece without water gets a leaf only if its pressure holds once all leaves photosynthesise', async () => {
  const lib = await load();
  const { leaf, stem } = lib.GRASS;
  const hasLeaf = (more) => {
    const { plant, around } = plantOf(lib, straightStem(lib, lib.GRASS, 3, { leaves: [1] }));
    const [, , , top] = plant.pieces;
    plant.pieces[1].leaf.makesEnergy = false;
    const all = prepare(lib, plant, around).drunk;
    // Enough for all but the bare top.
    const share = all - 0.5 * stem.water * stem.length_m;
    /** Ground that gives this pressure once dried. */
    const soilWith = (pressure) => ({ wetness: 0.4 * pressure / DRIED, share });
    around.soil = soilWith(1);
    prepare(lib, plant, around);
    const fall = 1 - lib.pressuresAtFullNeed(plant, lib.atBase(around.soil.wetness)).get(top) +
      leaf.water * leaf.size * top.resistance;
    around.soil = soilWith(0.22 + fall + more);
    prepare(lib, plant, around);
    assert.deepEqual(plant.pieces.map(({ isServed }) => isServed), [true, true, true, false]);
    return optionsIn(lib, plant, around, CHEAP).some(({ piece, action }) => piece === top && action === 'leaf');
  };
  assert.ok(hasLeaf(1e-9));
  assert.ok(!hasLeaf(-1e-9));
});

test('a piece built for a leaf gets a leaf option that pays', async () => {
  const lib = await load();
  let built = 0;
  for (const state of randomPlants(lib, 30)) {
    const { plant, around, prices, pricesWith, species, label } = state;
    for (const option of optionsIn(lib, plant, around, prices, pricesWith)) {
      const { piece, action, ratio, direction } = option;
      if (direction === null || ratio <= 1) continue;
      const [stop] = stopsByBuilding(lib, state, option, direction);
      if (stop?.ahead !== 1 || stop.kind !== 'leaf') continue;
      const added = lib.addPiece(plant, lib.pieceFrom(species, piece, direction, action, around.time));
      prepare(lib, plant, around);
      const water = species.stem.water * added.length_m;
      const after = optionsIn(lib, plant, around, prices, (more) => pricesWith(water + more))
        .find((each) => each.piece === added && each.action === 'leaf');
      assert.ok(after !== undefined && after.ratio > 1, `${label} ${action}: ${after?.ratio}`);
      built++;
      lib.removeBranch(plant, added);
      prepare(lib, plant, around);
    }
  }
  assert.ok(built >= 50, `only ${built}`);
});

test('looking again draws nothing, finds the same and leaves the light map as it was', async () => {
  const lib = await load();
  for (const { plant, around, prices } of randomPlants(lib, 10)) {
    const before = plant.random.slice();
    const { changes } = around.map;
    const first = optionsIn(lib, plant, around, prices);
    const random = plant.random.slice();
    assert.notDeepEqual(random, before);
    assert.deepEqual(optionsIn(lib, plant, around, prices), first);
    assert.deepEqual(plant.random, random);
    assert.equal(around.map.changes, changes);
  }
});

test('without roots only a ring can be built', async () => {
  const lib = await load();
  for (const species of lib.SPECIES) {
    const { plant, around } = plantOf(lib, straightStem(lib, species, 3, { leaves: [1] }), { rings: 0 });
    const paying = optionsIn(lib, plant, around, CHEAP).filter(({ ratio }) => ratio > 0);
    assert.deepEqual(paying.map(({ action }) => action), ['ring']);
    // Nothing is served, so there is nothing that a draw could harm.
    const spares = lib.spareDraws(plant, lib.pressuresAtFullNeed(plant, 1), 0.02);
    assert.ok([...spares.values()].every((spare) => spare === Infinity));
  }
});
