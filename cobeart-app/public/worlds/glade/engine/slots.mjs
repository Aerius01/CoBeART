// The slots of a plant: the packed layout of `plant.blades` and `plant.values`, one slot per living leaf or open
// project (plant.mjs says why), and how a slot is taken, given back, read and written. Pure module.

import { BLADE_POINTS } from './blade.mjs';

/** @typedef {import('./plant.mjs').Plant} Plant */
/** @typedef {import('./light.mjs').Blade} Blade */

/** Integers per slot of `plant.blades`: the cells of a blade's points, then their areas. */
export const BLADE_STRIDE = 2 * BLADE_POINTS;
/** Numbers per slot of `plant.values`. */
export const VALUE_STRIDE = 4;
/** Area in full-size leaves: a leaf's `size`, a project's `cost`. */
export const SIZE = 0;
/** Leaf: area of its full-grown blade in the light map's unit; 0 until first placed. */
export const GROWN = 1;
/** Project: energy paid. */
export const PAID = 1;
/** Project: its return and its light, as in OpenProject of projects.mjs. */
export const RATIO = 2;
export const LIGHT = 3;

/**
 * A slot for a leaf or project of `size`, with an empty blade. May replace `plant.blades` and `plant.values`, so read
 * them again afterwards.
 * @param {Plant} plant changed in place
 * @param {number} size full-size leaves
 * @returns {number} the slot
 */
export function takeSlot(plant, size) {
  if (plant.freeSlots.length === 0) {
    const count = plant.values.length / VALUE_STRIDE;
    const wanted = Math.max(8, 2 * count);
    const { blades: oldBlades, values: oldValues } = plant;
    plant.blades = new Int32Array(wanted * BLADE_STRIDE);
    plant.blades.set(oldBlades);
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
 * @param {Plant} plant changed in place
 * @param {number} slot
 * @param {Blade} blade
 */
export function storeBlade(plant, slot, { cells, areas }) {
  for (let i = 0, o = slot * BLADE_STRIDE; i < BLADE_POINTS; i++, o++) {
    plant.blades[o] = cells[i];
    plant.blades[o + BLADE_POINTS] = areas[i];
  }
}

/**
 * Copies the blade of a slot into `blade`.
 * @param {Plant} plant
 * @param {number} slot
 * @param {Blade} blade changed in place
 * @returns {Blade} `blade`
 */
export function loadBlade(plant, slot, blade) {
  for (let i = 0, o = slot * BLADE_STRIDE; i < BLADE_POINTS; i++, o++) {
    blade.cells[i] = plant.blades[o];
    blade.areas[i] = plant.blades[o + BLADE_POINTS];
  }
  return blade;
}
