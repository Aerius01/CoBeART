// A living plant: its energy and the step that pays, starves, kills and builds (GE7 to GE9, GE12, GE13, GE29 to GE37).
// stepPlant changes the plant in place. Amounts are arrays with one number per resource of the species.

import { nextFloat, seedRng } from '../sim/rng.mjs';
import { chooseBuild } from './decision.mjs';
import { snapshotPose } from './pose.mjs';
import { dropEmptyShoots, formatString, indexShoots, speciesSymbolsAfter } from './string.mjs';
import { AMOUNT_TOLERANCE, checkBuild, checkSymbols, SpeciesError } from './species.mjs';

/** A missed share of upkeep this small is rounding, not hunger. */
const MISS_TOLERANCE = 1e-9;
/** Health this low is zero but for rounding. */
const HEALTH_TOLERANCE = 1e-12;
/** Seconds by which summed time steps may fall short of a duration. */
const TIME_TOLERANCE = 1e-9;

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./species.mjs').Build} Build */
/** @typedef {import('./species.mjs').PlantSymbol} PlantSymbol */
/** @typedef {import('./species.mjs').Leaf} Leaf */

/**
 * @typedef {object} Plant
 * @property {PlantSymbol[]} symbols the string
 * @property {import('./string.mjs').Shoot[]} shoots index of the string
 * @property {Leaf[]} leaves every leaf of the string, youngest first
 * @property {number[]} reserve
 * @property {number} time s since creation
 * @property {number} lastDt the last step's dt, for posing
 * @property {number} clock age in phyllochrons: the sum of dt / phyllochron_s of its steps. A leaf's `birth` is on it,
 *   so stepping with another phyllochron_s does not re-age the leaves.
 * @property {number} lastClock what the last step added to `clock`, for posing
 * @property {boolean} dead no living leaf
 * @property {boolean} gone dead and its last leaf removed
 * @property {{place: number, action: string} | null} pending the build being saved for: its place and action
 * @property {Uint32Array} rng
 * @property {number} nextSeq
 * @property {Float64Array} pose what poseLeaves reads of the shoots and leaves, in the layout of pose.mjs. Derived:
 *   createPlant and every stepPlant rebuild it, so a leaf changed by hand shows only after the next step.
 */

/**
 * @typedef {object} StepResult
 * @property {number[]} consumed per resource
 * @property {number} births leaves born
 * @property {number} deaths leaves that died
 */

const drawFrom = (plant) => () => nextFloat(plant.rng, plant.rng);

/**
 * @param {Leaf} leaf
 * @returns {boolean} false from its death on, while it still fades
 */
export const isAlive = (leaf) => leaf.death === null;

/**
 * @param {Plant} plant
 * @returns {number} the summed size of the living leaves, in full-size leaves
 */
export function livingSize(plant) {
  let size = 0;
  for (const leaf of plant.leaves) {
    if (isAlive(leaf)) size += leaf.size;
  }
  return size;
}

/** Whether `amounts` pay `cost` up to rounding, per resource; a resource that costs nothing never blocks. */
function canPay(amounts, cost) {
  return cost.every((c, i) => c === 0 || c <= amounts[i] * (1 + AMOUNT_TOLERANCE));
}

/** Replaces the plant's string and what is derived from it. */
function rewrite(plant, symbols) {
  plant.symbols = symbols;
  plant.shoots = indexShoots(symbols);
  plant.leaves = symbols.filter((s) => s.kind === 'L').sort((a, b) => b.seq - a.seq);
}

/** An engine leaf from a produced one. Every field by name, not spread, so that all leaves share one memory layout. */
function createLeaf({ kind, rank, size, azimuth, angle_offset, scale, sheath_m, phase, variant }, seq, birth, health,
  missed, credit) {
  return {
    kind, rank, size, azimuth, angle_offset, scale, sheath_m, phase, variant, seq,
    birth, death: null, health, prevHealth: health, missed, credit,
  };
}
// Holds fractions and is made before any plant, so V8 stores these fields as doubles from the start and the first
// hungry leaf does not change the layout of all leaves. Exported to stay referenced: otherwise V8 may drop the layout
// in a garbage collection when no leaf is left.
export const LAYOUT_LEAF = createLeaf({ kind: 'L', rank: 1, size: 0.5, azimuth: 0.5, angle_offset: 0.5, scale: 0.5,
  sheath_m: 0.5, phase: 0.5, variant: 0 }, 0, 0.5, 0.5, 0.5, [0.5]);

/** Copies the produced symbols into engine symbols: numbered in order, leaves born now and healthy. */
function adopt(plant, species, produced) {
  return produced.map((symbol) => {
    const seq = plant.nextSeq++;
    if (symbol.kind !== 'L') return { ...symbol, seq };
    return createLeaf(symbol, seq, plant.clock, 1, 0, species.resources.map(() => 0));
  });
}

/** Pays `build` from the reserve and returns its symbols and the part of the cost that no leaf holds. */
function pay(plant, species, build, field, axiom = false) {
  const produced = build.produce(drawFrom(plant));
  checkSymbols(species, produced, `${field} (${build.action})`, axiom);
  const leaves = produced.filter((s) => s.kind === 'L');
  const leafSize = leaves.reduce((sum, leaf) => sum + leaf.size, 0);
  const excess = build.cost.map((cost, i) => {
    const held = species.organs.leaf.cost[i] * leafSize;
    if (cost < held * (1 - AMOUNT_TOLERANCE)) {
      throw new SpeciesError(species.name, `${field} (${build.action})`,
        `costs ${cost}, less than the ${held} its leaves hold; raise the build's cost`);
    }
    plant.reserve[i] -= cost;
    return cost - held;
  });
  return { symbols: adopt(plant, species, produced), excess, births: leaves.length };
}

/**
 * A new plant: pays and builds the axiom at once, so it starts with a leaf. The rest of `energy` is its reserve.
 * @param {Species} species a validated species
 * @param {number} seed integer in [0, 2^32 - 1]
 * @param {number[]} energy per resource
 * @returns {Plant}
 */
export function createPlant(species, seed, energy) {
  if (!Array.isArray(energy) || energy.length !== species.resources.length ||
      !energy.every((v) => v >= 0 && Number.isFinite(v))) {
    throw new Error(`createPlant: energy is ${JSON.stringify(energy)}; ` +
      `give ${species.resources.length} finite amounts of at least 0`);
  }
  const plant = {
    symbols: [], shoots: [], leaves: [], reserve: [...energy], time: 0, lastDt: 0, clock: 0, lastClock: 0, dead: false,
    gone: false, pending: null, rng: seedRng(seed), nextSeq: 0, pose: new Float64Array(0),
  };
  const build = species.axiom(drawFrom(plant));
  checkBuild(species, build, 'axiom');
  if (!canPay(energy, build.cost)) {
    throw new Error(`createPlant: energy ${energy} cannot pay the axiom of ${species.name}, which costs ${build.cost}`);
  }
  rewrite(plant, pay(plant, species, build, 'axiom', true).symbols);
  snapshotPose(plant);
  return plant;
}

/**
 * What the plant can take from the ground over `dt`, per resource.
 * @param {Plant} plant
 * @param {Species} species
 * @param {number} dt s
 * @returns {number[]}
 */
export function demand(plant, species, dt) {
  if (plant.dead) return species.resources.map(() => 0);
  const size = livingSize(plant);
  return plant.reserve.map((reserve, i) => Math.min(species.absorb_max[i] * dt,
    Math.max(0, species.reserve_max[i] - reserve) + species.organs.leaf.upkeep[i] * size * dt));
}

/** Removes leaves that have finished fading, then the shoots this empties. */
function removeFaded(plant, species) {
  const { fade_s: fade } = species.organs.leaf;
  const faded = (s) => s.kind === 'L' && !isAlive(s) && plant.time - s.death >= fade - TIME_TOLERANCE;
  if (!plant.leaves.some(faded)) return;
  rewrite(plant, dropEmptyShoots(plant.symbols.filter((s) => !faded(s))));
  plant.gone = plant.leaves.length === 0;
}

/**
 * Pays upkeep over `dt`, youngest leaf first over the whole plant, each from its own credit and then the reserve.
 * Leaves each living leaf's missed share in `missed`.
 */
function payUpkeep(plant, species, dt, consumed) {
  const { upkeep } = species.organs.leaf;
  for (const leaf of plant.leaves) {
    if (!isAlive(leaf)) continue;
    let miss = 0;
    for (let i = 0; i < upkeep.length; i++) {
      const need = upkeep[i] * leaf.size * dt;
      if (need <= 0) continue;
      const fromCredit = Math.min(need, leaf.credit[i]);
      const fromReserve = Math.max(0, Math.min(need - fromCredit, plant.reserve[i]));
      leaf.credit[i] -= fromCredit;
      plant.reserve[i] -= fromReserve;
      consumed[i] += fromCredit + fromReserve;
      miss = Math.max(miss, (need - fromCredit - fromReserve) / need);
    }
    leaf.missed = miss > MISS_TOLERANCE ? miss : 0;
  }
}

/** In each shoot the oldest living leaf wilts by the largest share any of the shoot's leaves missed. */
function wilt(plant, species, dt) {
  for (const { leaves } of plant.shoots) {
    let oldest = null;
    let miss = 0;
    for (const leaf of leaves) {
      if (!isAlive(leaf)) continue;
      oldest ??= leaf;
      miss = Math.max(miss, leaf.missed);
    }
    if (miss === 0) continue;
    const health = oldest.health - (dt / species.organs.leaf.wilt_s) * miss;
    oldest.health = health > HEALTH_TOLERANCE ? health : 0;
  }
}

/**
 * Kills the leaves at health 0: their share goes to the next younger living leaf of the shoot, else the reserve, and
 * their buds go with them. Returns the number of deaths.
 */
function kill(plant, species, consumed) {
  const { cost, transfer_share: share } = species.organs.leaf;
  const removed = new Set();
  let deaths = 0;
  for (const { leaves } of plant.shoots) {
    for (let k = 0; k < leaves.length; k++) {
      const leaf = leaves[k];
      if (!isAlive(leaf) || leaf.health > 0) continue;
      deaths++;
      leaf.death = plant.time;
      const heir = leaves.slice(k + 1).find(isAlive);
      for (let i = 0; i < cost.length; i++) {
        const passed = share * cost[i] * leaf.size + leaf.credit[i];
        if (heir) heir.credit[i] += passed;
        else plant.reserve[i] += passed;
        consumed[i] += (1 - share) * cost[i] * leaf.size;
        leaf.credit[i] = 0;
      }
      for (const symbol of speciesSymbolsAfter(plant.symbols, leaf)) removed.add(symbol);
    }
  }
  if (deaths > 0) removeSymbols(plant, removed);
  return deaths;
}

function removeSymbols(plant, removed) {
  if (removed.size === 0) return;
  rewrite(plant, plant.symbols.filter((s) => !removed.has(s)));
}

/** Shoots without living leaves lose their species symbols; a plant without any is dead and loses what it holds. */
function retire(plant, consumed) {
  const removed = new Set();
  let alive = false;
  for (const { leaves, others } of plant.shoots) {
    if (leaves.some(isAlive)) alive = true;
    else for (const symbol of others) removed.add(symbol);
  }
  removeSymbols(plant, removed);
  if (alive) return;
  plant.dead = true;
  plant.pending = null;
  // A dead leaf's credit was passed on at its death, so only the reserve is left to lose.
  for (let i = 0; i < plant.reserve.length; i++) {
    consumed[i] += plant.reserve[i];
    plant.reserve[i] = 0;
  }
}

/** Every legal build of the plant now, one per species symbol whose rule offers; only that of `place` if given. */
function collectOffers(plant, species, place = null) {
  const offers = [];
  for (const { symbol: shoot, leaves, others } of plant.shoots) {
    // A shoot produced without a leaf offers nothing and loses its symbols at the next step.
    if (others.length === 0 || leaves.length === 0) continue;
    const newest = leaves[leaves.length - 1];
    const ctx = { species, shoot, newestRank: newest.rank, newestAge: plant.clock - newest.birth };
    for (const symbol of others) {
      if (place !== null && symbol.seq !== place) continue;
      const field = `rules.${symbol.kind}`;
      if (!Object.hasOwn(species.rules, symbol.kind)) {
        throw new SpeciesError(species.name, field, 'is missing; the plant holds a symbol of this kind');
      }
      const build = species.rules[symbol.kind](symbol, ctx);
      if (build === null) continue;
      checkBuild(species, build, field);
      offers.push({ ...build, place: symbol.seq, symbol, field });
    }
  }
  return offers;
}

/** Builds the chosen offer, again and again, until nothing is legal or the choice cannot be paid yet (GE29). */
function grow(plant, species, consumed) {
  let births = 0;
  for (;;) {
    const place = plant.pending?.place ?? null;
    // A pending build is kept while its place offers, so only that place is asked. An economy that reconsiders at every
    // step must drop this shortcut.
    let offers = collectOffers(plant, species, place);
    if (place !== null && offers.length === 0) offers = collectOffers(plant, species);
    const offer = chooseBuild(offers, place, drawFrom(plant));
    plant.pending = offer ? { place: offer.place, action: offer.action } : null;
    if (!offer || !canPay(plant.reserve, offer.cost)) return births;
    const paid = pay(plant, species, offer, offer.field);
    rewrite(plant, plant.symbols.toSpliced(plant.symbols.indexOf(offer.symbol), 1, ...paid.symbols));
    paid.excess.forEach((amount, i) => {
      consumed[i] += amount;
    });
    births += paid.births;
    plant.pending = null;
  }
}

/**
 * Advances the plant by `dt` with what the ground gave, changing it in place. For every step
 * `taken = change of plantEnergy + consumed`. It may be stepped with another species at any time; one with another
 * `leaf.cost` reprices the living leaves, so `plantEnergy` changes with it.
 * @param {Plant} plant
 * @param {Species} species
 * @param {number[]} taken per resource
 * @param {number} dt s
 * @returns {StepResult}
 */
export function stepPlant(plant, species, taken, dt) {
  if (!(dt >= 0 && Number.isFinite(dt))) throw new Error(`stepPlant: dt is ${dt}; give seconds of at least 0`);
  if (taken.length !== plant.reserve.length || !taken.every((v) => v >= 0 && Number.isFinite(v))) {
    throw new Error(`stepPlant: taken is [${taken}]; give ${plant.reserve.length} finite amounts of at least 0`);
  }
  removeFaded(plant, species);
  taken.forEach((amount, i) => {
    plant.reserve[i] += amount;
  });
  plant.time += dt;
  plant.lastDt = dt;
  plant.lastClock = dt / species.phyllochron_s;
  plant.clock += plant.lastClock;
  for (const leaf of plant.leaves) leaf.prevHealth = leaf.health;
  const consumed = plant.reserve.map(() => 0);
  payUpkeep(plant, species, dt, consumed);
  wilt(plant, species, dt);
  const deaths = kill(plant, species, consumed);
  retire(plant, consumed);
  const births = plant.dead ? 0 : grow(plant, species, consumed);
  snapshotPose(plant);
  return { consumed, births, deaths };
}

/**
 * Reserve, credits and the costs of the living leaves, per resource.
 * @param {Plant} plant
 * @param {Species} species
 * @returns {number[]}
 */
export function plantEnergy(plant, species) {
  const energy = [...plant.reserve];
  const { cost } = species.organs.leaf;
  for (const { leaves } of plant.shoots) {
    for (const leaf of leaves) {
      if (!isAlive(leaf)) continue;
      for (let i = 0; i < energy.length; i++) energy[i] += leaf.credit[i] + cost[i] * leaf.size;
    }
  }
  return energy;
}

/**
 * @param {Plant} plant
 * @returns {string} such as `S0 L3 B3 [S1 L1 A2] L4 A5`
 */
export function plantString(plant) {
  return formatString(plant.symbols);
}

/**
 * Every leaf in the string, fading ones included: the most records poseLeaves writes.
 * @param {Plant} plant
 * @returns {number}
 */
export function leafCount(plant) {
  return plant.leaves.length;
}
