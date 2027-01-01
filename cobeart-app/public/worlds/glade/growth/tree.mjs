// A plant's network of stem pieces with their leaves and flowers, without light, water or energy. Lengths in m, in
// plant coordinates with the crown at the origin. The list of pieces keeps parents before children, so one pass up and
// one pass down solve any sum over the network. The functions that take a tree change it in place.

import { nextFloat, seedRng } from '../sim/rng.mjs';
import { allows } from './species.mjs';

/** @typedef {import('./species.mjs').Species} Species */

/**
 * @typedef {object} Piece
 * @property {Piece | null} parent null for the crown
 * @property {Piece[]} kids
 * @property {[number, number, number]} end
 * @property {number} azimuth rad
 * @property {number} splay rad from the vertical
 * @property {number} length_m 0 for the crown
 * @property {number} place from 1 on its axis, 0 for the crown
 * @property {number} order 0 is the main axis
 * @property {number} turn azimuth its axis's leaves count from
 * @property {number} jitter of its leaf's azimuth
 * @property {number} birth s
 * @property {number} health
 * @property {LeafOrgan | null} leaf
 * @property {FlowerOrgan | null} flower
 * @property {{leaf: number, flower: number, stem: number, branch: number}} paid energy paid towards what is not built
 */

/** @typedef {{azimuth: number, angle_offset: number, scale: number, sheath_m: number}} LeafShape for placeBlade */
/**
 * @typedef {{size: number, azimuth: number, splay: number, turn: number, stalk_m: number}} FlowerShape for placeFlower
 */
/**
 * @typedef {object} OrganState
 * @property {Piece} piece
 * @property {number} birth s
 * @property {number} health
 * @property {number} slot in the plant's blades, -1 until it has one
 */
/** @typedef {OrganState & LeafShape & {kind: 'leaf'}} LeafOrgan */
/** @typedef {OrganState & FlowerShape & {kind: 'flower'}} FlowerOrgan */
/** @typedef {LeafOrgan | FlowerOrgan} Organ */

/**
 * All that chance decides about a piece and its leaf.
 * @typedef {{azimuth: number, splay: number, turn: number, jitter: number}} Direction
 */

/** @typedef {{wetness: number, share: number}} Soil mean fill of the cells from 0 to 1, water per s to be taken */
/**
 * What the world hands a plant for its turn.
 * @typedef {object} Around
 * @property {import('../engine/light.mjs').LightMap} map
 * @property {import('../engine/light.mjs').OwnIndex} own
 * @property {import('../engine/light.mjs').PlantPlace} place
 * @property {number} time s
 * @property {Soil} soil with the plant's rings
 * @property {Soil} soilMore with one ring more
 * @property {Soil} soilLess with one ring less
 */

/**
 * The part of a plant that this module needs.
 * @typedef {object} Tree
 * @property {Readonly<Species>} species
 * @property {Piece[]} pieces the crown first
 * @property {Uint32Array} random state of the plant's own random numbers
 */

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const CROWN_SPLAY = 0.02;
const MAX_SPLAY = 1.35;
const LEAF_JITTER = 0.3;
const BUD_SPREAD = 0.6;
/** A stem's azimuth wanders by this many times its bend. */
const WANDER = 4;

const emptyPiece = () =>
  ({ kids: [], health: 1, leaf: null, flower: null, paid: { leaf: 0, flower: 0, stem: 0, branch: 0 } });

/**
 * @param {Readonly<Species>} species
 * @param {number} seed integer in [0, 2^32 - 1]
 * @param {number} time s
 * @returns {Tree} the crown alone
 */
export function createTree(species, seed, time) {
  const tree = { species, pieces: [], random: seedRng(seed) };
  const azimuth = draw(tree) * 2 * Math.PI;
  const turn = draw(tree) * 2 * Math.PI;
  tree.pieces.push({
    ...emptyPiece(), parent: null, end: [0, 0, 0], azimuth, splay: CROWN_SPLAY, length_m: 0, place: 0, order: 0, turn,
    jitter: 0, birth: time,
  });
  return tree;
}

/**
 * @param {Tree} tree
 * @returns {number} the next float in [0, 1) of its random numbers
 */
export const draw = ({ random }) => nextFloat(random, random);

const spread = (tree, width) => (2 * draw(tree) - 1) * width;

const leafAzimuth = ({ turn, place, jitter }) => turn + GOLDEN_ANGLE * place + jitter;

/** @param {string} caller */
const checkGrowth = (caller, action) => {
  if (action !== 'stem' && action !== 'branch') {
    throw new Error(`${caller}: action is "${action}"; give stem or branch`);
  }
};

/**
 * @param {Tree} tree its random numbers move on
 * @param {Piece} piece the one to grow from
 * @param {'stem' | 'branch'} action
 * @returns {Direction}
 */
export function drawDirection(tree, piece, action) {
  checkGrowth('drawDirection', action);
  const { stem, rules } = tree.species;
  if (action === 'stem') {
    const splay = Math.min(MAX_SPLAY, Math.abs(piece.splay * stem.righting + spread(tree, stem.bend_rad)));
    const azimuth = piece.azimuth + spread(tree, WANDER * stem.bend_rad);
    return { azimuth, splay, turn: piece.turn, jitter: spread(tree, LEAF_JITTER) };
  }
  const [least, most] = rules.branch.splay_rad;
  const azimuth = leafAzimuth(piece) + spread(tree, BUD_SPREAD);
  const splay = least + draw(tree) * (most - least);
  const turn = draw(tree) * 2 * Math.PI;
  return { azimuth, splay, turn, jitter: spread(tree, LEAF_JITTER) };
}

/**
 * @param {Readonly<Species>} species
 * @param {Pick<Piece, 'order' | 'place'>} from
 * @param {'stem' | 'branch'} action
 * @returns {Pick<Piece, 'order' | 'place' | 'length_m'>} of the piece that this step builds, whatever its direction
 */
export function nextPlace({ stem }, from, action) {
  const order = action === 'branch' ? from.order + 1 : from.order;
  const place = action === 'branch' ? 1 : from.place + 1;
  return { order, place, length_m: order === 0 && place <= stem.tuft_pieces ? stem.tuft_length_m : stem.length_m };
}

/**
 * @param {Readonly<Species>} species
 * @param {Piece} parent not changed; may itself be imagined
 * @param {Direction} direction
 * @param {'stem' | 'branch'} action
 * @param {number} time s
 * @returns {Piece} not yet attached: the parent does not know it
 */
export function pieceFrom(species, parent, { azimuth, splay, turn, jitter }, action, time) {
  checkGrowth('pieceFrom', action);
  const { order, place, length_m: length } = nextPlace(species, parent, action);
  const outward = length * Math.sin(splay);
  const [x, y, z] = parent.end;
  return {
    ...emptyPiece(), parent, azimuth, splay, length_m: length, place, order, turn, jitter, birth: time,
    end: [x + outward * Math.cos(azimuth), y + outward * Math.sin(azimuth), Math.max(0, z + length * Math.cos(splay))],
  };
}

/**
 * @param {Readonly<Species>} species
 * @param {Piece} piece
 * @returns {LeafShape} of the leaf on that piece, built or not
 */
export const leafShape = ({ leaf }, piece) =>
  ({ azimuth: leafAzimuth(piece), angle_offset: leaf.angle_rad, scale: leaf.scale, sheath_m: 0 });

/**
 * @param {Readonly<Species>} species
 * @param {Piece} piece
 * @returns {FlowerShape} of the flower on that piece, built or not; its stalk leaves where the leaf would
 */
export function flowerShape({ flower }, piece) {
  const azimuth = leafAzimuth(piece);
  return { size: 1, azimuth, splay: flower.stalk_splay_rad, turn: azimuth, stalk_m: flower.stalk_m };
}

/** @param {Piece} piece @returns {boolean} whether its axis ends with it */
export const isTip = (piece) => piece.kids.every((kid) => kid.order !== piece.order);

/** @param {Piece} piece @returns {Piece[]} the first piece of each branch that leaves it */
export const branchesOf = (piece) => piece.kids.filter((kid) => kid.order > piece.order);

/** @param {Piece} piece @returns {Piece[]} those above it on its own axis, from the lowest up */
export function piecesAbove(piece) {
  const above = [];
  for (let at = piece; (at = at.kids.find((kid) => kid.order === at.order)) !== undefined;) above.push(at);
  return above;
}

/**
 * @param {Readonly<Species>} species
 * @param {Piece} piece
 * @returns {boolean} whether a branch may leave it now
 */
export function mayBranch(species, piece) {
  const { above, most_order: mostOrder } = species.rules.branch;
  return allows(species, 'branch', piece.order, piece.place) && piece.order < mostOrder &&
    branchesOf(piece).length === 0 && piecesAbove(piece).length >= above;
}

/**
 * @param {Readonly<Species>} species
 * @param {Piece} piece
 * @param {import('./species.mjs').OrganKind} kind
 * @returns {boolean} whether such an organ may be built there now; the first payment for one kind closes the other
 */
export const mayCarry = (species, piece, kind) =>
  piece.leaf === null && piece.flower === null && piece.paid[kind === 'leaf' ? 'flower' : 'leaf'] === 0 &&
  allows(species, kind, piece.order, piece.place);

/**
 * @param {Readonly<Species>} species
 * @param {Piece} piece
 * @returns {('stem' | 'branch')[]} the steps by which the stem can go on from it now: the rules allow the new piece
 */
export function growthFrom(species, piece) {
  const { order, place } = piece;
  const actions = [];
  if (isTip(piece) && allows(species, 'stem', order, place + 1)) actions.push('stem');
  if (mayBranch(species, piece) && allows(species, 'stem', order + 1, 1)) actions.push('branch');
  return actions;
}

/**
 * @param {Tree} tree
 * @param {Piece} piece made by pieceFrom from a piece of the tree
 * @returns {Piece} the same, now part of the tree
 */
export function addPiece(tree, piece) {
  const { parent } = piece;
  if (!tree.pieces.includes(parent) || tree.pieces.includes(piece)) {
    throw new Error(`addPiece: the piece at order ${piece.order}, place ${piece.place} is in the tree already or its ` +
      'parent is not; add each piece once, parents first');
  }
  if (piece.order === parent.order && !isTip(parent)) {
    throw new Error(`addPiece: the axis of order ${piece.order} goes on above place ${parent.place}; ` +
      'grow from its tip');
  }
  parent.kids.push(piece);
  tree.pieces.push(piece);
  return piece;
}

function addOrgan(caller, piece, kind, shape, time) {
  if (piece.leaf !== null || piece.flower !== null) {
    throw new Error(`${caller}: the piece at order ${piece.order}, place ${piece.place} carries a ` +
      `${piece.leaf !== null ? 'leaf' : 'flower'}; remove it first or take an empty piece`);
  }
  piece[kind] = { kind, piece, birth: time, health: 1, slot: -1, ...shape };
  return piece[kind];
}

/**
 * @param {Tree} tree
 * @param {Piece} piece without leaf and flower
 * @param {number} time s
 * @returns {LeafOrgan}
 */
export const addLeaf = (tree, piece, time) => addOrgan('addLeaf', piece, 'leaf', leafShape(tree.species, piece), time);

/**
 * @param {Tree} tree
 * @param {Piece} piece without leaf and flower
 * @param {number} time s
 * @returns {FlowerOrgan}
 */
export const addFlower = (tree, piece, time) =>
  addOrgan('addFlower', piece, 'flower', flowerShape(tree.species, piece), time);

/**
 * @param {Piece} piece
 * @param {'leaf' | 'flower'} kind
 * @returns {Organ} the one removed
 */
export function removeOrgan(piece, kind) {
  const organ = piece[kind];
  if (organ === null || organ === undefined) {
    throw new Error(`removeOrgan: the piece at order ${piece.order}, place ${piece.place} has no ${kind}; ` +
      'give "leaf" or "flower" of a piece that carries it');
  }
  piece[kind] = null;
  return organ;
}

/**
 * @param {Tree} tree
 * @param {Piece} piece not the crown
 * @returns {Piece[]} it and all it carries, parents first, their organs still on them
 */
export function removeBranch(tree, piece) {
  if (piece.parent === null || !tree.pieces.includes(piece)) {
    throw new Error(`removeBranch: the piece at order ${piece.order}, place ${piece.place} is the crown or not in ` +
      'the tree; give a piece above the crown');
  }
  const gone = new Set([piece]);
  for (const each of tree.pieces) if (gone.has(each.parent)) gone.add(each);
  piece.parent.kids = piece.parent.kids.filter((kid) => kid !== piece);
  tree.pieces = tree.pieces.filter((each) => !gone.has(each));
  return [...gone];
}

/** @param {Tree} tree @returns {Organ[]} its leaves and flowers in the order of their pieces */
export function organsOf({ pieces }) {
  const organs = [];
  for (const { leaf, flower } of pieces) {
    if (leaf !== null) organs.push(leaf);
    if (flower !== null) organs.push(flower);
  }
  return organs;
}

/** @param {Pick<Tree, 'species' | 'pieces'>} tree @returns {number} of all its leaves, in full-size leaves */
export const leafAreaOf = ({ species, pieces }) =>
  species.leaf.size * pieces.filter(({ leaf }) => leaf !== null).length;

/** @param {Pick<Tree, 'pieces'>} tree @returns {number} flowers built or begun */
export const countFlowers = ({ pieces }) =>
  pieces.filter(({ flower, paid }) => flower !== null || paid.flower > 0).length;
