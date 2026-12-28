// What a plant loses (GM5, GM13, GE30, GF23, GF24, GF27): organs that wilt and die of shortage, organs it drops because
// they are worth less than what comes back of them, the places that go with them, and its death. Energy that does not
// come back is booked as lost. What is lost withers and fades on in fading.mjs.
// Each organ stands for itself (`wither`, `dropLeavesAndFlowers`, `dropPieces`), the tip of a shoot outlives its leaves
// (GF60) for as long as growing there would pay (GF66, `dropTips`), and the roots wither too (GF61).
// Pure module apart from the plant and the light map it changes.

import { presentValues, stemBurden, yieldWorth } from './economy.mjs';
import { healthAfter } from './fading.mjs';
import { BLADE_STRIDE, bladeArea, enterBlade } from './light.mjs';
import {
  barePieces, bears, hasLivingOrgan, indexOrgans, indexPlaces, removeOrgan, removePlaces, rewrite,
} from './plant-index.mjs';
import { litOnceGrown, potential, readLight, takenOnceGrown } from './plant-light.mjs';
import { loseOwnProjects, prospectAtPrices, prospectAsValued } from './projects.mjs';
import { bloomSize, flowerWorth, needToBloom } from './reproduction.mjs';
import { loseRoots, loseUnit } from './roots.mjs';
import { PAID, SETTLED, SIZE, VALUE_STRIDE, closeProject, releaseSlot } from './slots.mjs';
import { organAt } from './serving.mjs';
import { isOnPieceOf, placesOn, shootOf } from './stems.mjs';
import { dropEmptyShoots, isAlive, isLivingShoot, retain, speciesSymbolsAfter } from './string.mjs';
import { DROPPED_LAST, JUST_DROPPED, stemOf } from './species.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./species.mjs').Leaf} Leaf */
/** @typedef {import('./species.mjs').Flower} Flower */
/** @typedef {import('./species.mjs').Stem} Stem */
/** @typedef {import('./species.mjs').SpeciesSymbol} SpeciesSymbol */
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

/**
 * Takes a leaf or flower out of the economy at once: its shade, what comes back of its cost, and its places but the tip
 * of its shoot (GF60), unless it stands on a stem piece of its shoot, whose places are the piece's (GF24). The symbols
 * this loses are added to `removed`; removeSymbols must follow.
 */
function endOrgan(plant, species, map, organ, removed, books) {
  organ.death = plant.time;
  plant.restless = true;
  enterBlade(map, plant.blades, organ.slot * BLADE_STRIDE, -1);
  releaseSlot(plant, organ.slot);
  salvage(plant, species, paidFor(organ), books);
  if (organ.below !== null && isOnPieceOf(shootOf(plant, organ).symbol, organ.below)) return;
  for (const symbol of speciesSymbolsAfter(plant.symbols, organ)) {
    if (symbol.isTip) continue;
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
  indexOrgans(plant);
  if (removed.length > 0) removePlaces(plant, removed);
  else if (plant.index.appended) indexPlaces(plant);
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
 * @param {Species} species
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
const dies = (plant) => !hasLivingOrgan(plant) &&
  !(plant.units > 0 && plant.shoots.some(({ others }) => others.some((place) => place.isTip)));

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
 * @param {Plant} plant changed in place, its organs indexed
 * @param {Species} species
 * @param {StepResult} books changed in place
 * @param {SpeciesSymbol[]} [removed] places lost before that are still in the string, from which they go now
 */
export function retire(plant, species, books, removed = []) {
  const isDying = dies(plant);
  let parted = false;
  for (const ended of plant.shoots) {
    if (!isDying && isLivingShoot(ended)) continue;
    const { symbol: shoot, leaves, flowers, others } = ended;
    for (const place of others) {
      if (isDying || !place.isTip) {
        losePlace(plant, species, place, books);
        removed.push(place);
      } else if (leaves.length + flowers.length > 0) {
        setApart(plant, shoot, place);
        parted = true;
      }
    }
  }
  if (parted) {
    retain(plant.symbols, (symbol) => !removed.includes(symbol));
    rewrite(plant, plant.symbols);
  } else if (removed.length > 0) removePlaces(plant, removed);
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
function isLastToLean(plant, { symbol, leaves, flowers }, organ) {
  const counts = (each) =>
    isAlive(each) && !isOnPieceOf(symbol, each.below) && (each.kind === 'L' || plant.flowersLean);
  const other = (each) => each !== organ && counts(each);
  return counts(organ) && !leaves.some(other) && !flowers.some(other);
}

/** Drops a leaf or flower of `shoot`: endOrgan, and it wilts over `wilt_s`. */
function dropOrgan(plant, species, map, shoot, organ, removed, books) {
  organ.dropped = isLastToLean(plant, shoot, organ) ? DROPPED_LAST : JUST_DROPPED;
  endOrgan(plant, species, map, organ, removed, books);
  organ.wiltRate = organ.health / species.water.wilt_s;
  books.drops++;
}

/**
 * What leastWorthKeeping finds, one object for all calls: the organ to drop, null for none, and the `room` that
 * dropLeavesAndFlowers returns once there is none. The fraction makes V8 store a double.
 * @type {{organ: Leaf | Flower | null, room: number}}
 */
const verdict = { organ: null, room: 0.5 };

/**
 * Sets `verdict` to the living leaf or flower whose keeping falls the furthest short of what comes back of it at usual
 * prices, null if none does. One that is worth keeping at the prices of the moment is passed over: a plant builds by
 * these, and while its usual prices still tell of a dearer time, as after a drought, it would drop what it has just
 * built.
 * What still grows is judged where it will lie. A leaf without a blade yet, newborn or still inside a sheath, is not
 * judged.
 */
function leastWorthKeeping(plant, species, around, now) {
  const { blades, values, usual, index: { leaves, slots, flowers } } = plant;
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
  // Flowers of one size have the same need.
  let sized = 0;
  let need = 0;
  // By the packed numbers alone, as the objects lie elsewhere in memory.
  for (let k = 0; k < slots.length; k++) {
    const slot = slots[k];
    const o = slot * VALUE_STRIDE;
    if (values[o + SETTLED] === 0 && bladeArea(blades, slot * BLADE_STRIDE) === 0) continue;
    const size = values[o + SIZE];
    const light = potential[k] - takenOnceGrown(plant, species, around, slot, k);
    const keepingNow = yieldWorth(worthNow, flows, light, size);
    if (keepingNow < share * size * now.energy.value) {
      judge(leaves[k], keepingNow, yieldWorth(usualWorth, flows, light, size));
    }
  }
  for (const flower of flowers) {
    const { size } = flower;
    if (size !== sized) {
      need = needToBloom(plant, species, bloom - size);
      sized = size;
    }
    const lit = litOnceGrown(plant, around, flower);
    const lost = flows.income * takenOnceGrown(plant, species, around, flower.slot, leaves.length);
    const keepingNow = flowerWorth(species, now, worthNow, size, need, lit, lost);
    if (keepingNow < share * flower.cost * now.energy.value) {
      judge(flower, keepingNow, flowerWorth(species, usual, usualWorth, size, need, lit, lost));
    }
  }
}

/**
 * Drops, the worst first, every leaf and flower that is worth less to keep than what comes back of it, at usual prices
 * and at those of the moment, none protected (GF27). Each that goes gives light to the others and makes the flowers
 * left worth more, so they are judged anew after each. The plant dies if nothing is left that could grow.
 * @param {Plant} plant changed in place, with its usual prices (GF34)
 * @param {Species} species
 * @param {Surroundings} around its `own` filled with the plant's blades
 * @param {Prices} now
 * @param {StepResult} books changed in place
 * @returns {number} energy: with no more room than this in the store, every leaf and flower left is worth keeping at
 *   the prices of the moment. Infinity if each is worth all that could come back of it, 0 if usual prices alone keep
 *   one, which go on changing in a resting plant
 */
export function dropLeavesAndFlowers(plant, species, around, now, books) {
  leastWorthKeeping(plant, species, around, now);
  if (verdict.organ === null) return verdict.room;
  // A drop puts the projects back in string order, by which plants pay and the needs of flowers are summed.
  if (plant.index.appended) indexPlaces(plant);
  // Places that are lost stay in the string until all is dropped or a shoot ends: judging looks at organs alone.
  let removed = [];
  while (verdict.organ !== null) {
    const { organ } = verdict;
    const shoot = shootOf(plant, organ);
    const { deaths } = books;
    dropOrgan(plant, species, around.map, shoot, organ, removed, books);
    endWitheredPieces(plant, species, removed, books);
    // Only a shoot or stem piece that ends with it gives `retire` anything to do.
    if (books.deaths > deaths || !isLivingShoot(shoot)) {
      indexOrgans(plant);
      retire(plant, species, books, removed);
      if (plant.dead) return 0;
      removed = [];
    } else removeOrgan(plant, organ);
    readLight(plant, species, around);
    leastWorthKeeping(plant, species, around, now);
  }
  if (removed.length > 0) removePlaces(plant, removed);
  plant.healthStale = true;
  return verdict.room;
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
    const places = placesOn(plant, piece);
    if (!isWorthless(species, piece, prospectAsValued(plant, species, places, now), now, back)) continue;
    const { usual } = plant;
    if (!isWorthless(species, piece, prospectAtPrices(plant, species, around, places, usual), usual, back)) continue;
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

/** The energy paid into the open options of some places. */
function paidInto({ values }, places) {
  let paid = 0;
  for (const { project } of places) {
    for (let option = project; option !== null; option = option.next) paid += values[option.slot * VALUE_STRIDE + PAID];
  }
  return paid;
}

/**
 * Drops the tips of bare shoots from which nothing could grow that is worth more than what is left to pay for it and
 * what comes back of what was paid (GF66), neither at the prices of the moment nor at usual ones, as stem pieces. A tip
 * uses nothing. While nothing else of the plant lives all of them stay, and its roots end it (GF61).
 * @param {Plant} plant changed in place, retired and its projects valued at `now`
 * @param {Species} species
 * @param {Surroundings} around its `own` filled with the plant's blades
 * @param {Prices} now
 * @param {StepResult} books changed in place
 * @returns {boolean} whether one went that was paid for in part, after which the projects must be valued again. Of any
 *   other the last valuation found that it is not to be paid
 */
export function dropTips(plant, species, around, now, books) {
  const { usual, index: { bareShoots } } = plant;
  if (bareShoots.length === 0 || !hasLivingOrgan(plant)) return false;
  const removed = [];
  let wasPaid = false;
  for (const { others } of bareShoots) {
    const paid = paidInto(plant, others);
    const back = returnOf(plant.energy, species, paid);
    if (prospectAsValued(plant, species, others, now) > back * now.energy.value) continue;
    if (prospectAtPrices(plant, species, around, others, usual) > back * usual.energy.value) continue;
    for (const tip of others) {
      losePlace(plant, species, tip, books);
      removed.push(tip);
    }
    wasPaid ||= paid > 0;
  }
  if (removed.length === 0) return false;
  retain(plant.symbols, (symbol) => !removed.includes(symbol));
  rewrite(plant, dropEmptyShoots(plant.symbols, plant.shoots));
  return wasPaid;
}
