// Turns any species of growth/ into one slider per given number, and dotted values back into a species. Pure module.

import { SpeciesError, changeSpecies } from './species.mjs';

/** @typedef {import('./species.mjs').Species} Species */

/** Times the start value that a slider reaches. */
const RANGE_FACTOR = 4;
/** The least that a slider of a whole number reaches, and that of another number that starts at 0. */
const LEAST_WHOLE_REACH = 10;
const ZERO_REACH = 1;
/** Decimal places that a slider's step lies below its reach. */
const STEP_PLACES = 4;

/**
 * @typedef {object} ValueControl
 * @property {string} key dotted path into the species, as `leaf.income` or `rules.branch.splay_rad.0`
 * @property {string} group the species' part
 * @property {string} name the rest of the path
 * @property {number} start
 * @property {number} min
 * @property {number} max
 * @property {number} step
 */

const numberPaths = (value, path) => (typeof value === 'number' ? [path]
  : value === null || typeof value !== 'object' ? []
    : Object.entries(value).flatMap(([key, part]) => numberPaths(part, [...path, key])));

const valueAt = (species, path) => path.reduce((value, key) => value[key], species);

/** The parts for changeSpecies that give `species` the `values`, each by its dotted key. */
function partsOf(species, values) {
  const parts = {};
  for (const [key, value] of Object.entries(values)) {
    const path = key.split('.');
    // changeSpecies replaces a value of a part whole, and under `rules` a value of an action.
    const depth = path[0] === 'rules' ? 3 : 2;
    let at = parts;
    for (const name of path.slice(0, depth - 1)) at = at[name] ??= {};
    const whole = path[depth - 1];
    if (path.length === depth) at[whole] = value;
    else {
      at[whole] ??= structuredClone(valueAt(species, path.slice(0, depth)));
      valueAt(at[whole], path.slice(depth, -1))[path.at(-1)] = value;
    }
  }
  return parts;
}

/**
 * @param {Readonly<Species>} species
 * @param {Record<string, number>} values by dotted key, as ValueControl has them
 * @returns {Readonly<Species>} with these, checked
 * @throws {SpeciesError} naming the value that is refused
 */
export const withValues = (species, values) => changeSpecies(species, partsOf(species, values));

/** @returns {SpeciesError | null} why the species refuses that value, null if it takes it */
function refusalOf(species, key, value) {
  try {
    withValues(species, { [key]: value });
    return null;
  } catch (err) {
    if (!(err instanceof SpeciesError)) throw err;
    return err;
  }
}

/**
 * A slider for every number of the species that is given to it, in the order of its parts. What it derives is refused
 * as a given value, and a whole number is one that the species refuses a half for, so no names are listed here.
 * @param {Readonly<Species>} species at its start values
 * @returns {ValueControl[]}
 */
export function valueControls(species) {
  return numberPaths(species, []).flatMap((path) => {
    const key = path.join('.');
    const start = valueAt(species, path);
    if (refusalOf(species, key, start) !== null) return [];
    const isWhole = refusalOf(species, key, Math.floor(start) + 0.5)?.needsWhole ?? false;
    const leastReach = isWhole ? LEAST_WHOLE_REACH : 0;
    const max = start === 0 ? (isWhole ? LEAST_WHOLE_REACH : ZERO_REACH)
      : Math.max(leastReach, RANGE_FACTOR * Math.abs(start));
    // Parsed and not raised to a power, which is not exact below 1: lil-gui shows as many places as the step has.
    const step = isWhole ? 1 : Number(`1e${Math.floor(Math.log10(max)) - STEP_PLACES}`);
    return [{ key, group: path[0], name: path.slice(1).join('.'), start, min: start < 0 ? -max : 0, max, step }];
  });
}
