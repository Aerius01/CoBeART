// A plant's roots (GM14, GM31, GM33): invisible units that raise how fast it takes up water and widen the ground it
// draws from. The engine knows no ground cells; the simulation says what the ground can supply. One root project is
// open at a time, kept in a slot (slots.mjs). In a species with `reproduction` they use water too, and wither from the
// outermost unit inwards when they miss some or their upkeep (GF61, losses.mjs).
// Pure module apart from the plant it changes.

import { presentValues } from './economy.mjs';
import { closeProject, openOwnProject } from './slots.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./economy.mjs').Prices} Prices */
/** @typedef {import('./plant.mjs').Plant} Plant */
/** @typedef {import('./plant.mjs').Surroundings} Surroundings */

/** Energy the unit a plant starts with is worth. */
export const FIRST_UNIT_WORTH = 1;
/** Phyllochrons a unit takes to build at least. */
export const ROOT_PHYLLOCHRONS = 3;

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
 * Opens the project of the next unit if none is open. Unit n costs n to the power `cost_power`; an unpaid project
 * follows a change of it.
 * @param {Plant} plant changed in place
 * @param {Species} species
 */
export function startRoot(plant, species) {
  plant.root = openOwnProject(plant, plant.root, 'root', (plant.units + 1) ** species.roots.cost_power);
}

/**
 * Worth of one root unit more: the water it would bring beyond what it uses, less its upkeep, each from the time it is
 * built and priced and discounted by its own resource (GM11).
 * @param {Species} species
 * @param {Pick<Surroundings, 'supply' | 'supplyOneMore'>} around
 * @param {Prices} prices
 * @param {number} delay s until it is built
 * @returns {number}
 */
export function rootWorth({ roots }, { supply, supplyOneMore }, prices, delay) {
  const { perEnergy, perWater } = presentValues(prices, delay);
  return perWater * (Math.max(0, supplyOneMore - supply) - roots.water) - perEnergy * roots.upkeep;
}

/**
 * Turns the finished root project into a unit.
 * @param {Plant} plant changed in place
 */
export function growRoot(plant) {
  plant.rootEnergy += closeProject(plant, plant.root);
  plant.units++;
  plant.root = null;
}

/**
 * Takes the outermost unit from a plant, with the project of the next one, which would have grown from it. Nothing
 * comes back.
 * @param {Plant} plant changed in place
 * @param {Species} species
 * @returns {number} the energy that went with them: of that in the roots the share this unit costs of all units, which
 *   is its cost unless `cost_power` has changed since it was paid
 */
export function loseUnit(plant, { roots: { cost_power: power } }) {
  let all = 0;
  for (let unit = 1; unit <= plant.units; unit++) all += unit ** power;
  const lost = (plant.rootEnergy * plant.units ** power) / all;
  plant.rootEnergy -= lost;
  plant.units--;
  if (plant.root === null) return lost;
  const paid = closeProject(plant, plant.root);
  plant.root = null;
  return lost + paid;
}

/**
 * Takes all roots from a dead plant; nothing comes back.
 * @param {Plant} plant changed in place
 * @returns {number} the energy that went with them
 */
export function loseRoots(plant) {
  const lost = plant.rootEnergy;
  plant.units = 0;
  plant.rootEnergy = 0;
  return lost;
}
