// The life of one plant, turn by turn: it takes in light and water, pays for what it has, loses what it cannot keep,
// makes seeds, and then decides what to drop or to build. The world hands it an Around and gets back what it drank and
// the seeds that are ripe. Units as in species.mjs. Pure module; a plant and the light map are changed in place.

import { invest } from './choice.mjs';
import { die, dropRing, dropWorst, isDead, wither } from './losses.mjs';
import { asFull, atBase, serveWater, spendEnergy, supplyWith } from './network.mjs';
import { findOptions, soilToBuildIn } from './plan.mjs';
import { createShade, enterOrgan, growShade, readLight } from './shade.mjs';
import { organWater } from './species.mjs';
import {
  addLeaf, addPiece, countFlowers, createTree, drawDirection, leafAreaOf, organsOf, pieceFrom,
} from './tree.mjs';
import { averaged, flowerWorthPerWater, leafPays, leafWorthPerWater, pricesOf, seedNeed } from './worth.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./tree.mjs').Around} Around */
/** @typedef {import('./tree.mjs').Soil} Soil */
/** @typedef {import('./worth.mjs').Prices} Prices */
/** @typedef {import('./plan.mjs').Piece} Piece */
/** @typedef {import('./network.mjs').Organ & import('./shade.mjs').Lit} Organ on a piece, as `leaf` or `flower` */

/**
 * @typedef {object} Plant
 * @property {Readonly<Species>} species
 * @property {Piece[]} pieces the crown first, parents before their children; each holds its leaf or flower, an Organ
 * @property {Uint32Array} random state of its own random numbers
 * @property {number} rings of roots
 * @property {number} ringPaid energy paid towards the next ring
 * @property {number} rootHealth of the outer ring, 1 when well
 * @property {number} energy in its store
 * @property {number} seeds begun and not ripe yet, below 1
 * @property {import('./shade.mjs').Shade} shade its blades in the light map
 * @property {Prices | null} prices of its last turn, null before the first
 * @property {Prices | null} usual the averaged ones
 * @property {readonly unknown[] | null} idle all that its last decision went by, if that found nothing to do; null
 *   makes it decide
 */

/**
 * Energy that came and went in one turn: the store holds what it held before + made - lost - paid - spent - seeds +
 * returned.
 * @typedef {object} Books
 * @property {number} made by the leaves
 * @property {number} lost to a full store
 * @property {number} paid for upkeep
 * @property {number} spent on building
 * @property {number} seeds spent on them
 * @property {number} returned from what was lost or dropped
 */
/**
 * @typedef {object} Turn
 * @property {number} drunk water per s, to be taken from the ground
 * @property {number} ripe whole seeds to be sown
 * @property {boolean} hasDied it then is out of the light map and takes no more turns
 * @property {boolean} haveRingsChanged
 * @property {boolean} hasRested whether it skipped a decision that would have done nothing
 * @property {Books} books
 */

/** How close the averaged prices must be to steady ones, as a share of these, to count as arrived. */
const ARRIVED = 0.01;

/**
 * @param {Readonly<Species>} species
 * @param {number} seed integer in [0, 2^32 - 1]
 * @param {Pick<Around, 'map' | 'place' | 'time'>} around
 * @returns {Plant} a seedling of one piece with its leaf, which is in the light map
 */
export function createPlant(species, seed, around) {
  const plant = {
    ...createTree(species, seed, around.time), rings: 1, ringPaid: 0, rootHealth: 1, energy: species.mind.start,
    seeds: 0, shade: createShade(), prices: null, usual: null, idle: null,
  };
  const [crown] = plant.pieces;
  const piece = pieceFrom(species, crown, drawDirection(plant, crown, 'stem'), 'stem', around.time);
  enterOrgan(plant, around, addLeaf(plant, addPiece(plant, piece), around.time));
  return plant;
}

const leavesOf = ({ pieces }) => pieces.map(({ leaf }) => leaf).filter((leaf) => leaf !== null);
const flowersOf = ({ pieces }) => pieces.map(({ flower }) => flower).filter((flower) => flower !== null);

/** Light falls on the plant, and each leaf settles whether it photosynthesises. A seedling knows no prices yet. */
function catchLight(plant, around) {
  const { species, prices } = plant;
  growShade(plant, around);
  readLight(plant, around);
  for (const leaf of leavesOf(plant)) leaf.makesEnergy = prices === null || leafPays(species, prices, leaf.light);
}

/**
 * Worth of an organ per water at the usual prices, full grown, or a young leaf would be left to dry for being young.
 * A flower being paid for counts against the others, as where it was chosen.
 * @returns {(organ: Organ) => number}
 */
function rankIn(plant) {
  const { species, usual } = plant;
  // Before its first prices a plant has a single organ, and nothing to rank.
  if (usual === null) return () => 0;
  const need = seedNeed(species, leafAreaOf(plant), countFlowers(plant) - 1);
  return ({ kind, grownLight: light }) => (kind === 'leaf' ? leafWorthPerWater(species, usual, light)
    : flowerWorthPerWater(species, usual, { need, light }));
}

/** Water per s that the whole plant would drink with every leaf photosynthesising. */
function thirstOf({ species, rings, pieces }) {
  const { root, stem } = species;
  const organs = ({ leaf, flower }) => (leaf === null ? 0 : organWater(species, 'leaf')) +
    (flower === null ? 0 : organWater(species, 'flower'));
  return pieces.reduce((sum, piece) => sum + stem.water * piece.length_m + organs(piece), root.water * rings);
}

const numbersOf = ({ energy, water }) => [energy.value, energy.rate, water.value, water.rate];

/**
 * Prices of the moment and the averaged ones. These only ever come closer to steady ones, so that without an end to it
 * a settled plant would never see the same prices twice and never rest. While prices still move the average is left
 * alone: it would otherwise follow a slow drought step by step.
 *
 * What is not built yet will drink, and so dry the ground. Its prices go by the supply of that drier ground, as its
 * pressure does in findOptions: by the ground as it is, a leaf looks cheap in poor ground, is built, water gets dear,
 * the leaf goes and is built again for ever.
 * @returns {import('./plan.mjs').PricesWith} for what is not built yet
 */
function learnPrices(plant, { soil }, { income, upkeep }, dt) {
  const { species, rings, energy } = plant;
  const pricesFor = (ground, wanted) =>
    pricesOf(species, { energy, income, upkeep, supply: supplyWith(plant, ground, rings), wanted });
  const wanted = thirstOf(plant);
  const now = pricesFor(soil, wanted);
  const usual = averaged(plant.usual, now, dt, species.mind.memory_s);
  const present = numbersOf(now);
  const isSteady = plant.prices !== null && numbersOf(plant.prices).every((number, i) => number === present[i]);
  const hasArrived = isSteady &&
    numbersOf(usual).every((number, i) => Math.abs(number - present[i]) <= ARRIVED * present[i]);
  plant.prices = now;
  plant.usual = hasArrived ? now : usual;
  return (more) => pricesFor(soilToBuildIn(soil), wanted + more);
}

/** Open flowers make seeds from what the store can spare. Returns the energy spent and the seeds that are whole. */
function makeSeeds(plant, time, upkeep, dt) {
  const { flower, seed } = plant.species;
  const open = flowersOf(plant).filter(({ isServed, birth }) => isServed && time - birth > flower.open_s).length;
  const spare = Math.max(0, plant.energy - upkeep * seed.reserve_s);
  const spent = Math.min(spare, open * flower.seed_rate * seed.cost * dt);
  plant.energy -= spent;
  const seeds = plant.seeds + spent / seed.cost;
  const ripe = Math.floor(seeds);
  plant.seeds = seeds - ripe;
  return { spent, ripe };
}

/**
 * All that a decision goes by and that can change while the plant itself stays as it is. Its light and that of its
 * plans depend on the map alone; pressures hold what the ground gives and what is served. The ground counts as prices,
 * plans and rings judge it. Its share shows only in the supplies: by itself it changes on every turn.
 * @returns {readonly unknown[]}
 */
function seenBy(plant, { map, place, soil, soilMore, soilLess }) {
  const { species, pieces, rings, prices, usual } = plant;
  const toBuildIn = soilToBuildIn(soil);
  return [
    species, map, map.changes, map.extinction, place.x, place.y, place.rotation, place.mmPerModelMetre,
    ...numbersOf(prices), ...numbersOf(usual), supplyWith(plant, soil, rings), atBase(toBuildIn.wetness),
    supplyWith(plant, toBuildIn, rings), supplyWith(plant, soilToBuildIn(soilMore), rings + 1),
    supplyWith(plant, asFull(soil), rings), supplyWith(plant, asFull(soilLess), rings - 1),
    supplyWith(plant, asFull(soilMore), rings + 1),
    ...pieces.map(({ pressure }) => pressure),
  ];
}

/**
 * Drops one thing that no longer pays, or else builds. What could still grow is judged at both prices, as what stands
 * is (GR11), so the options are searched twice unless both searches would be the same; only those of the moment are
 * built. The averaged prices are a memory of many turns and do not say what more thirst would make of them, so they
 * stay as they are: that can keep a piece for a while, until they arrive, but builds nothing. They go with the pressure
 * of full ground: in dry ground no plan holds, and a short want would cost one healthy piece per turn.
 */
function decide(plant, around, pricesWith, dt) {
  const { prices, usual } = plant;
  const options = findOptions(plant, around, prices, pricesWith);
  const inWet = { ...around, soil: asFull(around.soil) };
  const isUsual = usual === prices && atBase(soilToBuildIn(around.soil).wetness) === atBase(1);
  const prospects = isUsual ? options : [...options, ...findOptions(plant, inWet, usual)];
  const branch = dropWorst(plant, around, prospects, prices);
  const loss = branch.hasLost ? branch : dropRing(plant, around);
  const { spent, isActive } = loss.hasLost ? { spent: 0, isActive: true } : invest(plant, around, options, dt);
  return { spent, returned: loss.returned, isIdle: !isActive };
}

/**
 * One decision, or none: a decision that does nothing leaves the plant as it was, random numbers included, so the same
 * plant that sees exactly the same again would do nothing again, and rests.
 */
function decideOrRest(plant, around, pricesWith, dt) {
  const seen = seenBy(plant, around);
  const { idle } = plant;
  if (idle !== null && idle.length === seen.length && idle.every((value, i) => value === seen[i])) {
    return { spent: 0, returned: 0, hasRested: true };
  }
  const { spent, returned, isIdle } = decide(plant, around, pricesWith, dt);
  plant.idle = isIdle ? seen : null;
  return { spent, returned, hasRested: false };
}

const NOT_DECIDED = Object.freeze({ spent: 0, returned: 0, hasRested: false });

/**
 * @param {Plant} plant alive
 * @param {Around} around soils for its rings as they are now
 * @param {number} dt s since its last turn
 * @returns {Turn}
 */
export function takeTurn(plant, around, dt) {
  const ringsBefore = plant.rings;
  catchLight(plant, around);
  const { drunk, areRootsServed } = serveWater(plant, around.soil, rankIn(plant));
  const flows = spendEnergy(plant, dt);
  const pricesWith = learnPrices(plant, around, flows, dt);
  const withered = wither(plant, around, { areRootsServed, missed: flows.missed }, dt);
  const hasDied = isDead(plant);
  if (hasDied) die(plant, around);
  const seeds = makeSeeds(plant, around.time, flows.upkeep, dt);
  // After a loss, light, flows and prices are those of a plant that is no more. It decides on its next turn.
  if (withered.hasLost) plant.idle = null;
  const decided = withered.hasLost || hasDied ? NOT_DECIDED : decideOrRest(plant, around, pricesWith, dt);
  return {
    drunk, ripe: seeds.ripe, hasDied, haveRingsChanged: plant.rings !== ringsBefore, hasRested: decided.hasRested,
    books: {
      made: flows.made, lost: flows.lost, paid: flows.paid, spent: decided.spent, seeds: seeds.spent,
      returned: withered.returned + decided.returned,
    },
  };
}
