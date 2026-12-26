// What a plant pays to stay alive, and what its leaves make of it (GM4, GM5): the water of its organs, photosynthesis
// and the upkeep in energy, and in a shortage who goes without. The grass serves its youngest leaves first and lets all
// bear a missing upkeep alike; a plant with the need to reproduce serves its organs by worth (GF11, serving.mjs).
// Pure module apart from the plant it changes. losses.mjs lets wilt what missed something.

import { paysPhoto, steadyWater, stemWater, upkeepOf } from './needs.mjs';
import { caught, potential } from './plant-light.mjs';
import { orderByWorth, organAt } from './serving.mjs';
import { SIZE, VALUE_STRIDE } from './slots.mjs';
import { SHARE_TOLERANCE } from './projects.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./economy.mjs').Prices} Prices */
/** @typedef {import('./plant.mjs').Plant} Plant */
/** @typedef {import('./plant.mjs').Surroundings} Surroundings */
/** @typedef {import('./plant.mjs').StepResult} StepResult */

// Scratch, which carries nothing from one step to the next.
/**
 * What the last payment left short: for each entry (organAt of serving.mjs) the share of its water that was missing,
 * and after `spendByWorth` that of its upkeep.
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

/** Pays the water of the stem pieces, as far as it goes. Those of a species without `reproduction` do not wilt. */
function payStemWater(plant, species, dt, books) {
  const paid = Math.min(stemWater(plant, species) * dt, plant.water);
  plant.water -= paid;
  books.waterUsed += paid;
}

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
  if (plant.stemmed) payStemWater(plant, species, dt, books);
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
      if (species.reproduction === undefined || made >= room) continue;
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
 * store cannot cover all are the organs put in order. The roots get their upkeep first: nothing of them can wither for
 * it, so that serving them last would keep them for nothing.
 * @param {Plant} plant changed in place, with its usual prices
 * @param {Species} species with `reproduction`
 * @param {Surroundings} around as for orderByWorth
 * @param {Prices} prices of this turn, by which photosynthesis pays
 * @param {number} dt s
 * @param {StepResult} books changed in place
 * @returns {boolean} whether any organ missed some water or upkeep
 */
export function spendByWorth(plant, species, around, prices, dt, books) {
  const { pieces, index: { leaves, flowers, leafArea, youngest } } = plant;
  const count = leaves.length + flowers.length + pieces.length;
  reserveScratch(count);
  missedWater.fill(0, 0, count);
  missedEnergy.fill(0, 0, count);

  const water = steadyWater(plant, species) * dt;
  const shortOfWater = shareMissed(water, Math.min(water, plant.water)) > 0;
  // Those that photosynthesize next draw on the same store.
  const dry = plant.water < water + species.organs.leaf.flows.photoWater * leafArea * dt * (1 - SHARE_TOLERANCE);
  const order = shortOfWater || dry ? orderByWorth(plant, species, around, true) : youngest;
  const used = shortOfWater ? serve(plant, species, order, 'water', plant.water, missedWater, dt) :
    Math.min(water, plant.water);
  plant.water -= used;
  books.waterUsed += used;
  photosynthesize(plant, species, prices, order, dt, books);

  const upkeep = upkeepOf(plant, species) * dt;
  if (shareMissed(upkeep, Math.min(upkeep, plant.energy)) === 0) {
    payUpkeep(plant, species, dt, books);
    return shortOfWater;
  }
  const forRoots = Math.min(species.roots.upkeep * plant.units * dt, plant.energy);
  const eaten = forRoots + serve(plant, species, orderByWorth(plant, species, around, false), 'upkeep',
    plant.energy - forRoots, missedEnergy, dt);
  plant.energy = Math.max(0, plant.energy - eaten);
  books.energyUsed += eaten;
  return true;
}
