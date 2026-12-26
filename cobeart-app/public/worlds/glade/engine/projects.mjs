// A plant's projects (GM10 to GM12, GF25): what the options its places have open (options.mjs) and the plant's own
// projects (its root and its seed, roots.mjs and seeds.mjs) are worth now, the paying, and the readout. plant.mjs
// builds what is finished and losses.mjs gives up what is lost.
// Pure module apart from the plant it changes.

import { flowerWorth, payProjects, presentValues, projectReturn, yieldWorth } from './economy.mjs';
import { BLADE_STRIDE, caughtArea, fullLeafArea } from './light.mjs';
import { indexPlant } from './plant-index.mjs';
import { addedLight, takenLight } from './plant-light.mjs';
import { ROOT_PHYLLOCHRONS, rootWorth } from './roots.mjs';
import { hasRipeSeed } from './seeds.mjs';
import { LIGHT, PAID, RATIO, SIZE, VALUE_STRIDE, closeProject } from './slots.mjs';
import { placesOn } from './stems.mjs';
import { flowerOf, priceOf, stemOf } from './species.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./species.mjs').Project} Project */
/** @typedef {import('./species.mjs').Stem} Stem */
/** @typedef {import('./economy.mjs').Prices} Prices */
/** @typedef {import('./plant.mjs').Plant} Plant */
/** @typedef {import('./plant.mjs').Surroundings} Surroundings */

/** A share this small is rounding, not a shortage or a rest to pay. */
export const SHARE_TOLERANCE = 1e-9;

/**
 * What `invest` reads of a valued project: a payable offer, where its numbers lie, and what to build of it.
 * @typedef {import('./economy.mjs').Offer & {slot: number,
 *   target: Project | import('./slots.mjs').PlantProject}} PlantOffer
 */

/**
 * A project as openProjects gives it. Energy is in full-size leaves.
 * @typedef {object} OpenProject
 * @property {string} action that of its build; for a stem piece followed by that of the build of the organ it would be
 *   built for, as in `stem for leaf`
 * @property {number} cost energy; of a stem piece its own alone
 * @property {number} paid energy; paid / cost is the share done
 * @property {number} ratio return as of the plant's last step: worth over the price of what was left to pay, for a
 *   stem piece with the organ it is for. Only a project above 1 is paid, and of a place's options only the best; for a
 *   leaf, or a stem piece for one, at or below 1 this is an upper bound, as `light` is. 0 for a ripe seed, which has
 *   nothing left to pay.
 * @property {number | null} light what its leaf would catch, in fully lit full-size leaves, less what it would take
 *   from the plant's own leaves. That part is left out where the project is not worth paying even without it. For a
 *   flower, which catches none, minus what it would take; for a stem piece that of the organ it is for; for the root
 *   and the seed null.
 */

// Scratch, which carries nothing from one call to the next.
/** One PlantOffer per project, taken in turn by each valuation, which leaves in `offers` what may be paid. */
const offerPool = [];
const offers = [];
let offered = 0;

/** An offer for the project in `slot`, which takes at least `build_s` to pay. Its ratio is left to the caller. */
function addOffer(values, slot, target, build_s) {
  if (offered === offerPool.length) offerPool.push({ ratio: 0.5, left: 0.5, rate: 0.5, slot: 0, target: null });
  const offer = offerPool[offered];
  // Not push after setting the length to 0, which would give up the array's memory at every valuation.
  offers[offered++] = offer;
  const cost = values[slot * VALUE_STRIDE + SIZE];
  offer.slot = slot;
  offer.target = target;
  offer.left = cost - values[slot * VALUE_STRIDE + PAID];
  offer.rate = cost / build_s;
  return offer;
}

/** Offers a project of the plant itself, worth `worthAfter(s until it is paid)`. Returns its ratio. */
function offerOwn({ values }, project, build_s, worthAfter, prices) {
  const offer = addOffer(values, project.slot, project, build_s);
  offer.ratio = projectReturn(worthAfter(offer.left / offer.rate), offer.left, prices.energy.value);
  values[project.slot * VALUE_STRIDE + RATIO] = offer.ratio;
  return offer.ratio;
}

/** Whether the project is one of several options its place still has open. */
const isUndecided = ({ place }) => place !== undefined && place.project.next !== null;

/** The option of `place` with the best return, the first of equal ones. */
function bestOption(values, { project: first }) {
  let best = first;
  for (let option = first.next; option !== null; option = option.next) {
    if (values[option.slot * VALUE_STRIDE + RATIO] > values[best.slot * VALUE_STRIDE + RATIO]) best = option;
  }
  return best;
}

/** Takes from the offers every option that is not the best of its place (GF25). */
function keepBestOptions(values) {
  let kept = 0;
  for (let i = 0; i < offered; i++) {
    const { target } = offers[i];
    if (!isUndecided(target) || bestOption(values, target.place) === target) offers[kept++] = offers[i];
  }
  offered = kept;
}

/** Gives a project its present cost while nothing is paid into it. */
function reprice(values, species, project) {
  const o = project.slot * VALUE_STRIDE;
  if (values[o + PAID] === 0) values[o + SIZE] = project.cost = priceOf(species, project.piece ?? project.organ);
}

// The numbers of the next two are handed over one by one: an object for them would be a new one per project and turn.

/**
 * The return of a leaf that a project would build, or that its stem piece is for. Writes into the project's values the
 * light the leaf would add or, if it is not worth paying even without what it takes from the plant's own leaves, what
 * it would catch.
 * @param {Plant} plant changed in place
 * @param {Species} species
 * @param {Surroundings} around its `own` filled with the plant's blades
 * @param {number} slot of the project, which holds the leaf's blade
 * @param {import('./economy.mjs').PresentValues} worth of flows from the moment the leaf yields in full
 * @param {number} size of the leaf
 * @param {number} burden present value of what comes with it: the upkeep of the stem piece built for it, else 0
 * @param {number} left energy still to pay, for the leaf and that piece together
 * @param {number} energyValue what a unit of energy is worth now
 * @returns {number} worth over the price of what is left to pay; at or below 1 an upper bound
 */
function leafReturn({ blades, values }, { organs: { leaf: { flows } } }, around, slot, worth, size, burden, left,
  energyValue) {
  const at = slot * BLADE_STRIDE;
  // Most projects are not worth paying even if they shaded no leaf of the plant. That is quick to see.
  let light = caughtArea(around.map, blades, at, false) / fullLeafArea(around.place.mmPerModelMetre);
  let ratio = projectReturn(yieldWorth(worth, flows, light, size) - burden, left, energyValue);
  if (ratio > 1) {
    light = addedLight(around, blades, at);
    ratio = projectReturn(yieldWorth(worth, flows, light, size) - burden, left, energyValue);
  }
  values[slot * VALUE_STRIDE + LIGHT] = light;
  return ratio;
}

/**
 * The same of a flower, exact at any return. The light it writes is what the flower would take from the plant's own
 * leaves.
 * @param {Plant} plant changed in place
 * @param {Species} species
 * @param {Surroundings} around as for leafReturn
 * @param {number} slot of the project, which holds the flower's blade
 * @param {import('./economy.mjs').PresentValues} worth of flows from the moment the flower is built
 * @param {number} size of the flower
 * @param {number} burden as for leafReturn
 * @param {number} left energy still to pay, for the flower and its stem piece together
 * @param {number} energyValue what a unit of energy is worth now
 * @returns {number}
 */
function flowerReturn({ blades, values }, species, around, slot, worth, size, burden, left, energyValue) {
  const taken = takenLight(around, blades, slot * BLADE_STRIDE);
  values[slot * VALUE_STRIDE + LIGHT] = taken;
  const lost = species.organs.leaf.flows.income * taken;
  return projectReturn(flowerWorth(worth, flowerOf(species), size, lost) - burden, left, energyValue);
}

/** Seconds a leaf grows until it yields in full. */
const leafGrowth = ({ phyllochron_s: phyllochron, organs: { leaf } }) => leaf.reference.elongation_age * phyllochron;

/**
 * Offers an option for a flower or for a stem piece (GF21). A piece is worth the leaf or flower it is for, which can be
 * paid once the piece is, less the upkeep of the piece, and is held against what is left to pay for both.
 * @param {Plant} plant changed in place
 * @param {Species} species
 * @param {Surroundings} around its `own` filled with the plant's blades
 * @param {Prices} prices
 * @param {Project} project of kind F or T
 * @returns {boolean} whether it is worth paying
 */
function offerOption(plant, species, around, prices, project) {
  const { values } = plant;
  const { phyllochron_s: phyllochron } = species;
  const { slot, organ, piece } = project;
  reprice(values, species, project);
  const offer = addOffer(values, slot, project, phyllochron);
  let { left } = offer;
  let ready = left / offer.rate;
  let burden = 0;
  if (piece !== null) {
    burden = presentValues(prices, ready).perEnergy * stemOf(species).upkeep * piece.size;
    left += priceOf(species, organ);
    ready += phyllochron;
  }
  const energyValue = prices.energy.value;
  offer.ratio = organ.kind === 'L' ?
    leafReturn(plant, species, around, slot, presentValues(prices, ready + leafGrowth(species)), organ.size, burden,
      left, energyValue) :
    flowerReturn(plant, species, around, slot, presentValues(prices, ready), organ.size, burden, left, energyValue);
  values[slot * VALUE_STRIDE + RATIO] = offer.ratio;
  return offer.ratio > 1;
}

/**
 * What the best open option of the places on a stem piece is worth beyond what is left to pay for it, as last valued by
 * `valueProjects`: what the piece is still good for, at least 0 (GF23).
 * @param {Plant} plant
 * @param {Species} species
 * @param {Stem} piece
 * @param {Prices} prices those it was valued at
 * @returns {number}
 */
export function prospectOf(plant, species, piece, prices) {
  const { values } = plant;
  let best = 0;
  for (const { project } of placesOn(plant, piece)) {
    for (let option = project; option !== null; option = option.next) {
      const o = option.slot * VALUE_STRIDE;
      const left = values[o + SIZE] - values[o + PAID] + (option.piece === null ? 0 : priceOf(species, option.organ));
      best = Math.max(best, (values[o + RATIO] - 1) * left * prices.energy.value);
    }
  }
  return best;
}

/**
 * Values the plant's projects at the present light and prices (GM11), for the next `invest`.
 * @param {Plant} plant changed in place
 * @param {Species} species
 * @param {Surroundings} around its `own` filled with the plant's blades
 * @param {Prices} prices
 * @returns {boolean} whether any is worth paying
 */
export function valueProjects(plant, species, around, prices) {
  const { phyllochron_s: phyllochron } = species;
  const { values, index: { projects, projectSlots, flowerProjects, stemProjects, choices } } = plant;
  const growth = leafGrowth(species);
  offered = 0;
  let worthy = false;
  /** @type {import('./economy.mjs').PresentValues} */
  let worth;
  let worthDelay = NaN;
  for (let i = 0; i < projectSlots.length; i++) {
    const slot = projectSlots[i];
    const offer = addOffer(values, slot, projects[i], phyllochron);
    const delay = offer.left / offer.rate + growth;
    // Most projects are unpaid and share one delay, and the powers in the discount are slow.
    if (delay !== worthDelay) {
      worth = presentValues(prices, delay);
      worthDelay = delay;
    }
    const o = slot * VALUE_STRIDE;
    offer.ratio = leafReturn(plant, species, around, slot, worth, values[o + SIZE], 0, offer.left, prices.energy.value);
    if (offer.ratio > 1) worthy = true;
    values[o + RATIO] = offer.ratio;
  }
  if (plant.flowering) {
    for (const project of flowerProjects) if (offerOption(plant, species, around, prices, project)) worthy = true;
  }
  if (plant.stemmed) {
    for (const project of stemProjects) if (offerOption(plant, species, around, prices, project)) worthy = true;
  }
  const ofRoot = offerOwn(plant, plant.root, ROOT_PHYLLOCHRONS * phyllochron,
    (delay) => rootWorth(species, around, prices, delay), prices);
  const ofSeed = offerSeed(plant, species, prices);
  if (choices > 0) keepBestOptions(values);
  offers.length = offered;
  return ofSeed > 1 || ofRoot > 1 || worthy;
}

/** Offers the seed, whose worth no delay changes, unless there is none or it is ripe. Returns its ratio. */
function offerSeed(plant, species, prices) {
  if (plant.seed === null) return 0;
  if (hasRipeSeed(plant)) {
    plant.values[plant.seed.slot * VALUE_STRIDE + RATIO] = 0;
    return 0;
  }
  return offerOwn(plant, plant.seed, species.phyllochron_s, () => species.seeds.worth, prices);
}

/** Settles a place on the option it pays and gives up the others, into which nothing was paid. */
function settle(plant, chosen) {
  const { place } = chosen;
  for (let option = place.project; option !== null; option = option.next) {
    if (option !== chosen) closeProject(plant, option);
  }
  place.project = chosen;
  chosen.next = null;
}

/**
 * Pays the projects, as last valued by `valueProjects` for this plant, from its store (GM10). The first payment into
 * an option settles its place (GF25).
 * @param {Plant} plant changed in place
 * @param {number} dt s
 * @returns {PlantOffer['target'][]} the projects that are finished
 */
export function invest(plant, dt) {
  const { values } = plant;
  const finished = [];
  let settled = false;
  const payments = payProjects(plant.energy, offers, dt);
  let spent = 0;
  for (const paid of payments) spent += paid;
  // The payments add up to at most the store, but for rounding.
  plant.energy = Math.max(0, plant.energy - spent);
  for (let i = 0; i < payments.length; i++) {
    if (payments[i] === 0) continue;
    const { slot, target } = offers[i];
    if (plant.index.choices > 0 && isUndecided(target)) {
      settle(plant, target);
      settled = true;
    }
    const o = slot * VALUE_STRIDE;
    values[o + PAID] += payments[i];
    // Sums of parts can miss the cost by a rounding error. The store settles it, or the next payment does.
    const left = values[o + SIZE] - values[o + PAID];
    if (left > SHARE_TOLERANCE * values[o + SIZE] || left > plant.energy) continue;
    plant.energy -= left;
    values[o + PAID] = values[o + SIZE];
    finished.push(target);
  }
  // An organ among the finished ones makes a new string, which refills the index.
  if (settled && finished.every((target) => target.place === undefined)) indexPlant(plant);
  return finished;
}

/**
 * Takes the root project and the seed from a dead plant; nothing comes back.
 * @param {Plant} plant changed in place
 * @returns {number} the energy paid into them
 */
export function loseOwnProjects(plant) {
  let lost = 0;
  for (const key of ['root', 'seed']) {
    if (plant[key] !== null) lost += closeProject(plant, plant[key]);
    plant[key] = null;
  }
  return lost;
}

/**
 * The plant's projects as of its last step, for a readout: every open option of its places, the leaves before the
 * flowers and these before the stem pieces, then its root project and its seed.
 * @param {Plant} plant
 * @returns {OpenProject[]}
 */
export function openProjects({ index: { projects, flowerProjects, stemProjects }, root, seed, values }) {
  const shown = ({ action, slot }, light) => {
    const o = slot * VALUE_STRIDE;
    return { action, cost: values[o + SIZE], paid: values[o + PAID], ratio: values[o + RATIO], light };
  };
  const list = [];
  for (const project of [...projects, ...flowerProjects, ...stemProjects]) {
    const light = values[project.slot * VALUE_STRIDE + LIGHT];
    // From 0, so that nothing taken gives 0 and not -0.
    list.push(shown(project, project.organ.kind === 'L' ? light : 0 - light));
  }
  for (const own of [root, seed]) if (own !== null) list.push(shown(own, null));
  return list;
}
