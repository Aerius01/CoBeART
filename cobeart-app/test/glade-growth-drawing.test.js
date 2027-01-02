// The records that growth/drawing.mjs writes of plants of the new growth engine, as render/organ/part-layout.mjs reads
// them, against where the plants themselves and the light map have their parts, and how they go on from turn to turn.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const path = require('node:path');
const { loadGrowth, chanceFrom, handTree, near } = require('./helpers/glade-growth-plants');

const GLADE = '../public/worlds/glade';
const load = async () => {
  const modules = await Promise.all(['growth/drawing', 'render/organ/growth-look', 'render/organ/part-groups',
    'render/organ/part-layout', 'render/organ/leaf-layout', 'engine/blade']
    .map((file) => import(`${GLADE}/${file}.mjs`)));
  const lib = Object.assign({}, ...modules, await loadGrowth());
  return { ...lib, DRAWN: [lib.GRASS, lib.GRASS_TUFT, lib.STOCK] };
};

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smoothstep = (x) => clamp01(x) ** 2 * (3 - 2 * clamp01(x));
const distance = (a, b) => Math.hypot(...[0, 1, 2].map((k) => a[k] - b[k]));
const along = (base, direction, length) => base.map((x, k) => x + direction[k] * length);

/** A plant alone in a small world with its drawing, which `turn` keeps up to date. */
function draw(lib, species, seed, options) {
  const lab = lib.createLab(options);
  const grown = lib.addPlant(lab, species, seed, 50, 50);
  const drawing = lib.createDrawing();
  return {
    lab, grown, plant: grown.plant, drawing, look: lib.growthLook(species), shape: lib.growthShape(species),
    turn() {
      lib.turnLab(lab);
      lib.noteTurn(drawing, grown.plant, grown.turn, lab.time - lib.TURN_S, lib.TURN_S);
      return grown.turn;
    },
  };
}

const ROW = 3;

/** Writes the records after some of another plant, to see that they start where they should. */
function write(lib, { drawing, look }) {
  const group = { ...lib.createGroup(), leafCount: 2, liftCount: 2, stemCount: 1, flowerCount: 4 };
  for (const [key, { floats }] of Object.entries(lib.RECORD_KINDS)) group[key] = new Float32Array(4 * floats);
  const top = lib.appendDrawing(group, drawing, look, ROW);
  return { ...group, top };
}

/** The counts of a group, in the order of RECORD_KINDS. */
const countsOf = (lib, group) => Object.values(lib.RECORD_KINDS).map(({ count }) => group[count]);

/** What the records in `group` say at `time`, by the part of the plant they belong to. */
function readAt(lib, { drawing, shape, plant }, group, time) {
  const poseClock = new Float32Array(3);
  lib.writePoseClock(drawing, time, poseClock, 0);
  const [clock, alpha, fadeClock] = poseClock;
  const parts = [...drawing.parts.keys()];
  const seen = new Map();
  parts.filter(({ kind }) => kind === 'leaf').forEach((leaf, i) => {
    const o = (i + 2) * lib.LEAF_FLOATS;
    const record = group.records.subarray(o, o + lib.LEAF_FLOATS);
    const age = clock - record[6];
    const extension = smoothstep(age / lib.ELONGATION_AGE);
    const [azimuth, outward] = [record[8], record[9]];
    seen.set(leaf, {
      base: lib.readLeafBase(group.records, group.lifts, i + 2, poseClock, shape), record,
      axis: [outward * Math.cos(azimuth), outward * Math.sin(azimuth), Math.sqrt(1 - outward * outward)],
      sheath: (record[3] * lib.SHEATH_M + record[7]) * extension, extension,
      health: clamp01(record[12] + (record[13] - record[12]) * alpha),
      opacity: age < -lib.BIRTH_TOLERANCE ? 0 : 1 - clamp01(record[14] + fadeClock),
    });
  });
  parts.filter(({ kind }) => kind === 'flower').forEach((flower, i) => {
    const got = lib.readFlower(group.flowers, i + 4, poseClock, shape);
    seen.set(flower, got === null ? { opacity: 0 } : {
      ...got, opacity: 1 - got.fade, end: along(got.base, got.direction, got.stalk),
      record: group.flowers.subarray((i + 4) * lib.FLOWER_RECORD_FLOATS, (i + 5) * lib.FLOWER_RECORD_FLOATS),
    });
  });
  // Covered pieces have no record: each record is told by its birth and direction, which it holds rounded to float32.
  const pieces = parts.filter(({ kind }) => kind === undefined).map((piece) => ({ piece, told: [
    (piece.birth - drawing.time) / plant.species.pace.build_s, Math.sin(piece.splay) * Math.cos(piece.azimuth),
    Math.sin(piece.splay) * Math.sin(piece.azimuth)] }));
  for (let i = 1; i < group.stemCount; i++) {
    const record = group.stems.subarray(i * lib.STEM_RECORD_FLOATS, (i + 1) * lib.STEM_RECORD_FLOATS);
    const own = pieces.filter(({ told }) => distance(told, [record[3], record[8], record[9]]) < 5e-5);
    assert.equal(own.length, 1, 'every stem record belongs to one piece');
    const [{ piece }] = own;
    assert.ok(!seen.has(piece), 'every piece has one stem record');
    const got = lib.readStem(group.stems, i, poseClock, shape);
    seen.set(piece, got === null ? { opacity: 0 }
      : { ...got, opacity: 1 - got.fade, end: along(got.base, got.direction, got.length), record });
  }
  return seen;
}

/** Where the end of a piece is at a moment while it and those below lengthen over 1 P, from the pieces alone. */
function endAt(piece, time, buildS) {
  const end = [0, 0, 0];
  for (let at = piece; at.parent !== null; at = at.parent) {
    const grown = smoothstep((time - at.birth) / buildS);
    for (let k = 0; k < 3; k++) end[k] += grown * (at.end[k] - at.parent.end[k]);
  }
  return end;
}

test('every part stands where the plant has it, and its light map, grown and half grown', async () => {
  const lib = await load();
  const counts = { leaves: 0, flowers: 0, stems: 0, growing: 0 };
  for (const species of lib.DRAWN) {
    for (let seed = 1; seed <= 12; seed++) {
      const drawn = draw(lib, species, seed);
      const buildS = species.pace.build_s;
      for (const until of [1 + seed / 4, 5 + seed / 2, 60]) {
        while (drawn.lab.time < until) drawn.turn();
        const { drawing, plant, look } = drawn;
        const group = write(lib, drawn);
        // The end of the last turn, which is what the light map was read at.
        const seen = readAt(lib, drawn, group, drawn.lab.time);
        const label = `${species.name} ${seed} at ${until}`;
        for (const piece of plant.pieces.slice(1)) {
          const end = endAt(piece, drawing.time, buildS);
          const start = endAt(piece.parent, drawing.time, buildS);
          const isGrown = drawing.time - piece.birth >= buildS;
          counts.growing += !isGrown;
          if (isGrown) assert.ok(distance(end, piece.end) < 1e-9, label);
          if (piece.leaf !== null) {
            const got = seen.get(piece.leaf);
            counts.leaves++;
            assert.ok(distance(got.base, look.hasSheaths ? start : end) < 1e-6, `${label}: leaf`);
            near(got.record[3] * lib.SHEATH_M + got.record[7], look.hasSheaths ? piece.length_m : 0, label, 1e-6);
            if (isGrown && got.extension === 1) {
              assert.ok(distance(along(got.base, got.axis, got.sheath), piece.end) < 1e-6, `${label}: blade`);
            }
            assert.deepEqual([...got.record.subarray(3, 6)],
              [piece.leaf.scale, piece.leaf.azimuth, piece.leaf.angle_offset].map(Math.fround));
            assert.deepEqual([...got.record.subarray(9, 12)], Array(3).fill(Math.fround(Math.sin(piece.splay))));
            assert.equal(got.record[19], ROW, `${label}: row of a leaf`);
          }
          if (piece.flower !== null) {
            const got = seen.get(piece.flower);
            counts.flowers++;
            const points = new Float64Array(16);
            lib.flowerPoints(end, piece.flower, species.flower, Infinity, points);
            const centre = [0, 1, 2].map((k) => (points[k] + points[4 + k] + points[8 + k] + points[12 + k]) / 4);
            // The stalk of a bud is still short.
            const tip = along(got.base, got.direction, piece.flower.stalk_m);
            assert.ok(distance(tip, centre) < 1e-6, `${label}: flower`);
            if (got.opened === 1) assert.ok(distance(got.end, centre) < 1e-6, `${label}: open flower`);
            assert.equal(got.record[11], Math.fround(piece.flower.turn), `${label}: turn`);
            assert.equal(got.record[15], ROW, `${label}: row of a flower`);
          }
          const tube = seen.get(piece);
          if (tube === undefined) {
            assert.ok(look.hasSheaths && seen.get(piece.leaf).extension === 1, `${label}: covered`);
            continue;
          }
          counts.stems++;
          assert.ok(!look.hasSheaths || piece.leaf === null || piece.leaf.health < 1 ||
            drawing.time - lib.TURN_S - piece.leaf.birth < lib.ELONGATION_AGE * buildS, `${label}: bare`);
          assert.ok(distance(tube.base, start) < 1e-6 && distance(tube.end, end) < 1e-6, `${label}: tube`);
          assert.equal(tube.record[11], Math.fround(look.stemThickness_m), `${label}: thickness`);
          assert.equal(tube.record[15], ROW, `${label}: row of a stem`);
        }
        const highest = Math.max(...[...seen.values()].map(({ end }) => end?.[2] ?? 0));
        assert.ok(group.top >= highest, `${label}: reaches ${highest}, not ${group.top}`);
      }
    }
  }
  for (const [what, count] of Object.entries(counts)) assert.ok(count > 50, `${what}: ${count}`);
});

const LIVES = 200;

/** Whether a sound leaf with a full-grown sheath stands on the piece, also one that the piece has just lost. */
const isWrapped = (seen, piece) => [...seen].some(([part, { extension, health }]) =>
  part.kind === 'leaf' && part.piece === piece && extension === 1 && health === 1);

test('nothing jumps between two turns in 200 lives with droughts, and what is lost is gone in 2.5 s', async () => {
  const lib = await load();
  const worst = { base: 0, end: 0, health: 0, opacity: 0, opened: 0 };
  const seen = { withered: 0, dropped: 0, deaths: 0, covered: 0 };
  for (let seed = 1; seed <= LIVES; seed++) {
    const chance = chanceFrom(lib, seed);
    const species = lib.DRAWN[seed % 3];
    const drawn = draw(lib, species, seed, { rain: 0.01 * 20 ** chance(), full: 0.04 + 0.08 * chance() });
    const { lab, drawing } = drawn;
    const { rain } = lab;
    const dryFrom = 2 + 20 * chance();
    const dryUntil = dryFrom + 1 + 22 * chance();
    const lostAt = new Map();
    const looks = new Map();
    let before = null;
    let hasDied = false;
    while (lab.time < 36 && !hasDied) {
      lab.rain = lab.time >= dryFrom && lab.time < dryUntil ? 0 : rain;
      // The world's time when the turn is taken: the picture is at the end of the last one.
      const now = lab.time;
      const turn = drawn.turn();
      ({ hasDied } = turn);
      for (const part of turn.lost) {
        lostAt.set(part, now);
        seen[part.health <= 0 ? 'withered' : 'dropped']++;
      }
      const group = write(lib, drawn);
      const after = readAt(lib, drawn, group, now);
      for (const [part, got] of after) {
        const was = before?.get(part);
        if (was === undefined) {
          const isNew = drawing.time - part.birth < 1.5 * lib.TURN_S;
          const isUncovered = isWrapped(before ?? new Map(), part);
          assert.ok(got.opacity === 0 || isNew || isUncovered, `${species.name} ${seed}: appears at ${now} s`);
          seen.covered += isUncovered;
          continue;
        }
        if (was.opacity === 0 && got.opacity === 0) continue;
        worst.base = Math.max(worst.base, distance(got.base, was.base));
        worst.end = Math.max(worst.end, got.end === undefined ? 0 : distance(got.end, was.end));
        for (const key of ['health', 'opacity']) worst[key] = Math.max(worst[key], Math.abs(got[key] - was[key]));
        worst.opened = Math.max(worst.opened, Math.abs((got.opened ?? 0) - (was.opened ?? 0)));
      }
      for (const [part, was] of before ?? []) {
        if (after.has(part) || was.opacity < 1e-4) continue;
        assert.ok(isWrapped(after, part), `${species.name} ${seed}: vanishes at ${now} s`);
      }
      for (const [part, { record }] of after) {
        if (record === undefined) continue;
        const own = part.kind === 'leaf' ? `${record[15]} ${record[23]}` : `${record[17]}`;
        assert.equal(looks.get(part) ?? own, own, 'phase and variant stay');
        looks.set(part, own);
      }
      before = readAt(lib, drawn, group, lab.time);
      for (const [part, { opacity }] of before) {
        assert.ok(opacity < 1e-6 || !(lab.time - lostAt.get(part) > 2.2), `${species.name} ${seed}: lost long ago`);
      }
    }
    if (!hasDied) continue;
    seen.deaths++;
    // Its last records stay, and only the clock moves on.
    const group = write(lib, drawn);
    let last = before;
    for (let now = lab.time; now < lab.time + 2.5; now += 1 / 60) {
      const at = readAt(lib, drawn, group, now);
      for (const [part, got] of at) {
        const was = last.get(part);
        if (got.base !== undefined) assert.ok(distance(got.base, was.base) < 1.5e-3);
        for (const key of ['health', 'opacity']) {
          assert.ok(Math.abs((got[key] ?? 0) - (was[key] ?? 0)) < 0.02, `${species.name} ${seed}: ${key} after death`);
        }
      }
      assert.equal(lib.isGone(drawing, now), [...at.values()].every(({ opacity }) => opacity < 1e-4), `${now}`);
      last = at;
    }
    assert.ok(lib.isGone(drawing, drawing.time + 2.5));
  }
  assert.ok(worst.base < 5e-4 && worst.end < 5e-4, `moves by ${worst.base} and ${worst.end} m`);
  assert.ok(Math.max(worst.health, worst.opacity, worst.opened) < 0.02, JSON.stringify(worst));
  for (const [what, count] of Object.entries(seen)) assert.ok(count > 20, `${what}: ${count}`);
});

/** A drawing of a hand-built plant, and turns of it in which it loses what is given. */
function byHand(lib, species, axis) {
  const plant = handTree(lib, species, axis);
  const drawn = { plant, drawing: lib.createDrawing(), look: lib.growthLook(species), shape: lib.growthShape(species) };
  let time = 50;
  const turn = (lost = [], hasDied = false) => {
    time += lib.TURN_S;
    lib.noteTurn(drawn.drawing, plant, { lost, hasDied }, time, lib.TURN_S);
    return time;
  };
  return { ...drawn, turn };
}

test('a dropped branch wilts as one where it stood, then fades, 1 s each; what withered fades at once', async () => {
  const lib = await load();
  const branch = [{ splay: 1, leaf: true }, { splay: 0.8, flower: true }, { splay: 0.5, leaf: true }];
  const drawn = byHand(lib, lib.STOCK,
    [{ splay: 0.1 }, { splay: 0.2, leaf: true, branch }, { splay: 0.3, leaf: true }]);
  const { plant, turn } = drawn;
  plant.pieces.find(({ order }) => order === 1).leaf.health = 0.4;
  turn();
  const root = plant.pieces.find(({ order }) => order === 1);
  const gone = lib.removeBranch(plant, root);
  const organs = lib.organsOf({ pieces: gone });
  const own = lib.organsOf(plant)[0];
  const at = turn([...gone, ...organs]);
  const states = [];
  const stood = new Map();
  for (let k = 0; k <= 13; k++) {
    const seen = readAt(lib, drawn, write(lib, drawn), at + k * lib.TURN_S);
    states.push([...gone, ...organs].map((part) => seen.get(part) ?? { opacity: 0 }));
    for (const part of [...gone, ...organs]) {
      const base = seen.get(part)?.base;
      if (base === undefined) continue;
      assert.ok(distance(base, stood.get(part) ?? base) < 1e-9, 'it stays where it stood');
      stood.set(part, base);
    }
    near(seen.get(own).health, 1, 'the others stay well');
    if (k < 13) assert.equal(turn() > at, true);
  }
  // The picture runs a turn behind: the first state is that before the loss.
  states.forEach((parts, k) => parts.forEach(({ health = 0, opacity }, i) => {
    const first = gone.length === i ? 0.4 : 1;
    near(health, Math.max(0, first * (1 - k / 6)), `health of ${i} after ${k} turns`, 1e-6);
    near(opacity, clamp01(1 - (k - 6) / 6), `opacity of ${i} after ${k} turns`, 1e-5);
  }));
  assert.equal(drawn.drawing.parts.size, plant.pieces.length - 1 + lib.organsOf(plant).length);

  const leaf = lib.removeOrgan(own.piece, 'leaf');
  leaf.health = 0;
  const then = turn([leaf]);
  const fades = [0, 1, 4, 7].map((k) => {
    const { health, opacity } = readAt(lib, drawn, write(lib, drawn), then + k * lib.TURN_S).get(leaf) ??
      { health: 0, opacity: 0 };
    if (k < 7) for (let n = 0; n < (k === 0 ? 1 : 3); n++) turn();
    return [health, opacity].map((value) => Math.round(1e4 * value) / 1e4);
  });
  assert.deepEqual(fades, [[1, 1], [0, 1], [0, 0.5], [0, 0]]);
});

test('Turn.lost names every organ and piece that left, and a drawing changes nothing of its plant', async () => {
  const lib = await load();
  const partsOf = ({ pieces }) => [...pieces.slice(1), ...lib.organsOf({ pieces })];
  let lost = 0;
  let deaths = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const species = lib.DRAWN[seed % 3];
    const drawn = draw(lib, species, seed);
    const twin = lib.createLab();
    const { plant } = lib.addPlant(twin, species, seed, 50, 50);
    for (let turn = 0; turn < 240; turn++) {
      const before = partsOf(drawn.plant);
      twin.rain = drawn.lab.rain = turn > 120 && turn < 120 + 8 * seed ? 0 : 0.03;
      const told = drawn.turn();
      lib.turnLab(twin);
      write(lib, drawn);
      const after = new Set(told.hasDied ? [] : partsOf(drawn.plant));
      // By identity: a deep comparison of parts, which hold the whole plant, runs out of memory when it fails.
      const named = new Set(told.lost);
      const left = before.filter((part) => !after.has(part));
      assert.ok(named.size === told.lost.length && named.size === left.length && left.every((part) => named.has(part)),
        `${told.lost.length} named (${named.size} different), ${left.length} left`);
      assert.deepEqual([plant.random, plant.energy], [drawn.plant.random, drawn.plant.energy]);
      assert.equal(lib.printOf(plant), lib.printOf(drawn.plant));
      lost += told.lost.length;
      if (told.hasDied) {
        deaths++;
        break;
      }
    }
  }
  assert.ok(lost > 50 && deaths > 0, `${lost} lost, ${deaths} dead`);
});

test('phases and variants are spread evenly over the leaves, and phases over the flowers', async () => {
  const lib = await load();
  const phases = [0, 0, 0, 0];
  const flowerPhases = [0, 0, 0, 0];
  const variants = [0, 0, 0, 0];
  for (let seed = 1; seed <= 60; seed++) {
    const drawn = draw(lib, lib.GRASS, seed);
    while (drawn.lab.time < 15) drawn.turn();
    const { records, leafCount, flowers, flowerCount } = write(lib, drawn);
    for (let i = 2; i < leafCount; i++) {
      phases[Math.floor(4 * records[i * lib.LEAF_FLOATS + 15])]++;
      variants[records[i * lib.LEAF_FLOATS + 23]]++;
    }
    // The first records are those that write() leaves for another plant.
    for (let i = 4; i < flowerCount; i++) {
      flowerPhases[Math.floor(4 * flowers[i * lib.FLOWER_RECORD_FLOATS + 17])]++;
    }
  }
  for (const counts of [phases, variants, flowerPhases]) {
    const sum = counts.reduce((a, b) => a + b);
    assert.ok(sum > 100, `${counts}`);
    for (const count of counts) assert.ok(Math.abs(count / sum - 0.25) < 0.08, `${counts}`);
  }
});

test('wrong calls say what to do', async () => {
  const lib = await load();
  const drawn = draw(lib, lib.STOCK, 1);
  const { drawing, plant, look, lab } = drawn;
  const clock = new Float32Array([9, 9, 9]);
  lib.writePoseClock(drawing, 0, clock, 0);
  const unturned = lib.createGroup();
  const top = lib.writeRecords(drawing, look, 0, unturned);
  assert.deepEqual([[...clock], countsOf(lib, unturned), top], [[0, 0, 0], [0, 0, 0, 0], 0]);
  drawn.turn();
  drawn.turn();
  const well = { lost: [], hasDied: false };
  assert.throws(() => lib.noteTurn(drawing, plant, well, lab.time + 1, lib.TURN_S), /does not follow the last one/);
  assert.throws(() => lib.noteTurn(drawing, plant, well, lab.time, 0), /dt is 0/);
  assert.throws(() => lib.writePoseClock(drawing, drawing.time - 1, clock, 0), /before the last turn/);
  const cramped = lib.createGroup();
  assert.throws(() => lib.writeRecords(drawing, look, 0, cramped),
    /lifts does not fit 0 floats.*parts\.size records of that kind, 4 floats/);
  assert.deepEqual(countsOf(lib, cramped), [0, 0, 0, 0]);
  const filled = { ...lib.createGroup(), leafCount: 2, liftCount: 2, stemCount: 1, flowerCount: 4 };
  for (const key of Object.keys(lib.RECORD_KINDS)) lib.reserveRecords(filled, key, drawing.parts.size);
  lib.writeRecords(drawing, look, 0, filled);
  const parts = [...drawing.parts.keys()];
  const leaves = parts.filter(({ kind }) => kind === 'leaf').length;
  const flowers = parts.filter(({ kind }) => kind === 'flower').length;
  const stems = parts.length - leaves - flowers;
  assert.ok(leaves > 0 && stems > 0, `${leaves} leaves, ${stems} stems`);
  // A stock has no sheaths, so every piece is drawn.
  assert.deepEqual(countsOf(lib, filled), [2 + leaves, 2 + leaves, 1 + stems, 4 + flowers]);
  lib.noteTurn(drawing, plant, { lost: plant.pieces.slice(1), hasDied: true }, lab.time, lib.TURN_S);
  assert.throws(() => lib.noteTurn(drawing, plant, well, lab.time + lib.TURN_S, lib.TURN_S), /has died/);
  // A living plant whose turn is late stands still.
  const late = draw(lib, lib.STOCK, 2);
  late.turn();
  lib.writePoseClock(late.drawing, 5, clock, 0);
  assert.deepEqual([...clock], [0, 1, 0]);
});

test('every new species has a look with an existing leaf bake and the blade width the engine counts', async () => {
  const lib = await load();
  const organs = path.join(__dirname, GLADE, 'assets/organs');
  for (const species of lib.DRAWN) {
    const { leaf, variants } = lib.growthLook(species);
    assert.ok(existsSync(path.join(organs, `${leaf}.vat.glb`)));
    const textures = JSON.parse(readFileSync(path.join(organs, leaf, 'variants.json'), 'utf8'));
    assert.deepEqual(textures.variants, [...variants]);
  }
  const [grass, tuft, stock] = lib.DRAWN.map(lib.growthShape);
  assert.deepEqual(grass, tuft);
  // By area, at the lengths of these species, the bakes are as wide as 9.1 mm (a grass blade, area factor 1) and
  // 13.03 mm (that times the stock's 3.34). Drawn, the leaves are as wide as the engine counts.
  near(grass.bladeWidth * 9.1, 5.707, 'grass', 1e-3);
  near(stock.bladeWidth * 13.03, 13.95, 'stock', 1e-2);
  assert.deepEqual([grass.radius, lib.GRASS.flower.radius_m], [0.031, 0.004]);
  assert.equal(stock.radius, lib.STOCK.flower.radius_m);
  assert.equal(lib.growthShape(lib.changeSpecies(lib.STOCK, { flower: { radius_m: 0.02 } })).radius, 0.02);
  // Ages count in `build_s`.
  for (const species of lib.DRAWN) {
    const { openingAge, wiltAge, flowerFadeAge } = lib.growthShape(species);
    const { build_s: buildS, wilt_water_s: wiltS } = species.pace;
    near(openingAge, species.flower.open_s / buildS, `${species.name}: opening`);
    near(wiltAge, wiltS / buildS, `${species.name}: wilting`);
    near(flowerFadeAge, lib.FADE_S / buildS, `${species.name}: fading`);
  }
  // The stalks of the grass stay green to the top and ripen with their heads, those of the stock turn brownish.
  const { low, high, stalksRipen } = grass.stemColours;
  assert.deepEqual([high, stalksRipen], [low, true]);
  assert.notDeepEqual(stock.stemColours.high, stock.stemColours.low);
  assert.equal(stock.stemColours.stalksRipen, false);
  assert.throws(() => lib.growthLook({ ...lib.GRASS, name: 'moss' }), /species moss has no entry in GROWTH_LOOK/);
});
