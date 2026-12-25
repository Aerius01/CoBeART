// What a plant's step looks through (plant.mjs): its living leaves and its places with and without a project, kept in
// step with the string. Pure module.

import { isAlive } from './string.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./species.mjs').SpeciesSymbol} SpeciesSymbol */
/** @typedef {import('./species.mjs').Leaf} Leaf */
/** @typedef {import('./string.mjs').Shoot} Shoot */

/**
 * What a step looks through, derived from the string and kept in step with it.
 * @typedef {object} PlantIndex
 * @property {Leaf[]} leaves the living leaves, shoot by shoot in birth order
 * @property {number[]} slots of those leaves
 * @property {number[]} starts entry in `leaves` of each shoot's oldest living leaf, shoots without one left out; then
 *   the number of leaves
 * @property {number[]} youngest entries in `leaves`, youngest leaf first
 * @property {SpeciesSymbol[]} places those with a project
 * @property {number[]} projectSlots slots of those projects
 * @property {{symbol: SpeciesSymbol, shoot: Shoot}[]} idle places without one
 * @property {Species | null} refusedBy the species whose rules the idle places have refused; null before they were
 *   asked
 * @property {boolean} appended whether places were added since it was built. They stand last in `places`, not in string
 *   order, by which plants pay
 */

// A leaf's birth, end and fading change a plant's lists. They are refilled in place, as new ones at every change were
// half of the garbage of a step.

/** @returns {PlantIndex} */
export const createIndex = () => ({
  leaves: [], slots: [], starts: [0], youngest: [], places: [], projectSlots: [], idle: [], refusedBy: null,
  appended: false,
});

/**
 * Refills the part of the index that a leaf's end changes.
 * @param {Shoot[]} shoots
 * @param {PlantIndex} index changed in place
 */
export function indexLeaves(shoots, { leaves, slots, starts, youngest }) {
  let count = 0;
  let living = 0;
  for (const shoot of shoots) {
    const first = count;
    for (const leaf of shoot.leaves) {
      if (!isAlive(leaf)) continue;
      leaves[count] = leaf;
      slots[count] = leaf.slot;
      let k = count;
      for (; k > 0 && leaves[youngest[k - 1]].seq < leaf.seq; k--) youngest[k] = youngest[k - 1];
      youngest[k] = count++;
    }
    if (count > first) starts[living++] = first;
  }
  starts[living] = count;
  starts.length = living + 1;
  leaves.length = count;
  slots.length = count;
  youngest.length = count;
}

/**
 * Refills the whole index, after which every idle place is asked again.
 * @param {Shoot[]} shoots
 * @param {PlantIndex} index changed in place
 */
export function indexPlant(shoots, index) {
  indexLeaves(shoots, index);
  const { places, projectSlots, idle } = index;
  let placed = 0;
  let waiting = 0;
  for (const shoot of shoots) {
    for (const symbol of shoot.others) {
      if (symbol.project) {
        places[placed] = symbol;
        projectSlots[placed++] = symbol.project.slot;
      } else if (waiting < idle.length) {
        idle[waiting].symbol = symbol;
        idle[waiting++].shoot = shoot;
      } else {
        idle[waiting++] = { symbol, shoot };
      }
    }
  }
  places.length = placed;
  projectSlots.length = placed;
  idle.length = waiting;
  index.refusedBy = null;
  index.appended = false;
}

/**
 * Enters the project a place was just given. It stands last, so the index is `appended` until the next indexPlant.
 * @param {PlantIndex} index changed in place
 * @param {SpeciesSymbol} symbol with its `project`
 */
export function addPlace(index, symbol) {
  index.places.push(symbol);
  index.appended = true;
  index.projectSlots.push(symbol.project.slot);
}
