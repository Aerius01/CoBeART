// A living plant: how it is made, and its step, which spends water and energy, decides and builds (GM1 to GM14). The
// parts of a step that stand elsewhere: its blades and their light (plant-light.mjs), what it pays to stay alive
// (spending.mjs), what it loses (losses.mjs) and how that fades (fading.mjs), what it could build (options.mjs) and the
// paying of that (projects.mjs).
// stepPlant changes the plant and the light map in place. Water is in the ground's unit, energy in full-size leaves.
//
// A glade holds far more plants than fit in the processor's cache, and chasing the objects of a leaf costs more than
// the arithmetic. So what a step reads of every living leaf, flower and project lies packed in the plant's `blades` and
// `values`, by slot (slots.mjs), and a step touches the objects only where something changes.
//
// Most turns of a full-grown plant would change nothing. After a decision that did nothing, the plant rests at its
// next turns, for as long as what that decision saw still holds (GM38, rest.mjs).

import { seedRng } from '../sim/rng.mjs';
import { ageOrgans, agePieces, removeFaded } from './fading.mjs';
import { dropByWorth, dropLeaves, dropPieces, retire, wilt, wither } from './losses.mjs';
import { fullWater, inflowAfter, priceResources, upkeepOf } from './needs.mjs';
import { drawFrom, startProjects } from './options.mjs';
import { barePieces, createIndex, livesByWorth, rewrite } from './plant-index.mjs';
import { caught, potential, readLight, refreshLight } from './plant-light.mjs';
import { refreshHealth, snapshotPose } from './pose.mjs';
import { invest, openProjects, paySeed, valueProjects } from './projects.mjs';
import { createRestMemo, remember, rest, rests } from './rest.mjs';
import { FIRST_UNIT_WORTH, growRoot } from './roots.mjs';
import { bodyWorth, leastPaid, openFlowerSize } from './seeds.mjs';
import { releaseSlot, takeSlot } from './slots.mjs';
import {
  missedEnergy, missedWater, payUpkeep, payWater, photosynthesize, spendByWorth,
} from './spending.mjs';
import { formatString, longestSheath } from './string.mjs';
import {
  ENGINE_KINDS, NOT_DROPPED, checkBuild, checkSeedling, checkSymbols, priceOf, reproduces,
} from './species.mjs';
import { updateUsual } from './usual.mjs';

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
 * @property {boolean} flowersLean whether its flowers count in the lean of their shoot, as drawn ones do: one that is
 *   not drawn would tilt leaves for no visible reason as it withers
 * @property {Stem[]} pieces every stem piece of the string, in string order
 * @property {boolean} stemmed it has stem pieces or could build one at some time; as `flowering` for what concerns them
 * @property {PlantIndex} index
 * @property {number} water stored
 * @property {number} energy stored
 * @property {number} units root units; 0 once dead
 * @property {number} rootHealth from 1 to 0, that of the outermost unit: at 0 it withers. A new unit takes it over
 * @property {number} rootEnergy energy paid into the roots it has, the first unit's worth included
 * @property {import('./slots.mjs').PlantProject | null} root the open root project; null before the first step, after a
 *   unit is finished until the next step, and once dead
 * @property {import('./slots.mjs').PlantProject | null} seed the seed it pays for or, ripe, waits to release; null
 *   before the first step, after a release until the next step, and once dead. None opens while seeds are worth nothing
 *   or, with `reproduction`, before a flower is open
 * @property {number} seedPace how much of its next seed its open flowers could have made already, from 0 to 1; 0
 *   without `reproduction`
 * @property {number} inflow water per s it took in lately, smoothed over its steps
 * @property {number} income energy per s it made in the last step
 * @property {number} need water per s its leaves, flowers, stem pieces and roots asked for in the last step
 * @property {Prices | null} prices of its last full decision; null before the first. A resting turn leaves them, so a
 *   new object shows that the plant decided
 * @property {Prices | null} usual those prices as they usually are (usual.mjs), changed in place; null before the first
 *   decision and for a species without `reproduction`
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
 * @property {number} shownClock `clock` when its leaf records last changed, from which the births in them count. A
 *   resting turn leaves it unless something still wilts or fades: nothing else in the records changes but the time
 *   since
 * @property {boolean} dead it lives no more: `retire` of losses.mjs says when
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
 * @property {number} waterUsed by its leaves, flowers, stem pieces and roots
 * @property {number} waterLost with its death
 * @property {number} energyMade by photosynthesis
 * @property {number} energyUsed for upkeep
 * @property {number} energyLost with leaves, flowers, stem pieces, projects, roots and its death
 * @property {number} births leaves, flowers and stem pieces born
 * @property {number} deaths leaves, flowers and stem pieces that died of shortage
 * @property {number} drops leaves, flowers and stem pieces it dropped
 */

/**
 * @param {Plant} plant
 * @returns {number} the summed area of the living leaves, in full-size leaves
 */
export const livingSize = ({ index }) => index.leafArea;

/** An engine leaf from a produced one. Every field by name, not spread, so that all leaves share one memory layout. */
function createLeaf({ kind, rank, size, azimuth, angle_offset, scale, sheath_m, phase, variant }, seq, birth, slot) {
  return {
    kind, rank, size, azimuth, angle_offset, scale, sheath_m, phase, variant, seq, birth, slot, enclosing_m: 0,
    death: null, health: 1, prevHealth: 1, fadeStart: Infinity, wiltRate: 0, dropped: NOT_DROPPED, settled: false,
    below: null,
  };
}
// Holds fractions and is made before any plant, so V8 stores these fields as doubles from the start and the first
// hungry leaf does not change the layout of all leaves. Exported to stay referenced: otherwise V8 may drop the layout
// in a garbage collection when no leaf is left.
export const LAYOUT_LEAF = Object.assign(createLeaf({ kind: 'L', rank: 1, size: 0.5, azimuth: 0.5, angle_offset: 0.5,
  scale: 0.5, sheath_m: 0.5, phase: 0.5, variant: 0 }, 0, 0.5, 0), {
  enclosing_m: 0.5, health: 0.5, prevHealth: 0.5, wiltRate: 0.5,
});

/** The unit vector of the direction an axis has. */
const axisOf = (azimuth, splay) =>
  [Math.sin(splay) * Math.cos(azimuth), Math.sin(splay) * Math.sin(azimuth), Math.cos(splay)];

/** An engine flower from a produced one, for which `cost` was paid. */
function createFlower({ kind, rank, size, azimuth, splay, turn, stalk_m, phase }, seq, birth, slot, cost) {
  const [axisX, axisY, axisZ] = axisOf(azimuth, splay);
  return {
    kind, rank, size, azimuth, splay, turn, stalk_m, phase, axisX, axisY, axisZ, seq, birth, slot, cost, death: null,
    health: 1, prevHealth: 1, fadeStart: Infinity, wiltRate: 0, dropped: NOT_DROPPED, below: null, settled: false,
  };
}

/** An engine stem piece from a produced one, for which `cost` was paid. */
function createPiece({ kind, length_m, thickness_m, azimuth, splay, size }, seq, birth, cost) {
  const [axisX, axisY, axisZ] = axisOf(azimuth, splay);
  return {
    kind, length_m, thickness_m, azimuth, splay, size, axisX, axisY, axisZ, seq, birth, cost, death: null, health: 1,
    prevHealth: 1, fadeStart: Infinity, wiltRate: 0, below: null, shoot: null,
  };
}

/**
 * Copies produced symbols into engine symbols: numbered in order, organs born now, places without a project. `atTip`
 * tells whether they end their shoot, whose tip their last one then is, if it is a place. `paidFor` tells what was paid
 * for a flower or stem piece. The plant's string must be rewritten with them.
 */
function adopt(plant, produced, atTip, paidFor) {
  return produced.map((symbol, i) => {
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
    if (ENGINE_KINDS.includes(symbol.kind)) return { ...symbol, seq };
    const isTip = i === produced.length - 1 ? atTip : produced[i + 1].kind === ']';
    return { ...symbol, seq, project: null, below: null, isTip };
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

/** Brings what the leaf records are made of up to the plant's age. */
function show(plant) {
  updatePose(plant);
  plant.shownClock = plant.clock;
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
  const { water, stem_size: stemSize } = species.seedling;
  const least = leastPaid(species);
  if (paid !== null && !(paid >= least)) {
    throw new Error(`createPlant: paid is ${paid}; a seedling of ${species.name} needs at least ${least}`);
  }
  const spare = paid === null ? species.seedling.energy : paid - bodyWorth(species);
  const energy = Math.max(0, spare);
  const plant = {
    symbols: [], shoots: [], leaves: [], flowers: [], flowering: false,
    flowersLean: species.organs.flower?.drawn !== false, pieces: [], stemmed: false,
    index: createIndex(), water, energy, units: 1,
    rootHealth: 1, rootEnergy: FIRST_UNIT_WORTH, root: null, seed: null, seedPace: 0, inflow: 0, income: 0, need: 0,
    prices: null, usual: null, mmPerModelMetre: 0, shapes: null,
    blades: new Int32Array(0), values: new Float64Array(0),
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
    (piece) => priceOf(species, piece);
  rewrite(plant, adopt(plant, produced, true, costOfPiece));
  encloseNewborn(plant, 0);
  plant.need = fullWater(plant, species);
  updatePose(plant);
  return plant;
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
    symbols.splice(symbols.indexOf(place), 1, ...adopt(plant, produced, place.isTip, () => cost));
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

/**
 * Pays what the plant needs to stay alive, lets it make energy, lets wilt what goes without and drops what is not worth
 * keeping: of a species without `reproduction`, by the rules of the grass. Afterwards the plant may be dead.
 */
function endure(plant, species, around, prices, dt, books) {
  const short = payWater(plant, species, dt, books);
  photosynthesize(plant, species, prices, plant.index.youngest, dt, books);
  const missedUpkeep = payUpkeep(plant, species, dt, books);
  if (short || missedUpkeep > 0) wilt(plant, species, around.map, missedWater, missedUpkeep, dt, books);
  if (books.deaths > 0) {
    retire(plant, species, books);
    if (plant.dead) return;
    readLight(plant, species, around);
  }
  dropLeaves(plant, species, around, prices, books);
}

/**
 * The same of a species with `reproduction`: its organs are served, wither and are dropped by worth (GF27). Returns
 * what dropByWorth does, 0 for a dead plant.
 */
function endureByWorth(plant, species, around, prices, dt, books) {
  updateUsual(plant, species, dt);
  if (spendByWorth(plant, species, around, prices, dt, books)) {
    wither(plant, species, around.map, missedWater, missedEnergy, dt, books);
  }
  if (books.deaths > 0 || plant.units === 0) {
    retire(plant, species, books);
    if (plant.dead) return 0;
    readLight(plant, species, around);
  }
  return dropByWorth(plant, species, around, prices, books);
}

/** The full decision of a living plant, once its light is read. */
function live(plant, species, around, dt, books) {
  plant.rest.species = null;
  plant.inflow = inflowAfter(plant, around.water, dt);
  const prices = priceResources(plant, species, around.supply);
  plant.prices = prices;
  const byWorth = reproduces(species);
  let dropRoom = Infinity;
  if (byWorth) dropRoom = endureByWorth(plant, species, around, prices, dt, books);
  else endure(plant, species, around, prices, dt, books);
  if (plant.dead) return;
  startProjects(plant, species, around);
  let worthy = valueProjects(plant, species, around, prices);
  if (plant.stemmed && dropPieces(plant, species, around, prices, books)) {
    if (plant.dead) return;
    worthy = valueProjects(plant, species, around, prices);
  }
  if (byWorth) paySeed(plant, species, openFlowerSize(plant, species), upkeepOf(plant, species), dt);
  if (worthy) buildOrgans(plant, invest(plant, dt), books);
  // Nothing was worth paying but a seed. A resting plant with the need to reproduce pays for seeds too, and what it has
  // lost goes on fading, but a bare stem piece is only waiting to be dropped. Any other must have lost nothing lately.
  const keeps = byWorth ? dropRoom > 0 && barePieces(plant).length === 0 : !plant.restless;
  if (!worthy && plant.settled && keeps) {
    remember(plant, species, around, prices, caught, potential, dropRoom);
  }
}

const checkAmount = (value, name) => {
  if (!(value >= 0 && Number.isFinite(value))) {
    throw new Error(`stepPlant: ${name} is ${value}; give a finite amount of at least 0`);
  }
};

/** Lets what the plant lost before wilt and fade on, and notes whether any of it is left. */
function ageLosses(plant, dt) {
  plant.restless = false;
  if (plant.stemmed) agePieces(plant, dt);
  const inOrder = !livesByWorth(plant);
  for (const { leaves, flowers } of plant.shoots) {
    ageOrgans(plant, leaves, inOrder, dt);
    if (plant.flowering) ageOrgans(plant, flowers, inOrder, dt);
  }
}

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
 * water, makes its upkeep again and ages, and neither reads its light nor changes the map (GM38). One with the need to
 * reproduce makes all that its store can take instead and pays for its seeds, and what it lost before withers and fades
 * on.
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
    if (plant.restless) {
      ageLosses(plant, dt);
      show(plant);
    }
    return books;
  }
  if (plant.restless) removeFaded(plant, species);
  // The light at the start of the step, when a leaf just built has no blade yet.
  if (!plant.dead) refreshLight(plant, species, around);
  advance(plant, species, dt);
  if (plant.restless) ageLosses(plant, dt);
  if (plant.dead) {
    books.waterLost = around.water;
  } else {
    plant.water += around.water;
    live(plant, species, around, dt, books);
  }
  show(plant);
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
