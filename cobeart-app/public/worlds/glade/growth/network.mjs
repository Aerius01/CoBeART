// Water and energy in a plant's network of stem pieces. Water is pushed up from the roots and loses pressure on its way
// with the flow; energy lies in one store at the base. The functions that take a plant write on its pieces and organs.
// Flows are per s, energy in full-size leaves. Pure module.

import { organWater } from './species.mjs';
import { organsOf } from './tree.mjs';

/** @typedef {import('./tree.mjs').Soil} Soil */

/** @typedef {import('./tree.mjs').Tree & {rings: number, energy: number}} Plant `rings` of roots, a whole number */
/**
 * What this module writes on every piece.
 * @typedef {object} PieceFlows
 * @property {boolean} isServed whether it gets water; of the crown, whether the roots do
 * @property {number} draw water that it and its organs take out of the stem
 * @property {number} flow water that passes it: its own draw and all above
 * @property {number} pressure of water at its end, 1 in wet ground without flow
 * @property {number} resistance of the way from the ground to its end: pressure lost per flow
 * @property {number} drain energy that its branch takes from below, negative if it gives; only with a resistance
 * @property {number} charge pressure of energy at its end
 */
/**
 * What this module reads and writes on every organ.
 * @typedef {object} OrganFlows
 * @property {number} light read, of a leaf: what it catches now, 1 for a full-grown one of the species unshaded
 * @property {boolean} makesEnergy read, of a leaf: whether it photosynthesises this turn
 * @property {number} need water
 * @property {boolean} isServed
 * @property {number} made energy
 * @property {number} missedEnergy share of its upkeep, 0 to 1
 */
/** @typedef {import('./tree.mjs').Organ & OrganFlows} Organ */

/** Water pressure below which an organ or a piece gets none. It is what limits the length of a stem. */
export const LEAST_PRESSURE = 0.2;
/** Mean fill of the ground from which it gives its full pressure: roots only feel ground that is rather dry. */
const FULL_WETNESS = 0.4;
/** Energy pressure below which nothing reaches an organ. */
const LEAST_CHARGE = 0.05;
/** Share of the store that gives the full energy pressure: only a store that runs low is felt. */
const FULL_CHARGE_STORE = 0.25;

// Water

/**
 * @param {number} wetness mean fill of the ground, 0 to 1
 * @returns {number} the pressure it gives, 0 to 1
 */
export const atBase = (wetness) => Math.min(1, wetness / FULL_WETNESS);

/** @param {Soil} soil @returns {Soil} the same as if it were full, with the share it gives now */
export const asFull = (soil) => ({ ...soil, wetness: 1 });

/** `rootUse` is the water the roots themselves take. */
function solveFlows({ pieces, rings, species: { root, stem } }, pressure, rootUse) {
  if (rings === 0) {
    for (const piece of pieces) Object.assign(piece, { flow: 0, pressure: 0, resistance: Infinity });
    return 0;
  }
  for (const piece of pieces) piece.flow = piece.draw;
  for (let i = pieces.length - 1; i > 0; i--) pieces[i].parent.flow += pieces[i].flow;
  const [crown] = pieces;
  const total = crown.flow + rootUse;
  crown.resistance = 1 / (root.conductance * rings);
  crown.pressure = pressure - total * crown.resistance;
  for (let i = 1; i < pieces.length; i++) {
    const piece = pieces[i];
    const own = stem.resistance * piece.length_m;
    piece.resistance = piece.parent.resistance + own;
    piece.pressure = piece.parent.pressure - own * piece.flow;
  }
  return total;
}

/**
 * Writes `flow`, `pressure` and `resistance` of every piece from its `draw`. Without rings nothing can be drawn: no
 * flow, no pressure, and a resistance of Infinity.
 * @param {Plant} plant
 * @param {number} pressure of the ground, from atBase
 * @returns {number} water per s out of the ground, with what the roots use themselves
 */
export const solvePressure = (plant, pressure) =>
  solveFlows(plant, pressure, plant.species.root.water * plant.rings);

const pieceWater = ({ stem }, { length_m: length }) => stem.water * length;

const waterNeed = (species, { kind, makesEnergy }) =>
  organWater(species, kind) * (kind === 'flower' || makesEnergy ? 1 : 1 - species.leaf.photo_share);

/**
 * Gives water to all if ground and pressure allow. In a shortage the roots come first, then the organs by rank, each
 * with the pieces it hangs from, then the pieces left over, or a bare tip would wither although there is water for it.
 * Writes `need` and `isServed` of the organs and all that PieceFlows says of water.
 * @param {Plant} plant
 * @param {Soil} soil
 * @param {(organ: Organ) => number} rankOf worth per water; only asked in a shortage, equal ones go by their pieces
 * @returns {{drunk: number, areRootsServed: boolean}} water per s; nothing is served when the roots are not
 */
export function serveWater(plant, soil, rankOf) {
  const { pieces, species } = plant;
  const [crown] = pieces;
  const organs = organsOf(plant);
  const pressure = atBase(soil.wetness);
  let drunk = 0;
  /** Solves for what is served now and says whether ground and pressure allow it. */
  const holds = () => {
    drunk = solvePressure(plant, pressure);
    return drunk <= soil.share && pieces.every((piece) => !piece.isServed || piece.pressure >= LEAST_PRESSURE);
  };

  for (const piece of pieces) Object.assign(piece, { draw: pieceWater(species, piece), isServed: true });
  for (const organ of organs) {
    organ.need = waterNeed(species, organ);
    organ.isServed = true;
    organ.piece.draw += organ.need;
  }
  if (holds()) return { drunk, areRootsServed: true };

  for (const piece of pieces) Object.assign(piece, { draw: 0, isServed: false });
  for (const organ of organs) organ.isServed = false;
  crown.isServed = true;
  if (!holds()) {
    crown.isServed = false;
    return { drunk: solveFlows(plant, pressure, 0), areRootsServed: false };
  }

  /** Adds `need` at `top` and the unserved pieces below it, and takes them back if that is too much. */
  const serve = (top, need) => {
    const drawBefore = top.draw;
    const added = [];
    for (let piece = top; !piece.isServed; piece = piece.parent) {
      piece.isServed = true;
      piece.draw = pieceWater(species, piece);
      added.push(piece);
    }
    top.draw += need;
    const isEnough = holds();
    if (!isEnough) {
      for (const piece of added) Object.assign(piece, { draw: 0, isServed: false });
      top.draw = drawBefore;
    }
    return isEnough;
  };
  // Flows only grow as more is served, so what was refused once could not be served later: one pass is enough.
  const ranked = organs.map((organ) => ({ organ, rank: rankOf(organ) })).sort((a, b) => b.rank - a.rank);
  for (const { organ } of ranked) organ.isServed = serve(organ.piece, organ.need);
  for (const piece of pieces) if (!piece.isServed && piece.parent.isServed) serve(piece, 0);
  return { drunk: solvePressure(plant, pressure), areRootsServed: true };
}

/**
 * The pressure that every piece would have with each leaf that gets water photosynthesising. A young leaf leaves it off
 * until it catches light and then drinks more, which a plan must allow for.
 * @param {Plant} plant as serveWater left it, and left so
 * @param {Soil} soil not only the one it was served from
 * @returns {Map<import('./tree.mjs').Piece, number>}
 */
export function pressuresAtFullNeed(plant, soil) {
  const { pieces, species } = plant;
  const before = pieces.map(({ draw, flow, pressure }) => ({ draw, flow, pressure }));
  for (const { piece, kind, need, isServed } of organsOf(plant)) {
    if (isServed) piece.draw += waterNeed(species, { kind, makesEnergy: true }) - need;
  }
  solveFlows(plant, atBase(soil.wetness), pieces[0].isServed ? species.root.water * plant.rings : 0);
  const pressures = new Map(pieces.map((piece) => [piece, piece.pressure]));
  // Not solved again: that would need the ground which the plant was served from, and this one may be another.
  pieces.forEach((piece, i) => Object.assign(piece, before[i]));
  return pressures;
}

/**
 * Water per s that the plant could take up with `rings`, what the roots use included: its present flows, scaled by how
 * much further the pressure on the way to its organs could fall (their mean, weighted by need). Losses grow in step
 * with the flow, so this counts the stems too. While no organ drinks there is no way to measure, and it is what the
 * roots alone let through.
 * @param {Plant} plant as serveWater left it
 * @param {Soil} soil for that number of rings
 * @param {number} rings
 * @returns {number} at most the share of the soil; 0 where the roots themselves would not be served
 */
export function supplyWith(plant, soil, rings) {
  const { pieces: [crown], species: { root } } = plant;
  const fall = atBase(soil.wetness) - LEAST_PRESSURE - root.water / root.conductance;
  if (rings === 0 || fall <= 0) return 0;
  const conductance = root.conductance * rings;
  let needed = 0;
  let scaled = 0;
  for (const { piece, need, isServed } of organsOf(plant)) {
    if (!isServed) continue;
    const loss = crown.flow / conductance + crown.pressure - piece.pressure;
    needed += need;
    scaled += need * fall / loss;
  }
  const aboveRoots = needed > 0 ? crown.flow * scaled / needed : conductance * fall;
  return Math.min(soil.share, root.water * rings + aboveRoots);
}

// Energy

/** @param {Plant} plant @returns {number} the most energy it can hold */
export const storeOf = ({ pieces, rings, species: { store } }) =>
  pieces.reduce((sum, { length_m: length }) => sum + store.per_m * length, store.base + store.per_ring * rings);

const organUpkeep = ({ leaf, flower }, { kind }) => (kind === 'flower' ? flower.upkeep : leaf.upkeep * leaf.size);

/** @param {Plant} plant @returns {number} energy per s that keeps its roots, pieces and organs alive */
export function upkeepOf(plant) {
  const { pieces, rings, species } = plant;
  const stems = pieces.reduce((sum, { length_m: length }) => sum + species.stem.upkeep * length, 0);
  return organsOf(plant).reduce((sum, organ) => sum + organUpkeep(species, organ),
    species.root.upkeep * rings + stems);
}

/** Writes `made` of every organ. Returns their sum. */
function makeEnergy({ leaf }, organs) {
  let income = 0;
  for (const organ of organs) {
    const isMaking = organ.kind === 'leaf' && organ.isServed && organ.makesEnergy;
    organ.made = isMaking ? leaf.income * leaf.size * organ.light * organ.health : 0;
    income += organ.made;
  }
  return income;
}

/** Writes `charge` of every piece: the fill of the store, less what shortfalls and surpluses change on their way. */
function solveCharge(plant, organs) {
  const { pieces, energy, species } = plant;
  const { energy_resistance: resistance, upkeep } = species.stem;
  const full = FULL_CHARGE_STORE * storeOf(plant);
  const charge = energy >= full ? 1 : energy / full;
  for (const piece of pieces) piece.charge = charge;
  if (resistance === 0) return;
  for (const piece of pieces) piece.drain = upkeep * piece.length_m;
  for (const organ of organs) organ.piece.drain += organUpkeep(species, organ) - organ.made;
  for (let i = pieces.length - 1; i > 0; i--) pieces[i].parent.drain += pieces[i].drain;
  for (let i = 1; i < pieces.length; i++) {
    const piece = pieces[i];
    piece.charge = piece.parent.charge - resistance * piece.length_m * piece.drain;
  }
}

/**
 * Makes energy in the leaves that serveWater served, pays the upkeep as far as the store goes and keeps what fits; a
 * store that is above its limit already is not cut. The energy afterwards is that before + made - paid - lost.
 * Writes `charge` of the pieces (before the payment) and `made` and `missedEnergy` of the organs.
 * @param {Plant} plant its `energy` is changed
 * @param {number} dt s
 * @returns {{income: number, upkeep: number, made: number, paid: number, lost: number, missed: number}} `income` and
 *   `upkeep` per s; `made`, `paid` and `lost` (to a full store) in this turn; `missed`: the unpaid share of the upkeep
 */
export function spendEnergy(plant, dt) {
  const { species, energy } = plant;
  const organs = organsOf(plant);
  const income = makeEnergy(species, organs);
  const upkeep = upkeepOf(plant);
  solveCharge(plant, organs);

  const made = income * dt;
  const due = upkeep * dt;
  const paid = Math.min(energy + made, due);
  const left = energy + made - paid;
  plant.energy = Math.min(left, Math.max(storeOf(plant), energy));
  const missed = due > 0 ? 1 - paid / due : 0;
  for (const organ of organs) {
    const isCutOff = species.stem.energy_resistance > 0 && organ.piece.charge < LEAST_CHARGE;
    organ.missedEnergy = isCutOff ? 1 : missed;
  }
  return { income, upkeep, made, paid, lost: left - plant.energy, missed };
}
