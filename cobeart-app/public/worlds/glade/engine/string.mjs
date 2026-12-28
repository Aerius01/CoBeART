// The plant's string of symbols: its per-shoot index, the removals and the readable form. Pure module.

import { ENGINE_KINDS } from './species.mjs';

/** @typedef {import('./species.mjs').PlantSymbol} PlantSymbol */
/** @typedef {import('./species.mjs').ShootSymbol} ShootSymbol */
/** @typedef {import('./species.mjs').Leaf} Leaf */
/** @typedef {import('./species.mjs').Flower} Flower */
/** @typedef {import('./species.mjs').Stem} Stem */
/** @typedef {import('./species.mjs').SpeciesSymbol} SpeciesSymbol */

/**
 * @typedef {object} Shoot
 * @property {ShootSymbol} symbol its `S`
 * @property {Leaf[]} leaves in birth order
 * @property {Flower[]} flowers in birth order; shoots without any share one empty array, which nothing may fill
 * @property {SpeciesSymbol[]} others species symbols, in string order
 * @property {Stem[]} pieces its own stem pieces, dead ones included, in string order; shared where empty, as `flowers`
 */

const isSpeciesSymbol = ({ kind }) => !ENGINE_KINDS.includes(kind);

/**
 * @param {Leaf | Flower | Stem} organ
 * @returns {boolean} false from its death or drop on, while it still wilts and fades
 */
export const isAlive = (organ) => organ.death === null;

/**
 * Keeps in `array` only what `keeps` accepts, in order.
 * @template T
 * @param {T[]} array changed in place
 * @param {(item: T) => boolean} keeps
 */
export function retain(array, keeps) {
  let count = 0;
  for (let i = 0; i < array.length; i++) if (keeps(array[i])) array[count++] = array[i];
  array.length = count;
}

/**
 * @param {Shoot} shoot
 * @returns {boolean} whether it lives: a leaf, a flower or a stem piece of its own does (GF24). The places of any other
 *   shoot are lost, but for a tip that outlives them (GF60)
 */
export const isLivingShoot = ({ leaves, flowers, pieces }) =>
  leaves.some(isAlive) || flowers.some(isAlive) || pieces.some(isAlive);

/**
 * @param {Leaf[]} leaves of one shoot in birth order
 * @param {number} count how many of them, from the oldest on
 * @param {Stem | null} below the stem piece they stand on; those on another one do not count
 * @returns {number} the longest full sheath among the living ones of those, 0 for none
 */
export function longestSheath(leaves, count, below) {
  let longest = 0;
  for (let k = 0; k < count; k++) {
    if (isAlive(leaves[k]) && leaves[k].below === below) longest = Math.max(longest, leaves[k].sheath_m);
  }
  return longest;
}

/**
 * The species symbols right after `organ`, up to the next symbol of the engine: what grows in its axil.
 * @param {PlantSymbol[]} symbols
 * @param {Leaf | Flower} organ
 * @returns {SpeciesSymbol[]}
 */
export function speciesSymbolsAfter(symbols, organ) {
  const start = symbols.indexOf(organ) + 1;
  let end = start;
  while (end < symbols.length && isSpeciesSymbol(symbols[end])) end++;
  return symbols.slice(start, end);
}

/** One for all, as an array of its own for every shoot is memory each step would have to load. @type {Flower[]} */
const NO_FLOWERS = [];
/** @type {Stem[]} */
const NO_PIECES = [];

// Scratch of indexShoots: the numbers of the open shoots, how much each shoot holds so far, and its last stem piece or,
// before its first, the one it grew from.
const openShoots = [];
const leafCounts = [];
const flowerCounts = [];
const otherCounts = [];
const tops = [];

/**
 * Puts `organ` among the first `count` of `organs`, which are in birth order. A rule that puts its organ before older
 * ones does not give that order.
 */
function insertBorn(organs, count, organ) {
  let k = count;
  for (; k > 0 && organs[k - 1].seq > organ.seq; k--) organs[k] = organs[k - 1];
  organs[k] = organ;
}

/**
 * The shoots of a string, in the order of their `S`. Tells every organ and place of a string with stem pieces which one
 * is `below` it; without pieces it is null from the start.
 * @param {PlantSymbol[]} symbols
 * @param {Shoot[]} [shoots] refilled in place, their arrays too, and returned; a plant keeps its own this way
 * @returns {Shoot[]}
 */
export function indexShoots(symbols, shoots = []) {
  let count = 0;
  let depth = 0;
  let stemmed = false;
  for (let i = 0; i < symbols.length; i++) {
    const symbol = symbols[i];
    const { kind } = symbol;
    if (kind === 'S') {
      if (count === shoots.length) {
        shoots.push({ symbol, leaves: [], flowers: NO_FLOWERS, others: [], pieces: NO_PIECES });
      } else shoots[count].symbol = symbol;
      // A top-level S has no bracket to close it, so it replaces whatever was open.
      if (symbols[i - 1]?.kind !== '[') depth = 0;
      leafCounts[count] = 0;
      flowerCounts[count] = 0;
      otherCounts[count] = 0;
      shoots[count].pieces = NO_PIECES;
      tops[count] = depth > 0 ? tops[openShoots[depth - 1]] : null;
      openShoots[depth++] = count++;
    } else if (kind === ']') {
      depth--;
    } else if (kind === 'T') {
      const at = openShoots[depth - 1];
      stemmed = true;
      symbol.below = tops[at];
      symbol.shoot = shoots[at].symbol;
      if (shoots[at].pieces === NO_PIECES) shoots[at].pieces = [];
      shoots[at].pieces.push(symbol);
      tops[at] = symbol;
    } else if (kind === 'L') {
      const at = openShoots[depth - 1];
      if (stemmed) symbol.below = tops[at];
      insertBorn(shoots[at].leaves, leafCounts[at]++, symbol);
    } else if (kind === 'F') {
      const at = openShoots[depth - 1];
      if (stemmed) symbol.below = tops[at];
      if (shoots[at].flowers.length === 0) shoots[at].flowers = [];
      insertBorn(shoots[at].flowers, flowerCounts[at]++, symbol);
    } else if (kind !== '[') {
      const at = openShoots[depth - 1];
      if (stemmed) symbol.below = tops[at];
      shoots[at].others[otherCounts[at]++] = symbol;
    }
  }
  shoots.length = count;
  for (let at = 0; at < count; at++) {
    shoots[at].leaves.length = leafCounts[at];
    const { flowers } = shoots[at];
    if (flowers !== NO_FLOWERS && flowers.length > flowerCounts[at]) flowers.length = flowerCounts[at];
    shoots[at].others.length = otherCounts[at];
  }
  return shoots;
}

/**
 * The string without the `S` and brackets of shoots that hold no organ and no species symbol. Their side shoots stay
 * where they are, so the symbols around them keep their shoot.
 * @param {PlantSymbol[]} symbols
 * @param {Shoot[]} [shoots] scratch, as indexShoots takes it
 * @returns {PlantSymbol[]}
 */
export function dropEmptyShoots(symbols, shoots = []) {
  const empty = new Set(indexShoots(symbols, shoots)
    .filter(({ leaves, flowers, others, pieces }) =>
      leaves.length + flowers.length + others.length + pieces.length === 0)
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
