// What a plant loses (GM5, GM13, GE30, GF23, GF24, GF27): organs that wilt and die of shortage, organs it drops because
// they are worth less than what comes back of them, the places that go with them, and its death. Energy that does not
// come back is booked as lost. What is lost withers and fades on in fading.mjs.
// Without `reproduction` a shoot loses its oldest leaf first and never drops its last one (`wilt`, `dropLeaves`). With
// it each organ stands for itself (`wither`, `dropByWorth`), the tip of a shoot outlives its leaves (GF60), and the
// roots wither too (GF61).
// Pure module apart from the plant and the light map it changes.

import { presentValues, stemBurden, yieldWorth } from './economy.mjs';
import { healthAfter } from './fading.mjs';
import { BLADE_STRIDE, bladeArea, enterBlade, takenFromOwn } from './light.mjs';
import { barePieces, bears, hasLivingOrgan, indexOrgans, indexPlant, rewrite } from './plant-index.mjs';
import { fullAreaOf, litOnceGrown, potential, readLight, takenOnceGrown } from './plant-light.mjs';
import { loseOwnProjects, prospectAtPrices, prospectAsValued } from './projects.mjs';
import { bloomSize, flowerWorth, needToBloom } from './reproduction.mjs';
import { loseRoots, loseUnit } from './roots.mjs';
import { SIZE, VALUE_STRIDE, closeProject, releaseSlot } from './slots.mjs';
import { organAt } from './serving.mjs';
import { isOnPieceOf, placesOn, shootOf } from './stems.mjs';
import { isAlive, isLivingShoot, retain, speciesSymbolsAfter } from './string.mjs';
import { DROPPED_LAST, JUST_DROPPED, reproduces, stemOf } from './species.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./species.mjs').Leaf} Leaf */
/** @typedef {import('./species.mjs').Flower} Flower */
/** @typedef {import('./species.mjs').Stem} Stem */
/** @typedef {import('./economy.mjs').Prices} Prices */
/** @typedef {import('./light.mjs').LightMap} LightMap */
/** @typedef {import('./plant.mjs').Plant} Plant */
/** @typedef {import('./plant.mjs').Surroundings} Surroundings */
/** @typedef {import('./plant.mjs').StepResult} StepResult */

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

/** Whether `place` outlives the organs of its shoot: the tip does in a species with `reproduction` (GF60). */
const outlives = (species, place) => reproduces(species) && place.isTip;

/**
 * Takes a leaf or flower out of the economy at once: its shade, what comes back of its cost, and its places but the tip
 * of its shoot, unless it stands on a stem piece of its shoot, whose places are the piece's (GF24). The symbols this
 * loses are added to `removed`; removeSymbols must follow.
 */
function endOrgan(plant, species, map, organ, removed, books) {
  organ.death = plant.time;
  plant.restless = true;
  enterBlade(map, plant.blades, organ.slot * BLADE_STRIDE, -1);
  releaseSlot(plant, organ.slot);
  salvage(plant, species, paidFor(organ), books);
  if (organ.below !== null && isOnPieceOf(shootOf(plant, organ).symbol, organ.below)) return;
  for (const symbol of speciesSymbolsAfter(plant.symbols, organ)) {
    if (outlives(species, symbol)) continue;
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
  organ.health = healthAfter(organ.health, lost);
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
 * The outermost root unit withers by the shares of their water and upkeep that the roots missed, and goes at health 0,
 * from which on the next one bears what they miss (GF61). The last one withers only on a plant without a living leaf,
 * flower or stem piece, and leaves it without roots, for retire to end.
 */
function witherRoots(plant, species, missedWater, missedEnergy, dt, books) {
  if ((missedWater === 0 && missedEnergy === 0) || (plant.units === 1 && hasLivingOrgan(plant))) return;
  plant.rootHealth = healthAfter(plant.rootHealth,
    dt * (missedWater / species.water.wilt_s + missedEnergy / species.energy.wilt_s));
  if (plant.rootHealth > 0) return;
  books.energyLost += loseUnit(plant, species);
  plant.rootHealth = 1;
}

/**
 * Each leaf, flower and stem piece wilts by the share of its own water and of its own upkeep that it missed (GF27), and
 * the roots by theirs. At health 0 it dies, a stem piece once nothing living stands on it.
 * @param {Plant} plant changed in place
 * @param {Species} species with `reproduction`
 * @param {LightMap} map changed in place
 * @param {ArrayLike<number>} missedWater by entry as organAt of serving.mjs takes it, after them that of the roots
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
  witherRoots(plant, species, missedWater[count], missedEnergy[count], dt, books);
}

/**
 * Whether a plant dies: without a living leaf, flower or stem piece, unless it has roots and a tip from which it can
 * grow again (GF60, GF61).
 */
const dies = (plant, species) => !hasLivingOrgan(plant) &&
  !(plant.units > 0 && plant.shoots.some(({ others }) => others.some((place) => outlives(species, place))));

/**
 * Sets the dead organs of a shoot apart from the tip that outlives them, in a shoot of their own at the same place:
 * `S0 L1 L2 A3` becomes `S0 [S0 L1 L2] A3`. They go on leaning together while they fade, and what grows from the tip
 * stands upright from the start. In one shoot the new leaf would pull the old ones up in a moment. The plant's string
 * must be rewritten afterwards.
 */
function setApart(plant, shoot, tip) {
  const { symbols } = plant;
  symbols.splice(symbols.indexOf(shoot) + 1, 0, { kind: '[', seq: plant.nextSeq++ },
    { ...shoot, seq: plant.nextSeq++ });
  symbols.splice(symbols.indexOf(tip), 0, { kind: ']', seq: plant.nextSeq++ });
}

/**
 * Shoots that live no more lose their places but a tip that outlives them; a plant that lives no more is dead and loses
 * all its places and what it holds. If nothing of it is left to fade it is gone at once.
 * @param {Plant} plant changed in place
 * @param {Species} species
 * @param {StepResult} books changed in place
 */
export function retire(plant, species, books) {
  const isDying = dies(plant, species);
  const removed = [];
  let parted = false;
  const ended = plant.shoots.filter((shoot) => isDying || !isLivingShoot(shoot));
  for (const { symbol: shoot, leaves, flowers, others } of ended) {
    for (const place of others) {
      if (isDying || !outlives(species, place)) {
        losePlace(plant, species, place, books);
        removed.push(place);
      } else if (leaves.length + flowers.length > 0) {
        setApart(plant, shoot, place);
        parted = true;
      }
    }
  }
  if (removed.length > 0) retain(plant.symbols, (symbol) => !removed.includes(symbol));
  if (removed.length > 0 || parted) rewrite(plant, plant.symbols);
  if (!isDying) return;
  plant.dead = true;
  books.waterLost += plant.water;
  books.energyLost += plant.energy + loseRoots(plant) + loseOwnProjects(plant);
  Object.assign(plant, { water: 0, energy: 0, inflow: 0, income: 0, need: 0 });
  if (plant.leaves.length + plant.flowers.length + plant.pieces.length > 0) return;
  rewrite(plant, []);
  plant.gone = true;
}

/**
 * Whether the lean of its shoot rests on `organ` alone: the last living one the shoot has before any stem piece, not
 * counting flowers that do not lean it.
 */
function isLastToLean(plant, organ) {
  const { symbol, leaves, flowers } = shootOf(plant, organ);
  const counts = (other) =>
    isAlive(other) && !isOnPieceOf(symbol, other.below) && (other.kind === 'L' || plant.flowersLean);
  return counts(organ) && [...leaves, ...flowers].filter(counts).length === 1;
}

/** Drops a leaf or flower: endOrgan, and it wilts over `wilt_s`. */
function dropOrgan(plant, species, map, organ, removed, books) {
  organ.dropped = isLastToLean(plant, organ) ? DROPPED_LAST : JUST_DROPPED;
  endOrgan(plant, species, map, organ, removed, books);
  organ.wiltRate = organ.health / species.water.wilt_s;
  books.drops++;
}

/**
 * Drops the oldest living leaf of each shoot where keeping it is worth less than what comes back of it. The last one
 * stays (GM13): it holds the shoot's tip, whose worth no organ carries. A leaf born when this step began has no blade
 * yet to judge it by. One still inside an older sheath, or so small that its areas round to 0, looks worthless and
 * goes, as the growth of the grass must stay as it is.
 * @param {Plant} plant changed in place
 * @param {Species} species without `reproduction`
 * @param {Surroundings} around its `own` filled with the plant's blades
 * @param {Prices} prices
 * @param {StepResult} books changed in place
 */
export function dropLeaves(plant, species, around, prices, books) {
  const { map, own } = around;
  const { flows } = species.organs.leaf;
  const { blades, values, index: { leaves, slots, starts } } = plant;
  const full = fullAreaOf(species, around);
  const worth = presentValues(prices, 0);
  const unseen = plant.clock - plant.lastClock;
  // What the store can still take of what comes back (GM29); what is dropped first fills it first.
  let room = Math.max(0, species.energy.store_max - plant.energy);
  const dropped = [];
  for (let s = 0; s < starts.length - 1; s++) {
    const oldest = starts[s];
    if (starts[s + 1] - oldest < 2) continue;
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
  readLight(plant, species, around);
}

/**
 * What leastWorthKeeping returns, one object for all calls: the organ to drop, null for none, and the `room` that
 * dropByWorth returns once there is none. The fraction makes V8 store a double.
 * @type {{organ: Leaf | Flower | null, room: number}}
 */
const verdict = { organ: null, room: 0.5 };

/**
 * The living leaf or flower whose keeping falls the furthest short of what comes back of it at usual prices, null if
 * none does. One that is worth keeping at the prices of the moment is passed over: a plant builds by these, and while
 * its usual prices still tell of a dearer time, as after a drought, it would drop what it has just built.
 * What still grows is judged where it will lie. A leaf without a blade yet, newborn or still inside a sheath, is not
 * judged.
 * @returns {typeof verdict} valid until the next call
 */
function leastWorthKeeping(plant, species, around, now) {
  const { blades, usual, index: { leaves, flowers } } = plant;
  const { flows } = species.organs.leaf;
  const { recover_share: share } = species.decisions;
  const usualWorth = presentValues(usual, 0);
  const worthNow = presentValues(now, 0);
  const bloom = flowers.length > 0 ? bloomSize(plant) : 0;
  let shortfall = 0;
  verdict.organ = null;
  verdict.room = Infinity;
  /** Judges one that is not worth all that could come back of it now. */
  const judge = (organ, keepingNow, keeping) => {
    verdict.room = Math.min(verdict.room, Math.max(0, keepingNow / now.energy.value));
    const back = returnOf(plant.energy, species, paidFor(organ));
    const beyond = keeping - back * usual.energy.value;
    if (beyond >= shortfall || keepingNow >= back * now.energy.value) return;
    shortfall = beyond;
    verdict.organ = organ;
  };
  let k = 0;
  // Flowers of one size have the same need.
  let sized = 0;
  let need = 0;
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
      if (size !== sized) {
        need = needToBloom(plant, species, bloom - size);
        sized = size;
      }
      const lit = litOnceGrown(plant, species, around, symbol, flower);
      const lost = flows.income * takenOnceGrown(plant, species, around, symbol, flower, leaves.length);
      const keepingNow = flowerWorth(species, now, worthNow, size, need, lit, lost);
      if (keepingNow < share * flower.cost * now.energy.value) {
        judge(flower, keepingNow, flowerWorth(species, usual, usualWorth, size, need, lit, lost));
      }
    }
  }
  return verdict;
}

/**
 * Drops, the worst first, every leaf and flower that is worth less to keep than what comes back of it, at usual prices
 * and at those of the moment, none protected (GF27). Each that goes gives light to the others and makes the flowers
 * left worth more, so they are judged anew after each. The plant dies if nothing is left that could grow.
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
    const { organ, room } = leastWorthKeeping(plant, species, around, now);
    if (organ === null) return room;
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
 * Drops the bare stem pieces that are not worth keeping (GF23), neither at the prices of the moment nor at usual ones,
 * as leaves and flowers. Only the last living piece of a shoot can be bare, so stems go from their ends inwards, one
 * piece per shoot and decision, and with it those below that had withered already.
 * @param {Plant} plant changed in place, its projects valued at `now`
 * @param {Species} species with `reproduction`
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
    if (!isWorthless(species, piece, prospectAsValued(plant, species, piece, now), now, back)) continue;
    const { usual } = plant;
    if (!isWorthless(species, piece, prospectAtPrices(plant, species, around, piece, usual), usual, back)) continue;
    endPiece(plant, species, piece, removed, books);
    piece.fadeStart = plant.time + species.water.wilt_s;
    piece.wiltRate = piece.health / species.water.wilt_s;
    drops++;
  }
  if (drops === 0) return false;
  books.drops += drops;
  endWitheredPieces(plant, species, removed, books);
  removeSymbols(plant, removed);
  retire(plant, species, books);
  return true;
}
