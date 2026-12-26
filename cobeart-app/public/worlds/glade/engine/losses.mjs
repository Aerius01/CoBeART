// What a plant loses (GM5, GM13, GE30, GF23, GF24): leaves and flowers that wilt and die of shortage, organs it drops
// because they are worth less than what comes back of them, the places that go with them, its death, and the fading of
// all that is dead. Energy that does not come back is booked as lost.
// Pure module apart from the plant and the light map it changes.

import { presentValues, stemBurden, yieldWorth } from './economy.mjs';
import { BLADE_STRIDE, bladeArea, enterBlade, fullLeafArea, takenFromOwn } from './light.mjs';
import {
  flowerIsOldest, indexOrgans, indexPlant, isLivingPlant, oldestOf, organsOf, rewrite,
} from './plant-index.mjs';
import { litOnceGrown, potential, readLight } from './plant-light.mjs';
import { loseOwnProjects, prospectOf } from './projects.mjs';
import { bloomSize, flowerWorth, needToBloom } from './reproduction.mjs';
import { loseRoots } from './roots.mjs';
import { SIZE, VALUE_STRIDE, closeProject, releaseSlot } from './slots.mjs';
import { isOnPieceOf, placesOn } from './stems.mjs';
import { dropEmptyShoots, hasLivingPiece, isAlive, isLivingShoot, speciesSymbolsAfter } from './string.mjs';
import { DROPPED_BEFORE, DROPPED_LAST, JUST_DROPPED, NOT_DROPPED, flowerOf, stemOf } from './species.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./species.mjs').Leaf} Leaf */
/** @typedef {import('./species.mjs').Flower} Flower */
/** @typedef {import('./species.mjs').Stem} Stem */
/** @typedef {import('./economy.mjs').Prices} Prices */
/** @typedef {import('./light.mjs').LightMap} LightMap */
/** @typedef {import('./plant.mjs').Plant} Plant */
/** @typedef {import('./plant.mjs').Surroundings} Surroundings */
/** @typedef {import('./plant.mjs').StepResult} StepResult */

/** Health this low is zero but for rounding. */
const HEALTH_TOLERANCE = 1e-12;
/** Seconds by which summed time steps may fall short of a duration. */
const TIME_TOLERANCE = 1e-9;

/** Keeps in `array` only what `keeps` accepts, in order. */
function retain(array, keeps) {
  let count = 0;
  for (let i = 0; i < array.length; i++) if (keeps(array[i])) array[count++] = array[i];
  array.length = count;
}

/**
 * Adds to `gone` those of `organs`, the leaves or the flowers of one shoot, that began to fade at `last` or before.
 * They end from the oldest on, so none after a living one is read, as each lies elsewhere in memory.
 */
function addFaded(gone, organs, last) {
  for (let k = 0; k < organs.length && !isAlive(organs[k]); k++) if (organs[k].fadeStart <= last) gone.push(organs[k]);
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

/**
 * Removes leaves, flowers and stem pieces that have finished fading, then the shoots this empties.
 * @param {Plant} plant changed in place
 * @param {Species} species
 */
export function removeFaded(plant, species) {
  const { shoots, flowering, stemmed } = plant;
  const lastLeaf = plant.time - species.organs.leaf.fade_s + TIME_TOLERANCE;
  const lastFlower = flowering ? plant.time - flowerOf(species).fade_s + TIME_TOLERANCE : -Infinity;
  const gone = [];
  for (let s = 0; s < shoots.length; s++) {
    addFaded(gone, shoots[s].leaves, lastLeaf);
    if (flowering) addFaded(gone, shoots[s].flowers, lastFlower);
  }
  const organs = gone.length;
  const piecesFaded = stemmed && addLoosePieces(gone, plant, plant.time - stemOf(species).fade_s + TIME_TOLERANCE);
  if (gone.length === 0 && !piecesFaded) return;
  const goes = (symbol) => gone.includes(symbol);
  const remains = (symbol) => !gone.includes(symbol);
  retain(plant.symbols, remains);
  if (gone.length > organs || shoots.some(({ leaves, flowers, others, pieces }) =>
    others.length === 0 && pieces.length === 0 && leaves.every(goes) && flowers.every(goes))) {
    rewrite(plant, dropEmptyShoots(plant.symbols));
    plant.gone = plant.leaves.length + plant.flowers.length + plant.pieces.length === 0;
    return;
  }
  for (const { leaves, flowers } of shoots) {
    retain(leaves, remains);
    if (flowers.length > 0) retain(flowers, remains);
  }
  retain(plant.leaves, remains);
  if (flowering) retain(plant.flowers, remains);
  // On stem pieces a place can outlive the newest leaf or flower of its shoot, whose rank its rule sees.
  if (plant.index.appended || stemmed) indexPlant(plant);
  plant.poseStale = true;
}

/**
 * Advances what happens to `organs` by time alone: the wilting of the dropped ones and what the last step changed. They
 * wilt and end from the oldest on, so none after the oldest living one is read.
 * @param {Plant} plant changed in place
 * @param {readonly (Leaf | Flower)[]} organs the leaves or the flowers of one shoot
 * @param {number} dt s
 */
export function ageOrgans(plant, organs, dt) {
  for (const organ of organs) {
    if (organ.prevHealth !== organ.health || organ.dropped === JUST_DROPPED) plant.healthStale = true;
    organ.prevHealth = organ.health;
    if (isAlive(organ)) return;
    plant.restless = true;
    if (organ.dropped === NOT_DROPPED) continue;
    if (organ.dropped === JUST_DROPPED) organ.dropped = DROPPED_BEFORE;
    if (organ.fadeStart !== Infinity) continue;
    const health = organ.health - organ.wiltRate * dt;
    organ.health = health > HEALTH_TOLERANCE ? health : 0;
    if (organ.health === 0) organ.fadeStart = plant.time;
    plant.healthStale = true;
  }
}

/**
 * What comes back of `energy` that was spent on something now lost, as far as the store can take it (GM5). What a plant
 * holds above a lowered cap stays.
 */
const returnOf = (plant, { energy: { store_max: most }, decisions: { recover_share: share } }, energy) =>
  Math.min(share * energy, Math.max(0, most - plant.energy));

/** Returns to the store what comes back of `energy`. */
function salvage(plant, species, energy, books) {
  const back = returnOf(plant, species, energy);
  plant.energy += back;
  books.energyLost += energy - back;
}

/** Gives up a place with all its options. */
function losePlace(plant, species, symbol, books) {
  for (let project = symbol.project; project !== null; project = project.next) {
    salvage(plant, species, closeProject(plant, project), books);
  }
  symbol.project = null;
}

/** The energy paid for a leaf, flower or stem piece. */
const paidFor = (organ) => (organ.kind === 'L' ? organ.size : organ.cost);

/**
 * Takes a leaf or flower out of the economy at once: its shade, what comes back of its cost, and its place, unless it
 * stands on a stem piece of its shoot, whose places are the piece's (GF24). `shoot` is that of the index, which a plant
 * without flowers and stem pieces lacks. The symbols this loses are added to `removed`; removeSymbols must follow.
 */
function endOrgan(plant, species, map, organ, shoot, removed, books) {
  organ.death = plant.time;
  plant.restless = true;
  enterBlade(map, plant.blades, organ.slot * BLADE_STRIDE, -1);
  releaseSlot(plant, organ.slot);
  salvage(plant, species, paidFor(organ), books);
  if (organ.below !== null && isOnPieceOf(shoot.symbol, organ.below)) return;
  for (const symbol of speciesSymbolsAfter(plant.symbols, organ)) {
    losePlace(plant, species, symbol, books);
    removed.push(symbol);
  }
}

/** Takes the few symbols `removed` out of the string after leaves or flowers have ended. */
function removeSymbols(plant, removed) {
  if (removed.length > 0) {
    retain(plant.symbols, (symbol) => !removed.includes(symbol));
    rewrite(plant, plant.symbols);
    return;
  }
  if (plant.index.appended) indexPlant(plant);
  else indexOrgans(plant);
  plant.healthStale = true;
}

/**
 * In each shoot the oldest living leaf or flower wilts by the largest share of water any of them missed and by the
 * share of energy the plant missed (GE30). At health 0 it dies.
 * @param {Plant} plant changed in place
 * @param {Species} species
 * @param {LightMap} map changed in place
 * @param {ArrayLike<number>} missed the share of its water each living leaf and flower missed, by its entry in
 *   `youngest` of the index
 * @param {number} missedEnergy
 * @param {number} dt s
 * @param {StepResult} books changed in place
 */
export function wilt(plant, species, map, missed, missedEnergy, dt, books) {
  const { leaves, starts, flowerStarts, shoots } = plant.index;
  const removed = [];
  for (let s = 0; s < starts.length - 1; s++) {
    let missedWater = 0;
    for (let k = starts[s]; k < starts[s + 1]; k++) missedWater = Math.max(missedWater, missed[k]);
    for (let k = flowerStarts[s]; plant.flowering && k < flowerStarts[s + 1]; k++) {
      missedWater = Math.max(missedWater, missed[leaves.length + k]);
    }
    if (missedWater === 0 && missedEnergy === 0) continue;
    // Stem pieces do not wilt.
    if (plant.stemmed && organsOf(plant, s) === 0) continue;
    const oldest = oldestOf(plant, s);
    const health = oldest.health - dt * (missedWater / species.water.wilt_s + missedEnergy / species.energy.wilt_s);
    oldest.health = health > HEALTH_TOLERANCE ? health : 0;
    plant.restless = true;
    plant.healthStale = true;
    if (oldest.health > 0) continue;
    endOrgan(plant, species, map, oldest, shoots[s], removed, books);
    oldest.fadeStart = plant.time;
    books.deaths++;
  }
  if (books.deaths > 0) removeSymbols(plant, removed);
}

/** Ends the living stem pieces of a dead plant, which begin to fade. Returns what they cost. */
function losePieces(plant) {
  let lost = 0;
  for (const piece of plant.pieces) {
    if (!isAlive(piece)) continue;
    piece.death = piece.fadeStart = plant.time;
    lost += paidFor(piece);
  }
  if (plant.stemmed) indexOrgans(plant);
  return lost;
}

/**
 * Shoots that live no more lose their places; a plant that lives no more is dead and loses all its places and what it
 * holds.
 * @param {Plant} plant changed in place
 * @param {Species} species
 * @param {StepResult} books changed in place
 */
export function retire(plant, species, books) {
  const dies = !isLivingPlant(plant);
  const removed = [];
  for (const shoot of plant.shoots) {
    if (!dies && isLivingShoot(shoot)) continue;
    for (const symbol of shoot.others) {
      losePlace(plant, species, symbol, books);
      removed.push(symbol);
    }
  }
  if (removed.length > 0) removeSymbols(plant, removed);
  if (!dies) return;
  plant.dead = true;
  books.waterLost += plant.water;
  books.energyLost += plant.energy + loseRoots(plant) + loseOwnProjects(plant) + losePieces(plant);
  Object.assign(plant, { water: 0, energy: 0, inflow: 0, income: 0, need: 0 });
}

/** Whether the living shoot `s` has a leaf or flower to drop without which it would still live. */
function mayDrop(plant, s) {
  const organs = organsOf(plant, s);
  return organs > 1 || (organs === 1 && plant.stemmed && hasLivingPiece(plant.index.shoots[s]));
}

/** Whether `organ` is the last living one `shoot`, its own, has before its first stem piece. */
function isLastBeforePieces({ symbol, leaves, flowers }, organ) {
  const counts = (other) => isAlive(other) && !isOnPieceOf(symbol, other.below);
  return counts(organ) && [...leaves, ...flowers].filter(counts).length === 1;
}

/**
 * Drops the oldest living leaf or flower of each shoot where keeping it is worth less than what comes back of it. The
 * last one stays (GM13): it holds the shoot's tip, whose worth no organ carries. Where the shoot has stem pieces, they
 * hold it, and the last one may go (GF24), with which the plant dies if it has no other. A leaf born when this step
 * began has no blade yet to judge it by.
 * @param {Plant} plant changed in place
 * @param {Species} species
 * @param {Surroundings} around its `own` filled with the plant's blades
 * @param {Prices} prices
 * @param {StepResult} books changed in place
 */
export function dropOrgans(plant, species, around, prices, books) {
  const { map, own, place } = around;
  const { flower: flowerOrgan, stem: stemOrgan, leaf: { flows } } = species.organs;
  const guarded = flowerOrgan !== undefined || stemOrgan !== undefined;
  const { blades, values, index: { leaves, slots, flowers, starts, flowerStarts, shoots } } = plant;
  const full = fullLeafArea(place.mmPerModelMetre);
  const worth = presentValues(prices, 0);
  const unseen = plant.clock - plant.lastClock;
  // What the store can still take of what comes back (GM29); what is dropped first fills it first.
  let room = Math.max(0, species.energy.store_max - plant.energy);
  /** The shoots that drop their oldest. */
  const dropped = [];
  // Each flower that goes makes the others worth more.
  let bloom = plant.flowering ? bloomSize(plant) : 0;
  for (let s = 0; s < starts.length - 1; s++) {
    if (!mayDrop(plant, s)) continue;
    if (flowerIsOldest(plant, s)) {
      const flower = flowers[flowerStarts[s]];
      const back = Math.min(species.decisions.recover_share * paidFor(flower), room);
      const regained = takenFromOwn(own, map, blades, flower.slot * BLADE_STRIDE, slots.length) / full;
      const keeping = flowerWorth(species, prices, worth, flower.size,
        needToBloom(plant, species, bloom - flower.size),
        litOnceGrown(plant, species, around, shoots[s].symbol, flower), flows.income * regained);
      if (keeping >= back * prices.energy.value) continue;
      bloom -= flower.size;
      dropped.push(s);
      room -= back;
      continue;
    }
    const oldest = starts[s];
    // While a young blade is still inside an older sheath, or so small that its areas round to 0, readLight finds no
    // light for it, and it looks worthless. The grass drops such a leaf, as its growth must stay as it is.
    if (guarded && !leaves[oldest].settled && bladeArea(blades, slots[oldest] * BLADE_STRIDE) === 0) continue;
    const size = values[slots[oldest] * VALUE_STRIDE + SIZE];
    const light = potential[oldest] - takenFromOwn(own, map, blades, slots[oldest] * BLADE_STRIDE, oldest) / full;
    const back = Math.min(species.decisions.recover_share * size, room);
    if (yieldWorth(worth, flows, light, size) >= back * prices.energy.value || leaves[oldest].birth >= unseen) continue;
    dropped.push(s);
    room -= back;
  }
  if (dropped.length === 0) return;
  const removed = [];
  for (const s of dropped) {
    const organ = oldestOf(plant, s);
    organ.dropped = plant.stemmed && isLastBeforePieces(shoots[s], organ) ? DROPPED_LAST : JUST_DROPPED;
    endOrgan(plant, species, map, organ, shoots[s], removed, books);
    organ.wiltRate = organ.health / species.water.wilt_s;
  }
  removeSymbols(plant, removed);
  books.drops += dropped.length;
  if (plant.stemmed) retire(plant, species, books);
  if (!plant.dead) readLight(plant, species, around);
}

/**
 * Drops the stem pieces with nothing living on them that are worth less than what comes back of them (GF23): what could
 * still grow from their places, as just valued, less what they use for ever. Only the last living piece of a shoot can
 * be bare, so stems go from their ends inwards, one piece per shoot and decision.
 * @param {Plant} plant changed in place
 * @param {Species} species
 * @param {Prices} prices those the projects were valued at
 * @param {StepResult} books changed in place
 * @returns {boolean} whether any went, after which the projects must be valued again
 */
export function dropPieces(plant, species, prices, books) {
  const { pieces, index: { leaves, flowers } } = plant;
  const bearing = new Set();
  for (const { below } of leaves) bearing.add(below);
  for (const { below } of flowers) bearing.add(below);
  for (const piece of pieces) if (isAlive(piece)) bearing.add(piece.below);
  const worth = presentValues(prices, 0);
  const removed = [];
  let drops = 0;
  for (const piece of pieces) {
    if (!isAlive(piece) || bearing.has(piece)) continue;
    const keeping = prospectOf(plant, species, piece, prices) - stemBurden(worth, stemOf(species), piece.size);
    if (keeping >= returnOf(plant, species, paidFor(piece)) * prices.energy.value) continue;
    piece.death = plant.time;
    piece.fadeStart = plant.time + species.water.wilt_s;
    salvage(plant, species, paidFor(piece), books);
    for (const place of placesOn(plant, piece)) {
      losePlace(plant, species, place, books);
      removed.push(place);
    }
    drops++;
  }
  if (drops === 0) return false;
  plant.restless = true;
  books.drops += drops;
  retain(plant.symbols, (symbol) => !removed.includes(symbol));
  rewrite(plant, plant.symbols);
  retire(plant, species, books);
  return true;
}
