// Glade parameter contract (public/worlds/glade/params.mjs, an ES module imported from this CommonJS test).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const CONTRACT_DIR = path.join(__dirname, '..', '..', 'contract');
const ARENA = { x: [-3000, 3000], y: [-3000, 3000], z: [0, 2500] };

const loadParams = () => import('../public/worlds/glade/params.mjs');

/** Asserts that `fn` throws a GladeParamError naming `param`, with every one of `parts` in its message. */
const assertParamError = async (fn, param, ...parts) => {
  const { GladeParamError } = await loadParams();
  assert.throws(fn, (err) => {
    assert.ok(err instanceof GladeParamError, `expected GladeParamError, got ${err}`);
    assert.equal(err.param, param);
    for (const part of parts) assert.ok(err.message.includes(part), `"${part}" not in: ${err.message}`);
    return true;
  });
};

/** Defaults with `overrides` applied. */
const withDefaults = async (overrides) => ({ ...(await loadParams()).defaultParams(), ...overrides });

test('foot_role options match the contract role enum', async () => {
  const { PARAMS, ROLES } = await loadParams();
  const schema = JSON.parse(fs.readFileSync(path.join(CONTRACT_DIR, 'frame.schema.json'), 'utf8'));
  assert.deepEqual([...ROLES], schema.$defs.role.enum);
  assert.deepEqual(PARAMS.find((s) => s.key === 'foot_role').options, ROLES);
});

test('PARAMS covers the brief table without the species values; only h is structural', async () => {
  const { PARAMS } = await loadParams();
  assert.deepEqual(PARAMS.map((s) => s.key), [
    'flower_share', 'foot_role', 'h', 'R', 'water_input', 'foot_timeout_ms', 'ground_half_life_s', 'water_cap', 'D',
    'D_spill', 'water_spawn_min', 'lambda_max', 'min_spacing_mm', 'plant_scale', 'size_jitter', 'extinction',
    'wind_speed_mps', 'wind_direction_deg', 'gust_mps', 'dt', 'max_steps_per_frame', 'seed',
  ]);
  assert.deepEqual(PARAMS.filter((s) => s.kind === 'structural').map((s) => s.key), ['h']);
  for (const spec of PARAMS) {
    assert.ok(['number', 'int', 'enum'].includes(spec.type), spec.key);
    assert.ok(spec.description.length > 0, spec.key);
    if (spec.type !== 'enum') {
      assert.ok(spec.min <= spec.default && spec.default <= spec.max, `${spec.key} default outside its range`);
      assert.ok(spec.step > 0, spec.key);
    }
  }
});

test('defaults are frozen and validate', async () => {
  const { defaultParams, validateParams } = await loadParams();
  const p = defaultParams();
  assert.ok(Object.isFrozen(p));
  assert.equal(p.h, 50);
  assert.equal(p.foot_role, 'right_hand');
  validateParams(p, ARENA);
});

test('every numeric spec has a finite range and a positive step', async () => {
  const { PARAMS } = await loadParams();
  for (const spec of PARAMS.filter((s) => s.type !== 'enum')) {
    assert.ok(Number.isFinite(spec.min) && Number.isFinite(spec.max) && spec.min < spec.max, spec.key);
    assert.ok(Number.isFinite(spec.step) && spec.step > 0, spec.key);
  }
});

test('each numeric bound validates alone, or fails only on its documented cross rule', async () => {
  const { PARAMS, GladeParamError, validateParams } = await loadParams();
  // Bounds that, with every other parameter at its default, break a cross rule: key:bound -> param named.
  const expected = new Map([
    ['h:min', 'grass.seed_water'],
    ['water_cap:min', 'water_spawn_min'],
    ['water_spawn_min:min', 'grass.seed_water'],
    ['water_spawn_min:max', 'water_spawn_min'],
  ]);
  for (const spec of PARAMS.filter((s) => s.type !== 'enum')) {
    for (const bound of ['min', 'max']) {
      const label = `${spec.key}:${bound}`;
      const p = await withDefaults({ [spec.key]: spec[bound] });
      if (!expected.has(label)) {
        validateParams(p, ARENA);
        continue;
      }
      assert.throws(() => validateParams(p, ARENA), (err) => err instanceof GladeParamError &&
        err.param === expected.get(label), label);
    }
  }
});

test('spacing, size, extinction, flower share and wind hold the brief values; spacing beyond h is valid', async () => {
  const { PARAMS, validateParams } = await loadParams();
  for (const [key, def, min, max, step] of [
    ['min_spacing_mm', 75, 0, 400, 1],
    ['plant_scale', 1, 0.1, 5, 0.01],
    ['size_jitter', 0.2, 0, 0.9, 0.01],
    ['extinction', 1, 0, 3, 0.05],
    ['flower_share', 0.3, 0, 1, 0.01],
    ['wind_speed_mps', 2, 0, 20, 0.1],
    ['wind_direction_deg', 30, 0, 360, 1],
    ['gust_mps', 4, 0, 30, 0.1],
  ]) {
    const spec = PARAMS.find((s) => s.key === key);
    assert.deepEqual([spec.default, spec.min, spec.max, spec.step, spec.kind], [def, min, max, step, 'live'], key);
  }
  validateParams(await withDefaults({ h: 20, water_spawn_min: 100, min_spacing_mm: 400 }), ARENA);
});

test('type and range violations name the parameter', async () => {
  const { validateParams } = await loadParams();
  for (const [key, value, part] of [
    ['R', -1, '[50, 1000]'],
    ['foot_timeout_ms', 60.5, 'integer'],
    ['dt', Number.NaN, 'dt = NaN'],
    ['water_cap', '400', 'water_cap = "400"'],
    ['foot_role', 'left_knee', 'left_foot'],
    ['max_steps_per_frame', 0, '[1, 16]'],
    ['flower_share', 1.1, '[0, 1]'],
    ['extinction', -0.1, '[0, 3]'],
  ]) {
    const p = await withDefaults({ [key]: value });
    await assertParamError(() => validateParams(p, ARENA), key, part);
  }
});

test('unknown and missing keys are rejected by name', async () => {
  const { defaultParams, validateParams } = await loadParams();
  const extra = { ...defaultParams(), water_capp: 1 };
  await assertParamError(() => validateParams(extra, ARENA), 'water_capp', 'not a Glade parameter');
  const { D, ...missing } = defaultParams();
  assert.equal(D, 2500);
  await assertParamError(() => validateParams(missing, ARENA), 'D', 'missing', '2500');
});

test('every cross-parameter rule throws with the parameter named', async () => {
  const { validateParams } = await loadParams();
  const cases = [
    [{ water_spawn_min: 400 }, 'water_spawn_min', 'water_cap'],
    [{ water_spawn_min: 7 }, 'grass.seed_water', 'water_spawn_min'],
    [{ max_steps_per_frame: 0 }, 'max_steps_per_frame', '[1, 16]'],
    [{ h: 35 }, 'h', '6000 x 6000', 'nearby valid values: 25, 30, 40, 50'],
    [{ h: 15, water_spawn_min: 100 }, 'D_spill', 'h = 15 mm', 'dt = ', 'budget 2000000', 'lower D_spill to at most'],
    [{ h: 15, water_spawn_min: 100, D: 25000, dt: 1 / 15 }, 'D', 'h = 15 mm', 'lower D to at most'],
  ];
  for (const [overrides, param, ...parts] of cases) {
    const p = await withDefaults(overrides);
    await assertParamError(() => validateParams(p, ARENA), param, ...parts);
  }
});

test('h must divide both spans of a non-square arena', async () => {
  const { validateParams } = await loadParams();
  const arena = { x: [-3000, 3000], y: [-2000, 2000], z: [0, 2500] };
  validateParams(await withDefaults({ h: 50 }), arena);
  const p = await withDefaults({ h: 60 });
  await assertParamError(() => validateParams(p, arena), 'h', '6000 x 4000', '40, 50, 80, 100');
});

test('the substep budget suggestion fits and the extremes at h = 50 stay within it', async () => {
  const { GladeParamError, validateParams } = await loadParams();
  const p = await withDefaults({ h: 15, water_spawn_min: 100 });
  let fit = null;
  try {
    validateParams(p, ARENA);
  } catch (err) {
    assert.ok(err instanceof GladeParamError);
    fit = Number(/at most (\d+)/.exec(err.message)[1]);
  }
  assert.ok(fit > 0);
  validateParams({ ...p, D_spill: fit }, ARENA);
  validateParams(await withDefaults({ D: 25000, D_spill: 1e6, dt: 1 / 15 }), ARENA);
});

test('the substep budget never suggests a value below the parameter minimum', async () => {
  const { GladeParamError, validateParams } = await loadParams();
  const p = await withDefaults({ h: 10, water_spawn_min: 200 });
  assert.throws(() => validateParams(p, ARENA), (err) => err instanceof GladeParamError && err.param === 'D_spill' &&
    !err.message.includes('at most') && err.message.includes('raise h or lower dt'));
});

test('both presets are complete, frozen, valid and share every structural value', async () => {
  const { PARAMS, PRESETS, defaultParams, validateParams } = await loadParams();
  assert.deepEqual(Object.keys(PRESETS), ['walking', 'standing']);
  assert.equal(defaultParams(), PRESETS.walking);
  for (const [name, preset] of Object.entries(PRESETS)) {
    assert.ok(Object.isFrozen(preset), name);
    assert.deepEqual(Object.keys(preset), [...PARAMS.map((s) => s.key), 'grass', 'stock'], name);
    assert.ok(Object.isFrozen(preset.grass) && Object.isFrozen(preset.stock), name);
    validateParams(preset, ARENA);
  }
  for (const spec of PARAMS.filter((s) => s.kind === 'structural')) {
    assert.equal(PRESETS.standing[spec.key], PRESETS.walking[spec.key], spec.key);
  }
});

test('switchedParams carries foot_role, seed, wind and every structural value from the current set', async () => {
  const { PARAMS, PRESETS, switchedParams } = await loadParams();
  const current = Object.freeze({ ...PRESETS.walking, foot_role: 'left_foot', seed: 7, h: 200, water_input: 333,
    wind_speed_mps: 9, wind_direction_deg: 270, gust_mps: 11 });
  const result = switchedParams(PRESETS.standing, current);
  const carried = ['foot_role', 'seed', 'wind_speed_mps', 'wind_direction_deg', 'gust_mps',
    ...PARAMS.filter((s) => s.kind === 'structural').map((s) => s.key)];
  assert.ok(carried.includes('h'));
  for (const spec of PARAMS) {
    const from = carried.includes(spec.key) ? current : PRESETS.standing;
    assert.equal(result[spec.key], from[spec.key], spec.key);
  }
  assert.equal(result.grass, PRESETS.standing.grass, 'the grass values come with the preset');
  assert.ok(Object.isFrozen(result));
  assert.notEqual(result, PRESETS.standing);
  assert.equal(current.water_input, 333);
});

test('seeding: 30 grass values, one seed worth and range, and fewer automatic seeds in standing', async () => {
  const { PRESETS } = await loadParams();
  for (const [name, rate] of [['walking', 400], ['standing', 15]]) {
    const { lambda_max: lambda, grass } = PRESETS[name];
    assert.deepEqual([lambda, grass.seed_worth, grass.seed_range_mm], [rate, 11.6, 1200], name);
    assert.equal(grass.seed_store, 10, name);
    assert.equal(Object.keys(grass).length, 30, name);
  }
});

test('each preset holds the grass defaults with its rates', async () => {
  const { PRESETS } = await loadParams();
  const { GRASS_RATES, grassDefaults } = await import('../public/worlds/glade/species/grass.mjs');
  for (const name of ['walking', 'standing']) {
    assert.deepEqual(PRESETS[name].grass, { ...grassDefaults(), ...GRASS_RATES[name] }, name);
  }
});

test('a faulty grass value passes the species error through; missing grass is named', async () => {
  const { defaultParams, validateParams } = await loadParams();
  const { SpeciesError } = await import('../public/worlds/glade/engine/species.mjs');
  const p = defaultParams();
  const bad = (grass) => ({ ...p, grass: { ...p.grass, ...grass } });
  assert.throws(() => validateParams(bad({ candidates: 2.5 }), ARENA),
    (err) => err instanceof SpeciesError && err.field === 'candidates' && err.message.includes('whole number'));
  assert.throws(() => validateParams(bad({ leaf_income: 0 }), ARENA), SpeciesError);
  assert.throws(() => validateParams(bad({ r: 1 }), ARENA), SpeciesError);
  const { grass, ...without } = p;
  assert.ok(grass);
  await assertParamError(() => validateParams(without, ARENA), 'grass', 'missing');
});

test('each preset holds the stock defaults with its rates', async () => {
  const { PRESETS } = await loadParams();
  const { STOCK_RATES, stockDefaults } = await import('../public/worlds/glade/species/stock.mjs');
  for (const name of ['walking', 'standing']) {
    assert.deepEqual(PRESETS[name].stock, { ...stockDefaults(), ...STOCK_RATES[name] }, name);
  }
});

test('the values of every species are checked, whatever the share of flowers', async () => {
  const { defaultParams, validateParams } = await loadParams();
  const { SpeciesError } = await import('../public/worlds/glade/engine/species.mjs');
  const p = defaultParams();
  for (const [share, other] of [[0, 'stock'], [1, 'grass']]) {
    const bad = (values) => ({ ...p, flower_share: share, [other]: { ...p[other], ...values } });
    await assertParamError(() => validateParams(bad({ seed_water: 0.2 }), ARENA), `${other}.seed_water`,
      'water_spawn_min');
    assert.throws(() => validateParams(bad({ r: 1 }), ARENA),
      (err) => err instanceof SpeciesError && err.field === 'r' && err.message.includes(other));
    const { [other]: dropped, ...without } = bad({});
    assert.ok(dropped);
    await assertParamError(() => validateParams(without, ARENA), other, 'missing');
  }
});

test('the flower share is 0.3 in both presets, and each keeps its own through a switch', async () => {
  const { PRESETS, switchedParams } = await loadParams();
  assert.deepEqual([PRESETS.walking.flower_share, PRESETS.standing.flower_share], [0.3, 0.3]);
  const current = Object.freeze({ ...PRESETS.walking, flower_share: 0.9 });
  const result = switchedParams(Object.freeze({ ...PRESETS.standing, flower_share: 0.6 }), current);
  assert.equal(result.flower_share, 0.6);
  assert.equal(result.stock, PRESETS.standing.stock);
});

test('a change of values makes only the species anew that they belong to', async () => {
  const { PRESETS } = await loadParams();
  const { SPECIES_NAMES, createSpeciesList, updatedSpeciesList } =
    await import('../public/worlds/glade/species/index.mjs');
  const params = PRESETS.walking;
  const before = createSpeciesList(params);
  assert.deepEqual(before.map(({ name }) => name), SPECIES_NAMES);
  SPECIES_NAMES.forEach((name, kind) => {
    const next = { ...params, [name]: { ...params[name], root_uptake: 0.2 } };
    const after = updatedSpeciesList(before, params, next);
    after.forEach((species, k) => assert.equal(species === before[k], k !== kind, `${name}: species ${k}`));
    assert.equal(after[kind].roots.uptake, 0.2);
  });
  const same = updatedSpeciesList(before, params, { ...params, flower_share: 0.7 });
  same.forEach((species, k) => assert.equal(species, before[k]));
});
