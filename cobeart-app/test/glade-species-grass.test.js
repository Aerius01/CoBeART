// The grass species: its values, the numbers of its leaves and side shoots, and how one plant grows.

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { loadEngine, SEEDS } = require('./helpers/glade-engine-species.js');

const load = async () => ({
  ...await loadEngine(),
  ...await import('../public/worlds/glade/species/grass.mjs'),
});

const DT = 1 / 6;
const close = (actual, expected, what) =>
  assert.ok(Math.abs(actual - expected) < 1e-12, `${what}: ${actual} is not ${expected}`);
const ORGANS = path.join(__dirname, '../public/worlds/glade/assets/organs');
const ten = SEEDS.slice(0, 10);
const mean = (xs) => xs.reduce((sum, x) => sum + x, 0) / xs.length;

function grow(m, species, values, seed, seconds) {
  const plant = m.createPlant(species, seed, [values.seed_energy]);
  for (let k = 0; k < Math.round(seconds / DT); k++) m.stepPlant(plant, species, m.demand(plant, species, DT), DT);
  return plant;
}

test('the defaults give a valid species and the standing rates', async () => {
  const m = await load();
  const values = m.grassDefaults();
  const species = m.createGrass(values);
  assert.equal(m.validateSpecies(species), species);
  assert.deepEqual(Object.keys(values), m.GRASS_VALUES.map((spec) => spec.key));
  for (const [key, rate] of Object.entries(m.GRASS_RATES.standing)) assert.equal(values[key], rate, key);
  close(species.organs.leaf.upkeep[0], 0.15 * 0.05, 'upkeep of a full-size leaf');
  for (const spec of m.GRASS_VALUES) {
    assert.ok(spec.min <= spec.default && spec.default <= spec.max && spec.step > 0 && spec.description, spec.key);
  }
  assert.ok(m.GRASS_VALUES.find((spec) => spec.key === 'upkeep').min > 0, 'no slider reaches upkeep 0');
});

test('the reference leaf and the variants are those of the committed assets', async () => {
  const m = await load();
  const { parseVat } = await import('../public/worlds/glade/render/grass/vat.mjs');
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
  assert.deepEqual(variants, JSON.parse(readFileSync(path.join(ORGANS, 'grass_leaf/variants.json'), 'utf8')).variants);
});

test('every value reaches the species and its offers', async () => {
  const m = await load();
  // seed_energy pays the first leaf at this leaf_cost, the default seed_energy does not.
  const values = {
    absorb_max: 0.4, upkeep: 0.6, phyllochron_s: 0.5, wilt_s: 2, fade_s: 3, transfer_share: 0.45,
    shoot_lean_deg: 40, reserve: 0.3, leaf_cost: 0.08, seed_energy: 0.03, leaf_weight: 2, side_weight: 0.7,
    generation_factor: 0.8,
  };
  for (const [key, def] of Object.entries(m.grassDefaults())) assert.notEqual(values[key], def, key);
  const species = m.createGrass(values);
  assert.deepEqual(
    [species.absorb_max, species.reserve_max, species.phyllochron_s, species.shoot_lean_deg],
    [[0.4], [0.3], 0.5, 40]);
  const { cost, upkeep, wilt_s, fade_s, transfer_share } = species.organs.leaf;
  assert.deepEqual([cost, wilt_s, fade_s, transfer_share], [[0.08], 2, 3, 0.45]);
  close(upkeep[0], 0.6 * 0.08, 'upkeep of a full-size leaf');
  const shoot = { kind: 'S', order: 2, base: [0, 0, 0], azimuth: 0, splay: 0 };
  const ctx = { species, shoot, newestRank: 6, newestAge: 2 };
  const leaf = species.rules.A({ kind: 'A', rank: 3 }, ctx);
  close(leaf.weight, 2, 'leaf weight');
  close(leaf.cost[0], 0.65 * 0.9 * 0.08, 'leaf cost');
  const side = species.rules.B({ kind: 'B', rank: 1, azimuth: 0 }, ctx);
  close(side.weight, 0.7 * 0.8 ** 2, 'side shoot weight');
  close(side.cost[0], 0.3 * 0.9 * 0.08, 'side shoot cost');
});

test('values that are missing, unknown, not finite, out of range or in conflict are named', async () => {
  const m = await load();
  const values = m.grassDefaults();
  const rejects = (changes, pattern) => assert.throws(() => m.createGrass({ ...values, ...changes }),
    (err) => err.name === 'SpeciesError' && pattern.test(err.message));
  const { wilt_s: _, ...missing } = values;
  assert.throws(() => m.createGrass(missing), /wilt_s is missing; the default is 1/);
  rejects({ colour: 1 }, /colour is not a grass value.*remove it/);
  rejects({ upkeep: 0 }, /upkeep is 0; give a finite number from 0.02 to 3/);
  rejects({ absorb_max: NaN }, /absorb_max is NaN/);
  rejects({ fade_s: '1' }, /fade_s is 1; give a finite number/);
  rejects({ reserve: 0.04 }, /reserve is 0.04 E, below leaf_cost 0.05 E.*raise reserve or lower leaf_cost/);
  rejects({ seed_energy: 0.01 }, /seed_energy is 0.01 E, below the 0.015 E.*raise seed_energy or lower leaf_cost/);
});

test('a seed_energy that pays the first leaf but for rounding is accepted', async () => {
  const m = await load();
  const values = { ...m.grassDefaults(), leaf_cost: 0.17, reserve: 0.17, seed_energy: 0.051 };
  const species = m.createGrass(values);
  assert.equal(m.createPlant(species, 1, [values.seed_energy]).leaves.length, 1);
  assert.throws(() => m.createGrass({ ...values, seed_energy: 0.05 }), /seed_energy is 0.05 E, below the 0.051 E/);
});

test('leaves of ranks 1, 3, 5 and 8 have the hand-computed size, cost, scale and sheath', async () => {
  const m = await load();
  const species = m.createGrass(m.grassDefaults());
  // rank, order, size, sheath without jitter in m
  const cases = [
    [1, 0, 0.3, 0.02], [3, 0, 0.65, 0.05], [5, 0, 1, 0.08], [8, 0, 1, 0.08],
    [1, 1, 0.27, 0.018], [3, 1, 0.585, 0.045], [5, 1, 0.9, 0.072], [8, 2, 0.9, 0.072],
  ];
  for (const [rank, order, size, sheath] of cases) {
    const what = `rank ${rank} order ${order}`;
    const shoot = { kind: 'S', order, base: [0, 0, 0], azimuth: 1, splay: 0 };
    const ctx = { species, shoot, newestRank: rank - 1, newestAge: 30 };
    const build = species.rules.A({ kind: 'A', rank }, ctx);
    close(build.cost[0], size * 0.05, `${what} cost`);
    const [low, bud, apex] = build.produce(() => 0);
    const [high] = build.produce(() => 1 - 1e-13);
    close(low.size, size, `${what} size`);
    close(high.size, size, `${what} size`);
    close(low.scale, size * 0.9, `${what} least scale`);
    assert.ok(Math.abs(high.scale - size * 1.1) < 1e-9, `${what} greatest scale`);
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

test('an apex waits one phyllochron, a bud for three younger leaves', async () => {
  const m = await load();
  const species = m.createGrass(m.grassDefaults());
  const shoot = { kind: 'S', order: 0, base: [0, 0, 0], azimuth: 0, splay: 0 };
  const ctx = { species, shoot, newestRank: 4, newestAge: 0.3 / 0.33 };
  assert.equal(species.rules.A({ kind: 'A', rank: 5 }, ctx), null);
  assert.ok(species.rules.A({ kind: 'A', rank: 5 }, { ...ctx, newestAge: 1 }));
  assert.equal(species.rules.B({ kind: 'B', rank: 2, azimuth: 0 }, ctx), null);
  const bud = species.rules.B({ kind: 'B', rank: 1, azimuth: 0 }, ctx);
  close(bud.weight, 0.1, 'side weight off the main shoot');
  close(bud.cost[0], 0.27 * 0.05, 'cost of a side shoot');
  const second = species.rules.B({ kind: 'B', rank: 1, azimuth: 0 }, { ...ctx, shoot: { ...shoot, order: 2 } });
  close(second.weight, 0.1 * 0.25, 'side weight two generations on');
});

test('side shoots turn off their leaf, alternating, splayed, on the crown', async () => {
  const m = await load();
  const species = m.createGrass(m.grassDefaults());
  const shoot = { kind: 'S', order: 0, base: [0.01, 0.02, 0], azimuth: 0, splay: 0 };
  const rad = Math.PI / 180;
  for (const [rank, sign] of [[1, 1], [2, 1], [3, -1], [4, -1], [5, 1], [7, -1]]) {
    const ctx = { species, shoot, newestRank: rank + 3, newestAge: 27 };
    const build = species.rules.B({ kind: 'B', rank, azimuth: 0.2 }, ctx);
    for (const [u, end] of [[0, -1], [1 - 1e-13, 1]]) {
      const [open, side, leaf, bud, apex, shut] = build.produce(() => u);
      assert.deepEqual([open.kind, side.kind, leaf.kind, bud.kind, apex.kind, shut.kind],
        ['[', 'S', 'L', 'B', 'A', ']']);
      const azimuth = 0.2 + sign * (50 + end * 15) * rad;
      assert.ok(Math.abs(side.azimuth - azimuth) < 1e-9, `rank ${rank} azimuth ${side.azimuth} is not ${azimuth}`);
      assert.ok(Math.abs(side.splay - (12 + end * 4) * rad) < 1e-9, 'splay');
      close(side.base[0], 0.01 + 0.004 * Math.cos(side.azimuth), 'base x');
      close(side.base[1], 0.02 + 0.004 * Math.sin(side.azimuth), 'base y');
      assert.equal(side.order, 1);
      assert.deepEqual([leaf.rank, apex.rank], [1, 2]);
      close(leaf.size, 0.27, 'first side leaf');
    }
  }
  const [main] = species.axiom(() => 0.75).produce(() => 0.75);
  assert.deepEqual([main.order, main.splay, main.base], [0, 0, [0, 0, 0]]);
  close(main.azimuth, Math.PI / 2, 'main azimuth');
});

test('a full plant at the default rates has about 30 leaves', async () => {
  const m = await load();
  const values = m.grassDefaults();
  const species = m.createGrass(values);
  const plants = ten.map((seed) => grow(m, species, values, seed, 60));
  const leaves = plants.map((plant) => plant.leaves.filter(m.isAlive).length);
  const shoots = plants.map((plant) => plant.shoots.length);
  console.log(`living leaves: mean ${mean(leaves)} (${leaves}); shoots: mean ${mean(shoots)}, ` +
    `${Math.min(...shoots)} to ${Math.max(...shoots)} (${shoots})`);
  assert.ok(mean(leaves) >= 24 && mean(leaves) <= 36, `mean ${mean(leaves)}`);
  for (const plant of plants) assert.ok(Math.abs(m.livingSize(plant) * values.leaf_cost - 1) < 0.1);
});

test('90% of full size takes 10 to 20 s standing and 2 to 6 s walking', async () => {
  const m = await load();
  for (const [preset, least, most] of [['standing', 10, 20], ['walking', 2, 6]]) {
    const values = { ...m.grassDefaults(), ...m.GRASS_RATES[preset] };
    const species = m.createGrass(values);
    const times = ten.map((seed) => {
      const plant = m.createPlant(species, seed, [values.seed_energy]);
      let steps = 0;
      while (m.livingSize(plant) * values.leaf_cost < 0.9 * values.absorb_max / values.upkeep && steps < 600) {
        m.stepPlant(plant, species, m.demand(plant, species, DT), DT);
        steps++;
      }
      return steps * DT;
    });
    console.log(`${preset}: 90% of full size after ${Math.min(...times).toFixed(2)} to ` +
      `${Math.max(...times).toFixed(2)} s, mean ${mean(times).toFixed(2)} s`);
    for (const time of times) assert.ok(time >= least && time <= most, `${preset}: ${time} s`);
  }
});

test('walking with a full reserve starts a new leaf on every shoot at every step', async () => {
  const m = await load();
  const values = { ...m.grassDefaults(), ...m.GRASS_RATES.walking };
  const species = m.createGrass(values);
  for (const seed of ten) {
    const plant = m.createPlant(species, seed, [values.seed_energy]);
    for (let step = 0; step < 12; step++) {
      const before = new Map(plant.shoots.map((shoot) => [shoot.symbol, shoot.leaves.length]));
      // More than the real reserve holds, so that no shoot ever waits for energy.
      plant.reserve[0] = 100;
      m.stepPlant(plant, species, [0], DT);
      for (const shoot of plant.shoots) {
        const had = before.get(shoot.symbol);
        if (had === undefined) continue;
        assert.equal(shoot.leaves.length, had + 1, `seed ${seed} step ${step} order ${shoot.symbol.order}`);
      }
    }
    assert.ok(plant.shoots.length > 1, `seed ${seed}`);
  }
});

test('every value at its minimum and maximum grows for 60 s or is rejected with its name', async () => {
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
      const plant = grow(m, species, values, 1, 60);
      const records = new Float32Array(16 * m.leafCount(plant));
      m.poseLeaves(plant, species, 0.5, 0, records, 0);
      assert.ok(records.every(Number.isFinite), `${spec.key}=${end}`);
    }
  }
  assert.deepEqual(rejected, ['reserve=0.02', 'leaf_cost=0.2', 'seed_energy=0.001']);
});

test('a plant survives switching between standing and walking, and energy stays conserved', async () => {
  const m = await load();
  const standing = m.grassDefaults();
  const walking = { ...standing, ...m.GRASS_RATES.walking };
  const species = [m.createGrass(standing), m.createGrass(walking)];
  for (const seed of ten) {
    const plant = m.createPlant(species[0], seed, [standing.seed_energy]);
    let energy = m.plantEnergy(plant, species[0])[0];
    let births = 0;
    for (let k = 0; k < 360; k++) {
      // 8 s of each preset in turn, with a shortage across a switch.
      const current = species[Math.floor(k / 48) % 2];
      const supply = k > 180 && k < 200 ? 0 : 1;
      const taken = m.demand(plant, current, DT).map((d) => supply * d);
      const step = m.stepPlant(plant, current, taken, DT);
      const next = m.plantEnergy(plant, current)[0];
      assert.ok(Math.abs(taken[0] - (next - energy + step.consumed[0])) < 1e-9, `seed ${seed} step ${k}`);
      energy = next;
      births += step.births;
    }
    assert.ok(!plant.dead && births > 0 && plant.leaves.filter(m.isAlive).length > 10, `seed ${seed}`);
  }
});
