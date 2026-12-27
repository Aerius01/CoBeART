// The records of stem pieces and flowers (engine/pose-parts.mjs). Those of one moment, for the plant page, against the
// engine's standOf and pieceAt and against a calculation of their own, between the steps of branched stems; those that
// live from step to step, as render/organ/part-layout.mjs reads them, against those of one moment.

const test = require('node:test');
const assert = require('node:assert/strict');
const { makeStemmed, stemmedSettings, standsOf, centreOf, smoothstep } = require('./helpers/glade-engine-lives.js');
const { loadEngine, makeFlowering, createBed, feed, seededRandom } = require('./helpers/glade-engine-species.js');

const load = async () => ({
  ...await import('../public/worlds/glade/engine/stems.mjs'),
  ...await import('../public/worlds/glade/engine/blade.mjs'),
  ...await import('../public/worlds/glade/engine/pose.mjs'),
  ...await import('../public/worlds/glade/engine/pose-parts.mjs'),
  ...await import('../public/worlds/glade/dev/plant-row.mjs'),
});

const MM = 0.001;
const COUNT = 4;

/** Throws unless the points are within 1 mm of each other. */
const near = (actual, expected, what) => {
  const off = Math.hypot(...[0, 1, 2].map((k) => actual[k] - expected[k]));
  assert.ok(off < MM, `${what}: ${[...actual]} is ${off} m from ${[...expected]}`);
};

const records = (parts, floats, array, count) =>
  Array.from({ length: count }, (_, i) => parts[array].subarray(i * floats, (i + 1) * floats));

/**
 * Checks the records of one row, and the bases of its leaf records, at its present moment, and marks what it met.
 * @returns the part records
 */
function checkRow(m, row, species, seen) {
  const parts = m.poseRowParts(row, species);
  const leafRecords = new Float32Array(m.LEAF_FLOATS * Math.max(1, m.rowLeafCount(row)));
  const table = new Float32Array(row.plants.length * 12);
  m.poseRow(row, species, leafRecords, table);
  const stems = records(parts, m.STEM_FLOATS, 'stems', parts.stemCount);
  const flowers = records(parts, m.FLOWER_FLOATS, 'flowers', parts.flowerCount);
  const { elongation_age: elongationAge, fade_s: stemFade } = species.organs.stem;
  const { radius_m: radius, opening_age: openingAge, fade_s: flowerFade } = species.organs.flower;
  let s = 0;
  let f = 0;
  let l = 0;
  row.plants.forEach((entry, i) => {
    const { plant } = entry;
    const alpha = m.alphaOf(row, entry);
    const clock = plant.clock - (1 - alpha) * plant.lastClock;
    const time = plant.time - (1 - alpha) * plant.lastDt;
    const inString = (kind) => plant.symbols.filter((symbol) => symbol.kind === kind).length;
    const own = standsOf(plant.symbols, clock, elongationAge);

    assert.equal(plant.pieces.length, inString('T'));
    assert.equal(plant.flowers.length, inString('F'));
    const ends = new Map();
    for (const piece of plant.pieces) {
      const record = stems[s++];
      assert.equal(record[9], i);
      const at = m.createStand();
      const length = m.pieceAt(piece, clock, elongationAge, at);
      near(record, at.base, 'stem base against pieceAt');
      near(record, m.standOf(plant, species, piece, clock).base, 'stem base against standOf');
      near(record, own.get(piece).base, 'stem base against the string');
      assert.ok(Math.abs(record[3] - length) < MM, `length ${record[3]}, expected ${length}`);
      const lengthOwn = piece.length_m * smoothstep((clock - piece.birth) / elongationAge);
      assert.ok(Math.abs(record[3] - lengthOwn) < MM, `length ${record[3]}, by itself ${lengthOwn}`);
      const end = [0, 1, 2].map((k) => record[k] + record[4 + k] * record[3]);
      near(end, [0, 1, 2].map((k) => at.base[k] + length * [Math.sin(piece.splay) * Math.cos(piece.azimuth),
        Math.sin(piece.splay) * Math.sin(piece.azimuth), Math.cos(piece.splay)][k]), 'stem end');
      ends.set(piece, end);
      assert.equal(record[7], Math.fround(piece.thickness_m));
      const born = clock >= piece.birth - 1e-9;
      const fade = born ? Math.min(1, Math.max(0, (time - piece.fadeStart) / stemFade)) : 1;
      assert.ok(Math.abs(record[8] - fade) < 1e-5, `stem fade ${record[8]}, expected ${fade}`);
      const health = piece.prevHealth + (piece.health - piece.prevHealth) * alpha;
      assert.ok(Math.abs(record[10] - health) < 1e-6, `stem health ${record[10]}, expected ${health}`);
      seen.witheringStem ||= born && record[10] > 0 && record[10] < 1;
      seen.fadingStem ||= born && record[8] > 0 && record[8] < 1;
      seen.growing ||= born && record[3] < 0.99 * piece.length_m;
      seen.unborn ||= !born;
      seen.branch ||= piece.below !== null && piece.below.shoot !== piece.shoot;
    }
    for (const { symbol, flowers: ofShoot } of plant.shoots) {
      for (const flower of ofShoot) {
        const record = flowers[f++];
        assert.equal(record[11], i);
        const stand = m.standOf(plant, species, flower, clock);
        near(record, centreOf(stand.base, flower), 'flower centre against standOf');
        near(record, centreOf(own.get(flower).base, flower), 'flower centre against the string');
        const age = clock - flower.birth;
        const born = age >= -1e-9;
        const open = born ? radius * Math.sqrt(flower.size) * smoothstep(age / openingAge) : 0;
        assert.ok(Math.abs(record[3] - open) < 1e-6, `radius ${record[3]}, expected ${open}`);
        assert.ok(Math.abs(Math.hypot(record[4], record[5], record[6]) - 1) < 1e-6);
        near(record, [0, 1, 2].map((k) => stand.base[k] + record[4 + k] * record[8]), 'the stalk ends at its place');
        assert.equal(record[7], Math.fround(flower.turn));
        const health = flower.prevHealth + (flower.health - flower.prevHealth) * alpha;
        assert.ok(Math.abs(record[9] - health) < 1e-6);
        const fade = born ? Math.min(1, Math.max(0, (time - flower.fadeStart) / flowerFade)) : 1;
        assert.ok(Math.abs(record[10] - fade) < 1e-5, `flower fade ${record[10]}, expected ${fade}`);
        seen.wilting ||= born && record[9] > 0 && record[9] < 1;
        seen.fadingFlower ||= born && record[10] > 0 && record[10] < 1;
        seen.onPiece ||= flower.below !== null;
        const below = flower.below;
        if (below !== null && below.shoot === symbol) {
          near([0, 1, 2].map((k) => record[k] - record[4 + k] * record[8]), ends.get(below), 'flower on its piece');
        }
      }
    }
    for (const { symbol, leaves } of plant.shoots) {
      for (const leaf of leaves) {
        const base = leafRecords.subarray(l * m.LEAF_FLOATS, l * m.LEAF_FLOATS + 3);
        l++;
        if (leaf.below === null) {
          near(base, symbol.base, 'leaf on no piece');
          continue;
        }
        near(base, m.standOf(plant, species, leaf, clock).base, 'leaf base against standOf');
        if (leaf.below.shoot === symbol) {
          near(base, ends.get(leaf.below), 'leaf on the end of its piece');
          seen.leafOnPiece = true;
        }
      }
    }
  });
  assert.equal(s, parts.stemCount);
  assert.equal(f, parts.flowerCount);
  return parts;
}

const NOTHING_SEEN = () => ({
  growing: false, unborn: false, branch: false, onPiece: false, leafOnPiece: false, wilting: false,
  fadingFlower: false, fadingStem: false, witheringStem: false,
});

test('every record agrees with where its organ stands, at moments between steps, through growth and death', async () => {
  const m = await load();
  const species = makeStemmed();
  const row = m.createRow(species, { seed: 1, count: COUNT });
  const seen = NOTHING_SEEN();
  let most = { stems: 0, flowers: 0 };
  // Watered, then dry until the plants are gone.
  for (const [seconds, supply] of [[25, 1], [40, 0]]) {
    for (let t = 0; t < seconds; t += 0.07) {
      m.advanceRow(row, species, 0.07, { supply, autoRestart: false });
      const parts = checkRow(m, row, species, seen);
      most = { stems: Math.max(most.stems, parts.stemCount), flowers: Math.max(most.flowers, parts.flowerCount) };
    }
  }
  assert.ok(Object.values(seen).every(Boolean), `cases not met: ${JSON.stringify(seen)}`);
  assert.ok(most.stems > 16 && most.flowers > 16, `the arrays never had to grow: ${JSON.stringify(most)}`);
  assert.ok(row.plants.every(({ plant }) => plant.gone));
  const parts = m.poseRowParts(row, species);
  assert.deepEqual([parts.stemCount, parts.flowerCount], [0, 0]);
});

test('ends move without a jump from one step into the next', async () => {
  const m = await load();
  const species = makeStemmed();
  const row = m.createRow(species, { seed: 3, count: 1 });
  const [entry] = row.plants;
  const ends = (alphaTime) => {
    row.time = alphaTime;
    const parts = m.poseRowParts(row, species);
    return new Map(entry.plant.pieces.map((piece, k) => {
      const record = parts.stems.subarray(k * m.STEM_FLOATS, (k + 1) * m.STEM_FLOATS);
      return [piece, [0, 1, 2].map((d) => record[d] + record[4 + d] * record[3])];
    }));
  };
  let compared = 0;
  let moved = 0;
  for (let step = 0; step < 150; step++) {
    m.advanceRow(row, species, m.STEP_S, { supply: 1, autoRestart: false });
    const now = entry.steps * m.STEP_S;
    const start = ends(now);
    const after = ends(now + m.STEP_S * 0.999999);
    m.advanceRow(row, species, now + m.STEP_S - row.time, { supply: 1, autoRestart: false });
    const next = ends(entry.steps * m.STEP_S);
    for (const [piece, end] of after) {
      if (!next.has(piece)) continue;
      near(next.get(piece), end, `step ${step}`);
      compared++;
      moved += Math.hypot(...[0, 1, 2].map((d) => end[d] - start.get(piece)[d])) > 2 * MM;
    }
  }
  assert.ok(compared > 100 && moved > 10, `${compared} compared, ${moved} moved within a step`);
});

test('a plant without pieces has no records and keeps its leaf bases', async () => {
  const m = await load();
  const { createGrass, grassDefaults } = await import('../public/worlds/glade/species/grass.mjs');
  const species = createGrass(grassDefaults());
  const row = m.createRow(species, { seed: 1, count: 2 });
  for (let i = 0; i < 200; i++) m.advanceRow(row, species, 0.05, { supply: 1, autoRestart: false });
  const parts = m.poseRowParts(row, species);
  assert.deepEqual([parts.stemCount, parts.flowerCount], [0, 0]);
  const leafRecords = new Float32Array(m.LEAF_FLOATS * m.rowLeafCount(row));
  const table = new Float32Array(24);
  m.poseRow(row, species, leafRecords, table);
  const untouched = new Float32Array(leafRecords.length);
  row.plants.reduce((index, { plant }, i) => m.poseLeaves(plant, species, i, untouched, index), 0);
  assert.deepEqual(leafRecords, untouched);
});

const loadStep = async () => ({
  ...await loadEngine(),
  ...await import('../public/worlds/glade/engine/pose-parts.mjs'),
  ...await import('../public/worlds/glade/render/organ/part-layout.mjs'),
  ...await import('../public/worlds/glade/species/stock.mjs'),
});

const MOMENTS = [0, 0.25, 0.5, 0.75, 1];

/** A plant's records as the field keeps them: written anew only when the plant's `shownClock` has moved. */
class KeptRecords {
  constructor(m, row) {
    Object.assign(this, { m, row, shownClock: NaN, writes: 0 });
  }

  update(plant, species) {
    if (plant.shownClock === this.shownClock) return;
    const { m, row } = this;
    this.leaves = new Float32Array(m.LEAF_FLOATS * plant.leaves.length);
    this.parts = {
      lifts: new Float32Array(m.LIFT_FLOATS * plant.leaves.length), liftCount: 0,
      stems: new Float32Array(m.STEM_RECORD_FLOATS * plant.pieces.length), stemCount: 0,
      flowers: new Float32Array(m.FLOWER_RECORD_FLOATS * plant.flowers.length), flowerCount: 0,
    };
    m.poseLeaves(plant, species, row, this.leaves, 0);
    this.top = m.poseStepParts(plant, species, row, this.parts);
    this.shownClock = plant.shownClock;
    this.writes++;
  }
}

/** The pose clock of the plant table at `alpha`. */
function poseClockAt(m, plant, species, alpha) {
  const clock = new Float32Array(3);
  m.writePoseClock(plant.clock - plant.shownClock, plant.lastClock, plant.lastDt / species.organs.leaf.fade_s, alpha,
    clock, 0);
  return clock;
}

/** Raises the largest value seen of `key`. */
const raise = (worst, key, value) => { worst[key] = Math.max(worst[key] ?? 0, value); };
const distance = (a, b) => Math.hypot(...[0, 1, 2].map((k) => a[k] - b[k]));
const along = (base, direction, length) => base.map((x, k) => x + direction[k] * length);

/**
 * Compares what the kept records say at `alpha` with poseParts and poseLeafBases, and adds the largest differences to
 * `worst`: `mm`, `health`, `fade`, and `axis` for directions.
 */
function compareAt(m, plant, species, kept, alpha, worst) {
  const shape = m.partShape(species);
  const poseClock = poseClockAt(m, plant, species, alpha);
  const now = m.createPartRecords();
  m.poseParts(plant, species, kept.row, alpha, now);
  assert.deepEqual([now.stemCount, now.flowerCount], [plant.pieces.length, plant.flowers.length]);
  records(now, m.STEM_FLOATS, 'stems', now.stemCount).forEach((want, k) => {
    const got = m.readStem(kept.parts.stems, k, poseClock, shape);
    if (got === null) {
      assert.deepEqual([want[8], want[3]], [1, 0], `stem ${k} is hidden before its birth only`);
      return;
    }
    raise(worst, 'mm', 1000 * distance(got.base, want));
    raise(worst, 'mm', 1000 * distance(along(got.base, got.direction, got.length),
      along([...want.subarray(0, 3)], want.subarray(4, 7), want[3])));
    raise(worst, 'axis', distance(got.direction, want.subarray(4, 7)));
    raise(worst, 'health', Math.abs(got.health - want[10]));
    raise(worst, 'fade', Math.abs(got.fade - want[8]));
    assert.deepEqual([got.thickness, got.row], [want[7], want[9]]);
    assert.ok(got.base[2] + got.length * got.direction[2] <= kept.top + 1e-6, `stem ${k} reaches above ${kept.top}`);
  });
  records(now, m.FLOWER_FLOATS, 'flowers', now.flowerCount).forEach((want, k) => {
    const got = m.readFlower(kept.parts.flowers, k, poseClock, shape);
    if (got === null) {
      assert.deepEqual([want[10], want[3]], [1, 0], `flower ${k} is hidden before its birth only`);
      return;
    }
    const centre = along(got.base, got.direction, got.stalk);
    raise(worst, 'mm', 1000 * distance(centre, want));
    raise(worst, 'mm', 1000 * Math.abs(got.radius * smoothstep(got.opened) - want[3]));
    raise(worst, 'axis', distance(got.direction, want.subarray(4, 7)));
    raise(worst, 'health', Math.abs(got.health - want[9]));
    raise(worst, 'fade', Math.abs(got.fade - want[10]));
    assert.deepEqual([got.turn, got.stalk, got.row, got.phase],
      [want[7], want[8], want[11], Math.fround(plant.flowers[k].phase)]);
    assert.ok(centre[2] + got.radius <= kept.top + 1e-6, `flower ${k} reaches above ${kept.top}`);
  });
  const leaves = kept.leaves.slice();
  m.poseLeafBases(plant, species, alpha, leaves, 0);
  plant.leaves.forEach((_, k) => {
    const got = m.readLeafBase(kept.leaves, kept.parts.lifts, k, poseClock, shape);
    raise(worst, 'mm', 1000 * distance(got, leaves.subarray(k * m.LEAF_FLOATS)));
  });
}

const OFF_LIMITS = { mm: 0.5, health: 0.01, fade: 0.01, axis: 1e-3 };

const checkOff = (worst, limits, what) => {
  for (const [key, most] of Object.entries(limits)) {
    assert.ok((worst[key] ?? 0) <= most, `${what}: ${key} is off by ${worst[key]}, most ${most}`);
  }
};

const isFading = ({ fadeStart }, time) => fadeStart < time;

test('over the lives of 40 stock plants the kept records give what poseParts and poseLeafBases do at any moment',
  async () => {
    const m = await loadStep();
    const worst = {};
    const seen = {
      rested: 0, rising: 0, leafRises: 0, flowerRises: 0, unborn: 0, wilting: 0, stemFades: 0, flowerFades: 0, gone: 0,
    };
    for (let seed = 1; seed <= 40; seed++) {
      const preset = seed % 2 ? 'standing' : 'walking';
      const values = { ...m.stockDefaults(), ...m.STOCK_RATES[preset] };
      // Every second pair has long pieces and stalks.
      const species = m.createStock(seed % 4 < 2 ? values : { ...values, stem_mm: 100, spike_mm: 40, stalk_mm: 40 });
      const plant = m.createPlant(species, seed);
      const bed = createBed(m, species);
      const kept = new KeptRecords(m, seed);
      // Grown, short of water, watered again, then dry until it is gone.
      const [grown, short, again, dry] = preset === 'standing' ? [40, 5, 10, 45] : [18, 2, 6, 20];
      const shareAt = (t) => (t < grown ? 1 : t < grown + short ? 0.2 : t < grown + short + again ? 1 : 0);
      const dt = 1 / 6;
      for (let t = 0; t < grown + short + again + dry && !plant.gone; t += dt) {
        const wrote = kept.writes;
        const { prices } = plant;
        feed(m, plant, species, bed, shareAt(t), dt);
        kept.update(plant, species);
        const { pieces, flowers, leaves, clock, lastClock, time } = plant;
        // Only a resting plant that has lost something writes: its loss goes on.
        if (plant.prices === prices && !plant.dead && !plant.restless) {
          assert.equal(kept.writes, wrote, `seed ${seed} at ${t} s: a resting plant wrote`);
          seen.rested++;
        }
        for (const alpha of MOMENTS) {
          compareAt(m, plant, species, kept, alpha, worst);
          checkOff(worst, OFF_LIMITS, `${preset} seed ${seed} at ${t} s, alpha ${alpha}`);
        }
        const rises = ({ below }) => m.isRising(below, clock - lastClock, species.organs.stem.elongation_age);
        seen.rising += pieces.some(rises);
        seen.leafRises += leaves.some(rises);
        seen.flowerRises += flowers.some(rises);
        seen.unborn += pieces.some(({ birth }) => birth === clock);
        seen.wilting += pieces.some(({ health, prevHealth }) => health < prevHealth);
        seen.stemFades += pieces.some((piece) => isFading(piece, time));
        seen.flowerFades += flowers.some((flower) => isFading(flower, time));
      }
      seen.gone += plant.gone;
    }
    assert.ok(Object.values(seen).every((n) => n >= 20), JSON.stringify(seen));
  });

test('where several pieces lengthen below, or fades differ, the records are right at both ends of a step', async () => {
  const m = await loadStep();
  const ends = {};
  const between = {};
  const seen = { several: 0, steps: 0 };
  for (let seed = 1; seed <= 30; seed++) {
    const random = seededRandom(seed);
    const species = stemmedSettings(random);
    const plant = m.createPlant(species, seed);
    const bed = createBed(m, species);
    const kept = new KeptRecords(m, seed);
    for (let t = 0; t < 40 && !plant.gone; t += 1 / 6) {
      feed(m, plant, species, bed, t < 25 ? 1 : 0, 1 / 6);
      kept.update(plant, species);
      const began = plant.clock - plant.lastClock;
      const rising = (piece) => piece !== null && plant.clock > piece.birth &&
        began - piece.birth < species.organs.stem.elongation_age;
      const risingBelow = (organ) => {
        let count = 0;
        for (let piece = organ.below; piece !== null; piece = piece.below) count += rising(piece);
        return count;
      };
      seen.several += [...plant.pieces, ...plant.flowers, ...plant.leaves].some((organ) => risingBelow(organ) > 1);
      seen.steps++;
      for (const alpha of MOMENTS) compareAt(m, plant, species, kept, alpha, alpha % 1 === 0 ? ends : between);
      checkOff(ends, { ...OFF_LIMITS, mm: 0.01 }, `seed ${seed} at ${t} s, at an end of the step`);
    }
  }
  assert.ok(seen.several > 50, JSON.stringify(seen));
  // A piece of these is up to 80 mm long. In between it is off by the difference in pace of the pieces only.
  checkOff(between, { ...OFF_LIMITS, mm: 5 }, 'within a step');
});

test('a plant with flowers but without stem pieces has flower records and no lifts', async () => {
  const m = await loadStep();
  const species = makeFlowering();
  const plant = m.createPlant(species, 1);
  const bed = createBed(m, species);
  for (let k = 0; k < 400 && plant.flowers.length === 0; k++) feed(m, plant, species, bed);
  assert.ok(plant.flowers.length > 0);
  const none = new Float32Array(0);
  const flowers = new Float32Array(m.FLOWER_RECORD_FLOATS * plant.flowers.length);
  const out = { stems: none, stemCount: 0, lifts: none, liftCount: 0, flowers, flowerCount: 0 };
  assert.ok(m.poseStepParts(plant, species, 3, out) > 0);
  const flower = m.readFlower(flowers, 0, [0, 1, 0], m.partShape(species));
  assert.equal(flower.row, 3);
  assert.ok(distance(flower.base, plant.shoots.find((shoot) => shoot.flowers.length > 0).symbol.base) < 1e-6);
});

test('poseStepParts refuses arrays its records do not fit, by their name', async () => {
  const m = await loadStep();
  const species = m.createStock(m.stockDefaults());
  const plant = m.createPlant(species, 1);
  const bed = createBed(m, species);
  for (let k = 0; k < 400 && plant.flowers.length === 0; k++) feed(m, plant, species, bed);
  const kept = new KeptRecords(m, 0);
  kept.update(plant, species);
  for (const kind of ['stems', 'flowers', 'lifts']) {
    const short = { ...kept.parts, [kind]: kept.parts[kind].subarray(1) };
    assert.throws(() => m.poseStepParts(plant, species, 0, short), new RegExp(`${kind} does not fit`));
  }
});

test('tints lie in [0, 1) also as float32, spread evenly and apart from the sway frequency of the same seed',
  async () => {
    const m = await loadStep();
    const { mulberry32 } = await import('../public/worlds/glade/render/wind.mjs');
    const count = 20000;
    const bins = new Array(10).fill(0);
    let product = 0;
    for (let seed = 0; seed < count; seed++) {
      const tint = m.plantTint(seed);
      assert.ok(tint >= 0 && tint < 1 && Math.fround(tint) === tint, `seed ${seed}: ${tint}`);
      bins[Math.floor(10 * tint)]++;
      product += (tint - 0.5) * (mulberry32(seed)() - 0.5);
    }
    assert.ok(bins.every((n) => Math.abs(n - count / 10) < 200), `${bins}`);
    // The correlation of independent draws has a deviation of 1 / sqrt(count).
    assert.ok(Math.abs((12 * product) / count) < 0.03, `correlation ${(12 * product) / count}`);
  });
