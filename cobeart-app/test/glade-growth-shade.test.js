// What the plants of the new growth engine shade and what light they get, against slow sums over every point.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  loadGrowth, handTree, straightStem, randomStep, randomTree, chanceFrom,
} = require('./helpers/glade-growth-plants');

const GLADE = '../public/worlds/glade';
const ARENA = { x: [-250, 250], y: [-250, 250] };
const KINDS = ['leaf', 'flower'];
/** Age in phyllochrons far beyond the growth of any organ. */
const LONG = 100;

const near = (actual, expected, label, slack = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= slack, `${label}: ${actual} is not ${expected}`);

async function load() {
  const [growth, shade, light, blade] = await Promise.all([
    loadGrowth(), ...['growth/shade', 'engine/light', 'engine/blade'].map((file) => import(`${GLADE}/${file}.mjs`))]);
  return { ...growth, ...shade, light, blade };
}

function createWorld({ light }, extinction = 1) {
  const map = light.createLightMap(ARENA, extinction);
  return { map, own: light.createOwnIndex(map) };
}

const placeAt = (x, y, rotation = 0, mmPerModelMetre = 1000) => ({ x, y, rotation, mmPerModelMetre });

/** Makes a tree a plant on the map, with every organ it has. */
function plantOf(lib, tree, around) {
  tree.shade = lib.createShade();
  for (const organ of lib.organsOf(tree)) lib.enterOrgan(tree, around, organ);
  return tree;
}

/** One random build, growth or removal, with the organs it adds or takes away. */
function stepPlant(lib, plant, around, chance) {
  const { action, result } = randomStep(lib, plant, chance, around.time);
  if (action === 'leaf' || action === 'flower') lib.enterOrgan(plant, around, result);
  else if (action === 'removeBranch') {
    for (const organ of lib.organsOf({ pieces: result })) lib.leaveOrgan(plant, around, organ);
  } else if (action.startsWith('remove')) lib.leaveOrgan(plant, around, result);
  return action;
}

// The slow model: each organ's blade placed anew, as a list of points.

/** @returns {{column: number, level: number, area: number}[]} at an age in phyllochrons, without the module's help */
function pointsAt({ light }, map, place, species, { kind, piece, ...shape }, age) {
  const blade = new Int32Array(light.BLADE_STRIDE);
  const stand = { base: piece.end, azimuth: piece.azimuth, splay: piece.splay };
  if (kind === 'leaf') {
    light.placeBlade(map, place, stand, shape, Math.min(3, age), 0, species.leaf.area_factor, blade, 0);
  } else {
    light.placeFlower(map, place, stand, shape, species.flower, age, blade, 0);
  }
  const levels = map.shade.length / (map.nx * map.ny);
  const count = light.BLADE_STRIDE / 2;
  return Array.from({ length: count }, (_, i) =>
    ({ column: Math.floor(blade[i] / levels), level: blade[i] % levels, area: blade[count + i] }));
}

const pointsNow = (lib, { map, place, time }, { species }, organ) =>
  pointsAt(lib, map, place, species, organ, (time - organ.birth) / species.pace.build_s);
const pointsGrown = (lib, { map, place }, { species }, organ) => pointsAt(lib, map, place, species, organ, LONG);

/** Leaf area index above the middle of the point's cell. */
function depthOver({ column, level }, points) {
  let units = 0;
  for (const other of points) {
    if (other.column !== column) continue;
    if (other.level > level) units += other.area;
    else if (other.level === level) units += other.area / 2;
  }
  return units / (100 * 25 * 25);
}

/** mm² of fully lit area. */
const caughtUnder = ({ extinction }, points, others) => points.reduce(
  (sum, point) => sum + (point.area / 100) * Math.exp(-extinction * depthOver(point, others)), 0);

/** mm² that a full-grown leaf of the species shows on an upright piece, by the drawn blade. */
function unitOf({ blade }, species, { mmPerModelMetre }) {
  const out = new Float64Array(4 * blade.BLADE_POINTS);
  const { angle_rad: angle, scale, area_factor: factor } = species.leaf;
  blade.bladePoints({ base: [0, 0, 0], azimuth: 1, splay: 0 },
    { azimuth: 2, angle_offset: angle, scale, sheath_m: 0 }, 3, 0, factor, out);
  return (out[3] + out[7] + out[11] + out[15]) * mmPerModelMetre ** 2;
}

const lightUnder = (lib, around, { species }, kind, points, others) => {
  const full = kind === 'leaf' ? unitOf(lib, species, around.place)
    : points.reduce((sum, { area }) => sum + area / 100, 0);
  return full === 0 ? 1 : caughtUnder(around.map, points, others) / full;
};

/** What the blades of `victims` lose to `points`, among `others`, which hold the victims themselves. */
const lostTo = (lib, { map, place }, { species }, points, victims, others) => victims.reduce((sum, { blade }) => {
  const rest = others.filter((each) => each.blade !== blade).flatMap((each) => each.blade);
  return sum + caughtUnder(map, blade, rest) - caughtUnder(map, blade, [...rest, ...points]);
}, 0) / unitOf(lib, species, place);

/** A map with every organ of the plants at its present age. */
function filledAnew(lib, plants, around) {
  const fresh = createWorld(lib);
  const levels = fresh.map.shade.length / (fresh.map.nx * fresh.map.ny);
  for (const { plant, place } of plants) {
    for (const organ of lib.organsOf(plant)) {
      for (const { column, level, area } of pointsNow(lib, { ...around, place }, plant, organ)) {
        for (let below = 0; below < level; below++) fresh.map.shade[column * levels + below] += 2 * area;
        fresh.map.shade[column * levels + level] += area;
      }
    }
  }
  return fresh.map.shade;
}

test('after 1,000 random steps the map equals one filled anew, and is empty once all have left', async () => {
  const lib = await load();
  for (const species of lib.SPECIES) {
    const world = createWorld(lib);
    const chance = chanceFrom(lib, 11);
    const plants = [placeAt(-20, 3, 0.4), placeAt(15, -8, 2, 900)].map((place, i) =>
      ({ place, plant: plantOf(lib, lib.createTree(species, i + 1, 0), { ...world, place, time: 0 }) }));
    const actions = new Set();
    let organs = 0;
    let growing = 0;
    let time = 0;
    for (let i = 1; i <= 1000; i++) {
      time = i * 0.05;
      const { plant, place } = plants[i % 2];
      const around = { ...world, place, time };
      actions.add(stepPlant(lib, plant, around, chance));
      if (i % 3 === 0) for (const each of plants) lib.growShade(each.plant, { ...around, place: each.place });
      if (i % 50 !== 0) continue;
      for (const each of plants) lib.growShade(each.plant, { ...around, place: each.place });
      assert.deepEqual(world.map.shade, filledAnew(lib, plants, around), `${species.name}, step ${i}`);
      organs = Math.max(organs, ...plants.map((each) => lib.organsOf(each.plant).length));
      growing += plants[0].plant.shade.growing.size;
    }
    assert.equal(actions.size, 7);
    assert.ok(organs > 20 && growing > 20, `${organs} organs at most, ${growing} seen growing`);
    for (const { plant, place } of plants) {
      const { shade } = plant;
      assert.ok(shade.used < 500 && shade.blades.length >= shade.used * lib.light.BLADE_STRIDE);
      for (const organ of lib.organsOf(plant)) lib.leaveOrgan(plant, { ...world, place, time }, organ);
      assert.equal(shade.free.length, shade.used);
      assert.equal(shade.growing.size, 0);
    }
    assert.ok(world.map.shade.every((value) => value === 0));
  }
});

test('light and what is taken equal slow sums over all points, for built and planned organs', async () => {
  const lib = await load();
  const seen = { shaded: 0, takenByLeaf: 0, takenByFlower: 0, planned: 0 };
  for (const kind of KINDS) seen[`growing ${kind}`] = seen[`grown ${kind}`] = 0;
  for (const species of lib.SPECIES) {
    for (let seed = 1; seed <= 12; seed++) {
      const world = createWorld(lib, 0.5 + 0.2 * seed);
      const time = 60;
      const plants = [placeAt(-12, 5, seed), placeAt(10, -6, 2 * seed, 800 + 20 * seed)].map((place, i) => {
        const tree = randomTree(lib, species, 10 * seed + i, { steps: 60 });
        // Ages from 0 to 2 s: some leaves and flowers still grow, others are full grown.
        for (const organ of lib.organsOf(tree)) organ.birth = time - (organ.birth % 9) * 0.25;
        return { place, plant: plantOf(lib, tree, { ...world, place, time }) };
      });
      const before = world.map.shade.slice();
      const all = plants.flatMap(({ plant, place }) => lib.organsOf(plant).map((organ) =>
        ({ organ, plant, blade: pointsNow(lib, { ...world, place, time }, plant, organ) })));
      for (const { plant, place } of plants) {
        const around = { ...world, place, time };
        lib.readLight(plant, around);
        const leaves = all.filter((each) => each.plant === plant && each.organ.kind === 'leaf');
        for (const { organ, blade } of all.filter((each) => each.plant === plant)) {
          const label = `${species.name} ${seed} ${organ.kind}`;
          const others = all.filter((each) => each.organ !== organ);
          const shadow = others.flatMap((each) => each.blade);
          const grown = pointsGrown(lib, around, plant, organ);
          near(organ.light, lightUnder(lib, around, plant, organ.kind, blade, shadow), `${label} light`);
          const alone = lightUnder(lib, around, plant, organ.kind, grown, []);
          const grownLight = lightUnder(lib, around, plant, organ.kind, grown, shadow);
          near(organ.grownLight, grownLight, `${label} grownLight`);
          const taken = lostTo(lib, around, plant, grown, leaves.filter((each) => each.organ !== organ), others);
          near(lib.takenByGrown(plant, around, organ), taken, `${label} taken`);
          if (grownLight < 0.99 * alone) seen.shaded++;
          if (taken > 0.01) seen[organ.kind === 'leaf' ? 'takenByLeaf' : 'takenByFlower']++;
          seen[`${plant.shade.growing.has(organ) ? 'growing' : 'grown'} ${organ.kind}`]++;
        }
        for (const piece of plant.pieces.slice(1).filter(({ leaf, flower }) => leaf === null && flower === null)) {
          const direction = lib.drawDirection(plant, piece, 'stem');
          for (const on of [piece, lib.pieceFrom(species, piece, direction, 'stem', time)]) {
            for (const kind of KINDS) {
              const shape = kind === 'leaf' ? lib.leafShape(species, on) : lib.flowerShape(species, on);
              const grown = pointsGrown(lib, around, plant, { kind, piece: on, ...shape });
              const light = lightUnder(lib, around, plant, kind, grown, all.flatMap((each) => each.blade));
              const taken = lostTo(lib, around, plant, grown, leaves, all);
              near(lib.plannedLight(plant, around, on, kind), light, `${species.name} planned ${kind} light`);
              near(lib.plannedTaken(plant, around, on, kind), taken, `${species.name} planned ${kind} taken`);
              if (taken > 0.01) seen.planned++;
            }
          }
        }
      }
      assert.deepEqual(world.map.shade, before, 'reading leaves the shade as it was');
    }
  }
  for (const [what, count] of Object.entries(seen)) assert.ok(count >= 20, `${what} seen ${count} times`);
});

test('a planned organ has the light and takes what it does once built, at every moment of its growth', async () => {
  const lib = await load();
  let shaded = 0;
  for (const species of lib.SPECIES) {
    for (let seed = 1; seed <= 6; seed++) {
      for (const kind of KINDS) {
        for (const isImagined of [false, true]) {
          const around = { ...createWorld(lib), place: placeAt(7, -4, seed), time: 200 };
          const plant = plantOf(lib, randomTree(lib, species, seed, { steps: 80 }), around);
          const empty = plant.pieces.slice(1).filter((piece) =>
            piece.leaf === null && piece.flower === null && (!isImagined || lib.isTip(piece)));
          const from = empty[seed % empty.length];
          const piece = isImagined
            ? lib.pieceFrom(species, from, lib.drawDirection(plant, from, 'stem'), 'stem', around.time) : from;
          lib.readLight(plant, around);
          const light = lib.plannedLight(plant, around, piece, kind);
          const taken = lib.plannedTaken(plant, around, piece, kind);
          if (isImagined) lib.addPiece(plant, piece);
          const organ = lib[kind === 'leaf' ? 'addLeaf' : 'addFlower'](plant, piece, around.time);
          lib.enterOrgan(plant, around, organ);
          const last = kind === 'leaf' ? species.leaf.grown_s : species.flower.open_s;
          for (const share of [0, 0.01, 0.3, 0.5, 0.8, 0.999999, 1, 5]) {
            around.time = 200 + share * last + (share === 1 ? 1e-9 : 0);
            lib.growShade(plant, around);
            lib.readLight(plant, around);
            const label = `${species.name} ${seed} ${kind} at ${share}`;
            near(organ.grownLight, light, `${label}: light`);
            near(lib.takenByGrown(plant, around, organ), taken, `${label}: taken`);
            assert.equal(plant.shade.growing.size, share < 1 ? 1 : 0, label);
          }
          near(organ.light, light, `${species.name} ${seed} ${kind} built`);
          if (taken > 0.001) shaded++;
        }
      }
    }
  }
  assert.ok(shaded >= 10, `only ${shaded} took light`);
});

test('a lone leaf on an upright piece catches more and more, up to 1', async () => {
  const lib = await load();
  for (const species of lib.SPECIES) {
    for (const scale of [1000, 700]) {
      const around = { ...createWorld(lib), place: placeAt(3, 4, 1, scale), time: 0 };
      const plant = plantOf(lib, straightStem(lib, species, 3, { leaves: [3] }), around);
      const [leaf] = lib.organsOf(plant);
      lib.readLight(plant, around);
      assert.equal(leaf.light, 0);
      let last = 0;
      // At a twentieth the leaf is still too small for the map's whole units of 0.01 mm².
      for (let i = 2; i <= 20; i++) {
        around.time = (i / 20) * species.leaf.grown_s;
        lib.growShade(plant, around);
        lib.readLight(plant, around);
        assert.ok(leaf.light > last, `${species.name} at ${i}/20: ${leaf.light} after ${last}`);
        if (i < 20) assert.ok(leaf.light < 1, `${species.name} at ${i}/20: ${leaf.light}`);
        last = leaf.light;
      }
      near(last, 1, `${species.name} grown`, 2e-4);
    }
  }
});

/** A stem with leaves and flowers that shade each other. */
const AXIS = [
  { leaf: true }, { leaf: true, turn: 1, branch: [{ splay: 1, leaf: true }, { splay: 0.8, flower: true }] },
  { leaf: true, turn: 1 }, { flower: true },
];

test('a grown plant writes nothing, also if it was last written just before its growth ended', async () => {
  const lib = await load();
  for (const species of lib.SPECIES) {
    const around = { ...createWorld(lib), place: placeAt(0, 0), time: 0 };
    const plant = plantOf(lib, handTree(lib, species, AXIS), around);
    const end = Math.max(species.leaf.grown_s, species.flower.open_s);
    around.time = Math.min(species.leaf.grown_s, species.flower.open_s) - 1e-6;
    lib.growShade(plant, around);
    assert.equal(plant.shade.growing.size, 6);
    around.time = end + 10;
    lib.growShade(plant, around);
    assert.deepEqual(around.map.shade, filledAnew(lib, [{ plant, place: around.place }], around));
    const { changes } = around.map;
    for (let i = 1; i <= 5; i++) {
      around.time += i;
      lib.growShade(plant, around);
      lib.readLight(plant, around);
      for (const organ of lib.organsOf(plant)) lib.takenByGrown(plant, around, organ);
      lib.plannedLight(plant, around, plant.pieces[1], 'leaf');
      lib.plannedTaken(plant, around, plant.pieces[1], 'flower');
    }
    assert.equal(around.map.changes, changes);
  }
});

test('a plant that moves or changes its scale is written anew, grown or not', async () => {
  const lib = await load();
  for (const species of lib.SPECIES) {
    for (const time of [0.4, 50]) {
      const around = { ...createWorld(lib), place: placeAt(0, 0), time };
      const plant = plantOf(lib, handTree(lib, species, AXIS), around);
      for (const place of [placeAt(60, 0), placeAt(60, -70), placeAt(60, -70, 2), placeAt(60, -70, 2, 600)]) {
        const before = around.map.shade.slice();
        around.place = place;
        lib.growShade(plant, around);
        assert.notDeepEqual(around.map.shade, before);
        assert.deepEqual(around.map.shade, filledAnew(lib, [{ plant, place }], around));
        lib.readLight(plant, around);
        const organs = lib.organsOf(plant);
        for (const organ of organs) {
          const shadow = organs.filter((each) => each !== organ).flatMap((each) => pointsNow(lib, around, plant, each));
          near(organ.grownLight, lightUnder(lib, around, plant, organ.kind, pointsGrown(lib, around, plant, organ),
            shadow), `${species.name} ${organ.kind}`);
        }
        const { changes } = around.map;
        lib.growShade(plant, around);
        if (time === 50) assert.equal(around.map.changes, changes);
      }
    }
  }
});

test('slots are used again, and the blades outgrow their first size unharmed', async () => {
  const lib = await load();
  const around = { ...createWorld(lib), place: placeAt(0, 0), time: 0.3 };
  const plant = plantOf(lib, straightStem(lib, lib.GRASS, 40), around);
  const first = plant.shade.blades.length;
  for (const piece of plant.pieces.slice(1)) lib.enterOrgan(plant, around, lib.addLeaf(plant, piece, 0));
  assert.ok(plant.shade.blades.length > first);
  assert.deepEqual(around.map.shade, filledAnew(lib, [{ plant, place: around.place }], around));
  const size = plant.shade.blades.length;
  for (let round = 0; round < 5; round++) {
    const gone = plant.pieces.slice(5, 20).map((piece) => lib.removeOrgan(plant, piece, 'leaf'));
    const slots = gone.map(({ slot }) => slot);
    for (const leaf of gone) {
      lib.leaveOrgan(plant, around, leaf);
      assert.equal(leaf.slot, -1);
    }
    const fresh = plant.pieces.slice(5, 20).map((piece) => lib.addFlower(plant, piece, 0.1));
    for (const flower of fresh) lib.enterOrgan(plant, around, flower);
    assert.deepEqual(fresh.map(({ slot }) => slot).sort(), slots.sort());
    for (const flower of fresh) lib.leaveOrgan(plant, around, lib.removeOrgan(plant, flower.piece, 'flower'));
    for (const piece of plant.pieces.slice(5, 20)) lib.enterOrgan(plant, around, lib.addLeaf(plant, piece, 0));
  }
  assert.equal(plant.shade.blades.length, size);
  assert.equal(plant.shade.used, 40);
  assert.equal(new Set(lib.organsOf(plant).map(({ slot }) => slot)).size, 40);
  assert.deepEqual(around.map.shade, filledAnew(lib, [{ plant, place: around.place }], around));
});

test('two plants share one index in turn', async () => {
  const lib = await load();
  const world = createWorld(lib);
  const plants = [[lib.STOCK, placeAt(0, 0)], [lib.GRASS, placeAt(8, 4, 1)]].map(([species, place]) => {
    const around = { ...world, place, time: 0.5 };
    return { around, plant: plantOf(lib, handTree(lib, species, AXIS), around) };
  });
  const read = ({ plant, around }, own) => {
    lib.readLight(plant, { ...around, own });
    return lib.organsOf(plant).map((organ) =>
      [organ.light, organ.grownLight, lib.takenByGrown(plant, { ...around, own }, organ)]);
  };
  const apart = plants.map((each) => read(each, lib.light.createOwnIndex(world.map)));
  assert.ok(apart.flat().some(([, , taken]) => taken > 0));
  for (let i = 0; i < 4; i++) assert.deepEqual(read(plants[i % 2], world.own), apart[i % 2]);
});

test('wrong calls say what to do', async () => {
  const lib = await load();
  const around = { ...createWorld(lib), place: placeAt(0, 0), time: 0 };
  const plant = plantOf(lib, straightStem(lib, lib.STOCK, 3, { leaves: [1] }), around);
  const [leaf] = lib.organsOf(plant);
  assert.throws(() => lib.enterOrgan(plant, around, leaf), /has slot 0 already; enter each organ once/);
  const second = lib.addLeaf(plant, plant.pieces[2], 0);
  assert.throws(() => lib.readLight(plant, around), /place 2 has slot -1; call enterOrgan/);
  assert.throws(() => lib.leaveOrgan(plant, around, second), /slot -1/);
  assert.throws(() => lib.enterOrgan(plant, { ...around, place: placeAt(1, 0) }, second), /call growShade first/);
  assert.throws(() => lib.plannedLight(plant, around, plant.pieces[3], 'stem'), /kind is "stem"; give leaf or flower/);
  const nowhere = { ...around, place: placeAt(NaN, 0) };
  assert.throws(() => lib.plannedLight(plant, nowhere, plant.pieces[3], 'leaf'), /placeBlade: point 0 is at \(NaN/);
  assert.throws(() => lib.growShade(plant, nowhere), /placeBlade: point 0 is at \(NaN/);
});

test('a flower that opens at once is full grown from birth', async () => {
  const lib = await load();
  const species = lib.changeSpecies(lib.STOCK, { flower: { open_s: 0 } });
  const around = { ...createWorld(lib), place: placeAt(0, 0), time: 0 };
  const plant = plantOf(lib, straightStem(lib, species, 2, { flowers: [2] }), around);
  lib.readLight(plant, around);
  assert.equal(plant.shade.growing.size, 0);
  assert.equal(lib.organsOf(plant)[0].light, 1);
});
