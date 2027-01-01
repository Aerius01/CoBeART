// What a plant's leaves and flowers shade and what light they get. They grow for a while and shade by their present
// size (GR26), but are judged by their full-grown one. Light is counted in full-grown leaves of the species, unshaded
// on an upright piece; that of a flower is the lit share of its disc, from 0 to 1. The only module of growth/ that
// writes the light map.

import { BLADE_POINTS, MATURE_AGE, bladePoints } from '../engine/blade.mjs';
import {
  BLADE_STRIDE, caughtArea, caughtByOwn, enterBlade, fillOwn, litShare, placeBlade, placeFlower, takenFromOwn,
  takenOnceMoved,
} from '../engine/light.mjs';
import { flowerShape, leafShape, organsOf } from './tree.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./tree.mjs').Piece} Piece */
/** @typedef {import('./tree.mjs').Organ} Organ */
/** @typedef {import('./tree.mjs').Around} Around */
/** @typedef {import('../engine/light.mjs').Blades} Blades */

/**
 * A plant's blades, one slot of BLADE_STRIDE integers per organ that is in the light map.
 * @typedef {object} Shade
 * @property {Blades} blades as they are in the map
 * @property {Blades} grownBlades in the same slots as they will lie full grown, for the organs in `growing` only
 * @property {number} used slots ever given out
 * @property {number[]} free those of them that hold no organ
 * @property {Set<Organ>} growing the organs that are in the map with less than their full size
 * @property {import('../engine/light.mjs').PlantPlace | null} place the one the blades were written for
 * @property {number[]} leafSlots the leaves last read by readLight, in the order `around.own` holds them
 */

/** @typedef {import('./tree.mjs').Tree & {shade: Shade}} ShadedTree what this module needs of a plant */
/** @typedef {{light: number, grownLight: number}} Lit what readLight writes on every organ: now and once full grown */

const FIRST_SLOTS = 8;
/** Without length, so that its leaf starts at the ground. */
const UPRIGHT = Object.freeze({ end: [0, 0, 0], azimuth: 0, splay: 0, turn: 0, place: 0, jitter: 0 });

/** @type {WeakMap<Readonly<Species>, number>} */
const leafAreas = new WeakMap();

// Scratch, which carries nothing from one call to the next.
const planned = new Int32Array(BLADE_STRIDE);
let caught = new Float64Array(64);

/** @returns {Shade} of a plant without leaves and flowers */
export const createShade = () => ({
  blades: new Int32Array(FIRST_SLOTS * BLADE_STRIDE), grownBlades: new Int32Array(FIRST_SLOTS * BLADE_STRIDE),
  used: 0, free: [], growing: new Set(), place: null, leafSlots: [],
});

/** The unit of light in mm², at the size of the plant. */
function leafArea(species, { place }) {
  let area = leafAreas.get(species);
  if (area === undefined) {
    const points = new Float64Array(4 * BLADE_POINTS);
    bladePoints({ ...UPRIGHT, base: UPRIGHT.end }, leafShape(species, UPRIGHT), MATURE_AGE, 0,
      species.leaf.area_factor, points);
    area = 0;
    for (let i = 0; i < BLADE_POINTS; i++) area += points[4 * i + 3];
    leafAreas.set(species, area);
  }
  // m² of the model to mm² of the arena.
  return area * place.mmPerModelMetre ** 2;
}

/** Where the organ's blade starts in the plant's blades. */
function startOf(caller, { kind, piece, slot }) {
  if (slot < 0) {
    throw new Error(`${caller}: the ${kind} at order ${piece.order}, place ${piece.place} has slot ${slot}; ` +
      'call enterOrgan right after it is built, and leaveOrgan once');
  }
  return slot * BLADE_STRIDE;
}

/**
 * Writes the blade of a leaf or flower, built or not, at an age in phyllochrons; Infinity for the full-grown one. The
 * shape is passed without the rest of the organ, whose piece refers back to it: the error for a bad place prints it.
 */
function writeBlade(species, { map, place }, kind, piece, shape, age, blades, at) {
  const { end: base, azimuth, splay } = piece;
  if (kind === 'leaf') {
    const { azimuth: towards, angle_offset, scale, sheath_m } = shape;
    placeBlade(map, place, { base, azimuth, splay }, { azimuth: towards, angle_offset, scale, sheath_m },
      Math.min(MATURE_AGE, age), 0, species.leaf.area_factor, blades, at);
  } else {
    const { size, azimuth: towards, splay: lean, turn, stalk_m } = shape;
    placeFlower(map, place, { base }, { size, azimuth: towards, splay: lean, turn, stalk_m }, species.flower, age,
      blades, at);
  }
}

/** Puts an organ that is not in the map into it at its present size, and notes whether it still grows. */
function putIn({ species, shade }, around, organ, at) {
  const { kind, piece, birth } = organ;
  const lived = around.time - birth;
  const isGrown = lived >= (kind === 'leaf' ? species.leaf.grown_s : species.flower.open_s);
  const age = isGrown ? Infinity : lived / species.pace.build_s;
  writeBlade(species, around, kind, piece, organ, age, shade.blades, at);
  enterBlade(around.map, shade.blades, at, 1);
  if (isGrown) shade.growing.delete(organ);
  else shade.growing.add(organ);
}

/** Writes the full-grown blade of an organ that still grows. */
function foresee({ species, shade }, around, organ, at) {
  if (shade.growing.has(organ)) {
    writeBlade(species, around, organ.kind, organ.piece, organ, Infinity, shade.grownBlades, at);
  }
}

const isSamePlace = (a, b) =>
  a.x === b.x && a.y === b.y && a.rotation === b.rotation && a.mmPerModelMetre === b.mmPerModelMetre;

function takeSlot(shade) {
  if (shade.free.length > 0) return shade.free.pop();
  if ((shade.used + 1) * BLADE_STRIDE > shade.blades.length) {
    for (const key of /** @type {const} */ (['blades', 'grownBlades'])) {
      const larger = new Int32Array(2 * shade[key].length);
      larger.set(shade[key]);
      shade[key] = larger;
    }
  }
  return shade.used++;
}

/**
 * Puts a new organ into the light map at its present size.
 * @param {ShadedTree} plant
 * @param {Pick<Around, 'map' | 'place' | 'time'>} around if the place has changed, call growShade first
 * @param {Organ} organ of the plant, not in the map yet; gets its slot
 */
export function enterOrgan(plant, around, organ) {
  const { shade } = plant;
  const { kind, piece, slot } = organ;
  if (slot >= 0) {
    throw new Error(`enterOrgan: the ${kind} at order ${piece.order}, place ${piece.place} has slot ${slot} already; ` +
      'enter each organ once');
  }
  if (shade.used === shade.free.length) {
    shade.place = { ...around.place };
  } else if (!isSamePlace(shade.place, around.place)) {
    throw new Error(`enterOrgan: the place is ${JSON.stringify(around.place)}, but the plant's other organs were ` +
      `entered at ${JSON.stringify(shade.place)}; call growShade first`);
  }
  organ.slot = takeSlot(shade);
  const at = organ.slot * BLADE_STRIDE;
  putIn(plant, around, organ, at);
  foresee(plant, around, organ, at);
}

/**
 * Takes an organ out of the light map, exactly as it went in.
 * @param {ShadedTree} plant
 * @param {Pick<Around, 'map'>} around
 * @param {Organ} organ of the plant or just removed from it; loses its slot
 */
export function leaveOrgan({ shade }, { map }, organ) {
  enterBlade(map, shade.blades, startOf('leaveOrgan', organ), -1);
  shade.growing.delete(organ);
  shade.free.push(organ.slot);
  organ.slot = -1;
}

/**
 * Moves every organ that still grows on to its present size in the light map, and all of them if the plant's place or
 * scale has changed. A grown plant that stays where it is writes nothing, as each write wakes its neighbours.
 * @param {ShadedTree} plant each of its organs in the map
 * @param {Pick<Around, 'map' | 'place' | 'time'>} around
 */
export function growShade(plant, around) {
  const { shade } = plant;
  const hasMoved = shade.place !== null && !isSamePlace(shade.place, around.place);
  if (hasMoved) shade.place = { ...around.place };
  for (const organ of hasMoved ? organsOf(plant) : shade.growing) {
    const at = startOf('growShade', organ);
    enterBlade(around.map, shade.blades, at, -1);
    putIn(plant, around, organ, at);
    if (hasMoved) foresee(plant, around, organ, at);
  }
}

/**
 * Fills `around.own` with the plant's leaves (a flower loses no income to shade) and writes `light` and `grownLight`,
 * see Lit, on every organ: the second among all others as they are now. Its own shade never counts against an organ.
 * The map's shade stays as it was. A flower that shows nothing yet counts as fully lit.
 * @param {ShadedTree} plant each of its organs in the map
 * @param {Pick<Around, 'map' | 'own' | 'place'>} around the place as in the last call of growShade
 */
export function readLight(plant, around) {
  const { species, shade } = plant;
  const { map, own } = around;
  const { blades, grownBlades, growing } = shade;
  const organs = organsOf(plant);
  const leaves = organs.filter(({ kind }) => kind === 'leaf');
  shade.leafSlots = leaves.map((leaf) => startOf('readLight', leaf) / BLADE_STRIDE);
  const unit = leafArea(species, around);
  if (leaves.length > caught.length) caught = new Float64Array(2 * leaves.length);
  fillOwn(own, map, blades, shade.leafSlots);
  caughtByOwn(own, leaves.length, unit, caught);
  leaves.forEach((leaf, i) => { leaf.light = caught[i]; });
  for (const organ of organs) {
    const at = startOf('readLight', organ);
    if (organ.kind === 'flower') organ.light = litShare(map, blades, at, true);
    if (!growing.has(organ)) {
      organ.grownLight = organ.light;
      continue;
    }
    enterBlade(map, blades, at, -1);
    organ.grownLight = lightOn(map, organ.kind, grownBlades, at, unit);
    enterBlade(map, blades, at, 1);
  }
}

/** Light on a blade that is not in the map. */
const lightOn = (map, kind, blades, at, unit) =>
  (kind === 'flower' ? litShare(map, blades, at, false) : caughtArea(map, blades, at, false) / unit);

/** Writes the full-grown blade of an organ that is not built into `planned`. */
function writePlanned({ species }, around, piece, kind) {
  if (kind !== 'leaf' && kind !== 'flower') throw new Error(`planned organ: kind is "${kind}"; give leaf or flower`);
  const shape = kind === 'leaf' ? leafShape(species, piece) : flowerShape(species, piece);
  writeBlade(species, around, kind, piece, shape, Infinity, planned, 0);
}

/**
 * @param {ShadedTree} plant
 * @param {Pick<Around, 'map' | 'place'>} around
 * @param {Piece} piece of the plant or an imagined one
 * @param {'leaf' | 'flower'} kind not built on that piece
 * @returns {number} the light that organ will have full grown, among all others as they are now
 */
export function plannedLight(plant, around, piece, kind) {
  writePlanned(plant, around, piece, kind);
  return lightOn(around.map, kind, planned, 0, leafArea(plant.species, around));
}

/**
 * The other half of plannedLight, apart as it is the dearer one and not needed where the light is too low.
 * @param {ShadedTree} plant
 * @param {Pick<Around, 'map' | 'own' | 'place'>} around its `own` filled by readLight of this plant, with no organ
 *   entered, grown or taken out since then
 * @param {Piece} piece of the plant or an imagined one
 * @param {'leaf' | 'flower'} kind not built on that piece
 * @returns {number} what that organ will take from the plant's own leaves full grown, in leaves of the species
 */
export function plannedTaken(plant, around, piece, kind) {
  writePlanned(plant, around, piece, kind);
  return takenFromOwn(around.own, around.map, planned, 0) / leafArea(plant.species, around);
}

/**
 * @param {ShadedTree} plant
 * @param {Pick<Around, 'map' | 'own' | 'place'>} around as for plannedTaken
 * @param {Organ} organ of the plant
 * @returns {number} what it takes from the plant's other leaves, where it will lie full grown, in leaves of the species
 */
export function takenByGrown({ species, shade }, around, organ) {
  const { map, own } = around;
  const { blades, grownBlades, growing, leafSlots } = shade;
  const at = startOf('takenByGrown', organ);
  // `own` knows a leaf by its entry there, and any number beyond the leaves as another organ in the map.
  const index = organ.kind === 'leaf' ? leafSlots.indexOf(organ.slot) : leafSlots.length;
  const taken = growing.has(organ) ? takenOnceMoved(own, map, blades, at, grownBlades, at, index)
    : takenFromOwn(own, map, blades, at, index);
  return taken / leafArea(species, around);
}
