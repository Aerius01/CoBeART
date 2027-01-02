// The species of the new growth engine: their checks, their rules and the prototype's values in the new units.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadGrowth } = require('./helpers/glade-growth-plants');

const within = (actual, expected, share, label) => assert.ok(
  Math.abs(actual - expected) <= share * Math.abs(expected), `${label}: ${actual} is not ${expected} within ${share}`);

const DERIVED = ['leaf.size', 'leaf.scale', 'leaf.area_factor', 'leaf.grown_s', 'flower.opening_age'];

/** A changeable copy without what createSpecies adds. */
function rawOf(species) {
  const raw = structuredClone(species);
  for (const dotted of DERIVED) {
    const [part, key] = dotted.split('.');
    delete raw[part][key];
  }
  return raw;
}

function* leavesOf(value, keys = []) {
  if (value !== null && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) yield* leavesOf(inner, [...keys, key]);
  } else yield [keys, value];
}

function withValue(raw, keys, value) {
  const copy = structuredClone(raw);
  const parent = keys.slice(0, -1).reduce((at, key) => at[key], copy);
  parent[keys.at(-1)] = value;
  return copy;
}

const refuses = ({ createSpecies, SpeciesError }, raw, ...parts) => assert.throws(() => createSpecies(raw), (error) => {
  assert.ok(error instanceof SpeciesError, error.stack);
  for (const part of [`species "${raw.name}"`, ...parts]) {
    assert.ok(error.message.includes(part), `${error.message} lacks ${part}`);
  }
  assert.match(error.message, /; (give|remove) /);
  return true;
});

test('a full leaf has the area of the drawn outline', async () => {
  const { FULL_LEAF } = await loadGrowth();
  let area = 0;
  for (let i = 0; i < 10000; i++) {
    const s = (i + 0.5) / 10000;
    area += 0.013 * Math.min(1, 0.5 + 1.6 * s) * (1 - s) ** 0.6 * (0.2 / 10000);
  }
  within(FULL_LEAF.area_m2, area, 1e-3, 'area_m2');
  assert.equal(FULL_LEAF.length_m, 0.2);
  assert.equal(FULL_LEAF.width_m, 0.013);
});

test('every number is checked, and the error names its path and value', async () => {
  const growth = await loadGrowth();
  for (const species of growth.SPECIES) {
    const raw = rawOf(species);
    let numbers = 0;
    for (const [keys, value] of leavesOf(raw)) {
      if (typeof value !== 'number') continue;
      numbers++;
      for (const bad of [NaN, 1e12, -1e12, '1']) {
        const shown = typeof bad === 'number' ? String(bad) : JSON.stringify(bad);
        refuses(growth, withValue(raw, keys, bad), `: ${keys.join('.')} is ${shown};`);
      }
    }
    assert.ok(numbers > 70, `${numbers} numbers`);
  }
});

test('missing, unknown and mistyped entries are refused', async () => {
  const growth = await loadGrowth();
  const raw = rawOf(growth.STOCK);
  for (const [part, value] of Object.entries(raw)) {
    const without = structuredClone(raw);
    delete without[part];
    if (part !== 'name') refuses(growth, without, `: ${part} is undefined;`);
    if (typeof value !== 'object') continue;
    refuses(growth, withValue(raw, [part], 3), `: ${part} is 3;`);
    refuses(growth, withValue(raw, [part, 'extra'], 1), `: ${part}.extra is 1;`);
    for (const key of Object.keys(value)) {
      const short = structuredClone(raw);
      delete short[part][key];
      refuses(growth, short, `: ${part}.${key} is undefined;`);
    }
  }
  refuses(growth, withValue(raw, ['extra'], 1), ': extra is 1;');
  refuses(growth, withValue(raw, ['leaf', 'size'], 1), ': leaf.size is 1;');
  refuses(growth, withValue(raw, ['rules', 'leaf', 'main', 'extra'], 1), ': rules.leaf.main.extra is 1;');
  assert.throws(() => growth.createSpecies({ ...raw, name: '' }), /name is "";/);
});

test('whole numbers and cross rules', async () => {
  const growth = await loadGrowth();
  const raw = rawOf(growth.STOCK);
  for (const keys of [['stem', 'tuft_pieces'], ['rules', 'branch', 'above'], ['rules', 'branch', 'most_order'],
    ['rules', 'leaf', 'main', 'from'], ['rules', 'leaf', 'side', 'to']]) {
    refuses(growth, withValue(raw, keys, 1.5), `: ${keys.join('.')} is 1.5;`, 'whole');
  }
  refuses(growth, withValue(raw, ['rules', 'leaf', 'main'], { from: 5, to: 4 }), ': rules.leaf.main.from is 5;');
  refuses(growth, withValue(raw, ['rules', 'branch', 'splay_rad'], [1, 0.5]), ': rules.branch.splay_rad.0 is 1;');
  refuses(growth, withValue(raw, ['rules', 'branch', 'splay_rad'], [1]), ': rules.branch.splay_rad is [1];');
  // The renderer divides by the age at which a flower is open.
  refuses(growth, withValue(raw, ['flower', 'open_s'], 0), ': flower.open_s is 0;', 'above 0');
});

test('a refusal says whether only a whole number would do', async () => {
  const { createSpecies, SpeciesError, STOCK } = await loadGrowth();
  const needsWhole = (keys, value) => {
    try {
      createSpecies(withValue(rawOf(STOCK), keys, value));
    } catch (err) {
      assert.ok(err instanceof SpeciesError, err.stack);
      return err.needsWhole;
    }
    return assert.fail(`${keys.join('.')} takes ${value}`);
  };
  assert.equal(new SpeciesError('any').needsWhole, false);
  for (const [keys, value] of [[['stem', 'tuft_pieces'], 1.5], [['stem', 'tuft_pieces'], -1],
    [['rules', 'leaf', 'main', 'from'], 1.5]]) {
    assert.equal(needsWhole(keys, value), true, `${keys.join('.')} = ${value}`);
  }
  for (const [keys, value] of [[['leaf', 'cost'], -1], [['rules', 'leaf', 'main'], { from: 5, to: 4 }],
    [['name'], '']]) {
    assert.equal(needsWhole(keys, value), false, `${keys.join('.')} = ${value}`);
  }
});

const isDeepFrozen = (value) =>
  value === null || typeof value !== 'object' || (Object.isFrozen(value) && Object.values(value).every(isDeepFrozen));

test('a species is a frozen copy with its derived values', async () => {
  const { createSpecies, GRASS, STOCK } = await loadGrowth();
  const raw = rawOf(STOCK);
  const made = createSpecies(raw);
  assert.deepEqual(made, STOCK);
  assert.ok(isDeepFrozen(made) && isDeepFrozen(GRASS));
  assert.ok(!Object.isFrozen(raw.leaf) && !Object.isFrozen(raw.rules.branch.splay_rad), 'the input is left as it was');
  assert.deepEqual(raw, rawOf(STOCK));
  const { leaf, flower } = made;
  within(leaf.scale, 0.3, 1e-12, 'scale');
  within(leaf.size, 0.3 * (0.01395 / 0.013), 1e-12, 'size');
  within(leaf.area_factor, (0.01395 / 0.013) / 0.3, 1e-12, 'area_factor');
  within(leaf.grown_s, 3 * 0.33, 1e-12, 'grown_s');
  within(flower.opening_age, 1.5 / 0.33, 1e-12, 'opening_age');
});

test('a changed species is checked and derived anew', async () => {
  const { changeSpecies, SpeciesError, STOCK } = await loadGrowth();
  const changed = changeSpecies(STOCK, {
    name: 'other', leaf: { length_m: 0.1 }, pace: { build_s: 0.5 }, rules: { branch: { above: 3, main: null } },
  });
  assert.equal(changed.name, 'other');
  assert.equal(changed.leaf.width_m, STOCK.leaf.width_m);
  within(changed.leaf.scale, 0.5, 1e-12, 'scale');
  within(changed.leaf.grown_s, 1.5, 1e-12, 'grown_s');
  within(changed.flower.opening_age, 3, 1e-12, 'opening_age');
  assert.deepEqual(changed.rules.branch, { ...STOCK.rules.branch, above: 3, main: null });
  assert.deepEqual(changed.rules.leaf, STOCK.rules.leaf);
  assert.equal(STOCK.rules.branch.above, 4);
  assert.throws(() => changeSpecies(STOCK, { leaf: { water: -1 } }), SpeciesError);
  assert.throws(() => changeSpecies(STOCK, { leafs: { water: 1 } }), /leafs is/);
});

// The values of the rework prototype's species.mjs: cm, s, energy in the cost of 10 cm2 of leaf.
const PROTOTYPE = {
  grass: {
    leaf: { length: 14, width: 0.45, angle: 0.25, droop: 0.9, income: 1.2, upkeep: 0.2, water: 0.012, photoShare: 0.5,
      cost: 1 },
    stem: { length: 1.2, baseLength: 1.2, basePieces: 0, resistance: 2, cost: 0.12, upkeep: 0.012, water: 0.0003,
      righting: 0.8, bend: 0.08, energyResistance: 0 },
    flower: { cost: 1.5, upkeep: 0.05, water: 0.003, radius: 0.4, worth: 0.8, seedRate: 0.1, openTime: 1.5 },
    root: { conductance: 0.1, reach: 5.6, cost: 0.4, costPower: 3, upkeep: 0.03, water: 0.0008, strength: 6 },
    seed: { wish: 0.06, steepness: 8, offset: 5, seedCost: 2.5, reserve: 2, range: 25 },
    mind: { rate: 0.18, hunger: 0.1, horizon: 3, memory: 30, choice: 10, energyFloor: 0.3, waterFloor: 0.02,
      recover: 0.3, start: 1.5 },
    store: { perRing: 3, perCm: 0.1, base: 2 },
  },
  stock: {
    leaf: { length: 6, width: 1.1, angle: 1.0, droop: 0.4, income: 1.2, upkeep: 0.2, water: 0.012, photoShare: 0.5,
      cost: 1 },
    stem: { length: 3.2, baseLength: 0.3, basePieces: 6, resistance: 1, cost: 0.1, upkeep: 0.012, water: 0.0003,
      righting: 0.75, bend: 0.2, energyResistance: 0 },
    flower: { cost: 1, upkeep: 0.05, water: 0.005, radius: 1.25, worth: 1, seedRate: 0.1, openTime: 1.5 },
    root: { conductance: 0.1, reach: 5.6, cost: 0.4, costPower: 3, upkeep: 0.03, water: 0.0008, strength: 4 },
    seed: { wish: 0.25, steepness: 8, offset: 5, seedCost: 2.5, reserve: 1, range: 25 },
    mind: { rate: 0.18, hunger: 0.1, horizon: 3, memory: 15, choice: 6, energyFloor: 0.3, waterFloor: 0.02,
      recover: 0.3, start: 1.5 },
    store: { perRing: 2, perCm: 0.05, base: 2 },
  },
};

/** What departs from the prototype, after photos of the plants: stems of the stock that curve more evenly. */
const DEPARTURES = { stock: { 'stem.bend_rad': 0.12 } };

/** A full leaf's area over the prototype's 10 cm2: energy amounts shrink by it. */
const K = 10 / 14.352;

/** Every value of a prototype species, as [new path, value in the new units]. The leaf's shape is tested apart. */
function converted({ leaf, stem, flower, root, seed, mind, store }) {
  return {
    'leaf.length_m': leaf.length / 100, 'leaf.income': leaf.income, 'leaf.upkeep': leaf.upkeep,
    'leaf.water': leaf.water / K, 'leaf.photo_share': leaf.photoShare, 'leaf.cost': leaf.cost,
    'stem.length_m': stem.length / 100, 'stem.tuft_length_m': stem.baseLength / 100,
    'stem.tuft_pieces': stem.basePieces, 'stem.resistance': stem.resistance * 100, 'stem.cost': stem.cost * 100 * K,
    'stem.upkeep': stem.upkeep * 100 * K, 'stem.water': stem.water * 100, 'stem.righting': stem.righting,
    'stem.bend_rad': stem.bend, 'stem.energy_resistance': stem.energyResistance / K * 100,
    'flower.cost': flower.cost * K, 'flower.upkeep': flower.upkeep * K, 'flower.water': flower.water,
    'flower.radius_m': flower.radius / 100, 'flower.worth': flower.worth, 'flower.seed_rate': flower.seedRate,
    'flower.open_s': flower.openTime,
    'root.conductance': root.conductance, 'root.reach_m': root.reach / 100, 'root.cost': root.cost * K,
    'root.cost_power': root.costPower, 'root.upkeep': root.upkeep * K, 'root.water': root.water,
    'root.strength': root.strength,
    'seed.wish': seed.wish / K, 'seed.steepness': seed.steepness, 'seed.offset': seed.offset,
    'seed.cost': seed.seedCost * K, 'seed.reserve_s': seed.reserve, 'seed.range_m': seed.range / 100,
    'mind.rate': mind.rate, 'mind.hunger': mind.hunger, 'mind.horizon_s': mind.horizon, 'mind.memory_s': mind.memory,
    'mind.choice': mind.choice, 'mind.energy_floor': mind.energyFloor, 'mind.water_floor': mind.waterFloor,
    'mind.recover': mind.recover, 'mind.start': mind.start * K,
    'store.base': store.base * K, 'store.per_ring': store.perRing * K, 'store.per_m': store.perCm * 100 * K,
  };
}

test('the species hold the prototype\'s values in the new units, within 0.5%, but for the departures', async () => {
  const { GRASS, STOCK } = await loadGrowth();
  for (const species of [GRASS, STOCK]) {
    const prototype = PROTOTYPE[species.name];
    for (const [dotted, expected] of Object.entries({ ...converted(prototype), ...DEPARTURES[species.name] })) {
      const [part, key] = dotted.split('.');
      within(species[part][key], expected, 0.005, `${species.name} ${dotted}`);
    }
    const { length, width } = prototype.leaf;
    within(species.leaf.size * 14.352, length * width * 0.7, 0.005, `${species.name} leaf area, cm2`);
    assert.equal(species.root.wilt_s, 3);
    assert.deepEqual(species.pace, { build_s: 0.33, ring_s: 1, wilt_water_s: 1.2, wilt_energy_s: 10 });
  }
  // The prototype's ear had no stalk. Its branches left at 0.1 to 0.5 (grass) and 0.7 to 1.25 (stock); in the photos
  // the shoots of the grass lean further out, and the ring of the stock starts nearly flat.
  assert.deepEqual([GRASS.flower.stalk_m, GRASS.flower.stalk_splay_rad], [0.12, 0.25]);
  assert.deepEqual([STOCK.flower.stalk_m, STOCK.flower.stalk_splay_rad], [0.018, 0.96]);
  assert.deepEqual(GRASS.rules.branch.splay_rad, [0.15, 0.7]);
  assert.deepEqual(STOCK.rules.branch.splay_rad, [1, 1.35]);
});

test('the grown blade leans as the prototype\'s leaf does on average', async () => {
  const { GRASS, STOCK } = await loadGrowth();
  const { bladePoints, BLADE_POINTS, MATURE_AGE, smoothstep } = await import('../public/worlds/glade/engine/blade.mjs');
  for (const species of [GRASS, STOCK]) {
    const out = new Float64Array(4 * BLADE_POINTS);
    const offset = species.leaf.angle_rad;
    bladePoints({ base: [0, 0, 0], azimuth: 0, splay: 0 },
      { azimuth: 0, angle_offset: offset, scale: species.leaf.scale, sheath_m: 0 }, MATURE_AGE, 0, 1, out);
    let lean = 0, area = 0;
    for (let i = 0; i < BLADE_POINTS; i++) {
      // The midrib's angle at this point as blade.mjs turns it; on an upright shoot a piece shows its sine.
      const at = (i + 0.5) / BLADE_POINTS;
      const turn = offset + 48 * Math.PI / 180 * smoothstep(at / 0.15) + 0.9 * at * at;
      const flat = out[4 * i + 3] / Math.abs(Math.sin(turn));
      lean += flat * turn;
      area += flat;
    }
    const { angle, droop } = PROTOTYPE[species.name].leaf;
    assert.ok(Math.abs(lean / area - (angle + droop / 2)) < 0.02, `${species.name}: ${lean / area}`);
  }
});

test('the rules allow what the prototype\'s did, but for leaves high on the stock\'s ring', async () => {
  const { allows, GRASS, STOCK } = await loadGrowth();
  const between = (place, from, to) => place >= from && place <= to;
  const expected = {
    grass: {
      leaf: (order, place) => between(place, 1, Infinity),
      flower: (order, place) => between(place, 5, Infinity),
      stem: (order, place) => place >= 1,
      branch: (order, place) => between(place, 1, 3),
    },
    stock: {
      // The prototype's side stems had leaves up to place 9 too.
      leaf: (order, place) => between(place, 1, order === 0 ? 9 : 3),
      // The main axis counts from above its 6 short pieces.
      flower: (order, place) => between(order === 0 ? place - 6 : place, 4, Infinity),
      stem: (order, place) => place >= 1,
      branch: (order, place) => between(place, 2, 6),
    },
  };
  for (const species of [GRASS, STOCK]) {
    for (let order = 0; order <= 3; order++) {
      for (let place = 0; place <= 20; place++) {
        for (const [action, rule] of Object.entries(expected[species.name])) {
          assert.equal(allows(species, action, order, place), rule(order, place),
            `${species.name} ${action} at order ${order}, place ${place}`);
        }
      }
    }
  }
  // The prototype's stock branched as soon as 2 pieces stood above a bud, so that hardly any had a middle stem.
  assert.deepEqual([GRASS.rules.branch.above, STOCK.rules.branch.above], [2, 4]);
  assert.throws(() => allows(GRASS, 'root', 0, 1), /action is "root"/);
});

test('a range of null is never', async () => {
  const { allows, changeSpecies, GRASS } = await loadGrowth();
  const bare = changeSpecies(GRASS, { rules: { leaf: { main: null } } });
  assert.equal(allows(bare, 'leaf', 0, 3), false);
  assert.equal(allows(bare, 'leaf', 1, 3), true);
});

test('no code of the engine names a species', () => {
  const folder = path.join(__dirname, '../public/worlds/glade/growth');
  const files = fs.readdirSync(folder, { recursive: true })
    .filter((file) => file.endsWith('.mjs') && !file.startsWith(`species${path.sep}`));
  assert.ok(files.length >= 2);
  for (const file of files) {
    assert.doesNotMatch(fs.readFileSync(path.join(folder, file), 'utf8'), /grass|\bstock\b/i, file);
  }
});
