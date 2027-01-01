// What a plant could build now and what that would bring: a leaf or flower on an empty piece, a stem piece or a branch,
// judged by what an imagined stem from there could carry, and a root ring. Only finds and judges; choice.mjs pays and
// builds. Units as in species.mjs.

import { asFull, LEAST_PRESSURE, pressuresAtFullNeed, supplyWith } from './network.mjs';
import { plannedLight, plannedTaken } from './shade.mjs';
import { allows } from './species.mjs';
import { drawDirection, isTip, mayBranch, pieceFrom } from './tree.mjs';
import { flowerWorth, leafWorth, pieceBurden, ringCost, ringWorth, seedNeed } from './worth.mjs';

/** @typedef {import('./tree.mjs').Direction} Direction */
/** @typedef {import('./tree.mjs').Around} Around */
/** @typedef {import('./tree.mjs').Soil} Soil */
/** @typedef {import('./worth.mjs').Prices} Prices */
/** @typedef {(more: number) => Prices} PricesWith what they become once the plant wants `more` water per s than now */

/**
 * What this module writes on a piece: the directions in which its next step could go. They are drawn when first needed
 * and stay until the step is built, so that a settled plant draws nothing and its plans do not flicker.
 * @typedef {object} PieceDirections
 * @property {{stem?: Direction[], branch?: Direction[]}} [directions]
 */
/** @typedef {import('./tree.mjs').Piece & import('./network.mjs').PieceFlows & PieceDirections} Piece */

/**
 * What this module needs of a plant; `ringPaid` is the energy paid towards the next ring.
 * @typedef {import('./network.mjs').Plant & import('./shade.mjs').ShadedTree & {ringPaid: number}} Plant
 */

/**
 * @typedef {object} Option
 * @property {Piece | null} piece the one to build on or grow from, null for a ring
 * @property {'leaf' | 'flower' | 'stem' | 'branch' | 'ring'} action
 * @property {number} cost energy, of the next step
 * @property {number} left of that cost still to pay
 * @property {number} ratio worth of the whole plan per energy left to pay for it; it pays above 1
 * @property {number} net worth of the whole plan less what is left to pay; 0, as the ratio, for an imagined stem that
 *   never finds anything worth carrying
 * @property {Direction | null} direction of a stem piece or branch
 */

/** @typedef {Map<Piece, number>} Pressures of water at each piece, from pressuresAtFullNeed */
/** @typedef {Map<Piece, number>} Spare water per s that may be drawn at each piece on top of its full need */
/**
 * What every option of one turn is judged by.
 * @typedef {object} Judging
 * @property {Plant} plant
 * @property {Around} around
 * @property {Prices} prices
 * @property {PricesWith} pricesWith
 * @property {number} need that for one flower more
 * @property {Pressures} pressures
 * @property {Spare} spareToBuild
 * @property {Spare} spareToPlan
 */

const ORGANS = /** @type {const} */ (['leaf', 'flower']);
const DIRECTIONS = 3;
const MOST_AHEAD = 5;
/**
 * Water pressure that must remain above the least, at the new organ and at all that is served already, for an organ to
 * be built now and for one planned further up. The plan is stricter: otherwise a piece built for a leaf could leave
 * that leaf just short of the limit, and the plant would build and drop the same piece for ever.
 */
const BUILD_MARGIN = 0.02;
const PLAN_MARGIN = 0.05;
/**
 * Share of its wetness at which the ground is judged for what may be built. What is built drinks and dries the ground a
 * little, which the plant cannot foresee: judged by the ground as it is, a new leaf would wither in poor ground, the
 * ground would fill again, and the plant would build the same leaf for ever. Full ground still gives its full pressure.
 */
const DRIED_BY_BUILDING = 0.75;
/** Energy below which what is left to pay counts as this much, or the return of a nearly paid step would be endless. */
const LEAST_LEFT = 0.02 * 10 / 14.352;

const costOf = ({ leaf, flower }, kind) => (kind === 'leaf' ? leaf.cost * leaf.size : flower.cost);

const waterOf = ({ leaf, flower }, kind) => (kind === 'leaf' ? leaf.water * leaf.size : flower.water);

const returnOf = (worth, left, { energy }) =>
  ({ ratio: worth / (Math.max(LEAST_LEFT, left) * energy.value), net: worth - left * energy.value });

/** @param {Soil} soil as it is @returns {Soil} the one by which findOptions judges what may be built */
export const soilToBuildIn = (soil) => ({ ...soil, wetness: DRIED_BY_BUILDING * soil.wetness });

/**
 * How much more may be drawn at each piece, so that every piece served now keeps `margin` above the least pressure. A
 * draw lowers the pressure of another piece by the resistance of the way from the ground that the two share.
 * @param {Plant} plant as serveWater left it
 * @param {Pressures} pressures
 * @param {number} margin
 * @returns {Spare} 0 where something served has less than the margin already, Infinity where nothing is served. What a
 *   piece that is not served itself would need is not in it.
 */
export function spareDraws({ pieces }, pressures, margin) {
  /** The least pressure above the limit among what is served on a piece and above it. */
  const room = new Map(pieces.map((piece) =>
    [piece, piece.isServed ? pressures.get(piece) - LEAST_PRESSURE : Infinity]));
  for (let i = pieces.length - 1; i > 0; i--) {
    const { parent } = pieces[i];
    room.set(parent, Math.min(room.get(parent), room.get(pieces[i])));
  }
  const spare = new Map();
  for (const piece of pieces) {
    const least = room.get(piece);
    // Without rings the resistance is infinite too, but then nothing is served.
    const own = least === Infinity ? Infinity : Math.max(0, least - margin) / piece.resistance;
    spare.set(piece, piece.parent === null ? own : Math.min(spare.get(piece.parent), own));
  }
  return spare;
}

/**
 * Worth of a leaf or flower not built yet, `delay` s before it is begun and with `drawn` water per s drawn by what is
 * built before it. It counts at the price of water that its own thirst will cause, or it would cease to pay once built,
 * be dropped and built again for ever. What it takes from the plant's own leaves only lowers the worth and is dear to
 * find, so it is left out where the light alone brings no more than `least`.
 */
function organWorth({ plant, around, pricesWith }, piece, kind, { need, delay, drawn, least }) {
  const { species } = plant;
  const prices = pricesWith(drawn + waterOf(species, kind));
  const built = delay + species.pace.build_s;
  const light = plannedLight(plant, around, piece, kind);
  const worthWith = (taken) => (kind === 'leaf'
    ? leafWorth(species, prices, light - taken, built + species.leaf.grown_s)
    : flowerWorth(species, prices, { need, light, taken, delay: built }));
  const unhindered = worthWith(0);
  return unhindered > least ? worthWith(plannedTaken(plant, around, piece, kind)) : unhindered;
}

/** Whether a leaf or flower may be built there now. The first payment for one of the two closes the other. */
function mayCarry({ plant: { species }, pressures, spareToBuild }, piece, kind) {
  const other = kind === 'leaf' ? 'flower' : 'leaf';
  const use = waterOf(species, kind);
  return piece.leaf === null && piece.flower === null && piece.paid[other] === 0 &&
    allows(species, kind, piece.order, piece.place) && use <= spareToBuild.get(piece) &&
    // The spare draw says nothing of a piece that is not served.
    pressures.get(piece) - use * piece.resistance >= LEAST_PRESSURE + BUILD_MARGIN;
}

/** @returns {Option} */
function organOption(judging, piece, kind, need) {
  const { plant: { species }, prices } = judging;
  const cost = costOf(species, kind);
  const left = cost - piece.paid[kind];
  const least = Math.max(LEAST_LEFT, left) * prices.energy.value;
  const worth = organWorth(judging, piece, kind, { need, delay: 0, drawn: 0, least });
  return { piece, action: kind, cost, left, ...returnOf(worth, left, prices), direction: null };
}

/**
 * The leaf or flower that brings most on an imagined piece, null if none is worth its cost.
 * @param {{delay: number, drawn: number}} before s until it is begun, and water per s that the stem draws without it
 * @param {(use: number) => boolean} holds whether the pressure allows that much more water there
 */
function bestOrgan(judging, piece, { delay, drawn }, holds) {
  const { plant: { species }, prices, need } = judging;
  let best = null;
  for (const kind of ORGANS) {
    const use = waterOf(species, kind);
    if (!allows(species, kind, piece.order, piece.place) || !holds(use)) continue;
    const cost = costOf(species, kind);
    const price = cost * prices.energy.value;
    const worth = organWorth(judging, piece, kind, { need, delay, drawn, least: price });
    const net = worth - price;
    if (net > (best?.net ?? 0)) best = { worth, cost, use, net };
  }
  return best;
}

/**
 * Follows an imagined stem up from `piece`, with the best leaf or flower on each of its pieces, one built after the
 * other, and finds the stop with the best return.
 * @returns {{ratio: number, net: number}}
 */
function walk(judging, piece, action, direction) {
  const { plant: { species }, around, prices, pressures, spareToPlan } = judging;
  const { stem, pace } = species;
  let best = { ratio: 0, net: 0 };
  let cost = -piece.paid[action];
  let worth = 0;
  let delay = 0;
  // Water drawn at a place lowers the pressure above it by the resistance of its whole way from the ground. Summed like
  // this, with the water of the stem itself, the plan has exactly the pressure that the built stem will have.
  let { resistance } = piece;
  let loss = 0;
  // What stands already only feels how much is drawn through the piece that the stem starts from.
  let drawn = 0;
  const spare = spareToPlan.get(piece);
  const pressure = pressures.get(piece);
  const holds = (use) => drawn + use <= spare &&
    pressure - loss - use * resistance >= LEAST_PRESSURE + PLAN_MARGIN;
  let at = piece;
  let towards = direction;
  for (let ahead = 1; ahead <= MOST_AHEAD; ahead++) {
    at = pieceFrom(species, at, towards, ahead === 1 ? action : 'stem', around.time);
    if (!allows(species, 'stem', at.order, at.place)) break;
    cost += stem.cost * at.length_m;
    worth -= pieceBurden(species, prices, at.length_m);
    delay += pace.build_s;
    resistance += stem.resistance * at.length_m;
    drawn += stem.water * at.length_m;
    loss += stem.water * at.length_m * resistance;
    const organ = bestOrgan(judging, at, { delay, drawn }, holds);
    if (organ !== null) {
      cost += organ.cost;
      worth += organ.worth;
      delay += pace.build_s;
      drawn += organ.use;
      loss += organ.use * resistance;
      const found = returnOf(worth, cost, prices);
      if (found.ratio > best.ratio) best = found;
    }
    if (allows(species, 'flower', at.order, at.place)) break;
    towards = { ...towards, splay: towards.splay * stem.righting, jitter: 0 };
  }
  return best;
}

/** @returns {Direction[]} */
function directionsOf(plant, piece, action) {
  piece.directions ??= {};
  piece.directions[action] ??= Array.from({ length: DIRECTIONS }, () => drawDirection(plant, piece, action));
  return piece.directions[action];
}

/** @returns {Option} */
function growthOption(judging, piece, action) {
  const { plant, around } = judging;
  const { species } = plant;
  const directions = directionsOf(plant, piece, action);
  const plans = directions.map((direction) => ({ ...walk(judging, piece, action, direction), direction }));
  const best = plans.reduce((a, b) => (b.ratio > a.ratio ? b : a));
  const cost = species.stem.cost * pieceFrom(species, piece, best.direction, action, around.time).length_m;
  return { piece, action, cost, left: cost - piece.paid[action], ...best };
}

/** @returns {Option} */
function ringOption({ plant, around: { soil, soilMore }, prices }) {
  const { species, rings, ringPaid } = plant;
  const cost = ringCost(species, rings + 1);
  const left = cost - ringPaid;
  const gainIn = (judged) =>
    supplyWith(plant, judged(soilMore), rings + 1) - supplyWith(plant, judged(soil), rings);
  // A ring that would be dropped again, judged as dropRing does in full ground, is not worth building.
  const moreWater = Math.min(gainIn(soilToBuildIn), gainIn(asFull));
  const worth = ringWorth(species, prices, moreWater, species.pace.ring_s);
  return { piece: null, action: 'ring', cost, left, ...returnOf(worth, left, prices), direction: null };
}

/** The steps by which the stem can go on from a piece. A branch also needs its first piece to be allowed. */
function growthFrom(species, piece) {
  const { order, place } = piece;
  const actions = [];
  if (isTip(piece) && allows(species, 'stem', order, place + 1)) actions.push('stem');
  if (mayBranch(species, piece) && allows(species, 'stem', order + 1, 1)) actions.push('branch');
  return actions;
}

/** @param {Pick<Plant, 'pieces'>} plant @returns {number} flowers built or begun */
export const countFlowers = ({ pieces }) =>
  pieces.filter(({ flower, paid }) => flower !== null || paid.flower > 0).length;

/**
 * Finds all that could be built next, paying or not. Changes nothing but the `directions` of pieces that had none, for
 * which the plant's random numbers move on.
 * @param {Plant} plant as readLight and serveWater of this turn left it
 * @param {Around} around
 * @param {Prices} prices
 * @param {PricesWith} [pricesWith] if left out, no thirst changes the prices
 * @returns {Option[]} by the order of the pieces, the ring last
 */
export function findOptions(plant, around, prices, pricesWith = () => prices) {
  const { species, pieces } = plant;
  const leafArea = species.leaf.size * pieces.filter(({ leaf }) => leaf !== null).length;
  const flowers = countFlowers(plant);
  const need = seedNeed(species, leafArea, flowers);
  const pressures = pressuresAtFullNeed(plant, soilToBuildIn(around.soil));
  const judging = {
    plant, around, prices, pricesWith, need, pressures,
    spareToBuild: spareDraws(plant, pressures, BUILD_MARGIN), spareToPlan: spareDraws(plant, pressures, PLAN_MARGIN),
  };
  const options = [];
  for (const piece of pieces) {
    for (const kind of ORGANS) {
      if (!mayCarry(judging, piece, kind)) continue;
      const isCounted = kind === 'flower' && piece.paid.flower > 0;
      options.push(organOption(judging, piece, kind, isCounted ? seedNeed(species, leafArea, flowers - 1) : need));
    }
    for (const action of growthFrom(species, piece)) options.push(growthOption(judging, piece, action));
  }
  options.push(ringOption(judging));
  return options;
}
