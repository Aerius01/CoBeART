// The leaf records of engine/pose.mjs: their layout, the emergence height and that nothing jumps between steps.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const clump = require('../public/worlds/glade/dev/organ/clump.json');
const {
  SEEDS, DT, L, loadEngine, makeSpecies, makeFlowering, fixedSpecies, shootSymbol, createBed, step, feed, allLeaves,
  checkEveryStep, liveThrough,
} = require('./helpers/glade-engine-species.js');
const { posedLeaves, referenceLeaves, shaderLeaf } = require('./helpers/glade-leaf-records.js');

/** Uses only the water a leaf always needs, so that hand-made amounts are simple. */
const PLAIN = { photoShare: 0, seedWater: 0 };

const smoothstep = (x) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/** Slots of a posed leaf by name. */
const AXIS = [4, 5];
const HEALTH_AND_FADE = [8, 9];
const [SCALE, AGE, ENCLOSED, OFFSET] = [3, 7, 10, 15];

/** How far above its shoot's base a posed leaf's blade begins, m. */
const bladeStart = (out, o) =>
  out[o + SCALE] * 0.08 * smoothstep(out[o + AGE] / 2) + out[o + OFFSET] + out[o + ENCLOSED];

/**
 * Throws unless the records give the leaves that the CPU posed before GM36: to float32 at both ends of the step, and
 * between them within what GM 3.1 allows, `mostAxis` for the axis.
 */
function checkAgainstReference(engine, plant, species, what, mostAxis = 0.01) {
  const got = new Float32Array(16 * plant.leaves.length);
  const want = new Float32Array(16 * plant.leaves.length);
  const worst = { height: 0, share: 0, axis: 0 };
  for (const alpha of [0, 0.25, 0.5, 0.75, 1]) {
    const where = `${what}, alpha ${alpha}`;
    const count = referenceLeaves(engine, plant, species, alpha, 3, want, 0);
    assert.equal(posedLeaves(engine, plant, species, alpha, 3, got, 0), count, `${where}: leaves`);
    for (let i = 0; i < 16 * count; i++) {
      const [slot, o] = [i % 16, i - (i % 16)];
      const off = Math.abs(got[i] - want[i]);
      const between = alpha > 0 && alpha < 1;
      if (between && AXIS.includes(slot)) worst.axis = Math.max(worst.axis, off);
      else if (between && HEALTH_AND_FADE.includes(slot)) worst.share = Math.max(worst.share, off);
      else if (between && slot === ENCLOSED) {
        worst.height = Math.max(worst.height, Math.abs(bladeStart(got, o) - bladeStart(want, o)));
      } else {
        // Two roundings to float32, one of them of a sum.
        assert.ok(off <= 2.4e-7 * Math.max(1, Math.abs(want[i])),
          `${where}: slot ${slot} of leaf ${o / 16} is ${got[i]}, was ${want[i]}`);
      }
    }
    assert.ok(worst.height <= 0.001 && worst.share <= 0.03 && worst.axis <= mostAxis,
      `${where}: ${JSON.stringify(worst)}`);
  }
}

/**
 * Whether the newest leaf of a shoot rights it, as all the others are dead: while they fade the lean may be off by up
 * to 0.15 between the ends of a step, which the record gives exactly.
 */
const rightsItself = ({ leaves }) => leaves.length > 1 && leaves.slice(0, -1).every(({ death }) => death !== null);

test('a leaf that does not change is the same from writeLeaf as from its plant', async () => {
  const engine = await loadEngine();
  const { writeLeaf } = await import('../public/worlds/glade/render/organ/leaf-layout.mjs');
  const shoot = shootSymbol(0, [0.01, 0.02, 0.03], 0.7, 0.1);
  const species = fixedSpecies([shoot, L(), L(0.5)], { ...PLAIN, wiltWater: 2 });
  const plant = engine.createPlant(species, 5);
  // Without water for half a second both leaves wilt from 1 to 0.75; posed halfway they are at 0.875.
  step(engine, plant, species, createBed(engine, species), { dt: 0.5 });
  const [older, younger] = allLeaves(plant);
  assert.deepEqual([older.health, younger.health], [0.75, 0.75]);
  const age = 0.25 / 0.33;
  const extension = smoothstep(age / 2);
  const health = 0.875;
  const outward = Math.sin(0.1 + (25 * Math.PI / 180) * (1 - health));
  const axis = [outward * Math.cos(0.7), outward * Math.sin(0.7), Math.sqrt(1 - outward ** 2)];
  const records = new Float32Array(2 * 28);
  const expected = [older, younger].map((leaf, i) => {
    const own = leaf.sheath_m * extension;
    const enclosing = i === 0 ? own : Math.max(own, older.sheath_m * extension);
    writeLeaf(records, i, {
      base: shoot.base, axis, azimuth_rad: leaf.azimuth, angle_offset_rad: leaf.angle_offset, scale: leaf.scale,
      sheath_offset_m: own - leaf.scale * 0.08 * extension, age, enclosed_m: enclosing - own,
      health, fade: 0, phase: leaf.phase,
    }, 3, leaf.variant, { plantCount: 4, variantCount: 4 });
    return shaderLeaf(records, 28 * i, [0, 0, 0]);
  }).flat();
  const out = new Float32Array(3 * 16);
  assert.equal(posedLeaves(engine, plant, species, 0.5, 3, out, 1), 3);
  assert.ok(out.subarray(0, 16).every((v) => v === 0));
  expected.forEach((v, i) => assert.ok(Math.abs(out[16 + i] - v) < 1e-6, `slot ${i}: ${out[16 + i]}, expected ${v}`));
});

test('poseLeaves refuses records that do not fit, and the pose clock an alpha outside 0 to 1', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([shootSymbol(0, [0, 0, 0], 0, 0), L(), L(0.5)]);
  const plant = engine.createPlant(species, 1);
  const out = new Float32Array(3 * 28).fill(-9);
  assert.throws(() => engine.poseLeaves(plant, species, 0, new Float32Array(28), 0), /does not fit 28 floats/);
  assert.equal(engine.poseLeaves(plant, species, 7, out, 1), 3);
  assert.ok(out.subarray(0, 28).every((v) => v === -9));
  assert.deepEqual([out[28 + 19], out[56 + 19]], [7, 7]);
  for (const alpha of [-0.1, 1.1, NaN]) {
    assert.throws(() => engine.writePoseClock(0, 1, 1, alpha, out, 0), new RegExp(`alpha is ${alpha}`));
  }
});

test('over whole lives in both presets the records give what the CPU posed at every moment', async () => {
  const engine = await loadEngine();
  const { GRASS_RATES, createGrass, grassDefaults } = await import('../public/worlds/glade/species/grass.mjs');
  // The last ones have leaves that a third one encloses within a step, and leans far from even ones.
  const seeds = [...SEEDS, 118, 145, 215, 229, 251];
  const seen = { born: 0, wilted: 0, dropped: 0, faded: 0, gone: 0, righted: 0 };
  for (const preset of ['walking', 'standing']) {
    const species = createGrass({ ...grassDefaults(), ...GRASS_RATES[preset] });
    for (const seed of seeds) {
      const plant = engine.createPlant(species, seed);
      checkAgainstReference(engine, plant, species, `${preset} seed ${seed} before the first step`);
      const bed = createBed(engine, species);
      let k = 0;
      // The steps of the world, then uneven ones.
      const life = function* life() {
        for (let i = 0; i < 6 * 45; i++) {
          yield feed(engine, plant, species, bed, i < 150 ? 1 : i < 170 ? 0 : i < 230 ? 1 : 0);
        }
        yield* liveThrough(engine, plant, species, bed);
      };
      for (const { births } of life()) {
        // Between the ends of a step the axis of 4 in 100 lives is off by more than 0.01 for a moment, where one leaf
        // fades as another wilts.
        const rights = plant.shoots.some(rightsItself);
        checkAgainstReference(engine, plant, species, `${preset} seed ${seed} step ${k++}`, rights ? 0.16 : 0.012);
        seen.righted += rights;
        seen.born += births;
        seen.wilted += plant.leaves.some((leaf) => leaf.health < 1 && leaf.death === null);
        seen.dropped += plant.leaves.some((leaf) => leaf.dropped === engine.JUST_DROPPED);
        seen.faded += plant.leaves.some((leaf) => leaf.fadeStart < plant.time);
        if (plant.gone) break;
      }
      seen.gone += plant.gone;
    }
  }
  assert.ok(Object.values(seen).every((n) => n >= 24), JSON.stringify(seen));
});

test('the records of shoots that also hold flowers have their leaves only, leaning by leaves and flowers', async () => {
  const engine = await loadEngine();
  const seen = { onlyFlowersLive: 0, flowersWilt: 0, flowersFade: 0 };
  for (let seed = 1; seed <= 60; seed++) {
    // With next to no reserve they wither before they are dropped.
    const species = makeFlowering({ reserve: 1e-3 }, { cost: seed % 2 ? 1 : 4 });
    const plant = engine.createPlant(species, seed);
    let k = 0;
    for (const _ of liveThrough(engine, plant, species, createBed(engine, species))) {
      assert.equal(engine.leafCount(plant), allLeaves(plant).length);
      assert.ok(plant.leaves.every(({ kind }) => kind === 'L'));
      // In 1 of 60 such lives the axis is off by 0.019 between the ends of a step, with flowers that shade or without.
      checkAgainstReference(engine, plant, species, `seed ${seed} step ${k++}`, 0.02);
      seen.onlyFlowersLive += plant.shoots.some(({ leaves, flowers }) => leaves.length > 0 &&
        !leaves.some(engine.isAlive) && flowers.some(engine.isAlive));
      seen.flowersWilt += plant.flowers.some((flower) => flower.health < 1 && engine.isAlive(flower));
      seen.flowersFade += plant.flowers.some((flower) => flower.fadeStart < plant.time);
    }
  }
  assert.ok(Object.values(seen).every((n) => n >= 24), JSON.stringify(seen));
});

test('flowers that are not drawn do not lean their shoot, whether they live, wilt or go', async () => {
  const engine = await loadEngine();
  const seen = { flowersWilt: 0, lastLeaf: 0 };
  for (let seed = 1; seed <= 60; seed++) {
    const species = makeFlowering({ reserve: 1e-3 }, { cost: seed % 2 ? 1 : 4, drawn: false });
    const plant = engine.createPlant(species, seed);
    let k = 0;
    for (const _ of liveThrough(engine, plant, species, createBed(engine, species))) {
      const rights = plant.shoots.some(rightsItself);
      checkAgainstReference(engine, plant, species, `seed ${seed} step ${k++}`, rights ? 0.16 : 0.02);
      seen.flowersWilt += plant.flowers.some((flower) => flower.health < 1 && engine.isAlive(flower));
      // The lean stays where the last leaf left it, though a flower lives on.
      seen.lastLeaf += plant.shoots.some(({ leaves, flowers }) => flowers.some(engine.isAlive) &&
        leaves.some(({ dropped }) => dropped === engine.DROPPED_LAST));
    }
  }
  assert.ok(Object.values(seen).every((n) => n >= 24), JSON.stringify(seen));
});

test('leaves of any age and state are posed as the CPU posed them', async () => {
  const engine = await loadEngine();
  const side = shootSymbol(1, [0.004, 0.001, 0], 1.2, 0.3);
  const species = fixedSpecies([shootSymbol(0, [0.01, 0.02, 0.03], 0.7, 0.1), L(1), L(0.5), L(0.7),
    { kind: '[' }, side, L(0.9), L(0.4), { kind: ']' }]);
  const { JUST_DROPPED, DROPPED_BEFORE } = engine;
  const states = [{}, { health: 0.9, prevHealth: 0.95 }, { health: 0.9, dropped: JUST_DROPPED, prevHealth: 0.9 },
    { dropped: DROPPED_BEFORE }, { fadeStart: 0.1, health: 0, prevHealth: 0, dropped: DROPPED_BEFORE }];
  for (const state of states) {
    for (const damaged of [1, 2]) {
      const plant = engine.createPlant(species, 1);
      allLeaves(plant).forEach((leaf, k) => {
        leaf.birth = [0, 0.5, 1.25, 0.25, 0.75][k]; // where a step ends, as in the world
      });
      plant.shoots[0].leaves.slice(0, damaged).forEach((leaf) => Object.assign(leaf, state));
      Object.assign(plant, { lastClock: 0.25, lastDt: DT, time: 0.4 });
      engine.snapshotPose(plant);
      // A shoot drops a leaf only when younger ones are left.
      for (plant.clock = state.dropped ? 1.5 : 0.25; plant.clock <= 11.5; plant.clock += 0.25) {
        checkAgainstReference(engine, plant, species,
          `${JSON.stringify(state)} on ${damaged} leaves, clock ${plant.clock}`);
      }
    }
  }
});

test('a plant that has lived for an hour is posed as finely as a young one', async () => {
  const engine = await loadEngine();
  const species = makeSpecies({ phyllochron: 0.16 });
  const plant = engine.createPlant(species, 1);
  const hour = 3600 / 0.16;
  Object.assign(plant, { clock: hour, time: 3600 });
  allLeaves(plant)[0].birth = hour;
  const bed = createBed(engine, species);
  for (let k = 0; k < 60; k++) {
    feed(engine, plant, species, bed);
    checkAgainstReference(engine, plant, species, `step ${k}`);
  }
  assert.ok(plant.leaves.length > 5);
});

test('after every step of whole lives the pose is what a rebuild gives', async () => {
  const engine = await loadEngine();
  checkEveryStep(engine, ({ shoots, leaves, pose }, what) => {
    const rebuilt = { shoots, leaves, pose: new Float64Array(0) };
    engine.snapshotPose(rebuilt);
    assert.deepStrictEqual(pose, rebuilt.pose, what);
  });
});

test('a leaf not yet born at the posed moment is not written', async () => {
  const engine = await loadEngine();
  const species = makeSpecies();
  const plant = engine.createPlant(species, 1);
  const out = new Float32Array(16 * 4);
  assert.equal(posedLeaves(engine, plant, species, 0, 0, out, 0), 1);
  assert.equal(feed(engine, plant, species, createBed(engine, species), 1, 0.5).births, 1);
  assert.equal(posedLeaves(engine, plant, species, 0.9, 0, out, 0), 1);
  assert.equal(posedLeaves(engine, plant, species, 1, 0, out, 0), 2);
  assert.equal(out[16 + 7], 0);
});

test('a plant just created is posed healthy from the start of its step', async () => {
  const engine = await loadEngine();
  const plant = engine.createPlant(makeSpecies(), 1);
  const out = new Float32Array(16);
  assert.equal(posedLeaves(engine, plant, makeSpecies(), 0, 0, out, 0), 1);
  assert.equal(out[8], 1);
});

test('a pose right after createPlant or a step shows that state', async () => {
  const engine = await loadEngine();
  const growing = makeSpecies();
  const young = engine.createPlant(growing, 1);
  const out = new Float32Array(2 * 16);
  assert.equal(posedLeaves(engine, young, growing, 1, 0, out, 0), 1);
  assert.equal(out[3], Math.fround(allLeaves(young)[0].scale));
  assert.equal(feed(engine, young, growing, createBed(engine, growing), 1, 0.5).births, 1);
  assert.equal(posedLeaves(engine, young, growing, 1, 0, out, 0), 2);
  assert.equal(out[16 + 3], Math.fround(allLeaves(young)[1].scale));

  // One leaf and no water: it loses half its health in half a second.
  const species = fixedSpecies([shootSymbol(0, [0, 0, 0], 0, 0), L()], PLAIN);
  const plant = engine.createPlant(species, 1);
  const bed = createBed(engine, species);
  const starve = (dt) => {
    const result = step(engine, plant, species, bed, { dt });
    const records = posedLeaves(engine, plant, species, 1, 0, out, 0);
    return { deaths: result.deaths, records, health: out[8], fade: out[9] };
  };
  assert.deepEqual(starve(0.5), { deaths: 0, records: 1, health: 0.5, fade: 0 });
  assert.deepEqual(starve(0.5), { deaths: 1, records: 1, health: 0, fade: 0 });
  assert.deepEqual(starve(0.5), { deaths: 0, records: 1, health: 0, fade: 0.5 });
  starve(0.5);
  assert.equal(starve(0.01).records, 0);
  assert.ok(plant.gone);
});

test('a shoot with more than 64 leaves poses every one of them', async () => {
  const engine = await loadEngine();
  const leaves = Array.from({ length: 70 }, () => L());
  const species = fixedSpecies([shootSymbol(0, [0, 0, 0], 0, 0), ...leaves]);
  const plant = engine.createPlant(species, 1);
  const out = new Float32Array(16 * leaves.length);
  assert.equal(posedLeaves(engine, plant, species, 1, 0, out, 0), leaves.length);
  const broken = out.findIndex((v) => !Number.isFinite(v));
  assert.equal(broken, -1, `float ${broken % 16} of record ${Math.floor(broken / 16)} is ${out[broken]}`);
});

test('a leaf is enclosed by the older sheaths of its shoot only', async () => {
  const engine = await loadEngine();
  // The apex builds a leaf of size 1 in a phyllochron; after that nothing more is built.
  const species = fixedSpecies([shootSymbol(0, [0, 0, 0], 0, 0), L(0.5), { kind: 'A', rank: 5 }], { photoShare: 0 });
  const plant = engine.createPlant(species, 1);
  const bed = createBed(engine, species);
  const grow = (phyllochrons) => feed(engine, plant, species, bed, 1, phyllochrons * species.phyllochron_s);
  assert.equal(grow(1).births, 1);
  species.rules.A = () => null;
  species.rules.B = () => null;
  const [older, younger] = plant.shoots[0].leaves;
  assert.deepEqual([older.size, younger.size], [0.5, 1]);
  older.sheath_m = 0.04;
  younger.sheath_m = 0.08;
  plant.poseStale = true;
  const out = new Float32Array(2 * 16);
  const enclosed = (olderExpected, youngerExpected) => {
    assert.equal(posedLeaves(engine, plant, species, 1, 0, out, 0), 2);
    for (const [name, record, expected] of [['older', 0, olderExpected], ['younger', 1, youngerExpected]]) {
      const actual = out[16 * record + 10];
      assert.ok(Math.abs(actual - expected) < 1e-7, `${name} leaf: enclosed ${actual}, expected ${expected}`);
    }
  };
  // Ages 1.5 and 0.5 of 2: extensions smoothstep(0.75) and smoothstep(0.25).
  grow(0.5);
  enclosed(0, 0.04 * 0.84375 - 0.08 * 0.15625);
  // Both extended: the younger sheath is the longer one.
  grow(2);
  enclosed(0, 0);
});

test('a shoot never leans below horizontal', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([shootSymbol(0, [0, 0, 0], 0, 1.5), L()], { ...PLAIN, lean: 90 });
  const plant = engine.createPlant(species, 1);
  step(engine, plant, species, createBed(engine, species), { dt: 0.9 });
  const out = new Float32Array(16);
  posedLeaves(engine, plant, species, 1, 0, out, 0);
  assert.ok(Math.abs(out[4] - 1) < 1e-6 && out[5] === 0, `axis ${out[4]}, ${out[5]}`);
});

test('encloserOf finds the sheath that holds up every leaf of the reference clump', async () => {
  const { encloserOf } = await loadEngine();
  const id = (leaf) => leaf.id.slice(1).split('.').map(Number);
  const own = (leaf) => leaf.scale * 0.08 * smoothstep(leaf.age / 2) + leaf.sheath_offset_m;
  assert.equal(clump.leaves.length, 29);
  for (const leaf of clump.leaves) {
    const [shoot, rank] = id(leaf);
    const older = clump.leaves.filter((l) => id(l)[0] === shoot && id(l)[1] < rank);
    const all = [...older, leaf];
    const k = encloserOf(older.length, all.map(own), all.map((l) => l.fade), all.map(() => 0));
    const enclosed = k < 0 ? 0 : (own(older[k]) - own(leaf)) * (1 - older[k].fade);
    assert.ok(Math.abs(enclosed - leaf.enclosed_m) < 1e-6, `${leaf.id}: ${enclosed}`);
  }
});

/** Slots of a record that move over time, with the most each may change in one frame of 1/60 s. */
function bounds(species, dropping = false) {
  const frame = 1 / 60;
  const { fade_s: fade, reference } = species.organs.leaf;
  // A leaf without water wilts for lack of energy, too.
  const wilt = 1 / (1 / species.water.wilt_s + 1 / species.energy.wilt_s);
  // The longest sheath of the test species and the steepest slope of smoothstep.
  const sheath = 0.08 * 1.1;
  const sheathStep = (1.5 * sheath * frame) / (reference.elongation_age * species.phyllochron_s);
  const lean = (species.shoot_lean_deg * Math.PI) / 180;
  // A shoot's mean health follows its leaves' wilting and, faster, the weights of fading dead leaves.
  // A dropped leaf's damage leaves the lean over the step that drops it.
  const axisStep = lean * frame * (1 / wilt + 1 / fade + (dropping ? 1 / DT : 0));
  return [
    ['axis x', 4, axisStep], ['axis y', 5, axisStep], ['age', 7, frame / species.phyllochron_s],
    ['health', 8, frame / wilt], ['fade', 9, frame / fade],
    ['enclosed', 10, 2 * sheathStep + (sheath * frame) / fade], ['sheath offset', 15, sheathStep],
  ];
}

test('sampled at 60 Hz with steps at 6 Hz, no value of a leaf jumps through births, deaths and removals', async () => {
  const engine = await loadEngine();
  for (const seed of SEEDS) {
    // With little reserve leaves starve before all are dropped, and the roots go once they get no water.
    const species = makeSpecies({ reserve: 0.02, rootWater: 0.003, wiltWater: 0.3 });
    const plant = engine.createPlant(species, seed);
    const bed = createBed(engine, species);
    const out = new Float32Array(16 * 400);
    let shown = new Map();
    const seen = { births: 0, deaths: 0, drops: 0, removals: 0 };
    for (let k = 0; k < 6 * 80; k++) {
      // Fed, cut off, fed, cut off until dead.
      const second = k / 6;
      const share = second < 25 ? 1 : second < 30 ? 0 : second < 50 ? 1 : 0;
      const result = feed(engine, plant, species, bed, share);
      const limits = bounds(species, result.drops > 0);
      seen.births += result.births;
      seen.deaths += result.deaths;
      seen.drops += result.drops;
      for (let frame = 0; frame <= 10; frame++) {
        const end = posedLeaves(engine, plant, species, frame / 10, 0, out, 0);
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
    assert.ok(seen.births > 15 && seen.deaths > 3 && seen.drops > 3 && seen.removals > 15,
      `seed ${seed}: ${JSON.stringify(seen)}`);
    assert.ok(plant.gone);
  }
});

test('switching phyllochron_s on a growing plant keeps every leaf where it is', async () => {
  const engine = await loadEngine();
  const rates = [makeSpecies({ phyllochron: 0.33 }), makeSpecies({ phyllochron: 0.16 })];
  const kept = bounds(rates[1]).filter(([name]) => ['age', 'enclosed', 'sheath offset'].includes(name));
  const out = new Float32Array(16 * 400);
  // Records keyed by the phase, which is drawn once per leaf and identifies it.
  const pose = (plant, species, alpha) => {
    const end = posedLeaves(engine, plant, species, alpha, 0, out, 0);
    return new Map(Array.from({ length: end }, (_, i) => [out[16 * i + 11], out.slice(16 * i, 16 * i + 16)]));
  };
  for (const seed of SEEDS) {
    const plant = engine.createPlant(rates[0], seed);
    const bed = createBed(engine, rates[0]);
    let species = rates[0];
    let shown = pose(plant, species, 1);
    let switched = 0;
    for (let k = 0; k < 90; k++) {
      // Five steps at each rate.
      const next = rates[Math.floor(k / 5) % 2];
      const limits = bounds(rates[1], feed(engine, plant, next, bed).drops > 0);
      for (let frame = 0; frame <= 10; frame++) {
        const now = pose(plant, next, frame / 10);
        for (const [key, record] of now) {
          const before = shown.get(key);
          if (!before) continue;
          for (const [name, slot, most] of limits) {
            const change = Math.abs(record[slot] - before[slot]);
            assert.ok(change <= most + 1e-5, `seed ${seed} step ${k}: ${name} jumped by ${change}, most ${most}`);
          }
        }
        if (frame === 0 && next !== species) {
          switched++;
          for (const [key, before] of shown) {
            if (!now.has(key)) continue; // faded out
            for (const [name, slot] of kept) {
              const change = Math.abs(now.get(key)[slot] - before[slot]);
              assert.ok(change <= 1e-6 * Math.max(1, before[slot]),
                `seed ${seed} step ${k}: ${name} changed by ${change} at the switch`);
            }
          }
        }
        shown = now;
      }
      species = next;
    }
    assert.equal(switched, 17, `seed ${seed}`);
    assert.ok(!plant.dead && shown.size > 5, `seed ${seed}: ${shown.size} leaves`);
  }
});
