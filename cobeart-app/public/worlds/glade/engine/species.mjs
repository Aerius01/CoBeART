// What a species is, and the checks that stop the page on a faulty one (GE4 to GE6). Pure module.

/** Symbol kinds the engine handles itself; every other kind belongs to the species and needs a rule. */
export const ENGINE_KINDS = Object.freeze(['S', 'L', '[', ']']);

/** Relative tolerance for amounts that differ only by rounding. */
export const AMOUNT_TOLERANCE = 1e-9;

/**
 * The `S` that opens a shoot.
 * @typedef {object} ShootSymbol
 * @property {'S'} kind
 * @property {number} order 0 is the main shoot
 * @property {number[]} base [x, y, z] in m
 * @property {number} azimuth rad
 * @property {number} splay rad from vertical
 * @property {number} seq the engine's: number of the symbol in order of creation
 */

/**
 * The species gives the fields up to `variant`, and no other field it sets is kept; the engine adds the others.
 * @typedef {object} Leaf
 * @property {'L'} kind
 * @property {number} rank position on its shoot, from 1
 * @property {number} size in full-size leaves, above 0 and at most 1; multiplies the organ's cost and upkeep
 * @property {number} azimuth rad
 * @property {number} angle_offset rad
 * @property {number} scale in reference leaves
 * @property {number} sheath_m full sheath length in m
 * @property {number} phase wind sway phase from 0 to 1
 * @property {number} variant index into the organ's `variants`
 * @property {number} seq number of the symbol in order of creation
 * @property {number} birth in phyllochrons on the plant's clock
 * @property {number | null} death in s on the plant's time; null while alive
 * @property {number} health from 1 (healthy) to 0 (dead)
 * @property {number} prevHealth health before the last step, from 0 to 1
 * @property {number[]} credit energy passed on to this leaf, per resource in the resource's unit
 * @property {number} missed share of its upkeep left unpaid in the last step it lived, from 0 to 1
 */

/**
 * A symbol of the species' own, as a flat object with its parameters. The engine adds `seq`.
 * @typedef {{kind: string, seq: number, [param: string]: any}} SpeciesSymbol
 */

/**
 * A symbol of a plant's string. A produced symbol does not have the engine's fields yet.
 * @typedef {ShootSymbol | Leaf | SpeciesSymbol | {kind: '[' | ']', seq: number}} PlantSymbol
 */

/**
 * @typedef {object} Build
 * @property {string} action
 * @property {number} weight
 * @property {number[]} cost per resource
 * @property {(draw: () => number) => PlantSymbol[]} produce the symbols that replace the offering symbol
 */

/**
 * @typedef {object} RuleContext
 * @property {Species} species
 * @property {ShootSymbol} shoot the `S` of the symbol's shoot
 * @property {number} newestRank rank of the shoot's newest leaf
 * @property {number} newestAge its age in phyllochrons
 */

/**
 * @typedef {object} LeafOrgan
 * @property {number[]} cost of a leaf of size 1, per resource
 * @property {number[]} upkeep of a leaf of size 1, per resource and second
 * @property {number} wilt_s seconds from healthy to dead with nothing paid
 * @property {number} fade_s seconds a dead leaf takes to fade
 * @property {number} transfer_share share of its cost a dying leaf passes on
 * @property {string[]} variants texture variant names in variants.json order
 * @property {{sheath_m: number, blade_m: number, elongation_age: number}} reference the renderer's reference leaf
 */

/**
 * @typedef {object} Species
 * @property {string} name
 * @property {string[]} resources
 * @property {number[]} absorb_max per second
 * @property {number[]} reserve_max
 * @property {number} phyllochron_s
 * @property {number} shoot_lean_deg
 * @property {{leaf: LeafOrgan}} organs
 * @property {(draw: () => number) => Build} axiom
 * @property {Record<string, (symbol: SpeciesSymbol, ctx: RuleContext) => Build | null>} rules
 */

export class SpeciesError extends Error {
  /**
   * @param {string} species name
   * @param {string} field
   * @param {string} problem what is wrong and how to fix it
   */
  constructor(species, field, problem) {
    super(`species ${species}: ${field} ${problem}`);
    this.name = 'SpeciesError';
    this.species = species;
    this.field = field;
  }
}

const SPECIES_KEYS = ['name', 'resources', 'absorb_max', 'reserve_max', 'phyllochron_s', 'shoot_lean_deg', 'organs',
  'axiom', 'rules'];
const LEAF_KEYS = ['cost', 'upkeep', 'wilt_s', 'fade_s', 'transfer_share', 'variants', 'reference'];
const REFERENCE_KEYS = ['sheath_m', 'blade_m', 'elongation_age'];

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const show = (value) => (typeof value === 'number' ? String(value) : JSON.stringify(value) ?? String(value));

/**
 * Returns `species` unchanged if it is a valid definition, else throws.
 * @param {Species} species
 * @returns {Species}
 * @throws {SpeciesError}
 */
export function validateSpecies(species) {
  const name = isObject(species) && typeof species.name === 'string' && species.name ? species.name : '<unnamed>';
  const fail = (field, problem) => {
    throw new SpeciesError(name, field, problem);
  };
  const object = (value, field, keys) => {
    if (!isObject(value)) fail(field, `is ${show(value)}; give an object with ${keys.join(', ')}`);
    const prefix = field === 'definition' ? '' : `${field}.`;
    for (const key of keys) if (!Object.hasOwn(value, key)) fail(prefix + key, 'is missing; add it');
    for (const key of Object.keys(value)) {
      if (!keys.includes(key)) fail(prefix + key, `is unknown; remove it (known: ${keys.join(', ')})`);
    }
  };
  const number = (value, field, ok, range) => {
    if (!Number.isFinite(value) || !ok(value)) fail(field, `is ${show(value)}; give a finite number ${range}`);
  };
  const names = (value, field) => {
    if (!Array.isArray(value) || value.length === 0 || value.some((v) => typeof v !== 'string' || !v) ||
        new Set(value).size !== value.length) {
      fail(field, `is ${show(value)}; give a non-empty array of distinct, non-empty names`);
    }
  };
  const amounts = (value, field) => {
    if (!Array.isArray(value) || value.length !== species.resources.length) {
      fail(field, `is ${show(value)}; give an array of ${species.resources.length} numbers, one per resource`);
    }
    value.forEach((v, i) => number(v, `${field}[${i}]`, (x) => x >= 0, 'of at least 0'));
  };
  const positive = (value, field) => number(value, field, (x) => x > 0, 'above 0');

  object(species, 'definition', SPECIES_KEYS);
  if (typeof species.name !== 'string' || !species.name) fail('name', `is ${show(species.name)}; give a name`);
  names(species.resources, 'resources');
  amounts(species.absorb_max, 'absorb_max');
  amounts(species.reserve_max, 'reserve_max');
  positive(species.phyllochron_s, 'phyllochron_s');
  number(species.shoot_lean_deg, 'shoot_lean_deg', (x) => x >= 0 && x <= 90, 'from 0 to 90');
  object(species.organs, 'organs', ['leaf']);
  const { leaf } = species.organs;
  object(leaf, 'organs.leaf', LEAF_KEYS);
  amounts(leaf.cost, 'organs.leaf.cost');
  if (!leaf.cost.some((c) => c > 0)) fail('organs.leaf.cost', 'is all zero; give at least one positive cost');
  amounts(leaf.upkeep, 'organs.leaf.upkeep');
  positive(leaf.wilt_s, 'organs.leaf.wilt_s');
  positive(leaf.fade_s, 'organs.leaf.fade_s');
  number(leaf.transfer_share, 'organs.leaf.transfer_share', (x) => x >= 0 && x <= 1, 'from 0 to 1');
  names(leaf.variants, 'organs.leaf.variants');
  object(leaf.reference, 'organs.leaf.reference', REFERENCE_KEYS);
  for (const key of REFERENCE_KEYS) positive(leaf.reference[key], `organs.leaf.reference.${key}`);
  leaf.cost.forEach((cost, i) => {
    if (species.reserve_max[i] < cost) {
      fail(`reserve_max[${i}]`, `is ${species.reserve_max[i]}, below the leaf's cost ${cost}; raise it`);
    }
  });
  if (typeof species.axiom !== 'function') fail('axiom', 'must be a function returning a build');
  if (!isObject(species.rules)) fail('rules', 'must be an object of functions, one per symbol kind');
  for (const [kind, rule] of Object.entries(species.rules)) {
    if (ENGINE_KINDS.includes(kind)) fail(`rules.${kind}`, 'is a kind of the engine; rename the symbol');
    if (typeof rule !== 'function') fail(`rules.${kind}`, `is ${show(rule)}; give a function`);
  }
  return species;
}

/**
 * Throws if a build a rule or the axiom returned cannot be offered.
 * @param {Species} species
 * @param {Build} build
 * @param {string} field what returned it, for the error
 * @throws {SpeciesError}
 */
export function checkBuild(species, build, field) {
  const fail = (problem) => {
    throw new SpeciesError(species.name, field, problem);
  };
  if (!isObject(build)) fail(`returned ${show(build)}; return a build or null`);
  if (typeof build.action !== 'string' || !build.action) fail(`returned action ${show(build.action)}; name it`);
  if (!Number.isFinite(build.weight) || build.weight < 0) {
    fail(`returned weight ${show(build.weight)}; give a finite number of at least 0`);
  }
  const { cost } = build;
  if (!Array.isArray(cost) || cost.length !== species.resources.length ||
      !cost.every((c) => Number.isFinite(c) && c >= 0) || !cost.some((c) => c > 0)) {
    fail(`returned cost ${show(cost)}; give one finite amount of at least 0 per resource, at least one positive`);
  }
  for (let i = 0; i < cost.length; i++) {
    if (cost[i] > species.reserve_max[i] * (1 + AMOUNT_TOLERANCE)) {
      fail(`returned cost ${cost[i]} above reserve_max ${species.reserve_max[i]}; it could never be paid`);
    }
  }
  if (typeof build.produce !== 'function') fail('returned no produce function');
}

const SHOOT_NUMBERS = ['order', 'azimuth', 'splay'];
const LEAF_NUMBERS = ['rank', 'size', 'azimuth', 'angle_offset', 'scale', 'sheath_m', 'phase', 'variant'];

/**
 * Throws if `symbols`, produced by a build, are not a well-formed piece of a shoot: known kinds, finite parameters,
 * and every side shoot as `[`, `S`, ..., `]`. With `axiom` they must be a whole plant: `S` first and at least a leaf.
 * @param {Species} species
 * @param {PlantSymbol[]} symbols
 * @param {string} field what produced them, for the error
 * @param {boolean} [axiom]
 * @throws {SpeciesError}
 */
export function checkSymbols(species, symbols, field, axiom = false) {
  const fail = (problem) => {
    throw new SpeciesError(species.name, field, problem);
  };
  if (!Array.isArray(symbols)) fail(`produced ${show(symbols)}; produce an array of symbols`);
  if (axiom && symbols[0]?.kind !== 'S') fail('must start the plant with an S symbol');
  if (axiom && !symbols.some((s) => s?.kind === 'L')) fail('produced no leaf; a plant starts with at least one');
  let depth = 0;
  for (let i = 0; i < symbols.length; i++) {
    const symbol = symbols[i];
    const kind = symbol?.kind;
    if (kind === '[') {
      if (symbols[i + 1]?.kind !== 'S') fail('produced a [ that is not followed by S');
      depth++;
    } else if (kind === ']') {
      if (--depth < 0) fail('produced a ] without a [');
    } else if (kind === 'S' && !(symbols[i - 1]?.kind === '[' || (axiom && i === 0))) {
      fail('produced an S outside brackets; write a side shoot as [ S ... ]');
    } else if (kind !== 'S' && kind !== 'L' && !(typeof kind === 'string' && Object.hasOwn(species.rules, kind))) {
      fail(`produced a symbol of kind ${show(kind)}, which has no rule`);
    }
    for (const [param, value] of Object.entries(symbol)) {
      if (value === undefined || value === null || (typeof value === 'number' && !Number.isFinite(value)) ||
          (Array.isArray(value) && !value.every(Number.isFinite))) {
        fail(`produced ${kind}.${param} = ${String(value)}; give a finite value`);
      }
    }
    const required = kind === 'S' ? SHOOT_NUMBERS : kind === 'L' ? LEAF_NUMBERS : [];
    for (const param of required) {
      if (!Number.isFinite(symbol[param])) fail(`produced ${kind} without a finite ${param}`);
    }
    if (kind === 'S' && !(Array.isArray(symbol.base) && symbol.base.length === 3)) {
      fail(`produced S.base ${show(symbol.base)}; give [x, y, z]`);
    }
    if (kind === 'L') {
      if (!(symbol.size > 0 && symbol.size <= 1)) {
        fail(`produced L.size ${symbol.size}; give a size above 0, at most 1`);
      }
      const count = species.organs.leaf.variants.length;
      if (!Number.isInteger(symbol.variant) || symbol.variant < 0 || symbol.variant >= count) {
        fail(`produced L.variant ${symbol.variant}; give an index from 0 to ${count - 1}`);
      }
    }
  }
  if (depth !== 0) fail('produced a [ without a ]');
}
