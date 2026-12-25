// A living plant: its water, energy and roots, and the step that spends, starves, drops and builds (GM1 to GM14).
// stepPlant changes the plant and the light map in place. Water is in the ground's unit, energy in full-size leaves.
//
// A glade holds far more plants than fit in the processor's cache, and chasing the objects of a leaf costs more than
// the arithmetic. So what a step reads of every living leaf and project lies packed in the plant's `blades` and
// `values`, by slot (slots.mjs), and a step touches the leaf objects only where something changes.
//
// Most turns of a full-grown plant would change nothing. After a decision that did nothing, the plant rests at its
// next turns, for as long as what that decision saw still holds (GM38).

import { seedRng } from '../sim/rng.mjs';
import { BLADE_POINTS, MATURE_AGE } from './blade.mjs';
import { presentValues, price, yieldWorth } from './economy.mjs';
import {
  BLADE_STRIDE, SHADE_PER_LAI, bladeArea, caughtByOwn, enterBlade, fillOwn, fullLeafArea, placeBlade, shadeSum,
  takenFromOwn,
} from './light.mjs';
import { refreshHealth, snapshotPose } from './pose.mjs';
import {
  SHARE_TOLERANCE, drawFrom, invest, loseOwnProjects, openProjects, startProjects, valueProjects,
} from './projects.mjs';
import { FIRST_UNIT_WORTH, growRoot, loseRoots, uptakeOf } from './roots.mjs';
import { bodyWorth } from './seeds.mjs';
import { GROWN, SIZE, VALUE_STRIDE, closeProject, releaseSlot, takeSlot } from './slots.mjs';
import {
  dropEmptyShoots, formatString, indexShoots, isAlive, longestSheath, speciesSymbolsAfter,
} from './string.mjs';
import { ENGINE_KINDS, checkBuild, checkSeedling, checkSymbols } from './species.mjs';

/** Health this low is zero but for rounding. */
const HEALTH_TOLERANCE = 1e-12;
/** Seconds by which summed time steps may fall short of a duration. */
const TIME_TOLERANCE = 1e-9;
/** The share of its store a plant must hold to rest. */
const REST_STORE_SHARE = 0.95;
/** How far the mean shade above a resting plant's leaves, or above its projects, may move: leaf area index. */
const REST_LIGHT_LAI = 0.03;
/** The same per blade, as a sum over its points in the unit of `map.shade`. */
const REST_SHADE_PER_BLADE = REST_LIGHT_LAI * SHADE_PER_LAI * BLADE_POINTS;
/** The share by which the water price may leave that of a resting plant's last full decision, either way. */
const REST_PRICE_SHARE = 0.02;
/** How far what one more root unit would bring may move for a resting plant, as a share of one unit's uptake. */
const REST_ROOT_SHARE = 0.02;
/** The share by which a drink that gave all it was asked for may fall short, as it is summed over cells. */
const DRINK_TOLERANCE = 1e-6;

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./species.mjs').PlantSymbol} PlantSymbol */
/** @typedef {import('./species.mjs').SpeciesSymbol} SpeciesSymbol */
/** @typedef {import('./species.mjs').Leaf} Leaf */
/** @typedef {import('./string.mjs').Shoot} Shoot */
/** @typedef {import('./economy.mjs').Prices} Prices */

/**
 * What a step looks through, derived from the string and kept in step with it.
 * @typedef {object} PlantIndex
 * @property {Leaf[]} leaves the living leaves, shoot by shoot in birth order
 * @property {number[]} slots of those leaves
 * @property {number[]} starts entry in `leaves` of each shoot's oldest living leaf, shoots without one left out; then
 *   the number of leaves
 * @property {number[]} youngest entries in `leaves`, youngest leaf first
 * @property {SpeciesSymbol[]} places those with a project
 * @property {number[]} projectSlots slots of those projects
 * @property {{symbol: SpeciesSymbol, shoot: Shoot}[]} idle places without one
 * @property {Species | null} refusedBy the species whose rules the idle places have refused; null before they were
 *   asked
 * @property {boolean} appended whether places were added since it was built. They stand last in `places`, not in string
 *   order, by which plants pay
 */

/**
 * What the last full decision saw, which a later turn must still find for the plant to rest (GM38).
 * @typedef {object} RestMemo
 * @property {Species | null} species of that decision; null if the plant may not rest after it
 * @property {number} extinction of its light map
 * @property {import('./slots.mjs').PlantProject | null} seed the one it held, which a release takes away
 * @property {number} leafShade shadeSum of its leaves
 * @property {number} projectShade shadeSum of the projects of its places
 * @property {number} size livingSize
 * @property {number} photoWater water per s its leaves use on average to make their upkeep again
 * @property {number} waterValue what water was worth to it
 * @property {number} rootGain water per s one more root unit would have brought
 */

/**
 * @typedef {object} Plant
 * @property {PlantSymbol[]} symbols the string
 * @property {Shoot[]} shoots index of the string
 * @property {Leaf[]} leaves every leaf of the string, shoot by shoot in birth order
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
 * @property {number} need water per s its leaves asked for in the last step
 * @property {Prices | null} prices of its last full decision; null before the first. A resting turn leaves them, so a
 *   new object shows that the plant decided
 * @property {RestMemo} rest changed in place
 * @property {number} mmPerModelMetre the size its blades have in the light map; 0 before the first step
 * @property {Int32Array} blades BLADE_STRIDE numbers per slot: where the blade of a living leaf lies in the light map,
 *   or that of a place's project would when full grown; empty for the plant's own projects
 * @property {Float64Array} values VALUE_STRIDE numbers per slot
 * @property {number[]} freeSlots
 * @property {boolean} settled no blade in the light map changes any more
 * @property {boolean} restless a leaf has ended or wilted, so that its health or fading may go on
 * @property {boolean} poseStale leaves came or went since `pose` was built
 * @property {boolean} healthStale a leaf's health or fading changed since `pose` was brought up to date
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
 *   createPlant and stepPlant bring it up to date when a leaf changed.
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
 * @property {number} waterUsed by its leaves
 * @property {number} waterLost with its death
 * @property {number} energyMade by photosynthesis
 * @property {number} energyUsed for upkeep
 * @property {number} energyLost with leaves, projects, roots and its death
 * @property {number} births leaves born
 * @property {number} deaths leaves that died of shortage
 * @property {number} drops leaves it dropped
 */

// Scratch, which carries nothing from one step to the next: for each entry of the plant's index the light it catches
// now and would catch full grown (fully lit full-size leaves), and the share of its water that was missing.
let caught = new Float64Array(64);
let potential = new Float64Array(64);
let missed = new Float64Array(64);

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
export function livingSize({ index: { slots }, values }) {
  let size = 0;
  for (let k = 0; k < slots.length; k++) size += values[slots[k] * VALUE_STRIDE + SIZE];
  return size;
}

// A leaf's birth, end and fading change a plant's lists. They are refilled in place, as new ones at every change were
// half of the garbage of a step.

/** @returns {PlantIndex} */
const createIndex = () => ({
  leaves: [], slots: [], starts: [0], youngest: [], places: [], projectSlots: [], idle: [], refusedBy: null,
  appended: false,
});

/**
 * Refills the part of the index that a leaf's end changes.
 * @param {Shoot[]} shoots
 * @param {PlantIndex} index changed in place
 */
function indexLeaves(shoots, { leaves, slots, starts, youngest }) {
  let count = 0;
  let living = 0;
  for (const shoot of shoots) {
    const first = count;
    for (const leaf of shoot.leaves) {
      if (!isAlive(leaf)) continue;
      leaves[count] = leaf;
      slots[count] = leaf.slot;
      let k = count;
      for (; k > 0 && leaves[youngest[k - 1]].seq < leaf.seq; k--) youngest[k] = youngest[k - 1];
      youngest[k] = count++;
    }
    if (count > first) starts[living++] = first;
  }
  starts[living] = count;
  starts.length = living + 1;
  leaves.length = count;
  slots.length = count;
  youngest.length = count;
}

/**
 * Refills the whole index, after which every idle place is asked again.
 * @param {Shoot[]} shoots
 * @param {PlantIndex} index changed in place
 */
function indexPlant(shoots, index) {
  indexLeaves(shoots, index);
  const { places, projectSlots, idle } = index;
  let placed = 0;
  let waiting = 0;
  for (const shoot of shoots) {
    for (const symbol of shoot.others) {
      if (symbol.project) {
        places[placed] = symbol;
        projectSlots[placed++] = symbol.project.slot;
      } else if (waiting < idle.length) {
        idle[waiting].symbol = symbol;
        idle[waiting++].shoot = shoot;
      } else {
        idle[waiting++] = { symbol, shoot };
      }
    }
  }
  places.length = placed;
  projectSlots.length = placed;
  idle.length = waiting;
  index.refusedBy = null;
  index.appended = false;
}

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
  for (const shoot of plant.shoots) for (const leaf of shoot.leaves) plant.leaves[count++] = leaf;
  plant.leaves.length = count;
  indexPlant(plant.shoots, plant.index);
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

/**
 * Fixes the enclosing height of the leaves just born, those numbered from `firstSeq` on, and marks the plant's blades
 * as not settled.
 */
function encloseNewborn(plant, firstSeq) {
  plant.settled = false;
  for (const { leaves } of plant.shoots) {
    for (let k = leaves.length - 1; k >= 0 && leaves[k].seq >= firstSeq; k--) {
      leaves[k].enclosing_m = longestSheath(leaves, k);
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
 * A new plant: its first leaf and root unit, and the water and energy of `species.seedling`.
 * @param {Species} species a validated species
 * @param {number} seed integer in [0, 2^32 - 1]
 * @param {number | null} [paid] energy its parent paid for it, all of which it holds: what its leaf and root unit are
 *   not worth is its store (GM32). Without a parent nobody pays, and it starts with the species' store.
 * @returns {Plant}
 */
export function createPlant(species, seed, paid = null) {
  const { water } = species.seedling;
  const energy = paid === null ? species.seedling.energy : paid - bodyWorth(species);
  if (!(energy >= 0)) {
    throw new Error(`createPlant: paid is ${paid}; a seedling of ${species.name} needs at least ${bodyWorth(species)}`);
  }
  const plant = {
    symbols: [], shoots: [], leaves: [], index: createIndex(), water, energy, units: 1,
    rootEnergy: FIRST_UNIT_WORTH, root: null, seed: null, inflow: 0, income: 0, need: 0,
    prices: null, mmPerModelMetre: 0, blades: new Int32Array(0), values: new Float64Array(0), freeSlots: [],
    rest: { species: null, extinction: 0.5, seed: null, leafShade: 0.5, projectShade: 0.5, size: 0.5,
      photoWater: 0.5, waterValue: 0.5, rootGain: 0.5 },
    settled: false, restless: false, poseStale: true, healthStale: false, time: 0, lastDt: 0, clock: 0, lastClock: 0,
    dead: false, gone: false, rng: seedRng(seed), nextSeq: 0, pose: new Float64Array(0),
  };
  const offer = species.axiom(drawFrom(plant));
  checkBuild(species, offer, 'axiom');
  const produced = offer.produce(drawFrom(plant));
  checkSymbols(species, produced, `axiom (${offer.action})`, true);
  checkSeedling(species, produced);
  rewrite(plant, adopt(plant, produced));
  encloseNewborn(plant, 0);
  const { flows } = species.organs.leaf;
  plant.need = (flows.water + flows.photoWater) * livingSize(plant);
  updatePose(plant);
  return plant;
}

/**
 * What the plant wants from the ground over `dt`: what its leaves need and what fills its reserve, at most its uptake.
 * The glade asks for this at each of the plant's turns.
 * @param {Plant} plant
 * @param {Species} species
 * @param {number} dt s
 * @returns {number} water
 */
export function demand(plant, species, dt) {
  if (plant.dead) return 0;
  const { reserve_max: reserveMax } = species.water;
  return Math.min(uptakeOf(species, plant.units) * dt, plant.need * dt + Math.max(0, reserveMax - plant.water));
}

/** Removes leaves that have finished fading, then the shoots this empties. */
function removeFaded(plant, species) {
  const last = plant.time - species.organs.leaf.fade_s + TIME_TOLERANCE;
  const isFaded = (leaf) => leaf.fadeStart <= last;
  if (!plant.leaves.some(isFaded)) return;
  // Only leaves have a fadeStart.
  const remains = (symbol) => !(symbol.kind === 'L' && isFaded(symbol));
  retain(plant.symbols, remains);
  if (plant.shoots.some(({ leaves, others }) => others.length === 0 && leaves.every(isFaded))) {
    rewrite(plant, dropEmptyShoots(plant.symbols));
    plant.gone = plant.leaves.length === 0;
    return;
  }
  for (const shoot of plant.shoots) retain(shoot.leaves, remains);
  retain(plant.leaves, remains);
  if (plant.index.appended) indexPlant(plant.shoots, plant.index);
  plant.poseStale = true;
}

/** Advances what happens to a leaf by time alone: the wilting of the dropped ones and what the last step changed. */
function ageLeaves(plant, dt) {
  plant.restless = false;
  for (const leaf of plant.leaves) {
    if (leaf.prevHealth !== leaf.health || leaf.dropped === 1) plant.healthStale = true;
    leaf.prevHealth = leaf.health;
    if (isAlive(leaf)) continue;
    plant.restless = true;
    if (leaf.dropped === 0) continue;
    leaf.dropped = 2;
    if (leaf.fadeStart !== Infinity) continue;
    const health = leaf.health - leaf.wiltRate * dt;
    leaf.health = health > HEALTH_TOLERANCE ? health : 0;
    if (leaf.health === 0) leaf.fadeStart = plant.time;
    plant.healthStale = true;
  }
}

/**
 * Brings the plant's blades in the light map up to its age, and all of them and those of its projects to its size if
 * that has changed. Without a step in between, a second call changes nothing.
 */
function updateBlades(plant, { map, place }) {
  const resized = plant.mmPerModelMetre !== place.mmPerModelMetre;
  if (plant.settled && !resized) return;
  plant.settled = true;
  const { blades } = plant;
  for (const { symbol: shoot, leaves } of plant.shoots) {
    for (const leaf of leaves) {
      if (!isAlive(leaf) || (leaf.settled && !resized)) continue;
      const { slot, enclosing_m: enclosing } = leaf;
      const grown = slot * VALUE_STRIDE + GROWN;
      const at = slot * BLADE_STRIDE;
      enterBlade(map, blades, at, -1);
      if (plant.values[grown] === 0 || resized) {
        placeBlade(map, place, shoot, leaf, MATURE_AGE, enclosing, blades, at);
        plant.values[grown] = bladeArea(blades, at);
      }
      const age = Math.min(MATURE_AGE, plant.clock - leaf.birth);
      placeBlade(map, place, shoot, leaf, age, enclosing, blades, at);
      enterBlade(map, blades, at, 1);
      leaf.settled = age === MATURE_AGE;
      if (!leaf.settled) plant.settled = false;
    }
  }
  if (!resized) return;
  for (const { project } of plant.index.places) {
    placeBlade(map, place, project.shoot, project.leaf, MATURE_AGE, project.enclosing_m, blades,
      project.slot * BLADE_STRIDE);
  }
  plant.mmPerModelMetre = place.mmPerModelMetre;
}

/** Enters the living leaves into `own` and reads into the scratch what each catches. */
function readLight(plant, { map, own, place }) {
  const { blades, values, index: { slots } } = plant;
  const count = slots.length;
  reserveScratch(count);
  fillOwn(own, map, blades, slots);
  caughtByOwn(own, count, place.mmPerModelMetre, caught);
  for (let k = 0; k < count; k++) potential[k] = caught[k];
  if (plant.settled) return;
  for (let k = 0; k < count; k++) {
    const area = bladeArea(blades, slots[k] * BLADE_STRIDE);
    if (area > 0) potential[k] *= values[slots[k] * VALUE_STRIDE + GROWN] / area;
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

/** Energy per s the leaves, `size` full-size ones, and the roots use to stay alive. */
const upkeepOf = (plant, species, size) => species.organs.leaf.flows.upkeep * size + species.roots.upkeep * plant.units;

/** The smoothed water per s a plant took in, once a turn that drank `water` is averaged in. */
const inflowAfter = (plant, water, dt) => 0.5 * (plant.inflow + water / dt);

/**
 * What water is worth to a plant of `size` that holds `held` and has lately taken in `inflow` per s, while the ground
 * can give it `supply` per s (GM11).
 * @param {Species} species
 * @param {number} size living leaf area in full-size leaves
 * @param {number} supply
 * @param {number} held
 * @param {number} inflow
 * @returns {import('./economy.mjs').Price}
 */
function waterPrice(species, size, supply, held, inflow) {
  const { decisions: { rates, horizon_s: horizon, value_min: floor, scarcity } } = species;
  const { flows } = species.organs.leaf;
  const leafWater = flows.water + flows.photoWater;
  const water = price((held + Math.max(inflow, supply) * horizon) / (leafWater * size * horizon), scarcity.water,
    floor.water, rates);
  water.value *= flows.income / leafWater;
  return water;
}

/** What water and energy are worth to the plant, from its stores and inflows against what it needs (GM11). */
function priceResources(plant, species, size, supply) {
  const { decisions: { rates, horizon_s: horizon, value_min: floor, scarcity }, phyllochron_s: phyllochron } = species;
  // Energy is wanted for upkeep and for one full-size leaf per phyllochron.
  const energyRatio = (plant.energy + plant.income * horizon) /
    ((upkeepOf(plant, species, size) + 1 / phyllochron) * horizon);
  return {
    water: waterPrice(species, size, supply, plant.water, plant.inflow),
    energy: price(energyRatio, scarcity.energy, floor.energy, rates),
  };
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
 * Whether photosynthesis is worth its extra water to the leaf in entry `k` of the scratch. Decided on the grown leaf's
 * light, or a young leaf would not even ask for its water.
 */
const paysPhoto = ({ water, energy }, flows, k, extra) =>
  energy.value * flows.income * potential[k] > water.value * extra;

/**
 * Lets each leaf photosynthesize, youngest first, if that is worth its extra water, the water is there and the store
 * can still take the energy (GM4, GM5). Notes the plant's `income` and `need`.
 */
function photosynthesize(plant, species, prices, size, dt, books) {
  const { flows } = species.organs.leaf;
  const { values, index: { slots, youngest } } = plant;
  // What the store can take once the upkeep of this step has left it.
  const room = species.energy.store_max - plant.energy + upkeepOf(plant, species, size) * dt;
  let made = 0;
  let need = flows.water * size;
  for (const k of youngest) {
    const extra = flows.photoWater * values[slots[k] * VALUE_STRIDE + SIZE];
    if (!paysPhoto(prices, flows, k, extra)) continue;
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

/** Pays the upkeep of leaves and roots in energy. Returns the missing share, which all leaves bear alike. */
function payUpkeep(plant, species, size, dt, books) {
  const need = upkeepOf(plant, species, size) * dt;
  const paid = Math.min(need, plant.energy);
  plant.energy -= paid;
  books.energyUsed += paid;
  return need - paid > SHARE_TOLERANCE * need ? (need - paid) / need : 0;
}

/**
 * Returns to the store what comes back of `energy` that was spent on something now lost, as far as the store can take
 * it (GM5). What a plant holds above a lowered cap stays.
 */
function salvage(plant, species, energy, books) {
  const room = Math.max(0, species.energy.store_max - plant.energy);
  const back = Math.min(species.decisions.recover_share * energy, room);
  plant.energy += back;
  books.energyLost += energy - back;
}

/** Gives up a place with its project. */
function losePlace(plant, species, symbol, books) {
  if (!symbol.project) return;
  salvage(plant, species, closeProject(plant, symbol.project), books);
  symbol.project = null;
}

/**
 * Takes a leaf out of the economy at once: its shade, what comes back of its cost, and its place. The symbols this
 * loses are added to `removed`; removeSymbols must follow.
 */
function endLeaf(plant, species, map, leaf, removed, books) {
  leaf.death = plant.time;
  plant.restless = true;
  enterBlade(map, plant.blades, leaf.slot * BLADE_STRIDE, -1);
  releaseSlot(plant, leaf.slot);
  salvage(plant, species, leaf.size, books);
  for (const symbol of speciesSymbolsAfter(plant.symbols, leaf)) {
    losePlace(plant, species, symbol, books);
    removed.push(symbol);
  }
}

/** Takes the few symbols `removed` out of the string after leaves have ended. */
function removeSymbols(plant, removed) {
  if (removed.length > 0) {
    retain(plant.symbols, (symbol) => !removed.includes(symbol));
    rewrite(plant, plant.symbols);
    return;
  }
  if (plant.index.appended) indexPlant(plant.shoots, plant.index);
  else indexLeaves(plant.shoots, plant.index);
  plant.healthStale = true;
}

/**
 * In each shoot the oldest living leaf wilts by the largest share of water any of the shoot's leaves missed and by the
 * share of energy the plant missed (GE30). At health 0 it dies.
 */
function wilt(plant, species, map, missedEnergy, dt, books) {
  const { leaves, starts } = plant.index;
  const removed = [];
  for (let s = 0; s < starts.length - 1; s++) {
    let missedWater = 0;
    for (let k = starts[s]; k < starts[s + 1]; k++) missedWater = Math.max(missedWater, missed[k]);
    if (missedWater === 0 && missedEnergy === 0) continue;
    const oldest = leaves[starts[s]];
    const health = oldest.health - dt * (missedWater / species.water.wilt_s + missedEnergy / species.energy.wilt_s);
    oldest.health = health > HEALTH_TOLERANCE ? health : 0;
    plant.restless = true;
    plant.healthStale = true;
    if (oldest.health > 0) continue;
    endLeaf(plant, species, map, oldest, removed, books);
    oldest.fadeStart = plant.time;
    books.deaths++;
  }
  if (books.deaths > 0) removeSymbols(plant, removed);
}

/** Shoots without living leaves lose their places; a plant without any is dead and loses what it holds. */
function retire(plant, species, books) {
  const removed = [];
  for (const { leaves, others } of plant.shoots) {
    if (leaves.some(isAlive)) continue;
    for (const symbol of others) {
      losePlace(plant, species, symbol, books);
      removed.push(symbol);
    }
  }
  if (removed.length > 0) removeSymbols(plant, removed);
  if (plant.index.leaves.length > 0) return;
  plant.dead = true;
  books.waterLost += plant.water;
  books.energyLost += plant.energy + loseRoots(plant) + loseOwnProjects(plant);
  Object.assign(plant, { water: 0, energy: 0, inflow: 0, income: 0, need: 0 });
}

/**
 * Drops the oldest living leaf of each shoot where keeping it is worth less than what comes back of it, never the
 * last one (GM13): it holds the shoot's tip, whose worth no leaf carries. A leaf born when this step began has no
 * blade yet to judge it by.
 */
function dropLeaves(plant, species, around, prices, books) {
  const { map, own, place } = around;
  const { flows } = species.organs.leaf;
  const { blades, values, index: { leaves, slots, starts } } = plant;
  const full = fullLeafArea(place.mmPerModelMetre);
  const worth = presentValues(prices, 0);
  const unseen = plant.clock - plant.lastClock;
  // What the store can still take of what comes back (GM29); the leaves dropped first fill it first.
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
  for (const leaf of dropped) {
    endLeaf(plant, species, map, leaf, removed, books);
    leaf.dropped = 1;
    leaf.wiltRate = leaf.health / species.water.wilt_s;
  }
  removeSymbols(plant, removed);
  books.drops += dropped.length;
  readLight(plant, around);
}

/** Turns finished projects into organs: of places into what they chose, the root project into a unit. A seed stays. */
function buildOrgans(plant, targets, books) {
  const finished = targets.filter((target) => target !== plant.root && target !== plant.seed);
  if (targets.includes(plant.root)) growRoot(plant);
  if (finished.length === 0) return;
  const firstSeq = plant.nextSeq;
  for (const { project } of finished) releaseSlot(plant, project.slot);
  const { symbols } = plant;
  for (const symbol of finished) symbols.splice(symbols.indexOf(symbol), 1, ...adopt(plant, symbol.project.symbols));
  rewrite(plant, symbols);
  encloseNewborn(plant, firstSeq);
  books.births += finished.length;
}

/**
 * Notes what a decision that did nothing saw, unless the leaves that pay for photosynthesis cannot make the upkeep
 * again. At a full store a leaf photosynthesizes only once the upkeep has left room for all it would make, whichever
 * leaf fits first, so the water per unit of energy is taken as the mean over those leaves, not over their energy.
 */
function remember(plant, species, { map, supply, supplyOneMore }, prices) {
  const { flows } = species.organs.leaf;
  const { values, blades, seed, index: { slots, projectSlots } } = plant;
  let size = 0;
  let income = 0;
  let waterPerEnergy = 0;
  let paying = 0;
  for (let k = 0; k < slots.length; k++) {
    const area = values[slots[k] * VALUE_STRIDE + SIZE];
    size += area;
    const extra = flows.photoWater * area;
    if (!paysPhoto(prices, flows, k, extra)) continue;
    income += flows.income * caught[k];
    waterPerEnergy += extra / (flows.income * caught[k]);
    paying++;
  }
  const upkeep = upkeepOf(plant, species, size);
  if (income < upkeep) return;
  const memo = plant.rest;
  memo.species = species;
  memo.extinction = map.extinction;
  memo.seed = seed;
  memo.leafShade = shadeSum(map, blades, slots);
  memo.projectShade = shadeSum(map, blades, projectSlots);
  memo.size = size;
  memo.photoWater = paying > 0 ? (upkeep * waterPerEnergy) / paying : 0;
  memo.waterValue = prices.water.value;
  memo.rootGain = supplyOneMore - supply;
}

/** Water per s the leaves of a resting plant use. */
const restingNeed = (species, { size, photoWater }) => species.organs.leaf.flows.water * size + photoWater;

/**
 * Whether a decision of this turn would see another worth of water, or of one more root unit, than the last full one.
 * Changes nothing.
 */
function waterWorthMoved(plant, species, { water, supply, supplyOneMore }, dt) {
  const { size, waterValue, rootGain } = plant.rest;
  if (Math.abs(supplyOneMore - supply - rootGain) > REST_ROOT_SHARE * species.roots.uptake) return true;
  const { value } = waterPrice(species, size, supply, plant.water + water, inflowAfter(plant, water, dt));
  return Math.abs(value - waterValue) > REST_PRICE_SHARE * waterValue;
}

/**
 * The quick check of a turn: whether nothing calls for a decision. The store is nearly full, the plant got its water,
 * the ground could supply its leaves in full photosynthesis, and species, size, seed, light, water price and root
 * gain are as its last full decision found them. Changes nothing.
 * @param {Plant} plant
 * @param {Species} species
 * @param {Surroundings} around
 * @param {number} dt s
 * @returns {boolean}
 */
function rests(plant, species, around, dt) {
  const { map, place, water, supply } = around;
  const memo = plant.rest;
  if (memo.species !== species || memo.seed !== plant.seed || memo.extinction !== map.extinction ||
      place.mmPerModelMetre !== plant.mmPerModelMetre) return false;
  const { flows } = species.organs.leaf;
  if (plant.energy < REST_STORE_SHARE * species.energy.store_max ||
      supply < (flows.water + flows.photoWater) * memo.size) return false;
  // It may have asked for less than it now uses, when its reserve was full.
  const used = restingNeed(species, memo) * dt;
  if (water < Math.min(demand(plant, species, dt), used) * (1 - DRINK_TOLERANCE) || plant.water + water < used) {
    return false;
  }
  if (waterWorthMoved(plant, species, around, dt)) return false;
  const { blades, index: { slots, projectSlots } } = plant;
  return Math.abs(shadeSum(map, blades, slots) - memo.leafShade) <= REST_SHADE_PER_BLADE * slots.length &&
    Math.abs(shadeSum(map, blades, projectSlots) - memo.projectShade) <= REST_SHADE_PER_BLADE * projectSlots.length;
}

/** A turn without a decision: the leaves use their water and make the upkeep again, so that the store stays. */
function rest(plant, species, { water }, dt, books) {
  plant.inflow = inflowAfter(plant, water, dt);
  plant.need = restingNeed(species, plant.rest);
  books.waterUsed = plant.need * dt;
  plant.water += water - books.waterUsed;
  plant.income = upkeepOf(plant, species, plant.rest.size);
  books.energyMade = books.energyUsed = plant.income * dt;
}

/** The full decision of a living plant, once its light is read. */
function live(plant, species, around, dt, books) {
  const { flows } = species.organs.leaf;
  plant.rest.species = null;
  plant.inflow = inflowAfter(plant, around.water, dt);
  const size = livingSize(plant);
  const prices = priceResources(plant, species, size, around.supply);
  plant.prices = prices;
  const short = payWater(plant, flows, dt, books);
  photosynthesize(plant, species, prices, size, dt, books);
  const missedEnergy = payUpkeep(plant, species, size, dt, books);
  if (short || missedEnergy > 0) wilt(plant, species, around.map, missedEnergy, dt, books);
  if (books.deaths > 0) {
    retire(plant, species, books);
    if (plant.dead) return;
    readLight(plant, around);
  }
  dropLeaves(plant, species, around, prices, books);
  startProjects(plant, species, around);
  if (valueProjects(plant, species, around, prices)) {
    buildOrgans(plant, invest(plant, dt), books);
  } else if (plant.settled && !plant.restless) {
    // Nothing built or paid, and nothing wilted or dropped, either of which would have made the plant restless.
    remember(plant, species, around, prices);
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
    rest(plant, species, around, dt, books);
    return books;
  }
  if (plant.restless) removeFaded(plant, species);
  // The light at the start of the step, when a leaf just built has no blade yet.
  if (!plant.dead) refreshLight(plant, around);
  advance(plant, species, dt);
  if (plant.restless) ageLeaves(plant, dt);
  if (plant.dead) {
    books.waterLost = around.water;
  } else {
    plant.water += around.water;
    live(plant, species, around, dt, books);
  }
  updatePose(plant);
  return books;
}

/**
 * The store, the living leaves, the roots and the paid parts of open projects.
 * @param {Plant} plant
 * @returns {number} energy
 */
export function plantEnergy(plant) {
  return openProjects(plant).reduce((sum, { paid }) => sum + paid,
    plant.energy + livingSize(plant) + plant.rootEnergy);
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
