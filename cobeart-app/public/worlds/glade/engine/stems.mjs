// Where the organs of a plant with stem pieces stand. Every organ and place knows the piece `below` it, the last one on
// the way from the ground, its own shoot's or one its side shoot grew from, and pieces are chained the same way. An
// organ stands where its shoot's `S` puts it, moved by all of those pieces. Pure module.

import { smoothstep } from './blade.mjs';
import { stemOf } from './species.mjs';

/** @typedef {import('./species.mjs').ShootSymbol} ShootSymbol */
/** @typedef {import('./species.mjs').Stem} Stem */
/** @typedef {import('./species.mjs').ImaginedPiece} ImaginedPiece */
/** @typedef {import('./plant.mjs').Plant} Plant */
/** @typedef {import('./species.mjs').Species} Species */

/**
 * The point an organ starts from and the direction it stands in, in plant coordinates.
 * @typedef {Pick<ShootSymbol, 'base' | 'azimuth' | 'splay'>} Stand
 */

/** @returns {Stand} to be written by standOn and pieceAt; the fractions make V8 store doubles */
export const createStand = () => ({ base: [0.5, 0.5, 0.5], azimuth: 0.5, splay: 0.5 });

/**
 * @param {Plant} plant
 * @param {Species} species
 * @returns {number} phyllochrons over which its stem pieces lengthen; 0 without any, where nothing reads it
 */
export const elongationOf = ({ stemmed }, species) => (stemmed ? stemOf(species).elongation_age : 0);

/**
 * @param {Stem | null} below
 * @param {number} clock phyllochrons on the plant's clock
 * @param {number} elongationAge of the species' stem pieces
 * @returns {boolean} whether that piece or one it stands on still grows
 */
export function isRising(below, clock, elongationAge) {
  for (let piece = below; piece !== null; piece = piece.below) if (clock - piece.birth < elongationAge) return true;
  return false;
}

/**
 * @param {readonly Stem[]} pieces
 * @param {number} clock phyllochrons on the plant's clock
 * @param {number} elongationAge of the species' stem pieces
 * @returns {boolean} whether one of them still grows
 */
export function anyGrows(pieces, clock, elongationAge) {
  for (let k = 0; k < pieces.length; k++) if (clock - pieces[k].birth < elongationAge) return true;
  return false;
}

/**
 * @param {Plant} plant
 * @param {import('./species.mjs').Leaf | import('./species.mjs').Flower} organ
 * @returns {import('./string.mjs').Shoot} the one it stands on
 */
export const shootOf = ({ shoots }, organ) =>
  shoots.find(({ leaves, flowers }) => leaves.includes(organ) || flowers.includes(organ));

/**
 * @param {ShootSymbol} shoot the `S` of the shoot of an organ
 * @param {Stem | ImaginedPiece | null} below that organ's
 * @returns {boolean} whether it stands on a stem piece of its own shoot, not before the first one
 */
export const isOnPieceOf = (shoot, below) => below !== null && below.shoot === shoot;

/**
 * @param {Plant} plant
 * @param {Stem} piece
 * @returns {import('./species.mjs').SpeciesSymbol[]} the places that stand on it with no other piece between
 */
export function placesOn({ shoots }, piece) {
  const places = [];
  for (const { others } of shoots) for (const place of others) if (place.below === piece) places.push(place);
  return places;
}

/** The length of a piece, m. */
const lengthAt = ({ length_m: length, birth }, clock, elongationAge) =>
  length * smoothstep((clock - birth) / elongationAge);

/**
 * Where what stands on `below` starts. Its direction is that of the piece, or of the `S` before the shoot's first one.
 * @param {ShootSymbol} shoot the `S` of its shoot
 * @param {Stem | ImaginedPiece | null} below
 * @param {number} clock phyllochrons on the plant's clock; Infinity for the time when every piece is full grown
 * @param {number} elongationAge of the species' stem pieces
 * @param {Stand} out written where a piece is below
 * @returns {Stand} `out`, or `shoot` itself without a piece below
 */
export function standOn(shoot, below, clock, elongationAge, out) {
  if (below === null) return shoot;
  let [x, y, z] = shoot.base;
  for (let piece = below; piece !== null; piece = piece.below) {
    const length = lengthAt(piece, clock, elongationAge);
    const outward = length * Math.sin(piece.splay);
    x += outward * Math.cos(piece.azimuth);
    y += outward * Math.sin(piece.azimuth);
    z += length * Math.cos(piece.splay);
  }
  out.base[0] = x;
  out.base[1] = y;
  out.base[2] = z;
  const { azimuth, splay } = isOnPieceOf(shoot, below) ? below : shoot;
  out.azimuth = azimuth;
  out.splay = splay;
  return out;
}

/**
 * Writes where a stem piece starts and the direction it grows in. Allocates nothing, for a renderer.
 * @param {Stem} piece
 * @param {number} clock as for standOn
 * @param {number} elongationAge
 * @param {Stand} out
 * @returns {number} its length then, m
 */
export function pieceAt(piece, clock, elongationAge, out) {
  const { base } = standOn(piece.shoot, piece.below, clock, elongationAge, out);
  for (let i = 0; i < 3; i++) out.base[i] = base[i];
  out.azimuth = piece.azimuth;
  out.splay = piece.splay;
  return lengthAt(piece, clock, elongationAge);
}

/**
 * Where a leaf, flower or stem piece of the plant starts and its direction: a leaf's shoot axis, a piece's own.
 * @param {Plant} plant
 * @param {Species} species
 * @param {import('./species.mjs').Leaf | import('./species.mjs').Flower | Stem} organ
 * @param {number} [clock] phyllochrons on the plant's clock
 * @returns {Stand}
 */
export function standOf(plant, species, organ, clock = plant.clock) {
  const elongationAge = elongationOf(plant, species);
  const out = createStand();
  if (organ.kind === 'T') {
    pieceAt(organ, clock, elongationAge, out);
    return out;
  }
  return standOn(shootOf(plant, organ).symbol, organ.below, clock, elongationAge, out);
}
