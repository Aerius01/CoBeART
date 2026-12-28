// What time alone does to the organs a plant has lost (losses.mjs): the dropped ones wither, all fade, and those that
// have faded leave the string, with the shoots this empties. Pure module apart from the plant it changes.

import { indexPlant, livesByWorth, rewrite } from './plant-index.mjs';
import { DROPPED_BEFORE, JUST_DROPPED, NOT_DROPPED, flowerOf, stemOf } from './species.mjs';
import { dropEmptyShoots, isAlive, retain } from './string.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./species.mjs').Leaf} Leaf */
/** @typedef {import('./species.mjs').Flower} Flower */
/** @typedef {import('./plant.mjs').Plant} Plant */

/** Health this low is zero but for rounding. */
const HEALTH_TOLERANCE = 1e-12;
/** Seconds by which summed time steps may fall short of a duration. */
const TIME_TOLERANCE = 1e-9;

/**
 * @param {number} health
 * @param {number} lost
 * @returns {number} what is left of it, at least 0
 */
export function healthAfter(health, lost) {
  const left = health - lost;
  return left > HEALTH_TOLERANCE ? left : 0;
}

/**
 * Adds to `gone` those of `organs`, the leaves or the flowers of one shoot, that began to fade at `last` or before. If
 * they end `inOrder`, from the oldest on, none after a living one is read, as each lies elsewhere in memory.
 */
function addFaded(gone, organs, last, inOrder) {
  for (let k = 0; k < organs.length; k++) {
    if (inOrder && isAlive(organs[k])) return;
    if (organs[k].fadeStart <= last) gone.push(organs[k]);
  }
}

/**
 * Adds to `gone`, which holds the leaves and flowers that go now, the stem pieces that do: they began to fade at `last`
 * or before, and so did all that stood on them, which would drop to the ground without them. Returns whether any piece
 * has faded, also one that still has to bear something.
 */
function addLoosePieces(gone, { pieces, leaves, flowers }, last) {
  if (!pieces.some(({ fadeStart }) => fadeStart <= last)) return false;
  const bearing = new Set([...leaves, ...flowers].filter((organ) => !gone.includes(organ)).map(({ below }) => below));
  // From the ends inwards: a piece comes after the one it stands on.
  for (let k = pieces.length - 1; k >= 0; k--) {
    const piece = pieces[k];
    if (piece.fadeStart <= last && !bearing.has(piece)) gone.push(piece);
    else bearing.add(piece.below);
  }
  return true;
}

/** The `fadeStart` up to which organs of a kind that fades for `fade_s` have finished it. */
const fadedFrom = ({ time }, { fade_s }) => time - fade_s + TIME_TOLERANCE;

/**
 * @param {Plant} plant
 * @param {Species} species
 * @returns {boolean} whether any of its organs has finished fading, so that removeFaded has something to look at
 */
export function hasFaded(plant, species) {
  const isPast = (organs, last) => {
    for (const { fadeStart } of organs) if (fadeStart <= last) return true;
    return false;
  };
  return isPast(plant.leaves, fadedFrom(plant, species.organs.leaf)) ||
    (plant.flowering && isPast(plant.flowers, fadedFrom(plant, flowerOf(species)))) ||
    (plant.stemmed && isPast(plant.pieces, fadedFrom(plant, stemOf(species))));
}

/**
 * Removes leaves, flowers and stem pieces that have finished fading, then the shoots this empties.
 * @param {Plant} plant changed in place
 * @param {Species} species
 */
export function removeFaded(plant, species) {
  const { shoots, flowering, stemmed } = plant;
  const lastLeaf = fadedFrom(plant, species.organs.leaf);
  const lastFlower = flowering ? fadedFrom(plant, flowerOf(species)) : -Infinity;
  const inOrder = !livesByWorth(plant);
  const gone = [];
  for (let s = 0; s < shoots.length; s++) {
    addFaded(gone, shoots[s].leaves, lastLeaf, inOrder);
    if (flowering) addFaded(gone, shoots[s].flowers, lastFlower, inOrder);
  }
  const organs = gone.length;
  const piecesFaded = stemmed && addLoosePieces(gone, plant, fadedFrom(plant, stemOf(species)));
  // Not left out when only a piece has faded that still bears something: with `appended` projects the pass below puts
  // them back in string order, which decides between equal returns.
  if (gone.length === 0 && !piecesFaded) return;
  const goes = (symbol) => gone.includes(symbol);
  const remains = (symbol) => !gone.includes(symbol);
  retain(plant.symbols, remains);
  if (gone.length > organs || shoots.some(({ leaves, flowers, others, pieces }) =>
    others.length === 0 && pieces.length === 0 && leaves.every(goes) && flowers.every(goes))) {
    rewrite(plant, dropEmptyShoots(plant.symbols, shoots));
    plant.gone = plant.dead && plant.leaves.length + plant.flowers.length + plant.pieces.length === 0;
    return;
  }
  for (const { leaves, flowers } of shoots) {
    retain(leaves, remains);
    if (flowers.length > 0) retain(flowers, remains);
  }
  retain(plant.leaves, remains);
  if (flowering) retain(plant.flowers, remains);
  // Unless organs end in order, a place can outlive the newest leaf or flower of its shoot, and its rule sees another
  // newest rank. Asking the places again is then all a rebuild of the index would do, as the organs that go were dead
  // already.
  if (plant.index.appended) indexPlant(plant);
  else if (!inOrder) plant.index.refusedBy = null;
  plant.poseStale = true;
}

/**
 * Advances what happens to `organs` by time alone: the wilting of the dropped ones and what the last step changed. If
 * they wilt and end `inOrder`, from the oldest on, none after the oldest living one is read.
 * @param {Plant} plant changed in place
 * @param {readonly (Leaf | Flower)[]} organs the leaves or the flowers of one shoot
 * @param {boolean} inOrder
 * @param {number} dt s
 */
export function ageOrgans(plant, organs, inOrder, dt) {
  for (const organ of organs) {
    if (organ.prevHealth !== organ.health || organ.dropped === JUST_DROPPED) plant.healthStale = true;
    organ.prevHealth = organ.health;
    if (isAlive(organ)) {
      if (inOrder) return;
      continue;
    }
    plant.restless = true;
    if (organ.dropped === NOT_DROPPED) continue;
    if (organ.dropped === JUST_DROPPED) organ.dropped = DROPPED_BEFORE;
    if (organ.fadeStart !== Infinity) continue;
    organ.health = healthAfter(organ.health, organ.wiltRate * dt);
    if (organ.health === 0) organ.fadeStart = plant.time;
    plant.healthStale = true;
  }
}

/**
 * The same for the stem pieces: a dropped one withers until it begins to fade. One that is gone keeps the plant
 * restless until it is removed.
 * @param {Plant} plant changed in place
 * @param {number} dt s
 */
export function agePieces(plant, dt) {
  for (const piece of plant.pieces) {
    piece.prevHealth = piece.health;
    if (isAlive(piece)) continue;
    plant.restless = true;
    piece.health = healthAfter(piece.health, piece.wiltRate * dt);
  }
}
