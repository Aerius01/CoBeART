// What a plant pays to stay alive, and what its leaves make of it (GM4, GM5): the water of its organs, photosynthesis
// and the upkeep in energy, and in a shortage who goes without. The grass serves its youngest leaves first and lets all
// bear a missing upkeep alike; a plant with the need to reproduce serves its roots (GF61) and then its organs by worth
// (GF11, serving.mjs).
// Pure module apart from the plant it changes. losses.mjs lets wilt what missed something.

import { SHARE_TOLERANCE } from './economy.mjs';
import { paysPhoto, rootWater, steadyWater, upkeepOf } from './needs.mjs';
import { caught, potential } from './plant-light.mjs';
import { orderByWorth, organAt } from './serving.mjs';
import { SIZE, VALUE_STRIDE } from './slots.mjs';
import { reproduces } from './species.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./economy.mjs').Prices} Prices */
/** @typedef {import('./plant.mjs').Plant} Plant */
/** @typedef {import('./plant.mjs').Surroundings} Surroundings */
/** @typedef {import('./plant.mjs').StepResult} StepResult */

// Scratch, which carries nothing from one step to the next.
/**
 * What the last payment left short: for each entry (organAt of serving.mjs) the share of its water that was missing,
 * and after `spendByWorth` that of its upkeep. This fills the entry after the last organ too, with what the roots
 * missed.
 */
export let missedWater = new Float64Array(64);
export let missedEnergy = new Float64Array(64);

function reserveScratch(count) {
  if (count <= missedWater.length) return;
  missedWater = new Float64Array(2 * count);
  missedEnergy = new Float64Array(2 * count);
}

/** The share of `need` that `paid` leaves missing. */
const shareMissed = (need, paid) => (need - paid > SHARE_TOLERANCE * need ? (need - paid) / need : 0);

/**
 * Pays the water every leaf always needs, the youngest first, and notes what each missed.
 * @param {Plant} plant changed in place
 * @param {Species} species without `reproduction`
 * @param {number} dt s
 * @param {StepResult} books changed in place
 * @returns {boolean} whether any missed some
 */
export function payWater(plant, species, dt, books) {
  const { values, index: { slots, youngest } } = plant;
  const { water } = species.organs.leaf.flows;
  reserveScratch(youngest.length);
  let short = false;
  for (const k of youngest) {
    const need = water * values[slots[k] * VALUE_STRIDE + SIZE] * dt;
    const paid = Math.min(need, plant.water);
    plant.water -= paid;
    books.waterUsed += paid;
    missedWater[k] = shareMissed(need, paid);
    if (missedWater[k] > 0) short = true;
  }
  return short;
}

/**
 * Lets each leaf photosynthesize, in the given order, if that is worth its extra water, the water is there and the
 * store can still take the energy (GM4, GM5). With the need to reproduce the last one makes the part that still fits,
 * so that a store that seeds are paid from fills to the top, as it does at rest. Notes the plant's `income` and `need`.
 * @param {Plant} plant changed in place, its water already paid
 * @param {Species} species
 * @param {Prices} prices
 * @param {readonly number[]} order entries, of which only those of leaves count
 * @param {number} dt s
 * @param {StepResult} books changed in place
 */
export function photosynthesize(plant, species, prices, order, dt, books) {
  const { flows } = species.organs.leaf;
  const { values, index: { slots } } = plant;
  // What the store can take once the upkeep of this step has left it.
  const room = species.energy.store_max - plant.energy + upkeepOf(plant, species) * dt;
  let made = 0;
  let need = steadyWater(plant, species);
  for (const k of order) {
    if (k >= slots.length) continue;
    let extra = flows.photoWater * values[slots[k] * VALUE_STRIDE + SIZE];
    if (!paysPhoto(prices, flows, potential[k], extra)) continue;
    let energy = flows.income * caught[k] * dt;
    if (made + energy > room) {
      if (!reproduces(species) || made >= room) continue;
      extra *= (room - made) / energy;
      energy = room - made;
    }
    need += extra;
    if (missedWater[k] > 0 || extra * dt > plant.water * (1 + SHARE_TOLERANCE)) continue;
    const spent = Math.min(extra * dt, plant.water);
    plant.water -= spent;
    books.waterUsed += spent;
    made += energy;
  }
  plant.energy += made;
  plant.income = made / dt;
  plant.need = need;
  books.energyMade += made;
}

/**
 * Pays the upkeep in energy.
 * @param {Plant} plant changed in place
 * @param {Species} species
 * @param {number} dt s
 * @param {StepResult} books changed in place
 * @returns {number} the missing share, which all leaves of a species without `reproduction` bear alike
 */
export function payUpkeep(plant, species, dt, books) {
  const need = upkeepOf(plant, species) * dt;
  const paid = Math.min(need, plant.energy);
  plant.energy -= paid;
  books.energyUsed += paid;
  return shareMissed(need, paid);
}

/** The field of `species.organs` for an organ of that kind. */
const ORGANS = Object.freeze({ L: 'leaf', F: 'flower', T: 'stem' });

/**
 * Shares `store` among the organs in the given order and notes in `missed` the share each went without.
 * @returns {number} what they used
 */
function serve(plant, species, order, resource, store, missed, dt) {
  let left = store;
  for (const entry of order) {
    const { kind, size } = organAt(plant, entry);
    const need = species.organs[ORGANS[kind]].flows[resource] * size * dt;
    const paid = Math.min(need, left);
    left -= paid;
    missed[entry] = shareMissed(need, paid);
  }
  return store - left;
}

/**
 * Pays the water, lets the leaves photosynthesize and pays the upkeep, and notes what each organ missed. Only where the
 * store cannot cover all are the organs put in order. The roots come first (GF61), as all else lives by the water they
 * take up.
 * @param {Plant} plant changed in place, with its usual prices
 * @param {Species} species with `reproduction`
 * @param {Surroundings} around as for orderByWorth
 * @param {Prices} prices of this turn, by which photosynthesis pays
 * @param {number} dt s
 * @param {StepResult} books changed in place
 * @returns {boolean} whether any organ or the roots missed some water or upkeep
 */
export function spendByWorth(plant, species, around, prices, dt, books) {
  const { pieces, index: { leaves, flowers, leafArea, youngest } } = plant;
  const count = leaves.length + flowers.length + pieces.length;
  reserveScratch(count + 1);
  missedWater.fill(0, 0, count + 1);
  missedEnergy.fill(0, 0, count + 1);

  const water = steadyWater(plant, species) * dt;
  const shortOfWater = shareMissed(water, Math.min(water, plant.water)) > 0;
  // Those that photosynthesize next draw on the same store.
  const dry = plant.water < water + species.organs.leaf.flows.photoWater * leafArea * dt * (1 - SHARE_TOLERANCE);
  const order = shortOfWater || dry ? orderByWorth(plant, species, around, 'water') : youngest;
  if (shortOfWater) {
    const wanted = rootWater(plant, species) * dt;
    const drunk = Math.min(wanted, plant.water);
    missedWater[count] = shareMissed(wanted, drunk);
    plant.water -= drunk;
    const used = serve(plant, species, order, 'water', plant.water, missedWater, dt);
    plant.water -= used;
    books.waterUsed += drunk + used;
  } else {
    const used = Math.min(water, plant.water);
    plant.water -= used;
    books.waterUsed += used;
  }
  photosynthesize(plant, species, prices, order, dt, books);

  const upkeep = upkeepOf(plant, species) * dt;
  if (shareMissed(upkeep, Math.min(upkeep, plant.energy)) === 0) {
    payUpkeep(plant, species, dt, books);
    return shortOfWater;
  }
  const wanted = species.roots.upkeep * plant.units * dt;
  const forRoots = Math.min(wanted, plant.energy);
  missedEnergy[count] = shareMissed(wanted, forRoots);
  const eaten = forRoots + serve(plant, species, orderByWorth(plant, species, around, 'upkeep'), 'upkeep',
    plant.energy - forRoots, missedEnergy, dt);
  plant.energy = Math.max(0, plant.energy - eaten);
  books.energyUsed += eaten;
  return true;
}
