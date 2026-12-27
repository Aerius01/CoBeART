// Faulty species and faulty builds stop with a SpeciesError naming the species and the field.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  FLOWER, STEM, loadEngine, makeSpecies, makeFlowering, createBed, step,
} = require('./helpers/glade-engine-species.js');

/** A valid species with the value at the dotted `path` set, or removed when `value` is `REMOVE`. */
const REMOVE = Symbol('remove');
function changed(path, value) {
  const species = makeSpecies();
  const keys = path.split('.');
  const last = keys.pop();
  const parent = keys.reduce((object, key) => object[key], species);
  if (value === REMOVE) delete parent[last];
  else parent[last] = value;
  return species;
}

const FAULTS = [
  ['name', '', 'name'], ['name', REMOVE, 'name'], ['phyllochron_s', 0, 'phyllochron_s'],
  ['phyllochron_s', '1', 'phyllochron_s'], ['shoot_lean_deg', 91, 'shoot_lean_deg'], ['colour', 'green', 'colour'],
  ['extinction', 1, 'extinction'], ['water', REMOVE, 'water'], ['water', 1, 'water'],
  ['roots.uptake', -1, 'roots.uptake'], ['water.reserve_max', NaN, 'water.reserve_max'],
  ['water.wilt_s', 0, 'water.wilt_s'], ['water.stock', 1, 'water.stock'],
  ['energy.store_max', REMOVE, 'energy.store_max'], ['energy.wilt_s', 0, 'energy.wilt_s'],
  ['seedling.water', -1, 'seedling.water'], ['seedling.energy', Infinity, 'seedling.energy'],
  ['seedling.leaf_area', 0, 'seedling.leaf_area'],
  ['seeds', REMOVE, 'seeds'], ['seeds.worth', -1, 'seeds.worth'], ['seeds.worth', REMOVE, 'seeds.worth'],
  ['seeds.range_mm', NaN, 'seeds.range_mm'],
  ['decisions.rates.base', 0, 'decisions.rates.base'], ['decisions.rates.hunger', -1, 'decisions.rates.hunger'],
  ['decisions.horizon_s', 0, 'decisions.horizon_s'], ['decisions.value_min.energy', 0, 'decisions.value_min.energy'],
  ['decisions.scarcity.water', -1, 'decisions.scarcity.water'],
  ['decisions.recover_share', 1.1, 'decisions.recover_share'], ['decisions.candidates', 2.5, 'decisions.candidates'],
  ['decisions.candidates', 0, 'decisions.candidates'], ['decisions.leaf_size', 0, 'decisions.leaf_size'],
  ['decisions.leaf_size', REMOVE, 'decisions.leaf_size'],
  ['organs', REMOVE, 'organs'], ['organs.flower', {}, 'organs.flower.cost'],
  ['organs.flower', undefined, 'organs.flower'],
  ['organs.flower', { ...FLOWER, cost: 0 }, 'organs.flower.cost'],
  ['organs.flower', { ...FLOWER, worth: 1 }, 'organs.flower.worth'],
  ['organs.flower', { ...FLOWER, fade_s: 0 }, 'organs.flower.fade_s'],
  ['organs.flower', { ...FLOWER, colour: 1 }, 'organs.flower.colour'],
  ['organs.flower', { ...FLOWER, flows: { water: 0, upkeep: 0 } }, 'organs.flower.flows.water'],
  ['organs.flower', { ...FLOWER, flows: { water: 1, upkeep: -1 } }, 'organs.flower.flows.upkeep'],
  ['organs.flower', { ...FLOWER, radius_m: 0 }, 'organs.flower.radius_m'],
  ['organs.flower', { ...FLOWER, opening_age: 0 }, 'organs.flower.opening_age'],
  ['organs.flower', { ...FLOWER, colour_age: 0 }, 'organs.flower.colour_age'],
  ['organs.stem', {}, 'organs.stem.cost'], ['organs.stem', { ...STEM, cost: 0 }, 'organs.stem.cost'],
  ['organs.stem', { ...STEM, flows: { water: 1, upkeep: -1 } }, 'organs.stem.flows.upkeep'],
  ['organs.stem', { ...STEM, flows: { water: 0, upkeep: 0 } }, 'organs.stem.flows.water'],
  ['organs.stem', { ...STEM, flows: { upkeep: 0 } }, 'organs.stem.flows.water'],
  ['organs.stem', { ...STEM, upkeep: 1 }, 'organs.stem.upkeep'],
  ['organs.stem', { ...STEM, fade_s: 0 }, 'organs.stem.fade_s'],
  ['organs.stem', { ...STEM, elongation_age: 0 }, 'organs.stem.elongation_age'],
  ['seedling.stem_size', 0, 'seedling.stem_size'],
  ['organs.leaf.flows.income', 0, 'organs.leaf.flows.income'],
  ['organs.leaf.flows.water', -1, 'organs.leaf.flows.water'],
  ['organs.leaf.flows', { income: 1, photoWater: 0, water: 0, upkeep: 0 }, 'organs.leaf.flows'],
  ['organs.leaf.fade_s', REMOVE, 'organs.leaf.fade_s'], ['organs.leaf.variants', 4, 'organs.leaf.variants'],
  ['organs.leaf.variants', [], 'organs.leaf.variants'], ['organs.leaf.variants', ['a', ''], 'organs.leaf.variants'],
  ['organs.leaf.variants', ['a', 'a'], 'organs.leaf.variants'],
  ['organs.leaf.reference.blade_m', -1, 'organs.leaf.reference.blade_m'],
  ['organs.leaf.reference.elongation_age', REMOVE, 'organs.leaf.reference.elongation_age'],
  ['organs.leaf.reference.area_factor', REMOVE, 'organs.leaf.reference.area_factor'],
  ['organs.leaf.reference.area_factor', 0, 'organs.leaf.reference.area_factor'],
  ['organs.leaf.age', 1, 'organs.leaf.age'], ['axiom', REMOVE, 'axiom'], ['axiom', 1, 'axiom'],
  ['rules', REMOVE, 'rules'], ['rules', 1, 'rules'], ['rules.A', 'leaf', 'rules.A'], ['rules.L', () => null, 'rules.L'],
  ['rules.F', () => null, 'rules.F'], ['rules.T', () => null, 'rules.T'],
];

const escape = (text) => text.replace(/[[\].]/g, '\\$&');

test('validateSpecies accepts the test species and names the species and field of each fault', async () => {
  const { validateSpecies, SpeciesError } = await loadEngine();
  const valid = makeSpecies();
  assert.equal(validateSpecies(valid), valid);
  for (const [path, value, field] of FAULTS) {
    const species = changed(path, value);
    const name = species.name || '<unnamed>';
    assert.throws(() => validateSpecies(species), (error) => {
      assert.ok(error instanceof SpeciesError, `${path}: ${error}`);
      assert.match(error.message, new RegExp(`^species ${name}: ${escape(field)} `), path);
      return true;
    }, `${path} = ${String(value)}`);
  }
  assert.throws(() => validateSpecies(null), /species <unnamed>: definition/);
});

test('reproduction, flowers, stems and the worth of seeds must fit each other', async () => {
  const { validateSpecies, SpeciesError } = await loadEngine();
  assert.doesNotThrow(() => validateSpecies(makeFlowering()));
  const faults = [
    [(s) => { delete s.reproduction; }, /reproduction is missing, but .* has organs\.flower.*; add it or/],
    [(s) => { delete s.organs.flower; }, /reproduction is stated, but .* no organs\.flower.*; add that or/],
    [(s) => { s.seeds.worth = 0; }, /seeds\.worth is 0, but .*; remove it$/],
    ...['wish', 'steepness', 'seed_rate', 'memory_s'].map((key) => [
      (s) => { s.reproduction[key] = 0; }, new RegExp(`reproduction\\.${key} is 0; `)]),
    [(s) => { s.reproduction.offset = -1; }, /reproduction\.offset is -1; /],
    [(s) => { s.reproduction.least = 1.1; }, /reproduction\.least is 1\.1; /],
    [(s) => { s.reproduction.reserve_s = -1; }, /reproduction\.reserve_s is -1; /],
    [(s) => { delete s.reproduction.reserve_s; }, /reproduction\.reserve_s is missing/],
    [(s) => { delete s.reproduction.memory_s; }, /reproduction\.memory_s is missing/],
    [(s) => { s.reproduction.seen = 1; }, /reproduction\.seen/],
  ];
  for (const [spoil, message] of faults) {
    const species = makeFlowering();
    spoil(species);
    assert.throws(() => validateSpecies(species), (error) => {
      assert.match(error.message, message);
      return error instanceof SpeciesError;
    });
  }
  const stock = makeFlowering();
  stock.organs.stem = STEM;
  assert.doesNotThrow(() => validateSpecies(stock));
  const grassy = makeSpecies();
  grassy.organs.stem = STEM;
  assert.throws(() => validateSpecies(grassy),
    /species test grass: reproduction is missing, but .* has organs\.stem.*; add it, .* or remove organs\.stem$/);
});

test('a stated stem size without a stem organ is refused', async () => {
  const { validateSpecies } = await loadEngine();
  const species = makeSpecies();
  species.seedling.stem_size = 1;
  assert.throws(() => validateSpecies(species),
    /^SpeciesError: species test grass: seedling\.stem_size is 1, but .* no organs\.stem; add it or remove stem_size/);
});

const LEAF = {
  kind: 'L', rank: 2, size: 1, azimuth: 0, angle_offset: 0, scale: 1, sheath_m: 0.08, phase: 0, variant: 0,
};
const BLOOM = { kind: 'F', rank: 2, size: 1, azimuth: 0, splay: 0.3, turn: 0, stalk_m: 0.01, phase: 0 };
const PIECE = { kind: 'T', length_m: 0.05, thickness_m: 0.002, azimuth: 0, splay: 0.3, size: 1 };
const SHOOT = { kind: 'S', order: 1, base: [0, 0, 0], azimuth: 0, splay: 0 };

/** The apex rule's build with some fields replaced. */
const build = (over) => ({ action: 'leaf', produce: () => [LEAF], ...over });
const producing = (...symbols) => build({ produce: () => symbols });

const BAD_BUILDS = [
  [build({ action: '' }), /action/], [build({ produce: null }), /no produce/],
  [undefined, /return a build, a list of builds or null/],
  [producing(), /0 leaves, flowers and stem pieces; a build makes exactly one/],
  [producing(LEAF, LEAF), /2 leaves, flowers and stem pieces; a build makes exactly one/],
  [producing({ kind: '[' }, SHOOT, { kind: 'A', rank: 1 }, LEAF, { kind: ']' }),
    /does not begin with a leaf, flower or stem piece/],
  [producing({ kind: 'Z' }), /kind "Z", which has no rule/],
  [producing(LEAF, { kind: 'A', rank: NaN }), /A\.rank = NaN/],
  [producing({ ...LEAF, phase: undefined }), /L\.phase = undefined/], [producing({ ...LEAF, size: 2 }), /L\.size 2/],
  [producing({ ...LEAF, variant: 4 }), /L\.variant 4/], [producing({ kind: 'L', size: 1 }), /without a finite rank/],
  [producing(SHOOT), /S outside brackets/], [producing({ kind: '[' }, LEAF, { kind: ']' }), /not followed by S/],
  [producing({ kind: '[' }, SHOOT, LEAF), /\[ without a \]/], [producing({ kind: ']' }), /\] without a \[/],
  [producing(PIECE), /T, but the species has no organs\.stem/],
  [producing(BLOOM), /F, but the species has no organs\.flower/], [[], /empty list/],
  [[build(), build()], /actions leaf, leaf; give each its own/], [[build(), null], /returned null/],
  [producing({ kind: '[' }, { ...SHOOT, base: [0, Infinity, 0] }, LEAF, { kind: ']' }), /S\.base/],
];

test('a bad build stops the step, naming the species and the rule', async () => {
  const engine = await loadEngine();
  for (const [bad, message] of BAD_BUILDS) {
    const species = makeSpecies();
    species.rules.A = () => bad;
    species.rules.B = () => null;
    const plant = engine.createPlant(species, 1);
    assert.throws(() => step(engine, plant, species, createBed(engine, species)), (error) => {
      assert.ok(error instanceof engine.SpeciesError, `${message}: ${error}`);
      assert.match(error.message, /^species test grass: rules\.A/);
      assert.match(error.message, message);
      return true;
    });
  }
});

test('a flower needs its numbers, a size up to 1, and a species that still has flowers', async () => {
  const engine = await loadEngine();
  for (const [bad, message] of [
    [producing({ ...BLOOM, size: 0 }), /F\.size 0/],
    [producing({ kind: 'F', rank: 1, size: 1 }), /F without a finite az/],
    [producing({ kind: 'F', rank: 1, size: 1, azimuth: 0 }), /F without a finite splay/],
    [producing({ ...BLOOM, turn: undefined }), /F\.turn = undefined/],
    [producing({ ...BLOOM, splay: -0.1 }), /F\.splay -0\.1; give an angle from 0 to pi \/ 2/],
    [producing({ ...BLOOM, splay: 1.6 }), /F\.splay 1\.6/],
    [producing({ ...BLOOM, stalk_m: -0.01 }), /F\.stalk_m -0\.01; give a length of at least 0/],
    [producing(BLOOM, LEAF), /2 leaves, flowers and stem pieces/],
  ]) {
    const species = makeFlowering();
    species.rules.A = () => bad;
    const plant = engine.createPlant(species, 1);
    assert.throws(() => step(engine, plant, species, createBed(engine, species)), message);
  }
  for (const over of [{ splay: 0, stalk_m: 0 }, { splay: Math.PI / 2 }]) {
    const species = makeFlowering();
    species.rules.A = () => producing({ ...BLOOM, ...over });
    const plant = engine.createPlant(species, 1);
    assert.equal(step(engine, plant, species, createBed(engine, species)).deaths, 0, 'the ends of the range are taken');
  }
  const flowering = makeFlowering();
  flowering.rules.A = () => producing(BLOOM);
  const plant = engine.createPlant(flowering, 1);
  const bed = createBed(engine, flowering);
  step(engine, plant, flowering, bed);
  assert.throws(() => step(engine, plant, makeSpecies(), bed), /^SpeciesError: species test grass: organs\.flower is/);
});

test('a stem piece needs its numbers, a size up to 1, a length and a direction above the horizontal', async () => {
  const engine = await loadEngine();
  for (const [bad, message] of [
    [producing({ ...PIECE, size: 1.5 }), /T\.size 1\.5/], [producing({ ...PIECE, length_m: 0 }), /T\.length_m 0/],
    [producing({ ...PIECE, thickness_m: -1 }), /T\.thickness_m -1/],
    [producing({ ...PIECE, splay: 1.6 }), /T\.splay 1\.6/],
    [producing({ kind: 'T', length_m: 1 }), /T without a finite thickness_m/],
    [producing(PIECE, LEAF), /2 leaves, flowers and stem pieces/],
  ]) {
    const species = makeSpecies();
    species.organs.stem = STEM;
    species.rules.A = () => bad;
    const plant = engine.createPlant(species, 1);
    assert.throws(() => step(engine, plant, species, createBed(engine, species)), message);
  }
});

test('a build whose placements differ in kind is refused, on the shoot and on a new stem piece', async () => {
  const engine = await loadEngine();
  /** A build that makes the organs of `cycle` in turn. */
  const mixed = (cycle) => {
    let k = 0;
    return { action: 'grow', produce: () => [{ ...cycle[k++ % cycle.length] }] };
  };
  const grownBy = (rule, pieceOn) => {
    const species = makeFlowering();
    species.organs.stem = STEM;
    species.rules = { A: pieceOn ? () => producing(PIECE, { kind: 'C' }) : rule, B: () => null, C: rule };
    const plant = engine.createPlant(species, 1);
    // Nothing to pay with, so that every option stays open.
    plant.energy = 0;
    step(engine, plant, species, createBed(engine, species));
    return engine.openProjects(plant).map(({ action }) => action);
  };
  for (const [cycle, kinds] of [
    [[LEAF, BLOOM], 'a leaf and a flower'], [[BLOOM, LEAF], 'a flower and a leaf'],
    [[LEAF, LEAF, BLOOM], 'a leaf and a flower'], [[LEAF, PIECE], 'a leaf and a stem piece'],
    [[PIECE, LEAF], 'a stem piece and a leaf'], [[PIECE, BLOOM], 'a stem piece and a flower'],
  ]) {
    for (const [pieceOn, rule] of [[false, 'A'], [true, 'C']]) {
      // One build for the life of the plant, alone and as one of several options.
      const build = mixed(cycle);
      for (const offer of [build, [producing(LEAF), build]]) {
        assert.throws(() => grownBy(() => offer, pieceOn), (error) => {
          assert.ok(error instanceof engine.SpeciesError, String(error));
          assert.equal(error.message, `species test flower: rules.${rule} (grow) makes ${kinds} in different ` +
            'placements; give each kind a build of its own');
          return true;
        }, `${kinds}, ${pieceOn ? 'on a new stem piece' : 'on the shoot'}`);
      }
    }
  }
  const each = () => [producing(LEAF), { ...producing(BLOOM), action: 'flower' }];
  assert.deepEqual(grownBy(each, false).slice(0, 2), ['leaf', 'flower']);
  assert.deepEqual(grownBy(each, true).slice(0, 2), ['leaf for leaf', 'leaf for flower']);
});

test('a bad axiom is rejected as the axiom', async () => {
  const engine = await loadEngine();
  for (const [symbols, message] of [
    [[LEAF], /start the plant with an S/], [[{ ...SHOOT, order: 0 }], /no leaf/],
    [[{ ...SHOOT, order: 0 }, LEAF, BLOOM], /starts without flowers/],
  ]) {
    const species = makeFlowering();
    species.axiom = () => producing(...symbols);
    assert.throws(() => engine.createPlant(species, 1), (error) => {
      assert.match(error.message, /^species test flower: axiom/);
      assert.match(error.message, message);
      return error instanceof engine.SpeciesError;
    });
  }
});
