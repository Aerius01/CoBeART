// Loads the single-leaf bake and the leaf textures of assets/organs/. Browser only; the checks are in
// leaf-bake.mjs.

import { readBake, readImage, readJson } from './asset-files.mjs';
import { checkImageSize, checkLeafVat, checkManifest, imageNames, leafParams } from './leaf-bake.mjs';

/** @typedef {import('../vat.mjs').Vat} Vat */

/**
 * @typedef {object} LeafTextures
 * @property {[number, number]} size
 * @property {string[]} variants
 * @property {string[]} stages the images per variant, from health 1 to 0
 * @property {ImageBitmap[]} images in the order of leaf-bake.mjs imageNames
 */

/**
 * @typedef {object} LeafAssets
 * @property {Vat} vat
 * @property {LeafTextures} textures
 */

/**
 * @param {URL} base the assets/organs/ folder, with a trailing slash
 * @param {string} name the bake's species and the name of its files: `<name>.vat.glb` and the folder `<name>/`
 * @returns {Promise<LeafAssets>}
 */
export async function loadLeafAssets(base, name) {
  const vat = await readBake(new URL(`${name}.vat.glb`, base), (read) => checkLeafVat(read, name));
  const folder = new URL(`${name}/`, base);
  const manifest = checkManifest(await readJson(new URL('variants.json', folder)), leafParams(vat).vCollar);
  const images = await Promise.all(imageNames(manifest).map(async (file) => {
    const image = await readImage(new URL(file, folder));
    checkImageSize(file, image, manifest.size);
    return image;
  }));
  const { size, variants, stages } = manifest;
  return { vat, textures: { size, variants, stages, images } };
}
