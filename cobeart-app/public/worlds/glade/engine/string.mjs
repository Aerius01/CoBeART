// The plant's string of symbols: its per-shoot index, the removals and the readable form. Pure module.

import { ENGINE_KINDS } from './species.mjs';

/** @typedef {import('./species.mjs').PlantSymbol} PlantSymbol */
/** @typedef {import('./species.mjs').ShootSymbol} ShootSymbol */
/** @typedef {import('./species.mjs').Leaf} Leaf */
/** @typedef {import('./species.mjs').SpeciesSymbol} SpeciesSymbol */

/**
 * @typedef {object} Shoot
 * @property {ShootSymbol} symbol its `S`
 * @property {Leaf[]} leaves in birth order
 * @property {SpeciesSymbol[]} others species symbols, in string order
 */

const isSpeciesSymbol = ({ kind }) => !ENGINE_KINDS.includes(kind);

/**
 * @param {Leaf} leaf
 * @returns {boolean} false from its death or drop on, while it still wilts and fades
 */
export const isAlive = (leaf) => leaf.death === null;

/**
 * @param {Leaf[]} leaves of one shoot in birth order
 * @param {number} count how many of them, from the oldest on
 * @returns {number} the longest full sheath among the living ones of those, 0 for none
 */
export function longestSheath(leaves, count) {
  let longest = 0;
  for (let k = 0; k < count; k++) if (isAlive(leaves[k])) longest = Math.max(longest, leaves[k].sheath_m);
  return longest;
}

/**
 * The species symbols right after `leaf`, up to the next symbol of the engine: what grows in its axil.
 * @param {PlantSymbol[]} symbols
 * @param {Leaf} leaf
 * @returns {SpeciesSymbol[]}
 */
export function speciesSymbolsAfter(symbols, leaf) {
  const start = symbols.indexOf(leaf) + 1;
  let end = start;
  while (end < symbols.length && isSpeciesSymbol(symbols[end])) end++;
  return symbols.slice(start, end);
}

/**
 * The shoots of a string, in the order of their `S`.
 * @param {PlantSymbol[]} symbols
 * @returns {Shoot[]}
 */
export function indexShoots(symbols) {
  const shoots = [];
  const stack = [];
  for (let i = 0; i < symbols.length; i++) {
    const symbol = symbols[i];
    if (symbol.kind === 'S') {
      const shoot = { symbol, leaves: [], others: [] };
      shoots.push(shoot);
      // A top-level S has no bracket to close it, so it replaces whatever was open.
      if (symbols[i - 1]?.kind !== '[') stack.length = 0;
      stack.push(shoot);
    } else if (symbol.kind === ']') {
      stack.pop();
    } else if (symbol.kind === 'L') {
      stack[stack.length - 1].leaves.push(symbol);
    } else if (symbol.kind !== '[') {
      stack[stack.length - 1].others.push(symbol);
    }
  }
  for (const shoot of shoots) shoot.leaves.sort((a, b) => a.seq - b.seq);
  return shoots;
}

/**
 * The string without the `S` and brackets of shoots that hold no leaf and no species symbol. Their side shoots stay
 * where they are, so the symbols around them keep their shoot.
 * @param {PlantSymbol[]} symbols
 * @returns {PlantSymbol[]}
 */
export function dropEmptyShoots(symbols) {
  const empty = new Set(indexShoots(symbols)
    .filter((shoot) => shoot.leaves.length === 0 && shoot.others.length === 0)
    .map((shoot) => shoot.symbol));
  if (empty.size === 0) return symbols;
  const dropped = new Set(empty);
  const open = [];
  for (let i = 0; i < symbols.length; i++) {
    if (symbols[i].kind === '[') open.push(i);
    else if (symbols[i].kind === ']') {
      const start = open.pop();
      if (empty.has(symbols[start + 1])) dropped.add(symbols[start]).add(symbols[i]);
    }
  }
  return symbols.filter((symbol) => !dropped.has(symbol));
}

/**
 * A short readable form, such as `S0 L3 B3 [S1 L1 A2] L4 A5`: `S` with its order, other symbols with their rank.
 * @param {PlantSymbol[]} symbols
 * @returns {string}
 */
export function formatString(symbols) {
  let text = '';
  let previous = '[';
  for (const { kind, order, rank } of symbols) {
    if (previous !== '[' && kind !== ']') text += ' ';
    text += kind === 'S' ? `S${order}` : `${kind}${rank ?? ''}`;
    previous = kind;
  }
  return text;
}
