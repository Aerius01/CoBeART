// What the engine keeps to spare work, in public/worlds/glade/engine/: over whole lives it is what a fresh reckoning
// gives, as a wrong one would change what plants do.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  L, close, createBed, decidedIn, feed, fixedSpecies, held, checkBooks, loadEngine, makeSpecies, seededRandom,
  shootSymbol,
} = require('./helpers/glade-engine-species.js');
const { droughts, randomSettings, stemmedSettings } = require('./helpers/glade-engine-lives.js');

const loadIndex = () => import('../public/worlds/glade/engine/plant-index.mjs');

/**
 * Lives plants of leaves alone, with flowers and with stems, a third each, through droughts under a moving canopy, and
 * calls `check` after every step. Half of them change their size on the way, which moves every blade.
 */
async function liveOn(check, lives = 60) {
  const engine = await loadEngine();
  const random = seededRandom(11);
  for (let life = 0; life < lives; life++) {
    const species = [() => makeSpecies({ reserve: 0.02, rootWater: 0.003 }), () => randomSettings(random),
      () => stemmedSettings(random)][life % 3]();
    const plant = engine.createPlant(species, life + 1);
    const bed = createBed(engine, species, { widens: true, mmPerModelMetre: 600 + 400 * random() });
    const share = droughts(random);
    let canopy = 0;
    for (let k = 0; k < 240 && !plant.gone; k++) {
      if (k % 40 === 39) {
        engine.addCanopy(bed.map, -canopy);
        canopy = 1.5 * random();
        engine.addCanopy(bed.map, canopy);
      }
      if (k % 25 === 24 && life % 2 === 0) bed.place.mmPerModelMetre *= k % 50 === 24 ? 1.2 : 1 / 1.2;
      const before = held(engine, plant);
      const opened = new Set(plant.index.projects);
      let result;
      const decided = decidedIn(plant, () => { result = feed(engine, plant, species, bed, share()); });
      const what = `life ${life} step ${k}`;
      checkBooks(engine, plant, before, result, result.water, what);
      check({ engine, plant, species, bed, opened, result, decided, what });
    }
  }
}

test('taking lost organs and places out of the index one by one leaves what a refill gives', async () => {
  const { createIndex, barePieces, indexPlant } = await loadIndex();
  const seen = { several: 0, bareShoots: 0, ofStems: 0 };
  let reordered = 0;
  await liveOn(({ engine, plant, opened, result, what }) => {
    if (plant.gone) return;
    const fresh = { ...plant, shoots: engine.indexShoots(plant.symbols, []), index: createIndex() };
    indexPlant(fresh);
    const { index } = plant;
    const shootsOf = (shoots) => shoots.map(({ symbol }) => symbol.seq);
    for (const key of ['slots', 'flowerSlots', 'starts', 'flowerStarts', 'youngest', 'choices']) {
      assert.deepEqual(index[key], fresh.index[key], `${what}: ${key}`);
    }
    // To the last bit, as prices follow from them.
    for (const key of ['leafArea', 'flowerSize', 'stemSize']) {
      assert.equal(index[key], fresh.index[key], `${what}: ${key}`);
    }
    for (const key of ['shoots', 'bareShoots']) {
      assert.deepEqual(shootsOf(index[key]), shootsOf(fresh.index[key]), `${what}: ${key}`);
    }
    if (!index.appended) assert.deepEqual(index.projectSlots, fresh.index.projectSlots, `${what}: project slots`);
    assert.deepEqual(barePieces(plant).map(({ seq }) => seq), barePieces(fresh).map(({ seq }) => seq), `${what}: bare`);
    // Those opened after the drops stand last, all others in string order, which settles equal returns.
    if (result.drops > 0) {
      const older = ({ projects }) => projects.filter((project) => opened.has(project)).map(({ slot }) => slot);
      assert.deepEqual(older(index), older(fresh.index), `${what}: older projects`);
      reordered += index.appended && older(index).length > 1;
    }
    seen.several += result.drops > 1;
    seen.bareShoots += index.bareShoots.length > 0;
    seen.ofStems += result.drops > 0 && plant.stemmed;
  });
  assert.ok(Object.values(seen).every((count) => count > 50), JSON.stringify(seen));
  assert.ok(reordered > 20, `${reordered} drops before new projects`);
});

test('the index of a plant with more than 64 leaves lists them all, youngest first', async () => {
  const engine = await loadEngine();
  const symbols = [shootSymbol(0, [0, 0, 0], 0, 0), ...Array.from({ length: 150 }, () => L())];
  const plant = engine.createPlant(fixedSpecies(symbols), 1);
  const { leaves, youngest } = plant.index;
  assert.equal(leaves.length, 150);
  const seqs = youngest.map((entry) => leaves[entry].seq);
  assert.deepEqual(seqs, leaves.map(({ seq }) => seq).sort((a, b) => b - a));
});

test('the grown blade a plant keeps of a leaf or flower is the one it would be given now', async () => {
  const seen = { growing: 0, settled: 0, flowers: 0, onStems: 0 };
  await liveOn(({ engine, plant, species, bed, decided, what }) => {
    if (!decided || plant.dead) return;
    const { BLADE_STRIDE, VALUE_STRIDE } = engine;
    const expected = new Int32Array(BLADE_STRIDE);
    for (const organ of [...plant.index.leaves, ...plant.index.flowers]) {
      const { slot, kind, seq, below } = organ;
      const settled = plant.values[slot * VALUE_STRIDE + engine.SETTLED] === 1;
      assert.equal(settled, organ.settled, `${what}: ${kind}${seq} settled`);
      const area = plant.values[slot * VALUE_STRIDE + engine.GROWN];
      // Born in this step, so not placed yet.
      if (area === 0) continue;
      const { symbol: shoot } = engine.shootOf(plant, organ);
      engine.placeGrown(species, bed, shoot, below, organ, organ.enclosing_m ?? 0, expected, 0);
      const kept = plant.grownBlades.subarray(slot * BLADE_STRIDE, (slot + 1) * BLADE_STRIDE);
      assert.deepEqual([...kept], [...expected], `${what}: ${kind}${seq}`);
      close(area, engine.bladeArea(expected, 0), `${what}: area of ${kind}${seq}`);
      if (settled) {
        const now = plant.blades.subarray(slot * BLADE_STRIDE, (slot + 1) * BLADE_STRIDE);
        assert.deepEqual([...now], [...expected], `${what}: ${kind}${seq} lies where it would grown`);
      }
      seen[settled ? 'settled' : 'growing']++;
      seen.flowers += kind === 'F';
      seen.onStems += below !== null;
    }
  });
  assert.ok(Object.values(seen).every((count) => count > 500), JSON.stringify(seen));
});
