// What a flower is worth to its plant, whose one goal is to reproduce (GF5, GF6, GF35): the need to do so, which each
// flower meets a little more, and the light a flower must have to be seen (GF30). The seeds themselves are in
// seeds.mjs. For species with `reproduction`, the others have no flowers. Pure module: it changes nothing.

import { needAt, presentValues } from './economy.mjs';
import { seedCostOf } from './seeds.mjs';
import { PAID, VALUE_STRIDE } from './slots.mjs';
import { flowerOf } from './species.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./economy.mjs').Prices} Prices */
/** @typedef {import('./economy.mjs').PresentValues} PresentValues */
/** @typedef {import('./plant.mjs').Plant} Plant */
/** @typedef {import('./species.mjs').Project} Project */

/**
 * @param {Pick<Plant, 'values'>} plant
 * @param {Project} project
 * @returns {boolean} whether energy was paid into it
 */
export const isBegun = ({ values }, { slot }) => values[slot * VALUE_STRIDE + PAID] > 0;

/**
 * @param {Plant} plant
 * @returns {number} the size of its living flowers and of those it has begun to pay for, a stem piece for one included
 */
export function bloomSize(plant) {
  const { flowerSize, flowerProjects, stemProjects } = plant.index;
  let size = flowerSize;
  for (const project of flowerProjects) if (isBegun(plant, project)) size += project.serves.size;
  for (const project of stemProjects) {
    if (project.serves.kind === 'F' && isBegun(plant, project)) size += project.serves.size;
  }
  return size;
}

/**
 * The plant's need for one more flower beside `others` (GF6): what those can make in seeds against what its living
 * leaves make it wish for (GF35).
 * @param {Plant} plant
 * @param {Species} species with `reproduction`
 * @param {number} others size of its other flowers, those it has begun included
 * @returns {number} from 1 without any to `least`, which is also that of a plant without leaves
 */
export function needToBloom({ index: { leafArea } }, { reproduction }, others) {
  if (leafArea === 0) return reproduction.least;
  return needAt((reproduction.seed_rate * others) / (reproduction.wish * leafArea), reproduction);
}

/**
 * The same for the flower an open option would build or is for.
 * @param {Plant} plant
 * @param {Species} species with `reproduction`
 * @param {Project} project
 * @param {number} bloom bloomSize of the plant, in which a flower it has begun counts already
 * @returns {number}
 */
export const needForOption = (plant, species, project, bloom) =>
  needToBloom(plant, species, isBegun(plant, project) ? bloom - project.serves.size : bloom);

/** Energy per s a flower of size 1 uses for its upkeep and its seeds. */
const usedBy = (species) =>
  flowerOf(species).flows.upkeep + species.reproduction.seed_rate * seedCostOf(species);

/** Its cost as a flow without end. */
const costFlow = (species, interest) => flowerOf(species).cost * interest;

/**
 * What a fully lit flower of size 1 yields per s at an unmet need: its cost as a flow and all the energy it uses, in
 * energy at price 1 (GF5).
 * @param {Species} species with `reproduction`
 * @param {number} interest of energy, 1/s
 * @returns {number}
 */
export const bloomFlow = (species, interest) => costFlow(species, interest) + usedBy(species);

/**
 * Present value of a flower. Seeds have no worth of their own: a fully lit flower at an unmet need is worth just what
 * it costs in all, its upkeep and seeds for ever included, in energy at price 1 (GF5). Off that go the energy for
 * upkeep and seeds at its price, the water, and what its shade takes from the plant's own leaves.
 * @param {Species} species with `reproduction`
 * @param {Prices} prices
 * @param {PresentValues} worth of the flows at those prices from the moment the flower stands
 * @param {number} size of the flower
 * @param {number} need of the plant for it, from needToBloom
 * @param {number} lit the share of its disc that is lit
 * @param {number} lost energy per s the plant's leaves would make without its shade
 * @returns {number}
 */
export function flowerWorth(species, { energy }, { perEnergy, perWater }, size, need, lit, lost) {
  const used = usedBy(species);
  // The cost as a flow, so that all of it is discounted alike.
  const met = need * lit * (costFlow(species, energy.interest) + used) * (perEnergy / energy.value);
  return (met - perEnergy * used - perWater * flowerOf(species).flows.water) * size - perEnergy * lost;
}

/**
 * How much a plant wants its next flower, for a readout.
 * @param {Plant} plant
 * @param {Species} species with `reproduction`
 * @param {Prices} prices such as those of its last decision
 * @returns {{need: number, worth: number}} the need for it, and the worth of one of size 1 if it stood now in full
 *   light and shaded no leaf of the plant; its cost at the price of energy is what that is held against
 */
export function nextFlower(plant, species, prices) {
  const need = needToBloom(plant, species, bloomSize(plant));
  return { need, worth: flowerWorth(species, prices, presentValues(prices, 0), 1, need, 1, 0) };
}
