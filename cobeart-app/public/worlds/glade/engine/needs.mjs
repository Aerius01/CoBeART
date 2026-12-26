// What a plant needs and what water and energy are worth to it (GM4, GM11), as both its full decision (plant.mjs) and
// the quick check of a resting plant (rest.mjs) reckon them. Pure module: it changes nothing.

import { price } from './economy.mjs';
import { uptakeOf } from './roots.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./plant.mjs').Plant} Plant */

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

/** Energy per s the leaves, `size` full-size ones, and the roots use to stay alive. */
export const upkeepOf = (plant, species, size) =>
  species.organs.leaf.flows.upkeep * size + species.roots.upkeep * plant.units;

/** The smoothed water per s a plant took in, once a turn that drank `water` is averaged in. */
export const inflowAfter = (plant, water, dt) => 0.5 * (plant.inflow + water / dt);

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
export function waterPrice(species, size, supply, held, inflow) {
  const { decisions: { rates, horizon_s: horizon, value_min: floor, scarcity } } = species;
  const { flows } = species.organs.leaf;
  const leafWater = flows.water + flows.photoWater;
  const water = price((held + Math.max(inflow, supply) * horizon) / (leafWater * size * horizon), scarcity.water,
    floor.water, rates);
  water.value *= flows.income / leafWater;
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
  const { decisions: { rates, horizon_s: horizon, value_min: floor, scarcity }, phyllochron_s: phyllochron } = species;
  // Energy is wanted for upkeep and for one full-size leaf per phyllochron.
  return price((held + income * horizon) / ((upkeep + 1 / phyllochron) * horizon), scarcity.energy, floor.energy,
    rates);
}

/** What water and energy are worth to the plant, from its stores and inflows against what it needs (GM11). */
export const priceResources = (plant, species, size, supply) => ({
  water: waterPrice(species, size, supply, plant.water, plant.inflow),
  energy: energyPrice(species, upkeepOf(plant, species, size), plant.energy, plant.income),
});

/**
 * Whether photosynthesis is worth its extra water to the leaf that would catch `light` full grown. Decided on the grown
 * leaf's light, or a young leaf would not even ask for its water.
 */
export const paysPhoto = ({ water, energy }, flows, light, extra) =>
  energy.value * flows.income * light > water.value * extra;
