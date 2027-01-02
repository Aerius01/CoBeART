// Consumer side of the single-flower bakes (../../dev/organ/bake_stock_flower.py and bake_grass_ear.py): their checks
// and the parameters the flower shader needs. Pure module: no DOM, no WebGL.

import { checkBlocks } from '../vat.mjs';
import { CALYX_DEPTH, UNFOLDS } from './part-layout.mjs';

/** @typedef {import('../vat.mjs').Vat} Vat */

export const FLOWER_SPECIES_VERSION = 1;

/** Every block the renderer reads: [domain, timing, components, storage]. */
export const FLOWER_BLOCKS = Object.freeze({
  position: ['vertex', 'stage', 3, 'f16'],
  normal: ['vertex', 'stage', 3, 'oct16'],
  part: ['vertex', 'static', 1, 'u32'],
  uv: ['vertex', 'static', 2, 'f32'],
});

/** The stage time of a wilted flower. */
const WILTED_TIME = 2;
const TIME_TOLERANCE = 1e-9;
/** How a flower can be coloured, and what a bake that does not say gets. */
const COLOURINGS = Object.freeze(['petals', 'seed_head']);
const DEFAULT_COLOURING = 'petals';
const REBAKE = 'regenerate assets/organs with dev/organ/bake_stock_flower.py or bake_grass_ear.py';

/**
 * @typedef {object} FlowerParams
 * @property {number} openingStages index of the stage of the open flower: stage k shows it k / openingStages of its
 *   opening age after birth. The wilted stage follows
 * @property {'petals' | 'seed_head'} colouring 'petals': part 1 takes its colours from the masks of petal.png, at `uv`.
 *   'seed_head': thin solid parts without an image, green that ripens to straw; `uv` holds half their thickness in
 *   flower radii and the share of their length
 */

/**
 * Throws an Error naming the field unless `vat` is the flower bake `species` of version 1 with every block and the
 * stages the shader looks up.
 * @param {Vat} vat
 * @param {string} species species name of the bake, such as 'stock_flower'
 */
export function checkFlowerVat(vat, species) {
  if (vat.species !== species || vat.speciesVersion !== FLOWER_SPECIES_VERSION) {
    throw new Error(`flower bake: species is ${JSON.stringify(vat.species)} version ${vat.speciesVersion}, expected ` +
      `'${species}' version ${FLOWER_SPECIES_VERSION}; ${REBAKE}`);
  }
  if (vat.frame?.up !== '+Z' || vat.frame?.unit !== 'flower radius') {
    throw new Error(`flower bake: frame is ${JSON.stringify(vat.frame)}, expected {up: '+Z', unit: 'flower radius'}; ` +
      REBAKE);
  }
  checkBlocks(vat, FLOWER_BLOCKS, 'flower bake', REBAKE);
  const { openingStages } = flowerParams(vat);
  const { stageTimes } = vat;
  const isLookedUp = stageTimes.length === openingStages + 2 && stageTimes[openingStages + 1] === WILTED_TIME &&
    stageTimes.slice(0, -1).every((time, k) => Math.abs(time - k / openingStages) < TIME_TOLERANCE);
  if (!isLookedUp) {
    throw new Error(`flower bake: stage_times are ${stageTimes}, expected k / ${openingStages} for k = 0 to ` +
      `${openingStages} and then ${WILTED_TIME} (wilted); ${REBAKE}`);
  }
}

/**
 * @param {Vat} vat a flower bake
 * @returns {FlowerParams}
 */
export function flowerParams(vat) {
  const { opening_stages: openingStages, unfolds, stalk_z: stalkZ, colouring = DEFAULT_COLOURING } =
    /** @type {Record<string, any>} */ (vat.speciesParams);
  if (!Number.isInteger(openingStages) || openingStages < 1) {
    throw new Error(`flower bake: species_params.opening_stages is ${openingStages}, expected a whole number above ` +
      `0; ${REBAKE}`);
  }
  if (stalkZ !== -CALYX_DEPTH || unfolds !== UNFOLDS) {
    throw new Error(`flower bake: species_params.stalk_z is ${stalkZ} and unfolds ${unfolds}, but render/organ/` +
      `part-layout.mjs has CALYX_DEPTH ${CALYX_DEPTH} and UNFOLDS ${UNFOLDS}; make them agree`);
  }
  if (!COLOURINGS.includes(colouring)) {
    throw new Error(`flower bake: species_params.colouring is ${JSON.stringify(colouring)}, expected one of ` +
      `${COLOURINGS.join(', ')}, or none for ${DEFAULT_COLOURING}; ${REBAKE}`);
  }
  return { openingStages, colouring };
}
