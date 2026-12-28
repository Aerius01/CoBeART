// The grass species: its values, the numbers of its leaves and side shoots, and how one plant grows.

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { loadEngine, SEEDS, DT, createBed, feed, run, livingLeaves } = require('./helpers/glade-engine-species.js');
const { posedLeaves } = require('./helpers/glade-leaf-records.js');

const load = async () => ({
  ...await loadEngine(),
  ...await import('../public/worlds/glade/species/grass.mjs'),
});

const close = (actual, expected, what) =>
  assert.ok(Math.abs(actual - expected) < 1e-12, `${what}: ${actual} is not ${expected}`);
const ORGANS = path.join(__dirname, '../public/worlds/glade/assets/organs');
const ten = SEEDS.slice(0, 10);
const mean = (xs) => xs.reduce((sum, x) => sum + x, 0) / xs.length;

/** A plant grown on as much water as it asks for. */
function grow(m, species, seed, seconds) {
  const bed = createBed(m, species, { widens: true });
  return { bed, plant: run(m, m.createPlant(species, seed), species, bed, seconds) };
}

test('the defaults give a valid species and the standing rates', async () => {
  const m = await load();
  const values = m.grassDefaults();
  const species = m.createGrass(values);
  assert.equal(m.validateSpecies(species), species);
  assert.deepEqual(Object.keys(values), m.GRASS_VALUES.map((spec) => spec.key));
  for (const [key, rate] of Object.entries(m.GRASS_RATES.standing)) assert.equal(values[key], rate, key);
  for (const spec of m.GRASS_VALUES) {
    assert.ok(spec.min <= spec.default && spec.default <= spec.max && spec.step > 0 && spec.description, spec.key);
    assert.equal(typeof spec.integer, 'boolean', spec.key);
    for (const [preset, rates] of Object.entries(m.GRASS_RATES)) {
      const rate = rates[spec.key];
      assert.ok(rate === undefined || (rate >= spec.min && rate <= spec.max), `${preset} ${spec.key} ${rate}`);
    }
  }
  assert.deepEqual(m.GRASS_VALUES.filter((spec) => spec.integer).map((spec) => spec.key), ['candidates']);
});

test('the values come in the four groups of the panel, in order', async () => {
  const { GRASS_VALUES } = await load();
  assert.deepEqual([...new Set(GRASS_VALUES.map((spec) => spec.group))],
    ['water', 'energy and light', 'decisions', 'shape']);
  const starts = GRASS_VALUES.filter((spec, i) => spec.group !== GRASS_VALUES[i - 1]?.group);
  assert.equal(starts.length, 4, 'a group is split');
});

test('the reference leaf and the variants are those of the committed assets', async () => {
  const m = await load();
  const { parseVat } = await import('../public/worlds/glade/render/vat.mjs');
  const { variants, reference } = m.createGrass(m.grassDefaults()).organs.leaf;
  const bytes = readFileSync(path.join(ORGANS, 'grass_leaf.vat.glb'));
  const vat = parseVat(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  for (const [block, full] of [['sheath_length', reference.sheath_m], ['blade_length', reference.blade_m]]) {
    const lengths = vat.blocks.get(block).raw;
    // The bake holds 32-bit floats.
    const grown = lengths.findIndex((length) => Math.abs(length - full) < 1e-6);
    assert.ok(Math.abs(lengths.at(-1) - full) < 1e-6, `${block} ends at ${lengths.at(-1)}, not ${full}`);
    assert.equal(vat.stageTimes[grown], reference.elongation_age, `${block} is full size at another age`);
  }
  assert.equal(reference.area_factor, 1);
  assert.deepEqual(variants, JSON.parse(readFileSync(path.join(ORGANS, 'grass_leaf/variants.json'), 'utf8')).variants);
});

test('every value reaches the species and its offers', async () => {
  const m = await load();
  const values = {
    root_uptake: 0.4, root_upkeep: 0.1, root_reach_mm: 90, root_cost_power: 2, leaf_water: 0.02, photo_share: 0.25, water_reserve: 0.3, seed_water: 0.03, wilt_water_s: 2,
    leaf_income: 3, leaf_upkeep: 0.2, energy_cap: 12, seed_store: 1, wilt_energy_s: 9,
    rate_base: 0.3, rate_hunger: 0.2, horizon_s: 2, water_value_min: 0.05, energy_value_min: 0.4, water_scarcity: 1.5,
    energy_scarcity: 0.6, recover_share: 0.45, candidates: 5, seed_worth: 2, seed_range_mm: 700, phyllochron_s: 0.5, fade_s: 3, shoot_lean_deg: 40,
    leaf_rise_mm: 10, crown_spacing_mm: 9,
  };
  for (const [key, def] of Object.entries(m.grassDefaults())) assert.notEqual(values[key], def, key);
  const species = m.createGrass(values);
  assert.deepEqual([species.phyllochron_s, species.shoot_lean_deg], [0.5, 40]);
  assert.deepEqual(species.water, { reserve_max: 0.3, wilt_s: 2 });
  assert.deepEqual(species.roots, { uptake: 0.4, upkeep: 0.1, water: 0, reach_mm: 90, cost_power: 2 });
  assert.deepEqual(species.energy, { store_max: 12, wilt_s: 9 });
  assert.deepEqual(species.seedling, { water: 0.03, energy: 1, leaf_area: 0.09 });
  assert.deepEqual(species.seeds, { worth: 2, range_mm: 700 });
  assert.deepEqual(species.decisions, {
    rates: { base: 0.3, hunger: 0.2 }, horizon_s: 2, value_min: { water: 0.05, energy: 0.4 },
    scarcity: { water: 1.5, energy: 0.6 }, recover_share: 0.45, candidates: 5, leaf_size: 1,
  });
  const { flows, fade_s } = species.organs.leaf;
  assert.deepEqual([flows.income, flows.upkeep, fade_s], [3, 0.2, 3]);
  close(flows.photoWater, 0.005, 'water of photosynthesis');
  close(flows.water, 0.015, 'water a leaf always uses');
  const shoot = { kind: 'S', order: 2, base: [0, 0, 0], azimuth: 0, splay: 0 };
  const ctx = { species, shoot, newestRank: 6 };
  const old = species.rules.A({ kind: 'A', rank: 7 }, ctx);
  close(old.produce(() => 0.5)[0].sheath_m, (0.08 + 2 * 0.01) * 0.9, 'sheath of an old leaf');
  const base = species.rules.B({ kind: 'B', rank: 1, azimuth: 0 }, ctx).produce(() => 0.5)[1].base;
  close(Math.hypot(base[0], base[1]), 0.009, 'crown spacing');
});

test('values that are missing, unknown, not finite, out of range or not whole are named', async () => {
  const m = await load();
  const values = m.grassDefaults();
  const rejects = (changes, pattern) => assert.throws(() => m.createGrass({ ...values, ...changes }),
    (err) => err.name === 'SpeciesError' && pattern.test(err.message));
  const { fade_s: _, ...missing } = values;
  assert.throws(() => m.createGrass(missing), /fade_s is missing; the default is 1/);
  rejects({ colour: 1 }, /colour is not a value of the grass \(given 1\); remove it/);
  rejects({ leaf_income: 0 }, /leaf_income is 0; give a finite number from 0.1 to 20/);
  rejects({ root_uptake: NaN }, /root_uptake is NaN/);
  rejects({ fade_s: '1' }, /fade_s is 1; give a finite number/);
  rejects({ candidates: 2.5 }, /candidates is 2.5; give a whole number from 1 to 8/);
  rejects({ seed_store: 5, energy_cap: 4 }, /seed_store is 5, above energy_cap 4; lower seed_store to 4 or raise/);
  assert.doesNotThrow(() => m.createGrass({ ...values, seed_store: 4, energy_cap: 4 }));
});

test('leaves of ranks 1, 3, 5, 6, 8 and 9 have the hand-computed area, scale and sheath', async () => {
  const m = await load();
  const species = m.createGrass(m.grassDefaults());
  // rank, order, blade length, sheath without jitter in m; the size is the area, the length squared
  const cases = [
    [1, 0, 0.3, 0.02], [3, 0, 0.65, 0.05], [5, 0, 1, 0.08], [6, 0, 1, 0.086], [8, 0, 1, 0.098], [9, 0, 1, 0.104],
    [1, 1, 0.27, 0.018], [3, 1, 0.585, 0.045], [5, 1, 0.9, 0.072], [6, 1, 0.9, 0.0774], [9, 1, 0.9, 0.0936],
    [8, 2, 0.9, 0.0882],
  ];
  for (const [rank, order, length, sheath] of cases) {
    const what = `rank ${rank} order ${order}`;
    const shoot = { kind: 'S', order, base: [0, 0, 0], azimuth: 1, splay: 0 };
    const ctx = { species, shoot, newestRank: rank - 1 };
    const build = species.rules.A({ kind: 'A', rank }, ctx);
    const [low, bud, apex] = build.produce(() => 0);
    const [high] = build.produce(() => 1 - 1e-13);
    close(low.size, length ** 2, `${what} size`);
    close(high.size, length ** 2, `${what} size`);
    close(low.scale, length * 0.9, `${what} least scale`);
    assert.ok(Math.abs(high.scale - length * 1.1) < 1e-9, `${what} greatest scale`);
    close(low.sheath_m, sheath * 0.85, `${what} least sheath`);
    assert.ok(Math.abs(high.sheath_m - sheath * 1.15) < 1e-9, `${what} greatest sheath`);
    close(low.angle_offset, -5 * Math.PI / 180, `${what} angle offset`);
    const turn = low.azimuth - (1 + (rank - 1) * Math.PI - 0.45);
    assert.ok(Math.abs(Math.sin(turn / 2)) < 1e-9, `${what} azimuth`);
    assert.deepEqual([low.variant, high.variant], [0, 3]);
    assert.deepEqual(bud, { kind: 'B', rank, azimuth: low.azimuth });
    assert.deepEqual(apex, { kind: 'A', rank: rank + 1 });
  }
});

test('an apex always offers, a bud once its shoot has three younger leaves', async () => {
  const m = await load();
  const species = m.createGrass(m.grassDefaults());
  const shoot = { kind: 'S', order: 0, base: [0, 0, 0], azimuth: 0, splay: 0 };
  const ctx = { species, shoot, newestRank: 4 };
  assert.equal(species.rules.A({ kind: 'A', rank: 5 }, ctx).action, 'leaf');
  assert.equal(species.rules.B({ kind: 'B', rank: 2, azimuth: 0 }, ctx), null);
  assert.equal(species.rules.B({ kind: 'B', rank: 1, azimuth: 0 }, ctx).action, 'side shoot');
});

/** The side shoot of the bud of rank `rank` at azimuth 0.2, built with every draw equal to `u`. */
function sideShoot(species, parent, rank, u) {
  const ctx = { species, shoot: parent, newestRank: rank + 3 };
  const [open, side, leaf, bud, apex, shut] = species.rules.B({ kind: 'B', rank, azimuth: 0.2 }, ctx).produce(() => u);
  assert.deepEqual([open.kind, side.kind, leaf.kind, bud.kind, apex.kind, shut.kind], ['[', 'S', 'L', 'B', 'A', ']']);
  assert.deepEqual([side.order, leaf.rank, apex.rank], [parent.order + 1, 1, 2]);
  close(leaf.size, 0.27 ** 2, 'first side leaf');
  return side;
}

/** Checks azimuth, splay and base of a side shoot whose draws are all at one end. */
function checkSideShoot(side, parent, direction, sign, end, distance, what) {
  const rad = Math.PI / 180;
  const azimuth = direction + sign * (50 + end * 15) * rad;
  const off = Math.atan2(Math.sin(side.azimuth - azimuth), Math.cos(side.azimuth - azimuth));
  assert.ok(Math.abs(off) < 1e-9 && Math.abs(side.azimuth) <= Math.PI, `${what} azimuth ${side.azimuth}`);
  assert.ok(Math.abs(side.splay - (12 + end * 4) * rad) < 1e-9, `${what} splay`);
  const expected = [parent.base[0] + distance * Math.cos(azimuth), parent.base[1] + distance * Math.sin(azimuth), 0];
  side.base.forEach((x, i) => assert.ok(Math.abs(x - expected[i]) < 1e-9, `${what} base ${side.base}`));
}

test('side shoots of the main shoot turn off their leaf, alternating, further out each round of 4', async () => {
  const m = await load();
  const species = m.createGrass(m.grassDefaults());
  const parent = { kind: 'S', order: 0, base: [0, 0, 0], azimuth: 0, splay: 0 };
  // bud rank, side of the leaf it turns to, distance in m
  const cases = [[1, 1, 0.0065], [3, -1, 0.0065], [5, 1, 0.00975], [7, -1, 0.00975], [9, 1, 0.013]];
  for (const [rank, sign, distance] of cases) {
    for (const [u, end] of [[0, -1], [1 - 1e-13, 1]]) {
      checkSideShoot(sideShoot(species, parent, rank, u), parent, 0.2, sign, end, distance, `rank ${rank}`);
    }
  }
  const [main] = species.axiom(() => 0.75).produce(() => 0.75);
  assert.deepEqual([main.order, main.splay, main.base], [0, 0, [0, 0, 0]]);
  close(main.azimuth, Math.PI / 2, 'main azimuth');
});

test('side shoots further out point away from the plant origin, further out each round of 2', async () => {
  const m = await load();
  const species = m.createGrass(m.grassDefaults());
  const cases = [[1, 1, 0.0065], [2, -1, 0.0065], [3, 1, 0.00975]];
  for (const [order, base] of [[1, [0.006, 0.004, 0]], [2, [-0.003, -0.011, 0]]]) {
    const parent = { kind: 'S', order, base, azimuth: 1, splay: 0.2 };
    for (const [rank, sign, distance] of cases) {
      for (const [u, end] of [[0, -1], [1 - 1e-13, 1]]) {
        const side = sideShoot(species, parent, rank, u);
        const outward = Math.atan2(base[1], base[0]);
        checkSideShoot(side, parent, outward, sign, end, distance, `order ${order} rank ${rank}`);
      }
    }
  }
});

/**
 * Share of the stems (shoots with living leaves) that stand within 5 mm of another, and their number per plant, over
 * 40 plants grown for 30 s, left without water for 2 s and grown again for 20 s.
 */
function stemsAfterRegrowth(m, spacing) {
  const species = m.createGrass({ ...m.grassDefaults(), crown_spacing_mm: spacing, seed_worth: 0 });
  let stems = 0;
  let crowded = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const { plant, bed } = grow(m, species, seed, 30);
    run(m, plant, species, bed, 2, 0);
    run(m, plant, species, bed, 20);
    const bases = plant.shoots.filter((shoot) => shoot.leaves.some(m.isAlive)).map((shoot) => shoot.symbol.base);
    stems += bases.length;
    crowded += bases.filter((a, i) => bases.some((b, j) => i !== j && Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.005))
      .length;
  }
  return { perPlant: stems / 40, crowded: crowded / stems };
}

test('after a dry spell and regrowth the crown spacing keeps a third of the stems clear of the others', async () => {
  const m = await load();
  const { perPlant, crowded } = stemsAfterRegrowth(m, m.grassDefaults().crown_spacing_mm);
  console.log(`stems after regrowth: ${perPlant} per plant, ${(100 * crowded).toFixed(1)}% within 5 mm of another`);
  assert.ok(perPlant >= 12 && perPlant <= 18, `${perPlant} stems per plant`);
  assert.ok(crowded < 0.7, `${crowded} of the stems are crowded`);
  // Side shoots 4 mm from their parent's base put nearly every stem within 5 mm of another.
  assert.ok(stemsAfterRegrowth(m, 4).crowded > 0.9);
});

test('a lone plant grows to its full size in seconds and then stops, in both presets', async () => {
  const m = await load();
  for (const [preset, seconds, least, most, size] of [['standing', 50, 2, 10, 17.8], ['walking', 25, 0.5, 5, 15.4]]) {
    const species = m.createGrass({ ...m.grassDefaults(), ...m.GRASS_RATES[preset], seed_worth: 0 });
    const sizes = [];
    const times = [];
    for (const seed of ten) {
      const plant = m.createPlant(species, seed);
      const bed = createBed(m, species, { widens: true });
      const series = [];
      let late = 0;
      for (let k = 0; k < seconds / DT; k++) {
        const { births } = feed(m, plant, species, bed);
        if (k * DT > 0.75 * seconds) late += births;
        series.push(m.livingSize(plant));
      }
      assert.equal(late, 0, `${preset} seed ${seed}: ${late} leaves born in the last quarter`);
      sizes.push(series.at(-1));
      times.push(series.findIndex((size) => size >= 0.9 * series.at(-1)) * DT);
    }
    console.log(`${preset}: living area ${mean(sizes).toFixed(1)}, 90% after ${mean(times).toFixed(1)} s`);
    // The sizes are the prototype's, of lone plants that buy roots and pay for no seeds.
    assert.ok(Math.abs(mean(sizes) / size - 1) < 0.1, `${preset}: ${mean(sizes)}`);
    assert.ok(mean(times) > least && mean(times) < most, `${preset}: ${mean(times)} s`);
  }
});

/** Seeds a lone well-watered plant releases in `seconds`. */
function seedsReleased(m, species, seed, seconds) {
  const plant = m.createPlant(species, seed);
  const bed = createBed(m, species, { widens: true });
  let released = 0;
  for (let k = 0; k < seconds / DT; k++) {
    feed(m, plant, species, bed);
    if (!m.hasRipeSeed(plant)) continue;
    m.releaseSeed(plant);
    released++;
  }
  return released;
}

test('a lone grass plant seeds within 40 s at the defaults and never at seed_worth 6, in both presets', async () => {
  const m = await load();
  for (const preset of ['standing', 'walking']) {
    const values = { ...m.grassDefaults(), ...m.GRASS_RATES[preset] };
    const counts = (species) => ten.map((seed) => seedsReleased(m, species, seed, 40));
    const atDefaults = counts(m.createGrass(values));
    assert.ok(atDefaults.every((n) => n > 0), `${preset} at the defaults: ${atDefaults}`);
    const below = counts(m.createGrass({ ...values, seed_worth: 6 }));
    assert.ok(below.every((n) => n === 0), `${preset} at seed_worth 6: ${below}`);
    console.log(`${preset}: seeds in 40 s ${atDefaults}`);
  }
});

test('every value at its minimum and maximum grows for 20 s or is rejected with its name', async () => {
  const m = await load();
  const rejected = [];
  for (const spec of m.GRASS_VALUES) {
    for (const end of [spec.min, spec.max]) {
      const values = { ...m.grassDefaults(), [spec.key]: end };
      let species;
      try {
        species = m.createGrass(values);
      } catch (err) {
        assert.equal(err.name, 'SpeciesError');
        assert.ok(err.message.includes(spec.key) && /raise|lower|give/.test(err.message), err.message);
        rejected.push(`${spec.key}=${end}`);
        continue;
      }
      const { plant } = grow(m, species, 1, 20);
      const records = new Float32Array(16 * m.leafCount(plant));
      posedLeaves(m, plant, species, 0.5, 0, records, 0);
      assert.ok(records.every(Number.isFinite), `${spec.key}=${end}`);
    }
  }
  assert.deepEqual(rejected, ['energy_cap=1']);
});

test('the store of a lone plant never exceeds its cap, also when a lost leaf gives back all it cost', async () => {
  const m = await load();
  for (const changes of [{}, { recover_share: 1 }]) {
    const species = m.createGrass({ ...m.grassDefaults(), ...changes });
    const plant = m.createPlant(species, 1);
    const bed = createBed(m, species, { widens: true });
    for (let k = 0; k < 60 / DT; k++) {
      feed(m, plant, species, bed);
      assert.ok(plant.energy <= species.energy.store_max + 1e-9, `step ${k}: ${plant.energy}`);
    }
  }
});

test('a plant survives switching between standing and walking, and both books stay closed', async () => {
  const m = await load();
  const species = ['standing', 'walking'].map((name) =>
    m.createGrass({ ...m.grassDefaults(), ...m.GRASS_RATES[name] }));
  for (const seed of ten) {
    const plant = m.createPlant(species[0], seed);
    const bed = createBed(m, species[0], { widens: true });
    let births = 0;
    for (let k = 0; k < 360; k++) {
      // 8 s of each preset in turn, with a shortage across a switch.
      const current = species[Math.floor(k / 48) % 2];
      const [water, energy] = [plant.water, m.plantEnergy(plant)];
      const step = feed(m, plant, current, bed, k > 188 && k < 194 ? 0 : 1);
      assert.ok(Math.abs(plant.water - (water + step.water - step.waterUsed - step.waterLost)) < 1e-12,
        `water, seed ${seed} step ${k}`);
      assert.ok(Math.abs(m.plantEnergy(plant) - (energy + step.energyMade - step.energyUsed - step.energyLost)) < 1e-9,
        `energy, seed ${seed} step ${k}`);
      births += step.births;
    }
    assert.ok(!plant.dead && births > 10 && livingLeaves(plant).length > 5, `seed ${seed}: ${births} births`);
  }
});
