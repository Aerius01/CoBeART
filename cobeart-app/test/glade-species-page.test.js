// The pure helpers of the plant page: the row's steps, death and restart, the readout and the camera.

const test = require('node:test');
const assert = require('node:assert/strict');

const load = async () => ({
  ...await import('../public/worlds/glade/engine/plant.mjs'),
  ...await import('../public/worlds/glade/species/grass.mjs'),
  ...await import('../public/worlds/glade/dev/plant-row.mjs'),
  ...await import('../public/worlds/glade/dev/plant-view.mjs'),
});

async function setUp(count, seed = 1) {
  const m = await load();
  const values = m.grassDefaults();
  const species = m.createGrass(values);
  const row = m.createRow(species, { seed, count, seedEnergy: values.seed_energy });
  const run = (seconds, supply = 1, autoRestart = false, dt = 1 / 60) => {
    for (let i = 0; i < Math.round(seconds / dt); i++) {
      m.advanceRow(row, species, dt, { supply, autoRestart, seedEnergy: values.seed_energy });
    }
  };
  return { m, values, species, row, run };
}

test('the row steps at 6 Hz, staggered, whatever the frame length', async () => {
  const a = await setUp(3);
  const b = await setUp(3);
  a.run(5);
  b.run(5, 1, false, 0.1);
  assert.deepEqual(a.row.plants.map((e) => e.steps), [30, 30, 30]);
  assert.deepEqual(b.row.plants.map((e) => e.plant.symbols), a.row.plants.map((e) => e.plant.symbols));
  a.run(0.1);
  assert.deepEqual(a.row.plants.map((e) => e.steps), [30, 30, 31]);
  assert.deepEqual(a.row.plants.map((e) => e.seed), [1, 2, 3]);
  const alphas = a.row.plants.map((e) => a.m.alphaOf(a.row, e));
  alphas.forEach((alpha, i) => assert.ok(Math.abs(alpha - [0.6, 0.6 + 1 / 3, 0.6 + 2 / 3 - 1][i]) < 1e-6, `${alphas}`));
  const records = new Float32Array(16 * a.m.rowLeafCount(a.row));
  const count = a.m.poseRow(a.row, a.species, records);
  assert.ok(count > 3 && records[(count - 1) * 16 + 12] === 2);
});

test('a starved plant goes, and grows again with the next seed only under auto restart', async () => {
  const { m, species, row, run } = await setUp(1, 7);
  run(20);
  assert.equal(m.statusOf(row.plants[0]) === 'starving', false);
  run(1, 0);
  assert.equal(m.statusOf(row.plants[0]), 'starving');
  run(30, 0);
  const gone = m.readout(row, species, 0);
  assert.deepEqual([gone.status, gone.gone, gone.livingLeaves, gone.fadingLeaves, gone.plantDeaths],
    ['gone', true, 0, 0, 1]);
  assert.ok(gone.leafDeaths > 10);
  run(1, 1, true);
  const next = m.readout(row, species, 0);
  assert.deepEqual([next.seed, next.gone, next.plantDeaths], [8, false, 1]);
  assert.ok(next.age <= 1 + 1e-9 && next.livingLeaves >= 1);
  run(30, 0);
  assert.equal(m.readout(row, species, 0).plantDeaths, 2);
  run(1, 1, true);
  const third = m.readout(row, species, 0);
  assert.deepEqual([third.seed, third.gone, third.plantDeaths], [9, false, 2]);
});

test('the readout gives size against full size and what is being saved for', async () => {
  const { m, species, row, run } = await setUp(1);
  run(30);
  const r = m.readout(row, species, 0);
  assert.equal(r.fullSizeE, 1);
  assert.ok(r.sizeE > 0.9 && r.sizeE < 1.1 && r.reserveE <= r.reserveMaxE + 1e-9 && r.shoots > 1);
  assert.match(r.status, /^(growing|saving for a (leaf|side shoot))$/);
  assert.ok(Math.abs(r.takenPerS - 0.15) < 0.01, `${r.takenPerS}`);
});

test('a reserve a rounding error below zero reads as zero', async () => {
  const { m, species, row } = await setUp(1);
  row.plants[0].plant.reserve[0] = -1e-18;
  assert.ok(Object.is(m.readout(row, species, 0).reserveE, 0));
});

test('the readout is that of the plant asked for', async () => {
  const { m, species, row, run } = await setUp(3, 4);
  run(10);
  row.plants.forEach((entry, i) => {
    const r = m.readout(row, species, i);
    assert.deepEqual([r.seed, r.string], [4 + i, m.plantString(entry.plant)]);
  });
});

test('the first place of a row is at the left of both views, and a plant stays in view', async () => {
  const m = await load();
  assert.deepEqual(m.rowPositions(1), [0]);
  assert.deepEqual(m.rowPositions(3), [400, 0, -400]);
  const project = (matrix, [x, y, z]) => {
    const at = (i) => matrix[i] * x + matrix[4 + i] * y + matrix[8 + i] * z + matrix[12 + i];
    return [at(0) / at(3), at(1) / at(3)];
  };
  for (const view of ['top', 'oblique']) {
    const matrix = m.viewMatrix(view, 3, 1.4, 1);
    assert.ok(project(matrix, [400, 0, 0])[0] < -0.3 && project(matrix, [-400, 0, 0])[0] > 0.3, view);
    for (const point of [[0, 0, 0], [0, 0, 250], [200, 0, 100], [0, 200, 0], [0, -200, 0]]) {
      const [sx, sy] = project(m.viewMatrix(view, 1, 1.4, 1), point);
      assert.ok(Math.abs(sx) < 1 && Math.abs(sy) < 1, `${view} ${point}: ${sx}, ${sy}`);
    }
  }
});

test('turning moves the near side to the right, and the elevation runs from side view to top view', async () => {
  const { m } = await setUp(1);
  const project = (view, turn, elevation, [x, y, z]) => {
    const matrix = m.viewMatrix(view, 1, 1.4, 1, turn, elevation);
    const at = (i) => matrix[i] * x + matrix[4 + i] * y + matrix[8 + i] * z + matrix[12 + i];
    return [at(0) / at(3), at(1) / at(3)];
  };
  const near = (actual, expected) => actual.forEach((v, i) =>
    assert.ok(Math.abs(v - expected[i]) < 1e-5, `${actual} instead of ${expected}`));
  for (const view of ['top', 'oblique']) {
    // The near side is y > 0, the right side x < 0.
    near(project(view, 90, 40, [0, 100, 50]), project(view, 0, 40, [-100, 0, 50]));
    near(project(view, 0, 40, [30, 100, 50]), project(view, 360, 40, [30, 100, 50]));
  }
  // The look-at height stays in the middle: from the side only height shows, from above only depth.
  for (const elevation of [0, 40, 90]) near(project('oblique', 25, elevation, [0, 0, 100]), [0, 0]);
  near(project('oblique', 0, 0, [0, 100, 100]), [0, 0]);
  assert.ok(project('oblique', 0, 0, [0, 0, 200])[1] > 0.1);
  near(project('oblique', 0, 90, [0, 0, 200]), [0, 0]);
  assert.ok(project('oblique', 0, 90, [0, 100, 100])[1] < -0.1);
});
