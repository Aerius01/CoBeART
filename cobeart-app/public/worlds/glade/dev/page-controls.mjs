// What the plant page's controls take, for its panel, its mouse and its set(). Pure module.

import { START_RAIN } from './growth-row.mjs';

/** @typedef {Readonly<{min: number, max: number, step: number}>} Range */

const range = (min, max, step) => Object.freeze({ min, max, step });

/**
 * By the key of the control. Only the panel holds a value to its step. `picked` is also at most the number of plants
 * in the row.
 */
export const PAGE_CONTROLS = Object.freeze({
  rain: range(0, 4 * START_RAIN, 0.001),
  shade: range(0, 5, 0.1),
  speed: range(0, 5, 0.1),
  seed: range(0, 100000, 1),
  plants: range(1, 12, 1),
  picked: range(1, 12, 1),
  speed_mps: range(0, 20, 0.1),
  direction_deg: range(0, 360, 1),
  gust_mps: range(0, 30, 0.1),
  zoom: range(0.2, 12, 0.05),
  turn_deg: range(-180, 180, 1),
  elevation_deg: range(0, 90, 1),
  pan_x: range(-1.5, 1.5, 0.001),
  pan_y: range(-1.5, 1.5, 0.001),
});

/** The controls that are on or off. */
export const PAGE_SWITCHES = Object.freeze(/** @type {const} */ (['drought', 'autoRestart', 'wind']));
/** What the `view` control takes. */
export const PAGE_VIEWS = Object.freeze(/** @type {const} */ (['top', 'oblique']));

const WHOLE = new Set(['seed', 'plants', 'picked']);
/** What a control takes, where `a number` says too little. */
const UNITS = Object.freeze({ rain: 'water per cell and s', shade: 'a leaf area index' });

/** @returns {Error} */
const refusal = (key, value, wanted) => new Error(`set: ${key} is ${value}; give ${wanted}`);

/**
 * @param {keyof typeof PAGE_CONTROLS | typeof PAGE_SWITCHES[number] | 'view'} key
 * @param {unknown} value
 * @param {{plants: number}} params the page's, for the number of plants in the row
 * @throws {Error} naming the control, the value and what to give
 */
export function checkControl(key, value, params) {
  if (PAGE_SWITCHES.includes(key)) {
    if (typeof value === 'boolean') return;
    throw refusal(key, value, 'true or false');
  }
  if (key === 'view') {
    if (PAGE_VIEWS.includes(value)) return;
    throw refusal(key, value, PAGE_VIEWS.join(' or '));
  }
  const { min, max: most } = PAGE_CONTROLS[key];
  const max = key === 'picked' ? params.plants : most;
  const isWhole = WHOLE.has(key);
  if (Number.isFinite(value) && value >= min && value <= max && (!isWhole || Number.isInteger(value))) return;
  const what = isWhole ? 'a whole number' : UNITS[key] ?? 'a number';
  throw refusal(key, value, `${what} from ${min} to ${max}`);
}
