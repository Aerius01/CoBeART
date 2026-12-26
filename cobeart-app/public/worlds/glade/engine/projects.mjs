// A plant's projects (GM10 to GM12, GF25): what each idle place could build next and where, what that and the plant's
// own projects (its root and its seed, roots.mjs and seeds.mjs) are worth now, and the paying. plant.mjs builds what is
// finished and gives up what is lost.
// Pure module apart from the plant it changes.

import { nextFloat } from '../sim/rng.mjs';
import { MATURE_AGE } from './blade.mjs';
import { flowerWorth, payProjects, presentValues, projectReturn, yieldWorth } from './economy.mjs';
import { BLADE_STRIDE, caughtArea, fullLeafArea, placeBlade, placeFlower, takenFromOwn } from './light.mjs';
import { addPlace, indexOrgans, indexPlant } from './plant-index.mjs';
import { ROOT_PHYLLOCHRONS, rootWorth, startRoot } from './roots.mjs';
import { hasRipeSeed, startSeed } from './seeds.mjs';
import { LIGHT, PAID, RATIO, SIZE, VALUE_STRIDE, closeProject, takeSlot } from './slots.mjs';
import { createStand, standOn } from './stems.mjs';
import { longestSheath } from './string.mjs';
import { SpeciesError, checkBuild, checkOptions, checkSymbols, flowerOf, isOrgan, stemOf } from './species.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./species.mjs').SpeciesSymbol} SpeciesSymbol */
/** @typedef {import('./species.mjs').Build} Build */
/** @typedef {import('./species.mjs').Project} Project */
/** @typedef {import('./string.mjs').Shoot} Shoot */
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
 * @property {string} action
 * @property {number} cost energy
 * @property {number} paid energy; paid / cost is the share done
 * @property {number} ratio return as of the plant's last step: worth over the price of what was left to pay. Only a
 *   project above 1 is paid, and of a place's options only the best; for a leaf at or below 1 this is an upper bound,
 *   as `light` is. 0 for a ripe seed, which has nothing left to pay.
 * @property {number | null} light what its leaf would catch, in fully lit full-size leaves, less what it would take
 *   from the plant's own leaves. That part is left out where the project is not worth paying even without it. For a
 *   flower, which catches none, minus what it would take; for the other projects null. All but leaves have an exact
 *   `ratio`. That of a stem piece is 0 until 1.3 of the roadmap GF values it.
 */

// Scratch, which carries nothing from one call to the next.
let candidate = new Int32Array(BLADE_STRIDE);
let bestCandidate = new Int32Array(BLADE_STRIDE);
const stand = createStand();
/** One PlantOffer per project, taken in turn by each valuation, which leaves in `offers` what may be paid. */
const offerPool = [];
const offers = [];
let offered = 0;

/**
 * @param {Plant} plant
 * @returns {() => number} draws from the plant's own random stream, advancing it
 */
export const drawFrom = (plant) => () => nextFloat(plant.rng, plant.rng);

/** Light in full-size leaves that a blade not yet in the map would add to the plant. */
const addedLight = ({ map, own, place }, blades, at) =>
  (caughtArea(map, blades, at, false) - takenFromOwn(own, map, blades, at)) / fullLeafArea(place.mmPerModelMetre);

/** Light in full-size leaves that the plant's own leaves would lose to a blade not yet in the map. */
const takenLight = ({ map, own, place }, blades, at) =>
  takenFromOwn(own, map, blades, at) / fullLeafArea(place.mmPerModelMetre);

/**
 * Writes the blade of a leaf or flower as it will lie once it and every stem piece below it are full grown.
 * @param {Species} species
 * @param {Pick<Surroundings, 'map' | 'place'>} around
 * @param {import('./species.mjs').ShootSymbol} shoot
 * @param {import('./species.mjs').Stem | null} below
 * @param {import('./species.mjs').Leaf | import('./species.mjs').Flower} organ
 * @param {number} enclosing_m of a leaf
 * @param {import('./light.mjs').Blades} blades
 * @param {number} at
 */
export function placeGrown(species, { map, place }, shoot, below, organ, enclosing_m, blades, at) {
  const on = below === null ? shoot : standOn(shoot, below, Infinity, stemOf(species).elongation_age, stand);
  if (organ.kind === 'F') placeFlower(map, place, on, organ, flowerOf(species), Infinity, blades, at);
  else placeBlade(map, place, on, organ, MATURE_AGE, enclosing_m, blades, at);
}

/** What an organ costs that a place could build. */
function costOf(species, { kind, size }) {
  if (kind === 'L') return size;
  return (kind === 'F' ? flowerOf(species) : stemOf(species)).cost * size;
}

/**
 * Opens a project for `build` at a place, its last option so far. It keeps the best of the placements it compares
 * (GM12): the leaf that adds the most light, the flower that takes the least. Of a stem piece it draws only one, as
 * nothing tells them apart yet.
 * @returns {Project}
 */
function plan(plant, species, around, place, shoot, build, field) {
  let best = null;
  let bestLight = -Infinity;
  // Made once, not per candidate: joining strings takes memory.
  const name = `${field} (${build.action})`;
  const draw = drawFrom(plant);
  for (let k = 0; k < species.decisions.candidates; k++) {
    const symbols = build.produce(draw);
    checkSymbols(species, symbols, name);
    const side = symbols.find((s) => s.kind === 'S');
    const organ = symbols.find(isOrgan);
    const on = side ?? shoot.symbol;
    if (organ.kind === 'T') {
      candidate.fill(0);
      best = { symbols, shoot: on, organ, enclosing_m: 0 };
      [candidate, bestCandidate] = [bestCandidate, candidate];
      break;
    }
    const isLeaf = organ.kind === 'L';
    const enclosing_m = side || !isLeaf ? 0 : longestSheath(shoot.leaves, shoot.leaves.length, place.below);
    placeGrown(species, around, on, place.below, organ, enclosing_m, candidate, 0);
    const light = isLeaf ? addedLight(around, candidate, 0) : -takenLight(around, candidate, 0);
    if (light <= bestLight) continue;
    best = { symbols, shoot: on, organ, enclosing_m };
    bestLight = light;
    [candidate, bestCandidate] = [bestCandidate, candidate];
  }
  const { kind } = best.organ;
  if (kind === 'T') plant.stemmed = true;
  if (kind === 'F' && !plant.flowering) {
    plant.flowering = true;
    // Its index knows nothing of flowers yet.
    indexOrgans(plant);
  }
  const cost = costOf(species, best.organ);
  const slot = takeSlot(plant, cost);
  plant.blades.set(bestCandidate, slot * BLADE_STRIDE);
  return { action: build.action, kind, cost, slot, place, next: null, ...best };
}

/** The rank of the shoot's newest leaf or flower, 0 if it holds stem pieces only. */
function newestRankOf({ leaves, flowers }) {
  if (flowers.length === 0) return leaves.length === 0 ? 0 : leaves[leaves.length - 1].rank;
  const flower = flowers[flowers.length - 1];
  return (leaves.length > 0 && leaves[leaves.length - 1].seq > flower.seq ? leaves[leaves.length - 1] : flower).rank;
}

/** What a place offers now: a build, several or null. */
function offerOf(species, symbol, shoot) {
  const field = `rules.${symbol.kind}`;
  if (!Object.hasOwn(species.rules, symbol.kind)) {
    throw new SpeciesError(species.name, field, 'is missing; the plant holds a symbol of this kind');
  }
  const offer = species.rules[symbol.kind](symbol, { species, shoot: shoot.symbol, newestRank: newestRankOf(shoot) });
  if (Array.isArray(offer)) checkOptions(species, offer, field);
  else if (offer !== null) checkBuild(species, offer, field);
  return offer;
}

/** Opens a project for each build a place offers. */
function openPlace(plant, species, around, place, shoot, offer) {
  const field = `rules.${place.kind}`;
  if (!Array.isArray(offer)) {
    place.project = plan(plant, species, around, place, shoot, offer, field);
    return;
  }
  const options = offer.map((build) => plan(plant, species, around, place, shoot, build, field));
  for (let i = 0; i < options.length - 1; i++) options[i].next = options[i + 1];
  [place.project] = options;
}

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

/**
 * Opens the root project and the seed if none is, gives an unpaid one its present cost, and starts the projects of
 * every idle place that offers some. Until the string or the species changes, the other places refuse: a leaf or
 * flower that only ends or goes changes nothing a rule sees, as they end from the oldest on.
 * @param {Plant} plant changed in place
 * @param {Species} species
 * @param {Surroundings} around its `own` filled with the plant's blades
 */
export function startProjects(plant, species, around) {
  startRoot(plant, species);
  startSeed(plant, species);
  const { index } = plant;
  if (index.refusedBy === species) return;
  const { idle } = index;
  let waiting = 0;
  for (let i = 0; i < idle.length; i++) {
    const { symbol, shoot } = idle[i];
    const offer = offerOf(species, symbol, shoot);
    if (offer === null) {
      idle[waiting++] = idle[i];
      continue;
    }
    openPlace(plant, species, around, symbol, shoot, offer);
    addPlace(index, symbol);
  }
  idle.length = waiting;
  index.refusedBy = species;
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
  if (values[o + PAID] === 0) values[o + SIZE] = project.cost = costOf(species, project.organ);
}

/** Offers the flowers places could build. Returns whether any is worth paying. */
function offerFlowers({ blades, values, index: { flowerProjects } }, species, around, prices) {
  const { income } = species.organs.leaf.flows;
  let worthy = false;
  for (const project of flowerProjects) {
    const flower = flowerOf(species);
    const { slot, organ: { size } } = project;
    const o = slot * VALUE_STRIDE;
    reprice(values, species, project);
    const taken = takenLight(around, blades, slot * BLADE_STRIDE);
    const offer = addOffer(values, slot, project, species.phyllochron_s);
    const worth = flowerWorth(presentValues(prices, offer.left / offer.rate), flower, size, income * taken);
    offer.ratio = projectReturn(worth, offer.left, prices.energy.value);
    values[o + RATIO] = offer.ratio;
    values[o + LIGHT] = taken;
    if (offer.ratio > 1) worthy = true;
  }
  return worthy;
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
  const { map, place } = around;
  const full = fullLeafArea(place.mmPerModelMetre);
  const { phyllochron_s: phyllochron } = species;
  const { flows, reference } = species.organs.leaf;
  const { blades, values, index: { projects, projectSlots, choices } } = plant;
  offered = 0;
  let worthy = false;
  /** @type {import('./economy.mjs').PresentValues} */
  let worth;
  let worthDelay = NaN;
  for (let i = 0; i < projectSlots.length; i++) {
    const slot = projectSlots[i];
    const offer = addOffer(values, slot, projects[i], phyllochron);
    const o = slot * VALUE_STRIDE;
    const cost = values[o + SIZE];
    const at = slot * BLADE_STRIDE;
    const delay = offer.left / offer.rate + reference.elongation_age * phyllochron;
    // Most projects are unpaid and share one delay, and the powers in the discount are slow.
    if (delay !== worthDelay) {
      worth = presentValues(prices, delay);
      worthDelay = delay;
    }
    // Most projects are not worth paying even if they shaded no leaf of the plant. That is quick to see.
    let light = caughtArea(map, blades, at, false) / full;
    offer.ratio = projectReturn(yieldWorth(worth, flows, light, cost), offer.left, prices.energy.value);
    if (offer.ratio > 1) {
      light = addedLight(around, blades, at);
      offer.ratio = projectReturn(yieldWorth(worth, flows, light, cost), offer.left, prices.energy.value);
    }
    if (offer.ratio > 1) worthy = true;
    values[o + RATIO] = offer.ratio;
    values[o + LIGHT] = light;
  }
  if (plant.flowering && offerFlowers(plant, species, around, prices)) worthy = true;
  // Their return stays 0, as takeSlot left it, so there is nothing to offer.
  if (plant.stemmed) for (const project of plant.index.stemProjects) reprice(values, species, project);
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
  if (settled) indexPlant(plant);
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
  const list = projects.map((project) => shown(project, values[project.slot * VALUE_STRIDE + LIGHT]));
  // From 0, so that nothing taken gives 0 and not -0.
  for (const project of flowerProjects) list.push(shown(project, 0 - values[project.slot * VALUE_STRIDE + LIGHT]));
  for (const project of stemProjects) list.push(shown(project, null));
  for (const own of [root, seed]) if (own !== null) list.push(shown(own, null));
  return list;
}
