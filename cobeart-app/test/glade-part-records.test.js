// The records of stem pieces and flowers for the plant page (engine/pose-parts.mjs), against the engine's standOf and
// pieceAt and against a calculation of their own, between the steps of branched stems.

const test = require('node:test');
const assert = require('node:assert/strict');
const { makeStemmed, standsOf, centreOf, smoothstep } = require('./helpers/glade-engine-lives.js');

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
