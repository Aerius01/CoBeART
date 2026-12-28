// The pure helpers of the plant page: the row's steps, death and restart, the readout and the camera.

const test = require('node:test');
const assert = require('node:assert/strict');
const { withoutEars } = require('./helpers/glade-sim');
const { expectedPrices, makeSpecies } = require('./helpers/glade-engine-species.js');
const { makeStemmed } = require('./helpers/glade-engine-lives.js');

const load = async () => ({
  ...await import('../public/worlds/glade/engine/plant.mjs'),
  ...await import('../public/worlds/glade/engine/projects.mjs'),
  ...await import('../public/worlds/glade/engine/roots.mjs'),
  ...await import('../public/worlds/glade/engine/seeds.mjs'),
  ...await import('../public/worlds/glade/engine/string.mjs'),
  ...await import('../public/worlds/glade/engine/light.mjs'),
  ...await import('../public/worlds/glade/render/organ/part-groups.mjs'),
  ...await import('../public/worlds/glade/params.mjs'),
  ...await import('../public/worlds/glade/species/grass.mjs'),
  ...await import('../public/worlds/glade/dev/plant-row.mjs'),
  ...await import('../public/worlds/glade/dev/plant-view.mjs'),
});

async function setUp(count, seed = 1) {
  const m = await load();
  const species = m.createGrass(m.grassDefaults());
  const row = m.createRow(species, { seed, count });
  const run = (seconds, supply = 1, autoRestart = false, dt = 1 / 60) => {
    for (let i = 0; i < Math.round(seconds / dt); i++) {
      m.advanceRow(row, species, dt, { supply, autoRestart });
    }
  };
  return { m, species, row, run };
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
  const group = a.m.createGroup();
  const table = new Float32Array(3 * 12);
  a.m.poseRow(a.row, a.species, group, table);
  assert.equal(group.leafCount, a.row.plants.reduce((sum, { plant }) => sum + plant.leaves.length, 0));
  assert.ok(group.leafCount > 3 && group.records[(group.leafCount - 1) * 28 + 19] === 2);
  a.row.plants.forEach(({ plant }, i) => {
    assert.deepEqual([...table.subarray(12 * i + 8, 12 * i + 10)],
      [Math.fround((alphas[i] - 1) * plant.lastClock), Math.fround(alphas[i])]);
  });
});

test('a starved plant goes, and grows again with the next seed only under auto restart', async () => {
  const { m, species, row, run } = await setUp(1, 7);
  run(20);
  assert.equal(m.statusOf(row.plants[0], species) === 'starving', false);
  // The water reserve lasts a while.
  for (let i = 0; i < 20 && m.statusOf(row.plants[0], species) !== 'starving'; i++) run(0.5, 0);
  assert.equal(m.statusOf(row.plants[0], species), 'starving');
  run(30, 0);
  const gone = m.readout(row, species, 0);
  assert.deepEqual([gone.status, gone.gone, gone.livingLeaves, gone.fadingLeaves, gone.plantDeaths],
    ['gone', true, 0, 0, 1]);
  assert.ok(gone.organDeaths > 0 && gone.organDeaths + gone.organDrops > 10);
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

test('the readout gives size, stores and flows, and whether the plant grows', async () => {
  const { m, species, row, run } = await setUp(1);
  run(0.5);
  assert.equal(m.readout(row, species, 0).status, 'growing');
  run(49.5);
  const r = m.readout(row, species, 0);
  // Full grown, it still pays for seeds; without ears it only waits.
  assert.equal(r.status, 'making seeds');
  const seedless = await presetRow('standing', withoutEars);
  for (let i = 0; i < 300; i++) seedless.step();
  assert.equal(seedless.m.readout(seedless.row, seedless.species, 0).status, 'waiting');
  assert.ok(r.size > 12 && r.size < 19 && r.shoots > 1, `${r.size} in ${r.shoots} shoots`);
  assert.deepEqual([r.waterMax, r.energyMax], [0.1, 20]);
  // Its seeds take all it stores.
  assert.ok(r.water > 0.09 && r.water < 0.12 && r.energy >= 0 && r.energy < 10, `${r.water}, ${r.energy}`);
  const most = m.uptakeOf(species, row.plants[0].plant.units);
  assert.ok(r.takenPerS > 0 && r.takenPerS <= most + 1e-9 && r.madePerS >= 0, `${r.takenPerS}, ${r.madePerS}`);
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

test('the readout shows the plant\'s own stocks, prices and flows', async () => {
  const { m, species, row, run } = await setUp(1);
  assert.deepEqual([m.readout(row, species, 0).prices, m.readout(row, species, 0).projects], [null, []]);
  run(8, 1, false, m.STEP_S);
  const [entry] = row.plants;
  const { plant } = entry;
  const waterBefore = plant.water;
  const sizeBefore = m.livingSize(plant);
  const { flowerSize } = plant.index;
  assert.ok(flowerSize > 0, 'it has ears');
  run(m.STEP_S, 1, false, m.STEP_S);
  const r = m.readout(row, species, 0);
  assert.deepEqual([r.water, r.energy, r.madePerS, r.prices], [plant.water, plant.energy, plant.income, plant.prices]);
  assert.notEqual(r.prices.water, plant.prices.water);
  assert.equal(r.takenPerS, entry.taken / m.STEP_S);
  assert.ok(Math.abs(waterBefore + (r.takenPerS - r.usedPerS) * m.STEP_S - r.water) < 1e-12, `${r.usedPerS}`);
  const { leaf, flower } = species.organs;
  const upkeep = leaf.flows.upkeep * sizeBefore + flower.flows.upkeep * flowerSize +
    species.roots.upkeep * plant.units;
  assert.ok(Math.abs(r.upkeepPerS - upkeep) < 1e-9, `${r.upkeepPerS}`);
  assert.deepEqual([r.shade, r.shadeLight], [0, 1]);
});

test('the projects are listed best return first, with their share paid and upper bounds marked', async () => {
  const { m, species, row, run } = await setUp(1);
  const seen = { paid: 0, bounded: 0, several: 0 };
  for (let step = 0; step < 240; step++) {
    run(m.STEP_S, 1, false, m.STEP_S);
    const open = m.openProjects(row.plants[0].plant);
    const { projects } = m.readout(row, species, 0);
    // The seed has no return and comes last.
    const returnOf = ({ action, ratio }) => (action === 'seed' ? -Infinity : ratio);
    const expected = [...open].sort((a, b) => (returnOf(b) > returnOf(a)) - (returnOf(b) < returnOf(a)));
    assert.deepEqual(projects, expected.map(({ action, cost, paid, ratio, light }) =>
      ({ action, ratio: action === 'seed' ? null : ratio, paidShare: paid / cost, cost, light, atMost: light !== null && ratio <= 1 })));
    seen.paid += projects.some((p) => !p.atMost);
    seen.bounded += projects.some((p) => p.atMost);
    seen.several += projects.length > 2;
  }
  assert.ok(seen.paid > 0 && seen.bounded > 0 && seen.several > 0, JSON.stringify(seen));
  const project = { action: 'leaf', ratio: 1, paidShare: 0.256, cost: 0.5, light: 0.125, atMost: true };
  assert.deepEqual(m.projectCells(project), ['leaf', '≤1.00', '26%', '0.50', '≤0.13']);
  assert.deepEqual(m.projectCells({ ...project, ratio: Infinity, atMost: false }),
    ['leaf', '∞', '26%', '0.50', '0.13']);
  assert.deepEqual(m.projectCells({ ...project, action: 'root', light: null, atMost: false }),
    ['root', '1.00', '26%', '0.50', '-']);
});

const snapshot = (row) => row.plants.map(({ map }) => map.shade.slice());

test('shade from above: none changes nothing, and it is taken away exactly', async () => {
  const plain = await setUp(2);
  const shaded = await setUp(2);
  shaded.m.setShade(shaded.row, 0);
  plain.run(10);
  shaded.run(10);
  assert.deepEqual(snapshot(shaded.row), snapshot(plain.row));
  assert.deepEqual(shaded.row.plants.map((e) => e.plant.symbols), plain.row.plants.map((e) => e.plant.symbols));

  shaded.m.setShade(shaded.row, 1.3);
  shaded.m.setShade(shaded.row, 4.1);
  const r = shaded.m.readout(shaded.row, shaded.species, 1);
  const { extinction } = shaded.m.defaultParams();
  assert.deepEqual([r.shade, r.shadeLight], [4.1, Math.exp(-extinction * 4.1)]);
  shaded.m.setShade(shaded.row, 0);
  assert.deepEqual(snapshot(shaded.row), snapshot(plain.row));
  assert.throws(() => shaded.m.setShade(shaded.row, -1), /shade is -1/);
});

test('a plant sown under shade gets it too, and dead plants leave only the shade in their maps', async () => {
  const { m, species, row, run } = await setUp(1, 7);
  m.setShade(row, 0.5);
  run(20);
  const first = row.plants[0];
  for (let i = 0; i < 200 && !first.plant.gone; i++) run(0.5, 0);
  assert.ok(first.plant.gone);
  const canopy = m.createLightMap({ x: [-500, 500], y: [-500, 500] }, m.defaultParams().extinction);
  m.addCanopy(canopy, 0.5);
  assert.deepEqual(first.map.shade, canopy.shade);
  run(1, 1, true);
  const next = row.plants[0];
  assert.notEqual(next, first);
  assert.equal(next.map.shade[0], canopy.shade[0]);
  m.setShade(row, 0);
  for (let i = 0; i < 200 && !next.plant.gone; i++) run(0.5, 0);
  assert.ok(next.map.shade.every((v) => v === 0));
});

test('a heavily shaded watered plant stops growing', async () => {
  const open = await setUp(1);
  const shaded = await setUp(1);
  shaded.m.setShade(shaded.row, 5);
  open.run(30);
  shaded.run(30);
  const [{ plant }] = shaded.row.plants;
  const born = plant.nextSeq;
  shaded.run(30);
  assert.equal(plant.nextSeq, born);
  const size = shaded.m.livingSize(plant);
  const openSize = open.m.livingSize(open.row.plants[0].plant);
  assert.ok(!plant.dead && size < openSize / 4, `${size} against ${openSize}`);
});

test('a plant of the row values water by the share it is given', async () => {
  const { m, species, row, run } = await setUp(1);
  const { price } = await import('../public/worlds/glade/engine/economy.mjs');
  run(12);
  const { plant } = row.plants[0];
  for (const supply of [0.25, 0]) {
    const size = m.livingSize(plant);
    const { water: before, units, index: { flowerSize } } = plant;
    m.advanceRow(row, species, m.STEP_S, { supply, autoRestart: false });
    const held = { ...plant, water: before + row.plants[0].taken, units };
    const expected = expectedPrices({ price }, species, held, size, supply * m.uptakeOf(species, units),
      species.organs.flower.flows.water * flowerSize).water.value;
    const { value } = m.readout(row, species, 0).prices.water;
    assert.ok(Math.abs(value - expected) < 1e-9 * expected, `supply ${supply}: ${value}, expected ${expected}`);
  }
});

const PRESETS = ['standing', 'walking'];

/** A row of one plant on a preset, of the grass or what `alter` makes of it, stepped one engine step at a time. */
async function presetRow(preset, alter = (species) => species) {
  const m = await load();
  const values = { ...m.grassDefaults(), ...m.GRASS_RATES[preset] };
  const species = alter(m.createGrass(values));
  const row = m.createRow(species, { seed: 1, count: 1 });
  const step = (living = species, supply = 1, autoRestart = false) =>
    m.advanceRow(row, living, m.STEP_S, { supply, autoRestart });
  return { m, values, species, row, step };
}

test('the readout\'s roots and seed are the plant\'s, step by step, and seeds leave with what was paid', async () => {
  for (const preset of PRESETS) {
    const { m, species, row, step } = await presetRow(preset);
    const [entry] = row.plants;
    const { plant } = entry;
    const cost = species.seedling.energy + m.bodyWorth(species);
    const before = m.plantEnergy(plant);
    let booked = 0;
    let released = 0;
    let underWay = 0;
    let mostUnits = 0;
    for (let i = 0; i < 360; i++) {
      step();
      const count = entry.seedsReleased;
      assert.ok(count === released || count === released + 1, `${preset}: ${released} then ${count}`);
      // A seed that left took the plant's seed with it, until the next step opens one; the plant still counts as
      // making seeds, unless it grows.
      if (count > released) {
        const status = m.statusOf(entry, species);
        assert.ok(plant.seed === null && ['growing', 'making seeds'].includes(status), `${preset}: ${status}`);
      }
      released = count;
      const r = m.readout(row, species, 0);
      assert.equal(r.rootUnits, plant.units);
      assert.equal(r.reachMm, m.reachOf(species.roots.reach_mm, plant.units));
      assert.equal(r.uptakePerS, m.uptakeOf(species, plant.units));
      assert.ok(r.takenPerS <= r.uptakePerS + 1e-12, `${r.takenPerS} of ${r.uptakePerS}`);
      assert.equal(r.seedsReleased, count);
      assert.equal(m.hasRipeSeed(plant), false);
      const open = m.openProjects(plant).find((p) => p.action === 'seed');
      assert.equal(r.seedPaidShare, open ? open.paid / open.cost : null);
      if (open) assert.equal(open.cost, cost);
      underWay += r.seedPaidShare > 0;
      mostUnits = Math.max(mostUnits, r.rootUnits);
      booked += entry.energyMade - entry.energyUsed - entry.energyLost;
    }
    assert.ok(released > 2 && underWay > 0 && mostUnits > 1, `${preset}: ${released}, ${underWay}, ${mostUnits}`);
    assert.ok(Math.abs(entry.energyReleased - released * cost) < 1e-9, `${entry.energyReleased}`);
    const left = released * cost;
    assert.ok(Math.abs(booked - left - (m.plantEnergy(plant) - before)) < 1e-9,
      `${preset}: ${booked} - ${left} against ${m.plantEnergy(plant) - before}`);
  }
});

test('a plant that grows no ear releases no seed', async () => {
  for (const preset of PRESETS) {
    const { m, species, row, step } = await presetRow(preset, withoutEars);
    for (let i = 0; i < 360; i++) step();
    const r = m.readout(row, species, 0);
    assert.deepEqual([r.seedPaidShare, r.seedsReleased, row.plants[0].energyReleased], [null, 0, 0]);
    assert.equal(m.seedText(r.seedPaidShare, r.seedWaits), 'none, waits: no open flower');
    assert.equal(m.seedText(0.406, null), '41% paid');
  }
});

test('a restarted plant counts its seeds from 0', async () => {
  const { m, species, row, step } = await presetRow('walking');
  for (let i = 0; i < 360; i++) step();
  assert.ok(m.readout(row, species, 0).seedsReleased > 0);
  for (let i = 0; i < 600 && !row.plants[0].plant.gone; i++) step(species, 0);
  const gone = m.readout(row, species, 0);
  assert.deepEqual([gone.gone, gone.rootUnits, gone.reachMm, gone.uptakePerS, gone.seedPaidShare],
    [true, 0, 0, 0, null]);
  assert.ok(gone.seedsReleased > 0);
  step(species, 1, true);
  const next = m.readout(row, species, 0);
  assert.deepEqual([next.seed, next.seedsReleased, next.rootUnits, row.plants[0].energyReleased], [2, 0, 1, 0]);
});

test('reach follows the living species', async () => {
  const { m, values, row, step } = await presetRow('standing');
  for (let i = 0; i < 60; i++) step();
  const { plant } = row.plants[0];
  const wider = m.createGrass({ ...values, root_reach_mm: 100, root_uptake: 1 });
  const r = m.readout(row, wider, 0);
  assert.deepEqual([r.reachMm, r.uptakePerS], [100 * Math.sqrt(plant.units), plant.units]);
});

test('the page holds the grass and the stock, and names what it can show for another name', async () => {
  const m = await load();
  assert.deepEqual(m.PAGE_SPECIES.map(({ name }) => name), ['grass', 'stock']);
  for (const name of ['grass', 'stock']) {
    const entry = m.speciesNamed(name);
    assert.equal(entry.create(entry.defaults()).name, name);
    assert.deepEqual(Object.keys(entry.rates).sort(), ['standing', 'walking']);
    for (const rates of Object.values(entry.rates)) entry.create({ ...entry.defaults(), ...rates });
  }
  assert.throws(() => m.speciesNamed('daisy'), /species is daisy; choose one of grass, stock/);
});

/** A plant of a species of leaves alone, without the need to reproduce, after 5 s. */
function leafRow(m) {
  const species = makeSpecies();
  const row = m.createRow(species, { seed: 1, count: 1 });
  m.advanceRow(row, species, 5, { supply: 1, autoRestart: false });
  return { read: () => m.readout(row, species, 0) };
}

test('the readout counts flowers and stem pieces only where a species has them', async () => {
  const { m, species, row, run } = await setUp(1);
  run(5);
  const grass = m.readout(row, species, 0);
  assert.deepEqual([grass.stems, grass.pieces], [null, null]);
  assert.ok(grass.flowers.living > 0, 'ears are flowers');
  assert.equal(leafRow(m).read().flowers, null);
  const stock = makeStemmed();
  const stocks = m.createRow(stock, { seed: 1, count: 1 });
  for (let i = 0; i < 600; i++) m.advanceRow(stocks, stock, 0.05, { supply: 1, autoRestart: false });
  const [{ plant }] = stocks.plants;
  const r = m.readout(stocks, stock, 0);
  const alive = (organs) => organs.filter((organ) => organ.death === null).length;
  assert.deepEqual(r.flowers, { living: alive(plant.flowers), fading: plant.flowers.length - alive(plant.flowers) });
  assert.deepEqual(r.pieces, { living: alive(plant.pieces), fading: plant.pieces.length - alive(plant.pieces) });
  assert.ok(r.flowers.living > 0 && r.pieces.living > 0, JSON.stringify([r.flowers, r.pieces]));
});

/** A row of one plant of the stock, and `run` for so many engine steps with a share of its water. */
async function stockRow(seed = 1, overrides = {}) {
  const m = await load();
  const entry = m.speciesNamed('stock');
  const species = entry.create({ ...entry.defaults(), ...overrides });
  const row = m.createRow(species, { seed, count: 1 });
  const run = (steps, supply = 1) => {
    for (let i = 0; i < steps; i++) m.advanceRow(row, species, m.STEP_S, { supply, autoRestart: false });
  };
  return { m, species, row, run, read: () => m.readout(row, species, 0) };
}

test('the readout counts the stems, those in bloom and the flowers of these', async () => {
  const { row, run, read } = await stockRow();
  assert.deepEqual(read().stems, { living: 0, blooming: 0, flowersEach: 0 });
  run(270);
  const alive = (organ) => organ.death === null;
  const compare = () => {
    const { shoots } = row.plants[0].plant;
    // Without forks a stem is what one shoot has of pieces.
    const stems = shoots.filter(({ pieces }) => pieces.some(alive)).map(({ flowers }) => flowers.filter(alive).length);
    const inBloom = stems.filter((flowers) => flowers > 0);
    const flowersEach = inBloom.reduce((sum, x) => sum + x, 0) / Math.max(1, inBloom.length);
    const { stems: shown } = read();
    assert.deepEqual([shown.living, shown.blooming], [stems.length, inBloom.length]);
    assert.ok(Math.abs(shown.flowersEach - flowersEach) < 1e-12, `${shown.flowersEach}, not ${flowersEach}`);
    return shown;
  };
  assert.ok(compare().blooming > 1);
  run(9, 0);
  const dry = compare();
  assert.ok(dry.blooming < dry.living, JSON.stringify(dry));
});

test('the readout tells what a flower is worth, the usual prices and why a seed waits', async () => {
  const { m, species, row, run, read } = await stockRow();
  const before = read();
  assert.deepEqual([before.bloom, before.usual, before.seedWaits], [null, null, null]);
  run(6);
  const young = read();
  assert.equal(young.seedWaits, 'no open flower');
  assert.equal(m.seedText(young.seedPaidShare, young.seedWaits), 'none, waits: no open flower');
  assert.equal(young.bloom.need, 1);
  run(264);
  const [{ plant }] = row.plants;
  const grown = read();
  assert.ok(grown.bloom.need < 1 && grown.bloom.need > 0, `${grown.bloom.need}`);
  assert.equal(grown.bloom.cost, species.organs.flower.cost * plant.prices.energy.value);
  assert.deepEqual(grown.usual, plant.usual);
  assert.notEqual(grown.usual.water, plant.usual.water);
  const seed = grown.projects.at(-1);
  assert.deepEqual([seed.action, seed.ratio], ['seed', null]);
  assert.equal(m.projectCells(seed)[1], '-');
  assert.equal(grown.seedWaits, null);
  // A species without the need to reproduce has none of this.
  const r = leafRow(m).read();
  assert.deepEqual([r.bloom, r.usual, r.seedWaits], [null, null, null]);
});

test('a leafless plant starves while its roots wither, and grows again with water', async () => {
  const { m, species, row, run, read } = await stockRow();
  const [entry] = row.plants;
  const { plant } = entry;
  run(6);
  for (const leaf of plant.leaves) leaf.health = 0.001;
  plant.water = 0;
  run(1, 0);
  assert.ok(!plant.dead && plant.leaves.every(({ death }) => death !== null), read().text);
  run(1, 0);
  assert.ok(plant.rootHealth < 1);
  assert.equal(m.statusOf(entry, species), 'starving');
  run(12);
  assert.notEqual(m.statusOf(entry, species), 'starving');
  assert.ok(plant.leaves.some(({ death }) => death === null), read().text);
});

test('the state of a plant counts its flowers and stem pieces', async () => {
  const { m, species, row, run, read } = await stockRow();
  const [entry] = row.plants;
  const { plant } = entry;
  const states = new Set();
  for (let i = 0; i < 330; i++) {
    run(1);
    states.add(read().status);
  }
  assert.deepEqual([...states].sort(), ['growing', 'making seeds', 'waiting']);
  for (const organs of [plant.flowers, plant.pieces]) {
    const organ = organs.find((o) => o.death === null && o.health === o.prevHealth);
    organ.health -= 0.1;
    assert.equal(m.statusOf(entry, species), 'starving', organ.kind);
    organ.health += 0.1;
  }
  assert.notEqual(m.statusOf(entry, species), 'starving');
  for (let i = 0; i < 1200 && !plant.gone; i++) run(1, 0);
  const gone = read();
  assert.deepEqual([gone.status, gone.bloom, gone.usual, gone.seedWaits], ['gone', null, null, null]);
});

test('a turn that paid for a seed shows no wait, also when it spent all that was spare', async () => {
  // A dear seed, so that the spare energy of a turn limits what is paid for it.
  const { m, species, row, run, read } = await stockRow(1, { seed_store: 4 });
  const [entry] = row.plants;
  const { plant } = entry;
  const paid = () => m.paidForSeed(plant);
  const seen = { paid: 0, spentAll: 0, waited: 0 };
  for (let turn = 0; turn < 600; turn++) {
    const before = paid();
    const releasedBefore = entry.energyReleased;
    run(1);
    const { status, seedWaits } = read();
    // A seed that left in this turn holds what was paid for it.
    const gained = entry.energyReleased - releasedBefore + paid() - before;
    const waits = m.seedWaitsFor(plant, species);
    if (gained > 0) {
      assert.deepEqual([seedWaits, status === 'waiting'], [null, false], `turn ${turn}: paid ${gained}`);
      seen.paid++;
      seen.spentAll += waits === 'no spare energy';
    } else {
      assert.equal(seedWaits, waits, `turn ${turn}`);
      seen.waited += status === 'waiting';
    }
  }
  assert.ok(seen.paid > 0 && seen.spentAll > 0 && seen.waited > 0, JSON.stringify(seen));
});

test('the page shows the species of the shared list', async () => {
  const { PAGE_SPECIES, speciesNamed } = await import('../public/worlds/glade/dev/plant-row.mjs');
  const { SPECIES } = await import('../public/worlds/glade/species/index.mjs');
  assert.deepEqual(PAGE_SPECIES, Object.entries(SPECIES).map(([name, entry]) => ({ name, ...entry })));
  assert.equal(speciesNamed('stock').create, SPECIES.stock.create);
});
