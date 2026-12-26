// What a plant loses (GM5, GM13, GE30, GF23, GF24, GF27): organs that wilt and die of shortage, organs it drops because
// they are worth less than what comes back of them, the places that go with them, its death, and the fading of all that
// is dead. Energy that does not come back is booked as lost.
// Without `reproduction` a shoot loses its oldest leaf first and never drops its last one (`wilt`, `dropLeaves`). With
// it each organ stands for itself (`wither`, `dropByWorth`).
// Pure module apart from the plant and the light map it changes.

import { presentValues, stemBurden, yieldWorth } from './economy.mjs';
import { BLADE_STRIDE, bladeArea, enterBlade, fullLeafArea, takenFromOwn } from './light.mjs';
import { barePieces, indexOrgans, indexPlant, isLivingPlant, livesByWorth, rewrite } from './plant-index.mjs';
import { litOnceGrown, potential, readLight, takenOnceGrown } from './plant-light.mjs';
import { loseOwnProjects, prospectOf, valuedProspect } from './projects.mjs';
import { bloomSize, flowerWorth, needToBloom } from './reproduction.mjs';
import { loseRoots } from './roots.mjs';
import { SIZE, VALUE_STRIDE, closeProject, releaseSlot } from './slots.mjs';
import { organAt } from './serving.mjs';
import { isOnPieceOf, placesOn, shootOf } from './stems.mjs';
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
  if (gone.length === 0 && !piecesFaded) return;
  const goes = (symbol) => gone.includes(symbol);
  const remains = (symbol) => !gone.includes(symbol);
  retain(plant.symbols, remains);
  if (gone.length > organs || shoots.some(({ leaves, flowers, others, pieces }) =>
    others.length === 0 && pieces.length === 0 && leaves.every(goes) && flowers.every(goes))) {
    rewrite(plant, dropEmptyShoots(plant.symbols, shoots));
    plant.gone = plant.leaves.length + plant.flowers.length + plant.pieces.length === 0;
    return;
  }
  for (const { leaves, flowers } of shoots) {
    retain(leaves, remains);
    if (flowers.length > 0) retain(flowers, remains);
  }
  retain(plant.leaves, remains);
  if (flowering) retain(plant.flowers, remains);
  // On stem pieces, or where the newest leaf or flower of a shoot can go before others, a place can outlive it, and its
  // rule sees another newest rank.
  if (plant.index.appended || stemmed || !inOrder) indexPlant(plant);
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
    const health = organ.health - organ.wiltRate * dt;
    organ.health = health > HEALTH_TOLERANCE ? health : 0;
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
    const health = piece.health - piece.wiltRate * dt;
    piece.health = health > HEALTH_TOLERANCE ? health : 0;
  }
}

/**
 * What comes back of `energy` that was spent on something now lost, as far as a store that holds `held` can take it
 * (GM5). What a plant holds above a lowered cap stays.
 */
const returnOf = (held, { energy: { store_max: most }, decisions: { recover_share: share } }, energy) =>
  Math.min(share * energy, Math.max(0, most - held));

/** Returns to the store what comes back of `energy`. */
function salvage(plant, species, energy, books) {
  const back = returnOf(plant.energy, species, energy);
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
 * stands on a stem piece of its shoot, whose places are the piece's (GF24). The symbols this loses are added to
 * `removed`; removeSymbols must follow.
 */
function endOrgan(plant, species, map, organ, removed, books) {
  organ.death = plant.time;
  plant.restless = true;
  enterBlade(map, plant.blades, organ.slot * BLADE_STRIDE, -1);
  releaseSlot(plant, organ.slot);
  salvage(plant, species, paidFor(organ), books);
  if (organ.below !== null && isOnPieceOf(shootOf(plant, organ).symbol, organ.below)) return;
  for (const symbol of speciesSymbolsAfter(plant.symbols, organ)) {
    losePlace(plant, species, symbol, books);
    removed.push(symbol);
  }
}

/** The same for a stem piece on which nothing lives, with every place on it. */
function endPiece(plant, species, piece, removed, books) {
  piece.death = plant.time;
  plant.restless = true;
  salvage(plant, species, paidFor(piece), books);
  for (const place of placesOn(plant, piece)) {
    losePlace(plant, species, place, books);
    removed.push(place);
  }
}

/** Whether a living leaf, flower or stem piece stands on `piece` with no other piece between. */
function bears({ leaves, flowers, pieces }, piece) {
  const stands = (organ) => organ.below === piece && isAlive(organ);
  return leaves.some(stands) || flowers.some(stands) || pieces.some(stands);
}

/** Ends the stem pieces at health 0 on which nothing lives any more (GF27), as endPiece. */
function endWitheredPieces(plant, species, removed, books) {
  const { pieces } = plant;
  // From the ends inwards, as the end of one can bare the one it stands on.
  for (let k = pieces.length - 1; k >= 0; k--) {
    const piece = pieces[k];
    if (piece.health > 0 || !isAlive(piece) || bears(plant, piece)) continue;
    endPiece(plant, species, piece, removed, books);
    piece.fadeStart = plant.time;
    books.deaths++;
  }
}

/** Takes the few symbols `removed` out of the string after organs have ended. */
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
 * Takes `lost` off the health of an organ and notes that the plant changes.
 * @returns {boolean} whether none is left
 */
function weaken(plant, organ, lost) {
  const health = organ.health - lost;
  organ.health = health > HEALTH_TOLERANCE ? health : 0;
  plant.restless = true;
  plant.healthStale = true;
  return organ.health === 0;
}

/**
 * In each shoot the oldest living leaf wilts by the largest share of water any of them missed and by the share of
 * energy the plant missed (GE30). At health 0 it dies.
 * @param {Plant} plant changed in place
 * @param {Species} species without `reproduction`
 * @param {LightMap} map changed in place
 * @param {ArrayLike<number>} missed the share of its water each living leaf missed, by its entry in the index
 * @param {number} missedEnergy
 * @param {number} dt s
 * @param {StepResult} books changed in place
 */
export function wilt(plant, species, map, missed, missedEnergy, dt, books) {
  const { leaves, starts } = plant.index;
  const removed = [];
  for (let s = 0; s < starts.length - 1; s++) {
    let missedWater = 0;
    for (let k = starts[s]; k < starts[s + 1]; k++) missedWater = Math.max(missedWater, missed[k]);
    if (missedWater === 0 && missedEnergy === 0) continue;
    // A shoot of stem pieces alone, which do not wilt.
    if (starts[s] === starts[s + 1]) continue;
    const oldest = leaves[starts[s]];
    if (!weaken(plant, oldest, dt * (missedWater / species.water.wilt_s + missedEnergy / species.energy.wilt_s))) {
      continue;
    }
    endOrgan(plant, species, map, oldest, removed, books);
    oldest.fadeStart = plant.time;
    books.deaths++;
  }
  if (books.deaths > 0) removeSymbols(plant, removed);
}

/**
 * Each leaf, flower and stem piece wilts by the share of its own water and of its own upkeep that it missed (GF27). At
 * health 0 it dies, a stem piece once nothing living stands on it.
 * @param {Plant} plant changed in place
 * @param {Species} species with `reproduction`
 * @param {LightMap} map changed in place
 * @param {ArrayLike<number>} missedWater by entry as organAt of serving.mjs takes it
 * @param {ArrayLike<number>} missedEnergy the same
 * @param {number} dt s
 * @param {StepResult} books changed in place
 */
export function wither(plant, species, map, missedWater, missedEnergy, dt, books) {
  const { leaves, flowers } = plant.index;
  const count = leaves.length + flowers.length + plant.pieces.length;
  const removed = [];
  for (let entry = 0; entry < count; entry++) {
    if (missedWater[entry] === 0 && missedEnergy[entry] === 0) continue;
    const organ = organAt(plant, entry);
    const lost = dt * (missedWater[entry] / species.water.wilt_s + missedEnergy[entry] / species.energy.wilt_s);
    if (!weaken(plant, organ, lost) || organ.kind === 'T') continue;
    endOrgan(plant, species, map, organ, removed, books);
    organ.fadeStart = plant.time;
    books.deaths++;
  }
  endWitheredPieces(plant, species, removed, books);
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

/** Whether the living shoot `s` has a leaf to drop without which it would still live. */
function mayDrop({ stemmed, index: { starts, shoots } }, s) {
  const count = starts[s + 1] - starts[s];
  return count > 1 || (count === 1 && stemmed && hasLivingPiece(shoots[s]));
}

/** Whether the lean of `shoot`, its own, rests on `organ` alone: the last living one it has before any stem piece. */
function isLastToLean({ symbol, leaves, flowers }, organ) {
  const counts = (other) => isAlive(other) && !isOnPieceOf(symbol, other.below);
  return counts(organ) && [...leaves, ...flowers].filter(counts).length === 1;
}

/** Drops a leaf or flower: endOrgan, and it wilts over `wilt_s`. */
function dropOrgan(plant, species, map, organ, removed, books) {
  organ.dropped = isLastToLean(shootOf(plant, organ), organ) ? DROPPED_LAST : JUST_DROPPED;
  endOrgan(plant, species, map, organ, removed, books);
  organ.wiltRate = organ.health / species.water.wilt_s;
  books.drops++;
}

/**
 * Drops the oldest living leaf of each shoot where keeping it is worth less than what comes back of it. The last one
 * stays (GM13): it holds the shoot's tip, whose worth no organ carries. Where the shoot has stem pieces, they hold it,
 * and the last one may go (GF24), with which the plant dies if it has no other. A leaf born when this step began has no
 * blade yet to judge it by.
 * @param {Plant} plant changed in place
 * @param {Species} species without `reproduction`
 * @param {Surroundings} around its `own` filled with the plant's blades
 * @param {Prices} prices
 * @param {StepResult} books changed in place
 */
export function dropLeaves(plant, species, around, prices, books) {
  const { map, own, place } = around;
  const { stem, leaf: { flows } } = species.organs;
  const { blades, values, index: { leaves, slots, starts } } = plant;
  const full = fullLeafArea(place.mmPerModelMetre);
  const worth = presentValues(prices, 0);
  const unseen = plant.clock - plant.lastClock;
  // What the store can still take of what comes back (GM29); what is dropped first fills it first.
  let room = Math.max(0, species.energy.store_max - plant.energy);
  const dropped = [];
  for (let s = 0; s < starts.length - 1; s++) {
    if (!mayDrop(plant, s)) continue;
    const oldest = starts[s];
    // While a young blade is still inside an older sheath, or so small that its areas round to 0, readLight finds no
    // light for it, and it looks worthless. The grass drops such a leaf, as its growth must stay as it is.
    if (stem !== undefined && !leaves[oldest].settled && bladeArea(blades, slots[oldest] * BLADE_STRIDE) === 0) {
      continue;
    }
    const size = values[slots[oldest] * VALUE_STRIDE + SIZE];
    const light = potential[oldest] - takenFromOwn(own, map, blades, slots[oldest] * BLADE_STRIDE, oldest) / full;
    const back = Math.min(species.decisions.recover_share * size, room);
    if (yieldWorth(worth, flows, light, size) >= back * prices.energy.value || leaves[oldest].birth >= unseen) continue;
    dropped.push(leaves[oldest]);
    room -= back;
  }
  if (dropped.length === 0) return;
  const removed = [];
  for (const leaf of dropped) dropOrgan(plant, species, map, leaf, removed, books);
  removeSymbols(plant, removed);
  if (plant.stemmed) retire(plant, species, books);
  if (!plant.dead) readLight(plant, species, around);
}

/** What dropByWorth returns, as the last leastWorthKeeping found it. */
let dropRoom = 0;

/**
 * The living leaf or flower whose keeping falls the furthest short of what comes back of it at usual prices, null if
 * none does. One that is worth keeping at the prices of the moment is passed over: a plant builds by these, and while
 * its usual prices still tell of a dearer time, as after a drought, it would drop what it has just built.
 * What still grows is judged where it will lie. A leaf without a blade yet, newborn or still inside a sheath, is not
 * judged. Notes in `dropRoom` what a plant at rest must know.
 */
function leastWorthKeeping(plant, species, around, now) {
  const { blades, usual, index: { leaves, flowers } } = plant;
  const { flows } = species.organs.leaf;
  const { recover_share: share } = species.decisions;
  const usualWorth = presentValues(usual, 0);
  const worthNow = presentValues(now, 0);
  const bloom = flowers.length > 0 ? bloomSize(plant) : 0;
  let least = null;
  let shortfall = 0;
  dropRoom = Infinity;
  /** Judges one that is not worth all that could come back of it now. */
  const judge = (organ, keepingNow, keeping) => {
    dropRoom = Math.min(dropRoom, Math.max(0, keepingNow / now.energy.value));
    const back = returnOf(plant.energy, species, paidFor(organ));
    const beyond = keeping - back * usual.energy.value;
    if (beyond >= shortfall || keepingNow >= back * now.energy.value) return;
    shortfall = beyond;
    least = organ;
  };
  let k = 0;
  for (const { symbol, leaves: ofShoot, flowers: blooms } of plant.shoots) {
    for (const leaf of ofShoot) {
      if (!isAlive(leaf)) continue;
      const entry = k++;
      if (!leaf.settled && bladeArea(blades, leaf.slot * BLADE_STRIDE) === 0) continue;
      const { size } = leaf;
      const light = potential[entry] - takenOnceGrown(plant, species, around, symbol, leaf, entry);
      const keepingNow = yieldWorth(worthNow, flows, light, size);
      if (keepingNow < share * size * now.energy.value) {
        judge(leaf, keepingNow, yieldWorth(usualWorth, flows, light, size));
      }
    }
    for (const flower of blooms) {
      if (!isAlive(flower)) continue;
      const { size } = flower;
      const need = needToBloom(plant, species, bloom - size);
      const lit = litOnceGrown(plant, species, around, symbol, flower);
      const lost = flows.income * takenOnceGrown(plant, species, around, symbol, flower, leaves.length);
      const keepingNow = flowerWorth(species, now, worthNow, size, need, lit, lost);
      if (keepingNow < share * flower.cost * now.energy.value) {
        judge(flower, keepingNow, flowerWorth(species, usual, usualWorth, size, need, lit, lost));
      }
    }
  }
  return least;
}

/**
 * Drops, the worst first, every leaf and flower that is worth less to keep than what comes back of it, at usual prices
 * and at those of the moment, none protected (GF27). Each that goes gives light to the others and makes the flowers
 * left worth more, so they are judged anew after each. The plant dies if nothing is left alive.
 * @param {Plant} plant changed in place, with its usual prices (GF34)
 * @param {Species} species with `reproduction`
 * @param {Surroundings} around its `own` filled with the plant's blades
 * @param {Prices} now
 * @param {StepResult} books changed in place
 * @returns {number} energy: with no more room than this in the store, every leaf and flower left is worth keeping at
 *   the prices of the moment. Infinity if each is worth all that could come back of it, 0 if usual prices alone keep
 *   one, which go on changing in a resting plant
 */
export function dropByWorth(plant, species, around, now, books) {
  for (;;) {
    const organ = leastWorthKeeping(plant, species, around, now);
    if (organ === null) return dropRoom;
    const removed = [];
    dropOrgan(plant, species, around.map, organ, removed, books);
    endWitheredPieces(plant, species, removed, books);
    removeSymbols(plant, removed);
    retire(plant, species, books);
    if (plant.dead) return 0;
    readLight(plant, species, around);
  }
}

/**
 * Whether a bare stem piece is worth less than what comes back of it (GF23): what could still grow from its places,
 * `prospect`, less what it uses for ever.
 */
const isWorthless = (species, piece, prospect, prices, back) =>
  prospect - stemBurden(presentValues(prices, 0), stemOf(species), piece.size) < back * prices.energy.value;

/**
 * Drops the bare stem pieces that are not worth keeping (GF23), by a species with `reproduction` neither at the prices
 * of the moment nor at usual ones, as leaves and flowers. Only the last living piece of a shoot can be bare, so stems
 * go from their ends inwards, one piece per shoot and decision, and with it those below that had withered already.
 * @param {Plant} plant changed in place, its projects valued at `now`
 * @param {Species} species
 * @param {Surroundings} around its `own` filled with the plant's blades
 * @param {Prices} now
 * @param {StepResult} books changed in place
 * @returns {boolean} whether any went, after which the projects must be valued again
 */
export function dropPieces(plant, species, around, now, books) {
  const removed = [];
  let drops = 0;
  for (const piece of barePieces(plant)) {
    const back = returnOf(plant.energy, species, paidFor(piece));
    if (!isWorthless(species, piece, valuedProspect(plant, species, piece, now), now, back)) continue;
    const { usual } = plant;
    if (livesByWorth(plant) &&
        !isWorthless(species, piece, prospectOf(plant, species, around, piece, usual), usual, back)) continue;
    endPiece(plant, species, piece, removed, books);
    piece.fadeStart = plant.time + species.water.wilt_s;
    piece.wiltRate = piece.health / species.water.wilt_s;
    drops++;
  }
  if (drops === 0) return false;
  books.drops += drops;
  endWitheredPieces(plant, species, removed, books);
  retain(plant.symbols, (symbol) => !removed.includes(symbol));
  rewrite(plant, plant.symbols);
  retire(plant, species, books);
  return true;
}

/**
 * @param {Plant} plant its projects valued at `now`
 * @param {Species} species with `reproduction`
 * @param {Prices} now
 * @returns {boolean} whether every bare stem piece is worth keeping even if all that can come back of it did
 */
export const keepsPieces = (plant, species, now) => !plant.stemmed || barePieces(plant).every((piece) =>
  !isWorthless(species, piece, valuedProspect(plant, species, piece, now), now,
    species.decisions.recover_share * paidFor(piece)));
