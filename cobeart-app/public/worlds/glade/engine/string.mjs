// The plant's string of symbols: its per-shoot index, the removals and the readable form. Pure module.

/** @typedef {import('./species.mjs').PlantSymbol} PlantSymbol */

/**
 * @typedef {object} Shoot
 * @property {PlantSymbol} symbol its `S`
 * @property {PlantSymbol[]} leaves in birth order
 * @property {PlantSymbol[]} others species symbols, in string order
 */

/** Whether `symbol` belongs to the species (not one of the engine's kinds). */
export const isSpeciesSymbol = ({ kind }) => kind !== 'S' && kind !== 'L' && kind !== '[' && kind !== ']';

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
