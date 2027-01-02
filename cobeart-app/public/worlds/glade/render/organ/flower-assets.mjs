// Loads a single-flower bake of assets/organs/ and, if it is coloured by one, the image of its petal. Browser only;
// the checks are in flower-bake.mjs.

import { readBake, readImage } from './asset-files.mjs';
import { checkFlowerVat, flowerParams } from './flower-bake.mjs';

/**
 * @typedef {object} FlowerAssets
 * @property {import('../vat.mjs').Vat} vat
 * @property {ImageBitmap | null} petal masks, not colours: R pigment, G white streaks, B yellow throat, A outline
 *   (dev/organ/stock_textures.py). null for a bake that is not coloured by petals
 */

/**
 * @param {URL} base the assets/organs/ folder, with a trailing slash
 * @param {string} name the bake's species and the name of its files: `<name>.vat.glb` and, for petals,
 *   `<name>/petal.png`
 * @returns {Promise<FlowerAssets>}
 */
export async function loadFlowerAssets(base, name) {
  const vat = await readBake(new URL(`${name}.vat.glb`, base), (read) => checkFlowerVat(read, name));
  const hasPetals = flowerParams(vat).colouring === 'petals';
  return { vat, petal: hasPetals ? await readImage(new URL(`${name}/petal.png`, base)) : null };
}
