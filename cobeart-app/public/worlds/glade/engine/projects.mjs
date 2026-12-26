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
import { createStand, placesOn, standOn } from './stems.mjs';
import { longestSheath } from './string.mjs';
import {
  ENGINE_KINDS, SpeciesError, checkBuild, checkEndsShoot, checkOptions, checkSymbols, flowerOf, isOrgan, stemOf,
} from './species.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./species.mjs').SpeciesSymbol} SpeciesSymbol */
/** @typedef {import('./species.mjs').Build} Build */
/** @typedef {import('./species.mjs').Project} Project */
/** @typedef {import('./species.mjs').ShootSymbol} ShootSymbol */
/** @typedef {import('./species.mjs').Stem} Stem */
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

/**
 * One possible placement of what an option builds, as its Project will keep it, the light by which placements of one
 * option are compared (what a leaf adds, or minus what a flower takes) and, for a stem piece, the action of the build
 * of its organ.
 * @typedef {Pick<Project, 'symbols' | 'shoot' | 'organ' | 'enclosing_m' | 'piece'> &
 *   {light: number, builtFor: string | null}} Placement
 */

// Scratch, which carries nothing from one call to the next.
const candidate = new Int32Array(BLADE_STRIDE);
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

/**
 * Writes the blade of an option of `place`: of the leaf or flower it builds, or of the one its stem piece is for.
 * @param {Species} species
 * @param {Pick<Surroundings, 'map' | 'place'>} around
 * @param {SpeciesSymbol} place
 * @param {Pick<Project, 'shoot' | 'organ' | 'enclosing_m' | 'piece'>} option
 * @param {import('./light.mjs').Blades} blades
 * @param {number} at
 */
export function placeOption(species, around, place, { shoot, organ, enclosing_m, piece }, blades, at) {
  placeGrown(species, around, shoot, piece ?? place.below, organ, enclosing_m, blades, at);
}

/** What an organ costs that a place could build. */
function costOf(species, { kind, size }) {
  if (kind === 'L') return size;
  return (kind === 'F' ? flowerOf(species) : stemOf(species)).cost * size;
}

/** Fills in the light of `option` and keeps in `best` under `key` the better by light of it and what is there. */
function keepBetter(species, around, place, best, key, option) {
  placeOption(species, around, place, option, candidate, 0);
  option.light = option.organ.kind === 'L' ? addedLight(around, candidate, 0) : -takenLight(around, candidate, 0);
  if (!best.has(key) || option.light > best.get(key).light) best.set(key, option);
}

/** One placement a build draws, its symbols checked. `name` says for an error what produced them. */
function drawPlacement(species, build, draw, name) {
  const symbols = build.produce(draw);
  checkSymbols(species, symbols, name);
  return { symbols, side: symbols.find((s) => s.kind === 'S'), organ: symbols.find(isOrgan) };
}

/** The places that `symbols`, which build a stem piece, put onto that piece. */
function placesBehind(symbols, organ) {
  const behind = symbols.slice(symbols.indexOf(organ) + 1);
  const end = behind.findIndex(({ kind }) => kind === ']');
  return (end < 0 ? behind : behind.slice(0, end)).filter(({ kind }) => !ENGINE_KINDS.includes(kind));
}

/**
 * Looks one organ ahead from a drawn stem piece: asks the places it brings what they would offer on it, draws
 * placements of every leaf and flower among that, and keeps in `best` the better one of each build of each place.
 * Further pieces do not count.
 * @param {Map<string, Placement>} best changed in place
 * @param {ReturnType<typeof drawPlacement>} drawn
 * @param {ShootSymbol} on the shoot of the piece
 * @param {number} newestRank of that shoot
 */
function lookAhead(species, around, place, draw, best, { symbols, organ: produced }, on, newestRank) {
  // As if it stood already, full grown.
  const piece = { ...produced, birth: -Infinity, below: place.below, shoot: on };
  for (const [position, tip] of placesBehind(symbols, produced).entries()) {
    const offer = offerOf(species, tip, on, newestRank);
    if (offer === null) continue;
    for (const build of Array.isArray(offer) ? offer : [offer]) {
      const name = `rules.${tip.kind} (${build.action})`;
      // The same place and build on every placement of the piece.
      const key = JSON.stringify([position, tip.kind, build.action]);
      for (let k = 0; k < species.decisions.candidates; k++) {
        const { side, organ } = drawPlacement(species, build, draw, name);
        if (organ.kind === 'T') break;
        const option = {
          symbols, shoot: side ?? on, organ, enclosing_m: 0, piece, light: 0, builtFor: build.action,
        };
        keepBetter(species, around, place, best, key, option);
      }
    }
  }
}

/**
 * Opens the options of a place for `build`. Each keeps the best of the placements it compares (GM12): the leaf that
 * adds the most light, the flower that takes the least. A stem piece is judged by the leaf or flower that could grow
 * on it, and gives an option for each build of each of its places that could make one (GF21), so none if none can.
 * @returns {Project[]}
 */
function plan(plant, species, around, place, shoot, build, field) {
  /** @type {Map<string, Placement>} */
  const best = new Map();
  // Made once, not per candidate: joining strings takes memory.
  const name = `${field} (${build.action})`;
  const draw = drawFrom(plant);
  let lengthensShoot = false;
  for (let k = 0; k < species.decisions.candidates; k++) {
    const drawn = drawPlacement(species, build, draw, name);
    const { symbols, side, organ } = drawn;
    const on = side ?? shoot.symbol;
    if (organ.kind === 'T') {
      lengthensShoot ||= side === undefined;
      lookAhead(species, around, place, draw, best, drawn, on, side ? 0 : newestRankOf(shoot));
      continue;
    }
    const enclosing_m = side || organ.kind === 'F' ? 0 :
      longestSheath(shoot.leaves, shoot.leaves.length, place.below);
    const option = { symbols, shoot: on, organ, enclosing_m, piece: null, light: 0, builtFor: null };
    // All placements of a leaf or flower build make the same kind: one option.
    keepBetter(species, around, place, best, '', option);
  }
  if (lengthensShoot) checkEndsShoot(species, plant.symbols, place, name);
  return Array.from(best.values(), (chosen) => openOption(plant, species, around, place, build, chosen));
}

/** @returns {Project} that keeps `chosen`, in a slot of its own */
function openOption(plant, species, around, place, { action }, chosen) {
  const { symbols, shoot, organ, enclosing_m, piece, builtFor } = chosen;
  if (piece !== null) {
    plant.stemmed = true;
  } else if (organ.kind === 'F' && !plant.flowering) {
    plant.flowering = true;
    // Its index knows nothing of flowers yet.
    indexOrgans(plant);
  }
  const cost = costOf(species, piece ?? organ);
  const slot = takeSlot(plant, cost);
  const project = {
    action: piece === null ? action : `${action} for ${builtFor}`,
    kind: piece === null ? organ.kind : 'T', cost, slot, place, next: null, symbols, shoot, organ, enclosing_m, piece,
  };
  placeOption(species, around, place, project, plant.blades, slot * BLADE_STRIDE);
  return project;
}

/** The rank of the shoot's newest leaf or flower, 0 if it holds stem pieces only. */
function newestRankOf({ leaves, flowers }) {
  if (flowers.length === 0) return leaves.length === 0 ? 0 : leaves[leaves.length - 1].rank;
  const flower = flowers[flowers.length - 1];
  return (leaves.length > 0 && leaves[leaves.length - 1].seq > flower.seq ? leaves[leaves.length - 1] : flower).rank;
}

/** What a place on `shoot` offers now: a build, several or null. */
function offerOf(species, symbol, shoot, newestRank) {
  const field = `rules.${symbol.kind}`;
  if (!Object.hasOwn(species.rules, symbol.kind)) {
    throw new SpeciesError(species.name, field, 'is missing; the plant holds a symbol of this kind');
  }
  const offer = species.rules[symbol.kind](symbol, { species, shoot, newestRank });
  if (Array.isArray(offer)) checkOptions(species, offer, field);
  else if (offer !== null) checkBuild(species, offer, field);
  return offer;
}

/** Opens the options of each build a place offers. Returns whether there are any. */
function openPlace(plant, species, around, place, shoot, offer) {
  const field = `rules.${place.kind}`;
  const options = Array.isArray(offer) ?
    offer.flatMap((build) => plan(plant, species, around, place, shoot, build, field)) :
    plan(plant, species, around, place, shoot, offer, field);
  if (options.length === 0) return false;
  for (let i = 0; i < options.length - 1; i++) options[i].next = options[i + 1];
  [place.project] = options;
  return true;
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
    const offer = offerOf(species, symbol, shoot.symbol, newestRankOf(shoot));
    if (offer === null || !openPlace(plant, species, around, symbol, shoot, offer)) {
      idle[waiting++] = idle[i];
      continue;
    }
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
  if (values[o + PAID] === 0) values[o + SIZE] = project.cost = costOf(species, project.piece ?? project.organ);
}

/**
 * The return of a leaf whose blade lies in `slot`, and into its values the light it would add.
 * @param {import('./economy.mjs').PresentValues} worth from the moment the leaf starts to yield
 * @param {number} size of the leaf
 * @param {number} burden present value of what it needs beside itself: the upkeep of a stem piece built for it
 * @param {number} left energy still to pay for all of it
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

/** The same of a flower, whose light is what it would take. `worth` is that from the moment it is built. */
function flowerReturn({ blades, values }, species, around, slot, worth, size, burden, left, energyValue) {
  const taken = takenLight(around, blades, slot * BLADE_STRIDE);
  values[slot * VALUE_STRIDE + LIGHT] = taken;
  const lost = species.organs.leaf.flows.income * taken;
  return projectReturn(flowerWorth(worth, flowerOf(species), size, lost) - burden, left, energyValue);
}

/** Offers the flowers places could build. Returns whether any is worth paying. */
function offerFlowers(plant, species, around, prices) {
  const { values } = plant;
  let worthy = false;
  for (const project of plant.index.flowerProjects) {
    const { slot, organ: { size } } = project;
    reprice(values, species, project);
    const offer = addOffer(values, slot, project, species.phyllochron_s);
    offer.ratio = flowerReturn(plant, species, around, slot, presentValues(prices, offer.left / offer.rate), size, 0,
      offer.left, prices.energy.value);
    values[slot * VALUE_STRIDE + RATIO] = offer.ratio;
    if (offer.ratio > 1) worthy = true;
  }
  return worthy;
}

/** Seconds a leaf grows until it yields in full. */
const leafGrowth = ({ phyllochron_s: phyllochron, organs: { leaf } }) => leaf.reference.elongation_age * phyllochron;

/**
 * Offers the stem pieces places could build (GF21). One is worth the leaf or flower it is for, which can be paid once
 * the piece is, less its upkeep, and is held against what is left to pay for both. Returns whether any is worth paying.
 */
function offerStems(plant, species, around, prices) {
  const { values } = plant;
  const { phyllochron_s: phyllochron } = species;
  const energyValue = prices.energy.value;
  let worthy = false;
  for (const project of plant.index.stemProjects) {
    const { slot, organ, piece } = project;
    reprice(values, species, project);
    const offer = addOffer(values, slot, project, phyllochron);
    const built = offer.left / offer.rate;
    const burden = presentValues(prices, built).perEnergy * stemOf(species).upkeep * piece.size;
    const left = offer.left + costOf(species, organ);
    const paid = built + phyllochron;
    offer.ratio = organ.kind === 'L' ?
      leafReturn(plant, species, around, slot, presentValues(prices, paid + leafGrowth(species)), organ.size, burden,
        left, energyValue) :
      flowerReturn(plant, species, around, slot, presentValues(prices, paid), organ.size, burden, left, energyValue);
    values[slot * VALUE_STRIDE + RATIO] = offer.ratio;
    if (offer.ratio > 1) worthy = true;
  }
  return worthy;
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
      const left = values[o + SIZE] - values[o + PAID] + (option.piece === null ? 0 : costOf(species, option.organ));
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
  const { values, index: { projects, projectSlots, choices } } = plant;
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
  if (plant.flowering && offerFlowers(plant, species, around, prices)) worthy = true;
  if (plant.stemmed && offerStems(plant, species, around, prices)) worthy = true;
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
  const list = [];
  for (const project of [...projects, ...flowerProjects, ...stemProjects]) {
    const light = values[project.slot * VALUE_STRIDE + LIGHT];
    // From 0, so that nothing taken gives 0 and not -0.
    list.push(shown(project, project.organ.kind === 'L' ? light : 0 - light));
  }
  for (const own of [root, seed]) if (own !== null) list.push(shown(own, null));
  return list;
}
