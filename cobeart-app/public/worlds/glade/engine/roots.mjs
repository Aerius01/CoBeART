// A plant's roots (GM14, GM31, GM33): invisible units that raise how fast it takes up water and widen the ground it
// draws from. The engine knows no ground cells; the simulation says what the ground can supply. One root project is
// open at a time. Pure module apart from the plant it changes.

import { presentValues } from './economy.mjs';
import { PAID, SIZE, VALUE_STRIDE, releaseSlot, takeSlot } from './slots.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./economy.mjs').Prices} Prices */
/** @typedef {import('./plant.mjs').Plant} Plant */
/** @typedef {import('./plant.mjs').Surroundings} Surroundings */

/**
 * A project of the plant itself, at no place and without a blade: its root or its seed (seeds.mjs).
 * @typedef {object} PlantProject
 * @property {string} action
 * @property {number} slot of its packed numbers in the plant; its cost is fixed from the first payment on
 */

/**
 * Opens a project of the plant itself at `cost` if it has none. One that nothing is paid into takes `cost` anew.
 * @param {Plant} plant changed in place
 * @param {PlantProject | null} project the plant's open one of this `action`
 * @param {string} action
 * @param {number} cost the present one, in energy
 * @returns {PlantProject} which its owner must keep
 */
export function openOwnProject(plant, project, action, cost) {
  if (project === null) return { action, slot: takeSlot(plant, cost) };
  const o = project.slot * VALUE_STRIDE;
  if (plant.values[o + PAID] === 0) plant.values[o + SIZE] = cost;
  return project;
}

/**
 * Gives up what a project holds and its slot.
 * @param {Plant} plant changed in place
 * @param {{slot: number}} project which its owner must forget
 * @returns {number} the energy paid into it
 */
export function closeProject(plant, { slot }) {
  releaseSlot(plant, slot);
  return plant.values[slot * VALUE_STRIDE + PAID];
}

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
 * Worth of one root unit more: the water it would bring, less its upkeep, each from the time it is built and priced and
 * discounted by its own resource (GM11).
 * @param {Species} species
 * @param {Pick<Surroundings, 'supply' | 'supplyOneMore'>} around
 * @param {Prices} prices
 * @param {number} delay s until it is built
 * @returns {number}
 */
export function rootWorth({ roots }, { supply, supplyOneMore }, prices, delay) {
  const { perEnergy, perWater } = presentValues(prices, delay);
  return perWater * Math.max(0, supplyOneMore - supply) - perEnergy * roots.upkeep;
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
