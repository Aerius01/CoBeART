// The grass species: its values, the numbers of its leaves and side shoots, and how one plant grows.

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const {
  loadEngine, SEEDS, DT, L, addFlower, createBed, fixedSpecies, flowerSymbol, shootSymbol, feed, run, livingLeaves,
  held, checkBooks, checkSlots, checkSizes, isBare, optionsOf, seededRandom,
} = require('./helpers/glade-engine-species.js');
const { compareRest, droughts, scattered } = require('./helpers/glade-engine-lives.js');
const { withoutEars } = require('./helpers/glade-sim');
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
  assert.deepEqual(m.GRASS_VALUES.filter((spec) => spec.integer).map((spec) => spec.key), ['candidates', 'ear_place']);
});

test('the values come in the five groups of the panel, in order', async () => {
  const { GRASS_VALUES } = await load();
  assert.deepEqual([...new Set(GRASS_VALUES.map((spec) => spec.group))],
    ['water', 'energy and light', 'reproduction', 'decisions', 'shape']);
  const starts = GRASS_VALUES.filter((spec, i) => spec.group !== GRASS_VALUES[i - 1]?.group);
  assert.equal(starts.length, 5, 'a group is split');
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
    root_uptake: 0.4, root_upkeep: 0.1, root_water: 0.002, root_reach_mm: 90, root_cost_power: 2, leaf_water: 0.02,
    photo_share: 0.25, ear_water: 0.003, water_reserve: 0.3, seed_water: 0.03, wilt_water_s: 2,
    leaf_income: 3, leaf_upkeep: 0.2, ear_cost: 5, ear_upkeep: 0.02, energy_cap: 12, seed_store: 1, wilt_energy_s: 9,
    rate_base: 0.3, rate_hunger: 0.2, horizon_s: 2, water_value_min: 0.05, energy_value_min: 0.4, water_scarcity: 1.5,
    energy_scarcity: 0.6, recover_share: 0.45, candidates: 5, memory_s: 20, wish: 0.2, need_steepness: 6,
    need_offset: 4, need_min: 0.1, seed_rate: 0.3, seed_reserve_s: 1, seed_range_mm: 700, phyllochron_s: 0.5, fade_s: 3,
    shoot_lean_deg: 40, leaf_rise_mm: 10, ear_place: 2, crown_spacing_mm: 9,
  };
  for (const [key, def] of Object.entries(m.grassDefaults())) assert.notEqual(values[key], def, key);
  const species = m.createGrass(values);
  assert.deepEqual([species.phyllochron_s, species.shoot_lean_deg], [0.5, 40]);
  assert.deepEqual(species.water, { reserve_max: 0.3, wilt_s: 2 });
  assert.deepEqual(species.roots, { uptake: 0.4, upkeep: 0.1, water: 0.002, reach_mm: 90, cost_power: 2 });
  assert.deepEqual(species.energy, { store_max: 12, wilt_s: 9 });
  assert.deepEqual(species.seedling, { water: 0.03, energy: 1, leaf_area: 0.09 });
  assert.deepEqual(species.seeds, { range_mm: 700 });
  assert.deepEqual(species.reproduction, {
    wish: 0.2, steepness: 6, offset: 4, least: 0.1, seed_rate: 0.3, reserve_s: 1, memory_s: 20,
  });
  const { cost, flows: ofEar, fade_s: earFade, drawn } = species.organs.flower;
  assert.deepEqual([cost, ofEar, earFade, drawn], [5, { water: 0.003, upkeep: 0.02 }, 3, false]);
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
  const actions = [1, 2].map((rank) => [species.rules.B({ kind: 'B', rank, azimuth: 0 }, ctx)].flat()
    .map(({ action }) => action));
  assert.deepEqual(actions, [['side shoot'], ['side shoot', 'ear']]);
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

test('from ear_place on a bud offers an ear beside its side shoot, a flower that leaves no place behind', async () => {
  const m = await load();
  const species = m.createGrass(m.grassDefaults());
  const { ear_place: place } = m.grassDefaults();
  const shoot = { kind: 'S', order: 1, base: [0, 0, 0], azimuth: 0, splay: 0 };
  const offer = (rank, newestRank) =>
    species.rules.B({ kind: 'B', rank, azimuth: 0.7 }, { species, shoot, newestRank });
  assert.equal(offer(place - 1, 20).action, 'side shoot');
  assert.equal(offer(place, place + 2), null, 'not due yet');
  const [side, ear] = offer(place, place + 3);
  assert.deepEqual([side.action, ear.action], ['side shoot', 'ear']);
  const [flower, ...rest] = ear.produce(() => 0.5);
  assert.deepEqual([flower.kind, flower.rank, flower.azimuth, rest], ['F', place, 0.7, []]);
});

/** The side shoot of the bud of rank `rank` at azimuth 0.2, built with every draw equal to `u`. */
function sideShoot(species, parent, rank, u) {
  const ctx = { species, shoot: parent, newestRank: rank + 3 };
  const [build] = [species.rules.B({ kind: 'B', rank, azimuth: 0.2 }, ctx)].flat();
  const [open, side, leaf, bud, apex, shut] = build.produce(() => u);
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
  // Without ears, which take the place of side shoots, so that there are stems enough to crowd.
  const species = withoutEars(m.createGrass({ ...m.grassDefaults(), crown_spacing_mm: spacing }));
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
  assert.ok(perPlant >= 10 && perPlant <= 18, `${perPlant} stems per plant`);
  assert.ok(crowded < 0.7, `${crowded} of the stems are crowded`);
  // Side shoots 4 mm from their parent's base put nearly every stem within 5 mm of another.
  assert.ok(stemsAfterRegrowth(m, 4).crowded > 0.9);
});

test('a lone plant grows to its full size in seconds and then stops, in both presets', async () => {
  const m = await load();
  for (const [preset, seconds, least, most, size] of [['standing', 50, 1, 10, 15], ['walking', 25, 0.5, 5, 12.5]]) {
    const species = m.createGrass({ ...m.grassDefaults(), ...m.GRASS_RATES[preset] });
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

/** The grass at the rates of a preset. */
const grassAt = (m, preset, over = {}) =>
  m.createGrass({ ...m.grassDefaults(), ...m.GRASS_RATES[preset], ...over });

/**
 * Lives a well-watered plant for `seconds` under a leaf area index of `shade`. Returns the seeds it released, the
 * living leaves it had at its first ear, null without one, the most energy it ever held in a seed, and the plant.
 */
function lifeOf(m, species, seed, seconds, shade = 0) {
  const plant = m.createPlant(species, seed);
  const bed = createBed(m, species, { widens: true });
  m.addCanopy(bed.map, shade);
  let released = 0;
  let firstEar = null;
  let mostPaid = 0;
  for (let k = 0; k < seconds / DT && !plant.dead; k++) {
    feed(m, plant, species, bed);
    if (firstEar === null && plant.index.flowers.length > 0) firstEar = plant.index.leaves.length;
    mostPaid = Math.max(mostPaid, m.paidForSeed(plant));
    if (!m.hasRipeSeed(plant)) continue;
    m.releaseSeed(plant);
    released++;
  }
  return { plant, released, firstEar, mostPaid };
}

test('a lone grass plant grows many leaves before its first ear and then seeds, without ears never, in both presets',
  async () => {
    const m = await load();
    for (const preset of ['standing', 'walking']) {
      const species = grassAt(m, preset);
      const lives = ten.map((seed) => lifeOf(m, species, seed, 40));
      const seeds = lives.map(({ released }) => released);
      const firsts = lives.map(({ firstEar }) => firstEar);
      console.log(`${preset}: seeds in 40 s ${seeds}, leaves at the first ear ${firsts}`);
      assert.ok(seeds.every((n) => n > 0), `${preset}: ${seeds} seeds`);
      assert.ok(firsts.every((leaves) => leaves !== null && leaves >= 10), `${preset}: first ears at ${firsts} leaves`);
      const none = ten.map((seed) => lifeOf(m, withoutEars(species), seed, 40).released);
      assert.ok(none.every((n) => n === 0), `${preset} without ears: ${none}`);
    }
  });

test('no seedling dies of the seeds it pays for: in light and half shade it lives, and where no leaf pays it spends ' +
  'nothing on seeds, in both presets', async () => {
  const m = await load();
  for (const preset of ['standing', 'walking']) {
    const species = grassAt(m, preset);
    for (const shade of [0, 1]) {
      const lives = SEEDS.map((seed) => lifeOf(m, species, seed, 40, shade));
      assert.ok(lives.every(({ plant }) => !plant.dead && livingLeaves(plant).length > 0),
        `${preset} under ${shade}: leaves ${lives.map(({ plant }) => livingLeaves(plant).length)}`);
    }
    // Under this shade even grass without ears loses its leaves.
    for (const seed of SEEDS) {
      const [one, other] = [species, withoutEars(species)].map((of) => lifeOf(m, of, seed, 40, 2.5));
      const read = ({ plant, released }) =>
        [plant.time, plant.energy, plant.units, livingLeaves(plant).length, m.paidForSeed(plant), released];
      assert.deepEqual(read(one), read(other), `${preset} seed ${seed}`);
      assert.equal(one.mostPaid, 0, `${preset} seed ${seed} pays for seeds`);
    }
  }
});

/** Sets of random values the books are checked for, per preset. */
const RANDOM_SETS = 20;

test('water and energy balance after every step of whole lives with droughts, in both presets and at random values',
  async () => {
    const m = await load();
    const draw = seededRandom(3);
    const seen = { unitsLost: 0, leafless: 0, regrown: 0, eared: 0, gone: 0 };
    for (let life = 0; life < 2 * (ten.length + RANDOM_SETS); life++) {
      const preset = life % 2 ? 'walking' : 'standing';
      const values = { ...m.grassDefaults(), ...m.GRASS_RATES[preset] };
      const species = m.createGrass(life < 2 * ten.length ? values : scattered(m.GRASS_VALUES, values, draw));
      const plant = m.createPlant(species, life);
      const bed = createBed(m, species, { widens: true });
      const shareOf = droughts(draw);
      let before = held(m, plant);
      const turn = (share, what) => {
        const { units, index: { leaves: { length: leaves } } } = plant;
        const result = feed(m, plant, species, bed, share);
        checkBooks(m, plant, before, result, result.water, what);
        checkSlots(m, plant, what);
        checkSizes(plant, what);
        before = held(m, plant);
        if (plant.dead) return;
        seen.unitsLost += plant.units < units;
        seen.leafless += plant.index.leaves.length === 0;
        seen.regrown += leaves === 0 && plant.index.leaves.length > 0;
      };
      for (let k = 0; k < 500 && !plant.dead; k++) turn(k < 120 ? 1 : shareOf(), `life ${life} step ${k}`);
      seen.eared += plant.flowers.length > 0;
      for (let k = 0; !plant.gone; k++) {
        assert.ok(k < 6 * 100, `life ${life} goes on without water: ${m.plantString(plant)}`);
        turn(0, `life ${life} dry step ${k}`);
      }
      seen.gone++;
      assert.equal(m.plantEnergy(plant), 0);
      assert.ok(isBare(bed), `life ${life} left shade`);
    }
    assert.ok(Object.values(seen).every((n) => n >= 10), JSON.stringify(seen));
  });

test('through droughts and changing shade a resting plant does what one that must decide does, of the grass alone ' +
  'and of both species', async () => {
  const m = { ...await load(), ...await import('../public/worlds/glade/species/stock.mjs') };
  const draw = seededRandom(5);
  const grass = (preset) => {
    const values = { ...m.grassDefaults(), ...m.GRASS_RATES[preset] };
    return m.createGrass(scattered(m.GRASS_VALUES, values, draw));
  };
  const stock = (preset) => {
    const values = { ...m.stockDefaults(), ...m.STOCK_RATES[preset] };
    return m.createStock(scattered(m.STOCK_VALUES, values, draw));
  };
  for (const [what, kinds] of [['grass', [grass]], ['mix', [grass, stock]]]) {
    let life = 0;
    const settings = () => {
      const k = life++;
      return kinds[(k >> 1) % kinds.length](k % 2 ? 'walking' : 'standing');
    };
    const seen = compareRest(m, draw, 80, () => {
      const shareOf = droughts(draw);
      let shade = 0;
      return () => {
        if (draw() < 0.05) shade = 0.5 * draw();
        return { shade, share: shareOf() };
      };
    }, settings);
    const shown = `${what}: ${JSON.stringify(seen)}`;
    console.log(`resting turns, ${shown}`);
    assert.ok(seen.rested > 300 && seen.decided > 600 && seen.withFlowers > 200 && seen.paidSeed > 100, shown);
    // The prices may move by 2% before a plant decides.
    assert.ok(seen.dropped + seen.paid <= 0.01 * seen.rested && seen.bestRatio < 1.03, shown);
  }
});

test('an ear in the axil of an old leaf keeps the buds of younger leaves offering', async () => {
  const m = await load();
  // The main shoot of six leaves with their buds, an ear in the stead of the first.
  const leaves = [1, 2, 3, 4, 5, 6].flatMap((rank) => [{ ...L(), rank }, { kind: 'B', rank, azimuth: 0 }]);
  const species = addFlower(fixedSpecies([shootSymbol(0, [0, 0, 0], 0, 0), ...leaves], { seedWater: 0.1 }));
  const plant = m.createPlant(species, 1);
  const { produce } = species.axiom();
  const symbols = produce(() => 0.5);
  plant.leaves.forEach((leaf, i) => { leaf.rank = i + 1; });
  assert.equal(symbols.length, 13);
  const bud = plant.symbols.find(({ kind, rank }) => kind === 'B' && rank === 1);
  m.buildAt(plant, [{ place: bud, symbols: [flowerSymbol(() => 0.5, 1, 1)], cost: 4 }]);
  feed(m, plant, species, createBed(m, species));
  const offering = plant.symbols.filter((symbol) => symbol.kind === 'B' && optionsOf(symbol).length > 0);
  assert.deepEqual(offering.map(({ rank }) => rank), [2, 3]);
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
