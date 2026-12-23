// Faulty species and faulty builds stop with a SpeciesError naming the species and the field.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadEngine, makeSpecies } = require('./helpers/glade-engine-species.js');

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
  ['name', '', 'name'], ['resources', [], 'resources'], ['resources', ['a', 'a'], 'resources'],
  ['absorb_max', REMOVE, 'absorb_max'], ['absorb_max', [1, 2], 'absorb_max'], ['absorb_max', 1, 'absorb_max'],
  ['absorb_max', [-1], 'absorb_max[0]'], ['reserve_max', [NaN], 'reserve_max[0]'],
  ['reserve_max', [0.04], 'reserve_max[0]'], ['phyllochron_s', 0, 'phyllochron_s'],
  ['phyllochron_s', '1', 'phyllochron_s'], ['shoot_lean_deg', 91, 'shoot_lean_deg'], ['colour', 'green', 'colour'],
  ['organs', REMOVE, 'organs'], ['organs.flower', {}, 'organs.flower'], ['organs.leaf.cost', [0], 'organs.leaf.cost'],
  ['organs.leaf.cost', [0.05, 1], 'organs.leaf.cost'], ['organs.leaf.upkeep', [Infinity], 'organs.leaf.upkeep[0]'],
  ['organs.leaf.wilt_s', 0, 'organs.leaf.wilt_s'], ['organs.leaf.fade_s', REMOVE, 'organs.leaf.fade_s'],
  ['organs.leaf.transfer_share', 1.1, 'organs.leaf.transfer_share'],
  ['organs.leaf.variants', 4, 'organs.leaf.variants'],
  ['organs.leaf.variants', [], 'organs.leaf.variants'], ['organs.leaf.variants', ['a', ''], 'organs.leaf.variants'],
  ['organs.leaf.variants', ['a', 'a'], 'organs.leaf.variants'],
  ['organs.leaf.reference.blade_m', -1, 'organs.leaf.reference.blade_m'],
  ['organs.leaf.reference.elongation_age', REMOVE, 'organs.leaf.reference.elongation_age'],
  ['organs.leaf.age', 1, 'organs.leaf.age'], ['axiom', REMOVE, 'axiom'], ['axiom', 1, 'axiom'],
  ['rules', REMOVE, 'rules'], ['rules', 1, 'rules'], ['rules.A', 'leaf', 'rules.A'], ['rules.L', () => null, 'rules.L'],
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

const LEAF = {
  kind: 'L', rank: 2, size: 1, azimuth: 0, angle_offset: 0, scale: 1, sheath_m: 0.08, phase: 0, variant: 0,
};
const SHOOT = { kind: 'S', order: 1, base: [0, 0, 0], azimuth: 0, splay: 0 };

/** The apex rule's build with some fields replaced. */
const build = (over) => ({ action: 'leaf', weight: 1, cost: [0.05], produce: () => [LEAF], ...over });
const producing = (...symbols) => build({ produce: () => symbols });

const BAD_BUILDS = [
  [build({ cost: [0] }), /returned cost/], [build({ cost: [-1] }), /returned cost/],
  [build({ cost: 0.05 }), /returned cost/], [build({ cost: [0.2] }), /above reserve_max/],
  [build({ weight: -1 }), /weight -1/], [build({ weight: NaN }), /weight NaN/], [build({ action: '' }), /action/],
  [build({ produce: null }), /no produce/], [undefined, /return a build or null/],
  [build({ cost: [0.01] }), /less than the 0.05 its leaves hold/],
  [producing({ kind: 'Z' }), /kind "Z", which has no rule/],
  [producing(LEAF, { kind: 'A', rank: NaN }), /A\.rank = NaN/],
  [producing({ ...LEAF, phase: undefined }), /L\.phase = undefined/], [producing({ ...LEAF, size: 2 }), /L\.size 2/],
  [producing({ ...LEAF, variant: 4 }), /L\.variant 4/], [producing({ kind: 'L', size: 1 }), /without a finite rank/],
  [producing(SHOOT), /S outside brackets/], [producing({ kind: '[' }, LEAF, { kind: ']' }), /not followed by S/],
  [producing({ kind: '[' }, SHOOT, LEAF), /\[ without a \]/], [producing({ kind: ']' }), /\] without a \[/],
  [producing({ kind: '[' }, { ...SHOOT, base: [0, Infinity, 0] }, { kind: ']' }), /S\.base/],
];

test('a bad build stops the step, naming the species and the rule', async () => {
  const engine = await loadEngine();
  for (const [bad, message] of BAD_BUILDS) {
    const species = makeSpecies();
    species.rules.A = () => bad;
    species.rules.B = () => null;
    const plant = engine.createPlant(species, 1, [0.15]);
    assert.throws(() => engine.stepPlant(plant, species, [0], 0.5), (error) => {
      assert.ok(error instanceof engine.SpeciesError, `${message}: ${error}`);
      assert.match(error.message, /^species test grass: rules\.A/);
      assert.match(error.message, message);
      return true;
    });
  }
});

test('a bad axiom is rejected as the axiom', async () => {
  const engine = await loadEngine();
  for (const [symbols, message] of [
    [[LEAF], /start the plant with an S/], [[{ ...SHOOT, order: 0 }], /no leaf/],
  ]) {
    const species = makeSpecies();
    species.axiom = () => producing(...symbols);
    assert.throws(() => engine.createPlant(species, 1, [0.1]), (error) => {
      assert.match(error.message, /^species test grass: axiom/);
      assert.match(error.message, message);
      return error instanceof engine.SpeciesError;
    });
  }
});
