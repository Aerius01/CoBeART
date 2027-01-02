// The turn of a plant of the new growth engine: its books, its rest, and its place among others.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadGrowth, near, optionsIn, chanceFrom } = require('./helpers/glade-growth-plants');

const SETTINGS = 40;

const sum = (values) => values.reduce((a, b) => a + b, 0);

/**
 * A world at random: two species with changed values, ground between meagre and rich, now and then a second plant close
 * by that is sown later, and what happens: droughts, other rain, other light.
 */
function randomSetting(lib, seed) {
  const chance = chanceFrom(lib, seed);
  const between = (least, most) => least * (most / least) ** chance();
  const speciesOf = (species) => lib.changeSpecies(species, {
    stem: { resistance: species.stem.resistance * between(0.4, 2.5), cost: species.stem.cost * between(0.5, 2) },
    leaf: { upkeep: species.leaf.upkeep * between(0.5, 3), income: species.leaf.income * between(0.7, 1.5) },
    root: { cost_power: 1 + 2 * chance(), conductance: species.root.conductance * between(0.6, 2) },
    flower: { worth: species.flower.worth * between(0.6, 2) },
    // Averaged prices arrive sooner, so that there is more rest to be tested.
    mind: { memory_s: between(1, 12), choice: between(1, 1000) },
  });
  const first = lib.SPECIES[seed % 2];
  const plants = [{ species: speciesOf(first), seed, x: 50, y: 50, time: 0 }];
  if (chance() < 0.5) {
    plants.push({ species: speciesOf(lib.SPECIES[Math.floor(2 * chance())]), seed: seed + 1000, x: 50 + between(30, 90),
      y: 50, time: 60 * chance() });
  }
  const rain = between(0.01, 0.2);
  const dryFrom = 40 + 20 * chance();
  const change = 90 + 10 * chance();
  return {
    options: { rain, full: between(0.04, 0.12), extinction: 0.8 * between(0.5, 2) }, plants,
    events: [
      { time: dryFrom, rain: 0 }, { time: dryFrom + between(1, 9), rain },
      chance() < 0.5 ? { time: change, rain: rain * between(0.3, 1.5) } : { time: change, extinction: between(0.1, 3) },
    ],
  };
}

const LIFE_S = 120;

/** Lives a setting and hands the world and its plants as they were before to `see`, turn by turn. */
function live(lib, { options, plants, events }, { beforeTurn = () => {}, see }) {
  const lab = lib.createLab(options);
  const isDue = ({ time }) => time > lab.time - lib.TURN_S && time <= lab.time;
  for (let turn = 0; turn * lib.TURN_S < LIFE_S; turn++) {
    for (const { species, seed, x, y } of plants.filter((each) => (turn === 0 ? each.time === 0 : isDue(each)))) {
      lib.addPlant(lab, species, seed, x, y);
    }
    for (const { rain, extinction } of events.filter(isDue)) {
      if (rain !== undefined) lab.rain = rain;
      if (extinction !== undefined) lab.map.extinction = extinction;
    }
    const before = lab.grown.map((grown) => ({ ...grown.plant, grown, organs: lib.organsOf(grown.plant) }));
    beforeTurn(lab);
    lib.turnLab(lab);
    see(lab, before);
  }
}

/** Water per s that all drinks that is served, on a turn in which the plant neither built nor lost anything. */
function servedWater({ species, pieces, rings }, organs) {
  const served = (list) => list.filter(({ isServed }) => isServed);
  return sum(served(pieces).map((piece) => species.stem.water * piece.length_m)) +
    sum(served(organs).map(({ need }) => need)) + (pieces[0].isServed ? species.root.water * rings : 0);
}

/** Whether a leaf on the way to a served one got nothing, though it will have more light and needs as much. */
const isPassedOver = (leaf, leaves) => !leaf.isServed && leaves.some((other) => {
  let at = other.piece;
  while (at !== null && at !== leaf.piece) at = at.parent;
  return at !== null && other.isServed && other.grownLight < leaf.grownLight && other.need === leaf.need;
});

test('the books of energy and water balance after every turn, in 40 random settings with droughts', async () => {
  const lib = await loadGrowth();
  const seen = { losses: 0, withered: 0, shortages: 0, seeds: 0, deaths: 0, arrivals: 0 };
  for (let setting = 0; setting < SETTINGS; setting++) {
    const ripe = new Map();
    const paid = new Map();
    live(lib, randomSetting(lib, setting), {
      see: ({ time }, plantsBefore) => {
        for (const { grown: { plant, turn }, ...before } of plantsBefore) {
          const { books } = turn;
          const label = `setting ${setting} at ${time} s`;
          for (const [name, value] of Object.entries(books)) assert.ok(value >= 0, `${label}: ${name} is ${value}`);
          near(plant.energy, before.energy + books.made - books.lost - books.paid - books.spent - books.seeds +
            books.returned, `${label}, energy`);
          assert.ok(plant.energy >= 0, `${label}: the store holds ${plant.energy}`);
          assert.equal(turn.haveRingsChanged, plant.rings !== before.rings, `${label}, rings`);

          ripe.set(plant, (ripe.get(plant) ?? 0) + turn.ripe);
          paid.set(plant, (paid.get(plant) ?? 0) + books.seeds);
          near(ripe.get(plant) + plant.seeds, paid.get(plant) / plant.species.seed.cost, `${label}, seeds`);
          const reserve = plant.species.seed.reserve_s * books.paid / lib.TURN_S;
          assert.ok(books.seeds === 0 || plant.energy + books.spent >= reserve - 1e-9,
            `${label}: seeds from the reserve`);

          const { flower, seed } = plant.species;
          const open = before.organs.filter(({ kind, birth }) =>
            kind === 'flower' && time - lib.TURN_S - birth > flower.open_s);
          assert.ok(books.seeds <= open.length * flower.seed_rate * seed.cost * lib.TURN_S + 1e-9,
            `${label}: ${open.length} open flowers made seeds for ${books.seeds}`);

          const organs = lib.organsOf(plant);
          const lost = before.organs.filter((organ) => !organs.includes(organ));
          if (lost.some(({ health }) => health <= 0)) {
            assert.ok(books.spent === 0 && lost.every(({ health }) => health <= 0),
              `${label}: decided after withering`);
            seen.withered++;
          }
          if (turn.hasDied) assert.equal(plant.rings, 0, `${label}: roots of a dead plant`);
          const isSame = books.spent === 0 && plant.pieces === before.pieces &&
            organs.length === before.organs.length && plant.rings === before.rings;
          if (isSame) {
            near(turn.drunk, servedWater(plant, organs), `${label}, water`);
            const leaves = organs.filter(({ kind }) => kind === 'leaf');
            assert.ok(!leaves.some((leaf) => isPassedOver(leaf, leaves)), `${label}: a better leaf gets nothing`);
            seen.shortages += organs.some(({ isServed }) => !isServed);
          }
          // Else the averaged prices would follow any slow change.
          if (before.prices !== null && plant.usual === plant.prices) {
            assert.deepEqual(plant.prices, before.prices, `${label}, averaged prices`);
            const average = lib.averaged(before.usual, plant.prices, lib.TURN_S, plant.species.mind.memory_s);
            for (const of of ['energy', 'water']) {
              for (const [name, number] of Object.entries(plant.prices[of])) {
                near(average[of][name] / number, 1, `${label}, averaged ${name} of ${of} on arrival`, 0.01 + 1e-9);
              }
            }
            seen.arrivals++;
          }
          seen.losses += books.returned > 0;
          seen.seeds += turn.ripe;
          seen.deaths += turn.hasDied;
        }
      },
    });
  }
  for (const [name, count] of Object.entries(seen)) assert.ok(count > 0, `no ${name} in any setting`);
});

/** All that a plant is, to the last digit. */
const stateOf = ({ pieces, rings, ringPaid, rootHealth, energy, seeds, random, prices, usual }) => JSON.stringify([
  rings, ringPaid, rootHealth, energy, seeds, [...random], prices, usual,
  pieces.map(({ end, health, paid, directions, leaf, flower, parent, pressure }) => [
    end, health, paid, directions ?? null, pressure, pieces.indexOf(parent),
    ...[leaf, flower].map((organ) => organ && [organ.health, organ.birth, organ.light]),
  ]),
]);

test('plants that rest equal plants that decide on every turn, in 40 random settings with droughts', async () => {
  const lib = await loadGrowth();
  let rested = 0;
  let woken = 0;
  for (let setting = 0; setting < SETTINGS; setting++) {
    const statesOf = (beforeTurn, count) => {
      const states = [];
      live(lib, randomSetting(lib, setting), {
        beforeTurn, see: (lab) => { states.push(lab.grown.map(({ plant }) => stateOf(plant))); count?.(lab); },
      });
      return states;
    };
    const wasResting = new Map();
    const resting = statesOf(undefined, ({ grown }) => {
      for (const { plant, turn } of grown) {
        rested += turn.hasRested;
        woken += wasResting.get(plant) === true && !turn.hasRested;
        wasResting.set(plant, turn.hasRested);
      }
    });
    const deciding = statesOf(({ grown }) => { for (const { plant } of grown) plant.idle = null; });
    resting.forEach((states, turn) => assert.deepEqual(states, deciding[turn], `setting ${setting}, turn ${turn}`));
  }
  assert.ok(rested > 5000 && woken > 40, `${rested} turns rested, ${woken} times woken`);
});

/** A plant that has lived alone for `time` s, what it would see next in ground that the test gives, and turns in it. */
function grownAlone(lib, species, seed, time) {
  const lab = lib.createLab();
  const { plant } = lib.addPlant(lab, species, seed, 50, 50);
  lib.runUntil(lab, time);
  const place = { x: 50, y: 50, rotation: 0, mmPerModelMetre: 1000 };
  const aroundIn = (soil) => ({ map: lab.map, own: lab.own, place, time: lab.time + lib.TURN_S, soil, soilMore: soil,
    soilLess: soil });
  const turnIn = (soil) => {
    const turn = lib.takeTurn(plant, aroundIn(soil), lib.TURN_S);
    lab.time += lib.TURN_S;
    return turn;
  };
  return { plant, aroundIn, turnIn };
}

test('a plant that rests equals one that decides in ground that gives less than its full pressure', async () => {
  const lib = await loadGrowth();
  const soil = { wetness: 0.3, share: 1 };
  for (const species of lib.SPECIES) {
    const [resting, deciding] = [0, 1].map(() => grownAlone(lib, species, 1, 60));
    let rested = 0;
    for (let turn = 0; rested < 10; turn++) {
      assert.ok(turn < 3000, `the ${species.name} never rests`);
      rested += resting.turnIn(soil).hasRested;
      deciding.plant.idle = null;
      deciding.turnIn(soil);
      assert.equal(stateOf(resting.plant), stateOf(deciding.plant), `${species.name}, turn ${turn}`);
    }
  }
});

const isBareTip = ({ kids, leaf, flower }) => kids.length === 0 && leaf === null && flower === null;
const WET = { wetness: 1, share: 1 };
const DRY = { wetness: 0, share: 0 };

test('a ring that brings no more water is dropped on purpose', async () => {
  const lib = await loadGrowth();
  for (const species of lib.SPECIES) {
    const { plant, turnIn } = grownAlone(lib, species, 1, 60);
    const { drunk } = turnIn(WET);
    plant.rings += 2;
    const { rings } = plant;
    // The ground gives all that is drunk and hardly more, with a ring less as well.
    const scarce = { wetness: 1, share: 1.1 * drunk };
    for (let turn = 0; turn < 600 && plant.rings === rings; turn++) {
      turnIn(scarce);
      assert.equal(plant.rootHealth, 1, `the roots of the ${species.name} suffer`);
    }
    assert.equal(plant.rings, rings - 1, `rings of the ${species.name}`);
  }
});

test('no ring is built and dropped for ever where the share of the ground limits the roots', async () => {
  const lib = await loadGrowth();
  // Full ground would let the roots take more than this share, drier ground would not.
  const soil = { wetness: 0.3, share: 0.05 };
  for (const species of lib.SPECIES) {
    for (const seed of [1, 2]) {
      const { plant, turnIn } = grownAlone(lib, species, seed, 20);
      const turns = Math.round(120 / lib.TURN_S);
      let changes = 0;
      for (let turn = 0; turn < turns; turn++) {
        const { haveRingsChanged, hasDied } = turnIn(soil);
        assert.ok(!hasDied, `the ${species.name} ${seed} dies`);
        changes += turn >= turns / 2 && haveRingsChanged;
      }
      assert.equal(changes, 0, `changes of rings of the ${species.name} ${seed}`);
    }
  }
});

test('a moment of want does not make a plant drop a stem that would pay at the usual prices', async () => {
  const lib = await loadGrowth();
  const wants = {
    'less water': (drunk) => ({ wetness: 1, share: 0.7 * drunk }),
    'drier ground': () => ({ wetness: 0.2, share: 1 }),
  };
  for (const [want, soilAt] of Object.entries(wants)) {
    let bare = 0;
    for (const species of lib.SPECIES) {
      for (let seed = 1; seed <= 40; seed++) {
        const { plant, turnIn } = grownAlone(lib, species, seed, 4 + seed / 10);
        const { drunk } = turnIn(WET);
        const pieces = [...plant.pieces];
        bare += pieces.filter(isBareTip).length;
        turnIn(soilAt(drunk));
        assert.ok(pieces.every((piece) => plant.pieces.includes(piece)),
          `${want}: ${species.name} ${seed} dropped a piece`);
      }
    }
    assert.ok(bare >= 20, `${want}: only ${bare} bare tips`);
  }
});

/** Seeds per species of the next two tests, and the age in s of their plants: young ones have the most bare tips. */
const YOUNG_SEEDS = 100;
const youngAge = (seed) => 4 + ((seed - 1) % 40 + 1) / 10;

test('dry ground costs no piece that wet ground would not, once the averaged prices have arrived', async () => {
  const lib = await loadGrowth();
  for (const species of [...lib.SPECIES, lib.GRASS_TUFT]) {
    // Nothing is finished within a turn, and there is so much energy and so strong a root that only the share of the
    // ground limits the plant: then its prices stay the same while the ground gets drier.
    const slow = lib.changeSpecies(species, { pace: { build_s: 2 }, root: { conductance: 10 } });
    /** A plant after one or more turns in ground of this wetness, and which of the pieces from before it has kept. */
    const turnedIn = (wetness, seed, { isUntilKept = false } = {}) => {
      const { plant, turnIn } = grownAlone(lib, species, seed, youngAge(seed));
      Object.assign(plant, { species: slow, rings: 1, energy: 1e6 });
      const share = 2.5 * turnIn(WET).drunk;
      turnIn({ wetness: 1, share });
      plant.usual = plant.prices;
      const pieces = [...plant.pieces];
      const hasBareTip = pieces.some(isBareTip);
      let hasLost;
      do hasLost = turnIn({ wetness, share }).lost.length > 0; while (isUntilKept && hasLost);
      return { plant, hasBareTip, kept: pieces.map((piece) => plant.pieces.includes(piece)) };
    };
    let arrived = 0;
    for (let seed = 1; seed <= YOUNG_SEEDS; seed++) {
      // A plant drops one piece per turn, and of two that do not pay another may come first in dry ground.
      const twin = turnedIn(1, seed, { isUntilKept: true });
      if (!twin.hasBareTip) continue;
      // Ground that gives no full pressure, and ground that would not if it were a little drier.
      for (const wetness of [0.16, 0.41]) {
        const { plant, kept } = turnedIn(wetness, seed);
        if (plant.usual !== plant.prices) continue;
        arrived++;
        assert.ok(kept.every((isKept, i) => isKept || !twin.kept[i]),
          `${species.name} ${seed} dropped a piece at wetness ${wetness} that its twin in wet ground keeps`);
      }
    }
    assert.ok(arrived >= 8, `the prices of only ${arrived} plants of the ${species.name} with a bare tip arrived`);
  }
});

/** A bare tip and, from it down, the bare pieces that stand only for it. */
function standingFor(tip) {
  const chain = [tip];
  for (let { parent } = tip; parent.parent !== null; { parent } = parent) {
    if (parent.kids.length > 1 || parent.leaf !== null || parent.flower !== null) break;
    chain.push(parent);
  }
  return chain;
}

/** Whether each piece of a chain is worth its keep by what could grow on it, and on those above, at present prices. */
function areWorthKeeping(lib, { species, prices }, chain, options) {
  let worth = 0;
  for (const piece of chain) {
    const cost = species.stem.cost * piece.length_m + sum(Object.values(piece.paid));
    const keep = lib.pieceBurden(species, prices, piece.length_m) + species.mind.recover * cost * prices.energy.value;
    worth += Math.max(0, ...options.filter((option) => option.piece === piece).map(({ net }) => net)) - keep;
    if (worth <= 0) return false;
  }
  return true;
}

test('a bare piece stays while what could grow on it is worth its keep now, if not at the usual prices', async () => {
  const lib = await loadGrowth();
  for (const species of [...lib.SPECIES, lib.GRASS_TUFT]) {
    let bare = 0;
    for (let seed = 1; seed <= YOUNG_SEEDS; seed++) {
      const { plant, aroundIn, turnIn } = grownAlone(lib, species, seed, youngAge(seed));
      turnIn(WET);
      // Water so dear that nothing is worth it.
      const { energy, water } = plant.prices;
      plant.usual = { energy, water: { ...water, value: 1000 * water.value } };
      assert.ok(optionsIn(lib, plant, aroundIn(WET), plant.usual).every(({ piece, ratio }) =>
        piece === null || ratio <= 1));
      const chains = plant.pieces.filter(isBareTip).map(standingFor);
      // What the turn itself weighed: the thirst of each option makes its water dearer, which optionsIn leaves out.
      const options = turnIn(WET).options ?? [];
      const worthy = chains.filter((chain) => areWorthKeeping(lib, plant, chain, options));
      assert.ok(worthy.every(([tip]) => plant.pieces.includes(tip)), `${species.name} ${seed} dropped a piece`);
      bare += worthy.length;
    }
    assert.ok(bare >= 10, `only ${bare} bare tips of the ${species.name} are worth their keep`);
  }
});

test('a bare plant whose store covers a leaf gets one in wet ground and lives', async () => {
  const lib = await loadGrowth();
  for (const species of lib.SPECIES) {
    for (let seed = 1; seed <= 20; seed++) {
      const { plant, aroundIn, turnIn } = grownAlone(lib, species, seed, 20);
      const around = aroundIn(WET);
      for (const { piece, kind } of lib.organsOf(plant)) {
        lib.leaveOrgan(plant, around, lib.removeOrgan(piece, kind));
      }
      // What the plant uses while it builds comes on top.
      plant.energy = species.leaf.cost * species.leaf.size + lib.upkeepOf(plant);
      const label = `${species.name} ${seed}`;
      let hasLeaf = false;
      for (let turn = 0; turn < 180; turn++) {
        assert.ok(!turnIn(WET).hasDied, `${label} died in turn ${turn}`);
        hasLeaf ||= plant.pieces.some(({ leaf }) => leaf !== null);
        assert.ok(hasLeaf || turn < 30, `${label} has no leaf after 5 s`);
      }
    }
  }
});

test('a leaf photosynthesises just when its light is worth the water', async () => {
  const lib = await loadGrowth();
  const seen = { on: 0, off: 0 };
  for (const species of lib.SPECIES) {
    const { income, water, photo_share: share, size } = species.leaf;
    const lab = lib.createLab();
    const { plant } = lib.addPlant(lab, species, 1, 50, 50);
    lib.turnLab(lab);
    for (let turn = 0; turn < 60; turn++) {
      const { prices } = plant;
      const leaves = lib.organsOf(plant).filter(({ kind }) => kind === 'leaf');
      lib.turnLab(lab);
      for (const { light, need, makesEnergy } of leaves) {
        const pays = prices.energy.value * income * light > prices.water.value * water * share;
        assert.equal(makesEnergy, pays, `${species.name}, light ${light}`);
        near(need, water * size * (pays ? 1 : 1 - share), 'need');
        seen[pays ? 'on' : 'off']++;
      }
    }
  }
  assert.ok(seen.on > 20 && seen.off > 20, JSON.stringify(seen));
});

test('flowers without water make no seeds', async () => {
  const lib = await loadGrowth();
  for (const species of lib.SPECIES) {
    const { plant, turnIn } = grownAlone(lib, species, 1, 60);
    plant.energy = 5;
    assert.ok(turnIn(WET).books.seeds > 0, `the ${species.name} makes no seeds in wet ground`);
    plant.energy = 5;
    assert.equal(turnIn(DRY).books.seeds, 0, `dry flowers of the ${species.name} made seeds`);
    assert.ok(lib.organsOf(plant).some(({ kind }) => kind === 'flower'));
  }
});

/** Worth per water by hand, where `others` flowers count beside the one that is ranked. */
function ranksByHand({ species, usual: { energy } }, leaves, others) {
  const { leaf, flower, seed } = species;
  const met = others * flower.seed_rate / (seed.wish * leaves * leaf.size);
  const need = (1 + Math.exp(-seed.offset)) / (1 + Math.exp(seed.steepness * met - seed.offset));
  const used = flower.upkeep + flower.seed_rate * seed.cost;
  return ({ kind, grownLight }) => (kind === 'leaf'
    ? energy.value * (leaf.income * grownLight - leaf.upkeep) / leaf.water
    : need * grownLight * flower.worth * (flower.cost * energy.rate + used) / flower.water);
}

/** Which of the organs get water this turn with a given rank; the plant's turn then does all this again. */
function servedBy(lib, plant, around, organs, rankOf) {
  lib.growShade(plant, around);
  lib.readLight(plant, around);
  for (const organ of organs) {
    if (organ.kind === 'leaf') organ.makesEnergy = lib.leafPays(plant.species, plant.prices, organ.light);
  }
  lib.serveWater(plant, around.soil, rankOf);
  return organs.map(({ isServed }) => isServed);
}

test('in a shortage a flower ranks by all other flowers, built or begun, and not by itself', async () => {
  const lib = await loadGrowth();
  const seen = { refused: 0, begun: 0, byItself: 0, byBuilt: 0 };
  for (const species of lib.SPECIES) {
    for (let seed = 1; seed <= 30; seed++) {
      const { plant, aroundIn, turnIn } = grownAlone(lib, species, seed, 20);
      const chance = chanceFrom(lib, seed);
      const { drunk } = turnIn(WET);
      for (let round = 0; round < 12; round++) {
        // So that flowers rank among the leaves, now higher and now lower.
        plant.species = lib.changeSpecies(species, { flower: { worth: species.flower.worth * 0.1 * 20 ** chance() } });
        const empty = plant.pieces.find(({ place, leaf, flower }) => place > 0 && leaf === null && flower === null);
        if (empty !== undefined) empty.paid.flower = round % 2 === 0 ? 0 : 0.01;
        const organs = lib.organsOf(plant);
        for (const organ of organs) organ.health = 1;
        const around = aroundIn({ wetness: 1, share: (0.3 + 0.6 * chance()) * drunk });
        const built = organs.filter(({ kind }) => kind === 'flower').length;
        const begun = plant.pieces.filter(({ flower, paid }) => flower === null && paid.flower > 0).length;
        const servedWith = (others) =>
          servedBy(lib, plant, around, organs, ranksByHand(plant, organs.length - built, others));
        const isOther = (others) => String(servedWith(others)) !== String(expected);
        const expected = servedWith(built + begun - 1);
        seen.byItself += isOther(built + begun);
        seen.byBuilt += isOther(built - 1);
        seen.refused += organs.some(({ kind }, i) => kind === 'flower' && !expected[i]);
        seen.begun += begun > 0;
        turnIn(around.soil);
        assert.deepEqual(organs.map(({ isServed }) => isServed), expected, `${species.name} ${seed}, round ${round}`);
      }
    }
  }
  // Where counting otherwise would serve others, the turn can tell.
  assert.ok(Object.values(seen).every((number) => number >= 5), JSON.stringify(seen));
});

test('what plants drink leaves the ground, whoever comes first', async () => {
  const lib = await loadGrowth();
  const grow = (order) => {
    const lab = lib.createLab({ rain: 0.006, full: 0.06, extinction: 0 });
    for (const x of order) lib.addPlant(lab, lib.STOCK, 7, x, 50);
    let drunk = 0;
    for (let turn = 0; turn < 240; turn++) {
      const before = lab.water.map((water) =>
        Math.min(lab.full, water * 2 ** (-lib.TURN_S / 4) + lab.rain * lib.TURN_S));
      lib.turnLab(lab);
      const taken = sum(lab.grown.map((grown) => grown.turn.drunk)) * lib.TURN_S;
      near(sum(before) - sum(lab.water), taken, `turn ${turn}, water of the ground`);
      assert.ok(lab.water.every((water) => water >= -1e-12), `turn ${turn}: a cell holds less than nothing`);
      drunk += taken;
    }
    return { drunk, prints: new Map(lab.grown.map(({ x, plant }) => [x, lib.printOf(plant)])) };
  };
  const [one, other] = [grow([25, 75]), grow([75, 25])];
  near(one.drunk, other.drunk, 'water drunk');
  for (const x of [25, 75]) assert.equal(one.prints.get(x), other.prints.get(x), `plant at ${x} mm`);
  assert.equal(one.prints.get(25), one.prints.get(75), 'equal plants on equal ground');
});

test('a seedling has one piece with its leaf in the light map, and a dead plant leaves nothing there', async () => {
  const lib = await loadGrowth();
  for (const species of lib.SPECIES) {
    const lab = lib.createLab({ rain: 0 });
    const { plant } = lib.addPlant(lab, species, 3, 50, 50);
    const organs = lib.organsOf(plant);
    assert.deepEqual([plant.pieces.length, organs.length, organs[0].kind, plant.rings, plant.energy],
      [2, 1, 'leaf', 1, species.mind.start]);
    assert.ok(organs[0].slot >= 0);
    lib.runUntil(lab, 60);
    assert.equal(lab.grown.length, 0, `a ${species.name} lives without water`);
    assert.ok(lab.map.shade.every((shade) => shade === 0), `a dead ${species.name} shades`);
  }
});

test('a resting plant decides again as soon as anything a plan could see has changed', async () => {
  const lib = await loadGrowth();
  const soil = { wetness: 1, share: 1 };
  for (const species of lib.SPECIES) {
    const lab = lib.createLab();
    const around = { map: lab.map, own: lab.own, place: { x: 50, y: 50, rotation: 0, mmPerModelMetre: 1000 }, time: 0,
      soil, soilMore: soil, soilLess: soil };
    const plant = lib.createPlant(species, 1, around);
    const rests = (changes = {}) => {
      around.time += lib.TURN_S;
      return lib.takeTurn(plant, { ...around, ...changes }, lib.TURN_S).hasRested;
    };
    const settle = () => {
      for (let turn = 0; turn < 3000; turn++) if (rests()) return;
      assert.fail(`the ${species.name} never rests`);
    };
    const wakes = (label, changes) => {
      settle();
      assert.ok(rests(), `the ${species.name} does not stay at rest`);
      assert.ok(!rests(changes()), `the ${species.name} rests although ${label}`);
    };
    wakes('a ring more would bring less', () => ({ soilMore: { wetness: 1, share: 0 } }));
    wakes('a ring less would bring less', () => ({ soilLess: { wetness: 1, share: 0 } }));
    wakes('the ground is drier', () => ({ soil: { wetness: 0.39, share: 1 } }));
    wakes('the light falls differently', () => { lab.map.extinction *= 1.01; return {}; });
    // Too far away to shade any of its leaves now.
    wakes('something else grows', () => { lib.addPlant(lab, species, 2, 250, 250); return {}; });
  }
});

test('a resting plant also decides again when a change leaves its supply and its prices as they are', async () => {
  const lib = await loadGrowth();
  for (const species of lib.SPECIES) {
    /** A turn of a settled plant after a change; its prices and supply must not show it. */
    const wakes = (label, kind, soil, change) => {
      const { plant, aroundIn } = grownAlone(lib, kind, 1, 60);
      const around = aroundIn(soil);
      let { time } = around;
      const rests = (seen) => {
        time += lib.TURN_S;
        return lib.takeTurn(plant, { ...seen, time }, lib.TURN_S).hasRested;
      };
      let turn = 0;
      while (!rests(around)) assert.ok(turn++ < 3000, `the ${species.name} never rests`);
      assert.ok(rests(around), `the ${species.name} does not stay at rest`);
      const shownBy = () => [plant.prices, plant.usual, lib.supplyWith(plant, around.soil, plant.rings)];
      const before = structuredClone(shownBy());
      const changed = change(around, plant);
      assert.ok(!rests(changed), `the ${species.name} rests although ${label}`);
      assert.deepEqual([plant.prices, plant.usual, lib.supplyWith(plant, changed.soil, plant.rings)], before, label);
    };
    const { drunk } = grownAlone(lib, species, 1, 60).turnIn(WET);
    const share = 1.05 * drunk;
    wakes('pressure falls', species, { wetness: 1, share },
      (around) => ({ ...around, soil: { wetness: 0.39, share } }));
    wakes('pressure would fall if the ground dried a little', species, { wetness: 1, share },
      (around) => ({ ...around, soil: { wetness: 0.5, share } }));
    wakes('its rings would bring less in full ground', species, { wetness: 0.3, share: 1 }, (around, plant) => ({
      ...around, soil: { wetness: 0.3, share: 1.2 * lib.supplyWith(plant, around.soil, plant.rings) },
    }));
    wakes('a ring more would bring less in full ground', species, { wetness: 0.3, share: 1 }, (around, plant) => {
      // Enough for all that a ring more brings in drier ground.
      const share = 1.2 * lib.supplyWith(plant, { wetness: 0.75 * 0.3, share: 1 }, plant.rings + 1);
      return { ...around, soilMore: { wetness: 0.3, share } };
    });
    // With so much energy its price stays the same, whatever the light.
    const rich = lib.changeSpecies(species, { leaf: { income: 50 * species.leaf.income } });
    wakes('the light falls differently', rich, WET, (around) => {
      around.map.extinction *= 1.01;
      return around;
    });
  }
});

test('a turn says what its decision weighed, and null where it made none', async () => {
  const lib = await loadGrowth();
  const lab = lib.createLab();
  const grown = lib.addPlant(lab, lib.STOCK, 3, lib.MIDDLE_MM, lib.MIDDLE_MM);
  const seen = { rested: 0, withered: 0, built: 0, weighed: 0 };
  const rain = lab.rain;
  for (let turn = 0; turn < 1500 && lab.grown.length > 0; turn++) {
    // Long enough for a settled plant to rest, then a drought that kills it.
    lab.rain = turn < 1200 ? rain : 0;
    const before = new Set(grown.plant.pieces);
    const organs = new Set(lib.organsOf(grown.plant));
    const { rings } = grown.plant;
    lib.turnLab(lab);
    const { options, hasRested, hasDied, lost } = grown.turn;
    if (hasRested || hasDied) assert.equal(options, null);
    if (hasRested) seen.rested++;
    if (options === null) {
      if (!hasRested) {
        // A root ring that withers is a loss without a lost part.
        const hasLost = lost.length > 0 || hasDied || grown.plant.rings < rings;
        assert.ok(hasLost, `turn ${turn} decided nothing without a loss`);
        seen.withered++;
      }
      continue;
    }
    seen.weighed++;
    assert.equal(options.at(-1).action, 'ring');
    // Weighed before anything was built: no option on a piece of this turn.
    for (const { piece } of options) assert.ok(piece === null || before.has(piece), `turn ${turn}`);
    for (const { kind, piece } of lib.organsOf(grown.plant).filter((organ) => !organs.has(organ))) {
      seen.built++;
      assert.ok(options.some((o) => o.piece === piece && o.action === kind && o.ratio > 1), `turn ${turn}: ${kind}`);
    }
  }
  assert.ok(Object.values(seen).every((count) => count > 0), JSON.stringify(seen));
});
