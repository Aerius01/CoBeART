// What a plant could build next and where (GM12, GF25): the placements each idle place draws, the best of which it
// keeps open as its options, until one is paid (projects.mjs) or the place is lost (losses.mjs).
// Pure module apart from the plant it changes.

import { nextFloat } from '../sim/rng.mjs';
import { BLADE_STRIDE } from './light.mjs';
import { addPlace, indexOrgans } from './plant-index.mjs';
import { addedLight, placeOption, takenLight } from './plant-light.mjs';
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
 * option are compared (what a leaf adds, or minus what a flower takes) and, for a stem piece, the action of the build
 * of its organ.
 * @typedef {Pick<Project, 'symbols' | 'shoot' | 'organ' | 'enclosing_m' | 'piece'> &
 *   {light: number, builtFor: string | null}} Placement
 */

/** Scratch: the blade of the placement in hand. */
const candidate = new Int32Array(BLADE_STRIDE);

/**
 * @param {Plant} plant
 * @returns {() => number} draws from the plant's own random stream, advancing it
 */
export const drawFrom = (plant) => () => nextFloat(plant.rng, plant.rng);

/** Fills in the light of `option` and keeps in `best` under `key` the better by light of it and what is there. */
function keepBetter(species, around, place, best, key, option) {
  placeOption(species, around, place, option, candidate, 0);
  option.light = option.organ.kind === 'L' ? addedLight(around, candidate, 0) : -takenLight(around, candidate, 0);
  if (!best.has(key) || option.light > best.get(key).light) best.set(key, option);
}

const ORGAN_NAMES = { L: 'a leaf', F: 'a flower', T: 'a stem piece' };

/**
 * One placement a build draws, its symbols checked. `name` says for an error what produced them. `kinds` holds under
 * `key` the kind of organ the build made first. Another one is refused: placements of different kinds cannot be
 * compared, and a flower beside a leaf would never be offered.
 */
function drawPlacement(species, build, draw, name, kinds, key) {
  const symbols = build.produce(draw);
  checkSymbols(species, symbols, name);
  const organ = symbols.find(isOrgan);
  const first = kinds.get(key);
  if (first === undefined) {
    kinds.set(key, organ.kind);
  } else if (first !== organ.kind) {
    throw new SpeciesError(species.name, name, `makes ${ORGAN_NAMES[first]} and ${ORGAN_NAMES[organ.kind]} in ` +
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
 * placements of every leaf and flower among that, and keeps in `best` the better one of each build of each place.
 * Further pieces do not count.
 * @param {Species} species
 * @param {Surroundings} around its `own` filled with the plant's blades
 * @param {SpeciesSymbol} place that would build the piece
 * @param {() => number} draw
 * @param {Map<string, Placement>} best by place on the piece and build, changed in place
 * @param {Map<string, Project['kind']>} kinds that each of those builds makes, by the same keys, changed in place
 * @param {ReturnType<typeof drawPlacement>} drawn the placement of the piece
 * @param {ShootSymbol} on the shoot of the piece
 * @param {number} newestRank of the leaves and flowers of that shoot; 0 for a new one
 */
function lookAhead(species, around, place, draw, best, kinds, drawn, on, newestRank) {
  const { symbols, organ: produced } = drawn;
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
        const { side, organ } = drawPlacement(species, build, draw, name, kinds, key);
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
  /** @type {Map<string, Project['kind']>} */
  const kinds = new Map();
  // Made once, not per candidate: joining strings takes memory.
  const name = `${field} (${build.action})`;
  const draw = drawFrom(plant);
  let lengthensShoot = false;
  for (let k = 0; k < species.decisions.candidates; k++) {
    const drawn = drawPlacement(species, build, draw, name, kinds, '');
    const { symbols, side, organ } = drawn;
    const on = side ?? shoot.symbol;
    if (organ.kind === 'T') {
      lengthensShoot ||= side === undefined;
      lookAhead(species, around, place, draw, best, kinds, drawn, on, side ? 0 : newestRankOf(shoot));
      continue;
    }
    const enclosing_m = side || organ.kind === 'F' ? 0 :
      longestSheath(shoot.leaves, shoot.leaves.length, place.below);
    const option = { symbols, shoot: on, organ, enclosing_m, piece: null, light: 0, builtFor: null };
    // All placements of a build make the same kind: one option.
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
  const cost = priceOf(species, piece ?? organ);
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
