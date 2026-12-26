// Lives of test plants with flowers and stem pieces under random settings, where their organs should stand by a
// calculation apart from the engine's, and the comparison of resting turns with full decisions. Not a test file.
const assert = require('node:assert/strict');
const {
  STEM, close, createBed, decidedIn, feed, forgetRest, held, makeFlowering, optionsOf, run,
} = require('./glade-engine-species.js');

/** Water, light and energy of the species and of its flowers, each drawn from half to twice its usual value. */
function randomSettings(random) {
  const around = (value) => value * 2 ** (2 * random() - 1);
  const values = {
    uptake: around(0.15), water: around(0.0075), photoShare: random(), reserve: around(0.1), wiltWater: around(1),
    income: around(1.225), upkeep: around(0.07), store: around(20), wiltEnergy: around(20), seedWater: 0.1,
    recover: random(), candidates: 1 + Math.floor(3 * random()), phyllochron: around(0.33), base: around(0.17),
    hunger: around(0.1), horizon: around(3), rootUpkeep: around(0.02), fade: around(1),
    seedWorth: random() < 0.5 ? 0 : around(3.6), energyFloor: around(0.3),
  };
  const flower = {
    cost: around(4), flows: { water: around(0.004), upkeep: around(0.15) }, worth: around(3), fade_s: around(0.7),
  };
  return makeFlowering(values, flower, 0.3 + 0.7 * random());
}

/**
 * `species` with random stem pieces, larger flowers and slower opening. What an apex marked `bare` builds has no
 * sheath, and neither has what follows.
 */
function withStems(species, random) {
  const around = (value) => value * 2 ** (2 * random() - 1);
  species.organs.stem = {
    cost: around(STEM.cost), upkeep: around(STEM.upkeep), fade_s: around(1), elongation_age: around(3),
  };
  Object.assign(species.organs.flower, { radius_m: around(0.02), opening_age: around(2) });
  const { A: offer } = species.rules;
  const bared = (symbol) => {
    if (symbol.kind === 'A') return { ...symbol, bare: true };
    return symbol.kind === 'L' ? { ...symbol, sheath_m: 0 } : symbol;
  };
  species.rules.A = (apex, ctx) => (apex.bare ?
    offer(apex, ctx).map(({ action, produce }) => ({ action, produce: (draw) => produce(draw).map(bared) })) :
    offer(apex, ctx));
  return species;
}

const pieceSymbol = (random) => ({
  kind: 'T', length_m: 0.02 + 0.08 * random(), thickness_m: 0.002, azimuth: 2 * Math.PI * random(),
  splay: 0.9 * random(), size: 0.3 + 0.7 * random(),
});

/**
 * Builds a stem piece at a random place that nothing is paid into, in the stead of the economy, which values none yet:
 * an apex goes on after it, a bud gets a branch. Returns whether the plant had the energy, which it pays.
 */
function growPiece(engine, plant, species, random) {
  const { PAID, VALUE_STRIDE } = engine;
  const places = plant.symbols.filter((symbol) => symbol.project !== undefined &&
    optionsOf(symbol).every(({ slot }) => plant.values[slot * VALUE_STRIDE + PAID] === 0));
  if (plant.dead || places.length === 0) return false;
  const place = places[Math.floor(random() * places.length)];
  const piece = pieceSymbol(random);
  const cost = species.organs.stem.cost * piece.size;
  if (plant.energy < cost) return false;
  const before = held(engine, plant);
  plant.energy -= cost;
  for (const option of optionsOf(place)) engine.closeProject(plant, option);
  place.project = null;
  const tip = { kind: 'A', rank: place.kind === 'A' ? place.rank : 1, bare: random() < 0.5 };
  const { symbol: shoot } = plant.shoots.find(({ others }) => others.includes(place));
  const symbols = place.kind === 'A' ? [piece, tip] : [
    { kind: '[' },
    { kind: 'S', order: shoot.order + 1, base: shoot.base.map((x) => x + 0.004 * random()), azimuth: 6 * random(),
      splay: random() },
    piece, tip, { kind: ']' },
  ];
  engine.buildAt(plant, [{ place, symbols, cost }]);
  plant.rest.species = null;
  close(engine.plantEnergy(plant), before.energy, 'the piece is worth what it cost', 1e-11);
  return true;
}

const smoothstep = (x) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/**
 * Where every organ and place of the string starts and its axis, from the string alone: base, azimuth, splay and the
 * number of the stretch of shoot it stands on, 0 where no stem piece is below it. `clock` Infinity gives full length.
 * @returns {Map<object, {base: number[], azimuth: number, splay: number, stretch: number}>}
 */
function standsOf(symbols, clock, elongationAge) {
  const stands = new Map();
  let stretches = 0;
  /** Reads a shoot from its S at `i` on, moved by `lift`, and returns where it ends. */
  const readShoot = (i, lift, under) => {
    const { base, azimuth, splay } = symbols[i];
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
        stands.set(symbol, { base: start, ...axis, stretch });
        continue;
      }
      axis = { azimuth: symbol.azimuth, splay: symbol.splay };
      stands.set(symbol, { base: start, ...axis, stretch });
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

/** Writes at 0 of `blade` where a leaf or flower lies that stands on `stand`. */
function placeOn(engine, species, bed, stand, organ, age, enclosing, blade) {
  if (organ.kind === 'L') {
    engine.placeBlade(bed.map, bed.place, stand, organ, Math.min(3, age), enclosing, blade, 0);
    return;
  }
  // By hand: a disc of four quarters, each at its centroid.
  const { radius_m, opening_age } = species.organs.flower;
  const { x, y, rotation, mmPerModelMetre: mm } = bed.place;
  const radius = radius_m * Math.sqrt(organ.size) * smoothstep(age / opening_age) * mm;
  const inMap = (value, count) => Math.min(count - 1, Math.max(0, Math.floor(value)));
  for (let q = 0; q < 4; q++) {
    const angle = rotation + organ.azimuth + (q * Math.PI) / 2;
    const reach = (4 * Math.SQRT2 * radius) / (3 * Math.PI);
    const [bx, by, bz] = stand.base.map((value) => value * mm);
    const px = x + bx * Math.cos(rotation) - by * Math.sin(rotation) + reach * Math.cos(angle);
    const py = y + bx * Math.sin(rotation) + by * Math.cos(rotation) + reach * Math.sin(angle);
    const column = inMap((py - bed.map.y0) / 25, bed.map.ny) * bed.map.nx + inMap((px - bed.map.x0) / 25, bed.map.nx);
    blade[q] = column * 25 + 1 + inMap(bz / 30, 24);
    blade[4 + q] = Math.round((Math.PI * radius * radius * 100) / 4);
  }
}

/**
 * Throws unless the map holds exactly the plant's living blades where they are now, and the blade of every open project
 * lies where it would once all below is grown. Returns how many blades stand on a stem piece.
 */
function checkBlades(engine, plant, species, bed, what) {
  engine.refreshLight(plant, species, bed);
  const { BLADE_STRIDE } = engine;
  const elongationAge = species.organs.stem.elongation_age;
  const now = standsOf(plant.symbols, plant.clock, elongationAge);
  const map = engine.createLightMap({ x: [-500, 500], y: [-500, 500] }, species.extinction);
  const blade = new Int32Array(BLADE_STRIDE);
  let onStems = 0;
  for (const organ of [...plant.leaves, ...plant.flowers]) {
    if (organ.death !== null) continue;
    const stand = now.get(organ);
    placeOn(engine, species, bed, stand, organ, plant.clock - organ.birth, organ.enclosing_m, blade);
    engine.enterBlade(map, blade, 0, 1);
    if (stand.stretch > 0) onStems++;
  }
  assert.ok(Buffer.from(bed.map.shade.buffer).equals(Buffer.from(map.shade.buffer)), `${what}: light map`);
  const grown = standsOf(plant.symbols, Infinity, elongationAge);
  for (const place of plant.symbols) {
    for (const { kind, organ, shoot, enclosing_m, slot } of optionsOf(place)) {
      if (kind === 'T') continue;
      const { base, azimuth, splay } = grown.get(place);
      const parent = plant.shoots.find(({ others }) => others.includes(place)).symbol;
      const stand = shoot === parent ? { base, azimuth, splay } :
        { ...shoot, base: base.map((x, d) => x - parent.base[d] + shoot.base[d]) };
      placeOn(engine, species, bed, stand, organ, Infinity, enclosing_m, blade);
      const at = slot * BLADE_STRIDE;
      assert.deepEqual([...plant.blades.subarray(at, at + BLADE_STRIDE)], [...blade], `${what}: project`);
    }
  }
  return onStems;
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

const paidInto = (engine, plant) => engine.openProjects(plant).reduce((sum, { paid }) => sum + paid, plant.rootEnergy);

/**
 * Lives `lives` plants of random settings for 40 s and then through 120 turns in the surroundings `around(k)` gives,
 * a leaf area index overhead and the share of its water. Where a plant rests, a copy decides. Counts the resting turns
 * and those in which the copy dropped or paid something, with the best return then. Throws if anything else happened.
 * `settings` draws a species, `grow` lives the first 40 s.
 */
function compareRest(engine, random, lives, around, settings = randomSettings, grow = run) {
  const seen = {
    rested: 0, withFlowers: 0, withOptions: 0, withPieces: 0, plants: 0, decided: 0, dropped: 0, paid: 0, bestRatio: 0,
  };
  for (let life = 0; life < lives; life++) {
    const species = settings(random);
    const plant = engine.createPlant(species, life);
    const bed = createBed(engine, species, { widens: random() < 0.5 });
    grow(engine, plant, species, bed, 40);
    const drift = around(random);
    let shade = 0;
    const options = seen.withOptions;
    for (let k = 0; k < 120 && !plant.dead; k++) {
      const next = drift();
      if (next.shade !== shade) {
        engine.addCanopy(bed.map, -shade);
        engine.addCanopy(bed.map, next.shade);
        shade = next.shade;
      }
      const feedIt = (each, where) => feed(engine, each, species, where, next.share);
      const copied = plant.rest.species && decideOnCopy(plant, bed, feedIt);
      const before = paidInto(engine, plant);
      if (decidedIn(plant, () => feedIt(plant, bed))) {
        seen.decided++;
        continue;
      }
      const { copy, result } = copied;
      const what = `life ${life} turn ${k}`;
      assert.deepEqual([result.births, result.deaths, copy.units], [0, 0, plant.units], what);
      assert.ok([...copy.leaves, ...copy.flowers].every(({ death, health, prevHealth }) =>
        death !== null || health === prevHealth), `${what}: something wilts`);
      const { stem } = species.organs;
      assert.ok(plant.pieces.every(({ birth }) => plant.clock - birth >= stem.elongation_age), `${what}: it grows`);
      seen.rested++;
      if (plant.index.flowers.length > 0) seen.withFlowers++;
      if (plant.index.flowers.length > 0 && plant.index.choices > 0) seen.withOptions++;
      if (plant.index.flowers.length > 0 && plant.pieces.length > 0) seen.withPieces++;
      if (result.drops > 0) seen.dropped++;
      if (paidInto(engine, copy) === before) continue;
      seen.paid++;
      seen.bestRatio = Math.max(seen.bestRatio, ...engine.openProjects(copy).map(({ ratio }) => ratio));
    }
    if (seen.withOptions > options) seen.plants++;
  }
  return seen;
}

/** run, with a chance of `perStep` for a new stem piece before each step, up to `most`. */
const runWithPieces = (random, perStep, most) => (engine, plant, species, bed, seconds) => {
  for (let i = 0; i < Math.round(seconds * 6); i++) {
    if (plant.pieces.length < most && random() < perStep) growPiece(engine, plant, species, random);
    feed(engine, plant, species, bed);
  }
};

module.exports = {
  randomSettings, withStems, growPiece, standsOf, checkBlades, compareRest, runWithPieces, smoothstep,
};
