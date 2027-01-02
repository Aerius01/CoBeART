// How the species of the new growth engine are drawn: what the engine does not know of them, the PartShape their
// records are read with, and loading their bakes. Browser only but for the table and the shape.

import { FADE_S, PIECE_GROWS_P } from '../../growth/drawing.mjs';
import { loadFlowerAssets } from './flower-assets.mjs';
import { loadLeafAssets } from './leaf-assets.mjs';
import { checkVariants } from './leaf-bake.mjs';
import { BROWNING_STEMS } from './part-layout.mjs';

/** @typedef {import('../../growth/species.mjs').Species} Species */

/**
 * @typedef {object} GrowthLook
 * @property {string} leaf name of the leaf bake in assets/organs/
 * @property {number} bakedAreaFactor the area that the leaf of that bake shows over that of a grass blade of its length,
 *   both less what their curl hides
 * @property {readonly string[]} variants of the leaf's texture, in the order of its variants.json
 * @property {string} flower name of the flower bake in assets/organs/
 * @property {number | null} flowerRadius_m of an open flower as drawn; null for that which the engine shades with
 * @property {number} colourAge P at which a flower has its end colour
 * @property {boolean} hasSheaths whether the foot of a leaf wraps its stem piece, which then shows only where it
 *   is bare
 * @property {number} stemThickness_m thin enough to be hidden by the sheaths, whose radius is 0.65 mm where they are
 *   the narrowest
 * @property {Readonly<import('./part-layout.mjs').StemColours>} stemColours
 * @property {number} bendHeight model m: up to here the plants bend with their lean in the wind, above it they are
 *   straight. The highest stem ends of lone plants stand at 0.1 m (grass) and 0.18 m (stock)
 */

/** Green up to the seed head, as in the photos of Poa annua. */
const GRASS_STEMS = Object.freeze({ ...BROWNING_STEMS, high: BROWNING_STEMS.low, stalksRipen: true });

/** @type {Readonly<GrowthLook>} */
const GRASS_LOOK = Object.freeze({
  leaf: 'grass_leaf',
  bakedAreaFactor: 1,
  variants: Object.freeze(['pointed', 'split_tip', 'frayed', 'torn']),
  flower: 'grass_ear',
  // The outline of the whole seed head; the engine counts only its solid part (GR42, GR43).
  flowerRadius_m: 0.031,
  colourAge: 300,
  hasSheaths: true,
  stemThickness_m: 0.0011,
  stemColours: GRASS_STEMS,
  bendHeight: 0.1,
});

/** By the name of the species. @type {Readonly<Record<string, Readonly<GrowthLook>>>} */
export const GROWTH_LOOK = Object.freeze({
  grass: GRASS_LOOK,
  'grass tuft': GRASS_LOOK,
  stock: Object.freeze({
    leaf: 'stock_leaf',
    // Of the leaf that dev/organ/bake_stock_leaf.py draws, 14 mm wide at 80 mm length (GF39).
    bakedAreaFactor: 3.34,
    variants: Object.freeze(['few_teeth', 'toothed', 'bitten']),
    flower: 'stock_flower',
    flowerRadius_m: null,
    colourAge: 120,
    hasSheaths: false,
    stemThickness_m: 0.0015,
    stemColours: BROWNING_STEMS,
    bendHeight: 0.25,
  }),
});

/**
 * @param {Readonly<Species>} species one of growth/species/, its values changed or not
 * @returns {Readonly<GrowthLook & {flowerRadius_m: number}>} its look, with the radius its flowers are drawn with; the
 *   `look` that growth/drawing.mjs takes
 */
export function growthLook({ name, flower }) {
  if (!Object.hasOwn(GROWTH_LOOK, name)) {
    throw new Error(`species ${name} has no entry in GROWTH_LOOK of render/organ/growth-look.mjs; add its bakes there`);
  }
  const look = GROWTH_LOOK[name];
  return Object.freeze({ ...look, flowerRadius_m: look.flowerRadius_m ?? flower.radius_m });
}

/**
 * @param {Readonly<Species>} species
 * @returns {import('./part-layout.mjs').PartShape} what the renderer needs to read the records of its plants; work it
 *   out anew when a value of the species has changed
 */
export function growthShape(species) {
  const { leaf, flower, pace } = species;
  const { bakedAreaFactor, flowerRadius_m: radius, colourAge, stemColours } = growthLook(species);
  return {
    elongationAge: PIECE_GROWS_P,
    openingAge: flower.opening_age,
    radius,
    // All parts fade alike.
    stemFadeRate: 1,
    flowerFadeRate: 1,
    wiltAge: pace.wilt_water_s / pace.build_s,
    flowerFadeAge: FADE_S / pace.build_s,
    colourAge,
    // So the drawn area of a leaf is the one the engine counts.
    bladeWidth: leaf.area_factor / bakedAreaFactor,
    stemColours,
  };
}

/**
 * Loads what a species is drawn with, for createPlantRenderer.
 * @param {URL} base the assets/organs/ folder, with a trailing slash
 * @param {Readonly<Species>} species
 * @returns {Promise<import('./species-look.mjs').SpeciesAssets>}
 */
export async function loadGrowthAssets(base, species) {
  const look = growthLook(species);
  const [leaf, flower] = await Promise.all([loadLeafAssets(base, look.leaf), loadFlowerAssets(base, look.flower)]);
  checkVariants(look.variants, leaf.textures.variants);
  return { leaf, flower, bendHeight: look.bendHeight, hasStems: true };
}
