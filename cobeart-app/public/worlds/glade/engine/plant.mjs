// A living plant: its water, energy and roots, and the step that spends, starves, drops and builds (GM1 to GM14).
// stepPlant changes the plant and the light map in place. Water is in the ground's unit, energy in full-size leaves.
//
// A glade holds far more plants than fit in the processor's cache, and chasing the objects of a leaf costs more than
// the arithmetic. So what a step reads of every living leaf, flower and project lies packed in the plant's `blades` and
// `values`, by slot (slots.mjs), and a step touches the objects only where something changes.
//
// Most turns of a full-grown plant would change nothing. After a decision that did nothing, the plant rests at its
// next turns, for as long as what that decision saw still holds (GM38, rest.mjs).

import { seedRng } from '../sim/rng.mjs';
import { MATURE_AGE } from './blade.mjs';
import { flowerWorth, presentValues, yieldWorth } from './economy.mjs';
import {
  BLADE_STRIDE, bladeArea, caughtArea, caughtByOwn, enterBlade, fillOwn, fullLeafArea, placeBlade, placeFlower,
  takenFromOwn,
} from './light.mjs';
import { fullWater, inflowAfter, paysPhoto, priceResources, steadyWater, upkeepOf } from './needs.mjs';
import { createIndex, flowerIsOldest, indexOrgans, indexPlant, organsOf } from './plant-index.mjs';
import { refreshHealth, snapshotPose } from './pose.mjs';
import {
  SHARE_TOLERANCE, drawFrom, invest, loseOwnProjects, openProjects, placeGrown, placeOption, prospectOf, startProjects,
  valueProjects,
} from './projects.mjs';
import { createRestMemo, remember, rest, rests } from './rest.mjs';
import { FIRST_UNIT_WORTH, growRoot, loseRoots } from './roots.mjs';
import { bodyWorth } from './seeds.mjs';
import { GROWN, SIZE, VALUE_STRIDE, closeProject, releaseSlot, takeSlot } from './slots.mjs';
import {
  anyGrows, createStand, isOnPieceOf, isRising, placesOn, shootOf, standOn,
} from './stems.mjs';
import {
  dropEmptyShoots, formatString, indexShoots, isAlive, longestSheath, speciesSymbolsAfter,
} from './string.mjs';
import { ENGINE_KINDS, checkBuild, checkSeedling, checkSymbols, flowerOf, stemOf } from './species.mjs';

/** Health this low is zero but for rounding. */
const HEALTH_TOLERANCE = 1e-12;
/** Seconds by which summed time steps may fall short of a duration. */
const TIME_TOLERANCE = 1e-9;

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./species.mjs').PlantSymbol} PlantSymbol */
/** @typedef {import('./species.mjs').SpeciesSymbol} SpeciesSymbol */
/** @typedef {import('./species.mjs').Leaf} Leaf */
/** @typedef {import('./species.mjs').Flower} Flower */
/** @typedef {import('./species.mjs').Stem} Stem */
/** @typedef {import('./string.mjs').Shoot} Shoot */
/** @typedef {import('./plant-index.mjs').PlantIndex} PlantIndex */
/** @typedef {import('./economy.mjs').Prices} Prices */

/**
 * @typedef {object} Plant
 * @property {PlantSymbol[]} symbols the string
 * @property {Shoot[]} shoots index of the string
 * @property {Leaf[]} leaves every leaf of the string, shoot by shoot in birth order
 * @property {Flower[]} flowers every flower of the string, in the same order
 * @property {boolean} flowering it could build a flower at some time. A step of any other plant looks at nothing that
 *   concerns flowers, which would be more memory to load
 * @property {Stem[]} pieces every stem piece of the string, in string order
 * @property {boolean} stemmed it has stem pieces or could build one at some time; as `flowering` for what concerns them
 * @property {PlantIndex} index
 * @property {number} water stored
 * @property {number} energy stored
 * @property {number} units root units; 0 once dead
 * @property {number} rootEnergy energy paid into the roots it has, the first unit's worth included
 * @property {import('./slots.mjs').PlantProject | null} root the open root project; null before the first step, after a
 *   unit is finished until the next step, and once dead
 * @property {import('./slots.mjs').PlantProject | null} seed the seed it pays for or, ripe, waits to release; null
 *   before the first step, after a release until the next step, and once dead. None opens while seeds are worth nothing
 * @property {number} inflow water per s it took in lately, smoothed over its steps
 * @property {number} income energy per s it made in the last step
 * @property {number} need water per s its leaves and flowers asked for in the last step
 * @property {Prices | null} prices of its last full decision; null before the first. A resting turn leaves them, so a
 *   new object shows that the plant decided
 * @property {import('./rest.mjs').RestMemo} rest changed in place
 * @property {number} mmPerModelMetre the size its blades have in the light map; 0 before the first step
 * @property {Species['organs'] | null} shapes by which its blades were last placed, if it has flowers or stem pieces;
 *   null before that
 * @property {Int32Array} blades BLADE_STRIDE numbers per slot: where the blade of a living leaf or flower lies in the
 *   light map, or that of a place's project would when it and every stem piece below are full grown, for a stem piece
 *   that of the organ it is for; empty for the plant's own projects
 * @property {Float64Array} values VALUE_STRIDE numbers per slot
 * @property {number[]} freeSlots
 * @property {boolean} settled no blade in the light map changes any more, and no stem piece grows
 * @property {boolean} restless a leaf, flower or stem piece has ended or wilted, so that its health or fading may go on
 * @property {boolean} poseStale leaves or flowers came or went since `pose` was built
 * @property {boolean} healthStale the health or fading of a leaf or flower changed since `pose` was brought up to date
 * @property {number} time s since creation
 * @property {number} lastDt the last step's dt, for posing
 * @property {number} clock age in phyllochrons: the sum of dt / phyllochron_s of its steps. A leaf's `birth` is on it,
 *   so stepping with another phyllochron_s does not re-age the leaves.
 * @property {number} lastClock what the last step added to `clock`, for posing
 * @property {number} shownClock `clock` after the last full decision, from which the births in its leaf records count.
 *   A resting turn leaves it: nothing in the records changes but the time since
 * @property {boolean} dead no living leaf or flower
 * @property {boolean} gone dead and its last leaf, flower or stem piece removed
 * @property {Uint32Array} rng
 * @property {number} nextSeq
 * @property {Float64Array} pose what poseLeaves reads of the shoots and leaves, in the layout of pose.mjs. Derived:
 *   createPlant and stepPlant bring it up to date when one of them changed.
 */

/**
 * What a plant finds around it in one step.
 * @typedef {object} Surroundings
 * @property {import('./light.mjs').LightMap} map changed in place; the same one in every step of the plant
 * @property {import('./light.mjs').OwnIndex} own scratch of `map`, filled by a step before it reads it; what it holds
 *   between steps means nothing
 * @property {import('./light.mjs').PlantPlace} place
 * @property {number} water what it took from the ground since its last step
 * @property {number} supply water per s the ground can still give its present root units
 * @property {number} supplyOneMore the same with one unit more
 */

/**
 * What one step moved. The plant's water changes by `Surroundings.water - waterUsed - waterLost`, its plantEnergy by
 * `energyMade - energyUsed - energyLost`.
 * @typedef {object} StepResult
 * @property {number} waterUsed by its leaves and flowers
 * @property {number} waterLost with its death
 * @property {number} energyMade by photosynthesis
 * @property {number} energyUsed for upkeep
 * @property {number} energyLost with leaves, flowers, stem pieces, projects, roots and its death
 * @property {number} births leaves, flowers and stem pieces born
 * @property {number} deaths leaves and flowers that died of shortage
 * @property {number} drops leaves, flowers and stem pieces it dropped
 */

// Scratch, which carries nothing from one step to the next: for each living leaf by its entry in the plant's index the
// light it catches now and would catch full grown (fully lit full-size leaves), and for each entry of `youngest`, leaf
// or flower, the share of its water that was missing.
let caught = new Float64Array(64);
let potential = new Float64Array(64);
let missed = new Float64Array(64);
const stand = createStand();
/** A leaf's blade where it will lie full grown. */
const grownBlade = new Int32Array(BLADE_STRIDE);

function reserveScratch(count) {
  if (count <= caught.length) return;
  caught = new Float64Array(2 * count);
  potential = new Float64Array(2 * count);
  missed = new Float64Array(2 * count);
}

/**
 * @param {Plant} plant
 * @returns {number} the summed area of the living leaves, in full-size leaves
 */
export const livingSize = ({ index }) => index.leafArea;

/** Keeps in `array` only what `keeps` accepts, in order. */
function retain(array, keeps) {
  let count = 0;
  for (let i = 0; i < array.length; i++) if (keeps(array[i])) array[count++] = array[i];
  array.length = count;
}

/** Sets the plant's string and refills what is derived from it. */
function rewrite(plant, symbols) {
  plant.symbols = symbols;
  indexShoots(symbols, plant.shoots);
  let count = 0;
  let flowerCount = 0;
  for (const shoot of plant.shoots) {
    for (const leaf of shoot.leaves) plant.leaves[count++] = leaf;
    if (plant.flowering) for (const flower of shoot.flowers) plant.flowers[flowerCount++] = flower;
  }
  plant.leaves.length = count;
  if (plant.flowering) plant.flowers.length = flowerCount;
  if (plant.stemmed) plant.pieces = symbols.filter(({ kind }) => kind === 'T');
  indexPlant(plant);
  plant.poseStale = true;
}

/** An engine leaf from a produced one. Every field by name, not spread, so that all leaves share one memory layout. */
function createLeaf({ kind, rank, size, azimuth, angle_offset, scale, sheath_m, phase, variant }, seq, birth, slot) {
  return {
    kind, rank, size, azimuth, angle_offset, scale, sheath_m, phase, variant, seq, birth, slot, enclosing_m: 0,
    death: null, health: 1, prevHealth: 1, fadeStart: Infinity, wiltRate: 0, dropped: 0, settled: false, below: null,
  };
}
// Holds fractions and is made before any plant, so V8 stores these fields as doubles from the start and the first
// hungry leaf does not change the layout of all leaves. Exported to stay referenced: otherwise V8 may drop the layout
// in a garbage collection when no leaf is left.
export const LAYOUT_LEAF = Object.assign(createLeaf({ kind: 'L', rank: 1, size: 0.5, azimuth: 0.5, angle_offset: 0.5,
  scale: 0.5, sheath_m: 0.5, phase: 0.5, variant: 0 }, 0, 0.5, 0), {
  enclosing_m: 0.5, health: 0.5, prevHealth: 0.5, wiltRate: 0.5,
});

/** An engine flower from a produced one, for which `cost` was paid. */
const createFlower = ({ kind, rank, size, azimuth, phase }, seq, birth, slot, cost) => ({
  kind, rank, size, azimuth, phase, seq, birth, slot, cost, death: null, health: 1, prevHealth: 1, fadeStart: Infinity,
  wiltRate: 0, dropped: 0, below: null, settled: false,
});

/** An engine stem piece from a produced one, for which `cost` was paid. */
const createPiece = ({ kind, length_m, thickness_m, azimuth, splay, size }, seq, birth, cost) => ({
  kind, length_m, thickness_m, azimuth, splay, size, seq, birth, cost, death: null, fadeStart: Infinity, below: null,
  shoot: null,
});

/**
 * Copies produced symbols into engine symbols: numbered in order, organs born now, places without a project. `paidFor`
 * tells what was paid for a flower or stem piece. The plant's string must be rewritten with them.
 */
function adopt(plant, produced, paidFor) {
  return produced.map((symbol) => {
    const seq = plant.nextSeq++;
    if (symbol.kind === 'L') return createLeaf(symbol, seq, plant.clock, takeSlot(plant, symbol.size));
    if (symbol.kind === 'F') {
      plant.flowering = true;
      return createFlower(symbol, seq, plant.clock, takeSlot(plant, symbol.size), paidFor(symbol));
    }
    if (symbol.kind === 'T') {
      plant.stemmed = true;
      return createPiece(symbol, seq, plant.clock, paidFor(symbol));
    }
    return ENGINE_KINDS.includes(symbol.kind) ? { ...symbol, seq } : { ...symbol, seq, project: null, below: null };
  });
}

/**
 * Fixes the enclosing height of the leaves just born, those numbered from `firstSeq` on, and marks the plant's blades
 * as not settled.
 */
function encloseNewborn(plant, firstSeq) {
  plant.settled = false;
  for (const { leaves } of plant.shoots) {
    for (let k = leaves.length - 1; k >= 0 && leaves[k].seq >= firstSeq; k--) {
      leaves[k].enclosing_m = longestSheath(leaves, k, leaves[k].below);
    }
  }
}

function updatePose(plant) {
  if (plant.poseStale) snapshotPose(plant);
  else if (plant.healthStale) refreshHealth(plant);
  plant.poseStale = false;
  plant.healthStale = false;
}

/**
 * A new plant: its first leaf, root unit and stem pieces, if its species starts with any, and the water and energy of
 * `species.seedling`.
 * @param {Species} species a validated species
 * @param {number} seed integer in [0, 2^32 - 1]
 * @param {number | null} [paid] energy its parent paid for it, all of which it holds: what its organs and root unit are
 *   not worth is its store (GM32). If stem pieces have become dearer since it was paid, its store is empty and they are
 *   worth what is left. Without a parent nobody pays, and it starts with the species' store.
 * @returns {Plant}
 */
export function createPlant(species, seed, paid = null) {
  const { water, leaf_area: leafArea, stem_size: stemSize } = species.seedling;
  const least = leafArea + FIRST_UNIT_WORTH;
  if (paid !== null && !(paid >= least)) {
    throw new Error(`createPlant: paid is ${paid}; a seedling of ${species.name} needs at least ${least}`);
  }
  const spare = paid === null ? species.seedling.energy : paid - bodyWorth(species);
  const energy = Math.max(0, spare);
  const plant = {
    symbols: [], shoots: [], leaves: [], flowers: [], flowering: false, pieces: [], stemmed: false,
    index: createIndex(), water, energy, units: 1,
    rootEnergy: FIRST_UNIT_WORTH, root: null, seed: null, inflow: 0, income: 0, need: 0,
    prices: null, mmPerModelMetre: 0, shapes: null, blades: new Int32Array(0), values: new Float64Array(0),
    freeSlots: [], rest: createRestMemo(),
    settled: false, restless: false, poseStale: true, healthStale: false, time: 0, lastDt: 0, clock: 0, lastClock: 0,
    shownClock: 0, dead: false, gone: false, rng: seedRng(seed), nextSeq: 0, pose: new Float64Array(0),
  };
  const offer = species.axiom(drawFrom(plant));
  checkBuild(species, offer, 'axiom');
  const produced = offer.produce(drawFrom(plant));
  checkSymbols(species, produced, `axiom (${offer.action})`, true);
  checkSeedling(species, produced);
  // Only a paid seedling with stem pieces can be short.
  const costOfPiece = spare < 0 ? ({ size }) => ((paid - least) * size) / stemSize :
    ({ size }) => stemOf(species).cost * size;
  rewrite(plant, adopt(plant, produced, costOfPiece));
  encloseNewborn(plant, 0);
  plant.need = fullWater(plant, species);
  updatePose(plant);
  return plant;
}

/** Whether one of `organs` began to fade at `last` or before. A loop, as most turns of a restless plant end here. */
function anyFaded(organs, last) {
  for (let k = 0; k < organs.length; k++) if (organs[k].fadeStart <= last) return true;
  return false;
}

/** One for all plants without stem pieces that go. @type {ReadonlySet<Stem>} */
const NO_PIECES = new Set();

/**
 * The stem pieces that go now: they began to fade at `last` or before, and so did all that stood on them, which would
 * drop to the ground without them. `remains` tells which leaves and flowers stay.
 */
function loosePieces({ pieces, leaves, flowers }, last, remains) {
  const bearing = new Set([...leaves, ...flowers].filter(remains).map(({ below }) => below));
  const loose = new Set();
  // From the ends inwards: a piece comes after the one it stands on.
  for (let k = pieces.length - 1; k >= 0; k--) {
    const piece = pieces[k];
    if (piece.fadeStart <= last && !bearing.has(piece)) loose.add(piece);
    else bearing.add(piece.below);
  }
  return loose;
}

/** Removes leaves, flowers and stem pieces that have finished fading, then the shoots this empties. */
function removeFaded(plant, species) {
  const lastLeaf = plant.time - species.organs.leaf.fade_s + TIME_TOLERANCE;
  const lastFlower = plant.flowering ? plant.time - flowerOf(species).fade_s + TIME_TOLERANCE : -Infinity;
  const lastPiece = plant.stemmed ? plant.time - stemOf(species).fade_s + TIME_TOLERANCE : -Infinity;
  const piecesFaded = plant.stemmed && anyFaded(plant.pieces, lastPiece);
  if (!piecesFaded && !anyFaded(plant.leaves, lastLeaf) &&
      !(plant.flowering && anyFaded(plant.flowers, lastFlower))) return;
  let loose = NO_PIECES;
  const remains = (symbol) => {
    if (symbol.kind === 'L') return !(symbol.fadeStart <= lastLeaf);
    if (symbol.kind === 'F') return !(symbol.fadeStart <= lastFlower);
    return !(symbol.kind === 'T' && loose.has(symbol));
  };
  if (piecesFaded) loose = loosePieces(plant, lastPiece, remains);
  retain(plant.symbols, remains);
  if (loose.size > 0 || plant.shoots.some(({ leaves, flowers, others, pieces }) =>
    others.length === 0 && pieces === 0 && !leaves.some(remains) && !flowers.some(remains))) {
    rewrite(plant, dropEmptyShoots(plant.symbols));
    plant.gone = plant.leaves.length + plant.flowers.length + plant.pieces.length === 0;
    return;
  }
  for (const { leaves, flowers } of plant.shoots) {
    retain(leaves, remains);
    if (flowers.length > 0) retain(flowers, remains);
  }
  retain(plant.leaves, remains);
  if (plant.flowering) retain(plant.flowers, remains);
  // On stem pieces a place can outlive the newest leaf or flower of its shoot, whose rank its rule sees.
  if (plant.index.appended || plant.stemmed) indexPlant(plant);
  plant.poseStale = true;
}

/** Advances what happens to `organs` by time alone: the wilting of the dropped ones and what the last step changed. */
function ageOrgans(plant, organs, dt) {
  for (const organ of organs) {
    if (organ.prevHealth !== organ.health || organ.dropped === 1) plant.healthStale = true;
    organ.prevHealth = organ.health;
    if (isAlive(organ)) continue;
    plant.restless = true;
    if (organ.dropped === 0) continue;
    if (organ.dropped === 1) organ.dropped = 2;
    if (organ.fadeStart !== Infinity) continue;
    const health = organ.health - organ.wiltRate * dt;
    organ.health = health > HEALTH_TOLERANCE ? health : 0;
    if (organ.health === 0) organ.fadeStart = plant.time;
    plant.healthStale = true;
  }
}

/** Moves the disc of a living flower in the light map to where it is now, and notes whether it still changes. */
function updateFlower(plant, species, { map, place }, shoot, flower, elongationAge) {
  const { blades, clock } = plant;
  const organ = flowerOf(species);
  const at = flower.slot * BLADE_STRIDE;
  const age = clock - flower.birth;
  enterBlade(map, blades, at, -1);
  placeFlower(map, place, standOn(shoot, flower.below, clock, elongationAge, stand), flower, organ, age, blades, at);
  enterBlade(map, blades, at, 1);
  flower.settled = age >= organ.opening_age && !isRising(flower.below, clock, elongationAge);
  if (!flower.settled) plant.settled = false;
}

/**
 * Brings the plant's blades in the light map up to its age, and all of them and those of its projects to its size and
 * its species' shapes if one of these has changed. Without a step in between, a second call changes nothing.
 */
function updateBlades(plant, species, around) {
  const { map, place } = around;
  const { flowering, stemmed, clock } = plant;
  const moved = plant.mmPerModelMetre !== place.mmPerModelMetre ||
    ((flowering || stemmed) && plant.shapes !== species.organs);
  if (plant.settled && !moved) return;
  const elongationAge = stemmed ? stemOf(species).elongation_age : 0;
  plant.settled = !anyGrows(plant.pieces, clock, elongationAge);
  const { blades } = plant;
  for (const { symbol: shoot, leaves, flowers } of plant.shoots) {
    for (const leaf of leaves) {
      if (!isAlive(leaf) || (leaf.settled && !moved)) continue;
      const { slot, enclosing_m: enclosing, below } = leaf;
      const on = standOn(shoot, below, clock, elongationAge, stand);
      const grown = slot * VALUE_STRIDE + GROWN;
      const at = slot * BLADE_STRIDE;
      enterBlade(map, blades, at, -1);
      if (plant.values[grown] === 0 || moved) {
        placeBlade(map, place, on, leaf, MATURE_AGE, enclosing, blades, at);
        plant.values[grown] = bladeArea(blades, at);
      }
      const age = Math.min(MATURE_AGE, clock - leaf.birth);
      placeBlade(map, place, on, leaf, age, enclosing, blades, at);
      enterBlade(map, blades, at, 1);
      leaf.settled = age === MATURE_AGE && !isRising(below, clock, elongationAge);
      if (!leaf.settled) plant.settled = false;
    }
    if (!flowering) continue;
    for (const flower of flowers) {
      if (!isAlive(flower) || (flower.settled && !moved)) continue;
      updateFlower(plant, species, around, shoot, flower, elongationAge);
    }
  }
  if (!moved) return;
  const { projects, flowerProjects, stemProjects } = plant.index;
  for (const list of [projects, flowerProjects, stemProjects]) {
    for (const project of list) {
      placeOption(species, around, project.place, project, blades, project.slot * BLADE_STRIDE);
    }
  }
  plant.mmPerModelMetre = place.mmPerModelMetre;
  if (flowering || stemmed) plant.shapes = species.organs;
}

/**
 * Reads into `potential` what the leaves on stem pieces that may still move would catch where they will stand full
 * grown, among the other blades as they are.
 */
function readRisen(plant, species, around) {
  const { map, place } = around;
  const { blades } = plant;
  let k = 0;
  for (const { symbol: shoot, leaves } of plant.shoots) {
    for (const leaf of leaves) {
      if (!isAlive(leaf)) continue;
      const entry = k++;
      const at = leaf.slot * BLADE_STRIDE;
      // A leaf just built has no blade yet and counts for nothing.
      if (leaf.below === null || leaf.settled || bladeArea(blades, at) === 0) continue;
      placeGrown(species, around, shoot, leaf.below, leaf, leaf.enclosing_m, grownBlade, 0);
      enterBlade(map, blades, at, -1);
      potential[entry] = caughtArea(map, grownBlade, 0, false) / fullLeafArea(place.mmPerModelMetre);
      enterBlade(map, blades, at, 1);
    }
  }
}

/** Enters the living leaves into `own` and reads into the scratch what each catches. */
function readLight(plant, species, around) {
  const { map, own, place } = around;
  const { blades, values, index: { slots } } = plant;
  const count = slots.length;
  reserveScratch(plant.flowering ? count + plant.index.flowers.length : count);
  fillOwn(own, map, blades, slots);
  caughtByOwn(own, count, place.mmPerModelMetre, caught);
  for (let k = 0; k < count; k++) potential[k] = caught[k];
  if (plant.settled) return;
  for (let k = 0; k < count; k++) {
    const area = bladeArea(blades, slots[k] * BLADE_STRIDE);
    if (area > 0) potential[k] *= values[slots[k] * VALUE_STRIDE + GROWN] / area;
  }
  if (plant.stemmed) readRisen(plant, species, around);
}

/**
 * The light part of a step, alone: updates the plant's blades in the light map and reads what they catch. A step
 * right after it finds the light as it would have without it.
 * @param {Plant} plant
 * @param {Species} species
 * @param {Pick<Surroundings, 'map' | 'own' | 'place'>} around
 */
export function refreshLight(plant, species, around) {
  updateBlades(plant, species, around);
  readLight(plant, species, around);
}

/**
 * Pays the water every leaf and flower always needs, youngest first, and notes in the scratch what each missed.
 * @returns {boolean} whether any missed some
 */
function payWater(plant, species, dt, books) {
  const { values, index: { slots, flowerSlots, youngest } } = plant;
  const { water } = species.organs.leaf.flows;
  const flowerWater = plant.flowering ? flowerOf(species).flows.water : 0;
  let short = false;
  for (const k of youngest) {
    const rate = k < slots.length ? water * values[slots[k] * VALUE_STRIDE + SIZE] :
      flowerWater * values[flowerSlots[k - slots.length] * VALUE_STRIDE + SIZE];
    const need = rate * dt;
    const paid = Math.min(need, plant.water);
    plant.water -= paid;
    books.waterUsed += paid;
    missed[k] = need - paid > SHARE_TOLERANCE * need ? (need - paid) / need : 0;
    if (missed[k] > 0) short = true;
  }
  return short;
}

/**
 * Lets each leaf photosynthesize, youngest first, if that is worth its extra water, the water is there and the store
 * can still take the energy (GM4, GM5). Notes the plant's `income` and `need`.
 */
function photosynthesize(plant, species, prices, dt, books) {
  const { flows } = species.organs.leaf;
  const { values, index: { slots, youngest } } = plant;
  // What the store can take once the upkeep of this step has left it.
  const room = species.energy.store_max - plant.energy + upkeepOf(plant, species) * dt;
  let made = 0;
  let need = steadyWater(plant, species);
  for (const k of youngest) {
    if (k >= slots.length) continue; // a flower
    const extra = flows.photoWater * values[slots[k] * VALUE_STRIDE + SIZE];
    if (!paysPhoto(prices, flows, potential[k], extra)) continue;
    const energy = flows.income * caught[k] * dt;
    if (made + energy > room) continue;
    need += extra;
    if (missed[k] > 0 || extra * dt > plant.water * (1 + SHARE_TOLERANCE)) continue;
    const spent = Math.min(extra * dt, plant.water);
    plant.water -= spent;
    books.waterUsed += spent;
    made += energy;
  }
  plant.energy += made;
  plant.income = made / dt;
  plant.need = need;
  books.energyMade += made;
}

/** Pays the upkeep in energy. Returns the missing share, which all leaves and flowers bear alike. */
function payUpkeep(plant, species, dt, books) {
  const need = upkeepOf(plant, species) * dt;
  const paid = Math.min(need, plant.energy);
  plant.energy -= paid;
  books.energyUsed += paid;
  return need - paid > SHARE_TOLERANCE * need ? (need - paid) / need : 0;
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

/** The energy a living leaf or flower cost. */
const costOf = (organ) => (organ.kind === 'F' ? organ.cost : organ.size);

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
  salvage(plant, species, costOf(organ), books);
  if (organ.below !== null && isOnPieceOf(shootOf(plant, organ).symbol, organ.below)) return;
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
 */
function wilt(plant, species, map, missedEnergy, dt, books) {
  const { leaves, flowers, starts, flowerStarts } = plant.index;
  const removed = [];
  for (let s = 0; s < starts.length - 1; s++) {
    let missedWater = 0;
    for (let k = starts[s]; k < starts[s + 1]; k++) missedWater = Math.max(missedWater, missed[k]);
    for (let k = flowerStarts[s]; plant.flowering && k < flowerStarts[s + 1]; k++) {
      missedWater = Math.max(missedWater, missed[leaves.length + k]);
    }
    if (missedWater === 0 && missedEnergy === 0) continue;
    const oldest = flowerIsOldest(plant, s) ? flowers[flowerStarts[s]] : leaves[starts[s]];
    const health = oldest.health - dt * (missedWater / species.water.wilt_s + missedEnergy / species.energy.wilt_s);
    oldest.health = health > HEALTH_TOLERANCE ? health : 0;
    plant.restless = true;
    plant.healthStale = true;
    if (oldest.health > 0) continue;
    endOrgan(plant, species, map, oldest, removed, books);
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
    lost += piece.cost;
  }
  plant.index.stemSize = 0;
  return lost;
}

/** Whether the shoot has a living stem piece of its own, which keeps its places without a leaf or flower (GF24). */
const hasLivingPiece = ({ pieces }, shoot) =>
  shoot.pieces > 0 && pieces.some((piece) => isAlive(piece) && piece.shoot === shoot.symbol);

/**
 * Shoots without living organs lose their places; a plant without a living leaf or flower is dead and loses what it
 * holds.
 */
function retire(plant, species, books) {
  const { index } = plant;
  const dies = index.leaves.length + index.flowers.length === 0;
  const removed = [];
  for (const shoot of plant.shoots) {
    const { leaves, flowers, others } = shoot;
    if (leaves.some(isAlive) || flowers.some(isAlive) || (!dies && hasLivingPiece(plant, shoot))) continue;
    for (const symbol of others) {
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

/** Whether the plant may drop `oldest` of its living shoot `s`: one of several, or of a shoot with stem pieces. */
function mayDrop(plant, s, oldest) {
  return organsOf(plant, s) > 1 || (plant.stemmed && hasLivingPiece(plant, shootOf(plant, oldest)));
}

/** Whether `organ` is the last living one its shoot has before its first stem piece. */
function isLastBeforePieces(plant, organ) {
  const { symbol, leaves, flowers } = shootOf(plant, organ);
  const counts = (other) => isAlive(other) && !isOnPieceOf(symbol, other.below);
  return counts(organ) && [...leaves, ...flowers].filter(counts).length === 1;
}

/**
 * Drops the oldest living leaf or flower of each shoot where keeping it is worth less than what comes back of it. The
 * last one stays (GM13): it holds the shoot's tip, whose worth no organ carries. Where the shoot has stem pieces, they
 * hold it, and the last one may go (GF24), with which the plant dies if it has no other. A leaf born when this step
 * began has no blade yet to judge it by.
 */
function dropOrgans(plant, species, around, prices, books) {
  const { map, own, place } = around;
  const { flower: flowerOrgan, stem: stemOrgan, leaf: { flows } } = species.organs;
  const guarded = flowerOrgan !== undefined || stemOrgan !== undefined;
  const { blades, values, index: { leaves, slots, flowers, starts, flowerStarts } } = plant;
  const full = fullLeafArea(place.mmPerModelMetre);
  const worth = presentValues(prices, 0);
  const unseen = plant.clock - plant.lastClock;
  // What the store can still take of what comes back (GM29); what is dropped first fills it first.
  let room = Math.max(0, species.energy.store_max - plant.energy);
  const dropped = [];
  for (let s = 0; s < starts.length - 1; s++) {
    const flowerFirst = flowerIsOldest(plant, s);
    if (!mayDrop(plant, s, flowerFirst ? flowers[flowerStarts[s]] : leaves[starts[s]])) continue;
    if (flowerFirst) {
      const flower = flowers[flowerStarts[s]];
      const back = Math.min(species.decisions.recover_share * flower.cost, room);
      const regained = takenFromOwn(own, map, blades, flower.slot * BLADE_STRIDE, slots.length) / full;
      const keeping = flowerWorth(worth, flowerOf(species), flower.size, flows.income * regained);
      if (keeping >= back * prices.energy.value) continue;
      dropped.push(flower);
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
    dropped.push(leaves[oldest]);
    room -= back;
  }
  if (dropped.length === 0) return;
  const removed = [];
  for (const organ of dropped) {
    organ.dropped = plant.stemmed && isLastBeforePieces(plant, organ) ? 3 : 1;
    endOrgan(plant, species, map, organ, removed, books);
    organ.wiltRate = organ.health / species.water.wilt_s;
  }
  removeSymbols(plant, removed);
  books.drops += dropped.length;
  if (plant.stemmed) retire(plant, species, books);
  if (!plant.dead) readLight(plant, species, around);
}

/**
 * Drops the stem pieces with nothing living on them that are worth less than what comes back of them (GF23): what could
 * still grow from their places, as just valued, less their upkeep for ever. Only the last living piece of a shoot can
 * be bare, so stems go from their ends inwards, one piece per shoot and decision.
 * @returns {boolean} whether any went, after which the projects must be valued again
 */
function dropPieces(plant, species, prices, books) {
  const living = plant.pieces.filter(isAlive);
  const bearing = new Set([...plant.index.leaves, ...plant.index.flowers, ...living].map(({ below }) => below));
  const { perEnergy } = presentValues(prices, 0);
  const removed = [];
  let drops = 0;
  for (const piece of living) {
    if (bearing.has(piece)) continue;
    const keeping = prospectOf(plant, species, piece, prices) - perEnergy * stemOf(species).upkeep * piece.size;
    if (keeping >= returnOf(plant, species, piece.cost) * prices.energy.value) continue;
    piece.death = plant.time;
    piece.fadeStart = plant.time + species.water.wilt_s;
    salvage(plant, species, piece.cost, books);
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

/**
 * Puts what a decision built in the stead of its places, which hold no project any more.
 * @param {Plant} plant changed in place
 * @param {{place: SpeciesSymbol, symbols: PlantSymbol[], cost: number}[]} builds checked symbols, and the energy paid
 *   for their one organ
 */
export function buildAt(plant, builds) {
  const firstSeq = plant.nextSeq;
  const { symbols } = plant;
  for (const { place, symbols: produced, cost } of builds) {
    symbols.splice(symbols.indexOf(place), 1, ...adopt(plant, produced, () => cost));
  }
  rewrite(plant, symbols);
  encloseNewborn(plant, firstSeq);
}

/** Turns finished projects into organs: of places into what they hold, the root project into a unit. A seed stays. */
function buildOrgans(plant, targets, books) {
  const finished = targets.filter((target) => target !== plant.root && target !== plant.seed);
  if (targets.includes(plant.root)) growRoot(plant);
  if (finished.length === 0) return;
  for (const { slot } of finished) releaseSlot(plant, slot);
  buildAt(plant, finished);
  books.births += finished.length;
}

/** The full decision of a living plant, once its light is read. */
function live(plant, species, around, dt, books) {
  plant.rest.species = null;
  plant.inflow = inflowAfter(plant, around.water, dt);
  const prices = priceResources(plant, species, around.supply);
  plant.prices = prices;
  const short = payWater(plant, species, dt, books);
  photosynthesize(plant, species, prices, dt, books);
  const missedEnergy = payUpkeep(plant, species, dt, books);
  if (short || missedEnergy > 0) wilt(plant, species, around.map, missedEnergy, dt, books);
  if (books.deaths > 0) {
    retire(plant, species, books);
    if (plant.dead) return;
    readLight(plant, species, around);
  }
  dropOrgans(plant, species, around, prices, books);
  if (plant.dead) return;
  startProjects(plant, species, around);
  let worthy = valueProjects(plant, species, around, prices);
  if (plant.stemmed && dropPieces(plant, species, prices, books)) {
    worthy = valueProjects(plant, species, around, prices);
  }
  if (worthy) {
    buildOrgans(plant, invest(plant, dt), books);
  } else if (plant.settled && !plant.restless) {
    // Nothing built or paid, and nothing wilted or dropped, either of which would have made the plant restless.
    remember(plant, species, around, prices, caught, potential);
  }
}

const checkAmount = (value, name) => {
  if (!(value >= 0 && Number.isFinite(value))) {
    throw new Error(`stepPlant: ${name} is ${value}; give a finite amount of at least 0`);
  }
};

/** Moves the plant's clocks on by `dt`. */
function advance(plant, species, dt) {
  plant.time += dt;
  plant.lastDt = dt;
  plant.lastClock = dt / species.phyllochron_s;
  plant.clock += plant.lastClock;
}

/**
 * Advances the plant by `dt`, changing it and the light map in place. It may be stepped with another species or size
 * at any time; what it holds stays the same. While nothing calls for a decision the plant rests: it takes in and uses
 * water, makes its upkeep again and ages, and neither reads its light nor changes the map (GM38).
 * @param {Plant} plant
 * @param {Species} species
 * @param {Surroundings} around
 * @param {number} dt s
 * @returns {StepResult}
 */
export function stepPlant(plant, species, around, dt) {
  if (!(dt > 0 && Number.isFinite(dt))) throw new Error(`stepPlant: dt is ${dt}; give seconds above 0`);
  checkAmount(around.water, 'water');
  checkAmount(around.supply, 'supply');
  checkAmount(around.supplyOneMore, 'supplyOneMore');
  const books = {
    waterUsed: 0, waterLost: 0, energyMade: 0, energyUsed: 0, energyLost: 0, births: 0, deaths: 0, drops: 0,
  };
  if (rests(plant, species, around, dt)) {
    advance(plant, species, dt);
    rest(plant, around, dt, books);
    return books;
  }
  if (plant.restless) removeFaded(plant, species);
  // The light at the start of the step, when a leaf just built has no blade yet.
  if (!plant.dead) refreshLight(plant, species, around);
  advance(plant, species, dt);
  if (plant.restless) {
    // Stem pieces that were dropped or whose plant is dead fade, also once no leaf or flower is left.
    plant.restless = plant.stemmed && !plant.pieces.every(isAlive);
    ageOrgans(plant, plant.leaves, dt);
    if (plant.flowering) ageOrgans(plant, plant.flowers, dt);
  }
  if (plant.dead) {
    books.waterLost = around.water;
  } else {
    plant.water += around.water;
    live(plant, species, around, dt, books);
  }
  updatePose(plant);
  plant.shownClock = plant.clock;
  return books;
}

/**
 * The store, the living leaves, flowers and stem pieces, the roots and the paid parts of open projects.
 * @param {Plant} plant
 * @returns {number} energy
 */
export function plantEnergy(plant) {
  const { leafArea, flowers } = plant.index;
  let held = plant.energy + leafArea + plant.rootEnergy;
  if (plant.flowering) for (const { cost } of flowers) held += cost;
  for (const { death, cost } of plant.pieces) if (death === null) held += cost;
  return openProjects(plant).reduce((sum, { paid }) => sum + paid, held);
}

/**
 * @param {Plant} plant
 * @returns {string} such as `S0 L3 B3 [S1 L1 A2] L4 A5`
 */
export function plantString(plant) {
  return formatString(plant.symbols);
}

/**
 * Every leaf in the string, wilting and fading ones included: the most records poseLeaves writes.
 * @param {Plant} plant
 * @returns {number}
 */
export function leafCount(plant) {
  return plant.leaves.length;
}
