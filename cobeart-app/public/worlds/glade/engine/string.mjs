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

// Scratch of indexShoots: the numbers of the open shoots, and how much each shoot holds so far.
const openShoots = [];
const leafCounts = [];
const otherCounts = [];

/**
 * The shoots of a string, in the order of their `S`.
 * @param {PlantSymbol[]} symbols
 * @param {Shoot[]} [shoots] refilled in place, their arrays too, and returned; a plant keeps its own this way
 * @returns {Shoot[]}
 */
export function indexShoots(symbols, shoots = []) {
  let count = 0;
  let depth = 0;
  for (let i = 0; i < symbols.length; i++) {
    const symbol = symbols[i];
    const { kind } = symbol;
    if (kind === 'S') {
      if (count === shoots.length) shoots.push({ symbol, leaves: [], others: [] });
      else shoots[count].symbol = symbol;
      // A top-level S has no bracket to close it, so it replaces whatever was open.
      if (symbols[i - 1]?.kind !== '[') depth = 0;
      leafCounts[count] = 0;
      otherCounts[count] = 0;
      openShoots[depth++] = count++;
    } else if (kind === ']') {
      depth--;
    } else if (kind === 'L') {
      const at = openShoots[depth - 1];
      const { leaves } = shoots[at];
      let k = leafCounts[at]++;
      // In birth order, which a rule that puts its leaf before older ones would not give.
      for (; k > 0 && leaves[k - 1].seq > symbol.seq; k--) leaves[k] = leaves[k - 1];
      leaves[k] = symbol;
    } else if (kind !== '[') {
      const at = openShoots[depth - 1];
      shoots[at].others[otherCounts[at]++] = symbol;
    }
  }
  shoots.length = count;
  for (let at = 0; at < count; at++) {
    shoots[at].leaves.length = leafCounts[at];
    shoots[at].others.length = otherCounts[at];
  }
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
