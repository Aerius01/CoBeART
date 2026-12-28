// The stock: its values, the structure its rules build (GF38), and the life of lone plants, stepped as the plant page
// does, against the targets of the flowering roadmap (GF, Phase 2).

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const {
  loadEngine, createBed, feed, held, checkBooks, checkSlots, checkSizes, isBare,
} = require('./helpers/glade-engine-species.js');
const { compareRest } = require('./helpers/glade-engine-lives.js');

const load = async () => ({
  ...await import('../public/worlds/glade/engine/stems.mjs'),
  ...await import('../public/worlds/glade/sim/rng.mjs'),
  ...await import('../public/worlds/glade/species/stock.mjs'),
  ...await import('../public/worlds/glade/dev/plant-row.mjs'),
  ...await import('../public/worlds/glade/render/vat.mjs'),
});

const SEEDS = 10;
/** Widths along the fold, m, which the bakes do not record: WIDTH_M of dev/organ/bake_stock_leaf.py and the
 * default `width_m` of CurveParams in dev/organ/leaf_curves.py, the grass's. */
const STOCK_WIDTH_M = 0.0358;
const GRASS_WIDTH_M = 0.013;
/** Plants for the means held against the targets: those of 10 plants differ by up to 1 flower from set to set. */
const MANY = 40;
/** Per preset: the seconds to grow, and the largest share of stems without a flower. */
const PRESETS = {
  standing: { grownAfter: 45, bare: 0.4 },
  walking: { grownAfter: 20, bare: 0.5 },
};
/** Largest lean the species gives a stalk, rad. */
const MAX_SPLAY = 1.3;
const GOLDEN = (137.5 * Math.PI) / 180;
const rad = (deg) => (deg * Math.PI) / 180;

const mean = (numbers) => numbers.reduce((sum, x) => sum + x, 0) / numbers.length;
const isAlive = (organ) => organ.death === null;
const living = (plant, kind) => plant.symbols.filter((symbol) => symbol.kind === kind && isAlive(symbol));
const valuesOf = (m, preset, over = {}) => ({ ...m.stockDefaults(), ...m.STOCK_RATES[preset], ...over });

/** The leaf geometry a committed bake records. */
function bakedGeometry(m, name) {
  const bytes = readFileSync(path.join(__dirname, '../public/worlds/glade/assets/organs', `${name}.vat.glb`));
  return m.parseVat(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)).speciesParams.geometry;
}

function seededDraw(m) {
  const rng = m.seedRng(1);
  return () => m.nextFloat(rng, rng);
}

/** The place of a stem piece, counted from the ground. */
const placeOf = (piece) => (piece === null ? 0 : 1 + placeOf(piece.below));
/** The first piece of the stem that `piece` belongs to. */
const firstOf = (piece) => (piece.below === null ? piece : firstOf(piece.below));

/** The flowers of each living stem of a plant. */
function flowersPerStem(plant) {
  const counts = new Map(living(plant, 'T').filter(({ below }) => below === null).map((piece) => [piece, 0]));
  for (const { below } of living(plant, 'F')) counts.set(firstOf(below), counts.get(firstOf(below)) + 1);
  return [...counts.values()];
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

/** Sets of random values the structure is checked for. */
const RANDOM_SETS = 20;

/** The values of a preset, each changed at random by up to a factor of 1.6 within its range. */
function randomValues(m, preset, draw) {
  const values = valuesOf(m, preset);
  for (const { key, min, max, integer } of m.STOCK_VALUES) {
    const value = Math.min(max, Math.max(min, values[key] * 1.6 ** (2 * draw() - 1)));
    values[key] = integer ? Math.round(value) : value;
  }
  return { ...values, seed_store: Math.min(values.seed_store, values.energy_cap) };
}

/** Throws unless a plant, with all that still fades on it, has the structure of GF38. */
function checkStructure({ shoots, pieces, leaves, flowers, symbols }, flowerPlace) {
  const bearing = pieces.filter(({ below }) => below !== null).map(({ below }) => below);
  assert.equal(new Set(bearing).size, bearing.length, 'a stem forks');
  assert.ok(shoots.every(({ symbol }) => symbol.order <= 1), 'a stem grows from a stem');
  for (const { below } of flowers) assert.ok(placeOf(below) >= flowerPlace, `a flower at place ${placeOf(below)}`);
  for (const { below } of leaves) assert.ok(placeOf(below) < flowerPlace, `a leaf at place ${placeOf(below)}`);
  const [{ symbol: main, pieces: middle, leaves: ofMain }] = shoots;
  if (main.order === 0 && middle.length > 0) {
    const tuft = ofMain.filter(({ below }) => below === null);
    assert.ok(tuft.every(({ seq }) => seq < middle[0].seq), 'the tuft goes on beside its middle stem');
    assert.ok(symbols.every(({ kind }) => kind !== 'A'), 'the tuft keeps a tip beside its middle stem');
  }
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

test('leaves are 14 mm wide at 80 mm length, and flowers open and change colour at the set ages', async () => {
  const m = await load();
  const { leaf, flower } = m.createStock({ ...m.stockDefaults(), opening_age: 5, colour_age: 60 }).organs;
  assert.deepEqual([flower.opening_age, flower.colour_age], [5, 60]);
  // The width each shows along the blade, mm at full size: outline and curl of the two committed bakes.
  const stock = bakedGeometry(m, 'stock_leaf');
  const grass = bakedGeometry(m, 'grass_leaf');
  const shown = (width_m, { curl_base_rad: base, curl_gain_rad: gain, curl_power: power }, s) => {
    const curl = base + gain * (1 - s) ** power;
    return 1000 * width_m * (Math.sin(curl / 2) / (curl / 2));
  };
  const smoothstep = (x) => {
    const at = Math.min(1, Math.max(0, x));
    return at * at * (3 - 2 * at);
  };
  const { stalk_share: stalk, stalk_end: stalkEnd, widest, tip_power: tipPower } = stock;
  const share = (s) => (s <= widest
    ? stalk + (1 - stalk) * smoothstep((s - stalkEnd) / (widest - stalkEnd))
    : 1 - ((s - widest) / (1 - widest)) ** tipPower);
  const ofStock = (s) => shown(STOCK_WIDTH_M * share(s), stock, s);
  const { outline_base: base, outline_rise: rise, outline_taper: taper } = grass;
  const ofGrass = (s) => shown(GRASS_WIDTH_M * Math.min(1, base + rise * s) * (1 - s) ** taper, grass, s);
  const along = Array.from({ length: 1000 }, (_, i) => (i + 0.5) / 1000);
  const ratio = mean(along.map(ofStock)) / mean(along.map(ofGrass));
  const { area_factor: factor } = leaf.reference;
  assert.equal(factor, Math.round(100 * ratio) / 100, `the two bakes give ${ratio}`);
  // At 80 mm length.
  assert.ok(Math.abs(0.4 * Math.max(...along.map(ofStock)) - 14) < 0.2);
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
  // A piece at place 1 already has 1 / 64 of the size of a full one at carry_ref 8.
  const atRef8 = { stem_cost: 2, carry_ref: 8 };
  refuses({ ...atRef8, stem_start: 2 }, 'stem_start',
    /is 2, above 1\.96875, which is stem_cost \* \(1 - \(1 \/ carry_ref\) \*\* 2\); lower stem_start to 1\.96875/);
  m.createStock({ ...m.stockDefaults(), ...atRef8, stem_start: 1.96875 });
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
        stems: flowersPerStem(plant),
        top_m: Math.max(...organs.map((organ) => m.standOf(plant, species, organ).base[2])),
      };
    });
    const stems = grown.flatMap((plant) => plant.stems);
    const inBloom = stems.filter((flowers) => flowers > 0);
    const found = {
      stems: stems.length / MANY,
      flowers: stems.reduce((sum, x) => sum + x, 0) / MANY,
      perStem: mean(inBloom),
      threeToSeven: inBloom.filter((flowers) => flowers >= 3 && flowers <= 7).length / inBloom.length,
      bare: 1 - inBloom.length / stems.length,
      top_m: mean(grown.map(({ top_m }) => top_m)),
      highest_m: Math.max(...grown.map(({ top_m }) => top_m)),
    };
    const shown = JSON.stringify(found);
    assert.ok(found.stems >= 4.1 && found.stems <= 6, shown);
    assert.ok(found.flowers >= 10 && found.perStem >= 3.7 && found.perStem <= 5 && found.threeToSeven >= 0.7, shown);
    assert.ok(found.bare <= target.bare, shown);
    assert.ok(found.top_m >= 0.15 && found.top_m <= 0.25 && found.highest_m <= 0.4, shown);
    assert.ok(grown.every((plant) => plant.stems.some((flowers) => flowers > 0)), 'a plant without a flower');
  });

  test(`stems never fork, flowers stand above leaves, the tuft ends with its middle stem: ${preset}`, async () => {
    const m = await load();
    const seen = { flowers: 0, stems: 0, middle: 0, above: 0 };
    const draw = seededDraw(m);
    for (let k = 0; k < SEEDS + RANDOM_SETS; k++) {
      const values = k < SEEDS ? valuesOf(m, preset) : randomValues(m, preset, draw);
      const { flower_place: flowerPlace } = values;
      const { plant, run } = lonePlant(m, m.createStock(values), k + 1);
      let most = 0;
      run(target.grownAfter, 1, () => {
        // The structure changes only when something is built.
        if (plant.nextSeq === most) return;
        most = plant.nextSeq;
        checkStructure(plant, flowerPlace);
      });
      seen.flowers += plant.flowers.length;
      seen.stems += plant.pieces.filter(({ below }) => below === null).length;
      seen.middle += plant.shoots[0].pieces.length > 0;
      seen.above += plant.shoots.filter(({ flowers }) => flowers.length > 1).length;
    }
    assert.ok(seen.flowers > 5 * SEEDS && seen.stems > 2 * SEEDS && seen.middle > SEEDS / 2 && seen.above > SEEDS,
      JSON.stringify(seen));
  });

  test(`pieces cost by their place from the ground, and more where a stem starts: ${preset}`, async () => {
    const m = await load();
    const values = valuesOf(m, preset);
    const species = m.createStock(values);
    let highest = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const { plant, run } = lonePlant(m, species, seed);
      run(target.grownAfter);
      for (const piece of plant.pieces) {
        const place = placeOf(piece);
        highest = Math.max(highest, place);
        const share = place > values.flower_place ? values.spike_share : 1;
        const start = place === 1 && piece.shoot.order > 0 ? values.stem_start / values.stem_cost : 0;
        const size = (place / values.carry_ref) ** 2 * share + start;
        assert.ok(Math.abs(piece.size - size) < 1e-12, `${piece.size} at ${place}, not ${size}`);
        const length_mm = place > values.flower_place ? values.spike_mm : values.stem_mm;
        assert.ok(Math.abs(piece.length_m / (0.001 * length_mm) - 1) <= 0.2 + 1e-9, `${piece.length_m} at ${place}`);
      }
    }
    assert.ok(highest > 8, `${highest}`);
  });

  test(`in a drought flowers go before leaves, and plants bloom again after it: ${preset}`, async () => {
    const m = await load();
    const species = m.createStock(valuesOf(m, preset));
    // [share of the water, s after which to look]
    const droughts = preset === 'standing' ? [[0, 1], [0, 1.5], [0.4, 4], [0.4, 8]] : [[0, 1], [0.4, 4], [0.4, 8]];
    for (const [supply, seconds] of droughts) {
      const before = { L: 0, F: 0 };
      const after = { L: 0, F: 0 };
      const again = [];
      for (let seed = 1; seed <= SEEDS; seed++) {
        const { plant, run } = lonePlant(m, species, seed);
        run(target.grownAfter);
        for (const kind of ['L', 'F']) before[kind] += living(plant, kind).length;
        run(seconds, supply);
        for (const kind of ['L', 'F']) after[kind] += living(plant, kind).length;
        run(15);
        again.push(living(plant, 'F').length);
      }
      const leaves = after.L / before.L;
      const flowers = after.F / before.F;
      const found = `${flowers} of the flowers and ${leaves} of the leaves after ${seconds} s at ${supply}`;
      assert.ok(leaves > 0 && flowers < leaves, found);
      assert.ok(Math.min(...again) > 0 && mean(again) >= 0.7 * before.F / SEEDS, `${again} flowers after ${found}`);
    }
  });

  test(`plants bloom with at least 4 leaves at other prices: ${preset}`, async () => {
    const m = await load();
    const values = valuesOf(m, preset);
    // At a much lower income or a higher rate_base no stem pays, and plants stay tufts of leaves.
    const scaled = {
      flower_cost: [0.25, 0.5, 2, 4, 8, 16], seed_store: [0.3, 0.5, 2, 4, 8], leaf_income: [0.9], rate_base: [0.3, 0.7],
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

/** Per turn the share of its water a plant gets: all of it, and now and then little or none for up to 3 s. */
function droughts(draw) {
  let [left, share] = [0, 1];
  return () => {
    if (left-- > 0) return share;
    const isDry = share === 1 && draw() < 0.1;
    share = isDry ? (draw() < 0.5 ? 0 : 0.6 * draw()) : 1;
    left = isDry ? Math.floor(18 * draw()) : 0;
    return share;
  };
}

test('water and energy balance after every step of whole lives with droughts, in both modes and at random values',
  async () => {
    const [m, engine] = [await load(), await loadEngine()];
    const draw = seededDraw(m);
    const seen = { unitsLost: 0, leafless: 0, bloomed: 0, gone: 0 };
    for (let life = 0; life < 2 * (SEEDS + RANDOM_SETS); life++) {
      const preset = life % 2 ? 'walking' : 'standing';
      const values = life < 2 * SEEDS ? valuesOf(m, preset) : randomValues(m, preset, draw);
      const species = m.createStock(values);
      const plant = engine.createPlant(species, life);
      const bed = createBed(engine, species, { widens: true });
      const shareOf = droughts(draw);
      let before = held(engine, plant);
      const turn = (share, what) => {
        const { units } = plant;
        const result = feed(engine, plant, species, bed, share);
        checkBooks(engine, plant, before, result, result.water, what);
        checkSlots(engine, plant, what);
        checkSizes(plant, what);
        before = held(engine, plant);
        seen.unitsLost += !plant.dead && plant.units < units;
        seen.leafless += !plant.dead && plant.index.leaves.length === 0;
      };
      const grown = PRESETS[preset].grownAfter * 6;
      for (let k = 0; k < 3 * grown && !plant.dead; k++) {
        turn(k < grown ? 1 : shareOf(), `life ${life} step ${k}, ${JSON.stringify(values)}`);
      }
      seen.bloomed += plant.flowers.length > 0;
      for (let k = 0; !plant.gone; k++) {
        assert.ok(k < 6 * 60, `life ${life} goes on without water: ${engine.plantString(plant)}`);
        turn(0, `life ${life} dry step ${k}`);
      }
      seen.gone++;
      assert.equal(engine.plantEnergy(plant), 0);
      assert.ok(isBare(bed), `life ${life} left shade`);
    }
    assert.ok(Object.values(seen).every((n) => n >= 10), JSON.stringify(seen));
  });

test('through droughts a resting plant does what one that must decide does, at random values', async () => {
  const [m, engine] = [await load(), await loadEngine()];
  const draw = seededDraw(m);
  let life = 0;
  const settings = () => m.createStock(randomValues(m, life++ % 2 ? 'walking' : 'standing', draw));
  const seen = compareRest(engine, draw, 40, () => {
    const shareOf = droughts(draw);
    return () => ({ shade: 0, share: shareOf() });
  }, settings);
  const shown = JSON.stringify(seen);
  assert.ok(seen.rested > 600 && seen.decided > 600 && seen.withPieces > 400 && seen.withFading > 50 &&
    seen.paidSeed > 150, shown);
  // The prices may move by 2% before a plant decides.
  assert.ok(seen.dropped + seen.paid <= 0.01 * seen.rested && seen.bestRatio < 1.03, shown);
});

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

test('the tuft makes leaves, then may end in a middle stem; stems start at its older leaves', async () => {
  const m = await load();
  const species = m.createStock({ ...m.stockDefaults(), tuft_leaves: 4 });
  const shoot = { kind: 'S', order: 0, base: [0, 0, 0], azimuth: 0, splay: 0 };
  const offer = (kind, symbol, newestRank) => species.rules[kind](symbol, { species, shoot, newestRank });
  const draw = seededDraw(m);
  const kindsOf = ({ produce }) => produce(draw).map(({ kind }) => kind);
  assert.equal(offer('A', { rank: 4, azimuth: 0 }, 3).action, 'tuft leaf');
  const tips = offer('A', { rank: 5, azimuth: 0 }, 4);
  assert.deepEqual(tips.map(({ action }) => action), ['tuft leaf', 'middle stem']);
  assert.deepEqual(tips.map(kindsOf), [['L', 'B', 'A'], ['T', 'C']]);
  const leans = Array.from({ length: 200 }, () => tips[1].produce(draw)[0].splay);
  assert.ok(Math.max(...leans) <= 0.3 && Math.min(...leans) >= 0, `${Math.max(...leans)}`);
  assert.equal(offer('B', { rank: 2, azimuth: 0 }, 5), null);
  const stem = offer('B', { rank: 2, azimuth: 0 }, 6);
  assert.deepEqual([stem.action, kindsOf(stem)], ['stem', ['[', 'S', 'T', 'C', ']']]);
});

test('a stem carries leaves without buds, then only flowers, and its tip goes on after each', async () => {
  const m = await load();
  const values = m.stockDefaults();
  const { C, P } = m.createStock(values).rules;
  const draw = seededDraw(m);
  let point = { rank: 7, place: 1, azimuth: 0.4, splay: 1.2 };
  const leans = [];
  for (let place = 1; place <= 10; place++) {
    const isFlower = place >= values.flower_place;
    const site = C(point);
    assert.equal(site.action, isFlower ? 'flower' : 'leaf', `place ${place}`);
    const [organ, tip, ...rest] = site.produce(draw);
    assert.deepEqual([organ.kind, organ.rank, rest.length], [isFlower ? 'F' : 'L', 6 + place, 0]);
    assert.deepEqual([tip.kind, tip.rank, tip.place], ['P', 7 + place, place + 1]);
    leans.push(tip.splay);
    const longer = P(tip);
    assert.equal(longer.action, 'longer stem');
    const [piece, next] = longer.produce(draw);
    assert.deepEqual([piece.kind, next.kind, next.splay], ['T', 'C', piece.splay]);
    point = next;
  }
  // It leans outward and rights itself.
  assert.ok(leans[0] === 1.2 && leans[9] < 0.4, `${leans}`);
});

test('a flower leans off its stem by the set angle and turns by the golden angle from the one below', async () => {
  const m = await load();
  const values = m.stockDefaults();
  const { C } = m.createStock(values).rules;
  const draw = seededDraw(m);
  const [lean, tilt] = [rad(values.stalk_lean_deg), rad(values.flower_tilt_deg)];
  for (const splay of [0, 0.5]) {
    const stem = { azimuth: 0.7, splay };
    // Across the stem: outward in its plane, and to the side.
    const outward = axisOf({ azimuth: 0.7, splay: splay + Math.PI / 2 });
    const side = [-Math.sin(0.7), Math.cos(0.7), 0];
    const offs = [];
    for (let place = values.flower_place; place < 60; place++) {
      for (let k = 0; k < 40; k++) {
        const [flower] = C({ rank: place, place, ...stem }).produce(draw);
        assert.ok(flower.splay <= MAX_SPLAY + 1e-12 && flower.stalk_m === 0.001 * values.stalk_mm);
        if (flower.splay > MAX_SPLAY - 1e-9) continue;
        const axis = axisOf(flower);
        offs.push(Math.acos(dot(axis, axisOf(stem))));
        const turn = Math.atan2(dot(axis, side), dot(axis, outward));
        assert.ok(Math.cos(turn - GOLDEN * place) > 1 - 1e-9, `turned by ${turn} at ${place}`);
      }
    }
    assert.ok(Math.min(...offs) >= lean - tilt - 1e-9 && Math.max(...offs) <= lean + tilt + 1e-9);
    assert.ok(Math.min(...offs) < lean - 0.9 * tilt && Math.max(...offs) > lean + 0.7 * tilt, `${Math.max(...offs)}`);
  }
});
