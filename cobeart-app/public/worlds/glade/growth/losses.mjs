// What a plant loses: organs, pieces and root rings that wither without water or energy, and those it gives up as they
// no longer pay. A share of what they cost comes back into the store. Also when a plant is dead. The functions change
// the plant and the light map in place. Pure module.

import { storeOf } from './network.mjs';
import { leaveOrgan, takenByGrown } from './shade.mjs';
import { allows, organCost } from './species.mjs';
import {
  countFlowers, growthFrom, leafAreaOf, mayCarry, nextPlace, organsOf, removeBranch, removeOrgan,
} from './tree.mjs';
import { flowerWorth, leafWorth, pieceBurden, ringCost, ringWorth, seedNeed } from './worth.mjs';

/** @typedef {import('./tree.mjs').Piece} Piece */
/** @typedef {import('./tree.mjs').Organ} Organ */
/** @typedef {import('./tree.mjs').Around} Around */
/** @typedef {import('./worth.mjs').Prices} Prices */
/** @typedef {import('./plan.mjs').Option} Option */
/**
 * What this module needs of a plant beside its organs, pieces, rings and store.
 * @typedef {object} Condition
 * @property {number} ringPaid energy paid towards the next ring
 * @property {number} rootHealth of the outer ring, 1 when well
 * @property {Prices} usual the averaged prices
 */
/** @typedef {import('./network.mjs').RootedTree & import('./shade.mjs').ShadedTree & Condition} WitheringPlant */
/**
 * What one function of this module took from the plant.
 * @typedef {object} Loss
 * @property {boolean} hasLost also true if only a ring went
 * @property {number} returned the energy that really came back into the store
 * @property {readonly (Organ | Piece)[]} lost the organs and pieces that left the plant, as they were: with health 0
 *   what withered, with what it had left what was dropped. A piece still holds its organs and its parent
 */

/** Health that something in want of nothing regains per s: it remembers a drought for some seconds. */
const HEAL_PER_S = 0.1;
/** What is worth less than this is dropped. Below 0, so that rounding never drops what just breaks even. */
const DROP_BELOW = -1e-6;
/** @type {Readonly<Loss>} */
const NO_LOSS = Object.freeze({ hasLost: false, returned: 0, lost: Object.freeze([]) });

// What comes back

/** Energy that lies in a piece itself: its cost and what was paid towards things not built on it yet. */
const pieceCost = ({ stem }, { length_m: length, paid }) =>
  stem.cost * length + paid.leaf + paid.flower + paid.stem + paid.branch;

/** Called after the loss, as that makes the store smaller. A store above its limit is not cut. */
function giveBack(plant, cost) {
  const room = Math.max(0, storeOf(plant) - plant.energy);
  const returned = Math.min(room, plant.species.mind.recover * cost);
  plant.energy += returned;
  return returned;
}

/** @returns {Loss} */
function loseOrgan(plant, around, { piece, kind }) {
  const organ = removeOrgan(piece, kind);
  leaveOrgan(plant, around, organ);
  return { hasLost: true, returned: giveBack(plant, organCost(plant.species, kind)), lost: [organ] };
}

/** @returns {Loss} the piece with all it carries */
function losePiece(plant, around, piece) {
  const { species } = plant;
  const gone = removeBranch(plant, piece);
  const organs = organsOf({ pieces: gone });
  for (const organ of organs) leaveOrgan(plant, around, organ);
  const returned = giveBack(plant, gone.reduce((sum, each) => sum + pieceCost(species, each), 0) +
    organs.reduce((sum, organ) => sum + organCost(species, organ.kind), 0));
  return { hasLost: true, returned, lost: [...gone, ...organs] };
}

/** @returns {Loss} */
function loseRing(plant) {
  const cost = ringCost(plant.species, plant.rings) + plant.ringPaid;
  plant.rings--;
  plant.ringPaid = 0;
  plant.rootHealth = 1;
  return { hasLost: true, returned: giveBack(plant, cost), lost: [] };
}

// Withering

const healthAfter = (health, harm, dt) => (harm > 0 ? health - harm : Math.min(1, health + HEAL_PER_S * dt));

/**
 * Takes health from what gets no water or energy, gives it back to the rest, and removes what has none left. A piece
 * that carries something stands, so a bare stem goes from its tip down. The roots lose one ring after the other.
 * @param {WitheringPlant} plant as serveWater and spendEnergy left it
 * @param {Pick<Around, 'map'>} around
 * @param {number} missed share of the upkeep, from spendEnergy
 * @param {number} dt s
 * @returns {Loss}
 */
export function wither(plant, around, missed, dt) {
  const { pace, root } = plant.species;
  const harmTo = (isServed, missedEnergy, wiltWater) =>
    (isServed ? 0 : dt / wiltWater) + missedEnergy * dt / pace.wilt_energy_s;
  /** @type {Loss[]} */
  const losses = [];

  for (const organ of organsOf(plant)) {
    organ.health = healthAfter(organ.health, harmTo(organ.isServed, organ.missedEnergy, pace.wilt_water_s), dt);
    if (organ.health <= 0) losses.push(loseOrgan(plant, around, organ));
  }
  for (const piece of plant.pieces.slice(1).reverse()) {
    const isBare = piece.kids.length === 0 && piece.leaf === null && piece.flower === null;
    const harm = isBare ? harmTo(piece.isServed, missed, pace.wilt_water_s) : 0;
    piece.health = healthAfter(piece.health, harm, dt);
    if (piece.health <= 0) losses.push(losePiece(plant, around, piece));
  }
  if (plant.rings > 0) {
    plant.rootHealth = healthAfter(plant.rootHealth, harmTo(plant.pieces[0].isServed, missed, root.wilt_s), dt);
    if (plant.rootHealth <= 0) losses.push(loseRing(plant));
  }
  return losses.length === 0 ? NO_LOSS : {
    hasLost: true, returned: losses.reduce((sum, loss) => sum + loss.returned, 0),
    lost: losses.flatMap(({ lost }) => lost),
  };
}

// Dropping on purpose

/** @returns {(organ: Organ) => number} worth of an organ full grown, less what comes back of it */
function organJudge(plant, around, atBest) {
  const { species } = plant;
  const need = seedNeed(species, leafAreaOf(plant), countFlowers(plant) - 1);
  return (organ) => {
    const light = organ.grownLight;
    const taken = takenByGrown(plant, around, organ);
    const back = species.mind.recover * organCost(species, organ.kind);
    return atBest((prices) => (organ.kind === 'leaf' ? leafWorth(species, prices, light - taken, 0)
      : flowerWorth(species, prices, { need, light, taken, delay: 0 })) - back * prices.energy.value);
  };
}

/**
 * Drops the leaf, flower or piece, the piece with all it carries, that is worth least, if that is less than nothing
 * (GR11). What pays at the usual prices or at those of the moment stays.
 *
 * `findMore` is asked only if something would go without what it finds. That is exact: a further option can only raise
 * what a piece gets from what it may carry, and so the value of that piece and of those below it, and changes no
 * organ's. What is not dropped without them is therefore not dropped with them either.
 * @param {WitheringPlant} plant after readLight, with no organ entered, grown or taken out since then
 * @param {Pick<Around, 'map' | 'own' | 'place'>} around as readLight left it
 * @param {Option[]} options all of the plant, also those that do not pay: what could still grow on a piece counts
 * @param {Prices} prices of the moment
 * @param {() => Option[]} [findMore] options of the plant beside `options`
 * @returns {Loss}
 */
export function dropWorst(plant, around, options, prices, findMore = () => []) {
  const drop = findDrop(plant, around, options, prices) === null ? null
    : findDrop(plant, around, [...options, ...findMore()], prices);
  return drop === null ? NO_LOSS : drop();
}

/** @returns {(() => Loss) | null} loses what dropWorst would with these options */
function findDrop(plant, around, options, prices) {
  const { species, pieces, usual } = plant;
  const atBest = (worthAt) => Math.max(worthAt(usual), worthAt(prices));
  const worthOf = organJudge(plant, around, atBest);

  /** What a piece gets from all it carries and may still carry; nothing counts against it, as it could go alone. */
  const gains = new Map(pieces.map((piece) => [piece, 0]));
  const addGain = (piece, value) => gains.set(piece, gains.get(piece) + Math.max(0, value));
  const prospects = new Map();
  for (const { piece, net } of options) prospects.set(piece, Math.max(net, prospects.get(piece) ?? 0));

  let least = DROP_BELOW;
  let drop = null;
  const judge = (value, act) => {
    if (value < least) [least, drop] = [value, act];
  };
  // From the tips down: of equal ones the first counts.
  for (let i = pieces.length - 1; i > 0; i--) {
    const piece = pieces[i];
    for (const organ of organsOf({ pieces: [piece] })) {
      const value = worthOf(organ);
      judge(value, () => loseOrgan(plant, around, organ));
      addGain(piece, value);
    }
    addGain(piece, prospects.get(piece) ?? 0);
    const back = species.mind.recover * pieceCost(species, piece);
    const value = gains.get(piece) +
      atBest((at) => -pieceBurden(species, at, piece.length_m) - back * at.energy.value);
    judge(value, () => losePiece(plant, around, piece));
    addGain(piece.parent, value);
  }
  return drop;
}

/**
 * Drops the outer ring if the water it brings in full ground is worth less than its upkeep and own water at the usual
 * prices (GR16).
 * What would come back does not count: then a ring that is paid for in part could be worth finishing and worth
 * dropping at the same prices. Where the share of the ground is less than the roots themselves take, it is all that any
 * number of rings would bring, which says nothing of what a ring is worth: then withering decides.
 * @param {WitheringPlant} plant as serveWater left it, with nothing lost since then
 * @param {import('./outlook.mjs').Outlook} outlook
 * @returns {Loss}
 */
export function dropRing(plant, { full, fullLess }) {
  const { species, rings, usual } = plant;
  const isKept = rings < 2 || !plant.pieces[0].isServed ||
    ringWorth(species, usual, full - fullLess, 0) >= 0;
  return isKept ? NO_LOSS : loseRing(plant);
}

// Death

/** Left to pay for a leaf on new pieces above `from`; Infinity if the rules allow none or it is beyond `most`. */
function leafOnNewPieces(species, from, action, most) {
  let left = organCost(species, 'leaf') - from.paid[action];
  let piece = nextPlace(species, from, action);
  while (left <= most) {
    if (!allows(species, 'stem', piece.order, piece.place)) return Infinity;
    left += species.stem.cost * piece.length_m;
    if (allows(species, 'leaf', piece.order, piece.place)) return left;
    piece = nextPlace(species, piece, 'stem');
  }
  return Infinity;
}

/**
 * @param {WitheringPlant} plant
 * @returns {boolean} whether it has neither leaf nor flower and no ring, or not the energy for a new leaf (GR25)
 */
export function isDead(plant) {
  const { species, pieces, rings, energy } = plant;
  if (organsOf(plant).length > 0) return false;
  if (rings === 0) return true;
  return !pieces.some((piece) =>
    (mayCarry(species, piece, 'leaf') && organCost(species, 'leaf') - piece.paid.leaf <= energy) ||
    growthFrom(species, piece).some((action) => leafOnNewPieces(species, piece, action, energy) <= energy));
}

/**
 * Takes all organs off the plant and out of the light map, and its rings. Nothing comes back. Its bare pieces stay in
 * the plant, which takes no more turns.
 * @param {WitheringPlant} plant
 * @param {Pick<Around, 'map'>} around
 * @returns {Loss['lost']} all that stood, without the crown
 */
export function die(plant, around) {
  const organs = organsOf(plant);
  for (const { piece, kind } of organs) leaveOrgan(plant, around, removeOrgan(piece, kind));
  plant.rings = 0;
  plant.ringPaid = 0;
  return [...plant.pieces.slice(1), ...organs];
}
