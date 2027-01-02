// The records of stem pieces and flowers and the lifts of leaves (engine/pose-parts.mjs), as
// render/organ/part-layout.mjs reads them at any moment of a step, against where the plant's string and its organs put
// them: every expected value here is worked out from these alone.

const test = require('node:test');
const assert = require('node:assert/strict');
const { assertSameNumbers } = require('./helpers/same-numbers');
const { makeStemmed, stemmedSettings, standsOf, centreOf, smoothstep } = require('./helpers/glade-engine-lives.js');
const { loadEngine, makeFlowering, createBed, feed, seededRandom } = require('./helpers/glade-engine-species.js');

const load = async () => ({
  ...await loadEngine(),
  ...await import('../public/worlds/glade/engine/pose-parts.mjs'),
  ...await import('../public/worlds/glade/render/organ/part-groups.mjs'),
  ...await import('../public/worlds/glade/render/organ/leaf-layout.mjs'),
  ...await import('../public/worlds/glade/render/organ/part-layout.mjs'),
  ...await import('../public/worlds/glade/species/stock.mjs'),
  ...await import('../public/worlds/glade/dev/plant-row.mjs'),
});

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const distance = (a, b) => Math.hypot(...[0, 1, 2].map((k) => a[k] - b[k]));
const along = (base, direction, length) => base.map((x, k) => x + direction[k] * length);
const axisOf = ({ azimuth, splay }) =>
  [Math.sin(splay) * Math.cos(azimuth), Math.sin(splay) * Math.sin(azimuth), Math.cos(splay)];

/** Share of the opening up to which a bud is closed, and the depth of a calyx in radii: those of the bake. */
const UNFOLDS = 0.45;
const CALYX_DEPTH = 0.8;

/**
 * Where the organs of `plant` are at `alpha` between its last two steps and how they look, from its string and its
 * organs: null for a stem piece or flower not born yet, and the bases of the leaves.
 */
function expectedAt(plant, species, alpha) {
  const clock = plant.clock - (1 - alpha) * plant.lastClock;
  const time = plant.time - (1 - alpha) * plant.lastDt;
  const { stem, flower: bloom } = species.organs;
  const stands = standsOf(plant.symbols, clock, stem?.elongation_age ?? 1);
  const isBorn = ({ birth }) => clock >= birth - 1e-9;
  const looks = (organ, fadeS) => ({
    health: organ.prevHealth + (organ.health - organ.prevHealth) * alpha,
    fade: clamp01((time - organ.fadeStart) / fadeS),
  });
  return {
    stems: plant.pieces.map((piece) => (!isBorn(piece) ? null : {
      ...looks(piece, stem.fade_s), base: stands.get(piece).base, direction: axisOf(piece),
      length: piece.length_m * smoothstep((clock - piece.birth) / stem.elongation_age),
      thickness: Math.fround(piece.thickness_m),
    })),
    flowers: plant.flowers.map((flower) => {
      if (!isBorn(flower)) return null;
      const { health, fade } = looks(flower, bloom.fade_s);
      const { base } = stands.get(flower);
      const radius = bloom.radius_m * Math.sqrt(flower.size);
      const lostS = (1 - health) * species.water.wilt_s + fade * bloom.fade_s;
      const opened = clamp01((clock - flower.birth - lostS / species.phyllochron_s) / bloom.opening_age);
      const calyx = Math.min(flower.stalk_m, CALYX_DEPTH * radius);
      const stalk = calyx + (flower.stalk_m - calyx) * smoothstep(opened / UNFOLDS);
      return {
        health, fade, base, radius, opened, centre: centreOf(base, { ...flower, stalk_m: stalk }),
        turn: Math.fround(flower.turn), phase: Math.fround(flower.phase),
      };
    }),
    leaves: plant.leaves.map((leaf) => stands.get(leaf).base),
  };
}

/** Raises the largest value seen of `key`. */
const raise = (worst, key, value) => { worst[key] = Math.max(worst[key] ?? 0, value); };

/**
 * Compares what the records in `group` say of the plant of table row `row` with expectedAt, and adds the largest
 * differences to `worst`: `mm`, `health`, `fade`, `opened`, and `axis` for directions. The plant's records start at
 * `from` of each kind, and none of its stem pieces and flowers reaches above `top`, m.
 */
function compareAt(m, plant, species, { group, row, poseClock, top = Infinity, from = {} }, alpha, worst) {
  const shape = m.partShape(species);
  const { stems, flowers, leaves } = expectedAt(plant, species, alpha);
  stems.forEach((want, k) => {
    const got = m.readStem(group.stems, (from.stems ?? 0) + k, poseClock, shape);
    assert.equal(got === null, want === null, `stem ${k} is hidden before its birth only`);
    if (got === null) return;
    raise(worst, 'mm', 1000 * distance(got.base, want.base));
    raise(worst, 'mm', 1000 * distance(along(got.base, got.direction, got.length),
      along(want.base, want.direction, want.length)));
    raise(worst, 'axis', distance(got.direction, want.direction));
    raise(worst, 'health', Math.abs(got.health - want.health));
    raise(worst, 'fade', Math.abs(got.fade - want.fade));
    assert.deepEqual([got.thickness, got.row], [want.thickness, row]);
    assert.ok(got.base[2] + got.length * got.direction[2] <= top + 1e-6, `stem ${k} reaches above ${top}`);
  });
  flowers.forEach((want, k) => {
    const got = m.readFlower(group.flowers, (from.flowers ?? 0) + k, poseClock, shape);
    assert.equal(got === null, want === null, `flower ${k} is hidden before its birth only`);
    if (got === null) return;
    const centre = along(got.base, got.direction, got.stalk);
    raise(worst, 'mm', 1000 * distance(got.base, want.base));
    raise(worst, 'mm', 1000 * distance(centre, want.centre));
    raise(worst, 'mm', 1000 * Math.abs(got.radius - want.radius));
    raise(worst, 'health', Math.abs(got.health - want.health));
    raise(worst, 'fade', Math.abs(got.fade - want.fade));
    raise(worst, 'opened', Math.abs(got.opened - want.opened));
    assert.deepEqual([got.turn, got.row, got.phase], [want.turn, row, want.phase]);
    assert.ok(centre[2] + got.radius <= top + 1e-6, `flower ${k} reaches above ${top}`);
  });
  leaves.forEach((want, k) => {
    const index = (from.leaves ?? 0) + k;
    const got = group.liftCount === 0
      ? group.records.subarray(index * m.LEAF_FLOATS, index * m.LEAF_FLOATS + 3)
      : m.readLeafBase(group.records, group.lifts, index, poseClock, shape);
    raise(worst, 'mm', 1000 * distance(got, want));
  });
}

const OFF_LIMITS = { mm: 0.5, health: 0.01, fade: 0.01, axis: 1e-3, opened: 0.01 };

const checkOff = (worst, limits, what) => {
  for (const [key, most] of Object.entries(limits)) {
    assert.ok((worst[key] ?? 0) <= most, `${what}: ${key} is off by ${worst[key]}, most ${most}`);
  }
};

test('the page writes the records, pose clock and tint of every plant of its row, until all are gone', async () => {
  const m = await load();
  const species = makeStemmed();
  const row = m.createRow(species, { seed: 1, count: 4 });
  const group = m.createGroup();
  const table = new Float32Array(row.plants.length * m.PLANT_FLOATS);
  const worst = {};
  const most = { stemCount: 0, flowerCount: 0 };
  // Watered, then dry until the plants are gone.
  for (const [seconds, supply] of [[25, 1], [40, 0]]) {
    for (let t = 0; t < seconds; t += 0.07) {
      m.advanceRow(row, species, 0.07, { supply, autoRestart: false });
      const { version } = group;
      m.poseRow(row, species, group, table);
      assert.notEqual(group.version, version);
      const from = { stems: 0, flowers: 0, leaves: 0 };
      row.plants.forEach((entry, i) => {
        const { plant, seed } = entry;
        const poseClock = table.subarray(i * m.PLANT_FLOATS + m.PLANT_CLOCK, i * m.PLANT_FLOATS + m.PLANT_CLOCK + 3);
        compareAt(m, plant, species, { group, row: i, poseClock, from }, m.alphaOf(row, entry), worst);
        // The long pieces of these stems lengthen several at a time, at different paces within a step.
        checkOff(worst, { ...OFF_LIMITS, mm: 5 }, `plant ${i} at ${row.time} s`);
        assert.equal(table[i * m.PLANT_FLOATS + m.PLANT_TINT], m.plantTint(seed));
        from.stems += plant.pieces.length;
        from.flowers += plant.flowers.length;
        from.leaves += plant.leaves.length;
      });
      assert.deepEqual([group.stemCount, group.flowerCount, group.leafCount, group.liftCount],
        [from.stems, from.flowers, from.leaves, from.leaves]);
      for (const key of Object.keys(most)) most[key] = Math.max(most[key], group[key]);
    }
  }
  assert.ok(Object.values(most).every((n) => n > 16), JSON.stringify(most));
  assert.ok(row.plants.every(({ plant }) => plant.gone));
  assert.deepEqual([group.leafCount, group.liftCount, group.stemCount, group.flowerCount], [0, 0, 0, 0]);
});

test('a plant of a species without stems has leaf records as poseLeaves writes them, and no others', async () => {
  const m = await load();
  const { createGrass, grassDefaults } = await import('../public/worlds/glade/species/grass.mjs');
  const species = createGrass(grassDefaults());
  const row = m.createRow(species, { seed: 1, count: 2 });
  for (let i = 0; i < 200; i++) m.advanceRow(row, species, 0.05, { supply: 1, autoRestart: false });
  const group = m.createGroup();
  m.poseRow(row, species, group, new Float32Array(2 * m.PLANT_FLOATS));
  assert.deepEqual([group.stemCount, group.flowerCount, group.liftCount], [0, 0, 0]);
  const alone = new Float32Array(group.leafCount * m.LEAF_FLOATS);
  const count = row.plants.reduce((index, { plant }, i) => m.poseLeaves(plant, species, i, alone, index), 0);
  assert.ok(count > 5);
  assert.equal(count, group.leafCount);
  assertSameNumbers(group.records.subarray(0, alone.length), alone);
});

test('a plant with stems whose flower is not drawn counts no flower record', async () => {
  const m = await load();
  const stock = m.createStock(m.stockDefaults());
  const species = { ...stock, organs: { ...stock.organs, flower: { ...stock.organs.flower, drawn: false } } };
  const plant = m.createPlant(species, 1);
  const bed = createBed(m, species);
  for (let k = 0; k < 400 && plant.flowers.length === 0; k++) feed(m, plant, species, bed);
  assert.ok(plant.flowers.length > 0 && plant.pieces.length > 0);
  const group = m.createGroup();
  m.appendRecords(group, plant, species, 0);
  assert.deepEqual([group.flowerCount, group.stemCount], [0, plant.pieces.length]);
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
    const leafCount = plant.leaves.length;
    this.group = {
      records: new Float32Array(m.LEAF_FLOATS * leafCount), leafCount: 0,
      lifts: new Float32Array(m.LIFT_FLOATS * leafCount), liftCount: 0,
      stems: new Float32Array(m.STEM_RECORD_FLOATS * plant.pieces.length), stemCount: 0,
      flowers: new Float32Array(m.FLOWER_RECORD_FLOATS * plant.flowers.length), flowerCount: 0,
    };
    m.poseLeaves(plant, species, row, this.group.records, 0);
    this.top = m.poseStepParts(plant, species, row, this.group);
    this.group.liftCount = leafCount;
    this.group.leafCount = leafCount;
    this.shownClock = plant.shownClock;
    this.writes++;
  }

  /** What compareAt reads, with the pose clock of the plant table at `alpha`. */
  at(plant, species, alpha) {
    const { m, group, row, top } = this;
    const poseClock = new Float32Array(3);
    m.writePoseClock(plant.clock - plant.shownClock, plant.lastClock, plant.lastDt / species.organs.leaf.fade_s, alpha,
      poseClock, 0);
    return { group, row, top, poseClock };
  }
}

const isFading = ({ fadeStart }, time) => fadeStart < time;

test('over the lives of 40 stock plants the kept records say at any moment where its organs are and how they look',
  async () => {
    const m = await load();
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
          compareAt(m, plant, species, kept.at(plant, species, alpha), alpha, worst);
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
  const m = await load();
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
      for (const alpha of MOMENTS) {
        compareAt(m, plant, species, kept.at(plant, species, alpha), alpha, alpha % 1 === 0 ? ends : between);
      }
      checkOff(ends, { ...OFF_LIMITS, mm: 0.01 }, `seed ${seed} at ${t} s, at an end of the step`);
    }
  }
  assert.ok(seen.several > 50, JSON.stringify(seen));
  // A piece of these is up to 80 mm long. In between it is off by the difference in pace of the pieces only.
  checkOff(between, { ...OFF_LIMITS, mm: 5 }, 'within a step');
});

test('a plant with flowers but without stem pieces has flower records and no lifts', async () => {
  const m = await load();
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
  const m = await load();
  const species = m.createStock(m.stockDefaults());
  const plant = m.createPlant(species, 1);
  const bed = createBed(m, species);
  for (let k = 0; k < 400 && plant.flowers.length === 0; k++) feed(m, plant, species, bed);
  const kept = new KeptRecords(m, 0);
  kept.update(plant, species);
  for (const kind of ['stems', 'flowers', 'lifts', 'records']) {
    const short = { ...kept.group, liftCount: 0, leafCount: 0, [kind]: kept.group[kind].subarray(1) };
    assert.throws(() => m.poseStepParts(plant, species, 0, short), new RegExp(`${kind} does not fit`));
  }
});

test('a flower that wilts before it is open stays as closed as it was, and one that is open stays open', async () => {
  const m = await load();
  const species = m.createStock(m.stockDefaults());
  const shape = m.partShape(species);
  const wiltAge = species.water.wilt_s / species.phyllochron_s;
  const { opening_age: openingAge } = species.organs.flower;
  // Without water a flower loses all health over wilt_s and then fades, while the clock of the plant goes on.
  const openedAt = (age, lost) => {
    const flower = new Float32Array(m.FLOWER_RECORD_FLOATS);
    flower.set([0, 0, 0.1, -age - lost * wiltAge, 0, 0, 0, 0, 0, 0, 0.018, 0, 1 - lost, 1 - lost, 0, 0, 1, 0.5]);
    return m.readFlower(flower, 0, [0, 1, 0], shape).opened;
  };
  for (const share of [0.1, 0.4, 0.7, 1]) {
    for (const lost of [0, 0.3, 0.95, 1]) {
      assert.ok(Math.abs(openedAt(share * openingAge, lost) - share) < 1e-6, `${share} opened, ${lost} lost`);
    }
  }
});

test('tints lie in [0, 1) also as float32, spread evenly and apart from the sway frequency of the same seed',
  async () => {
    const m = await load();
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
