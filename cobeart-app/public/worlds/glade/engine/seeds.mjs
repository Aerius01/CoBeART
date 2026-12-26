// A plant's own seeds (GM15, GM32): a project of the plant itself that pays for all its seedling holds. Once paid the
// seed is ripe: it waits on the plant, takes no more, and keeps the next one from opening until releaseSeed takes it.
// Where it lands is the simulation's business. Pure module apart from the plant it changes.

import { FIRST_UNIT_WORTH } from './roots.mjs';
import { priceOf } from './species.mjs';
import { PAID, SIZE, VALUE_STRIDE, closeProject, openOwnProject } from './slots.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./plant.mjs').Plant} Plant */

/**
 * @param {Species} species
 * @returns {number} energy in the first leaf, the first root unit and the stem pieces of a new plant
 */
export function bodyWorth(species) {
  const { leaf_area: leafArea, stem_size: stemSize } = species.seedling;
  return leafArea + FIRST_UNIT_WORTH + (stemSize === undefined ? 0 : priceOf(species, { kind: 'T', size: stemSize }));
}

/**
 * Opens a seed if the plant has none, unless seeds are worth nothing. Its cost is all that a seedling of `species`
 * holds now; an unpaid seed follows a change of that.
 * @param {Plant} plant changed in place
 * @param {Species} species
 */
export function startSeed(plant, species) {
  if (species.seeds.worth === 0) return;
  plant.seed = openOwnProject(plant, plant.seed, 'seed', species.seedling.energy + bodyWorth(species));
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
