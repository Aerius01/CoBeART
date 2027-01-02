// The plant page of the new growth engine without its DOM and WebGL: the row of dev/growth-row.mjs, the ranges of
// dev/page-controls.mjs and the picking of dev/plant-view.mjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { assertSameNumbers } = require('./helpers/same-numbers');

const GLADE = '../public/worlds/glade';
const load = async () => Object.assign({}, ...await Promise.all(
  ['dev/growth-row', 'dev/growth-world', 'dev/page-controls', 'dev/plant-view', 'growth/species',
    'growth/species-values', 'engine/light',
    'render/organ/leaf-layout', 'render/organ/part-layout']
    .map((file) => import(`${GLADE}/${file}.mjs`))));

const NAMES = ['grass', 'grass tuft', 'stock'];

/** All that a plant is, to the last digit. */
const stateOf = ({ pieces, random, rings, ringPaid, rootHealth, energy, seeds, prices, usual }) => JSON.stringify([
  [...random], rings, ringPaid, rootHealth, energy, seeds, prices, usual,
  pieces.map((p) => [pieces.indexOf(p.parent), p.end, p.birth, p.health, p.paid, p.pressure,
    ...[p.leaf, p.flower].map((o) => o && [o.birth, o.health, o.azimuth, o.light, o.grownLight, o.isServed])]),
]);

/** Advances the row to `time` in frames of uneven length. */
function advanceUnevenly(m, row, time, afterFrame = () => {}) {
  const frames = [0.001, 0.19, 0.05, 0.5, 0.0167, 0.33];
  for (let i = 0; row.time < time; i++) {
    m.advanceRow(row, Math.min(frames[i % frames.length], time - row.time), { autoRestart: false });
    afterFrame();
  }
}

const advance = (m, row, seconds, autoRestart = false) => {
  for (let i = 0; i < Math.round(seconds / m.TURN_S); i++) m.advanceRow(row, m.TURN_S, { autoRestart });
};

const leavesOf = (m, row, place = 0) => m.readout(row, place).leaves;

for (const name of NAMES) {
  test(`plants of the row grow as lone ones of the lab: ${name}`, async () => {
    const m = await load();
    const species = m.speciesNamed(name);
    const row = m.createRow(species, { seed: 5, count: 3 });
    advanceUnevenly(m, row, 30, () => m.readout(row, 1));
    for (let turn = 0; turn < 60; turn++) {
      m.advanceRow(row, m.TURN_S, { autoRestart: false });
      m.readout(row, 1);
    }
    row.plants.forEach(({ plant, lab }, i) => {
      const alone = m.createLab();
      const grown = m.addPlant(alone, species, 5 + i, m.MIDDLE_MM, m.MIDDLE_MM);
      m.runUntil(alone, 40);
      assert.equal(lab.time, alone.time);
      assert.equal(stateOf(plant), stateOf(grown.plant), `place ${i}`);
    });
  });
}

test('the records are those of the last turn, and a row that takes over a group gives it a new version', async () => {
  const m = await load();
  const row = m.createRow(m.speciesNamed('stock'), { seed: 1, count: 2 });
  assert.equal(row.group.leafCount, 0);
  advance(m, row, 20);
  const { version } = row.group;
  assert.equal(row.group.leafCount, leavesOf(m, row, 0) + leavesOf(m, row, 1));
  m.advanceRow(row, m.TURN_S / 3, { autoRestart: false });
  assert.equal(row.group.version, version, 'no turn, no new records');
  const next = m.createRow(m.speciesNamed('stock'), { seed: 1, count: 2, group: row.group });
  assert.ok(next.group === row.group, 'the group is taken over');
  assert.ok(next.group.version > version);
  assert.equal(next.group.leafCount, 0);
});

test('a pose is a turn behind the lab plus the rest, and every record names the row of its plant', async () => {
  const m = await load();
  const species = m.speciesNamed('stock');
  const row = m.createRow(species, { seed: 1, count: 3 });
  const turns = 120;
  m.advanceRow(row, (turns + 1 / 3) * m.TURN_S, { autoRestart: false });
  const table = new Float32Array(3 * m.PLANT_FLOATS);
  m.poseRow(row, table);
  // The last turn began one turn before the lab's time and the moment shown is a third of a turn after that.
  const clock = (m.TURN_S / 3 - m.TURN_S) / species.pace.build_s;
  for (let i = 0; i < 3; i++) {
    const [shownClock, alpha] = table.subarray(i * m.PLANT_FLOATS + m.PLANT_CLOCK);
    assert.ok(Math.abs(alpha - 1 / 3) < 1e-5, `place ${i}: turn fraction ${alpha}`);
    assert.ok(Math.abs(shownClock - clock) < 1e-5, `place ${i}: clock ${shownClock}, not ${clock}`);
    assert.equal(table[i * m.PLANT_FLOATS + m.PLANT_TINT], Math.fround(m.plantTint(1 + i)), `place ${i}: tint`);
  }
  const { records, leafCount, stems, stemCount, flowers, flowerCount } = row.group;
  const rowsOf = (values, count, floats, slot) => Array.from({ length: count }, (_, i) => values[i * floats + slot]);
  const leafRows = rowsOf(records, leafCount, m.LEAF_FLOATS, 19);
  for (const rows of [leafRows, rowsOf(stems, stemCount, m.STEM_RECORD_FLOATS, 15),
    rowsOf(flowers, flowerCount, m.FLOWER_RECORD_FLOATS, 15)]) {
    assert.deepEqual([...new Set(rows)].sort(), [0, 1, 2]);
  }
  for (let i = 0; i < 3; i++) {
    assert.equal(leafRows.filter((each) => each === i).length, leavesOf(m, row, i), `place ${i}: leaves`);
  }
});

test('the readout lists the options best first and without those on pieces that are gone', async () => {
  const m = await load();
  const row = m.createRow(m.speciesNamed('stock'), { seed: 1, count: 1 });
  advance(m, row, 20);
  const [entry] = row.plants;
  const before = stateOf(entry.plant);
  const { options } = m.readout(row, 0);
  assert.equal(stateOf(entry.plant), before, 'reading changes nothing');
  assert.ok(options.length > 1);
  assert.deepEqual(options.map((o) => o.net), options.map((o) => o.net).toSorted((a, b) => b - a));
  const onPiece = entry.options.find(({ piece }) => piece !== null).piece;
  entry.plant.pieces = entry.plant.pieces.filter((piece) => piece !== onPiece);
  const dropped = entry.options.filter((o) => o.piece === onPiece).length;
  assert.equal(m.readout(row, 0).options.length, options.length - dropped);
});

test('a drought wilts and rain restores, also for a plant sown meanwhile', async () => {
  const m = await load();
  const row = m.createRow(m.speciesNamed('grass'), { seed: 1, count: 1 });
  advance(m, row, 30);
  const wet = leavesOf(m, row);
  m.setDrought(row, true);
  m.setRain(row, 0.04);
  assert.equal(row.plants[0].lab.rain, 0);
  advance(m, row, 12);
  const dry = leavesOf(m, row);
  assert.ok(dry < wet, `${wet} -> ${dry}`);
  m.setDrought(row, false);
  assert.equal(row.plants[0].lab.rain, 0.04);
  advance(m, row, 30);
  assert.ok(leavesOf(m, row) > dry);
});

test('a changed value reaches the living plants and a refused one leaves them alone', async () => {
  const m = await load();
  const species = m.speciesNamed('grass');
  const row = m.createRow(species, { seed: 1, count: 2 });
  advance(m, row, 20);
  assert.throws(() => m.setSpecies(row, m.withValues(species, { 'leaf.photo_share': 1.5 })), m.SpeciesError);
  assert.ok(row.plants.every(({ plant }) => plant.species === species));
  const thirsty = m.withValues(species, { 'leaf.width_m': 0.01, 'leaf.water': 0.06 });
  const { shape } = row;
  m.setSpecies(row, thirsty);
  assert.ok(row.plants.every(({ plant }) => plant.species === thirsty));
  assert.ok(row.shape.bladeWidth > shape.bladeWidth);
  const leaves = leavesOf(m, row);
  advance(m, row, 20);
  assert.ok(leavesOf(m, row) < leaves, 'thirstier leaves: fewer of them');
  assert.throws(() => m.setSpecies(row, m.speciesNamed('stock')), /create a new row/);
});

test('a new build time is refused on a living row, which stays as it was', async () => {
  const m = await load();
  const species = m.speciesNamed('stock');
  const row = m.createRow(species, { seed: 1, count: 2 });
  advance(m, row, 20);
  const { shape } = row;
  const slower = m.withValues(species, { 'pace.build_s': 2 * species.pace.build_s });
  assert.throws(() => m.setSpecies(row, slower), /pace\.build_s is 0\.66.*0\.33; create a new row/);
  assert.equal(row.species, species);
  assert.equal(row.shape, shape);
  assert.ok(row.plants.every(({ plant }) => plant.species === species));
});

test('shade from above takes light and goes away without a trace', async () => {
  const m = await load();
  const row = m.createRow(m.speciesNamed('stock'), { seed: 1, count: 2 });
  advance(m, row, 20);
  const light = () => m.readout(row, 1).pieces.find(({ leaf }) => leaf).leaf.light;
  const open = light();
  m.setShade(row, 1.3);
  m.setShade(row, 4);
  advance(m, row, m.TURN_S);
  assert.ok(light() < open / 2, `${open} -> ${light()}`);
  const { extinction } = row.plants[1].lab.map;
  assert.equal(m.readout(row, 1).shadeLight, Math.exp(-4 * extinction));
  m.setShade(row, 0);
  assert.equal(m.readout(row, 1).shadeLight, 1);
  m.setShade(row, 2);
  m.setShade(row, 0);

  // A row that never was shaded and one that was for no turn have the same map, and one sown in shade is shaded.
  const [shaded, twin] = [1, 2].map(() => m.createRow(m.speciesNamed('stock'), { seed: 1, count: 1 }));
  for (const each of [shaded, twin]) advance(m, each, 20);
  for (const index of [1.3, 4, 0.7, 0]) m.setShade(shaded, index);
  assertSameNumbers(shaded.plants[0].lab.map.shade, twin.plants[0].lab.map.shade);
  const again = m.createRow(m.speciesNamed('stock'), { seed: 2, count: 1, shade: 2 });
  assert.ok(again.plants[0].lab.map.shade[0] > 0);
});

test('a dead plant wilts and fades until it is gone, and then another takes its place if asked to', async () => {
  const m = await load();
  const row = m.createRow(m.speciesNamed('grass'), { seed: 1, count: 2 });
  advance(m, row, 20);
  const places = () => row.plants.map((_, i) => m.readout(row, i));
  // With a leaf out of reach a plant is dead as soon as the last one withers, while its stems still stand.
  m.setSpecies(row, m.withValues(row.species, { 'leaf.cost': 100 }));
  m.setDrought(row, true);
  const until = (status, autoRestart) => {
    const isThere = () => places().every((place) => place.status === status);
    for (let i = 0; i < 2000 && !isThere(); i++) advance(m, row, m.TURN_S, autoRestart);
    assert.ok(isThere(), `not every plant is ${status}`);
  };
  until('dead', false);
  assert.equal(row.plantDeaths, 2);
  assert.ok(row.group.stemCount + row.group.leafCount > 0, 'still to be seen');
  assert.deepEqual(m.readout(row, 0).options, []);
  until('gone', false);
  assert.equal(row.group.stemCount + row.group.leafCount + row.group.flowerCount, 0);
  assert.deepEqual(row.plants.map(m.heightOf), [0, 0]);
  advance(m, row, 5);
  assert.deepEqual(places().map((place) => place.status), ['gone', 'gone'], 'without auto restart they stay empty');
  m.setDrought(row, false);
  m.setSpecies(row, m.speciesNamed('grass'));
  advance(m, row, m.TURN_S, true);
  // The first plants had the seeds 1 and 2.
  assert.deepEqual(places().map(({ status, seed, age }) => ({ status, seed, age })),
    [{ status: 'alive', seed: 3, age: 0 }, { status: 'alive', seed: 4, age: 0 }]);
  advance(m, row, 10, true);
  assert.ok(leavesOf(m, row) > 0);
});

test('a click picks the plant at every place of a row, from above and from the side', async () => {
  const m = await load();
  const size = [800, 850];
  const cameras = [[1, 0, 0, 0], [2.5, 0, 0, 0], [1, 50, 0, 0], [1.4, -120, 0.2, -0.1]];
  for (const view of ['top', 'oblique']) {
    for (const count of [1, 2, 5, 12]) {
      const tops = Array.from({ length: count }, (_, i) => (i % 3 === 2 ? 0 : 80 + 40 * (i % 4)));
      for (const [zoom, turn, panX, panY] of cameras) {
        const matrix = m.pannedMatrix(m.viewMatrix(view, count, size[0] / size[1], zoom, turn), panX, panY);
        m.rowPositions(count).forEach((x, i) => {
          for (const z of [0, tops[i] / 2, tops[i]]) {
            const [px, py] = m.projectPoint(matrix, [x, 0, z], size);
            const where = `${view}, ${count} plants, place ${i}, zoom ${zoom}, turn ${turn}, z ${z}`;
            assert.equal(m.pickPlant(matrix, tops, [px + 1, py - 1], size), i, where);
          }
        });
      }
    }
  }
});

test('a point is projected to canvas pixels, x_max at the left, and not from behind the camera', async () => {
  const m = await load();
  const matrix = m.viewMatrix('top', 2, 1, 1);
  const [left, right] = m.rowPositions(2).map((x) => m.projectPoint(matrix, [x, 0, 0], [800, 800]));
  assert.ok(left[0] < 400 && right[0] > 400);
  assert.deepEqual(m.projectPoint(matrix, [0, 0, 0], [800, 600]), [400, 300]);
  assert.equal(m.projectPoint(m.viewMatrix('oblique', 1, 1, 1), [0, 1e5, 0], [800, 800]), null);
});

test('every numeric control takes both ends of its range and nothing beyond them', async () => {
  const m = await load();
  const params = { plants: 12 };
  assert.deepEqual(Object.keys(m.PAGE_CONTROLS), ['rain', 'shade', 'speed', 'seed', 'plants', 'picked', 'speed_mps',
    'direction_deg', 'gust_mps', 'zoom', 'turn_deg', 'elevation_deg', 'pan_x', 'pan_y']);
  assert.ok(Object.isFrozen(m.PAGE_CONTROLS));
  assert.equal(m.PAGE_CONTROLS.rain.max, 4 * m.START_RAIN);
  for (const [key, range] of Object.entries(m.PAGE_CONTROLS)) {
    const { min, max, step } = range;
    assert.ok(Object.isFrozen(range) && min < max && step > 0, key);
    for (const value of [min, max]) m.checkControl(key, value, params);
    for (const value of [min - step, max + step, NaN, Infinity, -Infinity, String(min), undefined, null]) {
      assert.throws(() => m.checkControl(key, value, params), (err) =>
        err.message.startsWith(`set: ${key} is ${value}; give `) && err.message.endsWith(` from ${min} to ${max}`),
      `${key} takes ${value}`);
    }
  }
});

test('the switches take only true or false, and the view only the names of its list', async () => {
  const m = await load();
  const params = { plants: 1 };
  assert.deepEqual(m.PAGE_SWITCHES, ['drought', 'autoRestart', 'wind']);
  assert.deepEqual(m.PAGE_VIEWS, ['top', 'oblique']);
  assert.ok(Object.isFrozen(m.PAGE_SWITCHES) && Object.isFrozen(m.PAGE_VIEWS));
  const refuses = (key, value, wanted) => assert.throws(() => m.checkControl(key, value, params),
    { message: `set: ${key} is ${value}; give ${wanted}` }, `${key} takes ${value}`);
  for (const key of m.PAGE_SWITCHES) {
    for (const value of [true, false]) m.checkControl(key, value, params);
    for (const value of ['no', 'true', 0, 1, null, undefined]) refuses(key, value, 'true or false');
  }
  for (const value of m.PAGE_VIEWS) m.checkControl('view', value, params);
  for (const value of ['side', 'Top', '', 0, null, undefined]) refuses('view', value, 'top or oblique');
});

test('whole controls refuse fractions, others are not held to their step, and picked stays in the row', async () => {
  const m = await load();
  for (const key of ['seed', 'plants', 'picked']) {
    assert.throws(() => m.checkControl(key, 1.5, { plants: 12 }), new RegExp(`${key} is 1.5; give a whole number`));
  }
  m.checkControl('zoom', 1.2345, { plants: 1 });
  m.checkControl('turn_deg', 0.5, { plants: 1 });
  m.checkControl('picked', 3, { plants: 3 });
  assert.throws(() => m.checkControl('picked', 4, { plants: 3 }), /picked is 4; give a whole number from 1 to 3$/);
  assert.throws(() => m.checkControl('rain', -1, { plants: 1 }), /give water per cell and s from 0 to 0\.12$/);
  assert.throws(() => m.checkControl('shade', 6, { plants: 1 }), /give a leaf area index from 0 to 5$/);
});
