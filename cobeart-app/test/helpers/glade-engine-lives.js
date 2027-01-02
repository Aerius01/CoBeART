// Whole lives of plants with droughts, test plants with flowers and stem pieces under random settings, where their
// organs should stand by a calculation apart from the engine's, and the comparison of resting turns with full
// decisions. Not a test file.
const assert = require('node:assert/strict');
const { assertSameNumbers } = require('./same-numbers');
const {
  REPRODUCTION, STEM, checkBooks, checkSizes, checkSlots, close, createBed, decidedIn, feed, forgetRest, held, isBare,
  makeFlowering, makeSpecies, optionsOf, run,
} = require('./glade-engine-species.js');

const around = (random, value) => value * 2 ** (2 * random() - 1);

/** What a species and its flowers use, make and wish for, each drawn from half to twice its usual value. */
function randomValues(random) {
  const values = {
    uptake: around(random, 0.15), water: around(random, 0.0075), photoShare: random(), reserve: around(random, 0.1),
    wiltWater: around(random, 1), income: around(random, 1.225), upkeep: around(random, 0.07),
    store: around(random, 20), wiltEnergy: around(random, 20), seedWater: 0.1, recover: random(),
    candidates: 1 + Math.floor(3 * random()), phyllochron: around(random, 0.33), base: around(random, 0.17),
    hunger: around(random, 0.1), horizon: around(random, 3), rootUpkeep: around(random, 0.02), fade: around(random, 1),
    energyFloor: around(random, 0.3), leafSize: 0.5 + 0.5 * random(), rootWater: around(random, 0.003),
  };
  const flower = {
    cost: around(random, 4), flows: { water: around(random, 0.004), upkeep: around(random, 0.15) },
    fade_s: around(random, 0.7),
  };
  const { wish, steepness, offset, seed_rate, reserve_s, memory_s } = REPRODUCTION;
  const reproduction = {
    wish: around(random, wish), steepness: around(random, steepness), offset: around(random, offset),
    least: random() < 0.5 ? 0 : 0.2 * random(), seed_rate: around(random, seed_rate),
    reserve_s: around(random, reserve_s), memory_s,
  };
  return { values, flower, reproduction };
}

/** makeFlowering with such values and any size of flower. */
function randomSettings(random) {
  const { values, flower, reproduction } = randomValues(random);
  return makeFlowering(values, flower, reproduction, 0.3 + 0.7 * random());
}

/** The largest tilt of a stem piece of makeStemmed, rad. */
const MOST_SPLAY = 0.7;
/** The same of its flowers. */
const MOST_TILT = 1.2;
/** Pieces of its longest stems. */
const MOST_PIECES = 4;

/**
 * makeSpecies whose plants grow stems by the economy alone: the main shoot goes on by a leaf or a stem piece, buds of
 * its leaves by a stem of their own. A piece brings three places: X for one leaf or flower, D for a branch and N for
 * the next piece, the last two unless the stem ends there, which keeps the plants small enough to test many. `values`,
 * `flower`, `stem` and `reproduction` replace values of the species.
 */
function makeStemmed(values = {}, flower = {}, stem = {}, reproduction = {}) {
  const species = makeFlowering(values, flower, reproduction);
  species.name = 'test stock';
  species.organs.stem = { ...STEM, ...stem };
  const leafOnStem = (draw) => ({
    kind: 'L', rank: 1, size: 0.5, azimuth: 2 * Math.PI * draw(), angle_offset: 0.2 * (draw() - 0.5), scale: 0.7,
    sheath_m: draw() < 0.5 ? 0 : 0.03, phase: draw(), variant: 0,
  });
  const piece = (draw, n = 1) => [
    { kind: 'T', length_m: 0.05 + 0.03 * draw(), thickness_m: 0.002, azimuth: 2 * Math.PI * draw(),
      splay: MOST_SPLAY * draw(), size: 0.6 },
    { kind: 'X' }, ...(n < MOST_PIECES ? [{ kind: 'D' }, { kind: 'N', n: n + 1 }] : []),
  ];
  const branch = ({ shoot: { order, base } }) => ({
    action: 'branch',
    produce: (draw) => [{ kind: '[' },
      { kind: 'S', order: order + 1, base: base.map((x) => x + 0.004 * (draw() - 0.5)), azimuth: 6 * draw(),
        splay: 0.2 }, ...piece(draw), { kind: ']' }],
  });
  const stemOn = (n) => ({ action: 'stem', produce: (draw) => piece(draw, n) });
  const { A: leafOf } = makeSpecies(values).rules;
  species.rules = {
    A: (apex, ctx) => (apex.rank < 3 ? leafOf(apex, ctx) : [leafOf(apex, ctx), stemOn(1)]),
    B: (bud, ctx) => (ctx.newestRank - bud.rank < 1 ? null : branch(ctx)),
    X: () => [{ action: 'leaf', produce: (draw) => [leafOnStem(draw)] },
      { action: 'flower', produce: (draw) => [{ kind: 'F', rank: 1, size: 0.5, azimuth: 6 * draw(),
        splay: MOST_TILT * draw(), turn: 6 * draw(), stalk_m: 0.04 * draw(), phase: draw() }] }],
    D: (_, ctx) => (ctx.shoot.order > 1 ? null : branch(ctx)),
    N: ({ n }) => stemOn(n),
  };
  return species;
}

/** makeStemmed with the random values of randomSettings, as random ones of its stems, and leaves of any width. */
function stemmedSettings(random) {
  const { values, flower, reproduction } = randomValues(random);
  const bloom = { ...flower, radius_m: around(random, 0.02), opening_age: around(random, 2) };
  return makeStemmed({ ...values, areaFactor: 1 + 3 * random() }, bloom, {
    cost: around(random, STEM.cost), fade_s: around(random, 1), flows: {
      water: around(random, STEM.flows.water), upkeep: around(random, STEM.flows.upkeep),
    },
    elongation_age: around(random, 3),
  }, reproduction);
}

const smoothstep = (x) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/**
 * Where every organ and place of the string starts and its axis, from the string alone: base, azimuth, splay, the `S`
 * of its shoot and the number of the stretch of stem it stands on, 0 where no stem piece is below it. `clock` Infinity
 * gives full length.
 * @returns {Map<object, {base: number[], azimuth: number, splay: number, shoot: object, stretch: number}>}
 */
function standsOf(symbols, clock, elongationAge) {
  const stands = new Map();
  let stretches = 0;
  /** Reads a shoot from its S at `i` on, moved by `lift`, and returns where it ends. */
  const readShoot = (i, lift, under) => {
    const shoot = symbols[i];
    const { base, azimuth, splay } = shoot;
    let end = [...lift];
    let axis = { azimuth, splay };
    let stretch = under;
    let k = i + 1;
    for (; k < symbols.length && symbols[k].kind !== ']'; k++) {
      const symbol = symbols[k];
      if (symbol.kind === '[') {
        k = readShoot(k + 1, end, stretch);
        continue;
      }
      const start = base.map((x, d) => x + end[d]);
      if (symbol.kind !== 'T') {
        stands.set(symbol, { base: start, ...axis, shoot, stretch });
        continue;
      }
      axis = { azimuth: symbol.azimuth, splay: symbol.splay };
      stands.set(symbol, { base: start, ...axis, shoot, stretch });
      const along = [Math.sin(axis.splay) * Math.cos(axis.azimuth), Math.sin(axis.splay) * Math.sin(axis.azimuth),
        Math.cos(axis.splay)];
      const length = symbol.length_m * smoothstep((clock - symbol.birth) / elongationAge);
      end = end.map((x, d) => x + length * along[d]);
      stretch = ++stretches;
    }
    return k;
  };
  // A side shoot outlives its parent, and stands at the top level then.
  for (let i = 0; i < symbols.length; i++) if (symbols[i].kind === 'S') i = readShoot(i, [0, 0, 0], 0);
  return stands;
}

/** The stand of what would grow on `piece`, full grown, if it stood on `stand`. */
const tipOf = ({ base }, { length_m: length, azimuth, splay }) => ({
  base: [base[0] + length * Math.sin(splay) * Math.cos(azimuth), base[1] + length * Math.sin(splay) * Math.sin(azimuth),
    base[2] + length * Math.cos(splay)], azimuth, splay,
});

/**
 * The centre of a flower that grows at `base`, at the end of its stalk: an upright stalk tipped about the y axis by
 * its splay and turned about the vertical by its azimuth.
 */
function centreOf(base, { azimuth, splay, stalk_m: length }) {
  const about = (cos, sin, a, b) => [cos * a - sin * b, sin * a + cos * b];
  const [z, x] = about(Math.cos(splay), Math.sin(splay), length, 0);
  const [east, north] = about(Math.cos(azimuth), Math.sin(azimuth), x, 0);
  return [base[0] + east, base[1] + north, base[2] + z];
}

/** Writes at 0 of `blade` where a leaf or flower lies that stands on `stand`. `sheath` is the longest around a leaf. */
function placeOn(engine, species, bed, stand, organ, age, sheath, blade) {
  if (organ.kind === 'L') {
    const { area_factor: areaFactor } = species.organs.leaf.reference;
    engine.placeBlade(bed.map, bed.place, stand, organ, Math.min(3, age), sheath, areaFactor, blade, 0);
    return;
  }
  // By hand: a disc of four quarters, each at its centroid.
  const { radius_m, opening_age } = species.organs.flower;
  const { x, y, rotation, mmPerModelMetre: mm } = bed.place;
  const radius = radius_m * Math.sqrt(organ.size) * engine.openingWidth(age / opening_age) * mm;
  const inMap = (value, count) => Math.min(count - 1, Math.max(0, Math.floor(value)));
  for (let q = 0; q < 4; q++) {
    const angle = rotation + organ.turn + (q * Math.PI) / 2;
    const reach = (4 * Math.SQRT2 * radius) / (3 * Math.PI);
    const [bx, by, bz] = centreOf(stand.base, organ).map((value) => value * mm);
    const px = x + bx * Math.cos(rotation) - by * Math.sin(rotation) + reach * Math.cos(angle);
    const py = y + bx * Math.sin(rotation) + by * Math.cos(rotation) + reach * Math.sin(angle);
    const column = inMap((py - bed.map.y0) / 25, bed.map.ny) * bed.map.nx + inMap((px - bed.map.x0) / 25, bed.map.nx);
    blade[q] = column * 25 + 1 + inMap(bz / 30, 24);
    blade[4 + q] = Math.round((Math.PI * radius * radius * 100) / 4);
  }
}

/** By leaf and by option of a place the longest sheath around it, as noteSheaths found it. */
const enclosing = new WeakMap();

/**
 * Notes for every new leaf and option of the plant the longest sheath among the living older leaves on its shoot with
 * no stem piece between, from the string alone. Those leaves may be gone later, so this must follow every step of a
 * plant whose blades are checked: what a step kills or drops ends before it opens options, and these open before it
 * builds.
 */
function noteSheaths(plant) {
  const stands = standsOf(plant.symbols, 0, 1);
  const longestAround = (at, isOlder) => Math.max(0, ...plant.symbols.filter((other) => {
    if (other.kind !== 'L' || other.death !== null || !isOlder(other)) return false;
    const { shoot, stretch } = stands.get(other);
    return shoot === at.shoot && stretch === at.stretch;
  }).map(({ sheath_m }) => sheath_m));
  for (const symbol of plant.symbols) {
    if (symbol.kind === 'L' && !enclosing.has(symbol)) {
      enclosing.set(symbol, longestAround(stands.get(symbol), ({ seq }) => seq < symbol.seq));
    }
    for (const option of optionsOf(symbol)) {
      if (enclosing.has(option)) continue;
      const at = stands.get(symbol);
      const isEnclosed = option.builds.kind === 'L' && option.shoot === at.shoot;
      enclosing.set(option, isEnclosed ? longestAround(at, ({ birth }) => birth < plant.clock) : 0);
    }
  }
}

/**
 * Throws unless the map holds exactly the plant's living blades where they are now, and the blade of every open project
 * lies where it would once all below is grown. Returns how many blades stand on a stem piece. Unless it is called after
 * every step of the plant, noteSheaths must be.
 */
function checkBlades(engine, plant, species, bed, what) {
  engine.refreshLight(plant, species, bed);
  noteSheaths(plant);
  const { BLADE_STRIDE } = engine;
  const elongationAge = species.organs.stem.elongation_age;
  const now = standsOf(plant.symbols, plant.clock, elongationAge);
  const map = engine.createLightMap({ x: [-500, 500], y: [-500, 500] }, bed.map.extinction);
  const blade = new Int32Array(BLADE_STRIDE);
  let onStems = 0;
  for (const organ of [...plant.leaves, ...plant.flowers]) {
    if (organ.death !== null) continue;
    const stand = now.get(organ);
    placeOn(engine, species, bed, stand, organ, plant.clock - organ.birth, enclosing.get(organ), blade);
    engine.enterBlade(map, blade, 0, 1);
    if (stand.stretch > 0) onStems++;
  }
  assert.ok(Buffer.from(bed.map.shade.buffer).equals(Buffer.from(map.shade.buffer)), `${what}: light map`);
  const grown = standsOf(plant.symbols, Infinity, elongationAge);
  for (const place of plant.symbols) {
    for (const option of optionsOf(place)) {
      const { builds, serves, shoot, slot } = option;
      const onPiece = builds.kind === 'T';
      const at = onPiece ? tipOf(grown.get(place), builds) : grown.get(place);
      const parent = plant.shoots.find(({ others }) => others.includes(place)).symbol;
      const { azimuth, splay } = (onPiece && shoot === builds.shoot) || shoot === parent ? at : shoot;
      const stand = { base: at.base.map((x, d) => x - parent.base[d] + shoot.base[d]), azimuth, splay };
      placeOn(engine, species, bed, stand, serves, Infinity, enclosing.get(option), blade);
      assert.deepEqual([...plant.blades.subarray(slot * BLADE_STRIDE, (slot + 1) * BLADE_STRIDE)], [...blade],
        `${what}: project`);
    }
  }
  return onStems;
}

/**
 * By hand: what a flower is worth that stands from `delay` s on, with the need `need`, the share `lit` of its disc lit
 * and `taken` of the light of the plant's own leaves. A seed costs the first root unit, worth 1, beside what the
 * seedling states.
 */
function flowerWorthByHand(species, { energy, water }, { need = 1, lit = 1, taken = 0, size, delay }) {
  const { organs: { leaf, flower, stem }, seedling, reproduction } = species;
  const seed = seedling.energy + seedling.leaf_area + 1 + (seedling.stem_size ?? 0) * (stem?.cost ?? 0);
  const perS = flower.flows.upkeep + reproduction.seed_rate * seed;
  const inAll = flower.cost + perS / energy.interest;
  const later = ({ interest }) => (1 + interest) ** -delay;
  const used = size * (energy.value * perS * later(energy) / energy.interest +
    water.value * flower.flows.water * later(water) / water.interest);
  const lost = energy.value * leaf.flows.income * taken * later(energy) / energy.interest;
  return need * lit * inAll * size * later(energy) - used - lost;
}

/** By hand: the lit share of the disc in `slot`, which is not in the map, from the shade above its quarters. */
function litByHand(engine, { map }, { blades }, slot) {
  const cells = [...blades.subarray(slot * engine.BLADE_STRIDE, slot * engine.BLADE_STRIDE + 4)];
  return cells.reduce((sum, cell) => sum + Math.exp(-map.extinction * map.shade[cell] / engine.SHADE_PER_LAI) / 4, 0);
}

/** Feeds a copy of `plant` that must decide. Leaves `plant` and `bed` as they are. */
function decideOnCopy(plant, bed, feedIt) {
  const { rest: { species: remembered }, index: { refusedBy } } = plant;
  // Rules cannot be cloned.
  plant.rest.species = null;
  plant.index.refusedBy = null;
  const copy = structuredClone(plant);
  plant.rest.species = remembered;
  plant.index.refusedBy = refusedBy;
  copy.index.refusedBy = refusedBy;
  copy.shapes = plant.shapes;
  forgetRest(copy);
  const result = feedIt(copy, { ...bed, map: structuredClone(bed.map) });
  return { copy, result };
}

/** The `values` of a species with the table `specs`, each changed at random by up to a factor of 1.6 in its range. */
function scattered(specs, values, draw) {
  const changed = { ...values };
  for (const { key, min, max, integer } of specs) {
    const value = Math.min(max, Math.max(min, values[key] * 1.6 ** (2 * draw() - 1)));
    changed[key] = integer ? Math.round(value) : value;
  }
  return { ...changed, seed_store: Math.min(changed.seed_store, changed.energy_cap) };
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

/**
 * Lives a plant through `wet` fed turns and then droughts up to `turns` in all, then without water until it is gone, at
 * most `dryLimit` turns. Checks books, slots and sizes after every turn and calls `each(plant, before)` while the plant
 * lives, `before` being its units and number of leaves until that turn. Returns whether it had a flower when the water
 * stopped.
 */
function liveAndDie(engine, species, seed, draw, { wet, turns, dryLimit, what }, each) {
  const plant = engine.createPlant(species, seed);
  const bed = createBed(engine, species, { widens: true });
  const shareOf = droughts(draw);
  let books = held(engine, plant);
  const turn = (share, when) => {
    const before = { units: plant.units, leaves: plant.index.leaves.length };
    const result = feed(engine, plant, species, bed, share);
    checkBooks(engine, plant, books, result, result.water, when);
    checkSlots(engine, plant, when);
    checkSizes(plant, when);
    books = held(engine, plant);
    if (!plant.dead) each(plant, before);
  };
  for (let k = 0; k < turns && !plant.dead; k++) turn(k < wet ? 1 : shareOf(), `${what} step ${k}`);
  const flowered = plant.flowers.length > 0;
  for (let k = 0; !plant.gone; k++) {
    assert.ok(k < dryLimit, `${what} goes on without water: ${engine.plantString(plant)}`);
    turn(0, `${what} dry step ${k}`);
  }
  assert.equal(engine.plantEnergy(plant), 0);
  assert.ok(isBare(bed), `${what} left shade`);
  return flowered;
}

/** Energy paid into all a plant has not finished but its seed. */
const paidInto = (engine, plant) => engine.openProjects(plant).filter(({ action }) => action !== 'seed')
  .reduce((sum, { paid }) => sum + paid, plant.rootEnergy);

/**
 * Holds a resting plant against the copy that decided: what is lost fades alike, and seeds are paid alike. Where the
 * store limits a seed they differ by no more than `apart`, by which the energy differs that the two made in the turn,
 * as a resting plant does not read its light.
 */
function compareSeedAndFading(engine, plant, copy, apart, seen, what) {
  assertSameNumbers(plant.pose, copy.pose, `${what}: pose`);
  if ([...plant.leaves, ...plant.flowers, ...plant.pieces].some(({ death }) => death !== null)) {
    assert.equal(plant.shownClock, copy.shownClock, `${what}: its records are old`);
    seen.withFading++;
  }
  assert.equal(plant.seed === null, copy.seed === null, `${what}: seed`);
  const [paid, wanted] = [plant, copy].map(engine.paidForSeed);
  assert.ok(Math.abs(paid - wanted) < apart + 1e-9, `${what}: ${paid} in its seed, not ${wanted}`);
}

/**
 * Lives `lives` plants of random settings for 40 s and then through 120 turns in the surroundings that
 * `driftOf(random)` gives turn by turn, a leaf area index overhead and the share of its water. Where a plant rests, a
 * copy decides. Counts the resting turns and those in which the copy dropped or paid something, with the lives and
 * the best return then. A project that is nearly paid returns much more once prices move a little, so that the copy
 * may finish one.
 * Ripe seeds are taken at once, so that a plant goes on paying for them, at rest just what the copy does. Throws if
 * anything else happened, if a plant whose leaves make all they can uses other water than the copy, or if a plant rests
 * with a living stem piece that carries nothing living. `settings` draws a species.
 */
function compareRest(engine, random, lives, driftOf, settings = randomSettings) {
  const seen = {
    rested: 0, withFlowers: 0, withOptions: 0, withPieces: 0, withStemOptions: 0, plants: 0, decided: 0,
    dropped: 0, paid: 0, paidLives: 0, bestRatio: 0, withFading: 0, paidSeed: 0, allMade: 0,
  };
  for (let life = 0; life < lives; life++) {
    const species = engine.validateSpecies(settings(random));
    const plant = engine.createPlant(species, life);
    const bed = createBed(engine, species, { widens: random() < 0.5 });
    run(engine, plant, species, bed, 40);
    const drift = driftOf(random);
    let shade = 0;
    const { withOptions: options, paid: paidTurns } = seen;
    for (let k = 0; k < 120 && !plant.dead; k++) {
      if (engine.hasRipeSeed(plant)) engine.releaseSeed(plant);
      const next = drift();
      if (next.shade !== shade) {
        engine.addCanopy(bed.map, -shade);
        engine.addCanopy(bed.map, next.shade);
        shade = next.shade;
      }
      const feedIt = (each, where) => feed(engine, each, species, where, next.share);
      const copied = plant.rest.species && decideOnCopy(plant, bed, feedIt);
      const [before, seedBefore] = [paidInto(engine, plant), engine.paidForSeed(plant)];
      let resting;
      if (decidedIn(plant, () => { resting = feedIt(plant, bed); })) {
        seen.decided++;
        continue;
      }
      const { copy, result } = copied;
      const what = `life ${life} turn ${k}`;
      assert.deepEqual([result.deaths, copy.units], [0, plant.units], what);
      assert.ok([...copy.leaves, ...copy.flowers].every(({ death, health, prevHealth }) =>
        death !== null || health === prevHealth), `${what}: something wilts`);
      const { stem } = species.organs;
      assert.ok(plant.pieces.every(({ birth }) => plant.clock - birth >= stem.elongation_age), `${what}: it grows`);
      if (result.births + result.drops === 0) {
        compareSeedAndFading(engine, plant, copy, Math.abs(resting.energyMade - result.energyMade), seen, what);
      }
      seen.rested++;
      if (plant.income === plant.rest.income) {
        seen.allMade++;
        close(resting.waterUsed / result.waterUsed, 1, `${what}: water`);
      }
      if (engine.paidForSeed(plant) > seedBefore) seen.paidSeed++;
      if (plant.index.flowers.length > 0) seen.withFlowers++;
      if (plant.index.flowers.length > 0 && plant.index.choices > 0) seen.withOptions++;
      if (plant.pieces.length > 0) seen.withPieces++;
      if (plant.index.stemProjects.length > 0) seen.withStemOptions++;
      const living = [...plant.leaves, ...plant.flowers, ...plant.pieces].filter(({ death }) => death === null);
      assert.ok(living.every((organ) => organ.kind !== 'T' || living.some(({ below }) => below === organ)),
        `${what}: it rests with a bare piece`);
      assert.ok(plant.shoots.every(({ symbol, leaves, flowers, pieces, others }) => others.length === 0 ||
        [...leaves, ...flowers, ...pieces].some(({ death }) => death === null)), `${what}: it rests with a bare tip`);
      if (result.drops > 0) seen.dropped++;
      if (result.births === 0 && paidInto(engine, copy) === before) continue;
      seen.paid++;
      seen.bestRatio = Math.max(seen.bestRatio, ...engine.openProjects(copy).map(({ ratio }) => ratio));
    }
    if (seen.withOptions > options) seen.plants++;
    if (seen.paid > paidTurns) seen.paidLives++;
  }
  return seen;
}

module.exports = {
  randomSettings, makeStemmed, stemmedSettings, standsOf, centreOf, noteSheaths, checkBlades, compareRest, smoothstep,
  flowerWorthByHand, litByHand, scattered, droughts, liveAndDie,
};
