// What the species files share: the entries of their value tables, the checks of given values, and small helpers of
// their rules. Pure module: no DOM, no WebGL.

import { SpeciesError } from '../engine/species.mjs';

/**
 * @typedef {object} ValueSpec
 * @property {string} key
 * @property {number} default
 * @property {number} min
 * @property {number} max
 * @property {number} step
 * @property {string} unit
 * @property {string} description
 * @property {'water' | 'energy and light' | 'reproduction' | 'decisions' | 'shape'} group
 * @property {boolean} integer whether it must be a whole number
 */

/**
 * A group's entries.
 * @param {ValueSpec['group']} name
 * @param {...[key: string, def: number, min: number, max: number, step: number, unit: string, description: string,
 *   integer?: boolean]} entries
 * @returns {Readonly<ValueSpec>[]}
 */
export const group = (name, ...entries) =>
  entries.map(([key, def, min, max, step, unit, description, integer = false]) =>
    Object.freeze({ key, default: def, min, max, step, unit, description, group: name, integer }));

/**
 * @param {readonly Readonly<ValueSpec>[]} specs
 * @returns {Record<string, number>} every value at its default, keyed by `key`
 */
export const defaultsOf = (specs) => Object.fromEntries(specs.map((spec) => [spec.key, spec.default]));

/**
 * The values that differ between the two presets; `standing` equals the defaults (GE39).
 * @param {readonly Readonly<ValueSpec>[]} specs
 * @param {Readonly<Record<string, number>>} walkingRates
 * @returns {Readonly<{ standing: Readonly<Record<string, number>>, walking: Readonly<Record<string, number>> }>}
 */
export function presetsOf(specs, walkingRates) {
  const defaults = defaultsOf(specs);
  return Object.freeze({
    standing: Object.freeze(Object.fromEntries(Object.keys(walkingRates).map((key) => [key, defaults[key]]))),
    walking: Object.freeze({ ...walkingRates }),
  });
}

/**
 * Throws unless `values` holds exactly the keys of `specs`, each finite, in range and whole where it must be, and a
 * new plant's energy (`seed_store`) fits its store (`energy_cap`).
 * @param {string} name of the species
 * @param {readonly Readonly<ValueSpec>[]} specs
 * @param {Readonly<Record<string, number>>} values
 * @throws {SpeciesError} naming the value and the fix
 */
export function checkValues(name, specs, values) {
  const fail = (field, problem) => {
    throw new SpeciesError(name, field, problem);
  };
  if (values === null || typeof values !== 'object') {
    fail('values', `is ${String(values)}; give an object with one number for each value of the ${name}`);
  }
  for (const key of Object.keys(values)) {
    if (!specs.some((spec) => spec.key === key)) {
      fail(key, `is not a value of the ${name} (given ${JSON.stringify(values[key])}); remove it`);
    }
  }
  for (const spec of specs) {
    const given = values[spec.key];
    if (!Object.hasOwn(values, spec.key)) fail(spec.key, `is missing; the default is ${spec.default}`);
    if (!Number.isFinite(given) || given < spec.min || given > spec.max) {
      fail(spec.key, `is ${String(given)}; give a finite number from ${spec.min} to ${spec.max} ${spec.unit}`.trim());
    }
    if (spec.integer && !Number.isInteger(given)) {
      fail(spec.key, `is ${given}; give a whole number from ${spec.min} to ${spec.max}`);
    }
  }
  const { seed_store: seed, energy_cap: cap } = values;
  if (seed > cap) {
    fail('seed_store', `is ${seed}, above energy_cap ${cap}; lower seed_store to ${cap} or raise energy_cap to ` +
      `${seed}`);
  }
}

/** Texture variants in variants.json order: those of the grass, which the stock uses until it has its own (Phase 3). */
export const VARIANTS = Object.freeze(['pointed', 'split_tip', 'frayed', 'torn']);

export const M_PER_MM = 0.001;

/** @param {number} deg @returns {number} rad */
export const rad = (deg) => (deg * Math.PI) / 180;

/**
 * @param {() => number} draw uniform in [0, 1)
 * @param {number} half
 * @returns {number} uniform in [-half, half)
 */
export const spread = (draw, half) => half * (2 * draw() - 1);
