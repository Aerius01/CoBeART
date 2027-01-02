// The light map of engine/light.mjs and the blade points of engine/blade.mjs (GM7, GM8, GM12, GM24).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { assertSameNumbers } = require('./helpers/same-numbers');
const fixture = require('./fixtures/glade-blade-points.json');

const ARENA = { x: [-3000, 3000], y: [-3000, 3000] };
/** Levels of a column in the map: the floor and 24 layers. */
const LEVELS = 25;
const load = async () => ({
  ...(await import('../public/worlds/glade/engine/blade.mjs')),
  ...(await import('../public/worlds/glade/engine/light.mjs')),
  ...(await import('../public/worlds/glade/render/wind.mjs')),
});

const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} is not within ${tolerance} of ${expected}`);

const cellsOf = (blade) => blade.subarray(0, blade.length / 2);
/** 0.01 mm² per point. */
const areasOf = (blade) => blade.subarray(blade.length / 2);
const columnOf = (cell) => Math.floor(cell / LEVELS);

/** A random blade of a random plant in a square of side `spread` mm, so that blades overlap. */
function randomBlade(lib, map, draw, spread = 200) {
  const between = (a, b) => a + (b - a) * draw();
  const blade = new Int32Array(lib.BLADE_STRIDE);
  lib.placeBlade(map,
    { x: between(-spread, spread) / 2, y: between(-spread, spread) / 2, rotation: between(0, 7), mmPerModelMetre: 1000 },
    { base: [between(-0.02, 0.02), between(-0.02, 0.02), 0], azimuth: between(-3, 3), splay: between(0, 0.4) },
    { azimuth: between(-3, 3), angle_offset: between(-0.09, 0.09), scale: between(0.2, 1.1),
      sheath_m: between(0.02, 0.15) },
    between(0, 6), draw() < 0.3 ? between(0, 0.2) : 0, 1, blade, 0);
  return blade;
}

/** A blade given directly by its points, as [column, layer, mm²]. */
function handBlade(lib, points) {
  const blade = new Int32Array(lib.BLADE_STRIDE);
  points.forEach(([column, layer, area], i) => {
    cellsOf(blade)[i] = column * LEVELS + 1 + layer;
    areasOf(blade)[i] = area * 100;
  });
  return blade;
}

/** The caught area of `blade` among `others`, summed without the map: mm². */
function bruteCaught(map, blade, others) {
  const [cells, areas] = [cellsOf(blade), areasOf(blade)];
  let caught = 0;
  for (let i = 0; i < cells.length; i++) {
    let above = 0;
    for (const other of others) {
      if (other === blade) continue;
      const [otherCells, otherAreas] = [cellsOf(other), areasOf(other)];
      for (let j = 0; j < otherCells.length; j++) {
        if (columnOf(otherCells[j]) !== columnOf(cells[i])) continue;
        if (otherCells[j] > cells[i]) above += otherAreas[j] / 100;
        else if (otherCells[j] === cells[i]) above += otherAreas[j] / 200;
      }
    }
    caught += (areas[i] / 100) * Math.exp((-map.extinction * above) / 625);
  }
  return caught;
}

test('a lone level blade catches its full area, one under known leaf area exp(-k * area above)', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 1);
  const level = handBlade(lib, [[10, 2, 100], [11, 2, 150], [12, 2, 120], [13, 2, 60]]);
  near(lib.caughtArea(map, level, 0, false), 430, 1e-9, 'candidate');
  lib.enterBlade(map, level, 0, 1);
  near(lib.caughtArea(map, level, 0, true), 430, 1e-9, 'in the map');

  const cover = [10, 11, 12, 13].map((column) => handBlade(lib, [[column, 7, 250]]));
  cover.forEach((blade) => lib.enterBlade(map, blade, 0, 1));
  near(lib.caughtArea(map, level, 0, true), 430 * Math.exp(-250 / 625), 1e-9, 'under 250 mm² per column');
  map.extinction = 2;
  near(lib.caughtArea(map, level, 0, true), 430 * Math.exp(-500 / 625), 1e-9, 'extinction changed');
});

test('two blades in one cell shade each other by half', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 1);
  const a = handBlade(lib, [[0, 3, 200]]);
  const b = handBlade(lib, [[0, 3, 200]]);
  lib.enterBlade(map, a, 0, 1);
  lib.enterBlade(map, b, 0, 1);
  for (const blade of [a, b]) near(lib.caughtArea(map, blade, 0, true), 200 * Math.exp(-100 / 625), 1e-9, 'half');
});

test('the map holds twice the leaf area above the middle of every level', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 1);
  lib.enterBlade(map, handBlade(lib, [[5, 0, 100], [5, 9, 200], [6, 23, 30]]), 0, 1);
  // In 0.01 mm². The floor lies under all of it, the middle of a layer under half of its own area.
  const expected = [60000, 50000, ...Array(8).fill(40000), 20000, ...Array(14).fill(0)];
  assert.deepEqual([...map.shade.subarray(5 * LEVELS, 6 * LEVELS)], expected);
  assert.deepEqual([...map.shade.subarray(6 * LEVELS, 7 * LEVELS)], [...Array(24).fill(6000), 3000]);
});

test('light equals exp(-k * leaf area) to 1e-12 at any shade, and follows the extinction of the map read', async () => {
  const lib = await load();
  const probe = handBlade(lib, [[0, 3, 100]]);
  /** Compares the light under a cover of `shade` half units, in the probe's own layer, with Math.exp. */
  const check = (map, shade) => {
    const cover = Int32Array.of(cellsOf(probe)[0], 0, 0, 0, shade, 0, 0, 0);
    lib.enterBlade(map, cover, 0, 1);
    const expected = 100 * Math.exp((-map.extinction * shade) / (2 * 62500));
    near(lib.caughtArea(map, probe, 0, false), expected, 1e-12 * expected, `k ${map.extinction}, shade ${shade}`);
    lib.enterBlade(map, cover, 0, -1);
  };
  // 125,000 per unit of leaf area index, up to 20. The tables of engine/light.mjs end at 2 ** 20.
  const draw = lib.mulberry32(5);
  const shades = [0, 1, 1023, 1024, 1025, 2 ** 20 - 1, 2 ** 20, 2 ** 20 + 1, 2500000,
    ...Array.from({ length: 500 }, () => Math.floor(2500000 * draw()))];
  assert.ok(shades.filter((shade) => shade < 2 ** 20).length > 100, 'enough within the tables');
  const map = lib.createLightMap(ARENA, 1);
  for (const extinction of [1, 0.35, 3, 0]) {
    map.extinction = extinction;
    for (const shade of shades) check(map, shade);
  }
  const maps = [1, 2.3].map((extinction) => lib.createLightMap(ARENA, extinction));
  for (const shade of shades.slice(0, 50)) for (const each of maps) check(each, shade);

  const floor = new Float32Array(map.nx * map.ny);
  for (const each of maps) lib.addCanopy(each, 2);
  for (const each of maps) {
    lib.groundLight(each, floor);
    const expected = Math.exp(-each.extinction * 2);
    near(floor[0], expected, 1e-7 * expected, `ground light at k ${each.extinction}`);
  }
});

test('ground light is exp(-k * leaf area of the column)', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 1);
  lib.enterBlade(map, handBlade(lib, [[5, 0, 100], [5, 9, 200]]), 0, 1);
  const out = new Float32Array(map.nx * map.ny);
  lib.groundLight(map, out);
  near(out[5], Math.exp(-300 / 625), 1e-7, 'covered column');
  assert.equal(out[6], 1);
  assert.throws(() => lib.groundLight(map, new Float32Array(3)), /out has 3 entries/);
});

test('adding and removing 10,000 blades in mixed order returns the map to all zeros', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 1);
  const draw = lib.mulberry32(1);
  const added = [];
  let placed = 0;
  while (placed < 10000 || added.length > 0) {
    if (placed < 10000 && (added.length === 0 || draw() < 0.55)) {
      const blade = randomBlade(lib, map, draw, 1500);
      lib.enterBlade(map, blade, 0, 1);
      added.push(blade);
      placed++;
    } else {
      const k = Math.floor(draw() * added.length);
      lib.enterBlade(map, added[k], 0, -1);
      added[k] = added[added.length - 1];
      added.pop();
    }
  }
  assert.ok(map.shade.every((a) => a === 0));
});

test('caught light equals a brute-force sum over all blades, in the map and as a candidate', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 1);
  const draw = lib.mulberry32(2);
  const blades = Array.from({ length: 400 }, () => randomBlade(lib, map, draw));
  blades.forEach((blade) => lib.enterBlade(map, blade, 0, 1));
  let shaded = 0;
  for (const blade of blades) {
    const expected = bruteCaught(map, blade, blades);
    near(lib.caughtArea(map, blade, 0, true), expected, 1e-6, 'in the map');
    if (expected < 0.9 * areasOf(blade).reduce((sum, a) => sum + a, 0) / 100) shaded++;
  }
  assert.ok(shaded > 100, `the blades overlap: only ${shaded} are shaded`);
  for (let i = 0; i < 50; i++) {
    const candidate = randomBlade(lib, map, draw);
    near(lib.caughtArea(map, candidate, 0, false), bruteCaught(map, candidate, blades), 1e-6, 'candidate');
  }
});

test('the light taken from the own plant is what its other blades lose or regain', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 1);
  const draw = lib.mulberry32(3);
  const foreign = Array.from({ length: 100 }, () => randomBlade(lib, map, draw, 60));
  const plant = Array.from({ length: 90 }, () => randomBlade(lib, map, draw, 20));
  [...foreign, ...plant].forEach((blade) => lib.enterBlade(map, blade, 0, 1));
  // The plant's blades in every other slot, the last blade first.
  const slots = plant.map((_, k) => 2 * (plant.length - k));
  const starts = slots.map((slot) => slot * lib.BLADE_STRIDE);
  const packed = new Int32Array(2 * (plant.length + 1) * lib.BLADE_STRIDE);
  plant.forEach((blade, k) => packed.set(blade, starts[k]));
  const own = lib.createOwnIndex(map);
  const lit = (skip) => starts.reduce((sum, at, k) =>
    sum + (k === skip ? 0 : lib.caughtArea(map, packed, at, true)), 0);

  lib.fillOwn(own, map, packed, slots);
  let shading = 0;
  for (let i = 0; i < 20; i++) {
    const candidate = randomBlade(lib, map, draw, 20);
    const taken = lib.takenFromOwn(own, map, candidate, 0);
    const before = lit(-1);
    lib.enterBlade(map, candidate, 0, 1);
    near(taken, before - lit(-1), 1e-6, 'candidate');
    if (taken > 0) shading++;
    lib.enterBlade(map, candidate, 0, -1);
  }
  assert.ok(shading > 10, `only ${shading} candidates shade the plant`);
  for (let k = 0; k < 20; k++) {
    const regained = lib.takenFromOwn(own, map, packed, starts[k], k);
    const before = lit(k);
    lib.enterBlade(map, packed, starts[k], -1);
    near(regained, lit(k) - before, 1e-6, `without blade ${k}`);
    lib.enterBlade(map, packed, starts[k], 1);
  }

  lib.clearOwn(own);
  assert.equal(own.count, 0);
  assert.ok(own.head.every((n) => n === -1));
  assert.equal(lib.takenFromOwn(own, map, packed, starts[0], 0), 0);
});

test('a change to a blade alters no column it does not cover', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 1);
  const draw = lib.mulberry32(4);
  for (let i = 0; i < 300; i++) lib.enterBlade(map, randomBlade(lib, map, draw), 0, 1);
  for (let i = 0; i < 100; i++) {
    const blade = randomBlade(lib, map, draw);
    const before = map.shade.slice();
    lib.enterBlade(map, blade, 0, 1);
    const covered = new Set([...cellsOf(blade)].map(columnOf));
    for (let c = 0; c < before.length; c++) {
      if (map.shade[c] !== before[c]) assert.ok(covered.has(columnOf(c)), `cell ${c}`);
    }
    lib.enterBlade(map, blade, 0, -1);
  }
});

test('blade points lie within 10 mm of the reference placement of dev/organ, ages 0 to 7', async () => {
  const { bladePoints, BLADE_POINTS } = await load();
  const out = new Float64Array(4 * BLADE_POINTS);
  const ages = new Set();
  let worst = 0;
  for (const { age, enclosing_m, shoot, leaf, points } of fixture.cases) {
    ages.add(age);
    bladePoints(shoot, leaf, age, enclosing_m, 1, out);
    points.forEach(([x, y, z], i) => {
      worst = Math.max(worst, 1000 * Math.hypot(out[4 * i] - x, out[4 * i + 1] - y, out[4 * i + 2] - z));
    });
  }
  assert.ok(Math.min(...ages) === 0 && Math.max(...ages) === 7);
  assert.ok(worst <= 10, `largest deviation ${worst.toFixed(2)} mm`);
});

/** Steepest shoot, rad, for which the light of a blade is meant to follow its drawing; grass splays at most 0.28. */
const MAX_SPLAY = 0.8;

test('a blade shows the area the reference mesh of dev/organ shows from above, rolled, open or enclosed', async () => {
  const { bladePoints, BLADE_POINTS } = await load();
  const out = new Float64Array(4 * BLADE_POINTS);
  const compared = { rolled: 0, upright: 0, splayed: 0, enclosed: 0 };
  for (const { age, enclosing_m, shoot, leaf, area_mm2: drawn } of fixture.cases) {
    // Beyond MAX_SPLAY a blade that leans back over its shoot is seen edge on, where the curl left out here is most
    // of what shows. Below age 1 it shows under 4 mm².
    if (shoot.splay > MAX_SPLAY || age < 1) continue;
    bladePoints(shoot, leaf, age, enclosing_m, 1, out);
    const area = 1e6 * out.reduce((sum, value, i) => sum + (i % 4 === 3 ? value : 0), 0);
    // At age 1 the blade is still mostly rolled. That it shows far less than an open one is what counts there.
    if (age === 1) {
      if (shoot.splay > 0.3) continue;
      near(area, drawn, 0.35 * drawn, `rolled, splay ${shoot.splay}`);
      compared.rolled++;
      continue;
    }
    near(area, drawn, (shoot.splay === 0 ? 0.1 : 0.15) * drawn, `age ${age}, splay ${shoot.splay}, mm²`);
    if (drawn === 0) continue;
    compared[shoot.splay === 0 ? 'upright' : 'splayed']++;
    if (enclosing_m > leaf.sheath_m) compared.enclosed++;
  }
  assert.ok(Object.values(compared).every((count) => count >= 3), JSON.stringify(compared));
});

test('an enclosed blade is shortened, its area by the square of the free share', async () => {
  const { bladePoints, BLADE_POINTS } = await load();
  const shoot = { base: [0, 0, 0], azimuth: 0, splay: 0 };
  const leaf = { azimuth: 0, angle_offset: 0, scale: 1, sheath_m: 0.05 };
  const area = (enclosing) => {
    const out = new Float64Array(4 * BLADE_POINTS);
    bladePoints(shoot, leaf, 4, enclosing, 1, out);
    return out.filter((_, i) => i % 4 === 3).reduce((sum, a) => sum + a, 0);
  };
  near(area(0.04), area(0), 1e-12, 'a shorter sheath encloses nothing');
  near(area(0.1), area(0) * 0.75 ** 2, 1e-12, 'a quarter enclosed');
  assert.equal(area(1), 0);
});

test('the reference area is that of a full-size mature upright leaf, scaled by the plant', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 1);
  const blade = new Int32Array(lib.BLADE_STRIDE);
  for (const mm of [500, 1000, 1300]) {
    lib.placeBlade(map, { x: 0, y: 0, rotation: 0.3, mmPerModelMetre: mm }, { base: [0, 0, 0], azimuth: 0, splay: 0 },
      { azimuth: 1, angle_offset: 0, scale: 1, sheath_m: 0.08 }, lib.MATURE_AGE, 0, 1, blade, 0);
    near(areasOf(blade).reduce((sum, a) => sum + a, 0) / 100, lib.fullLeafArea(mm, 1), 0.02, `at ${mm}`);
  }
  assert.equal(lib.fullLeafArea(1000, 1), lib.REFERENCE_AREA_MM2);
});

test('wider leaves show more, catch more and are held against more, in the same places', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 1);
  const draw = lib.mulberry32(8);
  const [narrow, wide] = [1, 2.5].map(() => new Float64Array(4 * lib.BLADE_POINTS));
  for (let i = 0; i < 50; i++) {
    const shoot = { base: [0, 0, 0.1 * draw()], azimuth: 6 * draw(), splay: draw() };
    const leaf = { azimuth: 6 * draw(), angle_offset: 0.2 * draw(), scale: 0.3 + draw(), sheath_m: 0.05 };
    const [age, enclosing] = [5 * draw(), 0.1 * draw()];
    lib.bladePoints(shoot, leaf, age, enclosing, 1, narrow);
    lib.bladePoints(shoot, leaf, age, enclosing, 2.5, wide);
    wide.forEach((x, k) => near(x, (k % 4 === 3 ? 2.5 : 1) * narrow[k], 1e-15, `number ${k} of blade ${i}`));
  }
  // So the share of its light that an unshaded upright leaf catches is the same at any width.
  for (const factor of [0.4, 1, 2.5, 3.3]) {
    const blade = new Int32Array(lib.BLADE_STRIDE);
    lib.placeBlade(map, { x: 0, y: 0, rotation: 0, mmPerModelMetre: 1000 }, { base: [0, 0, 0], azimuth: 0, splay: 0 },
      { azimuth: 1, angle_offset: 0, scale: 1, sheath_m: 0.08 }, lib.MATURE_AGE, 0, factor, blade, 0);
    near(lib.caughtArea(map, blade, 0, false), factor * lib.REFERENCE_AREA_MM2, 0.03, `caught at ${factor}`);
    near(lib.caughtArea(map, blade, 0, false) / lib.fullLeafArea(1000, factor), 1, 1e-4, `share at ${factor}`);
  }
});

/** [ix, iy] of each point's column. */
const columns = (map, blade) => [...cellsOf(blade)].map((cell) => {
  const column = columnOf(cell);
  return [column % map.nx, Math.floor(column / map.nx)];
});

test('plant rotation and an off-centre shoot base land in the expected columns', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 1);
  const blade = new Int32Array(lib.BLADE_STRIDE);
  // The blade leans toward the plant's +x from a base 0.1 m along +x, 1 mm per mm.
  const shoot = { base: [0.1, 0, 0], azimuth: 0, splay: 0 };
  const leaf = { azimuth: 0, angle_offset: 0, scale: 1, sheath_m: 0.08 };
  const points = new Float64Array(4 * lib.BLADE_POINTS);
  lib.bladePoints(shoot, leaf, 3, 0, 1, points);
  const place = (rotation) => {
    lib.placeBlade(map, { x: 510, y: -990, rotation, mmPerModelMetre: 1000 }, shoot, leaf, 3, 0, 1, blade, 0);
    return columns(map, blade);
  };
  const column = (x, y) => [Math.floor((x + 3000) / 25), Math.floor((y + 3000) / 25)];
  const out = [0, 1, 2, 3].map((i) => 1000 * points[4 * i]);
  assert.ok(out[0] > 100 && out[3] > out[0] + 50);
  assert.deepEqual(place(0), out.map((r) => column(510 + r, -990)));
  assert.deepEqual(place(Math.PI / 2), out.map((r) => column(510, -990 + r)));
  assert.deepEqual(place(Math.PI), out.map((r) => column(510 - r, -990)));
});

test('a blade across the arena edge counts in the edge column, one above the layers in the top layer', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 1);
  const blade = new Int32Array(lib.BLADE_STRIDE);
  const shoot = { base: [0, 0, 0], azimuth: 0, splay: 0 };
  const leaf = { azimuth: 0, angle_offset: 0, scale: 1, sheath_m: 0.08 };
  lib.placeBlade(map, { x: 2960, y: 0, rotation: 0, mmPerModelMetre: 1000 }, shoot, leaf, 3, 0, 1, blade, 0);
  const found = columns(map, blade).map(([ix]) => ix);
  assert.ok(found[0] < map.nx - 1 && found[3] === map.nx - 1, `${found}`);
  lib.placeBlade(map, { x: -2990, y: -3500, rotation: Math.PI, mmPerModelMetre: 8000 }, shoot, leaf, 3, 0, 1, blade, 0);
  assert.ok(columns(map, blade).every(([ix, iy]) => ix === 0 && iy === 0));
  assert.ok(cellsOf(blade).some((cell) => cell % LEVELS === LEVELS - 1));
});

test('bad input is named', async () => {
  const lib = await load();
  assert.throws(() => lib.createLightMap(ARENA, -1), /extinction is -1/);
  assert.throws(() => lib.createLightMap({ x: [1, 1], y: [0, 1] }, 1), /arena is x 1,1/);
  const map = lib.createLightMap(ARENA, 1);
  assert.throws(() => lib.placeBlade(map, { x: NaN, y: 0, rotation: 0, mmPerModelMetre: 1000 },
    { base: [0, 0, 0], azimuth: 0, splay: 0 }, { azimuth: 0, angle_offset: 0, scale: 1, sheath_m: 0.08 }, 1, 0, 1,
    new Int32Array(lib.BLADE_STRIDE), 0), /placeBlade: point 0/);
  assert.throws(() => lib.placeFlower(map, { x: 0, y: 0, rotation: 0, mmPerModelMetre: 1000 }, { base: [0, NaN, 0] },
    { azimuth: 0, size: 1 }, { radius_m: 0.02, opening_age: 1 }, 1, new Int32Array(lib.BLADE_STRIDE), 0),
  /placeFlower: point 0/);
});

test('a canopy shades everything below by exp(-k * index), and its removal restores the map exactly', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 0.8);
  const level = handBlade(lib, [[10, 2, 100], [11, 2, 150], [12, 2, 120], [13, 2, 60]]);
  lib.enterBlade(map, level, 0, 1);
  const draw = lib.mulberry32(3);
  for (let i = 0; i < 200; i++) lib.enterBlade(map, randomBlade(lib, map, draw), 0, 1);
  const before = map.shade.slice();
  const lit = lib.caughtArea(map, level, 0, true);

  lib.addCanopy(map, 0);
  assertSameNumbers(map.shade, before);
  lib.addCanopy(map, 2);
  near(lib.caughtArea(map, level, 0, true), lit * Math.exp(-2 * 0.8), 1e-9, 'under a canopy of 2');
  lib.addCanopy(map, -2);
  assertSameNumbers(map.shade, before);

  const empty = lib.createLightMap(ARENA, 1);
  for (const index of [0.1, 0.3, 0.000008, 4.7]) lib.addCanopy(empty, index);
  for (const index of [0.3, 4.7, 0.1, 0.000008]) lib.addCanopy(empty, -index);
  assert.ok(empty.shade.every((v) => v === 0));
  const floor = new Float32Array(empty.nx * empty.ny);
  lib.addCanopy(empty, 3);
  // It lies in the top layer, whose own middle is under half of it.
  assert.deepEqual([...empty.shade.subarray(0, LEVELS)], [...Array(24).fill(375000), 187500]);
  lib.groundLight(empty, floor);
  assert.ok(floor.every((v) => v === Math.fround(Math.exp(-3))), `${floor[0]}`);
  assert.throws(() => lib.addCanopy(empty, NaN), /index is NaN/);
});

test('a change of the map is noted in the tiles it touches and in no other, also at and past the arena edge', async () => {
  const lib = await load();
  // 11 x 6 columns: two tiles along x, the second one cut short, and one along y.
  const map = lib.createLightMap({ x: [0, 275], y: [0, 150] }, 1);
  const draw = lib.mulberry32(11);
  const tileOf = (column) => Math.floor((column % 11) / 8);
  const tilesOf = (blade) => new Set([...cellsOf(blade)].map((cell) => tileOf(columnOf(cell))));
  const place = () => {
    const blade = new Int32Array(lib.BLADE_STRIDE);
    lib.placeBlade(map, { x: -60 + 395 * draw(), y: -60 + 270 * draw(), rotation: 7 * draw(), mmPerModelMetre: 1000 },
      { base: [0, 0, 0], azimuth: 0, splay: 0.2 }, { azimuth: 0, angle_offset: 0, scale: 0.8, sheath_m: 0.06 }, 4, 0, 1,
      blade, 0);
    return blade;
  };
  const box = { x0: 0, x1: 0, y0: 0, y1: 0 };
  const seen = { near: 0, far: 0, both: 0 };
  for (let k = 0; k < 400; k++) {
    const [own, other] = [place(), place()];
    lib.boundTiles(map, own, [[0], []], box);
    const [mine, theirs] = [tilesOf(own), tilesOf(other)];
    assert.deepEqual(box, { x0: Math.min(...mine), x1: Math.max(...mine), y0: 0, y1: 0 });
    for (const sign of [1, -1]) {
      const since = map.changes;
      assert.equal(lib.changedSince(map, box, since), false);
      const before = lib.shadeSum(map, own, [0]);
      lib.enterBlade(map, other, 0, sign);
      const near = [...theirs].some((tile) => mine.has(tile));
      assert.equal(lib.changedSince(map, box, since), near, `blade ${k}`);
      if (!near) assert.equal(lib.shadeSum(map, own, [0]), before);
      seen[near ? 'near' : 'far']++;
    }
    seen.both += mine.size > 1;
  }
  assert.ok(Object.values(seen).every((n) => n > 20), JSON.stringify(seen));

  const since = map.changes;
  lib.addCanopy(map, 0.1);
  assert.equal(lib.changedSince(map, box, since), true, 'a canopy');
  lib.boundTiles(map, place(), [[], []], box);
  assert.equal(lib.changedSince(map, box, 0), false, 'no blade, no tile');
});

test('a tile box holds the tiles of every listed blade, along both axes', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 1);
  const at = (x, y) => handBlade(lib, Array.from({ length: 4 }, () => [y * map.nx + x, 3, 10]));
  const blades = new Int32Array(4 * lib.BLADE_STRIDE);
  [at(17, 40), at(3, 90), at(239, 239), at(100, 7)].forEach((blade, slot) =>
    blades.set(blade, slot * lib.BLADE_STRIDE));
  const box = { x0: 0, x1: 0, y0: 0, y1: 0 };
  lib.boundTiles(map, blades, [[0, 1], [3]], box);
  assert.deepEqual(box, { x0: 0, x1: 12, y0: 0, y1: 11 });
  lib.boundTiles(map, blades, [[2], []], box);
  assert.deepEqual(box, { x0: 29, x1: 29, y0: 29, y1: 29 });
  // One tile above, below, left and right of a box, then in it.
  lib.boundTiles(map, blades, [[0]], box);
  for (const [x, y, noted] of [[17, 39, false], [17, 48, false], [15, 40, false], [24, 40, false], [23, 47, true]]) {
    const since = map.changes;
    lib.enterBlade(map, at(x, y), 0, 1);
    assert.equal(lib.changedSince(map, box, since), noted, `column ${x}, ${y}`);
  }
});

test('shadeSum adds the shade above every point, in units of which SHADE_PER_LAI make a leaf area index of 1',
  async () => {
    const lib = await load();
    const map = lib.createLightMap(ARENA, 1);
    const blades = new Int32Array(3 * lib.BLADE_STRIDE);
    const cells = [[1, 2, 3, 4], [5, 5, 30, 31], [60, 61, 62, 63]];
    cells.forEach((of, slot) => blades.set(of, slot * lib.BLADE_STRIDE));
    lib.addCanopy(map, 1);
    assert.equal(lib.shadeSum(map, blades, [0, 2]), 8 * lib.SHADE_PER_LAI);
    map.shade[5] += 7;
    assert.equal(lib.shadeSum(map, blades, [1]), 4 * lib.SHADE_PER_LAI + 14);
    assert.equal(lib.shadeSum(map, blades, []), 0);
  });
