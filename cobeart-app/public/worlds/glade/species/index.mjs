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
