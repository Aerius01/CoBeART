// What a plant could build next and where (GM12, GF25): the placements each idle place draws, the best of which it
// keeps open as its options, until one is paid (projects.mjs) or the place is lost (losses.mjs).
// Pure module apart from the plant it changes.

import { nextFloat } from '../sim/rng.mjs';
import { BLADE_STRIDE } from './light.mjs';
import { addPlace, indexOrgans } from './plant-index.mjs';
import { addedLight, placeOption } from './plant-light.mjs';
import { startRoot } from './roots.mjs';
import { startSeed } from './seeds.mjs';
import { takeSlot } from './slots.mjs';
import { longestSheath } from './string.mjs';
import {
  ENGINE_KINDS, SpeciesError, checkBuild, checkEndsShoot, checkOptions, checkSymbols, isOrgan, priceOf,
} from './species.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./species.mjs').SpeciesSymbol} SpeciesSymbol */
/** @typedef {import('./species.mjs').Project} Project */
/** @typedef {import('./species.mjs').ShootSymbol} ShootSymbol */
/** @typedef {import('./plant.mjs').Plant} Plant */
/** @typedef {import('./plant.mjs').Surroundings} Surroundings */

/**
 * One possible placement of what an option builds, as its Project will keep it, the light by which placements of one
 * option are compared (addedLight of the leaf or flower it serves), the blade that organ has there once it is kept and,
 * for a stem piece, the action of the build of that organ.
 * @typedef {Pick<Project, 'symbols' | 'shoot' | 'builds' | 'serves' | 'enclosing_m'> &
 *   {light: number, blade: Int32Array | null, builtFor: string | null}} Placement
 */

/** Scratch: the blade of the placement in hand, handed to its option if that is kept. */
let candidate = new Int32Array(BLADE_STRIDE);

/**
 * @param {Plant} plant
 * @returns {() => number} draws from the plant's own random stream, advancing it
 */
export const drawFrom = (plant) => () => nextFloat(plant.rng, plant.rng);

/**
 * An option in the making: the place on the drawn stem piece, by its position there, and the action of the build it is
 * for, -1 and empty without a look ahead; the kind of organ its first placement made, and the best placement so far,
 * null while none was kept.
 * @typedef {{position: number, tip: string, action: string, kind: Project['kind'] | null,
 *   best: Placement | null}} Draft
 */

/** The draft for a build of a place of kind `tip`, which is added if it is new. A few at most, so that no map pays. */
function draftOf(drafts, position, tip, action) {
  for (let i = 0; i < drafts.length; i++) {
    const draft = drafts[i];
    if (draft.position === position && draft.tip === tip && draft.action === action) return draft;
  }
  const draft = { position, tip, action, kind: null, best: null };
  drafts.push(draft);
  return draft;
}

/** Fills in the light of `option` and keeps in `draft` the better by light of it and what is there. */
function keepBetter(species, around, place, draft, option) {
  const { best } = draft;
  placeOption(species, around, place, option, candidate, 0);
  option.light = addedLight(around, candidate, 0, best?.light);
  if (best !== null && option.light <= best.light) return;
  option.blade = candidate;
  candidate = best === null ? new Int32Array(BLADE_STRIDE) : best.blade;
  draft.best = option;
}

const ORGAN_NAMES = { L: 'a leaf', F: 'a flower', T: 'a stem piece' };

/**
 * One placement a build draws, its symbols checked. `name` says for an error what produced them. An organ of
 * another kind than the first one of `draft` is refused: placements of different kinds cannot be compared, and a flower
 * beside a leaf would never be offered.
 */
function drawPlacement(species, build, draw, name, draft) {
  const symbols = build.produce(draw);
  checkSymbols(species, symbols, name);
  const organ = symbols.find(isOrgan);
  draft.kind ??= organ.kind;
  if (draft.kind !== organ.kind) {
    throw new SpeciesError(species.name, name, `makes ${ORGAN_NAMES[draft.kind]} and ${ORGAN_NAMES[organ.kind]} in ` +
      'different placements; give each kind a build of its own');
  }
  return { symbols, side: symbols.find((s) => s.kind === 'S'), organ };
}

/** The places that `symbols`, which build a stem piece, put onto that piece. */
function placesBehind(symbols, organ) {
  const behind = symbols.slice(symbols.indexOf(organ) + 1);
  const end = behind.findIndex(({ kind }) => kind === ']');
  return (end < 0 ? behind : behind.slice(0, end)).filter(({ kind }) => !ENGINE_KINDS.includes(kind));
}

/**
 * Looks one organ ahead from a drawn stem piece: asks the places it brings what they would offer on it, draws
 * placements of every leaf and flower among that, and keeps in `drafts` the better one of each build of each place.
 * Further pieces do not count.
 * @param {Species} species
 * @param {Surroundings} around its `own` filled with the plant's blades
 * @param {SpeciesSymbol} place that would build the piece
 * @param {() => number} draw
 * @param {Draft[]} drafts one for each place on the piece and build, changed in place
 * @param {ReturnType<typeof drawPlacement>} drawn the placement of the piece
 * @param {ShootSymbol} on the shoot of the piece
 * @param {number} newestRank of the leaves and flowers of that shoot; 0 for a new one
 */
function lookAhead(species, around, place, draw, drafts, drawn, on, newestRank) {
  const { symbols, organ: produced } = drawn;
  // As if it stood already, full grown.
  const builds = { ...produced, birth: -Infinity, below: place.below, shoot: on };
  for (const [position, tip] of placesBehind(symbols, produced).entries()) {
    const offer = offerOf(species, tip, on, newestRank);
    if (offer === null) continue;
    for (const build of Array.isArray(offer) ? offer : [offer]) {
      const name = `rules.${tip.kind} (${build.action})`;
      // The same place and build on every placement of the piece.
      const draft = draftOf(drafts, position, tip.kind, build.action);
      for (let k = 0; k < species.decisions.candidates; k++) {
        const { side, organ } = drawPlacement(species, build, draw, name, draft);
        if (organ.kind === 'T') break;
        const option = {
          symbols, shoot: side ?? on, builds, serves: organ, enclosing_m: 0, light: 0, blade: null,
          builtFor: build.action,
        };
        keepBetter(species, around, place, draft, option);
      }
    }
  }
}

/**
 * Opens the options of a place for `build`. Each keeps the best of the placements it compares (GM12), the leaf or
 * flower that catches the most light beyond what it takes from the plant's own leaves. A stem piece is judged by the
 * leaf or flower that could grow on it, and gives an option for each build of each of its places that could make one
 * (GF21), so none if none can.
 * @returns {Project[]}
 */
function plan(plant, species, around, place, shoot, build, field) {
  /** Of the build itself: its only option, or the stem piece of all of them. @type {Draft} */
  const own = { position: -1, tip: '', action: '', kind: null, best: null };
  /** @type {Draft[]} */
  const drafts = [own];
  // Made once, not per candidate: joining strings takes memory.
  const name = `${field} (${build.action})`;
  const draw = drawFrom(plant);
  let lengthensShoot = false;
  for (let k = 0; k < species.decisions.candidates; k++) {
    const drawn = drawPlacement(species, build, draw, name, own);
    const { symbols, side, organ } = drawn;
    const on = side ?? shoot.symbol;
    if (organ.kind === 'T') {
      lengthensShoot ||= side === undefined;
      lookAhead(species, around, place, draw, drafts, drawn, on, side ? 0 : newestRankOf(shoot));
      continue;
    }
    const enclosing_m = side || organ.kind === 'F' ? 0 :
      longestSheath(shoot.leaves, shoot.leaves.length, place.below);
    const option = {
      symbols, shoot: on, builds: organ, serves: organ, enclosing_m, light: 0, blade: null, builtFor: null,
    };
    keepBetter(species, around, place, own, option);
  }
  if (lengthensShoot) checkEndsShoot(species, plant.symbols, place, name);
  return drafts.filter(({ best }) => best !== null).map(({ best }) => openOption(plant, species, place, build, best));
}

/** @returns {Project} that keeps `chosen`, in a slot of its own */
function openOption(plant, species, place, { action }, chosen) {
  const { symbols, shoot, builds, serves, enclosing_m, blade, builtFor } = chosen;
  const { kind } = builds;
  if ((kind === 'T' && !plant.stemmed) || (kind === 'F' && !plant.flowering)) {
    plant[kind === 'T' ? 'stemmed' : 'flowering'] = true;
    // Its index knows nothing of such organs yet.
    indexOrgans(plant);
  }
  const cost = priceOf(species, builds);
  const slot = takeSlot(plant, cost);
  plant.blades.set(blade, slot * BLADE_STRIDE);
  return {
    action: builtFor === null ? action : `${action} for ${builtFor}`,
    kind, cost, slot, place, next: null, symbols, shoot, builds, serves, enclosing_m,
  };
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

/**
 * Opens the root project and the seed if none is, gives an unpaid one its present cost, and starts the projects of
 * every idle place that offers some. The other places refuse until the string or the species changes, or until a leaf
 * or flower goes where that can lower the newest rank a rule sees (removeFaded of losses.mjs).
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
