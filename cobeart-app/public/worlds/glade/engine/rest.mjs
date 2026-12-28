// The rest of a settled plant (GM38): what its last full decision saw, the quick check whether that still holds, and
// the turn without a decision. The light is handed in: plant-light.mjs reads what the leaves catch and keeps the map up
// to date, and this module only looks at the shade the map holds.
// Pure module apart from the plant it changes.

import { BLADE_POINTS } from './blade.mjs';
import { hasFaded } from './fading.mjs';
import { SHADE_PER_LAI, boundTiles, changedSince, shadeSum } from './light.mjs';
import {
  demand, energyPrice, fullWater, inflowAfter, paysPhoto, steadyWater, upkeepOf, waterPrice,
} from './needs.mjs';
import { paySeed } from './projects.mjs';
import { startSeed } from './seeds.mjs';
import { SIZE, VALUE_STRIDE } from './slots.mjs';
import { reproduces } from './species.mjs';
import { updateUsual } from './usual.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./plant.mjs').Plant} Plant */
/** @typedef {import('./plant.mjs').Surroundings} Surroundings */

/** The share of its store a plant must hold to rest. One with the need to reproduce needs none, as `rests` says. */
const REST_STORE_SHARE = 0.95;
/** How far the mean shade above a resting plant's leaves, or above its projects, may move: leaf area index. */
const REST_LIGHT_LAI = 0.03;
/** The same per blade, as a sum over its points in the unit of `map.shade`. */
const REST_SHADE_PER_BLADE = REST_LIGHT_LAI * SHADE_PER_LAI * BLADE_POINTS;
/** The share by which the worth of water, or of energy, may leave what a resting plant's last full decision found. */
const REST_PRICE_SHARE = 0.02;
/** How far what one more root unit would bring may move for a resting plant, as a share of one unit's uptake. */
const REST_ROOT_SHARE = 0.02;
/** The share by which a drink that gave all it was asked for may fall short, as it is summed over cells. */
const DRINK_TOLERANCE = 1e-6;

/**
 * What the last full decision saw, which a later turn must still find for the plant to rest (GM38).
 * The usual prices (GF34) go on in a resting plant and need no watch: it drops nothing that is worth keeping at the
 * prices of the moment, and rests only if all it has is, for which `dropRoom` watches the store. The order in which
 * organs are served and the health of the roots need none either, as no plant rests that lacks water or energy, that of
 * its roots included.
 * @typedef {object} RestMemo
 * @property {Species | null} species of that decision; null if the plant may not rest after it
 * @property {number} extinction of its light map
 * @property {import('./slots.mjs').PlantProject | null} seed the one it held, which a release takes away. Not watched
 *   with `reproduction`, whose resting plants open and pay their seeds themselves
 * @property {number} leafShade shadeSum of its leaves
 * @property {number} flowerShade shadeSum of its flowers, whose worth follows how lit they are; 0 without any. Their
 *   sum is apart, as many leaves would hide what a few flowers lose. The need to reproduce has no watch: it follows the
 *   leaves and the flowers the plant has or has begun, and those stay as long as it rests
 * @property {number} projectShade shadeSum of the leaves and flowers its places could build, all options included, and
 *   of those its stem options are for. What a flower would take from the plant's leaves changes with the light those
 *   get, which `leafShade` watches. No plant rests that has a stem piece with nothing living on it
 * @property {import('./light.mjs').TileBox} tiles where all of these lie in the light map
 * @property {number} lightSeen `changes` of the light map when the sums were last found to hold
 * @property {number} fullWater what its organs and roots could use, as fullWater of needs.mjs. This,
 *   `need` and `upkeep` stay as long as the plant rests with this species, as nothing it has comes or goes
 * @property {number} need water per s its organs and roots use, that which the leaves need on average to
 *   make the upkeep again included
 * @property {number} upkeep energy per s
 * @property {number} steadyWater water per s its organs and roots need without photosynthesis
 * @property {number} paying how many of its leaves photosynthesis pays for, at least 1
 * @property {number} income energy per s those make together
 * @property {number} photoWater water per s they use for that
 * @property {number} waterPerEnergy the water each of them uses per unit of energy, summed over them
 * @property {number} dropRoom what dropByWorth of losses.mjs returned; Infinity without `reproduction`
 * @property {number} waterValue what water was worth to it
 * @property {number} energyValue what energy was worth to it
 * @property {number} rootGain water per s one more root unit would have brought
 */

/** @returns {RestMemo} of a plant that has not decided yet; the fractions make V8 store those fields as doubles */
export const createRestMemo = () => ({
  species: null, extinction: 0.5, seed: null, leafShade: 0.5, flowerShade: 0.5, projectShade: 0.5, fullWater: 0.5,
  need: 0.5, upkeep: 0.5, steadyWater: 0.5, paying: 1, income: 0.5, photoWater: 0.5, waterPerEnergy: 0.5,
  dropRoom: 0.5, waterValue: 0.5, energyValue: 0.5, rootGain: 0.5,
  tiles: { x0: 0, x1: -1, y0: 0, y1: -1 }, lightSeen: 0,
});

/** Water per s a resting plant uses while its leaves make `income` per s. */
const waterUseAt = ({ steadyWater: steady, photoWater, waterPerEnergy, paying }, income) =>
  steady + Math.min(photoWater, (income * waterPerEnergy) / paying);

/**
 * The same of one with the need to reproduce. Where its leaves make all they can that is just what a decision would
 * use, which the mean falls short of.
 */
const waterInBloom = (memo, income) =>
  (income === memo.income ? memo.steadyWater + memo.photoWater : waterUseAt(memo, income));

/**
 * Energy per s the leaves of a resting plant with the need to reproduce make: all they can, as far as the store has
 * room for it once the upkeep has left. Those of any other plant just make the upkeep again.
 */
const incomeAt = ({ energy, rest: { upkeep, income } }, { energy: { store_max: most } }, dt) =>
  Math.min(income, Math.max(0, upkeep + (most - energy) / dt));

/** Room in the store of such a plant as it judges what to drop, after the upkeep and what its leaves make. */
const roomAt = ({ energy, rest: { upkeep, income } }, { energy: { store_max: most } }, dt) =>
  Math.max(0, most - energy - (income - upkeep) * dt);

/** Whether the plant's index has more to watch than leaves and projects for them. */
const hasOthers = ({ flowering, stemmed }) => flowering || stemmed;

/** The shade above the leaves and flowers the plant's places could build, on a new stem piece or without one. */
const projectShade = (plant, map) => shadeSum(map, plant.blades, plant.index.projectSlots) +
  (hasOthers(plant) ? shadeSum(map, plant.blades, plant.index.otherSlots) : 0);

/** The shade above the plant's flowers. */
const flowerShade = ({ blades, flowering, index: { flowerSlots } }, map) =>
  (flowering ? shadeSum(map, blades, flowerSlots) : 0);

/**
 * Notes what a decision that did nothing saw, unless the leaves that pay for photosynthesis cannot make the upkeep
 * again. At a full store a leaf photosynthesizes only once the upkeep has left room for all it would make, whichever
 * leaf fits first, so the water per unit of energy is taken as the mean over those leaves, not over their energy. A
 * leaf in deep shade can raise that mean without limit, but the leaves never use more than all of them together.
 * @param {Plant} plant
 * @param {Species} species
 * @param {Surroundings} around
 * @param {import('./economy.mjs').Prices} prices of that decision
 * @param {Float64Array} caught light each leaf of the plant's index catches, as that decision read it
 * @param {Float64Array} potential the same if the leaf were full grown
 * @param {number} dropRoom
 */
export function remember(plant, species, { map, supply, supplyOneMore }, prices, caught, potential, dropRoom) {
  const { flows } = species.organs.leaf;
  const { values, blades, seed, index: { slots, flowerSlots, projectSlots, otherSlots } } = plant;
  let income = 0;
  let most = 0;
  let waterPerEnergy = 0;
  let paying = 0;
  for (let k = 0; k < slots.length; k++) {
    const extra = flows.photoWater * values[slots[k] * VALUE_STRIDE + SIZE];
    if (!paysPhoto(prices, flows, potential[k], extra)) continue;
    income += flows.income * caught[k];
    most += extra;
    waterPerEnergy += extra / (flows.income * caught[k]);
    paying++;
  }
  const upkeep = upkeepOf(plant, species);
  if (income < upkeep) return;
  const memo = plant.rest;
  memo.species = species;
  memo.extinction = map.extinction;
  memo.seed = seed;
  memo.leafShade = shadeSum(map, blades, slots);
  memo.flowerShade = flowerShade(plant, map);
  memo.projectShade = projectShade(plant, map);
  boundTiles(map, blades,
    hasOthers(plant) ? [slots, flowerSlots, projectSlots, otherSlots] : [slots, projectSlots], memo.tiles);
  memo.lightSeen = map.changes;
  memo.fullWater = fullWater(plant, species);
  memo.upkeep = upkeep;
  memo.steadyWater = steadyWater(plant, species);
  memo.paying = Math.max(1, paying);
  memo.income = income;
  memo.photoWater = most;
  memo.waterPerEnergy = waterPerEnergy;
  memo.need = waterUseAt(memo, upkeep);
  memo.dropRoom = dropRoom;
  memo.waterValue = prices.water.value;
  memo.energyValue = prices.energy.value;
  memo.rootGain = supplyOneMore - supply;
}

/**
 * Whether a decision of this turn would see another worth of water, or of one more root unit, than the last full one.
 * Changes nothing.
 */
function waterWorthMoved(plant, species, { water, supply, supplyOneMore }, dt) {
  const { fullWater: wanted, waterValue, rootGain } = plant.rest;
  if (Math.abs(supplyOneMore - supply - rootGain) > REST_ROOT_SHARE * species.roots.uptake) return true;
  const { value } = waterPrice(species, wanted, supply, plant.water + water, inflowAfter(plant, water, dt));
  return Math.abs(value - waterValue) > REST_PRICE_SHARE * waterValue;
}

/**
 * Whether energy is worth something else to a plant that makes `income` per s than it was to the last full decision.
 * Changes nothing.
 */
function energyWorthMoved(plant, species, income) {
  const { upkeep, energyValue } = plant.rest;
  const { value } = energyPrice(species, upkeep, plant.energy, income);
  return Math.abs(value - energyValue) > REST_PRICE_SHARE * energyValue;
}

/**
 * Whether the shade above the plant's leaves, that above its flowers and that above its projects are about what its
 * last full decision found. Most turns answer without a sum, as nothing changed around the plant. Notes in the memo
 * when the sums held.
 */
function shadeHolds(plant, map) {
  const { blades, rest: memo, index: { slots, flowerSlots, projectSlots, otherSlots } } = plant;
  if (!changedSince(map, memo.tiles, memo.lightSeen)) return true;
  const couldBuild = projectSlots.length + otherSlots.length;
  if (Math.abs(shadeSum(map, blades, slots) - memo.leafShade) > REST_SHADE_PER_BLADE * slots.length ||
      Math.abs(flowerShade(plant, map) - memo.flowerShade) > REST_SHADE_PER_BLADE * flowerSlots.length ||
      Math.abs(projectShade(plant, map) - memo.projectShade) > REST_SHADE_PER_BLADE * couldBuild) {
    return false;
  }
  memo.lightSeen = map.changes;
  return true;
}

/** Whether a plant without the need to reproduce has a nearly full store and the seed of its last full decision. */
const isFull = ({ energy, seed, rest: memo }, { energy: { store_max: most } }) =>
  memo.seed === seed && energy >= REST_STORE_SHARE * most;

/**
 * Whether one with it has nothing to remove or drop: nothing has faded, which goes in a full step as places may be left
 * to see another newest rank, and the store has too little room for what comes back of an organ.
 */
const keepsAll = (plant, species, dt) =>
  !(plant.restless && hasFaded(plant, species)) && roomAt(plant, species, dt) <= plant.rest.dropRoom;

/**
 * The quick check of a turn: whether nothing calls for a decision. The store is nearly full, the plant got its water,
 * the ground could supply its roots, flowers, stem pieces and leaves in full photosynthesis, and species, size,
 * seed, light, prices and root gain are as its last full decision found them. Changes nothing but what the memo notes
 * of the light.
 * A plant with the need to reproduce rests at any store, as it may spend for ever on seeds what it could fill it with:
 * its leaves make at least the upkeep and seeds leave that of the next `reserve_s`, so that nothing in it can go short.
 * Seeds are paid before new organs, but it rests only where none was worth paying, whatever the store then held, and
 * once the store moves enough to matter to what it would build, the price of energy has moved.
 * @param {Plant} plant
 * @param {Species} species
 * @param {Surroundings} around
 * @param {number} dt s
 * @returns {boolean}
 */
export function rests(plant, species, around, dt) {
  const { map, place, water, supply } = around;
  const memo = plant.rest;
  if (memo.species !== species || memo.extinction !== map.extinction ||
      place.mmPerModelMetre !== plant.mmPerModelMetre || supply < memo.fullWater) return false;
  const blooms = reproduces(species);
  if (!(blooms ? keepsAll(plant, species, dt) : isFull(plant, species))) return false;
  // It may have asked for less than it now uses, when its reserve was full.
  const used = (blooms ? waterInBloom(memo, incomeAt(plant, species, dt)) : memo.need) * dt;
  if (water < Math.min(demand(plant, species, dt), used) * (1 - DRINK_TOLERANCE) || plant.water + water < used) {
    return false;
  }
  return !waterWorthMoved(plant, species, around, dt) &&
    !energyWorthMoved(plant, species, blooms ? plant.income : memo.upkeep) && shadeHolds(plant, map);
}

/** What else a plant with the need to reproduce does at rest: it fills its store, pays for its seeds and remembers. */
function restInBloom(plant, species, dt, books) {
  const { rest: memo, index: { flowerSize } } = plant;
  plant.income = incomeAt(plant, species, dt);
  plant.need = waterInBloom(memo, plant.income);
  books.energyMade = plant.income * dt;
  plant.energy += books.energyMade - books.energyUsed;
  updateUsual(plant, species, dt);
  // All its flowers are open, or it would not rest.
  if (flowerSize === 0) return;
  if (plant.seed === null) startSeed(plant, species);
  paySeed(plant, species, flowerSize, memo.upkeep, dt);
}

/**
 * A turn without a decision: roots, leaves, flowers and stem pieces use their water, and the leaves make the upkeep
 * again, so that the store stays. With the need to reproduce they make what it can take, and the plant pays for its
 * seeds as a decision would.
 */
export function rest(plant, { water }, dt, books) {
  const { species, need, upkeep } = plant.rest;
  plant.inflow = inflowAfter(plant, water, dt);
  books.energyUsed = upkeep * dt;
  if (reproduces(species)) {
    restInBloom(plant, species, dt, books);
  } else {
    plant.need = need;
    plant.income = upkeep;
    books.energyMade = books.energyUsed;
  }
  books.waterUsed = plant.need * dt;
  plant.water += water - books.waterUsed;
}
