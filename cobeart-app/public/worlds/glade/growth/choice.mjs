// Which of its options a plant pays for, and the building of what is paid. Chance decides among those that pay, the
// better ones more likely; what is begun competes again each turn by what is left to pay.

import { enterOrgan } from './shade.mjs';
import { STRICTEST_CHOICE } from './species.mjs';
import { addFlower, addLeaf, addPiece, draw, organsOf, pieceFrom } from './tree.mjs';

/** @typedef {import('./plan.mjs').Option} Option */
/** @typedef {import('./plan.mjs').GrowingPlant} GrowingPlant */
/** @typedef {import('./tree.mjs').Around} Around */

/** Share of a step's cost that counts as nothing left: many payments do not sum to the cost to the last digit. */
const DUST = 1e-9;

/**
 * @param {Option[]} paying at least one, each with a ratio above 1
 * @param {number} choice how strongly the best is favoured: 0 not at all, STRICTEST_CHOICE always
 * @param {() => number} chance floats in [0, 1); not asked at STRICTEST_CHOICE
 * @returns {Option}
 */
export function drawOption(paying, choice, chance) {
  const best = paying.reduce((a, b) => (b.ratio > a.ratio ? b : a));
  if (choice === STRICTEST_CHOICE) return best;
  const weights = paying.map(({ ratio }) => Math.exp(choice * ((ratio - 1) / (best.ratio - 1) - 1)));
  let at = chance() * weights.reduce((a, b) => a + b, 0);
  // Rounding may leave a trace after the last one.
  return paying.find((_, i) => (at -= weights[i]) < 0) ?? paying.at(-1);
}

/** Builds what is fully paid. */
function build(plant, around, { piece, action, direction }) {
  if (action === 'ring') {
    plant.rings++;
    plant.ringPaid = 0;
    return;
  }
  piece.paid[action] = 0;
  if (action === 'leaf' || action === 'flower') {
    enterOrgan(plant, around, (action === 'leaf' ? addLeaf : addFlower)(plant, piece, around.time));
  } else {
    delete piece.directions[action];
    addPiece(plant, pieceFrom(plant.species, piece, direction, action, around.time));
  }
}

/** Notes a part payment, the first of which settles the direction. */
function book(plant, { piece, action, direction }, paid) {
  if (action === 'ring') {
    plant.ringPaid += paid;
    return;
  }
  piece.paid[action] += paid;
  if (direction !== null) piece.directions[action] = [direction];
}

const isOrgan = ({ action }) => action === 'leaf' || action === 'flower';

/**
 * Survival comes first (GR1): a plant without leaf or flower earns nothing and lives only while its store can pay for a
 * leaf (GR25). Spread over several things the store would finish none of them, so it goes into the nearest leaf, or
 * into the nearest stem piece or branch where no leaf pays.
 * @param {Option[]} paying
 * @returns {Option[]} that one option, or all where there is none of these
 */
function nearestLeaf(paying) {
  const leaves = paying.filter(({ action }) => action === 'leaf');
  const ways = leaves.length > 0 ? leaves : paying.filter(({ action }) => action === 'stem' || action === 'branch');
  return ways.length > 0 ? [ways.reduce((a, b) => (b.left < a.left ? b : a))] : paying;
}

/**
 * Draws among the options that pay, pays the one drawn as far as its pace and the store allow, builds it if that was
 * the rest, and goes on with the others while energy is left. A bare plant pays for one thing only, without a draw.
 * @param {GrowingPlant} plant
 * @param {Around} around
 * @param {Option[]} options from findOptions, with nothing built or lost since; not changed
 * @param {number} dt s since the last turn
 * @returns {{spent: number, isActive: boolean}} energy that left the store, and whether any option paid, also if the
 *   store was empty: such a plant has something to wait for
 */
export function invest(plant, around, options, dt) {
  const { mind, pace } = plant.species;
  const before = plant.energy;
  let paying = options.filter(({ ratio }) => ratio > 1);
  const isActive = paying.length > 0;
  if (organsOf(plant).length === 0) paying = nearestLeaf(paying);
  while (paying.length > 0 && plant.energy > 0) {
    const option = drawOption(paying, mind.choice, () => draw(plant));
    const { cost, left } = option;
    const most = cost * dt / (option.action === 'ring' ? pace.ring_s : pace.build_s);
    const paid = Math.min(left, most, plant.energy);
    plant.energy -= paid;
    if (left - paid <= DUST * cost) build(plant, around, option);
    else book(plant, option, paid);
    // A piece carries a leaf or a flower, never both, so paying for one closes the other at once.
    paying = paying.filter((other) => other !== option &&
      !(isOrgan(option) && isOrgan(other) && other.piece === option.piece));
  }
  return { spent: before - plant.energy, isActive };
}
