// Stem pieces in public/worlds/glade/engine/: where they stand and grow, what stands on them, their economy so far, and
// the shape of a flower in the light map.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  DT, L, SEEDS, FLOWER, STEM, SEEDLESS, loadEngine, addFlower, fixedSpecies, shootSymbol, createBed, isBare, setRoof,
  coverOrgan, step, feed, run, optionsOf, checkSlots, checkSizes, close, held, checkBooks, liveThrough, seededRandom,
  decidedIn, forgetRest,
} = require('./helpers/glade-engine-species.js');
const {
  makeStemmed, stemmedSettings, standsOf, centreOf, noteSheaths, checkBlades, compareRest, smoothstep,
  flowerWorthByHand, litByHand,
} = require('./helpers/glade-engine-lives.js');
const { posedLeaves, referenceLeaves } = require('./helpers/glade-leaf-records.js');

const MAIN = shootSymbol(0, [0, 0, 0], 0, 0);
const T = (length_m, azimuth, splay, size = 1) => ({ kind: 'T', length_m, thickness_m: 0.002, azimuth, splay, size });
const leafOf = (over = {}) => ({
  kind: 'L', rank: 1, size: 1, azimuth: 0, angle_offset: 0, scale: 1, sheath_m: 0.08, phase: 0, variant: 0, ...over,
});
const bloom = (over = {}) => ({
  kind: 'F', rank: 1, size: 1, azimuth: 0, splay: 0, turn: 0.3, stalk_m: 0, phase: 0, ...over,
});
/** A place where nothing grows by itself. */
const X = { kind: 'X' };

/**
 * Values with which a leaf is never dropped, as it only needs water, nor a bare stem piece, with STAYS as its own. That
 * uses nothing, which validateSpecies refuses: it holds up a stem that a test puts together by hand.
 */
const KEEPS = { photoShare: 1, upkeep: 0, recover: 0 };
const STAYS = { flows: { water: 0, upkeep: 0 } };

/** fixedSpecies of `symbols` whose places X offer what `offer` says, by default nothing. */
function placedSpecies(symbols, { values = {}, flower = {}, reproduction = SEEDLESS, stem = {},
  offer = () => null } = {}) {
  const species = addFlower(fixedSpecies(symbols, { seedWater: 0.1, ...values }), flower, reproduction);
  species.organs.stem = { ...STEM, ...stem };
  species.rules.X = offer;
  return species;
}

/** Puts `symbols` in the stead of the plant's place `n` of kind X. */
function put(engine, plant, n, symbols, cost = 1) {
  const place = plant.symbols.filter(({ kind }) => kind === 'X')[n];
  engine.buildAt(plant, [{ place, symbols, cost }]);
}

test('on a branched stem every leaf and flower stands where a separate calculation puts it, at every age',
  async () => {
    const engine = await loadEngine();
    const values = { ...KEEPS, store: 60, seedEnergy: 50, candidates: 1 };
    let [checked, growing, tilted] = [0, 0, 0];
    const points = new Float64Array(4 * engine.BLADE_POINTS);
    const end = [0, 0, 0];
    for (const seed of SEEDS) {
      const random = seededRandom(seed);
      const species = placedSpecies([MAIN, L(0.4), X, X], {
        values, flower: { opening_age: 1 + 4 * random() },
        stem: { ...STAYS, elongation_age: 0.5 + 5 * random() },
      });
      const angle = () => 2 * Math.PI * random();
      const piece = () => T(0.03 + 0.1 * random(), angle(), 1.2 * random(), 0.2 + 0.8 * random());
      const side = (...symbols) => [{ kind: '[' },
        shootSymbol(1, [0.01 * random(), 0.01 * random(), 0], angle(), random()), ...symbols, { kind: ']' }];
      const leaf = () => leafOf({ azimuth: angle(), sheath_m: random() < 0.5 ? 0 : 0.05, size: 0.5, scale: 0.7 });
      const tiltedBloom = (size) => bloom({
        size, azimuth: angle(), splay: random() * Math.PI / 2, turn: angle(), stalk_m: 0.01 + 0.05 * random(),
      });
      const plant = engine.createPlant(species, seed);
      const bed = createBed(engine, species, { mmPerModelMetre: 600 + 900 * random(), rotation: angle() });
      // A main stem of three pieces, a branch on it with a branch of its own, and a side shoot without a piece.
      const plan = [
        [1, () => [piece(), X, X, X]], [1, () => [leaf()]], [1, () => side(piece(), X, X, X)], [1, () => [leaf()]],
        [1, () => side(piece(), X, X)], [1, () => [leaf()]], [1, () => [tiltedBloom(1)]],
        [1, () => side(leaf())], [1, () => [piece(), X, X]], [1, () => [leaf()]],
        [1, () => [piece(), X]], [1, () => [tiltedBloom(0.4)]], [0, () => [tiltedBloom(1)]],
      ];
      for (let k = 0; k < 90; k++) {
        if (k % 2 === 0 && k / 2 < plan.length) {
          const [n, symbols] = plan[k / 2];
          put(engine, plant, n, symbols());
        }
        if (k === 60) bed.place = { ...bed.place, mmPerModelMetre: 1.3 * bed.place.mmPerModelMetre };
        feed(engine, plant, species, bed);
        const what = `seed ${seed} step ${k}`;
        assert.ok([...plant.leaves, ...plant.flowers].every(engine.isAlive), `${what}: an organ is lost`);
        checkBlades(engine, plant, species, bed, what);
        const wanted = standsOf(plant.symbols, plant.clock, species.organs.stem.elongation_age);
        for (const organ of [...plant.leaves, ...plant.flowers, ...plant.pieces]) {
          const got = engine.standOf(plant, species, organ);
          const { base, azimuth, splay } = wanted.get(organ);
          close(Math.hypot(...base.map((x, d) => x - got.base[d])), 0, `${what}: ${organ.kind}${organ.seq}`, 1e-6);
          assert.deepEqual([got.azimuth, got.splay], [azimuth, splay], `${what}: direction`);
          checked++;
          const isGrowing = plant.pieces.some(({ birth }) => plant.clock - birth < species.organs.stem.elongation_age);
          if (isGrowing) growing++;
          if (organ.kind !== 'F') continue;
          // The disc is level, its middle at the end of the stalk, and its first quarter towards its turn.
          engine.flowerPoints(got.base, organ, species.organs.flower, plant.clock - organ.birth, points);
          const centre = centreOf(base, organ);
          const middle = [0, 1, 2].map((d) => [0, 4, 8, 12].reduce((sum, o) => sum + points[o + d] / 4, 0));
          const off = Math.hypot(...middle.map((x, d) => x - centre[d]));
          assert.ok(off < 1e-3, `${what}: the disc lies ${1000 * off} mm off`);
          for (const o of [0, 4, 8, 12]) close(points[o + 2], centre[2], `${what}: level`, 1e-9);
          if (plant.clock > organ.birth) {
            const towards = Math.atan2(points[1] - centre[1], points[0] - centre[0]);
            close(Math.cos(towards - organ.turn), 1, `${what}: turn`, 1e-9);
          }
          engine.stalkEnd(got.base, organ, end);
          close(Math.hypot(...end.map((x, d) => x - centre[d])), 0, `${what}: end of the stalk`, 1e-9);
          if (isGrowing) tilted++;
        }
      }
      assert.match(engine.plantString(plant), /T.*\[S1 T.*\[S1 T.*T.*T/);
      assert.equal(plant.pieces.length, 5);
      assert.ok(plant.settled, `seed ${seed}: it still grows`);
      // At any other age, too.
      const early = standsOf(plant.symbols, 4, species.organs.stem.elongation_age);
      for (const organ of plant.leaves) {
        assert.deepEqual(engine.standOf(plant, species, organ, 4).base.map((x) => x.toFixed(9)),
          early.get(organ).base.map((x) => x.toFixed(9)));
      }
    }
    assert.ok(growing > 1500 && checked - growing > 1500, `${growing} of ${checked} while pieces grew`);
    assert.ok(tilted > 150, `${tilted} flowers on a growing stem`);
  });

/** The first step of a plant whose string is `symbols` after its S, where the place P offers `produced`. */
function firstOffer(engine, symbols, produced) {
  const species = placedSpecies([MAIN, L(1), ...symbols], { stem: STAYS });
  species.rules.P = () => ({ action: 'grow', produce: () => produced.map((symbol) => ({ ...symbol })) });
  species.rules.Y = () => ({ action: 'leaf', produce: () => [leafOf()] });
  const plant = engine.createPlant(species, 1);
  plant.energy = 0;
  step(engine, plant, species, createBed(engine, species));
  return engine.openProjects(plant).map(({ action }) => action);
}

test('a stem piece is refused in the middle of a shoot, and taken at its end or in a side shoot', async () => {
  const engine = await loadEngine();
  const [open, shut] = [{ kind: '[' }, { kind: ']' }];
  const S1 = shootSymbol(1, [0, 0, 0], 0, 0.2);
  const [P, Y] = [{ kind: 'P' }, { kind: 'Y' }];
  const piece = [T(0.1, 0, 0), Y];
  for (const [symbols, follows] of [
    [[P, L(1)], 'a symbol L'], [[P, X], 'a symbol X'], [[P, T(0.1, 0, 0)], 'a symbol T'],
    [[P, open, S1, L(1), shut], 'a side shoot'], [[open, S1, L(1), P, X, shut], 'a symbol X'],
  ]) {
    assert.throws(() => firstOffer(engine, symbols, piece), (error) => {
      assert.ok(error instanceof engine.SpeciesError, String(error));
      assert.equal(error.message, 'species test grass: rules.P (grow) makes a stem piece in the middle of a shoot, ' +
        `where ${follows} follows its place; put the piece in brackets, as a side shoot [ S T ... ], or the place ` +
        'last on its shoot');
      return true;
    });
  }
  const inBrackets = [open, S1, ...piece, shut];
  for (const [symbols, produced] of [
    [[P], piece], [[X, P], piece], [[P, L(1)], inBrackets], [[P, X], inBrackets],
    // At the end of a side shoot, after which the main shoot goes on.
    [[open, S1, L(1), P, shut, L(1), X], piece],
  ]) assert.ok(firstOffer(engine, symbols, produced).includes('grow for leaf'));
  // A leaf may grow in the middle, and what the build brings itself may stand before its piece.
  assert.ok(firstOffer(engine, [P, X], [leafOf()]).includes('grow'));
  assert.ok(firstOffer(engine, [P], [X, ...piece]).includes('grow for leaf'));
});

test('leaves on a stem are enclosed only by older ones on their own piece, also with no sheath', async () => {
  const engine = await loadEngine();
  const species = placedSpecies([MAIN, L(1), X], { values: KEEPS });
  const plant = engine.createPlant(species, 1);
  put(engine, plant, 0, [T(0.1, 0, 0.2), X, X, X]);
  put(engine, plant, 0, [leafOf({ sheath_m: 0.05 })]);
  put(engine, plant, 0, [leafOf({ sheath_m: 0, azimuth: 2 })]);
  put(engine, plant, 0, [T(0.1, 0, 0.2), X]);
  put(engine, plant, 0, [leafOf({ sheath_m: 0, azimuth: 3 })]);
  const below = plant.leaves[0].sheath_m;
  assert.ok(below > 0.05);
  assert.deepEqual(plant.leaves.map(({ enclosing_m }) => enclosing_m), [0, 0, 0.05, 0]);
});

const isPlace = ({ kind }) => !['S', 'L', 'F', 'T', '[', ']'].includes(kind);

/**
 * Watches the sites of a plant from step to step. The returned check throws if a place that was used up or lost comes
 * back, if a place appears that no build of this step brought, if a site of a stem piece holds a second leaf or flower,
 * a second next piece or a second branch, or if a piece ends with something living on it. Counts in `seen` the pieces
 * built and dropped, and those built on a piece that had lost its leaf or flower.
 */
function watchSites(engine, plant) {
  const gone = new Set();
  const known = new Set(plant.symbols);
  /** What each site of each piece has held: `leaf or flower`, `next piece` and `branch`. */
  const held = new Map();
  const ended = new Set();
  let places = plant.symbols.filter(isPlace);
  return (what, seen) => {
    const now = new Set(plant.symbols);
    const brought = new Set(places.filter((place) => !now.has(place) && place.project !== null)
      .flatMap(({ project }) => project.symbols).filter(isPlace).map(({ kind }) => kind));
    for (const place of places) if (!now.has(place)) gone.add(place);
    places = plant.symbols.filter(isPlace);
    for (const place of places) {
      assert.ok(!gone.has(place), `${what}: ${place.kind}${place.seq} is back`);
      assert.ok(known.has(place) || brought.has(place.kind), `${what}: ${place.kind}${place.seq} from nowhere`);
      known.add(place);
    }
    for (const organ of [...plant.leaves, ...plant.flowers, ...plant.pieces]) {
      const { below, kind } = organ;
      if (!held.has(organ)) {
        const { symbol } = kind === 'T' ? { symbol: organ.shoot } : engine.shootOf(plant, organ);
        // makeStemmed puts no leaf or flower on a side shoot itself, so each piece has these sites and no others.
        const site = kind !== 'T' ? 'leaf or flower' : below?.shoot === symbol ? 'next piece' : 'branch';
        held.set(organ, site);
        if (kind === 'T') seen.pieces++;
        if (below !== null) {
          const others = [...held].filter(([other, at]) => other !== organ && other.below === below && at === site);
          assert.deepEqual(others, [], `${what}: a second ${site} on T${below.seq}`);
          assert.equal(below.death === null || organ.death !== null, true, `${what}: ${kind} on a dropped piece`);
          if (kind === 'T' && [...ended].some((other) => other.kind !== 'T' && other.below === below)) seen.regrown++;
        }
      }
      if (organ.death === null || ended.has(organ)) continue;
      ended.add(organ);
      if (kind !== 'T' || plant.dead) continue;
      seen.piecesDropped++;
      const standing = [...plant.leaves, ...plant.flowers, ...plant.pieces]
        .filter((other) => other.death === null && chainOf(other).includes(organ));
      assert.deepEqual(standing, [], `${what}: T${organ.seq} ends with something living on it`);
      assert.ok(places.every((place) => place.below !== organ), `${what}: a place of T${organ.seq} stays`);
    }
  };
}

/** The stem pieces under an organ, from the nearest down. */
function chainOf({ below }) {
  const chain = [];
  for (let piece = below; piece !== null; piece = piece.below) chain.push(piece);
  return chain;
}

/** Throws unless the records show the leaves at both ends of the step as the reference does. */
function checkRecords(engine, plant, species, what) {
  const got = new Float32Array(16 * plant.leaves.length);
  const want = new Float32Array(16 * plant.leaves.length);
  for (const alpha of [0, 1]) {
    const count = referenceLeaves(engine, plant, species, alpha, 3, want, 0);
    assert.equal(posedLeaves(engine, plant, species, alpha, 3, got, 0), count, what);
    for (let i = 0; i < 16 * count; i++) {
      close(got[i], want[i], `${what}, alpha ${alpha}: slot ${i % 16} of leaf ${i >> 4}`,
        4e-7 * Math.max(1, Math.abs(want[i])));
    }
  }
}

test('whole lives of plants that grow stems keep books, slots, light map and records, and use no site twice',
  async () => {
    const engine = await loadEngine();
    const random = seededRandom(21);
    const seen = {
      pieces: 0, onStems: 0, flowersOnStems: 0, dropped: 0, piecesDropped: 0, bareShoots: 0, stemForLeaf: 0,
      stemForFlower: 0, regrown: 0, stemWater: 0,
    };
    for (let life = 0; life < 24; life++) {
      const species = stemmedSettings(random);
      assert.ok(species.organs.stem.flows.water > 0);
      // Other shapes and prices for the same plant: what stands moves, and what is paid keeps its cost.
      const { flower, leaf, stem } = species.organs;
      const wider = { ...leaf, reference: { ...leaf.reference, area_factor: 1.3 * leaf.reference.area_factor } };
      const other = { ...species, organs: { leaf: wider, flower: { ...flower, radius_m: 1.5 * flower.radius_m },
        stem: { ...stem, cost: 2 * stem.cost, elongation_age: 1.5 * stem.elongation_age } } };
      const plant = engine.createPlant(species, life);
      const bed = createBed(engine, species,
        { widens: true, rotation: 7 * random(), mmPerModelMetre: 700 + 600 * random() });
      const checkSites = watchSites(engine, plant);
      let now = species;
      let i = 0;
      const steps = (function* steps() {
        for (let k = 0; k < 60; k++) {
          now = k % 20 < 10 ? species : other;
          yield feed(engine, plant, now, bed);
        }
        now = species;
        // Nights, in which leaves are dropped.
        for (let k = 0; k < 60; k++) {
          if (k % 20 === 10) setRoof(engine, bed, true);
          yield feed(engine, plant, species, bed);
          if (k % 20 === 13) setRoof(engine, bed, false);
        }
        yield* liveThrough(engine, plant, species, bed);
        for (let k = 0; k < 1000 && !plant.gone; k++) yield feed(engine, plant, species, bed, 0);
      })();
      let before = held(engine, plant);
      let dark = false;
      for (const result of steps) {
        const what = `life ${life} step ${i++}`;
        dark = i > 60 && i <= 120 && (i - 61) % 20 >= 10 && (i - 61) % 20 <= 13;
        checkBooks(engine, plant, before, result, result.water, what);
        checkSlots(engine, plant, what);
        checkSites(what, seen);
        noteSheaths(plant);
        if (i % 3 === 0) checkRecords(engine, plant, now, what);
        if (!plant.dead && !dark && (plant.pieces.length < 40 || i % 5 === 0)) {
          seen.onStems += checkBlades(engine, plant, now, bed, what);
        }
        if (plant.dead && !dark) assert.ok(isBare(bed), `${what}: the dead plant shades`);
        checkSizes(plant, what);
        if (result.waterUsed > 0 && plant.index.stemSize > 0) seen.stemWater++;
        seen.flowersOnStems += plant.flowers.some(({ below, death }) => below !== null && death === null);
        seen.dropped += [...plant.leaves, ...plant.flowers].some(({ dropped, below }) =>
          dropped === engine.JUST_DROPPED && below !== null);
        seen.bareShoots += plant.shoots.some(({ leaves, flowers, pieces }) =>
          pieces.length > 0 && leaves.length + flowers.length === 0);
        for (const { serves: { kind } } of plant.index.stemProjects) {
          seen[kind === 'L' ? 'stemForLeaf' : 'stemForFlower']++;
        }
        before = held(engine, plant);
      }
      assert.ok(plant.gone, `life ${life} should have ended`);
      assert.equal(engine.plantEnergy(plant), 0);
      assert.equal(engine.plantString(plant), '');
      assert.equal(plant.freeSlots.length, checkSlots(engine, plant, `life ${life}`), 'every slot is free');
      assert.ok(isBare(bed), `life ${life} left shade`);
    }
    assert.ok(Object.values(seen).every((n) => n > 20), JSON.stringify(seen));
  });

test('a flower shades by its drawn disc, and the leaf below catches less by the Beer law', async () => {
  const engine = await loadEngine();
  const species = placedSpecies([MAIN, L(1), T(0.4, 0, 0), X],
    { values: KEEPS, stem: STAYS });
  for (const [size, mm] of [[1, 1000], [0.5, 1400], [0.3, 700]]) {
    const plant = engine.createPlant(species, 3);
    const bed = createBed(engine, species, { mmPerModelMetre: mm, rotation: 1 });
    run(engine, plant, species, bed, 3);
    engine.refreshLight(plant, species, bed);
    const leaf = plant.leaves[0].slot * engine.BLADE_STRIDE;
    const alone = [...plant.blades.subarray(leaf, leaf + 8)];
    // A side shoot carries it over the leaf.
    const middle = alone[1];
    const column = Math.floor(middle / 25);
    const [px, py] = [(column % bed.map.nx + 0.5) * 25 - 500, (Math.floor(column / bed.map.nx) + 0.5) * 25 - 500];
    const base = [(px * Math.cos(1) + py * Math.sin(1)) / mm, (py * Math.cos(1) - px * Math.sin(1)) / mm, 0];
    const free = engine.caughtArea(bed.map, plant.blades, leaf, true);
    put(engine, plant, 0, [{ kind: '[' }, shootSymbol(1, base, 0, 0), bloom({ size }), { kind: ']' }]);
    const radius = FLOWER.radius_m * Math.sqrt(size) * mm;
    for (let k = 0; k < 12; k++) {
      engine.refreshLight(plant, species, bed);
      const at = plant.flowers[0].slot * engine.BLADE_STRIDE;
      const open = smoothstep((plant.clock - plant.flowers[0].birth) / FLOWER.opening_age);
      const area = Math.PI * (radius * open) ** 2;
      close(engine.bladeArea(plant.blades, at) / 100, area, `area of size ${size}`, 0.01 * area + 0.02);
      assert.ok([...plant.blades.subarray(leaf, leaf + 8)].every((n, i) => n === alone[i]));
      // Per point of the leaf, the discs of the flower in its column lie above it.
      const cells = [0, 1, 2, 3].map((i) => Math.floor(plant.blades[at + i] / 25));
      const expected = [0, 1, 2, 3].reduce((sum, i) => {
        const above = cells.filter((c) => c === Math.floor(alone[i] / 25)).length * (area / 4);
        return sum + (alone[4 + i] / 100) * Math.exp(-above / 625);
      }, 0);
      const caught = engine.caughtArea(bed.map, plant.blades, leaf, true);
      close(caught, expected, 'light of the leaf', 1e-3 * expected);
      if (open === 1) assert.ok(caught < 0.95 * free, `it takes ${1 - caught / free}`);
      feed(engine, plant, species, bed);
    }
  }
});

/**
 * A stem with a full-grown leaf low on it and a place at its top. `over` is the base of a side shoot whose flower lies
 * above the middle of the leaf, `beside` that of one on the other side.
 */
const [OVER, BESIDE] = [[0.045, 0, 0], [-0.09, 0, 0]];
const LOW_LEAF = [MAIN, L(1), T(0.4, 0, 0), X];
function sowLowLeaf(engine, options) {
  const species = placedSpecies(LOW_LEAF, {
    ...options, stem: STAYS, values: { ...KEEPS, ...options.values },
  });
  const { produce } = species.axiom();
  species.axiom = () => ({
    action: 'fixed', produce: (draw) => produce(draw).map((s) => (s.kind === 'L' ? leafOf() : s)),
  });
  return { species, plant: engine.createPlant(species, 1), bed: createBed(engine, species) };
}
const flowerShoot = (base) => [{ kind: '[' }, shootSymbol(1, base, 0, 0), bloom(), { kind: ']' }];

test('a flower option over the best leaf of its plant returns less than the same beside it, by the light it takes',
  async () => {
    const engine = await loadEngine();
    const [{ species, plant, bed }, other] = [OVER, BESIDE].map((base) => {
      const sown = sowLowLeaf(engine, { offer: () => ({ action: 'flower', produce: () => flowerShoot(base) }) });
      for (let k = 0; k < 15; k++) {
        // Its last income says that energy is plentiful, or the flower would not be worth paying anyhow and what it
        // takes not be asked. There is next to none to pay with.
        Object.assign(sown.plant, { energy: 0, income: k < 14 ? 0 : 100 });
        feed(engine, sown.plant, sown.species, sown.bed);
      }
      return sown;
    });
    const [[over], [beside]] = [plant, other.plant].map((each) => engine.openProjects(each));
    assert.ok(beside.ratio > 1, `${beside.ratio}`);
    assert.ok(over.light < -0.1 && beside.light === 0, `${over.light} and ${beside.light}`);
    const { energy } = plant.prices;
    const later = (1 + energy.interest) ** -species.phyllochron_s / energy.interest;
    close(beside.ratio - over.ratio, (1.225 * -over.light * later) / over.cost, 'the income the leaf would lose');
    // What it says is what the leaf loses once the flower is open.
    const leaf = plant.leaves[0].slot * engine.BLADE_STRIDE;
    const [option] = optionsOf(plant.symbols.find(({ kind }) => kind === 'X'));
    const before = engine.caughtArea(bed.map, plant.blades, leaf, true);
    engine.enterBlade(bed.map, plant.blades, option.slot * engine.BLADE_STRIDE, 1);
    close((before - engine.caughtArea(bed.map, plant.blades, leaf, true)) / engine.fullLeafArea(1000, 1), -over.light,
      'light taken', 1e-9);
  });

test('of the placements a flower draws the one that adds the most light is kept', async () => {
  const engine = await loadEngine();
  let draws = 0;
  const { species, plant, bed } = sowLowLeaf(engine, {
    values: { candidates: 4 },
    offer: () => ({ action: 'flower', produce: () => flowerShoot(draws++ === 2 ? BESIDE : OVER) }),
  });
  species.rules.X = ((offer) => (symbol) => (plant.clock < 4 ? null : offer(symbol)))(species.rules.X);
  run(engine, plant, species, bed, 2);
  feed(engine, plant, { ...species }, bed);
  assert.equal(draws, 4);
  assert.equal(plant.symbols.find(({ kind }) => kind === 'X').project.shoot.base, BESIDE);
});

test('a flower is dropped for the light its own leaves regain', async () => {
  const engine = await loadEngine();
  const drops = [OVER, BESIDE].map((base) => {
    const { species, plant, bed } = sowLowLeaf(engine,
      { values: { recover: 0.5 }, flower: { flows: { water: 0.004, upkeep: 0 } } });
    put(engine, plant, 0, [{ kind: '[' }, shootSymbol(1, base, 0, 0), bloom(), X, { kind: ']' }], FLOWER.cost);
    // The flower is the oldest on its shoot, and a small leaf keeps it from being the last.
    put(engine, plant, 0, [leafOf({ size: 0.1, scale: 0.3, azimuth: Math.PI })]);
    plant.energy = 10;
    run(engine, plant, species, bed, 3);
    plant.energy = 2;
    const { leaf } = species.organs;
    const greedy = { ...species, organs: { ...species.organs,
      leaf: { ...leaf, flows: { ...leaf.flows, income: 20 } } } };
    return feed(engine, plant, greedy, bed).drops;
  });
  assert.deepEqual(drops, [1, 0]);
});

test('a leaf that will rise out of the shade is kept, one that will not is dropped', async () => {
  const engine = await loadEngine();
  const drops = [0.6, 0.1].map((length) => {
    const species = placedSpecies([MAIN, T(length, 0, 0), X, X],
      { stem: { elongation_age: 200 }, values: { recover: 0.5 } });
    // A plant starts with a leaf; this one stands on the piece.
    species.axiom = () => ({
      action: 'fixed', produce: () => [MAIN, T(length, 0, 0), leafOf(), leafOf({ azimuth: 2 })],
    });
    species.seedling.leaf_area = 2;
    const plant = engine.createPlant(species, 1);
    const bed = createBed(engine, species);
    // Shade from 450 mm up, which no leaf on the short stem will pass.
    const cover = new Int32Array(engine.BLADE_STRIDE);
    for (let column = 0; column < 1600; column += 4) {
      for (let i = 0; i < 4; i++) {
        cover[i] = (column + i) * 25 + 1 + 15;
        cover[4 + i] = 62500 * 8;
      }
      engine.enterBlade(bed.map, cover, 0, 1);
    }
    for (const leaf of plant.leaves) leaf.birth = -5;
    for (let k = 0; k < 5; k++) feed(engine, plant, species, bed);
    return plant.leaves.filter(({ dropped }) => dropped !== engine.NOT_DROPPED).length;
  });
  // Neither is held as the last of its shoot, as that has a stem piece.
  assert.deepEqual(drops, [0, 2]);
});

test('a seedling with stem pieces holds what its parent paid, and pays their upkeep', async () => {
  const engine = await loadEngine();
  const species = placedSpecies([MAIN, T(0.1, 0, 0.1, 0.5), L(1), T(0.1, 0, 0.1, 0.3)]);
  // A leaf, a root unit and 0.8 of a piece.
  close(engine.bodyWorth(species), 1 + 1 + 0.8 * 0.5, 'body');
  const plant = engine.createPlant(species, 1, 5);
  close(plant.energy, 5 - 2.4, 'store');
  close(engine.plantEnergy(plant), 5, 'all of what was paid');
  const result = feed(engine, plant, species, createBed(engine, species));
  close(result.energyUsed, (0.07 + 0.8 * 0.01) * DT, 'upkeep');
  close(result.waterUsed, (0.0075 * 0.4 + 0.8 * 0.001) * DT, 'water, none for photosynthesis yet');
  species.seedling.stem_size = 0.5;
  assert.throws(() => engine.createPlant(species, 1), /seedling\.stem_size is 0\.5, but the axiom produced T symbols/);
  delete species.seedling.stem_size;
  assert.throws(() => engine.createPlant(species, 1), /seedling\.stem_size is 0, but/);
});

test('a seed paid before stem pieces became dearer gives a seedling that holds just what was paid', async () => {
  const engine = await loadEngine();
  const species = engine.validateSpecies(placedSpecies([MAIN, L(1), T(0.1, 0, 0), X],
    { values: { seedEnergy: 1 }, reproduction: { seed_rate: 1 } }));
  const parent = engine.createPlant(species, 1);
  put(engine, parent, 0, [bloom()], FLOWER.cost);
  parent.energy = 10;
  run(engine, parent, species, createBed(engine, species), 7);
  assert.ok(engine.hasRipeSeed(parent));
  const paid = engine.releaseSeed(parent);
  close(paid, 1 + 1 + 1 + STEM.cost, 'price at the old cost');
  const dear = { ...species, organs: { ...species.organs, stem: { ...species.organs.stem, cost: 3 } } };
  const plant = engine.createPlant(dear, 2, paid);
  assert.equal(plant.energy, 0);
  close(plant.pieces[0].cost, paid - 2, 'the piece is worth what is left');
  close(engine.plantEnergy(plant), paid, 'all of what was paid');
  const before = held(engine, plant);
  const bed = createBed(engine, dear);
  const result = feed(engine, plant, dear, bed);
  checkBooks(engine, plant, before, result, result.water, 'first step');
  assert.ok(!plant.dead);
  assert.throws(() => engine.createPlant(dear, 2, 1.9), /paid is 1.9; a seedling of test grass needs at least 2/);
});

test('stem pieces fade once their plant is dead, and it is gone only without them and what stood on them', async () => {
  const engine = await loadEngine();
  // The leaf fades longer than the stem in one case and shorter in the other.
  for (const [fade, stemFade] of [[1.4, 0.4], [0.4, 1.4]]) {
    const species = placedSpecies([MAIN, T(0.1, 0, 0), L(1), { kind: '[' }, shootSymbol(1, [0, 0, 0], 0, 0.2),
      T(0.1, 0, 0), X, { kind: ']' }], { values: { fade, recover: 0 }, stem: { fade_s: stemFade } });
    const plant = engine.createPlant(engine.validateSpecies(species), 1);
    const bed = createBed(engine, species);
    Object.assign(plant, { water: 0, energy: 1 });
    for (const organ of [...plant.leaves, ...plant.pieces]) organ.health = 0.01;
    const before = held(engine, plant);
    const result = step(engine, plant, species, bed);
    assert.ok(plant.dead);
    checkBooks(engine, plant, before, result, 0, 'death');
    assert.equal(engine.plantEnergy(plant), 0);
    assert.equal(engine.plantString(plant), 'S0 T L1 [S1 T]');
    const died = plant.time;
    const strings = new Set();
    while (!plant.gone) {
      assert.ok(plant.time - died < 3, 'it stays');
      step(engine, plant, species, bed);
      strings.add(engine.plantString(plant));
    }
    // Removed at the start of the first step after the last has faded.
    close(plant.time - died, 1.4 + DT, `fades ${fade} and ${stemFade}`, DT);
    assert.deepEqual([...strings], fade > stemFade ? ['S0 T L1 [S1 T]', 'S0 T L1', ''] :
      ['S0 T L1 [S1 T]', 'S0 T [S1 T]', '']);
    assert.ok(isBare(bed));
  }
});

test('a shoot of stem pieces alone keeps its places while leaves elsewhere die, and its rules see rank 0', async () => {
  const engine = await loadEngine();
  const told = [];
  const species = placedSpecies([MAIN, L(1), L(1), { kind: '[' }, shootSymbol(1, [0, 0, 0], 0, 0.2), T(0.1, 0, 0), X,
    { kind: ']' }], { values: { recover: 0 }, stem: STAYS, offer: (_, { newestRank }) => {
    told.push(newestRank);
    return { action: 'leaf', produce: () => [leafOf({ rank: 1 }), X] };
  } });
  const plant = engine.createPlant(species, 1);
  const bed = createBed(engine, species);
  plant.energy = 0;
  feed(engine, plant, species, bed);
  assert.deepEqual(told, [0]);
  plant.water = 0;
  plant.leaves[0].health = 0.01;
  assert.equal(step(engine, plant, species, bed).deaths, 1);
  assert.match(engine.plantString(plant), /\[S1 T X\]/);
  for (let k = 0; k < 40 && plant.leaves.length < 3; k++) feed(engine, plant, species, bed);
  assert.match(engine.plantString(plant), /\[S1 T L1( L1)* X\]/);
});

test('a place on a stem that refused is asked again when the last leaf of its shoot has faded', async () => {
  const engine = await loadEngine();
  const told = [];
  const species = placedSpecies([MAIN, T(0.1, 0, 0), L(1), X, { kind: '[' }, shootSymbol(1, [0, 0, 0], 0, 0.2), L(1),
    { kind: ']' }], { values: { recover: 0 }, stem: STAYS, offer: (_, { newestRank }) => {
    told.push(newestRank);
    return newestRank === 0 ? { action: 'leaf', produce: () => [leafOf()] } : null;
  } });
  const plant = engine.createPlant(species, 1);
  const bed = createBed(engine, species);
  const [leaf] = plant.leaves;
  feed(engine, plant, species, bed);
  leaf.health = 0.01;
  plant.water = 0;
  assert.equal(step(engine, plant, species, bed).deaths, 1);
  for (let k = 0; plant.leaves.includes(leaf); k++) {
    assert.ok(k < 40 && told.every((rank) => rank === 1), `asked with ${told}, step ${k}`);
    feed(engine, plant, species, bed);
  }
  assert.equal(told.at(-1), 0);
  assert.ok(engine.openProjects(plant).some(({ action }) => action === 'leaf'));
});

const PIECE = T(0.1, 1, 0.4, 0.5);
const smallLeaf = (over = {}) => leafOf({ size: 0.5, scale: 0.7, sheath_m: 0, ...over });
const offerLeaf = { action: 'leaf', produce: () => [smallLeaf()] };
const offerFlower = { action: 'flower', produce: () => [bloom({ size: 0.8 })] };
/** A species whose place X offers a stem piece with a place Y on it, which offers `builds`. */
function stemSpecies(builds, options = {}, produce = () => [PIECE, { kind: 'Y' }]) {
  const species = placedSpecies([MAIN, L(1), X], { ...options, offer: () => ({ action: 'stem', produce }) });
  species.rules.Y = () => builds;
  return species;
}

/** The prices as functions of a delay: what one per s for ever is worth now, in energy and in water. */
const worthAt = ({ energy, water }) => [energy, water].map(({ value, interest }) =>
  (delay) => (value / interest) * (1 + interest) ** -delay);
/** By hand: what the leaf and the flower on the piece are worth if they can be paid from `delay` on. */
const leafWorth = (species, prices, light, size, delay) => {
  const [energy, water] = worthAt(prices).map((at) => at(delay + 3 * species.phyllochron_s));
  const { flows } = species.organs.leaf;
  return Math.max(0, energy * flows.income * light - water * flows.photoWater * size) -
    energy * flows.upkeep * size - water * flows.water * size;
};
const bloomWorth = (species, prices, light, lit, size, delay) =>
  flowerWorthByHand(species, prices, { lit, taken: -light, size, delay: delay + species.phyllochron_s });

test('a stem option returns what its leaf or flower is worth, less what the piece uses, for the price of both',
  async () => {
    const engine = await loadEngine();
    let [checked, partly] = [0, 0];
    const best = new Set();
    // In want of energy, and with so much of it that the flower is worth paying.
    const want = [0, 0, 0.1, 0.02];
    for (const [flowerCost, income, stores] of [[30, 6, want], [0.3, 6, want], [4, 0.7, [12]]]) {
      for (const [water, upkeep] of [[0, 0], [0, 0.01], [0.004, 0], [0.002, 0.05]]) {
        const species = stemSpecies([offerLeaf, offerFlower], { values: { income },
          flower: { cost: flowerCost }, stem: { flows: { water, upkeep }, cost: 2 } });
        const plant = engine.createPlant(species, 1);
        const bed = createBed(engine, species);
        for (let k = 0; k < 12 && plant.pieces.length === 0; k++) {
          const paid = new Map(engine.openProjects(plant).map((shown) => [shown.action, shown.paid]));
          plant.energy = stores[k % stores.length];
          feed(engine, plant, species, bed);
          const { energy } = plant.prices;
          const litFlower = () => litByHand(engine, bed, plant,
            plant.index.stemProjects.find(({ serves }) => serves.kind === 'F').slot);
          for (const { action, cost, ratio, light } of engine.openProjects(plant)) {
            if (!action.startsWith('stem')) continue;
            assert.equal(cost, 1);
            const left = 1 - (paid.get(action) ?? 0);
            const built = left * species.phyllochron_s;
            const [organ, price] = action === 'stem for leaf' ? [leafWorth(species, plant.prices, light, 0.5, built),
              0.5] : [bloomWorth(species, plant.prices, light, litFlower(), 0.8, built), 0.8 * flowerCost];
            const [perEnergy, perWater] = worthAt(plant.prices).map((at) => at(built));
            const used = 0.5 * (upkeep * perEnergy + water * perWater);
            close(ratio, (organ - used) / ((left + price) * energy.value), `${action} at step ${k}`, 1e-9);
            checked++;
            if (left < 1) partly++;
            if (ratio > 1) best.add(action);
          }
          checkBlades(engine, plant, species, bed, `step ${k}`);
        }
      }
    }
    assert.ok(checked >= 36 && partly > 5 && best.size === 2, `${checked}, ${partly}, ${[...best]}`);
  });

test('a stem option follows the costs of piece and organ until it is paid, and nothing imagined is built', async () => {
  const engine = await loadEngine();
  const species = stemSpecies([offerLeaf, offerFlower]);
  const plant = engine.createPlant(species, 1);
  const bed = createBed(engine, species);
  const at = (organs) => {
    plant.energy = 0;
    feed(engine, plant, { ...species, organs: { ...species.organs, ...organs } }, bed);
    return Object.fromEntries(engine.openProjects(plant).map(({ action, cost, ratio }) => [action, { cost, ratio }]));
  };
  at({});
  for (const cost of [4, 8]) {
    const flower = { ...FLOWER, cost };
    const { ratio } = at({ flower })['stem for flower'];
    const { prices, index: { stemProjects } } = plant;
    const { slot } = stemProjects.find(({ serves }) => serves.kind === 'F');
    const light = plant.values[slot * engine.VALUE_STRIDE + engine.LIGHT];
    const priced = { ...species, organs: { ...species.organs, flower } };
    const worth = bloomWorth(priced, prices, -light, litByHand(engine, bed, plant, slot), 0.8, species.phyllochron_s);
    const [perEnergy, perWater] = worthAt(prices).map((worthFrom) => worthFrom(species.phyllochron_s));
    const used = 0.5 * (STEM.flows.upkeep * perEnergy + STEM.flows.water * perWater);
    close(ratio, (worth - used) / ((0.5 * STEM.cost + 0.8 * cost) * prices.energy.value), `flower cost ${cost}`, 1e-9);
  }
  assert.equal(at({ stem: { ...STEM, cost: 2 } })['stem for leaf'].cost, 1);
  assert.throws(() => step(engine, plant, { ...species, organs: { leaf: species.organs.leaf } }, bed),
    /organs\.(stem|flower) is missing/);
  const slots = plant.freeSlots.length;
  plant.energy = 20;
  while (plant.pieces.length === 0) feed(engine, plant, species, bed);
  assert.equal(engine.plantString(plant), 'S0 L1 T Y');
  assert.equal(plant.freeSlots.length, slots + 2, 'both options are gone');
  checkSlots(engine, plant, 'built');
});

test('a stem piece is offered once for each build of its place, whichever is listed first', async () => {
  const engine = await loadEngine();
  const sized = (size) => ({ action: `bloom ${size}`, produce: () => [bloom({ size })] });
  const lives = [[0.05, 1], [1, 0.05]].map((sizes) => {
    const species = stemSpecies(sizes.map(sized), { stem: { cost: 2 } },
      () => [T(0.1, 0, 0), { kind: 'Y' }]);
    const plant = engine.createPlant(species, 1);
    const bed = createBed(engine, species);
    feed(engine, plant, species, bed);
    const offered = engine.openProjects(plant).filter(({ action }) => action.startsWith('stem'))
      .sort((a, b) => a.action.localeCompare(b.action));
    run(engine, plant, species, bed, 40);
    return { offered, pieces: plant.pieces.length, flowers: plant.flowers.map(({ size }) => size) };
  });
  assert.deepEqual(lives[0].offered.map(({ action }) => action), ['stem for bloom 0.05', 'stem for bloom 1']);
  assert.deepEqual(lives[1].offered, lives[0].offered);
  for (const { pieces, flowers } of lives) assert.deepEqual([pieces, flowers], [1, [1]]);
});

test('on stems no leaf is dropped before it has had a blade with an area, and a young plant survives', async () => {
  const engine = await loadEngine();
  for (const phyllochron of [0.16, 2]) {
    let dropped = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const species = makeStemmed({ phyllochron, recover: 0.3, income: 3, seedWater: 0.1 });
      const plant = engine.createPlant(species, seed);
      const bed = createBed(engine, species);
      const seen = new Set();
      for (let k = 0; k < 60 && !plant.dead; k++) {
        engine.refreshLight(plant, species, bed);
        for (const leaf of plant.leaves) {
          const at = leaf.slot * engine.BLADE_STRIDE;
          if (leaf.death === null && engine.bladeArea(plant.blades, at) > 0) seen.add(leaf);
        }
        feed(engine, plant, species, bed);
        for (const leaf of plant.leaves) {
          if (leaf.dropped !== engine.JUST_DROPPED) continue;
          assert.ok(seen.has(leaf), `${phyllochron} s, seed ${seed} step ${k}: L${leaf.seq} dropped unseen`);
          dropped++;
        }
      }
      const young = placedSpecies([MAIN, T(0.05, 0, 0, 0.5), L(0.5), { kind: 'A', rank: 2 }],
        { values: { phyllochron } });
      const seedling = engine.createPlant(young, seed);
      const ground = createBed(engine, young);
      for (let k = 0; k < 3; k++) feed(engine, seedling, young, ground);
      assert.ok(!seedling.dead, `${phyllochron} s, seed ${seed}: the seedling died`);
    }
    // At the slow phyllochron no blade is worth dropping this early.
    assert.ok(phyllochron === 2 || dropped > 0, 'nothing was dropped');
  }
});

test('a stem piece on which nothing could grow but further pieces is not offered', async () => {
  const engine = await loadEngine();
  const further = { action: 'further', produce: () => [PIECE, { kind: 'Y' }] };
  const cases = [[null, undefined], [further, undefined], [offerLeaf, () => [PIECE]],
    // This place stands on the parent shoot, not on the piece.
    [offerLeaf, () => [{ kind: '[' }, shootSymbol(1, [0, 0, 0], 0, 0), PIECE, { kind: ']' }, { kind: 'Y' }]]];
  for (const [builds, produce] of cases) {
    const species = stemSpecies(builds, {}, produce);
    const plant = engine.createPlant(species, 1);
    run(engine, plant, species, createBed(engine, species), 5);
    assert.deepEqual(engine.openProjects(plant).map(({ action }) => action), ['root']);
    assert.equal(engine.plantString(plant), 'S0 L1 X');
  }
});

test('the places of an imagined piece are told the shoot and rank they would have', async () => {
  const engine = await loadEngine();
  for (const [side, order, rank] of [[false, 0, 1], [true, 1, 0]]) {
    const told = [];
    const species = stemSpecies(null, { values: { candidates: 1 } }, () => (side ? [{ kind: '[' },
      shootSymbol(1, [0, 0, 0], 0, 0), PIECE, { kind: 'Y' }, { kind: ']' }] : [PIECE, { kind: 'Y' }]));
    species.rules.Y = (_, ctx) => {
      told.push([ctx.shoot.order, ctx.newestRank]);
      return null;
    };
    feed(engine, engine.createPlant(species, 1), species, createBed(engine, species));
    assert.deepEqual(told, [[order, rank]]);
  }
});

/** The share of plants that choose a first stem piece turned away from a dense neighbour at +x, over many seeds. */
function shareTurnedOpen(engine, candidates, seeds) {
  const species = stemSpecies(null, { values: { candidates, income: 6, seedEnergy: 10 } });
  species.rules.X = () => ({ action: 'stem', produce: (draw) =>
    [T(0.15, 2 * Math.PI * draw(), 0.8, 0.5), { kind: 'Y' }] });
  species.rules.Y = () => ({ action: 'leaf', produce: (draw) => [smallLeaf({ azimuth: 2 * Math.PI * draw() })] });
  let open = 0;
  for (let seed = 1; seed <= seeds; seed++) {
    const plant = engine.createPlant(species, seed);
    const bed = createBed(engine, species);
    const cover = new Int32Array(engine.BLADE_STRIDE);
    for (let column = 0; column < 1600; column++) {
      if (column % 40 < 22) continue;
      cover.fill(column * 25 + 1 + 20, 0, 4);
      cover[4] = 62500 * 3;
      engine.enterBlade(bed.map, cover, 0, 1);
    }
    // One towards the shade alone may never pay, so what it chooses counts, not what it builds.
    plant.energy = 0;
    feed(engine, plant, species, bed);
    const [{ builds }] = plant.index.stemProjects;
    if (Math.cos(builds.azimuth) < 0) open++;
    run(engine, plant, species, bed, 2);
    assert.ok(plant.pieces.length === 0 || plant.pieces[0].azimuth === builds.azimuth, 'it builds another');
  }
  return open / seeds;
}

test('beside a dense neighbour the first stem piece turns to the open side, unless it draws one direction only',
  async () => {
    const engine = await loadEngine();
    const [chosen, drawn] = [shareTurnedOpen(engine, 3, 400), shareTurnedOpen(engine, 1, 400)];
    // By chance 0.5 with a deviation of 0.025.
    assert.ok(chosen > 0.7, `${chosen} turn to the open side`);
    assert.ok(Math.abs(drawn - 0.5) < 0.075, `${drawn} do with one candidate`);
  });

/** A plant with a leaf and a bare piece put on it, whose place offers `builds`. */
function barePiece(engine, builds, options) {
  const species = stemSpecies(builds, options);
  const plant = engine.createPlant(species, 1);
  put(engine, plant, 0, [PIECE, { kind: 'Y' }], species.organs.stem.cost * 0.5);
  return { species, plant, bed: createBed(engine, species) };
}

test('a bare piece is kept by the best that could grow on it less what it uses, against what comes back', async () => {
  const engine = await loadEngine();
  let [kept, dropped, closest] = [0, 0, Infinity];
  for (const [cost, water] of [[0.5, 0], [2, 0.01], [8, 0.03]]) {
    for (let upkeep = 0.02; upkeep < 1.5; upkeep *= 1.04) {
      const { species, plant, bed } = barePiece(engine, [offerLeaf, offerFlower],
        { values: { recover: 0.5, income: 0.9 }, flower: { cost }, stem: { flows: { water, upkeep }, cost: 2 } });
      plant.energy = 10;
      const { drops } = feed(engine, plant, species, bed);
      const { prices } = plant;
      const energy = prices.energy.value;
      // Asked anew of a plant that keeps its piece, as the options of a dropped one are gone.
      const other = barePiece(engine, [offerLeaf, offerFlower],
        { values: { recover: 0, income: 0.9 }, flower: { cost }, stem: { ...STAYS, cost: 2 } });
      other.plant.energy = 0;
      feed(engine, other.plant, other.species, other.bed);
      const [leaf, flower] = engine.openProjects(other.plant).map(({ light }) => light);
      const lit = litByHand(engine, other.bed, other.plant, other.plant.index.flowerProjects[0].slot);
      const best = Math.max(0,
        leafWorth(species, prices, leaf, 0.5, 0) - 0.5 * energy,
        bloomWorth(species, prices, flower, lit, 0.8, 0) - 0.8 * cost * energy);
      const [perEnergy, perWater] = worthAt(prices).map((at) => at(0));
      const keeping = best - 0.5 * (upkeep * perEnergy + water * perWater);
      const back = 0.5 * energy;
      assert.equal(drops, keeping < back ? 1 : 0, `cost ${cost} upkeep ${upkeep}: ${keeping} against ${back}`);
      if (drops) dropped++;
      else kept++;
      closest = Math.min(closest, Math.abs(keeping - back));
    }
  }
  assert.ok(kept > 20 && dropped > 20 && closest < 0.02, `${kept} kept, ${dropped} dropped, closest ${closest}`);
});

test('of two bare pieces the second is kept although a flower was begun on the first, which goes with it', async () => {
  const engine = await loadEngine();
  const side = [{ kind: '[' }, shootSymbol(1, [0, 0, 0], 0, 0.2), X, { kind: ']' }];
  const species = placedSpecies([MAIN, L(1), ...side, ...side], {
    values: { recover: 0 }, reproduction: {}, stem: { ...STAYS, cost: 2 },
  });
  species.rules.Y = () => offerFlower;
  const plant = engine.createPlant(species, 1);
  const bed = createBed(engine, species);
  // The first is so large that it costs more than any flower on it is worth.
  for (const size of [40, 0.5]) put(engine, plant, 0, [{ ...PIECE, size }, { kind: 'Y' }], 1);
  plant.energy = 15;
  feed(engine, plant, species, bed);
  const [first, second] = plant.index.flowerProjects;
  plant.values[first.slot * engine.VALUE_STRIDE + engine.PAID] = 1;
  plant.values[second.slot * engine.VALUE_STRIDE + engine.PAID] = 0;
  const [large, small] = plant.pieces;
  const used = { water: 0, upkeep: 0.05 };
  // From now on a piece costs to keep and gives back half of its cost of 1.
  const costly = {
    ...species, organs: { ...species.organs, stem: { ...species.organs.stem, flows: used } },
    decisions: { ...species.decisions, recover_share: 0.5 },
  };
  plant.energy = 15;
  forgetRest(plant);
  assert.equal(feed(engine, plant, costly, bed).drops, 1);
  assert.deepEqual([large.death, small.death], [plant.time, null]);

  const { usual } = plant;
  const slot = plant.index.flowerProjects[0].slot;
  assert.equal(engine.takenLight(species, bed, plant.blades, slot * engine.BLADE_STRIDE), 0);
  const lit = litByHand(engine, bed, plant, slot);
  const [perEnergy] = worthAt(usual).map((at) => at(0));
  const keeping = (need) => flowerWorthByHand(costly, usual, { need, lit, size: 0.8, delay: species.phyllochron_s }) -
    0.8 * FLOWER.cost * usual.energy.value - 0.5 * used.upkeep * perEnergy;
  const back = 0.5 * 1;
  assert.ok(keeping(1) > back, `${keeping(1)} with the need open`);
  const counted = engine.needToBloom(plant, species, 0.8);
  assert.ok(keeping(counted) < back, `${keeping(counted)} with the lost flower counted`);
});

/**
 * A bare piece with a flower to build on it, valued at dear energy, and other prices at which the flower is worth
 * paying.
 */
function valuedPiece(engine) {
  const options = { values: { recover: 0 }, stem: { ...STAYS, cost: 2 } };
  const { species, plant, bed } = barePiece(engine, offerFlower, options);
  plant.energy = 0;
  feed(engine, plant, species, bed);
  const [{ slot }] = plant.index.flowerProjects;
  plant.values[slot * engine.VALUE_STRIDE + engine.PAID] = 0;
  const dear = { energy: { value: 2, interest: 0.5 }, water: { value: 2, interest: 0.5 } };
  const cheap = { energy: { value: 0.3, interest: 0.17 }, water: { value: 0.3, interest: 0.17 } };
  engine.valueProjects(plant, species, bed, dear);
  return { species, plant, bed, slot, cheap };
}

test('what could grow on a piece is valued wholly at the prices asked for, also after other ones', async () => {
  const engine = await loadEngine();
  const { species, plant, bed, slot, cheap } = valuedPiece(engine);
  assert.equal(engine.takenLight(species, bed, plant.blades, slot * engine.BLADE_STRIDE), 0);
  const lit = litByHand(engine, bed, plant, slot);
  const worth = flowerWorthByHand(species, cheap, { lit, size: 0.8, delay: species.phyllochron_s });
  const expected = worth - 0.8 * FLOWER.cost * cheap.energy.value;
  assert.ok(expected > 0, `${expected}`);
  close(engine.prospectAtPrices(plant, species, bed, plant.pieces[0], cheap), expected, 'prospect', 1e-9);
});

test('valuing what could grow on a piece at other prices leaves the light of the options as it was', async () => {
  const engine = await loadEngine();
  const { species, plant, bed, slot, cheap } = valuedPiece(engine);
  // A mark that no valuation would write.
  plant.values[slot * engine.VALUE_STRIDE + engine.LIGHT] = 123;
  const before = [...plant.values];
  assert.ok(engine.prospectAtPrices(plant, species, bed, plant.pieces[0], cheap) > 0);
  assert.deepEqual([...plant.values], before);
});

/** A leaf on a shoot of its own, which feeds the plant while the main shoot has what a test puts at X. */
const LEAF_ASIDE = [MAIN, { kind: '[' }, shootSymbol(1, [0, 0, 0], 0, 0.2), L(1), { kind: ']' }, X];

test('a bare stem goes from its end, one piece at a time, and gives back a share of its cost if there is room',
  async () => {
    const engine = await loadEngine();
    for (const [room, share] of [[Infinity, 0.5], [0.1, 0.5], [Infinity, 1]]) {
      const species = placedSpecies(LEAF_ASIDE, { values: { recover: share } });
      const plant = engine.createPlant(species, 1);
      const bed = createBed(engine, species);
      for (let k = 0; k < 3; k++) put(engine, plant, 0, [PIECE, X], 0.8);
      put(engine, plant, 0, [bloom(), X], 4);
      // The flower at the end holds the whole stem.
      for (let k = 0; k < 10; k++) {
        plant.energy = 15;
        assert.equal(feed(engine, plant, species, bed).drops, 0);
      }
      // Until nobody sees it.
      coverOrgan(engine, bed, plant, plant.flowers[0]);
      const living = () => plant.pieces.filter(({ death }) => death === null);
      const pieces = [...plant.pieces];
      for (const left of [2, 1, 0]) {
        const upkeep = engine.upkeepOf(plant, species) * DT;
        const flowerGoes = left === 2;
        // The leaf makes all it can and leaves the small room.
        plant.energy = room === Infinity ? 5 : 20 - room + upkeep - plant.income * DT;
        const before = held(engine, plant);
        const result = feed(engine, plant, species, bed);
        checkBooks(engine, plant, before, result, result.water, `${left} left`);
        assert.deepEqual(living(), pieces.slice(0, left), 'the last one goes');
        assert.equal(result.drops, flowerGoes ? 2 : 1);
        // The flower goes first and takes the room.
        const spent = flowerGoes ? 4.8 : 0.8;
        close(result.energyLost, spent - Math.min(share * spent, room), 'energy lost', 1e-11);
      }
      assert.equal(feed(engine, plant, species, bed).drops, 0);
      assert.equal(plant.dead, false);
    }
  });

test('a bare piece on which nothing pays goes although a full store has no room for what comes back', async () => {
  const engine = await loadEngine();
  const species = engine.validateSpecies(placedSpecies(LEAF_ASIDE,
    { values: { recover: 1, upkeep: 0.01, uptake: 1, store: 200 }, stem: { flows: { water: 1e-6, upkeep: 0 } } }));
  const plant = engine.createPlant(species, 1);
  const bed = createBed(engine, species);
  // Its leaf grows up first, which then keeps the store full.
  run(engine, plant, species, bed, 5);
  put(engine, plant, 0, [PIECE, X], 0.8);
  plant.rest.species = null;
  plant.energy = species.energy.store_max;
  const before = held(engine, plant);
  const result = feed(engine, plant, species, bed);
  checkBooks(engine, plant, before, result, result.water, 'the drop');
  assert.deepEqual([result.drops, plant.pieces[0].death], [1, plant.time]);
  // Only what the upkeep took of the store came back.
  assert.ok(result.energyLost > 0.7, `${result.energyLost} lost`);
});

test('a dropped piece withers, fades and stays while a flower on it has not faded', async () => {
  const engine = await loadEngine();
  for (const fade of [0.2, 2]) {
    const species = placedSpecies(LEAF_ASIDE,
      { values: { recover: 0.5, wiltWater: 0.8 }, flower: { fade_s: fade }, stem: { fade_s: 0.5 } });
    const plant = engine.createPlant(species, 1);
    const bed = createBed(engine, species);
    put(engine, plant, 0, [PIECE, X], 0.25);
    put(engine, plant, 0, [bloom()], 4);
    plant.energy = 10;
    run(engine, plant, species, bed, 2);
    coverOrgan(engine, bed, plant, plant.flowers[0]);
    plant.energy = 5;
    feed(engine, plant, species, bed);
    const [piece] = plant.pieces;
    assert.equal(piece.death, plant.time);
    close(piece.fadeStart, plant.time + 0.8, 'it withers for wilt_s');
    let last = '';
    for (let k = 0; plant.pieces.length > 0; k++) {
      assert.ok(k < 30, 'it stays');
      if (plant.flowers.length > 0) assert.equal(plant.pieces.length, 1, 'the flower hangs in the air');
      feed(engine, plant, species, bed);
      last = engine.plantString(plant);
    }
    assert.equal(last, '[S1 L1]');
    // Found faded at the start of a step, up to one after, and the flower withers in whole steps.
    close(plant.time - piece.death, 0.8 + Math.max(0.5, fade) + DT, `with fade ${fade}`, 2.01 * DT);
    assert.equal(plant.restless, false);
  }
});

test('a piece that lost its leaf stays for what could still grow, and grows on by a piece or a branch', async () => {
  const engine = await loadEngine();
  const branch = [{ kind: '[' }, shootSymbol(1, [0, 0, 0], 0, 0.2), T(0.1, 2, 0.4, 0.5), { kind: 'Y' }, { kind: ']' }];
  for (const [symbols, grown] of [[[PIECE, { kind: 'Y' }], /\] T T/], [branch, /\] T \[S1 T/]]) {
    const species = placedSpecies(LEAF_ASIDE, { values: { recover: 0.5, income: 6 } });
    species.rules.Y = () => offerLeaf;
    species.rules.N = () => ({ action: 'on', produce: () => symbols.map((symbol) => ({ ...symbol })) });
    const plant = engine.createPlant(species, 1);
    const bed = createBed(engine, species);
    put(engine, plant, 0, [PIECE, { kind: 'Y' }, { kind: 'N' }], 0.25);
    const y = plant.symbols.find(({ kind }) => kind === 'Y');
    engine.buildAt(plant, [{ place: y, symbols: [smallLeaf()], cost: 0.5 }]);
    // The leaf on the piece dies of a small shortage while the plant has nothing to pay with.
    Object.assign(plant, { water: 0, energy: 0 });
    plant.leaves.find(({ below }) => below !== null).health = 0.01;
    const n = plant.symbols.find(({ kind }) => kind === 'N');
    assert.equal(step(engine, plant, species, bed, { supply: 0.15 }).deaths, 1);
    assert.ok(plant.symbols.includes(n) && plant.pieces[0].death === null, 'piece and place outlive the leaf');
    run(engine, plant, species, bed, 3);
    assert.match(engine.plantString(plant), grown);
  }
});

test('the lean of a shoot does not jump when the last leaf before its stem goes', async () => {
  const engine = await loadEngine();
  const random = seededRandom(4);
  const seen = { lasts: 0, leant: 0 };
  for (let life = 0; life < 30; life++) {
    const species = makeStemmed({ recover: 0.5, seedWater: 0.1, wiltWater: 1, lean: 60 }, { cost: 8 * random() });
    const plant = engine.createPlant(species, life);
    const bed = createBed(engine, species);
    let before = new Map();
    for (let k = 0; k < 150; k++) {
      if (k % 50 === 30) setRoof(engine, bed, true);
      if (k % 50 === 45) setRoof(engine, bed, false);
      feed(engine, plant, species, bed, k % 50 > 38 ? 0.3 : 1);
      const records = new Float32Array(28 * plant.leaves.length);
      engine.poseLeaves(plant, species, 0, records, 0);
      const now = new Map();
      plant.leaves.forEach((leaf, i) => {
        const { symbol } = engine.shootOf(plant, leaf);
        if (engine.isOnPieceOf(symbol, leaf.below)) return;
        const [start, , end] = records.subarray(28 * i + 9, 28 * i + 12);
        now.set(leaf, { symbol, end });
        if (!before.has(leaf)) return;
        close(start, before.get(leaf).end, `life ${life} step ${k}: between steps`, 1e-3);
        // As in the test of the grass, a leaf dropped beside others takes its damage out of the lean in one step.
        if (engine.shootOf(plant, leaf).leaves.some(({ dropped }) => dropped === engine.JUST_DROPPED)) return;
        // It follows the wilting, for lack of water and of energy, and the fading.
        const most = (Math.PI / 3) * DT * (1 + 1 / 20 + 1);
        assert.ok(Math.abs(end - start) <= most + 1e-5, `life ${life} step ${k}: leans by ${end - start}`);
        seen.leant += Math.abs(end - start) > 0.01;
      });
      seen.lasts += plant.leaves.some(({ dropped, death }) => dropped === engine.DROPPED_LAST && death === plant.time);
      before = now;
      if (plant.dead) break;
    }
  }
  assert.ok(seen.lasts > 10 && seen.leant > 50, JSON.stringify(seen));
});

test('a plant with a growing piece does not rest, a resting one uses the water and upkeep of its pieces', async () => {
  const engine = await loadEngine();
  const species = placedSpecies([MAIN, L(1), X, X],
    { values: { reserve: 1 }, stem: { flows: { water: 0.02, upkeep: 0.2 }, elongation_age: 12 } });
  const plant = engine.createPlant(species, 1);
  const bed = createBed(engine, species);
  const turn = () => {
    let result;
    const decided = decidedIn(plant, () => { result = feed(engine, plant, species, bed); });
    return { decided, result };
  };
  run(engine, plant, species, bed, 60);
  assert.equal(turn().decided, false, 'without a piece it rests');
  put(engine, plant, 1, [T(0.1, 0, 0, 0.5), X], 0.25);
  put(engine, plant, 1, [smallLeaf()], 0.5);
  plant.rest.species = null;
  let resting;
  for (let k = 0; ; k++) {
    assert.ok(k < 200, 'it does not rest again');
    const age = plant.clock - plant.pieces[0].birth;
    const { decided, result } = turn();
    if (decided) continue;
    assert.ok(age >= 12, `it rests when the piece is ${age} old`);
    resting = result;
    break;
  }
  const { leafArea } = plant.index;
  close(resting.energyUsed, (0.07 * leafArea + 0.2 * 0.5) * DT, 'upkeep');
  const { flows } = species.organs.leaf;
  const forPhoto = resting.waterUsed / DT - flows.water * leafArea - 0.02 * 0.5;
  assert.ok(forPhoto > 0 && forPhoto <= flows.photoWater * leafArea, `water for photosynthesis: ${forPhoto}`);
  // With a large reserve water is worth the same at both supplies, so only what the stem needs of the ground decides.
  const full = (flows.water + flows.photoWater) * leafArea + 0.02 * 0.5;
  const decidesAt = (supply) => decidedIn(plant, () =>
    step(engine, plant, species, bed, { water: engine.demand(plant, species, DT), supply }));
  for (let k = 0; decidesAt(1.001 * full); k++) assert.ok(k < 200, 'it does not rest at a small supply');
  assert.equal(decidesAt(1.001 * full), false);
  assert.equal(decidesAt(full - 0.1 * 0.02 * 0.5), true, 'the ground cannot supply the stem');
});

test('stem pieces are paid their water first, and it counts in need, demand and what water is worth', async () => {
  const engine = await loadEngine();
  const species = placedSpecies([MAIN, T(0.1, 0, 0, 0.5), L(1)],
    { values: { photoShare: 0 }, stem: { flows: { water: 0.004, upkeep: 0 } } });
  const plant = engine.createPlant(species, 1);
  const bed = createBed(engine, species);
  const perS = 0.0075 + 0.5 * 0.004;
  close(plant.need, perS, 'need of a new plant');
  const { water, inflow } = plant;
  const before = held(engine, plant);
  let result = step(engine, plant, species, bed, { water: 0.01, supply: 0.05 });
  checkBooks(engine, plant, before, result, 0.01, 'enough');
  close(result.waterUsed, perS * DT, 'water');
  close(plant.need, perS, 'need');
  const { value } = engine.price((water + 0.01 + Math.max(0.5 * (inflow + 0.01 / DT), 0.05) * 3) / (perS * 3), 0.5,
    0.02, { base: 0.17, hunger: 0.1 });
  close(plant.prices.water.value, (value * 1.225) / 0.0075, 'worth of water', 1e-9);
  plant.water = 0.2;
  close(engine.demand(plant, species, DT), perS * DT, 'demand with a full reserve');
  // Enough for the stem and a quarter of what the leaf needs.
  plant.water = (0.5 * 0.004 + 0.25 * 0.0075) * DT;
  result = step(engine, plant, species, bed);
  close(plant.water, 0, 'all is used');
  close(plant.leaves[0].health, 1 - 0.75 * DT, 'the leaf misses the rest');
  // Not even enough for the stem, which does not wilt from it.
  plant.water = 0.001 * DT;
  result = step(engine, plant, species, bed);
  close(result.waterUsed, 0.001 * DT, 'what there was');
  close(plant.leaves[0].health, 1 - 1.75 * DT, 'the leaf gets none');
  assert.equal(plant.pieces[0].death, null);
});

test('a resting plant decides when the shade above the leaf a stem option is for changes', async () => {
  const engine = await loadEngine();
  // The leaf would hang far from the plant's own, in other tiles of the light map, and the piece is too dear to pay.
  const species = stemSpecies(offerLeaf, { stem: { cost: 60 } }, () => [T(0.4, 0, 1.3), { kind: 'Y' }]);
  const plant = engine.createPlant(species, 1);
  const bed = createBed(engine, species);
  run(engine, plant, species, bed, 60);
  const decides = () => decidedIn(plant, () => feed(engine, plant, species, bed));
  const [{ slot, kind }] = plant.index.stemProjects;
  assert.equal(kind, 'T');
  assert.equal(decides(), false);
  const cover = plant.blades.slice(slot * engine.BLADE_STRIDE, (slot + 1) * engine.BLADE_STRIDE);
  for (let i = 0; i < 4; i++) {
    cover[i] += 24 - (cover[i] % 25);
    cover[4 + i] = 6250;
  }
  for (const sign of [1, -1]) {
    const before = engine.shadeSum(bed.map, plant.blades, plant.index.slots);
    engine.enterBlade(bed.map, cover, 0, sign);
    assert.equal(engine.shadeSum(bed.map, plant.blades, plant.index.slots), before, 'its leaves lie elsewhere');
    assert.equal(decides(), true, `shade ${sign}`);
    assert.equal(decides(), false, 'and rests again');
  }
});

test('a plant that grows stems rests only where a full decision would do nothing', async () => {
  const engine = await loadEngine();
  const seen = compareRest(engine, seededRandom(8), 32, () => () => ({ shade: 0, share: 1 }), stemmedSettings);
  assert.ok(seen.withPieces > 300 && seen.withStemOptions > 100,
    `too few such turns: ${JSON.stringify(seen)}`);
  assert.ok(seen.paidSeed > 50 && seen.withFading > 20, `few pay or fade: ${JSON.stringify(seen)}`);
  assert.ok(seen.dropped === 0 && seen.paid <= 0.01 * seen.rested && seen.bestRatio < 1.03, JSON.stringify(seen));
});

test('where light and ground drift, a resting plant with stems misses only what the gate allows', async () => {
  const engine = await loadEngine();
  const seen = compareRest(engine, seededRandom(9), 30, (draw) => {
    let [shade, share] = [0, 1];
    return () => {
      const move = (small, large) => (draw() < 0.05 ? large : small) * (draw() - 0.5);
      shade = Math.max(0, shade + move(0.02, 0.4));
      share = Math.min(1, Math.max(0.3, share + move(0.02, 0.6)));
      return { shade, share };
    };
  }, stemmedSettings);
  assert.ok(seen.withPieces > 50 && seen.decided > 1000 && seen.allMade > 10, `too few such turns: ${JSON.stringify(seen)}`);
  assert.ok(seen.paidSeed > 50 && seen.withFading > 20, `few pay or fade: ${JSON.stringify(seen)}`);
  assert.ok(seen.dropped + seen.paid <= 0.03 * seen.rested && seen.bestRatio < 1.15, JSON.stringify(seen));
});
