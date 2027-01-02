// The life of one plant, turn by turn: it takes in light and water, pays for what it has, loses what it cannot keep,
// makes seeds, and then decides what to drop or to build. The world hands it an Around and gets back what it drank and
// the seeds that are ripe. Units as in species.mjs. Pure module; a plant and the light map are changed in place.

import { invest } from './choice.mjs';
import { die, dropRing, dropWorst, isDead, wither } from './losses.mjs';
import { serveWater, spendEnergy } from './network.mjs';
import { inFullGround, outlookOf } from './outlook.mjs';
import { findOptions } from './plan.mjs';
import { createShade, enterOrgan, growShade, readLight } from './shade.mjs';
import { organWater } from './species.mjs';
import {
  addLeaf, addPiece, countFlowers, createTree, drawDirection, leafAreaOf, organsOf, pieceFrom,
} from './tree.mjs';
import { averaged, flowerWorthPerWater, leafPays, leafWorthPerWater, pricesOf, seedNeed } from './worth.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./tree.mjs').Around} Around */
/** @typedef {import('./worth.mjs').Prices} Prices */
/** @typedef {import('./plan.mjs').Piece} Piece */
/** @typedef {import('./network.mjs').Organ & import('./shade.mjs').Lit} Organ on a piece, as `leaf` or `flower` */

/**
 * A piece or organ built in a turn has no light, flow, pressure or `isServed` until readLight and serveWater write them
 * in the next one.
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
 * @property {import('./losses.mjs').Loss['lost']} lost every organ and piece that left the plant in this turn, by
 *   withering, dropping or its death; of a dead plant also the pieces that still stood, without the crown
 * @property {readonly import('./plan.mjs').Option[] | null} options what the decision of this turn weighed, before
 *   anything was built or dropped; null on a turn without a decision (rested, something withered, died)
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

/** Light falls on the plant, and each leaf settles whether it photosynthesises. A seedling knows no prices yet. */
function catchLight(plant, around) {
  const { species, prices } = plant;
  growShade(plant, around);
  readLight(plant, around);
  for (const organ of organsOf(plant)) {
    if (organ.kind === 'leaf') organ.makesEnergy = prices === null || leafPays(species, prices, organ.light);
  }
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

/** @returns {(supply: number, more: number) => Prices} with its present energy, wanting `more` water per s than now */
function pricesFor(plant, { income, upkeep }) {
  const { species, energy } = plant;
  const thirst = thirstOf(plant);
  return (supply, more) => pricesOf(species, { energy, income, upkeep, supply, wanted: thirst + more });
}

const numbersOf = ({ energy, water }) => [energy.value, energy.rate, water.value, water.rate];

/**
 * Notes the prices of the moment and the averaged ones. These only ever come closer to steady ones, so that without an
 * end to it a settled plant would never see the same prices twice and never rest. While prices still move the average
 * is left alone: it would otherwise follow a slow drought step by step.
 */
function learnPrices(plant, now, dt) {
  const usual = averaged(plant.usual, now, dt, plant.species.mind.memory_s);
  const present = numbersOf(now);
  const isSteady = plant.prices !== null && numbersOf(plant.prices).every((number, i) => number === present[i]);
  const hasArrived = isSteady &&
    numbersOf(usual).every((number, i) => Math.abs(number - present[i]) <= ARRIVED * present[i]);
  plant.prices = now;
  plant.usual = hasArrived ? now : usual;
}

/** Open flowers make seeds from what the store can spare. Returns the energy spent and the seeds that are whole. */
function makeSeeds(plant, time, upkeep, dt) {
  const { flower, seed } = plant.species;
  const open = organsOf(plant)
    .filter(({ kind, isServed, birth }) => kind === 'flower' && isServed && time - birth > flower.open_s).length;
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
 * plans depend on the map alone; pressures hold what the ground gives and what is served. The share of the ground shows
 * only in the supplies of the outlook: by itself it changes on every turn.
 * @returns {readonly unknown[]}
 */
function seenBy({ species, pieces, prices, usual }, { map, place }, outlook) {
  return [
    species, map, map.changes, map.extinction, place.x, place.y, place.rotation, place.mmPerModelMetre,
    ...numbersOf(prices), ...numbersOf(usual), ...Object.values(outlook), ...pieces.map(({ pressure }) => pressure),
  ];
}

/**
 * Drops one thing that no longer pays, or else builds. What could still grow is judged at both prices, as what stands
 * is (GR11), so before a drop the options are searched again, at the usual prices and in full ground; only those of the
 * moment are built. The averaged prices are a memory of many turns and do not say what more thirst would make of them,
 * so they stay as they are. This second look is the kinder one: it keeps a bare piece until the averaged prices have
 * arrived, and for good in ground that stays too dry to ever build on it. It is left out where both have arrived.
 */
function decide(plant, around, outlook, pricesWith, dt) {
  const { prices, usual } = plant;
  const options = findOptions(plant, around, outlook, prices, pricesWith);
  const inFull = inFullGround(outlook);
  const isUsual = usual === prices && outlook.pressureToBuild === inFull.pressureToBuild;
  const branch = dropWorst(plant, around, options, prices,
    () => (isUsual ? [] : findOptions(plant, around, inFull, usual)));
  const loss = branch.hasLost ? branch : dropRing(plant, outlook);
  const { spent, isActive } = loss.hasLost ? { spent: 0, isActive: true } : invest(plant, around, options, dt);
  return { spent, returned: loss.returned, lost: loss.lost, isIdle: !isActive, options };
}

const NOT_DECIDED = Object.freeze(
  { spent: 0, returned: 0, lost: Object.freeze([]), hasRested: false, options: null },
);

/**
 * One decision, or none: a decision that does nothing leaves the plant as it was, random numbers included, so the same
 * plant that sees exactly the same again would do nothing again, and rests.
 */
function decideOrRest(plant, around, outlook, pricesWith, dt) {
  const seen = seenBy(plant, around, outlook);
  const { idle } = plant;
  if (idle !== null && idle.length === seen.length && idle.every((value, i) => value === seen[i])) {
    return { ...NOT_DECIDED, hasRested: true };
  }
  const { spent, returned, lost, isIdle, options } = decide(plant, around, outlook, pricesWith, dt);
  plant.idle = isIdle ? seen : null;
  return { spent, returned, lost, hasRested: false, options };
}

/**
 * @param {Plant} plant alive
 * @param {Around} around soils for its rings as they are now
 * @param {number} dt s since its last turn
 * @returns {Turn}
 */
export function takeTurn(plant, around, dt) {
  const ringsBefore = plant.rings;
  catchLight(plant, around);
  const drunk = serveWater(plant, around.soil, rankIn(plant));
  const flows = spendEnergy(plant, dt);
  const outlook = outlookOf(plant, around);
  const pricesAt = pricesFor(plant, flows);
  learnPrices(plant, pricesAt(outlook.now, 0), dt);
  const pricesWith = (more) => pricesAt(outlook.dried, more);
  const withered = wither(plant, around, flows.missed, dt);
  const hasDied = isDead(plant);
  const leftByDeath = hasDied ? die(plant, around) : [];
  const seeds = makeSeeds(plant, around.time, flows.upkeep, dt);
  // After a loss, light, flows and prices are those of a plant that is no more. It decides on its next turn.
  if (withered.hasLost) plant.idle = null;
  const decided = withered.hasLost || hasDied ? NOT_DECIDED : decideOrRest(plant, around, outlook, pricesWith, dt);
  return {
    drunk, ripe: seeds.ripe, hasDied, haveRingsChanged: plant.rings !== ringsBefore, hasRested: decided.hasRested,
    lost: [...withered.lost, ...leftByDeath, ...decided.lost], options: decided.options,
    books: {
      made: flows.made, lost: flows.lost, paid: flows.paid, spent: decided.spent, seeds: seeds.spent,
      returned: withered.returned + decided.returned,
    },
  };
}
