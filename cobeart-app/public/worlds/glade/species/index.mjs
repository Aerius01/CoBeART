// The species of the glade, the one list for the world, the plant page and the step bench. Pure module: no DOM, no
// WebGL.

import { GRASS_RATES, GRASS_VALUES, createGrass, grassDefaults } from './grass.mjs';
import { STOCK_RATES, STOCK_VALUES, createStock, stockDefaults } from './stock.mjs';

/**
 * @typedef {object} SpeciesEntry
 * @property {readonly Readonly<import('./values.mjs').ValueSpec>[]} values its values with slider metadata
 * @property {() => Record<string, number>} defaults every value at its default
 * @property {Readonly<Record<'walking' | 'standing', Readonly<Record<string, number>>>>} rates what differs by preset
 * @property {(values: Record<string, number>) => import('../engine/species.mjs').Species} create throws SpeciesError
 *   for a value it rejects
 */

/** @typedef {'grass' | 'stock'} SpeciesName */

/** @type {Readonly<Record<SpeciesName, Readonly<SpeciesEntry>>>} */
export const SPECIES = Object.freeze({
  grass: Object.freeze({ values: GRASS_VALUES, defaults: grassDefaults, rates: GRASS_RATES, create: createGrass }),
  stock: Object.freeze({ values: STOCK_VALUES, defaults: stockDefaults, rates: STOCK_RATES, create: createStock }),
});

/** The names in a fixed order, by which a plant's `kind` counts. @type {readonly SpeciesName[]} */
export const SPECIES_NAMES = Object.freeze(/** @type {SpeciesName[]} */ (Object.keys(SPECIES)));

/** The `kind` of the plants of each species. @type {Readonly<Record<SpeciesName, number>>} */
export const KINDS = Object.freeze(/** @type {Record<SpeciesName, number>} */ (
  Object.fromEntries(SPECIES_NAMES.map((name, kind) => [name, kind]))));

/** @typedef {Readonly<Record<SpeciesName, Readonly<Record<string, number>>>>} SpeciesValues such as the params */

/**
 * Every species built from its values, in the order of SPECIES_NAMES: the species list of the simulation and the
 * renderer.
 * @param {SpeciesValues} values
 * @returns {readonly import('../engine/species.mjs').Species[]}
 */
export const createSpeciesList = (values) => SPECIES_NAMES.map((name) => SPECIES[name].create(values[name]));

/**
 * The species list for `next`, with a new object only for a species whose values are another object than in `values`:
 * a plant that rests decides anew when its species is replaced.
 * @param {readonly import('../engine/species.mjs').Species[]} speciesList built from `values`
 * @param {SpeciesValues} values
 * @param {SpeciesValues} next
 * @returns {readonly import('../engine/species.mjs').Species[]}
 */
export const updatedSpeciesList = (speciesList, values, next) => SPECIES_NAMES.map((name, kind) =>
  (next[name] === values[name] ? speciesList[kind] : SPECIES[name].create(next[name])));
