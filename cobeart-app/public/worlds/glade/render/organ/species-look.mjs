// What the renderer needs of each species beside its values: the bakes it is drawn with and how high it bends in the
// wind; and loading them. Browser only but for the table.

import { SHEATH_M } from '../../engine/blade.mjs';
import { loadFlowerAssets } from './flower-assets.mjs';
import { loadLeafAssets } from './leaf-assets.mjs';
import { checkVariants } from './leaf-bake.mjs';
import { drawsFlowers } from '../../engine/species.mjs';

/**
 * @typedef {object} SpeciesLook
 * @property {string} leaf name of the leaf bake in assets/organs/
 * @property {string | null} flower that of the flower bake; null for a species without drawn flowers
 * @property {number} bendHeight model m: up to here the plants bend with their lean in the wind, above it they are
 *   straight. The same for every organ, or joints open
 */

/**
 * The grass bends along the sheath of a full-size leaf. The stock bends up to the height its tallest stems reach (the
 * flowers of a grown plant stand at 0.14 to 0.27 m), so that they bend along their whole length instead of folding over
 * at the ground.
 * @type {Readonly<Record<import('../../species/index.mjs').SpeciesName, Readonly<SpeciesLook>>>}
 */
export const SPECIES_LOOK = Object.freeze({
  grass: Object.freeze({ leaf: 'grass_leaf', flower: null, bendHeight: SHEATH_M }),
  stock: Object.freeze({ leaf: 'stock_leaf', flower: 'stock_flower', bendHeight: 0.25 }),
});

/**
 * @typedef {object} SpeciesAssets
 * @property {import('./leaf-assets.mjs').LeafAssets} leaf
 * @property {import('./flower-assets.mjs').FlowerAssets | null} flower
 * @property {number} bendHeight as in SpeciesLook
 * @property {boolean} hasStems
 */

/**
 * Loads what a species is drawn with and checks that its leaves pick from the variants of its textures.
 * @param {URL} base the assets/organs/ folder, with a trailing slash
 * @param {import('../../engine/species.mjs').Species} species
 * @returns {Promise<SpeciesAssets>}
 */
export async function loadSpeciesAssets(base, species) {
  const { name, organs } = species;
  const look = SPECIES_LOOK[name];
  if (look === undefined) {
    throw new Error(`species ${name} has no entry in SPECIES_LOOK of render/organ/species-look.mjs; add its bakes ` +
      'there');
  }
  const drawn = drawsFlowers(species);
  if (drawn && look.flower === null) {
    throw new Error(`species ${name} has flowers but no flower bake; name one in SPECIES_LOOK of ` +
      'render/organ/species-look.mjs');
  }
  const [leaf, flower] = await Promise.all([
    loadLeafAssets(base, look.leaf), drawn ? loadFlowerAssets(base, look.flower) : null,
  ]);
  checkVariants(organs.leaf.variants, leaf.textures.variants);
  return { leaf, flower, bendHeight: look.bendHeight, hasStems: organs.stem !== undefined };
}
