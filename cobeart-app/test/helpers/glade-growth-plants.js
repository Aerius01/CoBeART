// Plants of the new growth engine for tests: built by hand from a short description, or at random from a seed.

const assert = require('node:assert/strict');

const GLADE = '../../public/worlds/glade';
const FILES = [
  'growth/species', 'growth/species/grass', 'growth/species/stock', 'growth/tree', 'growth/shade', 'growth/network',
  'growth/worth', 'growth/outlook', 'growth/plan', 'growth/choice', 'growth/losses', 'growth/plant', 'engine/light',
  'dev/growth-world',
];

/**
 * @returns {Promise<object>} the exports of all modules of growth/, of engine/light.mjs and dev/growth-world.mjs, with
 *   `rng` (the module sim/rng.mjs) and `SPECIES` = [GRASS, STOCK]
 */
async function loadGrowth() {
  const [rng, ...modules] = await Promise.all(['sim/rng', ...FILES].map((file) => import(`${GLADE}/${file}.mjs`)));
  const lib = Object.assign({}, ...modules);
  return { ...lib, rng, SPECIES: [lib.GRASS, lib.STOCK] };
}

/** @type {(actual: number, expected: number, label: string, slack?: number) => void} */
const near = (actual, expected, label, slack = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= slack, `${label}: ${actual} is not ${expected}`);

const WET = { wetness: 1, share: 100 };
const PLACE = { x: 2, y: 5, rotation: 1, mmPerModelMetre: 1000 };

/**
 * @param {object} lib from loadGrowth
 * @param {{time?: number, extinction?: number, place?: object, soil?: object}} [options] the soil with any rings
 * @returns {object} an Around with an empty light map, 50 cm wide
 */
function createAround(lib, { time = 0, extinction = 1, place = PLACE, soil = WET } = {}) {
  const map = lib.createLightMap({ x: [-250, 250], y: [-250, 250] }, extinction);
  return { map, own: lib.createOwnIndex(map), place, time, soil, soilMore: soil, soilLess: soil };
}

/**
 * One piece of a hand-built axis. Its place follows from where it stands; the rules of the species are not asked.
 * @typedef {object} PieceSpec
 * @property {number} [azimuth] rad, 0 if left out
 * @property {number} [splay] rad from the vertical, 0 if left out
 * @property {number} [turn] of its axis's leaves, 0 if left out
 * @property {number} [jitter] of its leaf's azimuth, 0 if left out
 * @property {boolean} [leaf]
 * @property {boolean} [flower]
 * @property {PieceSpec[]} [branch] the pieces of a branch that leaves this one, from the lowest up
 */

/**
 * @param {object} growth from loadGrowth
 * @param {object} species
 * @param {PieceSpec[]} axis the main axis from the crown up
 * @param {{seed?: number, time?: number}} [options]
 * @returns {object} a Tree; every piece and organ is born at `time`
 */
function handTree(growth, species, axis, { seed = 1, time = 0 } = {}) {
  const tree = growth.createTree(species, seed, time);
  const grow = (from, specs, first) => {
    let parent = from;
    specs.forEach(({ azimuth = 0, splay = 0, turn = 0, jitter = 0, leaf, flower, branch }, i) => {
      const action = i === 0 ? first : 'stem';
      parent = growth.addPiece(tree, growth.pieceFrom(species, parent, { azimuth, splay, turn, jitter }, action, time));
      if (leaf) growth.addLeaf(tree, parent, time);
      if (flower) growth.addFlower(tree, parent, time);
      if (branch) grow(parent, branch, 'branch');
    });
  };
  grow(tree.pieces[0], axis, 'stem');
  return tree;
}

/**
 * @param {object} growth from loadGrowth
 * @param {object} species
 * @param {number} count pieces
 * @param {{leaves?: number[], flowers?: number[], seed?: number, time?: number}} [options] places with a leaf or flower
 * @returns {object} a Tree of one upright stem
 */
function straightStem(growth, species, count, { leaves = [], flowers = [], ...options } = {}) {
  const axis = Array.from({ length: count },
    (_, i) => ({ leaf: leaves.includes(i + 1), flower: flowers.includes(i + 1) }));
  return handTree(growth, species, axis, options);
}

/** Every build and removal the rules allow now, as [kind, piece] by kind. */
function openSteps(growth, { species, pieces }) {
  const empty = pieces.filter(({ place, leaf, flower }) => place > 0 && leaf === null && flower === null);
  const allowed = (action) => empty.filter(({ order, place }) => growth.allows(species, action, order, place));
  return {
    build: Object.entries({
      stem: pieces.filter((piece) =>
        growth.isTip(piece) && growth.allows(species, 'stem', piece.order, piece.place + 1)),
      branch: pieces.filter((piece) => growth.mayBranch(species, piece)),
      leaf: allowed('leaf'),
      flower: allowed('flower'),
    }),
    remove: Object.entries({
      removeLeaf: pieces.filter(({ leaf }) => leaf !== null),
      removeFlower: pieces.filter(({ flower }) => flower !== null),
      // Mostly near the tips, or hardly a plant would grow large.
      removeBranch: pieces.slice(1).filter(({ kids }) => kids.length < 2),
    }),
  };
}

/**
 * Does one random build (7 of 8 steps) or removal that the rules allow.
 * @param {object} growth from loadGrowth
 * @param {object} tree changed in place
 * @param {() => number} chance floats in [0, 1); the directions of new pieces come from the tree's own numbers
 * @param {number} time s
 * @returns {{action: 'stem' | 'branch' | 'leaf' | 'flower' | 'removeLeaf' | 'removeFlower' | 'removeBranch',
 *   piece: object, result: object}} the piece built on or removed from, and what the tree function returned
 */
function randomStep(growth, tree, chance, time) {
  const { build, remove } = openSteps(growth, tree);
  const pick = (list) => list[Math.floor(chance() * list.length)];
  const open = (groups) => groups.filter(([, pieces]) => pieces.length > 0);
  const isRemoval = (chance() < 1 / 8 && open(remove).length > 0) || open(build).length === 0;
  const [action, pieces] = pick(open(isRemoval ? remove : build));
  const piece = pick(pieces);
  const grow = () => growth.addPiece(tree,
    growth.pieceFrom(tree.species, piece, growth.drawDirection(tree, piece, action), action, time));
  const act = {
    stem: grow,
    branch: grow,
    leaf: () => growth.addLeaf(tree, piece, time),
    flower: () => growth.addFlower(tree, piece, time),
    removeLeaf: () => growth.removeOrgan(piece, 'leaf'),
    removeFlower: () => growth.removeOrgan(piece, 'flower'),
    removeBranch: () => growth.removeBranch(tree, piece),
  };
  return { action, piece, result: act[action]() };
}

/** @returns {() => number} floats in [0, 1) from `seed` */
function chanceFrom(growth, seed) {
  const state = growth.rng.seedRng(seed);
  return () => growth.rng.nextFloat(state, state);
}

/**
 * @param {object} growth from loadGrowth
 * @param {object} species
 * @param {number} seed of the tree and of its history
 * @param {{steps?: number}} [options] random builds and removals
 * @returns {object} a Tree
 */
function randomTree(growth, species, seed, { steps = 100 } = {}) {
  const tree = growth.createTree(species, seed, 0);
  const chance = chanceFrom(growth, seed);
  for (let i = 1; i <= steps; i++) randomStep(growth, tree, chance, i);
  return tree;
}

/** @returns {object[]} what findOptions finds in the ground of `around` */
const optionsIn = (lib, plant, around, ...prices) =>
  lib.findOptions(plant, around, lib.outlookOf(plant, around), ...prices);

module.exports = {
  loadGrowth, near, WET, createAround, optionsIn, handTree, straightStem, randomStep, randomTree, chanceFrom,
};
