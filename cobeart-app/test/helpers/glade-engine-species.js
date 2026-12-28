// A small grass-like species, the ground and light around one plant, and the drivers and checks the engine tests
// share.
const assert = require('node:assert/strict');

const loadEngine = async () => ({
  ...await import('../../public/worlds/glade/engine/species.mjs'),
  ...await import('../../public/worlds/glade/engine/serving.mjs'),
  ...await import('../../public/worlds/glade/engine/plant.mjs'),
  ...await import('../../public/worlds/glade/engine/needs.mjs'),
  ...await import('../../public/worlds/glade/engine/options.mjs'),
  ...await import('../../public/worlds/glade/engine/plant-light.mjs'),
  ...await import('../../public/worlds/glade/engine/projects.mjs'),
  ...await import('../../public/worlds/glade/engine/reproduction.mjs'),
  ...await import('../../public/worlds/glade/engine/roots.mjs'),
  ...await import('../../public/worlds/glade/engine/seeds.mjs'),
  ...await import('../../public/worlds/glade/engine/slots.mjs'),
  ...await import('../../public/worlds/glade/engine/economy.mjs'),
  ...await import('../../public/worlds/glade/engine/light.mjs'),
  ...await import('../../public/worlds/glade/engine/pose.mjs'),
  ...await import('../../public/worlds/glade/engine/string.mjs'),
  ...await import('../../public/worlds/glade/engine/stems.mjs'),
  ...await import('../../public/worlds/glade/engine/blade.mjs'),
});

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
/** A seeded generator of numbers in [0, 1). */
function seededRandom(seed) {
  let a = seed;
  return () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 2 ** 32;
  };
}

/** Time between two steps of a plant in Glade, s. */
const DT = 1 / 6;

const sizeOfRank = (rank) => Math.min(1, 0.4 + 0.2 * (rank - 1));

function leafSymbol(draw, rank, size = sizeOfRank(rank)) {
  const length = Math.sqrt(size);
  return {
    kind: 'L', rank, size, azimuth: (rank % 2) * Math.PI + draw() - 0.5, angle_offset: 0.2 * (draw() - 0.5),
    scale: length * (0.9 + 0.2 * draw()), sheath_m: 0.08 * length * (0.9 + 0.2 * draw()), phase: draw(),
    variant: Math.floor(draw() * 4),
  };
}

const shootSymbol = (order, base, azimuth, splay) => ({ kind: 'S', order, base, azimuth, splay });

/**
 * Apex `A` always offers the next leaf; bud `B` offers a side shoot once its shoot has three younger leaves. `values`
 * replaces single species values; `photoShare` is the part of the water only photosynthesis uses. No rule offers a
 * flower, so its plants make no seeds.
 */
function makeSpecies(values = {}) {
  const {
    uptake = 0.15, water = 0.0075, photoShare = 0.6, reserve = 0.1, wiltWater = 1, income = 1.225, upkeep = 0.07,
    store = 20, wiltEnergy = 20, seedWater = 0.02, seedEnergy = 2, recover = 0.3, candidates = 3,
    phyllochron = 0.33, lean = 25, fade = 1, base = 0.17, hunger = 0.1, horizon = 3, rootUpkeep = 0, rootWater = 0,
    reach = 56, costPower = 3, seedRange = 1200, energyFloor = 0.3, leafSize = 1,
    areaFactor = 1,
  } = values;
  return {
    name: 'test grass', phyllochron_s: phyllochron, shoot_lean_deg: lean,
    water: { reserve_max: reserve, wilt_s: wiltWater },
    roots: { uptake, upkeep: rootUpkeep, water: rootWater, reach_mm: reach, cost_power: costPower },
    energy: { store_max: store, wilt_s: wiltEnergy },
    seedling: { water: seedWater, energy: seedEnergy, leaf_area: sizeOfRank(1) },
    seeds: { range_mm: seedRange },
    reproduction: { ...REPRODUCTION },
    decisions: {
      rates: { base, hunger }, horizon_s: horizon, value_min: { water: 0.02, energy: energyFloor },
      scarcity: { water: 0.5, energy: 0 }, recover_share: recover, candidates, leaf_size: leafSize,
    },
    organs: {
      leaf: {
        flows: { income, photoWater: water * photoShare, water: water * (1 - photoShare), upkeep },
        fade_s: fade, variants: ['pointed', 'split_tip', 'frayed', 'torn'],
        reference: { sheath_m: 0.08, blade_m: 0.2, elongation_age: 2, area_factor: areaFactor },
      },
      flower: { ...FLOWER },
    },
    axiom: () => ({
      action: 'germinate',
      produce: (draw) => {
        const leaf = leafSymbol(draw, 1);
        return [shootSymbol(0, [0, 0, 0], 2 * Math.PI * draw(), 0), leaf,
          { kind: 'B', rank: 1, azimuth: leaf.azimuth }, { kind: 'A', rank: 2 }];
      },
    }),
    rules: {
      A: ({ rank }) => ({
        action: 'leaf',
        produce: (draw) => {
          const leaf = leafSymbol(draw, rank);
          return [leaf, { kind: 'B', rank, azimuth: leaf.azimuth }, { kind: 'A', rank: rank + 1 }];
        },
      }),
      B: ({ rank, azimuth }, ctx) => (ctx.newestRank - rank < 3 ? null : {
        action: 'side shoot',
        produce: (draw) => {
          const [x, y, z] = ctx.shoot.base;
          const base = [x + 0.004 * Math.cos(azimuth), y + 0.004 * Math.sin(azimuth), z];
          const leaf = leafSymbol(draw, 1);
          return [{ kind: '[' }, shootSymbol(ctx.shoot.order + 1, base, azimuth, 0.2), leaf,
            { kind: 'B', rank: 1, azimuth: leaf.azimuth }, { kind: 'A', rank: 2 }, { kind: ']' }];
        },
      }),
    },
  };
}

/** What the test species say of flowers and stem pieces. */
const FLOWER = {
  cost: 4, flows: { water: 0.004, upkeep: 0.15 }, fade_s: 0.7, radius_m: 0.02, opening_age: 1.5, colour_age: 40,
};
const REPRODUCTION = { wish: 0.06, steepness: 8, offset: 5, least: 0, seed_rate: 0.1, reserve_s: 0.3, memory_s: 15 };
/** Flowers that make next to no seeds, so that none is paid for and the need for more of them stays 1. */
const SEEDLESS = { seed_rate: 1e-15 };
const STEM = { cost: 0.5, flows: { water: 0.001, upkeep: 0.01 }, fade_s: 0.5, elongation_age: 2 };

/** An upright flower without a stalk. */
const flowerSymbol = (draw, rank, size) => ({
  kind: 'F', rank, size, azimuth: 0, splay: 0, turn: 2 * Math.PI * draw(), stalk_m: 0, phase: draw(),
});

/** Sets what the species says of flowers and of reproduction: `flower` and `reproduction` replace usual values. */
function addFlower(species, flower = {}, reproduction = {}) {
  species.organs.flower = { ...FLOWER, ...flower };
  species.reproduction = { ...REPRODUCTION, ...reproduction };
  return species;
}

/**
 * makeSpecies with a flower as the second option of each place: an apex builds a leaf or a flower and goes on either
 * way, a bud a side shoot that begins with one or the other. `flower` and `reproduction` replace values of these,
 * `bloomSize` is the size of a flower on the main shoot, those of side shoots have 0.8 of it.
 */
function makeFlowering(values = {}, flower = {}, reproduction = {}, bloomSize = 1) {
  const species = makeSpecies(values);
  species.name = 'test flower';
  addFlower(species, flower, reproduction);
  const { A: leafOf, B: sideShootOf } = species.rules;
  species.rules = {
    A: (apex, ctx) => [leafOf(apex, ctx), {
      action: 'flower',
      produce: (draw) => [
        flowerSymbol(draw, apex.rank, ctx.shoot.order > 0 ? 0.8 * bloomSize : bloomSize),
        { kind: 'A', rank: apex.rank + 1 },
      ],
    }],
    B: (bud, ctx) => {
      const sideShoot = sideShootOf(bud, ctx);
      return sideShoot && [sideShoot, {
        action: 'flower shoot',
        produce: (draw) => {
          const [open, shoot] = sideShoot.produce(draw);
          return [open, shoot, flowerSymbol(draw, 1, 0.8 * bloomSize), { kind: 'A', rank: 2 }, { kind: ']' }];
        },
      }];
    },
  };
  return species;
}

/** Makes the next turn a full decision, for the tests of what a decision does that a resting plant would skip. */
const forgetRest = (plant) => { plant.rest.species = null; };

/** Runs `work`, a turn of `plant` or several, and returns whether it took a full decision. */
function decidedIn(plant, work) {
  const { prices } = plant;
  work();
  return plant.prices !== prices;
}

/** A leaf of a fixedSpecies. */
const L = (size = 1) => ({ kind: 'L', size });

/**
 * A species whose axiom is the given symbols, with the rules of makeSpecies, for hand-made cases. Leaves are written
 * as {size}; they are born in string order. The seedling states the size of the stem pieces among them, for which the
 * species still needs addFlower and organs.stem.
 */
function fixedSpecies(symbols, values = {}) {
  const species = makeSpecies(values);
  const sizeOf = (kind) => symbols.reduce((sum, s) => (s.kind === kind ? sum + s.size : sum), 0);
  species.seedling.leaf_area = sizeOf('L');
  if (sizeOf('T') > 0) species.seedling.stem_size = sizeOf('T');
  species.axiom = () => ({
    action: 'fixed',
    produce: (draw) => symbols.map((s) => (s.kind === 'L' ? leafSymbol(draw, 1, s.size) : s)),
  });
  return species;
}

/**
 * The light and place of one plant: what stepPlant is handed beside its water. With `widens` the ground `feed` offers
 * gives one more root unit its full uptake, so that the plant buys roots; without it one more brings nothing.
 * `extinction` is that of the light by leaf area.
 */
function createBed(engine, species, { mmPerModelMetre = 1000, rotation = 0, widens = false, extinction = 1 } = {}) {
  const map = engine.createLightMap({ x: [-500, 500], y: [-500, 500], z: [0, 2500] }, extinction);
  return { map, own: engine.createOwnIndex(map), place: { x: 0, y: 0, rotation, mmPerModelMetre }, widens };
}

/** A leaf area index that lets no light through. */
const ROOF_INDEX = 160;
/** Shuts the light out with a layer of leaf above everything (`on` false takes it away). */
const setRoof = (engine, { map }, on) => engine.addCanopy(map, on ? ROOF_INDEX : -ROOF_INDEX);

/**
 * Shades the columns of a placed leaf or flower of the plant with a leaf area index right above it. Returns a function
 * that takes that shade away again.
 */
function coverOrgan(engine, { map }, { blades }, { slot }, index = ROOF_INDEX) {
  const cover = blades.slice(slot * engine.BLADE_STRIDE, (slot + 1) * engine.BLADE_STRIDE);
  const columns = [...cover.subarray(0, 4)].map((cell) => Math.floor(cell / 25));
  for (let i = 0; i < 4; i++) {
    cover[i]++;
    cover[4 + i] = Math.round((index * engine.SHADE_PER_LAI) / 2 / columns.filter((c) => c === columns[i]).length);
  }
  engine.enterBlade(map, cover, 0, 1);
  return () => engine.enterBlade(map, cover, 0, -1);
}

const isBare = ({ map }) => map.shade.every((a) => a === 0);

/**
 * One step with `water`, while the ground could give `supply` water per s to the present roots and `supplyOneMore`
 * with one more unit.
 */
const step = (engine, plant, species, bed, { water = 0, supply = 0, supplyOneMore = supply, dt = DT } = {}) =>
  engine.stepPlant(plant, species, { ...bed, water, supply, supplyOneMore }, dt);

/** One step taking the share `share` of what the plant asks for; returns the step's result and the water taken. */
function feed(engine, plant, species, bed, share = 1, dt = DT) {
  const water = share * engine.demand(plant, species, dt);
  const supply = share * engine.uptakeOf(species, plant.units);
  const supplyOneMore = bed.widens ? share * engine.uptakeOf(species, plant.units + 1) : supply;
  return { ...step(engine, plant, species, bed, { water, supply, supplyOneMore, dt }), water };
}

/** `seconds` of steps. */
function run(engine, plant, species, bed, seconds, share = 1, dt = DT) {
  for (let i = 0; i < Math.round(seconds / dt); i++) feed(engine, plant, species, bed, share, dt);
  return plant;
}

/**
 * What water and energy are worth in a step, from the plant before it, by GM11: supply over demand of the horizon.
 * `size` is that of its leaves, `flowerWater` what its flowers use per s.
 */
function expectedPrices(engine, species, { water, energy, income, inflow, units }, size, supply, flowerWater = 0) {
  const { rates, horizon_s: horizon, value_min: floor, scarcity } = species.decisions;
  const { flows } = species.organs.leaf;
  const leafWater = flows.water + flows.photoWater;
  const used = leafWater * size + species.roots.water * units + flowerWater;
  const waterPrice = engine.price((water + Math.max(inflow, supply) * horizon) / (used * horizon),
    scarcity.water, floor.water, rates);
  const wanted = (flows.upkeep * size + species.roots.upkeep * units +
    species.decisions.leaf_size / species.phyllochron_s) * horizon;
  return {
    water: { ...waterPrice, value: (waterPrice.value * flows.income) / leafWater },
    energy: engine.price((energy + income * horizon) / wanted, scarcity.energy, floor.energy, rates),
  };
}

/** Throws unless `actual` is within `tolerance` of `expected`. */
const close = (actual, expected, message, tolerance = 1e-12) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `${message}: ${actual}, expected ${expected}`);

/** What checkBooks compares a plant with, taken before the step. */
const held = (engine, plant) => ({ water: plant.water, energy: engine.plantEnergy(plant) });

/** Throws unless a step that took `water` moved exactly what it returns. */
function checkBooks(engine, plant, before, result, water, what) {
  close(plant.water, before.water + water - result.waterUsed - result.waterLost, `${what}: water`, 1e-12);
  close(engine.plantEnergy(plant), before.energy + result.energyMade - result.energyUsed - result.energyLost,
    `${what}: energy`, 1e-11);
  assert.ok(plant.water >= 0 && plant.energy >= 0, `${what}: holds ${plant.water} and ${plant.energy}`);
}

/** Fed, starved, partly fed, cut off until death: the phases of a life. */
const LIFE = [[20, 1], [1.5, 0], [10, 1], [8, 0.4], [6, 1], [30, 0]];

/** Steps the plant through LIFE with uneven steps and shares, yielding what each step returns. */
function* liveThrough(engine, plant, species, bed) {
  let i = 0;
  for (const [seconds, share] of LIFE) {
    for (let t = 0; t < seconds; i++) {
      const dt = [1 / 6, 0.05, 0.31, 1 / 60][i % 4];
      t += dt;
      yield feed(engine, plant, species, bed, share * [1, 0.7, 0.9][i % 3], dt);
    }
  }
}

/** Each shoot's leaves and each leaf's number of symbols of its own, as they are before a step. */
const beforeStep = (engine, plant) => ({
  shoots: plant.shoots.map(({ symbol, leaves }) => ({ symbol, leaves: [...leaves] })),
  own: new Map(plant.leaves.map((leaf) => [leaf, engine.speciesSymbolsAfter(plant.symbols, leaf).length])),
});

/** Marks in `seen` the ways in which the last step changed the plant's leaves. */
function markChanges(engine, seen, before, plant, result) {
  seen.born ||= result.births > 0;
  seen.wilted ||= plant.leaves.some((leaf) => leaf.death === null && leaf.health < 1);
  for (const leaf of plant.leaves) {
    if (leaf.dropped !== engine.JUST_DROPPED) continue;
    if (before.own.get(leaf) > 0) seen.droppedWithSymbols = true;
    else seen.droppedBare = true;
  }
  for (const { symbol, leaves } of before.shoots) {
    const shoot = plant.shoots.find((other) => other.symbol === symbol);
    if (!shoot) seen.shootEmptied = true;
    else if (leaves.some((leaf) => !shoot.leaves.includes(leaf))) seen.fadedFromShoot = true;
  }
  seen.died ||= plant.gone;
}

/**
 * Lives plants of `species` through LIFE and calls `check` after every step. Throws unless these lives changed leaves
 * in every way there is.
 */
function checkEveryStep(engine, check, species = makeSpecies({ reserve: 1e-3, rootWater: 0.003 })) {
  const seen = {
    born: false, wilted: false, droppedWithSymbols: false, droppedBare: false, fadedFromShoot: false,
    shootEmptied: false, died: false,
  };
  for (const seed of SEEDS) {
    const plant = engine.createPlant(species, seed);
    let before = beforeStep(engine, plant);
    let i = 0;
    for (const result of liveThrough(engine, plant, species, createBed(engine, species))) {
      check(plant, `seed ${seed} step ${i++}`);
      markChanges(engine, seen, before, plant, result);
      before = beforeStep(engine, plant);
    }
  }
  assert.ok(Object.values(seen).every(Boolean), `ways not taken: ${JSON.stringify(seen)}`);
}

const allLeaves = (plant) => plant.shoots.flatMap((shoot) => shoot.leaves);
const livingLeaves = (plant) => allLeaves(plant).filter((leaf) => leaf.death === null);

/**
 * Throws unless the leaf area, flower size and stem size of the index are the sums over the living organs of the
 * string, and its living shoots those with a living leaf, flower or stem piece between their S and their bracket.
 */
function checkSizes({ symbols, index, flowering, stemmed }, what) {
  const sums = { L: 0, F: 0, T: 0 };
  const living = [];
  const open = [];
  for (const symbol of symbols) {
    const { kind, death, size } = symbol;
    if (kind === 'S') {
      if (symbols[symbols.indexOf(symbol) - 1]?.kind !== '[') open.length = 0;
      living.push({ symbol, organs: 0, lives: false });
      open.push(living.at(-1));
    } else if (kind === ']') {
      open.pop();
    } else if (kind in sums && death === null) {
      sums[kind] += size;
      open.at(-1).lives = true;
      if (kind !== 'T') open.at(-1).organs++;
    }
  }
  close(index.leafArea, sums.L, `${what}: leaf area`);
  close(index.flowerSize, sums.F, `${what}: flower size`);
  close(index.stemSize, sums.T, `${what}: stem size`);
  if (!flowering && !stemmed) return;
  const shoots = living.filter(({ lives }) => lives);
  assert.deepEqual(index.shoots.map(({ symbol }) => symbol.seq), shoots.map(({ symbol }) => symbol.seq),
    `${what}: living shoots`);
  assert.deepEqual(index.shoots.map((_, s) => index.starts[s + 1] - index.starts[s] +
    (flowering ? index.flowerStarts[s + 1] - index.flowerStarts[s] : 0)), shoots.map(({ organs }) => organs),
  `${what}: living organs per shoot`);
}

/** The open options of a place, none if it is idle. */
function optionsOf({ project }) {
  const options = [];
  for (let option = project; option; option = option.next) options.push(option);
  return options;
}

/**
 * Throws unless every slot is held by one living leaf or flower or one open project, the root's and the seed's
 * included, or is free. Returns the number of slots.
 */
function checkSlots(engine, plant, what) {
  const count = plant.blades.length / engine.BLADE_STRIDE;
  const used = [
    ...[...plant.leaves, ...plant.flowers].filter(({ death }) => death === null).map(({ slot }) => slot),
    ...plant.symbols.flatMap(optionsOf).map(({ slot }) => slot),
    ...[plant.root, plant.seed].flatMap((own) => (own === null ? [] : [own.slot])),
    ...plant.freeSlots,
  ];
  assert.equal(used.length, count, `${what}: ${used.length} uses of ${count} slots`);
  assert.equal(new Set(used).size, count, `${what}: a slot is used twice`);
  return count;
}

module.exports = {
  SEEDS, DT, L, FLOWER, STEM, REPRODUCTION, SEEDLESS, loadEngine, makeSpecies, addFlower, makeFlowering, fixedSpecies,
  leafSymbol, flowerSymbol, shootSymbol, createBed, setRoof, coverOrgan, isBare, step, feed, run, allLeaves,
  livingLeaves, optionsOf, checkSlots, checkSizes, expectedPrices, close, held, checkBooks, liveThrough, checkEveryStep,
  forgetRest, decidedIn, seededRandom,
};
