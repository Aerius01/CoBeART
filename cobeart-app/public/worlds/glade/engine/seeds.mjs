// A plant's own seeds (GM15, GM32): a project of the plant itself that pays for all its seedling holds. Once paid the
// seed is ripe: it waits on the plant, takes no more, and keeps the next one from opening until releaseSeed takes it.
// Where it lands is the simulation's business. The seeds of a species with `reproduction` need an open flower and are
// paid from what the plant can spare (GF9, GF50), those of the others by their worth. Pure module apart from the plant
// it changes.

import { upkeepOf } from './needs.mjs';
import { FIRST_UNIT_WORTH } from './roots.mjs';
import { flowerOf, reproduces, stemOf } from './species.mjs';
import { PAID, SIZE, VALUE_STRIDE, closeProject, openOwnProject } from './slots.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./plant.mjs').Plant} Plant */

/**
 * @param {Species} species
 * @returns {number} energy in the first leaf, the first root unit and the stem pieces of a new plant
 */
export function bodyWorth(species) {
  const { leaf_area: leafArea, stem_size: stemSize } = species.seedling;
  return leafArea + FIRST_UNIT_WORTH + (stemSize === undefined ? 0 : stemOf(species).cost * stemSize);
}

/**
 * @param {Species} species
 * @returns {number} the least energy a seedling takes from its parent: that of its first leaf and root unit
 */
export const leastPaid = (species) => species.seedling.leaf_area + FIRST_UNIT_WORTH;

/**
 * @param {Species} species
 * @returns {number} energy a seed costs: all that a seedling holds
 */
export const seedCostOf = (species) => species.seedling.energy + bodyWorth(species);

/**
 * @param {Plant} plant
 * @param {Species} species
 * @returns {number} the size of its living flowers that are fully open, which alone make seeds
 */
export function openFlowerSize({ clock, index: { flowers } }, species) {
  let size = 0;
  for (const flower of flowers) if (clock - flower.birth >= flowerOf(species).opening_age) size += flower.size;
  return size;
}

/**
 * @param {Plant} plant
 * @param {Species} species with `reproduction`
 * @param {number} [upkeep] the plant's, energy per s
 * @returns {number} energy it can spend on seeds: what its store holds beyond its own upkeep for `reserve_s` (GF50)
 */
export const spareForSeeds = (plant, species, upkeep = upkeepOf(plant, species)) =>
  Math.max(0, plant.energy - upkeep * species.reproduction.reserve_s);

/**
 * Opens a seed if the plant has none, unless seeds are worth nothing or need an open flower that it lacks. Its cost is
 * all that a seedling of `species` holds now; an unpaid seed follows a change of that.
 * @param {Plant} plant changed in place
 * @param {Species} species
 */
export function startSeed(plant, species) {
  if (!reproduces(species) && species.seeds.worth === 0) return;
  if (reproduces(species) && plant.seed === null && openFlowerSize(plant, species) === 0) return;
  plant.seed = openOwnProject(plant, plant.seed, 'seed', seedCostOf(species));
}

/**
 * @param {Plant} plant
 * @returns {boolean} whether it holds a seed that is paid in full
 */
export function hasRipeSeed({ seed, values }) {
  if (seed === null) return false;
  const o = seed.slot * VALUE_STRIDE;
  return values[o + PAID] === values[o + SIZE];
}

/**
 * @param {Plant} plant
 * @returns {number} energy paid into its seed; 0 without one
 */
export const paidForSeed = ({ seed, values }) => (seed === null ? 0 : values[seed.slot * VALUE_STRIDE + PAID]);

/**
 * Why the plant would pay nothing for a seed now.
 * @param {Plant} plant
 * @param {Species} species with `reproduction`
 * @returns {'ripe' | 'no open flower' | 'no spare energy' | null} its seed is paid and waits to be released, no flower
 *   is open, or its store holds no more than it keeps for itself; null if it would pay
 */
export function seedWaitsFor(plant, species) {
  if (hasRipeSeed(plant)) return 'ripe';
  if (openFlowerSize(plant, species) === 0) return 'no open flower';
  return spareForSeeds(plant, species) === 0 ? 'no spare energy' : null;
}

/**
 * Takes the ripe seed off the plant, which may then open the next one.
 * @param {Plant} plant changed in place
 * @returns {number} the energy paid for it, which its seedling holds: hand it to createPlant
 */
export function releaseSeed(plant) {
  if (!hasRipeSeed(plant)) throw new Error('releaseSeed: the plant has no ripe seed; ask hasRipeSeed first');
  const paid = closeProject(plant, plant.seed);
  plant.seed = null;
  return paid;
}
