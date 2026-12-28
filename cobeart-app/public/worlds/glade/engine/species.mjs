// What a species is, and the checks that stop the page on a faulty one (GE4 to GE6). Pure module.

/** Symbol kinds the engine handles itself; every other kind belongs to the species and needs a rule. */
export const ENGINE_KINDS = Object.freeze(['S', 'L', 'F', 'T', '[', ']']);

// What `dropped` of a leaf or flower says; pose.mjs reads from it the part of the organ in the lean of its shoot.
/** It lives or died of shortage. */
export const NOT_DROPPED = 0;
/** The plant dropped it in the last step. */
export const JUST_DROPPED = 1;
/** The plant dropped it before the last step. */
export const DROPPED_BEFORE = 2;
/** From the drop on: the last its shoot had, or had before its first stem piece, whose withering leans the shoot. */
export const DROPPED_LAST = 3;

/**
 * The `S` that opens a shoot.
 * @typedef {object} ShootSymbol
 * @property {'S'} kind
 * @property {number} order 0 is the main shoot
 * @property {number[]} base [x, y, z] in m, in plant coordinates as if the plant had no stem pieces: a rule for a side
 *   shoot adds its offset to the `base` of the shoot it grows from. The pieces below the shoot then move it along
 * @property {number} azimuth rad
 * @property {number} splay rad from vertical; both hold until the shoot's first stem piece
 * @property {number} seq the engine's: number of the symbol in order of creation
 */

/**
 * The species gives the fields up to `variant`, and no other field it sets is kept; the engine adds the others.
 * @typedef {object} Leaf
 * @property {'L'} kind
 * @property {number} rank position on its shoot, from 1
 * @property {number} size blade area in full-size leaves, above 0 and at most 1: what the leaf costs in energy and the
 *   share of the organ's flows it has
 * @property {number} azimuth rad
 * @property {number} angle_offset rad
 * @property {number} scale blade length in reference leaves
 * @property {number} sheath_m full sheath length in m
 * @property {number} phase wind sway phase from 0 to 1
 * @property {number} variant index into the organ's `variants`
 * @property {number} seq number of the symbol in order of creation
 * @property {number} birth in phyllochrons on the plant's clock
 * @property {number} enclosing_m longest full sheath in m among the older leaves that at its birth lived on its shoot
 *   with no stem piece between
 * @property {Stem | null} below the last stem piece on the way from the ground to it (stems.mjs), null without any
 * @property {number | null} death in s on the plant's time, from which on it is out of the economy; null while alive
 * @property {number} health from 1 (healthy) to 0 (withered)
 * @property {number} prevHealth health before the last step, from 0 to 1
 * @property {number} fadeStart in s on the plant's time; Infinity until it has withered
 * @property {number} wiltRate health a dropped leaf loses per s; 0 for every other leaf
 * @property {0 | 1 | 2 | 3} dropped NOT_DROPPED, JUST_DROPPED, DROPPED_BEFORE or DROPPED_LAST
 * @property {number} slot of its packed numbers in the plant, while it lives
 * @property {boolean} settled its blade in the light map no longer changes with its age
 */

/**
 * The species gives the fields up to `phase`, as for a leaf; the others are the engine's and mean what a leaf's do.
 * @typedef {object} Flower
 * @property {'F'} kind
 * @property {number} rank position on its shoot, from 1
 * @property {number} size above 0 and at most 1: the share of the organ's cost, seeds and flows it has
 * @property {number} azimuth rad; with `splay` the direction its axis faces and its stalk points, in plant coordinates
 *   and not relative to the stem below
 * @property {number} splay rad from vertical, at most a right angle
 * @property {number} turn rad about that axis: with the axis upright the first petal points `turn` from the x axis, and
 *   the shortest rotation then tips the flower to its axis
 * @property {number} stalk_m length of the stalk from the place the flower grows at, at least 0; its end is the centre
 *   of the flower (stalkEnd in blade.mjs)
 * @property {number} phase wind sway phase from 0 to 1
 * @property {number} axisX the unit vector of `azimuth` and `splay`, which never change: x, set by the engine
 * @property {number} axisY
 * @property {number} axisZ
 * @property {number} seq
 * @property {number} birth
 * @property {number} slot
 * @property {number} cost energy paid for it
 * @property {Stem | null} below
 * @property {boolean} settled
 * @property {number | null} death
 * @property {number} health
 * @property {number} prevHealth
 * @property {number} fadeStart
 * @property {number} wiltRate
 * @property {0 | 1 | 2 | 3} dropped
 */

/**
 * A piece of stem. What follows it on its shoot starts at its end. The species gives the fields up to `size`, the
 * others are the engine's. It lives until the plant drops it (GF23), or until it has withered in a shortage and nothing
 * living stands on it any more (GF27).
 * @typedef {object} Stem
 * @property {'T'} kind
 * @property {number} length_m full length, above 0
 * @property {number} thickness_m above 0
 * @property {number} azimuth rad
 * @property {number} splay rad from vertical, at most a right angle; in plant coordinates like `azimuth`, not relative
 *   to the piece below
 * @property {number} size above 0 and at most 1: the share of the organ's cost and flows it has
 * @property {number} axisX the unit vector of `azimuth` and `splay`, which never change: x, set by the engine
 * @property {number} axisY
 * @property {number} axisZ
 * @property {number} seq
 * @property {number} birth
 * @property {number} cost energy paid for it
 * @property {number | null} death as for a leaf
 * @property {number} health from 1 to 0; one at 0 lives on as long as it carries something living
 * @property {number} prevHealth health before the last step
 * @property {number} wiltRate health a dropped piece loses per s; 0 for every other one
 * @property {number} fadeStart in s on the plant's time, set at its death: a dropped piece withers until then
 * @property {Stem | null} below
 * @property {ShootSymbol | null} shoot the `S` of its shoot; null only until it is in the string
 */

/**
 * A leaf or flower as a build produces it, without the engine's fields.
 * @typedef {Pick<Leaf, 'kind' | 'rank' | 'size' | 'azimuth' | 'angle_offset' | 'scale' | 'sheath_m' | 'phase' |
 *   'variant'> | Pick<Flower, 'kind' | 'rank' | 'size' | 'azimuth' | 'splay' | 'turn' | 'stalk_m' | 'phase'>}
 *   ProducedOrgan
 */

/**
 * A stem piece that is not built yet.
 * @typedef {Omit<Stem, 'axisX' | 'axisY' | 'axisZ' | 'seq' | 'cost' | 'death' | 'health' | 'prevHealth' | 'wiltRate' |
 *   'fadeStart'>} ImaginedPiece
 */

/**
 * One option of a place (GF25), from its offer until it is finished, another option of the place is paid or the place
 * is lost. openProjects in projects.mjs tells how far it is and what it is worth.
 * @typedef {object} Project
 * @property {string} action that of its build; for a stem piece followed by that of the build of `serves`, as in
 *   `stem for leaf`
 * @property {'L' | 'F' | 'T'} kind of `builds`, here to spare the index a look at another object
 * @property {number} cost energy in full-size leaves; that of an unpaid flower or stem piece follows the
 *   species
 * @property {number} slot of its packed numbers in the plant
 * @property {SpeciesSymbol} place
 * @property {Project | null} next the place's next option; null for the last, so for the only one, and once it is paid
 * @property {PlantSymbol[]} symbols the chosen placement, which will replace the place
 * @property {ShootSymbol} shoot the shoot `serves` stands on
 * @property {ProducedOrgan | ImaginedPiece} builds what it builds and costs; a stem piece as if it stood already, full
 *   grown
 * @property {ProducedOrgan} serves the leaf or flower whose worth it has: `builds` itself or, for a stem piece, the one
 *   that could grow on it, which is only imagined and forgotten once the piece is built
 * @property {number} enclosing_m as for a leaf, when the placement was chosen; 0 for a flower or on a new stem piece
 */

/**
 * A symbol of the species' own, as a flat object with its parameters: a place where something can grow. The engine
 * adds `seq`, `project`, the first of the place's options, `below`, as for a leaf, and `isTip`: whether it is the tip
 * of its shoot, where that goes on. A build at the tip hands this on to the last symbol it makes, if that is a place. A
 * bud does not become the tip when it is left as the last place of its shoot.
 * @typedef {{kind: string, seq: number, project: Project | null, below: Stem | null, isTip: boolean,
 *   [param: string]: any}} SpeciesSymbol
 */

/**
 * A symbol of a plant's string. A produced symbol does not have the engine's fields yet.
 * @typedef {ShootSymbol | Leaf | Flower | Stem | SpeciesSymbol | {kind: '[' | ']', seq: number}} PlantSymbol
 */

/**
 * What a place offers: one leaf, flower or stem piece, of the same kind in every placement, whose size sets what it
 * costs. A stem piece is worth what the places it brings would offer on it, so without any it is never built. It grows
 * in a side shoot of its own, in brackets, or at the end of its shoot: on the shoot of its place it is refused if an
 * organ, a place or a side shoot follows the place there (GF28).
 * @typedef {object} Build
 * @property {string} action
 * @property {(draw: () => number) => PlantSymbol[]} produce one possible placement: the symbols that replace the
 *   offering symbol
 */

/**
 * All a rule may depend on beside its symbol: a place that refused is not asked again before one of these changes.
 * @typedef {object} RuleContext
 * @property {Species} species
 * @property {ShootSymbol} shoot the `S` of the symbol's shoot
 * @property {number} newestRank the higher rank of the shoot's newest leaf and newest flower, 0 while it has none
 */

/**
 * @typedef {object} LeafOrgan
 * @property {import('./economy.mjs').LeafFlows} flows
 * @property {number} fade_s seconds a withered leaf takes to fade
 * @property {string[]} variants texture variant names in variants.json order
 * @property {{sheath_m: number, blade_m: number, elongation_age: number, area_factor: number}} reference the renderer's
 *   reference leaf; a leaf is full size at the age `elongation_age` in phyllochrons. `area_factor` is the area a blade
 *   shows over that of a grass blade of the same length: wider leaves shade more, and catch as much for their size
 */

/**
 * Of a flower of size 1.
 * @typedef {object} FlowerOrgan
 * @property {number} cost energy
 * @property {import('./economy.mjs').OrganFlows} flows
 * @property {number} fade_s seconds a withered flower takes to fade
 * @property {number} radius_m as drawn, which is also what shades
 * @property {number} opening_age in phyllochrons, at which it is fully open
 * @property {number} colour_age in phyllochrons, at which it has its last colour; only for drawing
 * @property {boolean} [drawn] whether the renderer shows it, true if left out. The engine reads it only for the lean of
 *   a shoot, in which one that is not drawn does not count: it shades by its `radius_m` too
 */

/**
 * Of a stem piece of size 1.
 * @typedef {object} StemOrgan
 * @property {number} cost energy
 * @property {import('./economy.mjs').OrganFlows} flows
 * @property {number} fade_s seconds a withered piece takes to fade
 * @property {number} elongation_age in phyllochrons, at which it has its full length
 */

/**
 * Water is in the ground's unit, energy in full-size leaves.
 * @typedef {object} Species
 * @property {string} name
 * @property {number} phyllochron_s
 * @property {number} shoot_lean_deg
 * @property {{reserve_max: number, wilt_s: number}} water most stored, and s from healthy to dead without any
 * @property {Roots} roots
 * @property {{store_max: number, wilt_s: number}} energy
 * @property {{water: number, energy: number, leaf_area: number, stem_size?: number}} seedling the stores a new plant
 *   starts with, the area of the leaf its axiom produces and, if it produces stem pieces, their summed size. Both are
 *   the same for every seed, so that a seed has a price before its plant exists
 * @property {Seeds} seeds
 * @property {Reproduction} [reproduction] of a species with flowers, and only of such a one; stem pieces need it too
 * @property {Decisions} decisions
 * @property {{leaf: LeafOrgan, flower?: FlowerOrgan, stem?: StemOrgan}} organs
 * @property {(draw: () => number) => Build} axiom
 * @property {Record<string, (symbol: SpeciesSymbol, ctx: RuleContext) => Build | Build[] | null>} rules one
 *   per kind of place. Several builds are options with distinct actions, of which the first one paid is built (GF25)
 */

/**
 * The root units of a plant (roots.mjs); each has the same values.
 * @typedef {object} Roots
 * @property {number} uptake most water per s a unit takes from the ground
 * @property {number} upkeep energy per s a unit uses to stay alive
 * @property {number} water per s a unit uses to stay alive, 0 without `reproduction`
 * @property {number} reach_mm radius of ground the first unit draws from; n units reach sqrt(n) times this
 * @property {number} cost_power unit n costs n to this power, in energy
 */

/**
 * The seeds plants make (seeds.mjs).
 * @typedef {object} Seeds
 * @property {number} [worth] of one to its parent, which weighs it against the energy still to pay; 0: no seeds. Only
 *   of a species without `reproduction`
 * @property {number} range_mm how far from its parent a seed can land
 */

/**
 * The need of plants to reproduce, which gives flowers their worth and seeds their pace (reproduction.mjs, GF5 to GF9).
 * With supply over demand x, `least + (1 - least) * (1 + exp(-offset)) / (1 + exp(steepness * x - offset))` of it is
 * open.
 * @typedef {object} Reproduction
 * @property {number} wish seeds per s a plant wishes for, per full-size leaf of living area
 * @property {number} steepness
 * @property {number} offset
 * @property {number} least from 0 to 1
 * @property {number} seed_rate most seeds per s an open flower of size 1 can make
 * @property {number} reserve_s s of its upkeep a plant keeps back from its seeds (GF50)
 * @property {number} memory_s s over which prices are smoothed into usual ones (GF34)
 */

/**
 * How a plant weighs what it could do; see economy.mjs.
 * @typedef {object} Decisions
 * @property {{base: number, hunger: number}} rates interest, 1/s
 * @property {number} horizon_s time over which supply is held against demand
 * @property {{water: number, energy: number}} value_min value of a plentiful resource
 * @property {{water: number, energy: number}} scarcity how much more a shortage of the resource is worth
 * @property {number} recover_share share of what a lost organ or project cost that returns to the store
 * @property {number} candidates placements a place compares
 * @property {number} leaf_size area, in full-size leaves, of the leaf per phyllochron for which the plant wants energy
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

const positive = [(x) => x > 0, 'above 0'];
const atLeast0 = [(x) => x >= 0, 'of at least 0'];
const share = [(x) => x >= 0 && x <= 1, 'from 0 to 1'];
/** The shape of a species: a nested object, `[check, range]` for a number, or the name of another check. */
const SHAPE = {
  name: 'name',
  phyllochron_s: positive,
  shoot_lean_deg: [(x) => x >= 0 && x <= 90, 'from 0 to 90'],
  water: { reserve_max: atLeast0, wilt_s: positive },
  roots: { uptake: atLeast0, upkeep: atLeast0, water: atLeast0, reach_mm: atLeast0, cost_power: atLeast0 },
  energy: { store_max: atLeast0, wilt_s: positive },
  seedling: { water: atLeast0, energy: atLeast0, leaf_area: positive, stem_size: positive },
  seeds: { worth: atLeast0, range_mm: atLeast0 },
  reproduction: {
    wish: positive, steepness: positive, offset: atLeast0, least: share, seed_rate: positive, reserve_s: atLeast0,
    memory_s: positive,
  },
  decisions: {
    rates: { base: positive, hunger: atLeast0 },
    horizon_s: positive,
    value_min: { water: atLeast0, energy: positive },
    scarcity: { water: atLeast0, energy: atLeast0 },
    recover_share: share,
    candidates: [(x) => Number.isInteger(x) && x >= 1, 'that is whole and at least 1'],
    leaf_size: positive,
  },
  organs: {
    leaf: {
      flows: { income: positive, photoWater: atLeast0, water: atLeast0, upkeep: atLeast0 },
      fade_s: positive,
      variants: 'names',
      reference: { sheath_m: positive, blade_m: positive, elongation_age: positive, area_factor: positive },
    },
    // Uses water, or a plant with only flowers would ask for none and its water would have no price.
    flower: {
      cost: positive, flows: { water: positive, upkeep: atLeast0 }, fade_s: positive, radius_m: positive,
      opening_age: positive, colour_age: positive, drawn: 'boolean',
    },
    // Uses water for the same reason, as a plant can live by its stem pieces alone.
    stem: {
      cost: positive, flows: { water: positive, upkeep: atLeast0 }, fade_s: positive, elongation_age: positive,
    },
  },
  axiom: 'function',
  rules: 'rules',
};
/** checkReproduction says when `reproduction` and `seeds.worth` are needed. */
const OPTIONAL_FIELDS = [
  'organs.flower', 'organs.flower.drawn', 'organs.stem', 'seedling.stem_size', 'reproduction', 'seeds.worth',
];

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const show = (value) => (typeof value === 'number' ? String(value) : JSON.stringify(value) ?? String(value));

/**
 * Whether the plants of a species live by the need to reproduce, their only goal (GF5): that gives flowers and leaves
 * their worth, by which a plant spends, drops and pays for seeds. The others, the grass, live by the rules of the GM
 * roadmap until Phase 5 gives them `reproduction` too; then this question goes, and all code for a no.
 * @param {Species} species
 * @returns {boolean}
 */
export const reproduces = ({ reproduction }) => reproduction !== undefined;

/** Calls `fail` where `reproduction` does not fit the rest of the species. */
function checkReproduction({ reproduction, roots, seeds, organs: { flower, stem } }, fail) {
  if (reproduction === undefined) {
    if (flower !== undefined) {
      fail('reproduction', 'is missing, but the species has organs.flower, whose worth comes from it; add it or ' +
        'remove organs.flower');
    }
    if (stem !== undefined) {
      fail('reproduction', 'is missing, but the species has organs.stem, whose pieces are kept and served by the ' +
        'worth that comes from it; add it, with organs.flower, or remove organs.stem');
    }
    if (seeds.worth === undefined) fail('seeds.worth', 'is missing; add it, or give the species reproduction');
    if (roots.water > 0) {
      fail('roots.water', `is ${roots.water}, but only roots of a species with reproduction use water; make it 0 or ` +
        'add reproduction');
    }
    return;
  }
  if (flower === undefined) {
    fail('reproduction', 'is stated, but the species has no organs.flower to make seeds; add that or remove ' +
      'reproduction');
  }
  if (seeds.worth !== undefined) {
    fail('seeds.worth', `is ${seeds.worth}, but seeds of a species with reproduction have no worth of their own; ` +
      'remove it');
  }
}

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
  const checks = {
    name: (value, field) => {
      if (typeof value !== 'string' || !value) fail(field, `is ${show(value)}; give a name`);
    },
    boolean: (value, field) => {
      if (typeof value !== 'boolean') fail(field, `is ${show(value)}; give true or false`);
    },
    names: (value, field) => {
      if (!Array.isArray(value) || value.length === 0 || value.some((v) => typeof v !== 'string' || !v) ||
          new Set(value).size !== value.length) {
        fail(field, `is ${show(value)}; give a non-empty array of distinct, non-empty names`);
      }
    },
    function: (value, field) => {
      if (typeof value !== 'function') fail(field, `is ${show(value)}; give a function`);
    },
    rules: (value, field) => {
      if (!isObject(value)) fail(field, 'must be an object of functions, one per symbol kind');
      for (const [kind, rule] of Object.entries(value)) {
        if (ENGINE_KINDS.includes(kind)) fail(`${field}.${kind}`, 'is a kind of the engine; rename the symbol');
        checks.function(rule, `${field}.${kind}`);
      }
    },
  };
  const check = (value, shape, field) => {
    if (typeof shape === 'string') {
      checks[shape](value, field);
    } else if (Array.isArray(shape)) {
      const [ok, range] = shape;
      if (!Number.isFinite(value) || !ok(value)) fail(field, `is ${show(value)}; give a finite number ${range}`);
    } else {
      const keys = Object.keys(shape);
      if (!isObject(value)) fail(field || 'definition', `is ${show(value)}; give an object with ${keys.join(', ')}`);
      const prefix = field && `${field}.`;
      const given = keys.filter((key) => Object.hasOwn(value, key) || !OPTIONAL_FIELDS.includes(prefix + key));
      for (const key of given) if (!Object.hasOwn(value, key)) fail(prefix + key, 'is missing; add it');
      for (const key of Object.keys(value)) {
        if (!keys.includes(key)) fail(prefix + key, `is unknown; remove it (known: ${keys.join(', ')})`);
      }
      for (const key of given) check(value[key], shape[key], prefix + key);
    }
  };
  check(species, SHAPE, '');
  if (species.seedling.stem_size !== undefined && species.organs.stem === undefined) {
    fail('seedling.stem_size', `is ${species.seedling.stem_size}, but the species has no organs.stem; add it or ` +
      'remove stem_size');
  }
  const { flows } = species.organs.leaf;
  if (!(flows.water + flows.photoWater > 0)) {
    fail('organs.leaf.flows', 'use no water; give water or photoWater above 0');
  }
  checkReproduction(species, fail);
  return species;
}

/**
 * What the species says of flowers, for a plant that holds one.
 * @param {Species} species
 * @returns {FlowerOrgan}
 * @throws {SpeciesError} if it has none
 */
export function flowerOf({ name, organs: { flower } }) {
  if (flower === undefined) {
    throw new SpeciesError(name, 'organs.flower', 'is missing; the plant holds a flower or could build one, so add it');
  }
  return flower;
}

/**
 * What the species says of stem pieces, for a plant that holds one.
 * @param {Species} species
 * @returns {StemOrgan}
 * @throws {SpeciesError} if it has none
 */
export function stemOf({ name, organs: { stem } }) {
  if (stem === undefined) {
    throw new SpeciesError(name, 'organs.stem', 'is missing; the plant holds a stem piece or could build one, so ' +
      'add it');
  }
  return stem;
}

/**
 * @param {Species} species
 * @param {{kind: 'L' | 'F' | 'T', size: number}} organ
 * @returns {number} energy a leaf, flower or stem piece costs at the present values of the species
 * @throws {SpeciesError} if the species has no such organ
 */
export function priceOf(species, { kind, size }) {
  if (kind === 'L') return size;
  return (kind === 'F' ? flowerOf(species) : stemOf(species)).cost * size;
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
  if (!isObject(build)) fail(`returned ${show(build)}; return a build, a list of builds or null`);
  if (typeof build.action !== 'string' || !build.action) fail(`returned action ${show(build.action)}; name it`);
  if (typeof build.produce !== 'function') fail('returned no produce function');
}

/**
 * Throws if the list of builds a rule returned cannot be the options of a place.
 * @param {Species} species
 * @param {Build[]} builds
 * @param {string} field what returned them, for the error
 * @throws {SpeciesError}
 */
export function checkOptions(species, builds, field) {
  if (builds.length === 0) {
    throw new SpeciesError(species.name, field, 'returned an empty list; return null for no offer');
  }
  for (const build of builds) checkBuild(species, build, field);
  const actions = builds.map(({ action }) => action);
  if (new Set(actions).size === actions.length) return;
  throw new SpeciesError(species.name, field, `returned options with the actions ${actions.join(', ')}; give each ` +
    'its own');
}

/**
 * Throws unless a place that builds a stem piece on its own shoot is the last symbol of that shoot (GF28).
 * @param {Species} species
 * @param {PlantSymbol[]} symbols the plant's string
 * @param {SpeciesSymbol} place
 * @param {string} name the rule and action, for the error
 * @throws {SpeciesError}
 */
export function checkEndsShoot(species, symbols, place, name) {
  const next = symbols[symbols.indexOf(place) + 1];
  if (next === undefined || next.kind === ']') return;
  throw new SpeciesError(species.name, name, 'makes a stem piece in the middle of a shoot, where ' +
    `${next.kind === '[' ? 'a side shoot' : `a symbol ${next.kind}`} follows its place; put the piece in brackets, ` +
    'as a side shoot [ S T ... ], or the place last on its shoot');
}

/** Difference in size that is rounding. */
const SIZE_TOLERANCE = 1e-9;

/**
 * Throws unless the leaves and stem pieces of a new plant have the sizes the species states, which is what a parent
 * pays for.
 * @param {Species} species
 * @param {PlantSymbol[]} symbols checked ones, produced by the axiom
 * @throws {SpeciesError}
 */
export function checkSeedling(species, symbols) {
  const { leaf_area: leafArea, stem_size: stemSize = 0 } = species.seedling;
  for (const [field, kind, stated] of [['leaf_area', 'L', leafArea], ['stem_size', 'T', stemSize]]) {
    const produced = symbols.reduce((sum, symbol) => (symbol.kind === kind ? sum + symbol.size : sum), 0);
    if (Math.abs(produced - stated) <= SIZE_TOLERANCE) continue;
    throw new SpeciesError(species.name, `seedling.${field}`, `is ${stated}, but the axiom produced ${kind} symbols ` +
      `of size ${produced} in all; state that size and let no draw change it`);
  }
}

const SHOOT_NUMBERS = ['order', 'azimuth', 'splay'];
const LEAF_NUMBERS = ['rank', 'size', 'azimuth', 'angle_offset', 'scale', 'sheath_m', 'phase', 'variant'];
const FLOWER_NUMBERS = ['rank', 'size', 'azimuth', 'splay', 'turn', 'stalk_m', 'phase'];
const STEM_NUMBERS = ['length_m', 'thickness_m', 'azimuth', 'splay', 'size'];
const NO_NUMBERS = [];

/** The parameters a produced symbol of `kind` must have as finite numbers. */
function numbersOf(kind) {
  if (kind === 'S') return SHOOT_NUMBERS;
  if (kind === 'L') return LEAF_NUMBERS;
  if (kind === 'F') return FLOWER_NUMBERS;
  return kind === 'T' ? STEM_NUMBERS : NO_NUMBERS;
}

/** @returns {boolean} whether it is the kind of a leaf, a flower or a stem piece */
const isOrganKind = (kind) => kind === 'L' || kind === 'F' || kind === 'T';

/** @returns {boolean} whether the symbol is a leaf, a flower or a stem piece */
export const isOrgan = ({ kind }) => isOrganKind(kind);

/**
 * Throws if `symbols`, produced by a build, are not a well-formed piece of a shoot: known kinds, finite parameters,
 * exactly one leaf, flower or stem piece, and every side shoot as `[`, `S`, ..., `]`. With `axiom` they must be a whole
 * plant: `S` first, at least a leaf, any stem pieces, and no flower, which a seed's price does not know.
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
  let depth = 0;
  let leaves = 0;
  let flowers = 0;
  let pieces = 0;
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
    } else if (kind === 'S' && !axiom && !isOrganKind(symbols[i + 1]?.kind)) {
      fail('produced a side shoot that does not begin with a leaf, flower or stem piece; put its L, F or T right ' +
        'after its S');
    } else if (kind === 'F' && species.organs.flower === undefined) {
      fail('produced an F, but the species has no organs.flower; add it');
    } else if (kind === 'T' && species.organs.stem === undefined) {
      fail('produced a T, but the species has no organs.stem; add it');
    } else if (kind !== 'S' && !isOrganKind(kind) &&
        !(typeof kind === 'string' && Object.hasOwn(species.rules, kind))) {
      fail(`produced a symbol of kind ${show(kind)}, which has no rule`);
    }
    for (const param in symbol) {
      const value = symbol[param];
      if (value === undefined || value === null || (typeof value === 'number' && !Number.isFinite(value)) ||
          (Array.isArray(value) && !value.every(Number.isFinite))) {
        fail(`produced ${kind}.${param} = ${String(value)}; give a finite value`);
      }
    }
    for (const param of numbersOf(kind)) {
      if (!Number.isFinite(symbol[param])) fail(`produced ${kind} without a finite ${param}`);
    }
    if (kind === 'S' && !(Array.isArray(symbol.base) && symbol.base.length === 3)) {
      fail(`produced S.base ${show(symbol.base)}; give [x, y, z]`);
    }
    if (isOrganKind(kind) && !(symbol.size > 0 && symbol.size <= 1)) {
      fail(`produced ${kind}.size ${symbol.size}; give a size above 0, at most 1`);
    }
    if (kind === 'F') {
      flowers++;
      if (!(symbol.splay >= 0 && symbol.splay <= Math.PI / 2)) {
        fail(`produced F.splay ${symbol.splay}; give an angle from 0 to pi / 2, and turn it by its azimuth`);
      }
      if (!(symbol.stalk_m >= 0)) fail(`produced F.stalk_m ${symbol.stalk_m}; give a length of at least 0`);
    }
    if (kind === 'T') {
      pieces++;
      for (const param of ['length_m', 'thickness_m']) {
        if (!(symbol[param] > 0)) fail(`produced T.${param} ${symbol[param]}; give a length above 0`);
      }
      // A leaf record cannot show a leaf whose axis points below the horizontal.
      if (!(symbol.splay >= 0 && symbol.splay <= Math.PI / 2)) {
        fail(`produced T.splay ${symbol.splay}; give an angle from 0 to pi / 2, and turn it by its azimuth`);
      }
    }
    if (kind === 'L') {
      leaves++;
      const count = species.organs.leaf.variants.length;
      if (!Number.isInteger(symbol.variant) || symbol.variant < 0 || symbol.variant >= count) {
        fail(`produced L.variant ${symbol.variant}; give an index from 0 to ${count - 1}`);
      }
    }
  }
  if (depth !== 0) fail('produced a [ without a ]');
  if (axiom && leaves === 0) fail('produced no leaf; a plant starts with at least one');
  if (axiom && flowers > 0) fail('produced an F; a plant starts without flowers');
  if (!axiom && leaves + flowers + pieces !== 1) {
    fail(`produced ${leaves + flowers + pieces} leaves, flowers and stem pieces; a build makes exactly one`);
  }
}
