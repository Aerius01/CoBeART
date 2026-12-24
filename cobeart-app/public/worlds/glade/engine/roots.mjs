// A plant's roots (GM14, GM31, GM33): invisible units that raise how fast it takes up water and widen the ground it
// draws from. The engine knows no ground cells; the simulation says what the ground can supply. One root project is
// open at a time: it belongs to the plant, not to a place, and its numbers lie in a slot like any project's. Pure
// module apart from the plant it changes.

import { presentValues, projectReturn } from './economy.mjs';
import { PAID, RATIO, SIZE, VALUE_STRIDE, releaseSlot, takeSlot } from './slots.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./economy.mjs').Prices} Prices */
/** @typedef {import('./plant.mjs').Plant} Plant */
/** @typedef {import('./plant.mjs').Surroundings} Surroundings */

/**
 * A project of the plant itself, at no place and without a blade.
 * @typedef {object} PlantProject
 * @property {string} action
 * @property {number} slot of its packed numbers in the plant; its cost is fixed when it opens
 */

/** Energy the unit a plant starts with is worth. */
export const FIRST_UNIT_WORTH = 1;
/** Phyllochrons a unit takes to build at least. */
const BUILD_PHYLLOCHRONS = 3;

/**
 * @param {Species} species
 * @param {number} units
 * @returns {number} the most water per s that many units take from the ground
 */
export const uptakeOf = ({ roots }, units) => roots.uptake * units;

/**
 * @param {number} reachMm of the first unit
 * @param {number} units
 * @returns {number} how far from the plant that many units draw, in mm of ground; every unit adds the same area
 */
export const reachOf = (reachMm, units) => reachMm * Math.sqrt(units);

/**
 * Opens the project of the next unit if none is open. Unit n costs n to the power `cost_power`.
 * @param {Plant} plant changed in place
 * @param {Species} species
 */
export function startRoot(plant, species) {
  if (plant.root !== null) return;
  plant.root = { action: 'root', slot: takeSlot(plant, (plant.units + 1) ** species.roots.cost_power) };
}

/**
 * Values the open root project: the water one more unit would bring, less its upkeep, each from the time it is built
 * and priced and discounted by its own resource (GM11).
 * @param {Plant} plant changed in place
 * @param {Species} species
 * @param {Pick<Surroundings, 'supply' | 'supplyOneMore'>} around
 * @param {Prices} prices
 * @param {import('./projects.mjs').PlantOffer} offer filled for `invest`
 */
export function valueRoot(plant, species, { supply, supplyOneMore }, prices, offer) {
  const { values, root } = plant;
  const o = root.slot * VALUE_STRIDE;
  const cost = values[o + SIZE];
  offer.slot = root.slot;
  offer.target = root;
  offer.left = cost - values[o + PAID];
  offer.rate = cost / (BUILD_PHYLLOCHRONS * species.phyllochron_s);
  const { perEnergy, perWater } = presentValues(prices, offer.left / offer.rate);
  const worth = perWater * Math.max(0, supplyOneMore - supply) - perEnergy * species.roots.upkeep;
  offer.ratio = projectReturn(worth, offer.left, prices.energy.value);
  values[o + RATIO] = offer.ratio;
}

/**
 * Turns the finished root project into a unit.
 * @param {Plant} plant changed in place
 */
export function growRoot(plant) {
  const { slot } = plant.root;
  plant.rootEnergy += plant.values[slot * VALUE_STRIDE + SIZE];
  plant.units++;
  releaseSlot(plant, slot);
  plant.root = null;
}

/**
 * Takes all roots and the open project from a dead plant; nothing comes back.
 * @param {Plant} plant changed in place
 * @returns {number} the energy that went with them
 */
export function loseRoots(plant) {
  let lost = plant.rootEnergy;
  if (plant.root !== null) {
    lost += plant.values[plant.root.slot * VALUE_STRIDE + PAID];
    releaseSlot(plant, plant.root.slot);
    plant.root = null;
  }
  plant.units = 0;
  plant.rootEnergy = 0;
  return lost;
}
