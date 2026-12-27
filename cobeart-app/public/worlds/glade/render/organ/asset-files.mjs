// Reads the files of assets/organs/, naming the file and the fix in every error. Browser only.

import { loadVat } from '../vat.mjs';

const REGENERATE = 'restore it from git or regenerate with the scripts of dev/organ/';

/**
 * Runs a read of `url`, naming the file in its error.
 * @template T
 * @param {URL} url
 * @param {() => Promise<T>} read
 * @returns {Promise<T>}
 */
async function named(url, read) {
  try {
    return await read();
  } catch (err) {
    throw new Error(`organ assets: ${url.href}: ${/** @type {Error} */ (err).message}; ${REGENERATE}`, { cause: err });
  }
}

/** @param {URL} url @returns {Promise<Response>} */
async function get(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`organ assets: GET ${url.href} returned ${response.status}; ${REGENERATE}`);
  return response;
}

/**
 * @param {URL} url
 * @param {(vat: import('../vat.mjs').Vat) => void} check throws unless the bake is the one wanted
 * @returns {Promise<import('../vat.mjs').Vat>}
 */
export const readBake = (url, check) => named(url, async () => {
  const vat = await loadVat(url.href);
  check(vat);
  return vat;
});

/** @param {URL} url @returns {Promise<unknown>} */
export async function readJson(url) {
  const response = await get(url);
  return named(url, () => response.json());
}

/**
 * An image as it is stored: its colours go on under transparent pixels.
 * @param {URL} url
 * @returns {Promise<ImageBitmap>}
 */
export async function readImage(url) {
  const blob = await (await get(url)).blob();
  return named(url, () => createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }));
}
