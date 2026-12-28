// The slots of a plant: the packed layout of `plant.blades`, `plant.grownBlades` and `plant.values`, one slot per
// living leaf or flower or open project (plant.mjs says why; an option for a stem piece has the blade of the organ it
// is for, the plant's own projects have an empty one), how a slot is taken and given back, and how a project of the
// plant itself, its root or its seed, is opened and closed. Pure module.

import { BLADE_STRIDE } from './light.mjs';

/** @typedef {import('./plant.mjs').Plant} Plant */

/** Numbers per slot of `plant.values`. */
export const VALUE_STRIDE = 4;
/** A leaf's or flower's `size`, for a leaf its area and its cost at once; a project's `cost` in energy. */
export const SIZE = 0;
/** Leaf or flower: area of its full-grown blade in the light map's unit; 0 until first placed. */
export const GROWN = 1;
/** Leaf or flower: 1 once its blade in the light map changes no more, as its `settled` says. */
export const SETTLED = 2;
/** Project: energy paid. */
export const PAID = 1;
/**
 * Project: its return, as in OpenProject of projects.mjs, and its light: for a leaf as there, for a flower what it
 * would take from the plant's own leaves; for a stem piece that of the leaf or flower it is for.
 */
export const RATIO = 2;
export const LIGHT = 3;

/**
 * A slot for an organ or project of `size`, with an empty blade. May replace `plant.blades`, `plant.grownBlades` and
 * `plant.values`, so read them again afterwards.
 * @param {Plant} plant changed in place
 * @param {number} size the organ's size or the project's cost
 * @returns {number} the slot
 */
export function takeSlot(plant, size) {
  if (plant.freeSlots.length === 0) {
    const count = plant.values.length / VALUE_STRIDE;
    const wanted = Math.max(8, 2 * count);
    const { blades: oldBlades, grownBlades: oldGrown, values: oldValues } = plant;
    plant.blades = new Int32Array(wanted * BLADE_STRIDE);
    plant.blades.set(oldBlades);
    plant.grownBlades = new Int32Array(wanted * BLADE_STRIDE);
    plant.grownBlades.set(oldGrown);
    plant.values = new Float64Array(wanted * VALUE_STRIDE);
    plant.values.set(oldValues);
    for (let slot = wanted - 1; slot >= count; slot--) plant.freeSlots.push(slot);
  }
  const slot = plant.freeSlots.pop();
  plant.blades.fill(0, slot * BLADE_STRIDE, (slot + 1) * BLADE_STRIDE);
  plant.values.fill(0, slot * VALUE_STRIDE, (slot + 1) * VALUE_STRIDE);
  plant.values[slot * VALUE_STRIDE + SIZE] = size;
  return slot;
}

/**
 * Gives a slot back; its numbers are cleared when it is taken again.
 * @param {Plant} plant changed in place
 * @param {number} slot
 */
export function releaseSlot(plant, slot) {
  plant.freeSlots.push(slot);
}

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
  const o = slot * VALUE_STRIDE + PAID;
  const paid = plant.values[o];
  // A list of the index may hold it until it is refilled, and must not count it as begun.
  plant.values[o] = 0;
  releaseSlot(plant, slot);
  return paid;
}
