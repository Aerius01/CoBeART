// A living plant: its water and energy, and the step that spends, starves, drops and builds (GM1 to GM13). stepPlant
// changes the plant and the light map in place. Water is in the ground's unit, energy in full-size leaves.
//
// A glade holds far more plants than fit in the processor's cache, and chasing the objects of a leaf costs more than
// the arithmetic. So what a step reads of every living leaf and project lies packed in the plant's `blades` and
// `values`, by slot, and a step touches the leaf objects only where something changes.

import { nextFloat, seedRng } from '../sim/rng.mjs';
import { BLADE_POINTS, MATURE_AGE } from './blade.mjs';
import { leafWorth, payProjects, price, projectReturn } from './economy.mjs';
import {
  addBlade, caughtArea, clearOwn, createBlade, fillOwn, fullLeafArea, placeBlade, removeBlade, takenFromOwn,
} from './light.mjs';
import { snapshotPose } from './pose.mjs';
import { dropEmptyShoots, formatString, indexShoots, speciesSymbolsAfter } from './string.mjs';
import { ENGINE_KINDS, SpeciesError, checkBuild, checkSymbols } from './species.mjs';

/** A share this small is rounding, not a shortage or a rest to pay. */
const SHARE_TOLERANCE = 1e-9;
/** Health this low is zero but for rounding. */
const HEALTH_TOLERANCE = 1e-12;
/** Seconds by which summed time steps may fall short of a duration. */
const TIME_TOLERANCE = 1e-9;
/** The light map's unit of leaf area is 0.01 mm². */
const UNITS_PER_MM2 = 100;

/** Integers per slot of `plant.blades`: the cells of a blade's points, then their areas. */
const BLADE_STRIDE = 2 * BLADE_POINTS;
// Numbers per slot of `plant.values`.
const VALUE_STRIDE = 4;
/** Area in full-size leaves: a leaf's `size`, a project's `cost`. */
const SIZE = 0;
/** Leaf: area of its full-grown blade in the light map's unit; 0 until first placed. */
const GROWN = 1;
/** Project: energy paid. */
const PAID = 1;
/** Project: its return and its light, as in OpenProject. */
const RATIO = 2;
const LIGHT = 3;

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./species.mjs').PlantSymbol} PlantSymbol */
/** @typedef {import('./species.mjs').SpeciesSymbol} SpeciesSymbol */
/** @typedef {import('./species.mjs').Leaf} Leaf */
/** @typedef {import('./species.mjs').Project} Project */
/** @typedef {import('./string.mjs').Shoot} Shoot */
/** @typedef {import('./economy.mjs').Prices} Prices */

/**
 * What a step looks through, derived from the string and rebuilt with it.
 * @typedef {object} PlantIndex
 * @property {Leaf[]} leaves the living leaves, shoot by shoot in birth order
 * @property {number[]} slots of those leaves
 * @property {number[]} starts entry in `leaves` of each shoot's oldest living leaf, shoots without one left out; then
 *   the number of leaves
 * @property {number[]} youngest entries in `leaves`, youngest leaf first
 * @property {SpeciesSymbol[]} places those with a project
 * @property {number[]} projectSlots slots of those projects
 * @property {{symbol: SpeciesSymbol, shoot: Shoot}[]} idle places without one
 * @property {Species | null} asked the species whose rules the idle places have refused; null before they were asked
 */

/**
 * @typedef {object} Plant
 * @property {PlantSymbol[]} symbols the string
 * @property {Shoot[]} shoots index of the string
 * @property {Leaf[]} leaves every leaf of the string, youngest first
 * @property {PlantIndex} index
 * @property {number} water stored
 * @property {number} energy stored
 * @property {number} got water per s it took in lately, smoothed over its steps
 * @property {number} income energy per s it made in the last step
 * @property {number} need water per s its leaves asked for in the last step
 * @property {Prices | null} prices of its last step; null before the first
 * @property {number} mmPerModelMetre the size its blades have in the light map; 0 before the first step
 * @property {Int32Array} blades BLADE_STRIDE numbers per slot: where the blade of a living leaf lies in the light map,
 *   or that of a project would when full grown
 * @property {Float64Array} values VALUE_STRIDE numbers per slot
 * @property {number[]} freeSlots
 * @property {boolean} settled no blade in the light map changes any more
 * @property {boolean} restless a leaf has ended or wilted, so that its health or fading may go on
 * @property {boolean} poseStale a leaf changed since `pose` was built
 * @property {number} time s since creation
 * @property {number} lastDt the last step's dt, for posing
 * @property {number} clock age in phyllochrons: the sum of dt / phyllochron_s of its steps. A leaf's `birth` is on it,
 *   so stepping with another phyllochron_s does not re-age the leaves.
 * @property {number} lastClock what the last step added to `clock`, for posing
 * @property {boolean} dead no living leaf
 * @property {boolean} gone dead and its last leaf removed
 * @property {Uint32Array} rng
 * @property {number} nextSeq
 * @property {Float64Array} pose what poseLeaves reads of the shoots and leaves, in the layout of pose.mjs. Derived:
 *   createPlant and stepPlant rebuild it when a leaf changed.
 */

/**
 * What a plant finds around it in one step.
 * @typedef {object} Surroundings
 * @property {import('./light.mjs').LightMap} map changed in place; the same one in every step of the plant
 * @property {import('./light.mjs').OwnIndex} own scratch of `map`, empty between steps
 * @property {import('./light.mjs').PlantPlace} place
 * @property {number} water what it took from the ground since its last step
 * @property {number} supply water per s the ground can still give it
 */

/**
 * What one step moved. The plant's water changes by `Surroundings.water - waterUsed - waterLost`, its plantEnergy by
 * `energyMade - energyUsed - energyLost`.
 * @typedef {object} StepResult
 * @property {number} waterUsed by its leaves
 * @property {number} waterLost with its death
 * @property {number} energyMade by photosynthesis
 * @property {number} energyUsed for upkeep
 * @property {number} energyLost with leaves, projects and its death
 * @property {number} births leaves born
 * @property {number} deaths leaves that died of shortage
 * @property {number} drops leaves it dropped
 */

/**
 * A project as openProjects gives it. Energy is in full-size leaves.
 * @typedef {object} OpenProject
 * @property {string} action
 * @property {number} cost energy
 * @property {number} paid energy; paid / cost is the share done
 * @property {number} ratio return as of the plant's last step: worth over the price of what was left to pay. Only a
 *   project above 1 is paid; for the others this is an upper bound, as `light` is.
 * @property {number} light what its leaf would catch, in fully lit full-size leaves, less what it would take from the
 *   plant's own leaves. That part is left out where the project is not worth paying even without it.
 */

// Scratch, which carries nothing from one step to the next: single blades, and for each entry of the plant's
// index its blade, the light it catches now and would catch full grown (fully lit full-size leaves), and the share of
// its water that was missing.
const oneBlade = createBlade();
let candidate = createBlade();
let bestCandidate = createBlade();
const bladePool = [];
const blades = [];
let caught = new Float64Array(64);
let potential = new Float64Array(64);
let missed = new Float64Array(64);
/** One Offer per project. */
const offerPool = [];
const offers = [];

function reserveScratch(count) {
  while (bladePool.length < count) bladePool.push(createBlade());
  if (count <= caught.length) return;
  caught = new Float64Array(2 * count);
  potential = new Float64Array(2 * count);
  missed = new Float64Array(2 * count);
}

const drawFrom = (plant) => () => nextFloat(plant.rng, plant.rng);

/**
 * @param {Leaf} leaf
 * @returns {boolean} false from its death or drop on, while it still wilts and fades
 */
export const isAlive = (leaf) => leaf.death === null;

/**
 * @param {Plant} plant
 * @returns {number} the summed area of the living leaves, in full-size leaves
 */
export function livingSize({ index: { slots }, values }) {
  let size = 0;
  for (let k = 0; k < slots.length; k++) size += values[slots[k] * VALUE_STRIDE + SIZE];
  return size;
}

/** A slot for a leaf or project of `size`, with an empty blade. */
function takeSlot(plant, size) {
  if (plant.freeSlots.length === 0) {
    const count = plant.values.length / VALUE_STRIDE;
    const wanted = Math.max(8, 2 * count);
    const { blades: oldBlades, values: oldValues } = plant;
    plant.blades = new Int32Array(wanted * BLADE_STRIDE);
    plant.blades.set(oldBlades);
    plant.values = new Float64Array(wanted * VALUE_STRIDE);
    plant.values.set(oldValues);
    for (let slot = wanted - 1; slot >= count; slot--) plant.freeSlots.push(slot);
  }
  const slot = plant.freeSlots.pop();
  plant.blades.fill(0, slot * BLADE_STRIDE, (slot + 1) * BLADE_STRIDE);
  plant.values.fill(0, slot * VALUE_STRIDE, (slot + 1) * VALUE_STRIDE);
  plant.values[slot * VALUE_STRIDE + SIZE] = size;
  return slot;
}

function storeBlade(plant, slot, { cells, areas }) {
  for (let i = 0, o = slot * BLADE_STRIDE; i < BLADE_POINTS; i++, o++) {
    plant.blades[o] = cells[i];
    plant.blades[o + BLADE_POINTS] = areas[i];
  }
}

/** Copies the blade of a slot into `blade` and returns it. */
function loadBlade(plant, slot, blade) {
  for (let i = 0, o = slot * BLADE_STRIDE; i < BLADE_POINTS; i++, o++) {
    blade.cells[i] = plant.blades[o];
    blade.areas[i] = plant.blades[o + BLADE_POINTS];
  }
  return blade;
}

/** @returns {PlantIndex} */
function indexPlant(shoots) {
  const index = {
    leaves: [], slots: [], starts: [], youngest: [], places: [], projectSlots: [], idle: [], asked: null,
  };
  for (const shoot of shoots) {
    const first = index.leaves.length;
    for (const leaf of shoot.leaves) if (isAlive(leaf)) index.leaves.push(leaf);
    if (index.leaves.length > first) index.starts.push(first);
    for (const symbol of shoot.others) {
      if (symbol.project) index.places.push(symbol);
      else index.idle.push({ symbol, shoot });
    }
  }
  const { leaves } = index;
  index.starts.push(leaves.length);
  index.projectSlots = index.places.map((symbol) => symbol.project.slot);
  index.slots = leaves.map((leaf) => leaf.slot);
  index.youngest = leaves.map((_, k) => k).sort((a, b) => leaves[b].seq - leaves[a].seq);
  return index;
}

/** Replaces the plant's string and what is derived from it. Also needed after a leaf's end. */
function rewrite(plant, symbols) {
  plant.symbols = symbols;
  plant.shoots = indexShoots(symbols);
  plant.leaves = symbols.filter((s) => s.kind === 'L').sort((a, b) => b.seq - a.seq);
  plant.index = indexPlant(plant.shoots);
  plant.poseStale = true;
}

/** An engine leaf from a produced one. Every field by name, not spread, so that all leaves share one memory layout. */
function createLeaf({ kind, rank, size, azimuth, angle_offset, scale, sheath_m, phase, variant }, seq, birth, slot) {
  return {
    kind, rank, size, azimuth, angle_offset, scale, sheath_m, phase, variant, seq, birth, slot, enclosing_m: 0,
    death: null, health: 1, prevHealth: 1, fadeStart: Infinity, wiltRate: 0, dropped: 0, settled: false,
  };
}
// Holds fractions and is made before any plant, so V8 stores these fields as doubles from the start and the first
// hungry leaf does not change the layout of all leaves. Exported to stay referenced: otherwise V8 may drop the layout
// in a garbage collection when no leaf is left.
export const LAYOUT_LEAF = Object.assign(createLeaf({ kind: 'L', rank: 1, size: 0.5, azimuth: 0.5, angle_offset: 0.5,
  scale: 0.5, sheath_m: 0.5, phase: 0.5, variant: 0 }, 0, 0.5, 0), {
  enclosing_m: 0.5, health: 0.5, prevHealth: 0.5, wiltRate: 0.5,
});

/** Copies produced symbols into engine symbols: numbered in order, leaves born now, places without a project. */
function adopt(plant, produced) {
  return produced.map((symbol) => {
    const seq = plant.nextSeq++;
    if (symbol.kind === 'L') return createLeaf(symbol, seq, plant.clock, takeSlot(plant, symbol.size));
    return ENGINE_KINDS.includes(symbol.kind) ? { ...symbol, seq } : { ...symbol, seq, project: null };
  });
}

/** Longest full sheath among the living ones of the first `count` leaves, 0 for none. */
function longestSheath(leaves, count) {
  let longest = 0;
  for (let k = 0; k < count; k++) if (isAlive(leaves[k])) longest = Math.max(longest, leaves[k].sheath_m);
  return longest;
}

/** Fixes the enclosing height of the leaves just born, those numbered from `firstSeq` on. */
function welcome(plant, firstSeq) {
  plant.settled = false;
  for (const { leaves } of plant.shoots) {
    for (let k = leaves.length - 1; k >= 0 && leaves[k].seq >= firstSeq; k--) {
      leaves[k].enclosing_m = longestSheath(leaves, k);
    }
  }
}

function updatePose(plant) {
  if (plant.poseStale) snapshotPose(plant);
  plant.poseStale = false;
}

/**
 * A new plant: its first leaf, which nobody pays, and the water and energy of `species.seedling`.
 * @param {Species} species a validated species
 * @param {number} seed integer in [0, 2^32 - 1]
 * @returns {Plant}
 */
export function createPlant(species, seed) {
  const { water, energy } = species.seedling;
  const plant = {
    symbols: [], shoots: [], leaves: [], index: indexPlant([]), water, energy, got: 0, income: 0, need: 0, prices: null,
    mmPerModelMetre: 0, blades: new Int32Array(0), values: new Float64Array(0), freeSlots: [], settled: false,
    restless: false, poseStale: true, time: 0, lastDt: 0, clock: 0, lastClock: 0, dead: false, gone: false,
    rng: seedRng(seed), nextSeq: 0, pose: new Float64Array(0),
  };
  const offer = species.axiom(drawFrom(plant));
  checkBuild(species, offer, 'axiom');
  const produced = offer.produce(drawFrom(plant));
  checkSymbols(species, produced, `axiom (${offer.action})`, true);
  rewrite(plant, adopt(plant, produced));
  welcome(plant, 0);
  const { flows } = species.organs.leaf;
  plant.need = (flows.water + flows.photoWater) * livingSize(plant);
  updatePose(plant);
  return plant;
}

/**
 * What the plant wants from the ground over `dt`: what its leaves need and what fills its reserve, at most its uptake.
 * @param {Plant} plant
 * @param {Species} species
 * @param {number} dt s
 * @returns {number} water
 */
export function demand(plant, species, dt) {
  if (plant.dead) return 0;
  const { uptake, reserve_max: reserveMax } = species.water;
  return Math.min(uptake * dt, plant.need * dt + Math.max(0, reserveMax - plant.water));
}

/** Removes leaves that have finished fading, then the shoots this empties. */
function removeFaded(plant, species) {
  const last = plant.time - species.organs.leaf.fade_s + TIME_TOLERANCE;
  let faded = false;
  for (const leaf of plant.leaves) if (leaf.fadeStart <= last) faded = true;
  if (!faded) return;
  rewrite(plant, dropEmptyShoots(plant.symbols.filter((s) => s.kind !== 'L' || s.fadeStart > last)));
  plant.gone = plant.leaves.length === 0;
}

/** Advances what happens to a leaf by time alone: the wilting of the dropped ones and what the last step changed. */
function settleLeaves(plant, dt) {
  plant.restless = false;
  for (const leaf of plant.leaves) {
    if (leaf.prevHealth !== leaf.health || leaf.dropped === 1) plant.poseStale = true;
    leaf.prevHealth = leaf.health;
    if (isAlive(leaf)) continue;
    plant.restless = true;
    if (leaf.dropped === 0) continue;
    leaf.dropped = 2;
    if (leaf.fadeStart !== Infinity) continue;
    const health = leaf.health - leaf.wiltRate * dt;
    leaf.health = health > HEALTH_TOLERANCE ? health : 0;
    if (leaf.health === 0) leaf.fadeStart = plant.time;
    plant.poseStale = true;
  }
}

/** Area of a blade in the light map's unit. */
function bladeArea({ areas }) {
  let area = 0;
  for (let i = 0; i < BLADE_POINTS; i++) area += areas[i];
  return area;
}

/**
 * Brings the plant's blades in the light map up to its age, and all of them and those of its projects to its size if
 * that has changed. Without a step in between, a second call changes nothing.
 */
function updateBlades(plant, { map, place }) {
  const resized = plant.mmPerModelMetre !== place.mmPerModelMetre;
  if (plant.settled && !resized) return;
  plant.settled = true;
  for (const { symbol: shoot, leaves } of plant.shoots) {
    for (const leaf of leaves) {
      if (!isAlive(leaf) || (leaf.settled && !resized)) continue;
      const { slot, enclosing_m: enclosing } = leaf;
      const grown = slot * VALUE_STRIDE + GROWN;
      removeBlade(map, loadBlade(plant, slot, oneBlade));
      if (plant.values[grown] === 0 || resized) {
        placeBlade(map, place, shoot, leaf, MATURE_AGE, enclosing, oneBlade);
        plant.values[grown] = bladeArea(oneBlade);
      }
      const age = Math.min(MATURE_AGE, plant.clock - leaf.birth);
      placeBlade(map, place, shoot, leaf, age, enclosing, oneBlade);
      addBlade(map, oneBlade);
      storeBlade(plant, slot, oneBlade);
      leaf.settled = age === MATURE_AGE;
      if (!leaf.settled) plant.settled = false;
    }
  }
  if (!resized) return;
  for (const { project } of plant.index.places) {
    placeBlade(map, place, project.shoot, project.leaf, MATURE_AGE, project.enclosing_m, oneBlade);
    storeBlade(plant, project.slot, oneBlade);
  }
  plant.mmPerModelMetre = place.mmPerModelMetre;
}

/** Enters the living leaves into `own` and reads into the scratch what each catches. */
function readLight(plant, { map, own, place }) {
  const { slots } = plant.index;
  const count = slots.length;
  reserveScratch(count);
  blades.length = 0;
  for (let k = 0; k < count; k++) {
    blades.push(loadBlade(plant, slots[k], bladePool[k]));
    caught[k] = 0;
  }
  fillOwn(own, map, blades);
  const full = fullLeafArea(place.mmPerModelMetre) * UNITS_PER_MM2;
  for (let n = 0; n < own.count; n++) caught[own.owner[n]] += own.lit[n];
  for (let k = 0; k < count; k++) {
    caught[k] /= full;
    potential[k] = caught[k];
  }
  if (plant.settled) return;
  for (let k = 0; k < count; k++) {
    const area = bladeArea(blades[k]);
    if (area > 0) potential[k] *= plant.values[slots[k] * VALUE_STRIDE + GROWN] / area;
  }
}

/**
 * The light part of a step, alone: updates the plant's blades in the light map and reads what they catch. A step
 * right after it finds the light as it would have without it.
 * @param {Plant} plant
 * @param {Pick<Surroundings, 'map' | 'own' | 'place'>} around
 */
export function refreshLight(plant, around) {
  updateBlades(plant, around);
  readLight(plant, around);
}

/** What water and energy are worth to the plant, from its stores and inflows against what it needs (GM11). */
function priceResources(plant, species, size, supply) {
  const { decisions: { rates, horizon_s: horizon, value_min: floor, scarcity }, phyllochron_s: phyllochron } = species;
  const { flows } = species.organs.leaf;
  const leafWater = flows.water + flows.photoWater;
  const waterRatio = (plant.water + Math.max(plant.got, supply) * horizon) / (leafWater * size * horizon);
  // Energy is wanted for upkeep and for one full-size leaf per phyllochron.
  const energyRatio = (plant.energy + plant.income * horizon) / ((flows.upkeep * size + 1 / phyllochron) * horizon);
  const water = price(waterRatio, scarcity.water, floor.water, rates);
  water.value *= flows.income / leafWater;
  return { water, energy: price(energyRatio, scarcity.energy, floor.energy, rates) };
}

/**
 * Pays the water every leaf always needs, youngest leaf first, and notes in the scratch what each missed.
 * @returns {boolean} whether any leaf missed some
 */
function payWater(plant, { water }, dt, books) {
  const { values, index: { slots, youngest } } = plant;
  let short = false;
  for (const k of youngest) {
    const need = water * values[slots[k] * VALUE_STRIDE + SIZE] * dt;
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
function photosynthesize(plant, species, { water: waterPrice, energy: energyPrice }, size, dt, books) {
  const { flows } = species.organs.leaf;
  const { values, index: { slots, youngest } } = plant;
  // What the store can take once the upkeep of this step has left it.
  const room = species.energy.store_max - plant.energy + flows.upkeep * size * dt;
  let made = 0;
  let need = flows.water * size;
  for (const k of youngest) {
    const extra = flows.photoWater * values[slots[k] * VALUE_STRIDE + SIZE];
    // Decided on the grown leaf's light, or a young leaf would not even ask for its water.
    if (energyPrice.value * flows.income * potential[k] <= waterPrice.value * extra) continue;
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

/** Pays the leaves' upkeep in energy. Returns the missing share, which all leaves bear alike. */
function payUpkeep(plant, { upkeep }, size, dt, books) {
  const need = upkeep * size * dt;
  const paid = Math.min(need, plant.energy);
  plant.energy -= paid;
  books.energyUsed += paid;
  return need - paid > SHARE_TOLERANCE * need ? (need - paid) / need : 0;
}

/** Returns to the store what comes back of `energy` that was spent on something now lost. */
function salvage(plant, species, energy, books) {
  const back = species.decisions.recover_share * energy;
  plant.energy += back;
  books.energyLost += energy - back;
}

/** Gives up a place with its project. */
function losePlace(plant, species, symbol, books) {
  if (!symbol.project) return;
  const { slot } = symbol.project;
  salvage(plant, species, plant.values[slot * VALUE_STRIDE + PAID], books);
  plant.freeSlots.push(slot);
  symbol.project = null;
}

/**
 * Takes a leaf out of the economy at once: its shade, what comes back of its cost, and its place. The symbols this
 * loses go into `removed`; removeSymbols must follow.
 */
function endLeaf(plant, species, map, leaf, removed, books) {
  leaf.death = plant.time;
  plant.restless = true;
  removeBlade(map, loadBlade(plant, leaf.slot, oneBlade));
  plant.freeSlots.push(leaf.slot);
  salvage(plant, species, leaf.size, books);
  for (const symbol of speciesSymbolsAfter(plant.symbols, leaf)) {
    losePlace(plant, species, symbol, books);
    removed.add(symbol);
  }
}

const removeSymbols = (plant, removed) => rewrite(plant, plant.symbols.filter((s) => !removed.has(s)));

/**
 * In each shoot the oldest living leaf wilts by the largest share of water any of the shoot's leaves missed and by the
 * share of energy the plant missed (GE30). At health 0 it dies.
 */
function wilt(plant, species, map, missedEnergy, dt, books) {
  const { leaves, starts } = plant.index;
  const removed = new Set();
  for (let s = 0; s < starts.length - 1; s++) {
    let missedWater = 0;
    for (let k = starts[s]; k < starts[s + 1]; k++) missedWater = Math.max(missedWater, missed[k]);
    if (missedWater === 0 && missedEnergy === 0) continue;
    const oldest = leaves[starts[s]];
    const health = oldest.health - dt * (missedWater / species.water.wilt_s + missedEnergy / species.energy.wilt_s);
    oldest.health = health > HEALTH_TOLERANCE ? health : 0;
    plant.restless = true;
    plant.poseStale = true;
    if (oldest.health > 0) continue;
    endLeaf(plant, species, map, oldest, removed, books);
    oldest.fadeStart = plant.time;
    books.deaths++;
  }
  if (books.deaths > 0) removeSymbols(plant, removed);
}

/** Shoots without living leaves lose their places; a plant without any is dead and loses what it holds. */
function retire(plant, species, books) {
  const removed = new Set();
  for (const { leaves, others } of plant.shoots) {
    if (leaves.some(isAlive)) continue;
    for (const symbol of others) {
      losePlace(plant, species, symbol, books);
      removed.add(symbol);
    }
  }
  if (removed.size > 0) removeSymbols(plant, removed);
  if (plant.index.leaves.length > 0) return;
  plant.dead = true;
  books.waterLost += plant.water;
  books.energyLost += plant.energy;
  Object.assign(plant, { water: 0, energy: 0, got: 0, income: 0, need: 0 });
}

/**
 * Drops the oldest living leaf of each shoot where keeping it is worth less than what comes back of it, never the
 * last one (GM13): it holds the shoot's tip, whose worth no leaf carries. A leaf born when this step began has no
 * blade yet to judge it by.
 */
function dropLeaves(plant, species, around, prices, books) {
  const { map, own, place } = around;
  const { flows } = species.organs.leaf;
  const { values, index: { leaves, slots, starts } } = plant;
  const full = fullLeafArea(place.mmPerModelMetre);
  const unseen = plant.clock - plant.lastClock;
  const dropped = [];
  for (let s = 0; s < starts.length - 1; s++) {
    const oldest = starts[s];
    if (starts[s + 1] - oldest < 2) continue;
    const size = values[slots[oldest] * VALUE_STRIDE + SIZE];
    const light = potential[oldest] - takenFromOwn(own, map, blades[oldest], oldest, true) / full;
    const back = species.decisions.recover_share * size * prices.energy.value;
    if (leafWorth(prices, flows, light, size, 0) < back && leaves[oldest].birth < unseen) dropped.push(leaves[oldest]);
  }
  if (dropped.length === 0) return;
  const removed = new Set();
  for (const leaf of dropped) {
    endLeaf(plant, species, map, leaf, removed, books);
    leaf.dropped = 1;
    leaf.wiltRate = leaf.health / species.water.wilt_s;
  }
  removeSymbols(plant, removed);
  books.drops += dropped.length;
  readLight(plant, around);
}

/** Light in full-size leaves that a blade not yet in the map would add to the plant. */
const addedLight = ({ map, own, place }, blade) =>
  (caughtArea(map, blade, false) - takenFromOwn(own, map, blade, -1, false)) / fullLeafArea(place.mmPerModelMetre);

/** Draws the placements a place compares and starts its project with the best one, which it keeps (GM12). */
function plan(plant, species, around, shoot, build, field) {
  let best = null;
  let bestLight = -Infinity;
  for (let k = 0; k < species.decisions.candidates; k++) {
    const symbols = build.produce(drawFrom(plant));
    checkSymbols(species, symbols, `${field} (${build.action})`);
    const side = symbols.find((s) => s.kind === 'S');
    const leaf = symbols.find((s) => s.kind === 'L');
    const on = side ?? shoot.symbol;
    const enclosing_m = side ? 0 : longestSheath(shoot.leaves, shoot.leaves.length);
    placeBlade(around.map, around.place, on, leaf, MATURE_AGE, enclosing_m, candidate);
    const light = addedLight(around, candidate);
    if (light <= bestLight) continue;
    best = { symbols, shoot: on, leaf, enclosing_m };
    bestLight = light;
    [candidate, bestCandidate] = [bestCandidate, candidate];
  }
  const cost = best.leaf.size;
  const slot = takeSlot(plant, cost);
  storeBlade(plant, slot, bestCandidate);
  return { action: build.action, cost, slot, ...best };
}

/** What a place offers now, or null. */
function offerOf(species, symbol, shoot) {
  const field = `rules.${symbol.kind}`;
  if (!Object.hasOwn(species.rules, symbol.kind)) {
    throw new SpeciesError(species.name, field, 'is missing; the plant holds a symbol of this kind');
  }
  const newestRank = shoot.leaves[shoot.leaves.length - 1].rank;
  const build = species.rules[symbol.kind](symbol, { species, shoot: shoot.symbol, newestRank });
  if (build !== null) checkBuild(species, build, field);
  return build;
}

/** Starts a project at every idle place that offers one. Until the string or the species changes, the others refuse. */
function startProjects(plant, species, around) {
  const { index } = plant;
  if (index.asked === species) return;
  index.idle = index.idle.filter(({ symbol, shoot }) => {
    const build = offerOf(species, symbol, shoot);
    if (build === null) return true;
    symbol.project = plan(plant, species, around, shoot, build, `rules.${symbol.kind}`);
    index.places.push(symbol);
    index.projectSlots.push(symbol.project.slot);
    return false;
  });
  index.asked = species;
}

/**
 * Fills `offers` with the plant's projects, valued at the present light and prices (GM11).
 * @returns {boolean} whether any is worth paying
 */
function valueProjects(plant, species, around, prices) {
  const { map, place } = around;
  const full = fullLeafArea(place.mmPerModelMetre);
  const { phyllochron_s: phyllochron } = species;
  const { flows, reference } = species.organs.leaf;
  const { values, index: { projectSlots } } = plant;
  offers.length = 0;
  let worthy = false;
  for (let i = 0; i < projectSlots.length; i++) {
    if (i === offerPool.length) offerPool.push({ ratio: 0.5, left: 0.5, rate: 0.5 });
    const offer = offerPool[i];
    const slot = projectSlots[i];
    const o = slot * VALUE_STRIDE;
    const cost = values[o + SIZE];
    loadBlade(plant, slot, oneBlade);
    offer.left = cost - values[o + PAID];
    offer.rate = cost / phyllochron;
    const delay = offer.left / offer.rate + reference.elongation_age * phyllochron;
    // Most projects are not worth paying even if they shaded no leaf of the plant. That is quick to see.
    let light = caughtArea(map, oneBlade, false) / full;
    offer.ratio = projectReturn(leafWorth(prices, flows, light, cost, delay), offer.left, prices.energy.value);
    if (offer.ratio > 1) {
      light = addedLight(around, oneBlade);
      offer.ratio = projectReturn(leafWorth(prices, flows, light, cost, delay), offer.left, prices.energy.value);
    }
    if (offer.ratio > 1) worthy = true;
    values[o + RATIO] = offer.ratio;
    values[o + LIGHT] = light;
    offers.push(offer);
  }
  return worthy;
}

/** Pays the projects in `offers` from the store (GM10) and returns the places whose project is finished. */
function invest(plant, dt) {
  const { values, index: { places, projectSlots } } = plant;
  const finished = [];
  const payments = payProjects(plant.energy, offers, dt);
  let spent = 0;
  for (const paid of payments) spent += paid;
  // The payments add up to at most the store, but for rounding.
  plant.energy = Math.max(0, plant.energy - spent);
  for (let i = 0; i < payments.length; i++) {
    if (payments[i] === 0) continue;
    const o = projectSlots[i] * VALUE_STRIDE;
    values[o + PAID] += payments[i];
    // Sums of parts can miss the cost by a rounding error. The store settles it, or the next payment does.
    const left = values[o + SIZE] - values[o + PAID];
    if (left > SHARE_TOLERANCE * values[o + SIZE] || left > plant.energy) continue;
    plant.energy -= left;
    finished.push(places[i]);
  }
  return finished;
}

/** Turns finished projects into organs. */
function buildOrgans(plant, finished, books) {
  if (finished.length === 0) return;
  const firstSeq = plant.nextSeq;
  for (const { project } of finished) plant.freeSlots.push(project.slot);
  const made = new Map(finished.map((symbol) => [symbol, adopt(plant, symbol.project.symbols)]));
  rewrite(plant, plant.symbols.flatMap((symbol) => made.get(symbol) ?? [symbol]));
  welcome(plant, firstSeq);
  books.births += finished.length;
}

/** The step of a living plant, once its light is read. */
function live(plant, species, around, dt, books) {
  const { flows } = species.organs.leaf;
  plant.got = 0.5 * (plant.got + around.water / dt);
  const size = livingSize(plant);
  const prices = priceResources(plant, species, size, around.supply);
  plant.prices = prices;
  const short = payWater(plant, flows, dt, books);
  photosynthesize(plant, species, prices, size, dt, books);
  const missedEnergy = payUpkeep(plant, flows, size, dt, books);
  if (short || missedEnergy > 0) wilt(plant, species, around.map, missedEnergy, dt, books);
  if (books.deaths > 0) {
    retire(plant, species, books);
    if (plant.dead) return;
    readLight(plant, around);
  }
  dropLeaves(plant, species, around, prices, books);
  startProjects(plant, species, around);
  if (valueProjects(plant, species, around, prices)) buildOrgans(plant, invest(plant, dt), books);
}

const checkAmount = (value, name) => {
  if (!(value >= 0 && Number.isFinite(value))) {
    throw new Error(`stepPlant: ${name} is ${value}; give a finite amount of at least 0`);
  }
};

/**
 * Advances the plant by `dt`, changing it and the light map in place. It may be stepped with another species or size
 * at any time; what it holds stays the same.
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
  const books = {
    waterUsed: 0, waterLost: 0, energyMade: 0, energyUsed: 0, energyLost: 0, births: 0, deaths: 0, drops: 0,
  };
  if (plant.restless) removeFaded(plant, species);
  // The light at the start of the step, when a leaf just built has no blade yet.
  if (!plant.dead) refreshLight(plant, around);
  plant.time += dt;
  plant.lastDt = dt;
  plant.lastClock = dt / species.phyllochron_s;
  plant.clock += plant.lastClock;
  if (plant.restless) settleLeaves(plant, dt);
  if (plant.dead) {
    books.waterLost = around.water;
  } else {
    plant.water += around.water;
    live(plant, species, around, dt, books);
  }
  clearOwn(around.own);
  updatePose(plant);
  return books;
}

/**
 * The plant's projects as of its last step, for a readout.
 * @param {Plant} plant
 * @returns {OpenProject[]}
 */
export function openProjects({ index: { places }, values }) {
  return places.map(({ project: { action, cost, slot } }) => {
    const o = slot * VALUE_STRIDE;
    return { action, cost, paid: values[o + PAID], ratio: values[o + RATIO], light: values[o + LIGHT] };
  });
}

/**
 * The store, the living leaves and the paid parts of open projects.
 * @param {Plant} plant
 * @returns {number} energy
 */
export function plantEnergy(plant) {
  return openProjects(plant).reduce((sum, { paid }) => sum + paid, plant.energy + livingSize(plant));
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
