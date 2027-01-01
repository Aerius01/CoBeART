// What whole lives of single plants of the new growth engine come to, in the small world of dev/growth-lab.mjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadGrowth } = require('./helpers/glade-growth-plants');

const load = async () => ({ ...await loadGrowth(), ...await import('../public/worlds/glade/dev/growth-lab.mjs') });
const upTo = (count) => Array.from({ length: count }, (_, i) => i + 1);
const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;

const COUNT = 40;
/** After the averaged prices have arrived, which takes the grass a few times its memory of 30 s. */
const SETTLED_S = 180;
const RICH = { rain: 0.2, full: 0.12 };

/** Rain per cell and s that leaves a lone plant short of water. */
const POOR = [0.005, 0.01];

/** The 40 lives per species that the first tests look at, lived once. */
const lives = load().then((lib) => lib.SPECIES.map((species) => ({
  name: species.name, all: upTo(COUNT).map((seed) => lib.liveAlone(species, seed, [60, 240])),
})));

const LATE_DROPS = 'the averaged prices of GR11 still move after 60 s: a low leaf goes when they arrive; found 23 of ' +
  '40 grasses and 39 of 40 stocks identical';
test('all lone plants are identical at 60 and 240 s', { todo: LATE_DROPS }, async () => {
  for (const { name, all } of await lives) {
    assert.equal(all.filter(({ isSame }) => isSame).length, COUNT, `identical plants of the ${name}`);
  }
});

test('a lone plant that has died is not identical to what it was, before the first time or after', async () => {
  const lib = await load();
  const { hasDied, isSame } = lib.liveAlone(lib.STOCK, 1, [60, 90], { rain: 0 });
  assert.deepEqual({ hasDied, isSame }, { hasDied: true, isSame: false });
  assert.ok((await lives).every(({ all }) => all.every((life) => !life.hasDied)));
});

test('no fewer lone plants are identical at 60 and 240 s than have been', async () => {
  for (const { name, all } of await lives) {
    const same = all.filter(({ isSame }) => isSame).length;
    assert.ok(same >= { grass: 23, stock: 39 }[name], `${same} of ${COUNT} of the ${name}`);
  }
});

const late = async (name) => {
  const { all } = (await lives).find((each) => each.name === name);
  return all.map(({ lastChange }, i) => ({ seed: i + 1, lastChange }))
    .filter(({ lastChange }) => lastChange > SETTLED_S);
};

test('no stock builds or loses anything after 180 s', async () => assert.deepEqual(await late('stock'), []));

test('no grass builds and loses the same leaf for ever', async () => assert.deepEqual(await late('grass'), []));

test('nine of ten lone plants bloom, and none before its third leaf', async () => {
  for (const { name, all } of await lives) {
    const blooms = all.map(({ leavesAtBloom }) => leavesAtBloom).filter((leaves) => leaves !== null);
    assert.ok(blooms.length >= 0.9 * COUNT, `${blooms.length} of ${COUNT} of the ${name} bloom`);
    assert.ok(Math.min(...blooms) >= 3, `a ${name} bloomed with ${Math.min(...blooms)} leaves`);
  }
});

// Each option is judged alone. Two grasses build two or three leaves in one turn that are too much together, and each
// loses its worst leaf for that.
const MOST_WITHERED = { grass: 2, stock: 1 };
test('in wet ground hardly any organ withers', async () => {
  const lib = await load();
  for (const species of lib.SPECIES) {
    const withered = upTo(COUNT).flatMap((seed) => {
      const lab = lib.createLab();
      const { plant } = lib.addPlant(lab, species, seed, 50, 50);
      const gone = [];
      let organs = lib.organsOf(plant);
      lib.runUntil(lab, 180, ({ time }) => {
        const now = new Set(lib.organsOf(plant));
        gone.push(...organs.filter((organ) => organ.health <= 0 && !now.has(organ))
          .map(({ kind }) => `${kind} of ${seed} at ${time.toFixed(1)} s`));
        organs = [...now];
      });
      return gone;
    });
    assert.ok(withered.length <= MOST_WITHERED[species.name], `${species.name}: ${withered.join(', ')}`);
  }
});

// What is built dries the ground a little. Judged without that, a leaf withers in poor ground soon after it was built,
// the ground fills again, and the plant builds it anew for ever.
test('in poor ground nobody builds and loses the same leaf for ever', async () => {
  const lib = await load();
  for (const species of lib.SPECIES) {
    for (const rain of POOR) {
      for (const seed of [4, 8, 9, 11, 13]) {
        const { hasDied, lastChange } = lib.liveAlone(species, seed, [SETTLED_S, 220], { rain });
        const label = `${species.name} ${seed} at rain ${rain}`;
        assert.ok(!hasDied, `${label} died`);
        assert.ok(lastChange < SETTLED_S, `${label} changed at ${lastChange} s`);
      }
    }
  }
});

test('a drought of 4 s costs no healthy ring in poor ground', async () => {
  const lib = await load();
  for (const species of lib.SPECIES) {
    for (const seed of [7, 8, 11]) {
      const lab = lib.createLab({ rain: 0.01 });
      const { plant } = lib.addPlant(lab, species, seed, 50, 50);
      lib.runUntil(lab, 60);
      lab.rain = 0;
      let { rings, rootHealth } = plant;
      lib.runUntil(lab, 64, ({ time, grown }) => {
        assert.ok(grown.length === 1, `${species.name} ${seed} died at ${time} s`);
        assert.ok(plant.rings >= rings || rootHealth < 0.5,
          `${species.name} ${seed} dropped a ring of health ${rootHealth} at ${time} s`);
        ({ rings, rootHealth } = plant);
      });
    }
  }
});

test('with free branching and rings that cost in step with their number, plants still stop', async () => {
  const lib = await load();
  for (const species of lib.SPECIES) {
    for (const seed of upTo(6)) {
      const { lastChange, plant } = lib.liveAlone(lib.freed(species), seed, [60, 240], RICH);
      assert.ok(lastChange < SETTLED_S,
        `${species.name} ${seed} with ${plant.pieces.length} pieces changed at ${lastChange} s`);
    }
  }
});

test('the stock gets lower the more its stems resist', async () => {
  const lib = await load();
  const [low, asIs, high] = [0.25, 1, 4].map((factor) => {
    const species = lib.changeSpecies(lib.STOCK, { stem: { resistance: lib.STOCK.stem.resistance * factor } });
    return mean(upTo(12).map((seed) => lib.describe(lib.liveAlone(species, seed, [60, 60]).plant).height));
  });
  assert.ok(low > asIs && asIs > high, `heights ${low}, ${asIs} and ${high} cm`);
});

test('30 s after a drought of 4 s plants have at least 80% of their leaves back', async () => {
  const lib = await load();
  for (const species of lib.SPECIES) {
    const all = upTo(COUNT).map((seed) => lib.surviveDrought(species, seed, 4));
    assert.ok(mean(all.map(({ left }) => left)) < 1, `the drought took nothing from the ${species.name}`);
    const back = mean(all.map((each) => each.back));
    assert.ok(back >= 0.8, `the ${species.name} has ${back} of its leaves back`);
    assert.ok(all.every(({ hasDied }) => !hasDied), `a ${species.name} died`);
  }
});
