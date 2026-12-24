// The light map of engine/light.mjs and the blade points of engine/blade.mjs (GM7, GM8, GM12, GM24).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/glade-blade-points.json');

const ARENA = { x: [-3000, 3000], y: [-3000, 3000] };
const LAYERS = 24;
const load = async () => ({
  ...(await import('../public/worlds/glade/engine/blade.mjs')),
  ...(await import('../public/worlds/glade/engine/light.mjs')),
});

const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} is not within ${tolerance} of ${expected}`);

function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A random blade of a random plant in a square of side `spread` mm, so that blades overlap. */
function randomBlade(lib, map, draw, spread = 200) {
  const between = (a, b) => a + (b - a) * draw();
  const blade = lib.createBlade();
  lib.placeBlade(map,
    { x: between(-spread, spread) / 2, y: between(-spread, spread) / 2, rotation: between(0, 7), mmPerModelMetre: 1000 },
    { base: [between(-0.02, 0.02), between(-0.02, 0.02), 0], azimuth: between(-3, 3), splay: between(0, 0.4) },
    { azimuth: between(-3, 3), angle_offset: between(-0.09, 0.09), scale: between(0.2, 1.1),
      sheath_m: between(0.02, 0.15) },
    between(0, 6), draw() < 0.3 ? between(0, 0.2) : 0, blade);
  return blade;
}

/** A blade given directly by its points, as [column, layer, mm²]. */
function handBlade(lib, points) {
  const blade = lib.createBlade();
  points.forEach(([column, layer, area], i) => {
    blade.cells[i] = column * LAYERS + layer;
    blade.areas[i] = area * 100;
  });
  return blade;
}

/** The caught area of `blade` among `others`, summed without the map: mm². */
function bruteCaught(map, blade, others) {
  let caught = 0;
  for (let i = 0; i < blade.cells.length; i++) {
    let above = 0;
    for (const other of others) {
      if (other === blade) continue;
      for (let j = 0; j < other.cells.length; j++) {
        if (Math.floor(other.cells[j] / LAYERS) !== Math.floor(blade.cells[i] / LAYERS)) continue;
        if (other.cells[j] > blade.cells[i]) above += other.areas[j] / 100;
        else if (other.cells[j] === blade.cells[i]) above += other.areas[j] / 200;
      }
    }
    caught += (blade.areas[i] / 100) * Math.exp((-map.extinction * above) / 625);
  }
  return caught;
}

test('a lone level blade catches its full area, one under known leaf area exp(-k * area above)', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 1);
  const level = handBlade(lib, [[10, 2, 100], [11, 2, 150], [12, 2, 120], [13, 2, 60]]);
  near(lib.caughtArea(map, level, false), 430, 1e-9, 'candidate');
  lib.addBlade(map, level);
  near(lib.caughtArea(map, level, true), 430, 1e-9, 'in the map');

  const cover = [10, 11, 12, 13].map((column) => handBlade(lib, [[column, 7, 250]]));
  cover.forEach((blade) => lib.addBlade(map, blade));
  near(lib.caughtArea(map, level, true), 430 * Math.exp(-250 / 625), 1e-9, 'under 250 mm² per column');
  map.extinction = 2;
  near(lib.caughtArea(map, level, true), 430 * Math.exp(-500 / 625), 1e-9, 'extinction changed');
});

test('two blades in one cell shade each other by half', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 1);
  const a = handBlade(lib, [[0, 3, 200]]);
  const b = handBlade(lib, [[0, 3, 200]]);
  lib.addBlade(map, a);
  lib.addBlade(map, b);
  for (const blade of [a, b]) near(lib.caughtArea(map, blade, true), 200 * Math.exp(-100 / 625), 1e-9, 'half');
});

test('ground light is exp(-k * leaf area of the column)', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 1);
  lib.addBlade(map, handBlade(lib, [[5, 0, 100], [5, 9, 200]]));
  const out = new Float32Array(map.nx * map.ny);
  lib.groundLight(map, out);
  near(out[5], Math.exp(-300 / 625), 1e-7, 'covered column');
  assert.equal(out[6], 1);
  assert.throws(() => lib.groundLight(map, new Float32Array(3)), /out has 3 entries/);
});

test('adding and removing 10,000 blades in mixed order returns the map to all zeros', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 1);
  const draw = random(1);
  const added = [];
  let placed = 0;
  while (placed < 10000 || added.length > 0) {
    if (placed < 10000 && (added.length === 0 || draw() < 0.55)) {
      const blade = randomBlade(lib, map, draw, 1500);
      lib.addBlade(map, blade);
      added.push(blade);
      placed++;
    } else {
      const k = Math.floor(draw() * added.length);
      lib.removeBlade(map, added[k]);
      added[k] = added[added.length - 1];
      added.pop();
    }
  }
  assert.ok(map.area.every((a) => a === 0));
  assert.ok(map.total.every((a) => a === 0));
});

test('caught light equals a brute-force sum over all blades, in the map and as a candidate', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 1);
  const draw = random(2);
  const blades = Array.from({ length: 400 }, () => randomBlade(lib, map, draw));
  blades.forEach((blade) => lib.addBlade(map, blade));
  let shaded = 0;
  for (const blade of blades) {
    const expected = bruteCaught(map, blade, blades);
    near(lib.caughtArea(map, blade, true), expected, 1e-6, 'in the map');
    if (expected < 0.9 * blade.areas.reduce((sum, a) => sum + a, 0) / 100) shaded++;
  }
  assert.ok(shaded > 100, `the blades overlap: only ${shaded} are shaded`);
  for (let i = 0; i < 50; i++) {
    const candidate = randomBlade(lib, map, draw);
    near(lib.caughtArea(map, candidate, false), bruteCaught(map, candidate, blades), 1e-6, 'candidate');
  }
});

test('the light taken from the own plant is what its other blades lose or regain', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 1);
  const draw = random(3);
  const foreign = Array.from({ length: 100 }, () => randomBlade(lib, map, draw, 60));
  const plant = Array.from({ length: 90 }, () => randomBlade(lib, map, draw, 20));
  [...foreign, ...plant].forEach((blade) => lib.addBlade(map, blade));
  const own = lib.createOwnIndex(map);
  const lit = (blades, skip) => blades.reduce((sum, blade, i) =>
    sum + (i === skip ? 0 : lib.caughtArea(map, blade, true)), 0);

  lib.fillOwn(own, map, plant);
  let shading = 0;
  for (let i = 0; i < 20; i++) {
    const candidate = randomBlade(lib, map, draw, 20);
    const taken = lib.takenFromOwn(own, map, candidate, -1, false);
    const before = lit(plant, -1);
    lib.addBlade(map, candidate);
    near(taken, before - lit(plant, -1), 1e-6, 'candidate');
    if (taken > 0) shading++;
    lib.removeBlade(map, candidate);
  }
  assert.ok(shading > 10, `only ${shading} candidates shade the plant`);
  for (let k = 0; k < 20; k++) {
    const regained = lib.takenFromOwn(own, map, plant[k], k, true);
    const before = lit(plant, k);
    lib.removeBlade(map, plant[k]);
    near(regained, lit(plant, k) - before, 1e-6, `without blade ${k}`);
    lib.addBlade(map, plant[k]);
  }

  lib.clearOwn(own);
  assert.equal(own.count, 0);
  assert.ok(own.head.every((n) => n === -1));
  assert.equal(lib.takenFromOwn(own, map, plant[0], 0, true), 0);
});

test('a change to a blade alters no column it does not cover', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 1);
  const draw = random(4);
  for (let i = 0; i < 300; i++) lib.addBlade(map, randomBlade(lib, map, draw));
  for (let i = 0; i < 100; i++) {
    const blade = randomBlade(lib, map, draw);
    const area = map.area.slice();
    const total = map.total.slice();
    lib.addBlade(map, blade);
    const covered = new Set([...blade.cells].map((cell) => Math.floor(cell / LAYERS)));
    for (let c = 0; c < area.length; c++) {
      if (map.area[c] !== area[c]) assert.ok(covered.has(Math.floor(c / LAYERS)), `cell ${c}`);
    }
    for (let c = 0; c < total.length; c++) {
      if (map.total[c] !== total[c]) assert.ok(covered.has(c), `column ${c}`);
    }
    lib.removeBlade(map, blade);
  }
});

test('blade points lie within 10 mm of the reference placement of dev/organ, ages 0 to 7', async () => {
  const { bladePoints, BLADE_POINTS } = await load();
  const out = new Float64Array(4 * BLADE_POINTS);
  const ages = new Set();
  let worst = 0;
  for (const { age, enclosing_m, shoot, leaf, points } of fixture.cases) {
    ages.add(age);
    bladePoints(shoot, leaf, age, enclosing_m, out);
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
    bladePoints(shoot, leaf, age, enclosing_m, out);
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
    bladePoints(shoot, leaf, 4, enclosing, out);
    return out.filter((_, i) => i % 4 === 3).reduce((sum, a) => sum + a, 0);
  };
  near(area(0.04), area(0), 1e-12, 'a shorter sheath encloses nothing');
  near(area(0.1), area(0) * 0.75 ** 2, 1e-12, 'a quarter enclosed');
  assert.equal(area(1), 0);
});

test('the reference area is that of a full-size mature upright leaf, scaled by the plant', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 1);
  const blade = lib.createBlade();
  for (const mm of [500, 1000, 1300]) {
    lib.placeBlade(map, { x: 0, y: 0, rotation: 0.3, mmPerModelMetre: mm }, { base: [0, 0, 0], azimuth: 0, splay: 0 },
      { azimuth: 1, angle_offset: 0, scale: 1, sheath_m: 0.08 }, lib.MATURE_AGE, 0, blade);
    near(blade.areas.reduce((sum, a) => sum + a, 0) / 100, lib.fullLeafArea(mm), 0.02, `at ${mm}`);
  }
  assert.equal(lib.fullLeafArea(1000), lib.REFERENCE_AREA_MM2);
});

/** [ix, iy] of each point's column. */
const columns = (map, blade) => [...blade.cells].map((cell) => {
  const column = Math.floor(cell / LAYERS);
  return [column % map.nx, Math.floor(column / map.nx)];
});

test('plant rotation and an off-centre shoot base land in the expected columns', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 1);
  const blade = lib.createBlade();
  // The blade leans toward the plant's +x from a base 0.1 m along +x, 1 mm per mm.
  const shoot = { base: [0.1, 0, 0], azimuth: 0, splay: 0 };
  const leaf = { azimuth: 0, angle_offset: 0, scale: 1, sheath_m: 0.08 };
  const points = new Float64Array(4 * lib.BLADE_POINTS);
  lib.bladePoints(shoot, leaf, 3, 0, points);
  const place = (rotation) => {
    lib.placeBlade(map, { x: 510, y: -990, rotation, mmPerModelMetre: 1000 }, shoot, leaf, 3, 0, blade);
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
  const blade = lib.createBlade();
  const shoot = { base: [0, 0, 0], azimuth: 0, splay: 0 };
  const leaf = { azimuth: 0, angle_offset: 0, scale: 1, sheath_m: 0.08 };
  lib.placeBlade(map, { x: 2960, y: 0, rotation: 0, mmPerModelMetre: 1000 }, shoot, leaf, 3, 0, blade);
  const found = columns(map, blade).map(([ix]) => ix);
  assert.ok(found[0] < map.nx - 1 && found[3] === map.nx - 1, `${found}`);
  lib.placeBlade(map, { x: -2990, y: -3500, rotation: Math.PI, mmPerModelMetre: 8000 }, shoot, leaf, 3, 0, blade);
  assert.ok(columns(map, blade).every(([ix, iy]) => ix === 0 && iy === 0));
  assert.ok([...blade.cells].some((cell) => cell % LAYERS === LAYERS - 1));
});

test('bad input is named', async () => {
  const lib = await load();
  assert.throws(() => lib.createLightMap(ARENA, -1), /extinction is -1/);
  assert.throws(() => lib.createLightMap({ x: [1, 1], y: [0, 1] }, 1), /arena is x 1,1/);
  const map = lib.createLightMap(ARENA, 1);
  assert.throws(() => lib.placeBlade(map, { x: NaN, y: 0, rotation: 0, mmPerModelMetre: 1000 },
    { base: [0, 0, 0], azimuth: 0, splay: 0 }, { azimuth: 0, angle_offset: 0, scale: 1, sheath_m: 0.08 }, 1, 0,
    lib.createBlade()), /placeBlade: point 0/);
});

test('a canopy shades everything below by exp(-k * index), and its removal restores the map exactly', async () => {
  const lib = await load();
  const map = lib.createLightMap(ARENA, 0.8);
  const level = handBlade(lib, [[10, 2, 100], [11, 2, 150], [12, 2, 120], [13, 2, 60]]);
  lib.addBlade(map, level);
  const draw = random(3);
  for (let i = 0; i < 200; i++) lib.addBlade(map, randomBlade(lib, map, draw));
  const area = map.area.slice();
  const total = map.total.slice();
  const lit = lib.caughtArea(map, level, true);

  lib.addCanopy(map, 0);
  assert.deepEqual([map.area, map.total], [area, total]);
  lib.addCanopy(map, 2);
  near(lib.caughtArea(map, level, true), lit * Math.exp(-2 * 0.8), 1e-9, 'under a canopy of 2');
  lib.addCanopy(map, -2);
  assert.deepEqual([map.area, map.total], [area, total]);

  const empty = lib.createLightMap(ARENA, 1);
  for (const index of [0.1, 0.3, 0.000008, 4.7]) lib.addCanopy(empty, index);
  for (const index of [0.3, 4.7, 0.1, 0.000008]) lib.addCanopy(empty, -index);
  assert.ok(empty.area.every((v) => v === 0) && empty.total.every((v) => v === 0));
  const floor = new Float32Array(empty.nx * empty.ny);
  lib.addCanopy(empty, 3);
  lib.groundLight(empty, floor);
  assert.ok(floor.every((v) => v === Math.fround(Math.exp(-3))), `${floor[0]}`);
  assert.throws(() => lib.addCanopy(empty, NaN), /index is NaN/);
});
