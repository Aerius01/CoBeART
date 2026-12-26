// The rest of a settled plant (GM38): what its last full decision saw, the quick check whether that still holds, and
// the turn without a decision. The light is handed in: plant-light.mjs reads what the leaves catch and keeps the map up
// to date, and this module only looks at the shade the map holds.
// Pure module apart from the plant it changes.

import { BLADE_POINTS } from './blade.mjs';
import { SHADE_PER_LAI, boundTiles, changedSince, shadeSum } from './light.mjs';
import {
  demand, energyPrice, fullWater, inflowAfter, paysPhoto, steadyWater, upkeepOf, waterPrice,
} from './needs.mjs';
import { SIZE, VALUE_STRIDE } from './slots.mjs';
import { updateUsual } from './usual.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./plant.mjs').Plant} Plant */
/** @typedef {import('./plant.mjs').Surroundings} Surroundings */

/** The share of its store a plant must hold to rest. */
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
 * prices of the moment, and rests only if all it has is (wouldDrop of losses.mjs). The order in which organs are served
 * needs none either, as no plant rests that lacks water or energy.
 * @typedef {object} RestMemo
 * @property {Species | null} species of that decision; null if the plant may not rest after it
 * @property {number} extinction of its light map
 * @property {import('./slots.mjs').PlantProject | null} seed the one it held, which a release takes away
 * @property {number} leafShade shadeSum of its leaves
 * @property {number} flowerShade shadeSum of its flowers, whose worth follows how lit they are; 0 without any. Their
 *   sum is apart, as many leaves would hide what a few flowers lose. The need to reproduce has no watch: it follows the
 *   leaves and the flowers the plant has or has begun, and those stay as long as it rests
 * @property {number} projectShade shadeSum of the leaves and flowers its places could build, all options included, and
 *   of those its stem options are for. What a flower would take from the plant's leaves changes with the light those
 *   get, which `leafShade` watches. A stem piece with nothing living on it has no watch of its own: only an option
 *   worth paying keeps one that uses water or energy or gives energy back, and then no plant rests. A store held above
 *   a lowered `store_max` takes nothing back, so there a resting plant may keep one that uses nothing and for which
 *   nothing pays any more. This is accepted
 * @property {import('./light.mjs').TileBox} tiles where all of these lie in the light map
 * @property {number} lightSeen `changes` of the light map when the sums were last found to hold
 * @property {number} fullWater what its leaves, flowers and stem pieces could use, as fullWater of needs.mjs. This,
 *   `need` and `upkeep` stay as long as the plant rests with this species, as nothing it has comes or goes
 * @property {number} need water per s its leaves, flowers and stem pieces use, that which the leaves need on average to
 *   make the upkeep again included
 * @property {number} upkeep energy per s
 * @property {number} waterValue what water was worth to it
 * @property {number} energyValue what energy was worth to it
 * @property {number} rootGain water per s one more root unit would have brought
 */

/** @returns {RestMemo} of a plant that has not decided yet; the fractions make V8 store those fields as doubles */
export const createRestMemo = () => ({
  species: null, extinction: 0.5, seed: null, leafShade: 0.5, flowerShade: 0.5, projectShade: 0.5, fullWater: 0.5,
  need: 0.5, upkeep: 0.5, waterValue: 0.5, energyValue: 0.5, rootGain: 0.5, tiles: { x0: 0, x1: -1, y0: 0, y1: -1 },
  lightSeen: 0,
});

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
 */
export function remember(plant, species, { map, supply, supplyOneMore }, prices, caught, potential) {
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
  memo.need = steadyWater(plant, species) + (paying > 0 ? Math.min(most, (upkeep * waterPerEnergy) / paying) : 0);
  memo.upkeep = upkeep;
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
 * Whether energy is worth something else to a plant that only makes its upkeep, as a resting one does, than it was to
 * the last full decision, which may have made far more. Changes nothing.
 */
function energyWorthMoved(plant, species) {
  const { upkeep, energyValue } = plant.rest;
  const { value } = energyPrice(species, upkeep, plant.energy, upkeep);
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

/**
 * The quick check of a turn: whether nothing calls for a decision. The store is nearly full, the plant got its water,
 * the ground could supply its flowers, stem pieces and leaves in full photosynthesis, and species, size,
 * seed, light, prices and root gain are as its last full decision found them. Changes nothing but what the memo notes
 * of the light.
 * @param {Plant} plant
 * @param {Species} species
 * @param {Surroundings} around
 * @param {number} dt s
 * @returns {boolean}
 */
export function rests(plant, species, around, dt) {
  const { map, place, water, supply } = around;
  const memo = plant.rest;
  if (memo.species !== species || memo.seed !== plant.seed || memo.extinction !== map.extinction ||
      place.mmPerModelMetre !== plant.mmPerModelMetre) return false;
  if (plant.energy < REST_STORE_SHARE * species.energy.store_max || supply < memo.fullWater) return false;
  // It may have asked for less than it now uses, when its reserve was full.
  const used = memo.need * dt;
  if (water < Math.min(demand(plant, species, dt), used) * (1 - DRINK_TOLERANCE) || plant.water + water < used) {
    return false;
  }
  return !waterWorthMoved(plant, species, around, dt) && !energyWorthMoved(plant, species) && shadeHolds(plant, map);
}

/**
 * A turn without a decision: leaves, flowers and stem pieces use their water, and the leaves make the upkeep again,
 * so that the store stays. Its usual prices come forward (updateUsual).
 */
export function rest(plant, { water }, dt, books) {
  plant.inflow = inflowAfter(plant, water, dt);
  plant.need = plant.rest.need;
  books.waterUsed = plant.need * dt;
  plant.water += water - books.waterUsed;
  plant.income = plant.rest.upkeep;
  books.energyMade = books.energyUsed = plant.income * dt;
  const { species } = plant.rest;
  if (species.reproduction !== undefined) updateUsual(plant, species, dt);
}
