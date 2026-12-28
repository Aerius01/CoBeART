// What a plant needs and what water and energy are worth to it (GM4, GM11), as both its full decision (plant.mjs) and
// the quick check of a resting plant (rest.mjs) reckon them. Pure module: it changes nothing.

import { price } from './economy.mjs';
import { uptakeOf } from './roots.mjs';
import { flowerOf, stemOf } from './species.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./plant.mjs').Plant} Plant */

/**
 * What the plant wants from the ground over `dt`: what its organs need and what fills its reserve, at most its uptake.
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

/** @type {Readonly<import('./economy.mjs').OrganFlows>} */
const NO_FLOWS = Object.freeze({ water: 0, upkeep: 0 });
/** The flows of the plant's flowers per size, 0 if it has none alive. */
const flowerFlows = ({ index }, species) => (index.flowerSize > 0 ? flowerOf(species).flows : NO_FLOWS);

/** The same of its stem pieces. */
const stemFlows = ({ index }, species) => (index.stemSize > 0 ? stemOf(species).flows : NO_FLOWS);

/** Water per s its living stem pieces need. */
const stemWater = (plant, species) => stemFlows(plant, species).water * plant.index.stemSize;

/** Water per s its roots need. */
export const rootWater = (plant, species) => species.roots.water * plant.units;

/** Energy per s the living leaves, flowers and stem pieces and the roots use to stay alive. */
export const upkeepOf = (plant, species) => species.organs.leaf.flows.upkeep * plant.index.leafArea +
  species.roots.upkeep * plant.units + flowerFlows(plant, species).upkeep * plant.index.flowerSize +
  stemFlows(plant, species).upkeep * plant.index.stemSize;

/** Water per s the living leaves, flowers and stem pieces and the roots always need. */
export const steadyWater = (plant, species) => species.organs.leaf.flows.water * plant.index.leafArea +
  flowerFlows(plant, species).water * plant.index.flowerSize + stemWater(plant, species) + rootWater(plant, species);

/** The same with every leaf in photosynthesis. */
export const fullWater = (plant, species) => {
  const { water, photoWater } = species.organs.leaf.flows;
  return (water + photoWater) * plant.index.leafArea + flowerFlows(plant, species).water * plant.index.flowerSize +
    stemWater(plant, species) + rootWater(plant, species);
};

/** The smoothed water per s a plant took in, once a turn that drank `water` is averaged in. */
export const inflowAfter = (plant, water, dt) => 0.5 * (plant.inflow + water / dt);

/**
 * What water is worth to a plant that can use `wanted` per s, holds `held` and has lately taken in `inflow` per s,
 * while the ground can give it `supply` per s (GM11).
 * @param {Species} species
 * @param {number} wanted fullWater of the plant; 0 only without organs and with roots that use none, whose water is
 *   plentiful however little it has
 * @param {number} supply
 * @param {number} held
 * @param {number} inflow
 * @returns {import('./economy.mjs').Price}
 */
export function waterPrice(species, wanted, supply, held, inflow) {
  const { decisions: { rates, horizon_s: horizon, value_min: floor, scarcity } } = species;
  const { flows } = species.organs.leaf;
  const stock = wanted === 0 ? Infinity : (held + Math.max(inflow, supply) * horizon) / (wanted * horizon);
  const water = price(stock, scarcity.water, floor.water, rates);
  water.value *= flows.income / (flows.water + flows.photoWater);
  return water;
}

/**
 * What energy is worth to a plant that uses `upkeep` per s, holds `held` and makes `income` per s (GM11).
 * @param {Species} species
 * @param {number} upkeep
 * @param {number} held
 * @param {number} income
 * @returns {import('./economy.mjs').Price}
 */
export function energyPrice(species, upkeep, held, income) {
  const { decisions, phyllochron_s: phyllochron } = species;
  const { rates, horizon_s: horizon, value_min: floor, scarcity, leaf_size: leafSize } = decisions;
  // Energy is wanted for upkeep and for one leaf per phyllochron.
  return price((held + income * horizon) / ((upkeep + leafSize / phyllochron) * horizon), scarcity.energy,
    floor.energy, rates);
}

/** What water and energy are worth to the plant, from its stores and inflows against what it needs (GM11). */
export const priceResources = (plant, species, supply) => ({
  water: waterPrice(species, fullWater(plant, species), supply, plant.water, plant.inflow),
  energy: energyPrice(species, upkeepOf(plant, species), plant.energy, plant.income),
});

/**
 * Whether photosynthesis is worth its extra water to the leaf that would catch `light` full grown. Decided on the grown
 * leaf's light, or a young leaf would not even ask for its water.
 */
export const paysPhoto = ({ water, energy }, flows, light, extra) =>
  energy.value * flows.income * light > water.value * extra;
