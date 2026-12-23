// The leaf records of engine/pose.mjs: their layout, the emergence height and that nothing jumps between steps.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const clump = require('../public/worlds/glade/dev/organ/clump.json');
const {
  SEEDS, loadEngine, makeSpecies, fixedSpecies, shootSymbol, feed, allLeaves,
} = require('./helpers/glade-engine-species.js');

const smoothstep = (x) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

test('the records equal those of writeLeaf for the same values', async () => {
  const engine = await loadEngine();
  const { writeLeaf } = await import('../public/worlds/glade/render/organ/leaf-layout.mjs');
  const shoot = shootSymbol(0, [0.01, 0.02, 0.03], 0.7, 0.1);
  const species = fixedSpecies([shoot, { kind: 'L', size: 1 }, { kind: 'L', size: 0.5 }], { wilt: 2 });
  const plant = engine.createPlant(species, 5, [0.075]);
  // Nothing is paid for half a second, so the older leaf wilts from 1 to 0.75; posed halfway it is at 0.875.
  engine.stepPlant(plant, species, [0], 0.5);
  const [older, younger] = allLeaves(plant);
  assert.equal(older.health, 0.75);
  const age = 0.25 / 0.33;
  const extension = smoothstep(age / 2);
  const health = 0.875;
  const splay = 0.1 + (25 * Math.PI / 180) * (1 - (health + 1) / 2);
  const axis = [Math.sin(splay) * Math.cos(0.7), Math.sin(splay) * Math.sin(0.7), Math.cos(splay)];
  const expected = new Float32Array(3 * 16);
  [older, younger].forEach((leaf, i) => {
    const own = leaf.sheath_m * extension;
    const enclosing = i === 0 ? own : Math.max(own, older.sheath_m * extension);
    writeLeaf(expected, i + 1, {
      base: shoot.base, axis, azimuth_rad: leaf.azimuth, angle_offset_rad: leaf.angle_offset, scale: leaf.scale,
      sheath_offset_m: own - leaf.scale * 0.08 * extension, age, enclosed_m: enclosing - own,
      health: i === 0 ? health : 1, fade: 0, phase: leaf.phase,
    }, 3, leaf.variant, { plantCount: 4, variantCount: 4 });
  });
  const out = new Float32Array(3 * 16);
  assert.equal(engine.poseLeaves(plant, species, 0.5, 3, out, 1), 3);
  assert.deepEqual([...out], [...expected]);
  assert.throws(() => engine.poseLeaves(plant, species, 1, 0, new Float32Array(16), 0), /does not fit 16 floats/);
  assert.throws(() => engine.poseLeaves(plant, species, 1.1, 0, out, 0), /alpha is 1\.1/);
});

test('a leaf not yet born at the posed moment is not written', async () => {
  const engine = await loadEngine();
  const species = makeSpecies();
  const plant = engine.createPlant(species, 1, [0.15]);
  const out = new Float32Array(16 * 4);
  assert.equal(engine.poseLeaves(plant, species, 0, 0, out, 0), 1);
  assert.equal(engine.stepPlant(plant, species, [0], 0.5).births, 1);
  assert.equal(engine.poseLeaves(plant, species, 0.9, 0, out, 0), 1);
  assert.equal(engine.poseLeaves(plant, species, 1, 0, out, 0), 2);
  assert.equal(out[16 + 7], 0);
});

test('a plant just created is posed healthy from the start of its step', async () => {
  const engine = await loadEngine();
  const plant = engine.createPlant(makeSpecies(), 1, [0.15]);
  const out = new Float32Array(16);
  assert.equal(engine.poseLeaves(plant, makeSpecies(), 0, 0, out, 0), 1);
  assert.equal(out[8], 1);
});

test('a pose right after createPlant or a step shows that state', async () => {
  const engine = await loadEngine();
  const growing = makeSpecies();
  const young = engine.createPlant(growing, 1, [0.15]);
  const out = new Float32Array(2 * 16);
  assert.equal(engine.poseLeaves(young, growing, 1, 0, out, 0), 1);
  assert.equal(out[3], Math.fround(allLeaves(young)[0].scale));
  assert.equal(engine.stepPlant(young, growing, [0], 0.5).births, 1);
  assert.equal(engine.poseLeaves(young, growing, 1, 0, out, 0), 2);
  assert.equal(out[16 + 3], Math.fround(allLeaves(young)[1].scale));

  // One leaf and no reserve: unfed it loses half its health in half a second.
  const species = fixedSpecies([shootSymbol(0, [0, 0, 0], 0, 0), { kind: 'L', size: 1 }], { wilt: 1, fade: 1 });
  const plant = engine.createPlant(species, 1, [0.05]);
  const starve = (dt) => {
    const result = engine.stepPlant(plant, species, [0], dt);
    const records = engine.poseLeaves(plant, species, 1, 0, out, 0);
    return { deaths: result.deaths, records, health: out[8], fade: out[9] };
  };
  assert.deepEqual(starve(0.5), { deaths: 0, records: 1, health: 0.5, fade: 0 });
  assert.deepEqual(starve(0.5), { deaths: 1, records: 1, health: 0, fade: 0 });
  assert.deepEqual(starve(0.5), { deaths: 0, records: 1, health: 0, fade: 0.5 });
  starve(0.5);
  assert.equal(starve(0).records, 0);
  assert.ok(plant.gone);
});

test('a shoot with more than 64 leaves poses every one of them', async () => {
  const engine = await loadEngine();
  const leaves = Array.from({ length: 70 }, () => ({ kind: 'L', size: 1 }));
  const species = fixedSpecies([shootSymbol(0, [0, 0, 0], 0, 0), ...leaves]);
  const plant = engine.createPlant(species, 1, [...species.reserve_max]);
  const out = new Float32Array(16 * leaves.length);
  assert.equal(engine.poseLeaves(plant, species, 1, 0, out, 0), leaves.length);
  const broken = out.findIndex((v) => !Number.isFinite(v));
  assert.equal(broken, -1, `float ${broken % 16} of record ${Math.floor(broken / 16)} is ${out[broken]}`);
});

test('a leaf is enclosed by the older sheaths of its shoot only', async () => {
  const engine = await loadEngine();
  // The apex adds a leaf of size 1 once the leaf of size 0.5 is a phyllochron old.
  const species = fixedSpecies([shootSymbol(0, [0, 0, 0], 0, 0), { kind: 'L', size: 0.5 }, { kind: 'A', rank: 5 }]);
  const plant = engine.createPlant(species, 1, [0.095]);
  const step = (phyllochrons) => engine.stepPlant(plant, species, [0], phyllochrons * species.phyllochron_s);
  assert.equal(step(1).births, 1);
  const [older, younger] = plant.shoots[0].leaves;
  assert.deepEqual([older.size, younger.size], [0.5, 1]);
  older.sheath_m = 0.04;
  younger.sheath_m = 0.08;
  const out = new Float32Array(2 * 16);
  const enclosed = (olderExpected, youngerExpected) => {
    assert.equal(engine.poseLeaves(plant, species, 1, 0, out, 0), 2);
    for (const [name, record, expected] of [['older', 0, olderExpected], ['younger', 1, youngerExpected]]) {
      const actual = out[16 * record + 10];
      assert.ok(Math.abs(actual - expected) < 1e-7, `${name} leaf: enclosed ${actual}, expected ${expected}`);
    }
  };
  // Ages 1.5 and 0.5 of 2: extensions smoothstep(0.75) and smoothstep(0.25).
  step(0.5);
  enclosed(0, 0.04 * 0.84375 - 0.08 * 0.15625);
  // Both extended: the younger sheath is the longer one.
  step(2);
  enclosed(0, 0);
});

test('a shoot never leans below horizontal', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([shootSymbol(0, [0, 0, 0], 0, 1.5), { kind: 'L', size: 1 }], { lean: 90, wilt: 1 });
  const plant = engine.createPlant(species, 1, [0.05]);
  engine.stepPlant(plant, species, [0], 0.9);
  const out = new Float32Array(16);
  engine.poseLeaves(plant, species, 1, 0, out, 0);
  assert.ok(Math.abs(out[4] - 1) < 1e-6 && out[5] === 0, `axis ${out[4]}, ${out[5]}`);
});

test('emergenceHeight reproduces the enclosed length of every leaf of the reference clump', async () => {
  const { emergenceHeight } = await loadEngine();
  const id = (leaf) => leaf.id.slice(1).split('.').map(Number);
  const own = (leaf) => leaf.scale * 0.08 * smoothstep(leaf.age / 2) + leaf.sheath_offset_m;
  assert.equal(clump.leaves.length, 29);
  for (const leaf of clump.leaves) {
    const [shoot, rank] = id(leaf);
    const older = clump.leaves.filter((l) => id(l)[0] === shoot && id(l)[1] < rank);
    const height = emergenceHeight(own(leaf), older.map(own), older.map((l) => l.fade), older.length);
    assert.ok(Math.abs(height - own(leaf) - leaf.enclosed_m) < 1e-6, `${leaf.id}: ${height - own(leaf)}`);
  }
});

/** Slots of a record that move over time, with the most each may change in one frame of 1/60 s. */
function bounds(species) {
  const frame = 1 / 60;
  const { wilt_s: wilt, fade_s: fade, reference } = species.organs.leaf;
  // The longest sheath of the test species and the steepest slope of smoothstep.
  const sheath = 0.08 * 1.1;
  const sheathStep = (1.5 * sheath * frame) / (reference.elongation_age * species.phyllochron_s);
  const lean = (species.shoot_lean_deg * Math.PI) / 180;
  // A shoot's mean health follows its leaves' wilting and, faster, the weights of fading dead leaves.
  const axisStep = lean * frame * (1 / wilt + 1 / fade);
  return [
    ['axis x', 4, axisStep], ['axis y', 5, axisStep], ['age', 7, frame / species.phyllochron_s],
    ['health', 8, frame / wilt], ['fade', 9, frame / fade],
    ['enclosed', 10, 2 * sheathStep + (sheath * frame) / fade], ['sheath offset', 15, sheathStep],
  ];
}

test('sampled at 60 Hz with steps at 6 Hz, no value of a leaf jumps through births, deaths and removals', async () => {
  const engine = await loadEngine();
  for (const seed of SEEDS) {
    const species = makeSpecies();
    const limits = bounds(species);
    const plant = engine.createPlant(species, seed, [0.1]);
    const out = new Float32Array(16 * 400);
    let shown = new Map();
    const seen = { births: 0, deaths: 0, removals: 0 };
    for (let step = 0; step < 6 * 80; step++) {
      // Fed, cut off, fed, cut off until dead.
      const second = step / 6;
      const supply = second < 25 ? 1 : second < 30 ? 0 : second < 50 ? 1 : 0;
      const result = feed(engine, plant, species, supply, 1 / 6);
      seen.births += result.births;
      seen.deaths += result.deaths;
      for (let frame = 0; frame <= 10; frame++) {
        const end = engine.poseLeaves(plant, species, frame / 10, 0, out, 0);
        const now = new Map();
        for (let i = 0; i < end; i++) {
          const record = out.slice(16 * i, 16 * i + 16);
          // The phase is drawn once per leaf and identifies it.
          now.set(record[11], record);
        }
        for (const [key, record] of now) {
          const before = shown.get(key);
          if (!before) {
            assert.ok(record[7] <= limits[2][2] + 1e-6, `seed ${seed}: a leaf appeared at age ${record[7]}`);
            continue;
          }
          for (const [name, slot, most] of limits) {
            const change = Math.abs(record[slot] - before[slot]);
            assert.ok(change <= most + 1e-5, `seed ${seed} at ${second} s: ${name} jumped by ${change}, most ${most}`);
          }
        }
        for (const [key, record] of shown) {
          if (now.has(key)) continue;
          seen.removals++;
          assert.ok(record[9] >= 1 - limits[4][2] - 1e-5, `seed ${seed}: a leaf vanished at fade ${record[9]}`);
        }
        shown = now;
      }
    }
    assert.ok(seen.births > 20 && seen.deaths > 20 && seen.removals > 20, `seed ${seed}: ${JSON.stringify(seen)}`);
    assert.ok(plant.gone);
  }
});

test('switching phyllochron_s on a growing plant keeps every leaf where it is', async () => {
  const engine = await loadEngine();
  const rates = [makeSpecies({ phyllochron: 0.33 }), makeSpecies({ phyllochron: 0.16 })];
  const limits = bounds(rates[1]);
  const kept = limits.filter(([name]) => ['age', 'enclosed', 'sheath offset'].includes(name));
  const out = new Float32Array(16 * 400);
  // Records keyed by the phase, which is drawn once per leaf and identifies it.
  const pose = (plant, species, alpha) => {
    const end = engine.poseLeaves(plant, species, alpha, 0, out, 0);
    return new Map(Array.from({ length: end }, (_, i) => [out[16 * i + 11], out.slice(16 * i, 16 * i + 16)]));
  };
  for (const seed of SEEDS) {
    const plant = engine.createPlant(rates[0], seed, [0.1]);
    let species = rates[0];
    let shown = pose(plant, species, 1);
    let switched = 0;
    for (let step = 0; step < 90; step++) {
      // Five steps at each rate.
      const next = rates[Math.floor(step / 5) % 2];
      feed(engine, plant, next, 1, 1 / 6);
      for (let frame = 0; frame <= 10; frame++) {
        const now = pose(plant, next, frame / 10);
        for (const [key, record] of now) {
          const before = shown.get(key);
          if (!before) continue;
          for (const [name, slot, most] of limits) {
            const change = Math.abs(record[slot] - before[slot]);
            assert.ok(change <= most + 1e-5, `seed ${seed} step ${step}: ${name} jumped by ${change}, most ${most}`);
          }
        }
        if (frame === 0 && next !== species) {
          switched++;
          for (const [key, before] of shown) {
            for (const [name, slot] of kept) {
              const change = Math.abs(now.get(key)[slot] - before[slot]);
              assert.ok(change <= 1e-6, `seed ${seed} step ${step}: ${name} changed by ${change} at the switch`);
            }
          }
        }
        shown = now;
      }
      species = next;
    }
    assert.equal(switched, 17, `seed ${seed}`);
    assert.ok(!plant.dead && shown.size > 10, `seed ${seed}: ${shown.size} leaves`);
  }
});
