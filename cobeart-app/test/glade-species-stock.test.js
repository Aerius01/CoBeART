// The stock: its values, the shapes its rules build, and the life of lone plants, stepped as the plant page does,
// against the targets of the flowering roadmap (GF, Phase 2).

const test = require('node:test');
const assert = require('node:assert/strict');

const load = async () => ({
  ...await import('../public/worlds/glade/engine/stems.mjs'),
  ...await import('../public/worlds/glade/sim/rng.mjs'),
  ...await import('../public/worlds/glade/species/stock.mjs'),
  ...await import('../public/worlds/glade/dev/plant-row.mjs'),
});

const SEEDS = 10;
/** Plants for the means held against the targets: those of 10 plants differ by up to 1 flower from set to set. */
const MANY = 40;
/** Per preset: the seconds to grow and the targets of the roadmap, means over the plants. */
const PRESETS = {
  standing: { grownAfter: 45, leaves: 42, flowers: 9.5, top_m: 0.15 },
  walking: { grownAfter: 20, leaves: 44, flowers: 9.5, top_m: 0.13 },
};
/** How far a mean may lie from its target. */
const TOLERANCE = 0.25;
const TILT = (25 * Math.PI) / 180;

const mean = (numbers) => numbers.reduce((sum, x) => sum + x, 0) / numbers.length;
const isAlive = (organ) => organ.death === null;
const living = (plant, kind) => plant.symbols.filter((symbol) => symbol.kind === kind && isAlive(symbol));
const valuesOf = (m, preset, over = {}) => ({ ...m.stockDefaults(), ...m.STOCK_RATES[preset], ...over });

function seededDraw(m) {
  const rng = m.seedRng(1);
  return () => m.nextFloat(rng, rng);
}

/** One lone plant and `run` for `seconds` with a share of the water it asks for; `after` sees it after every step. */
function lonePlant(m, species, seed) {
  const row = m.createRow(species, { seed, count: 1 });
  const [{ plant }] = row.plants;
  const run = (seconds, supply = 1, after = () => {}) => {
    for (let i = 0; i < Math.round(seconds / m.STEP_S); i++) {
      m.advanceRow(row, species, m.STEP_S, { supply, autoRestart: false });
      after(plant);
    }
  };
  return { plant, run };
}

/** The living leaves each of `count` lone plants had when its first flower came, null for one without. */
function firstBlooms(m, species, seconds, count = SEEDS) {
  return Array.from({ length: count }, (_, i) => {
    let first = null;
    lonePlant(m, species, i + 1).run(seconds, 1, (plant) => {
      if (first === null && plant.flowers.length > 0) first = living(plant, 'L').length;
    });
    return first;
  });
}

/** The unit vector of a direction. */
const axisOf = ({ azimuth, splay }) =>
  [Math.sin(splay) * Math.cos(azimuth), Math.sin(splay) * Math.sin(azimuth), Math.cos(splay)];
const dot = (a, b) => a.reduce((sum, x, k) => sum + x * b[k], 0);

test('the values are in range, frozen and described, and standing equals the defaults', async () => {
  const m = await load();
  const defaults = m.stockDefaults();
  assert.equal(new Set(m.STOCK_VALUES.map(({ key }) => key)).size, m.STOCK_VALUES.length);
  for (const spec of m.STOCK_VALUES) {
    assert.ok(Object.isFrozen(spec) && spec.description.length > 0 && spec.group.length > 0, spec.key);
    assert.ok(spec.default >= spec.min && spec.default <= spec.max && spec.step > 0, spec.key);
  }
  for (const key of Object.keys(m.STOCK_RATES.walking)) {
    assert.equal(m.STOCK_RATES.standing[key], defaults[key], key);
    assert.notEqual(m.STOCK_RATES.walking[key], defaults[key], key);
  }
  assert.deepEqual(Object.keys(m.STOCK_RATES.standing), Object.keys(m.STOCK_RATES.walking));
  for (const preset of Object.keys(PRESETS)) assert.equal(m.createStock(valuesOf(m, preset)).name, 'stock');
  // Every value alone at either end of its range is a valid species, apart from a store too small for a seed.
  for (const { key, min, max } of m.STOCK_VALUES) {
    if (key === 'seed_store' || key === 'energy_cap') continue;
    for (const value of [min, max]) m.createStock({ ...defaults, [key]: value });
  }
});

test('a wrong value is refused by name', async () => {
  const m = await load();
  const refuses = (over, field, message) => assert.throws(() => m.createStock({ ...m.stockDefaults(), ...over }),
    (err) => err.name === 'SpeciesError' && err.species === 'stock' && err.field === field &&
      message.test(err.message));
  refuses({ wish: -1 }, 'wish', /is -1; give a finite number from 0\.01 to 20/);
  refuses({ stem_cost: NaN }, 'stem_cost', /is NaN; give a finite number/);
  refuses({ tuft_leaves: 2.5 }, 'tuft_leaves', /is 2\.5; give a whole number/);
  refuses({ petals: 5 }, 'petals', /is not a value of the stock \(given 5\); remove it/);
  refuses({ seed_store: 19, energy_cap: 10 }, 'seed_store', /is 19, above energy_cap 10; lower seed_store to 10/);
  const { wish, ...rest } = m.stockDefaults();
  assert.throws(() => m.createStock(rest), new RegExp(`wish is missing; the default is ${wish}`));
  assert.throws(() => m.createStock(null), /values is null; give an object/);
});

for (const [preset, target] of Object.entries(PRESETS)) {
  test(`lone watered plants bloom and meet the targets: ${preset}`, async () => {
    const m = await load();
    const species = m.createStock(valuesOf(m, preset));
    const blooms = firstBlooms(m, species, target.grownAfter, MANY);
    assert.ok(blooms.every((leaves) => leaves !== null && leaves >= 6), `first bloom at ${blooms} leaves`);
    const grown = Array.from({ length: MANY }, (_, i) => {
      const { plant, run } = lonePlant(m, species, i + 1);
      run(target.grownAfter);
      const organs = [...living(plant, 'L'), ...living(plant, 'F')];
      return {
        leaves: living(plant, 'L').length, flowers: living(plant, 'F').length,
        top_m: Math.max(...organs.map((organ) => m.standOf(plant, species, organ).base[2])),
      };
    });
    for (const key of ['leaves', 'flowers', 'top_m']) {
      const found = mean(grown.map((plant) => plant[key]));
      assert.ok(Math.abs(found / target[key] - 1) <= TOLERANCE, `${key}: ${found}, target ${target[key]}`);
    }
  });

  test(`a flower ends its stem, and pieces cost by their place from the ground: ${preset}`, async () => {
    const m = await load();
    const values = valuesOf(m, preset);
    const species = m.createStock(values);
    let flowers = 0;
    let branched = 0;
    let highest = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const { plant, run } = lonePlant(m, species, seed);
      run(target.grownAfter, 1, ({ shoots, symbols }) => {
        for (const shoot of shoots) assert.ok(shoot.flowers.length <= 1, `${shoot.flowers.length} flowers on a stem`);
        symbols.forEach(({ kind }, i) => {
          if (kind === 'F') assert.equal(symbols[i + 1].kind, ']', 'something follows a flower on its stem');
        });
      });
      for (const flower of plant.flowers) {
        flowers++;
        assert.ok(flower.below !== null, 'a flower in the tuft');
        const cos = dot(axisOf(flower), axisOf(flower.below));
        assert.ok(cos >= Math.cos(TILT) - 1e-9 || flower.splay > Math.PI / 2 - 1e-9, `tilted by ${Math.acos(cos)}`);
      }
      for (const piece of plant.pieces) {
        let place = 0;
        for (let p = piece; p !== null; p = p.below) place++;
        highest = Math.max(highest, place);
        const size = Math.min(1, place / values.carry_ref) ** 2;
        assert.ok(Math.abs(piece.size - size) < 1e-12, `${piece.size} at ${place}`);
        branched += piece.below !== null && piece.below.shoot !== piece.shoot;
      }
    }
    assert.ok(flowers > 5 * SEEDS && branched > 5 * SEEDS && highest > 3, `${flowers}, ${branched}, ${highest}`);
  });

  test(`in a drought flowers go before leaves: ${preset}`, async () => {
    const m = await load();
    const species = m.createStock(valuesOf(m, preset));
    // [share of the water, s after which to look]
    const droughts = preset === 'standing' ? [[0, 1], [0, 1.5], [0.4, 4], [0.4, 8]] : [[0, 1], [0.4, 4], [0.4, 8]];
    for (const [supply, seconds] of droughts) {
      const before = { L: 0, F: 0 };
      const after = { L: 0, F: 0 };
      for (let seed = 1; seed <= SEEDS; seed++) {
        const { plant, run } = lonePlant(m, species, seed);
        run(target.grownAfter);
        for (const kind of ['L', 'F']) before[kind] += living(plant, kind).length;
        run(seconds, supply);
        for (const kind of ['L', 'F']) after[kind] += living(plant, kind).length;
      }
      const leaves = after.L / before.L;
      const flowers = after.F / before.F;
      const found = `${flowers} of the flowers and ${leaves} of the leaves after ${seconds} s at ${supply}`;
      assert.ok(leaves > 0 && flowers < leaves, found);
    }
  });

  test(`plants bloom with at least 4 leaves at other prices: ${preset}`, async () => {
    const m = await load();
    const values = valuesOf(m, preset);
    const scaled = {
      flower_cost: [0.25, 0.5, 2, 4, 8, 16], seed_store: [0.3, 0.5, 2, 4, 8], leaf_income: [0.5], rate_base: [0.3, 3],
    };
    for (const [key, factors] of Object.entries(scaled)) {
      for (const factor of factors) {
        const species = m.createStock({ ...values, [key]: values[key] * factor });
        const blooms = firstBlooms(m, species, target.grownAfter);
        assert.ok(blooms.every((leaves) => leaves !== null && leaves >= 4), `${key} x${factor}: ${blooms}`);
      }
    }
  });
}

test('two plants of one seed are equal, those of two seeds are not', async () => {
  const m = await load();
  const species = m.createStock(valuesOf(m, 'walking'));
  const grow = (seed) => {
    const { plant, run } = lonePlant(m, species, seed);
    run(20);
    return plant.symbols;
  };
  const first = grow(3);
  assert.deepEqual(grow(3), first);
  assert.notDeepEqual(grow(4), first);
});

test('a stem waits for younger leaves above its bud, and a site offers a leaf or a flower', async () => {
  const m = await load();
  const species = m.createStock({ ...m.stockDefaults(), tuft_leaves: 4 });
  const shoot = { kind: 'S', order: 0, base: [0, 0, 0], azimuth: 0, splay: 0 };
  const offer = (kind, symbol, newestRank) => species.rules[kind](symbol, { species, shoot, newestRank });
  assert.equal(offer('B', { rank: 2, azimuth: 0 }, 5), null);
  assert.equal(offer('B', { rank: 2, azimuth: 0 }, 6).action, 'stem');
  assert.equal(offer('K', { rank: 2, azimuth: 0 }, 2), null);
  assert.equal(offer('K', { rank: 2, azimuth: 0 }, 3).action, 'side stem');
  const site = { rank: 2, azimuth: 0.4, splay: 0.6 };
  const draw = seededDraw(m);
  const [leaf, flower] = offer('C', site, 1).map(({ produce }) => produce(draw).map(({ kind }) => kind));
  assert.deepEqual([leaf, flower], [['L', 'K', 'P'], ['F']]);
});

test('flowers are tilted evenly over the cap around their stem, and none faces down', async () => {
  const m = await load();
  const species = m.createStock(m.stockDefaults());
  const draw = seededDraw(m);
  const count = 4000;
  for (const site of [{ rank: 1, azimuth: 2, splay: 0 }, { rank: 1, azimuth: -1, splay: 0.7 }]) {
    const stem = axisOf(site);
    const [, { produce }] = species.rules.C(site);
    const flowers = Array.from({ length: count }, () => produce(draw)[0]);
    const along = flowers.map((flower) => dot(axisOf(flower), stem));
    assert.ok(Math.min(...along) >= Math.cos(TILT) - 1e-9);
    // Evenly over the cap: the share within half the height of the cap is a half.
    const within = along.filter((x) => x > (1 + Math.cos(TILT)) / 2).length / count;
    assert.ok(Math.abs(within - 0.5) < 0.03, `${within}`);
    // To every side alike: what is left of the mean axis without its part along the stem.
    const sum = [0, 1, 2].map((k) => mean(flowers.map((flower) => axisOf(flower)[k])));
    const off = sum.map((x, k) => x - dot(sum, stem) * stem[k]);
    assert.ok(Math.hypot(...off) < 0.02, `${off}`);
    const turns = flowers.map(({ turn }) => turn);
    assert.ok(Math.min(...turns) < 0.05 && Math.max(...turns) > 2 * Math.PI - 0.05);
  }
  const [, { produce }] = species.rules.C({ rank: 1, azimuth: 0, splay: 1.3 });
  const low = Array.from({ length: count }, () => produce(draw)[0].splay);
  assert.ok(Math.max(...low) === Math.PI / 2 && Math.min(...low) < 1.3, `${Math.max(...low)}`);
});
