// The renderer's records of stem pieces and flowers, and the bases of the leaves that stand on stem pieces, at one
// moment within the last step of a plant. Unlike a leaf record (pose.mjs), which the vertex shader moves through its
// step, these hold a single moment, so they are written again each frame. The moment is that of pose.mjs
// writePoseClock: the plant's clock less (1 - alpha) of the last step's phyllochrons, and its time likewise for fades.
// Allocates only when a record array has to grow.

import { smoothstep, stalkEnd } from './blade.mjs';
import { LEAF_FLOATS } from './pose.mjs';
import { flowerOf, stemOf } from './species.mjs';
import { createStand, pieceAt, standOn } from './stems.mjs';

/**
 * Floats per stem record. Positions and lengths are in model m and plant coordinates.
 * - 0 to 2: base x, y, z (m), where the piece starts;
 * - 3: present length (m), 0 before its birth;
 * - 4 to 6: direction, a unit vector with z at least 0;
 * - 7: thickness, the diameter (m);
 * - 8: faded share, 0 to 1; 1 as long as it is not born;
 * - 9: the plant's row in the plant table;
 * - 10: health, 1 to 0;
 * - 11: nothing.
 */
export const STEM_FLOATS = 12;

/**
 * Floats per flower record, in the units of a stem record.
 * - 0 to 2: x, y, z (m) of the flower's centre, the end of its stalk;
 * - 3: radius as far as it has opened (m);
 * - 4 to 6: axis, a unit vector with z at least 0: the way the flower faces and the stalk points;
 * - 7: turn (rad) about the axis: with the axis upright the first petal points `turn` from the x axis;
 * - 8: stalk length (m), back from the centre against the axis;
 * - 9: health, 1 to 0;
 * - 10: faded share, 0 to 1; 1 as long as it is not born;
 * - 11: the plant's row in the plant table.
 */
export const FLOWER_FLOATS = 12;

/** Phyllochrons by which a clock may fall short of a birth it reaches. */
const CLOCK_TOLERANCE = 1e-9;

/**
 * @typedef {object} PartRecords
 * @property {Float32Array} stems STEM_FLOATS per record, at least `stemCount` records
 * @property {number} stemCount
 * @property {Float32Array} flowers FLOWER_FLOATS per record, at least `flowerCount` records
 * @property {number} flowerCount
 */

/** @returns {PartRecords} empty, to be filled by poseParts */
export const createPartRecords = () => ({
  stems: new Float32Array(16 * STEM_FLOATS), stemCount: 0,
  flowers: new Float32Array(16 * FLOWER_FLOATS), flowerCount: 0,
});

/** @returns {Float32Array} `records`, or a larger copy that holds `floats` */
function grown(records, floats) {
  if (floats <= records.length) return records;
  const larger = new Float32Array(2 * floats);
  larger.set(records);
  return larger;
}

const clockAt = (plant, alpha) => plant.clock - (1 - alpha) * plant.lastClock;
const elongationOf = (plant, species) => (plant.stemmed ? stemOf(species).elongation_age : Infinity);
const fadedAt = (fadeStart, time, fadeSeconds) => Math.min(1, Math.max(0, (time - fadeStart) / fadeSeconds));

const stand = createStand();
const end = [0.5, 0.5, 0.5];

function appendStems(plant, species, row, alpha, parts) {
  const { fade_s: fadeSeconds, elongation_age: elongationAge } = stemOf(species);
  const clock = clockAt(plant, alpha);
  const time = plant.time - (1 - alpha) * plant.lastDt;
  parts.stems = grown(parts.stems, (parts.stemCount + plant.pieces.length) * STEM_FLOATS);
  const out = parts.stems;
  for (const piece of plant.pieces) {
    const o = parts.stemCount++ * STEM_FLOATS;
    const length = pieceAt(piece, clock, elongationAge, stand);
    const outward = Math.sin(piece.splay);
    out[o] = stand.base[0];
    out[o + 1] = stand.base[1];
    out[o + 2] = stand.base[2];
    out[o + 3] = length;
    out[o + 4] = outward * Math.cos(piece.azimuth);
    out[o + 5] = outward * Math.sin(piece.azimuth);
    out[o + 6] = Math.cos(piece.splay);
    out[o + 7] = piece.thickness_m;
    out[o + 8] = clock >= piece.birth - CLOCK_TOLERANCE ? fadedAt(piece.fadeStart, time, fadeSeconds) : 1;
    out[o + 9] = row;
    out[o + 10] = piece.prevHealth + (piece.health - piece.prevHealth) * alpha;
    out[o + 11] = 0;
  }
}

function appendFlowers(plant, species, row, alpha, parts) {
  const { fade_s: fadeSeconds, radius_m: radius, opening_age: openingAge } = flowerOf(species);
  const elongationAge = elongationOf(plant, species);
  const clock = clockAt(plant, alpha);
  const time = plant.time - (1 - alpha) * plant.lastDt;
  parts.flowers = grown(parts.flowers, (parts.flowerCount + plant.flowers.length) * FLOWER_FLOATS);
  const out = parts.flowers;
  for (const { symbol, flowers } of plant.shoots) {
    for (const flower of flowers) {
      const o = parts.flowerCount++ * FLOWER_FLOATS;
      const age = clock - flower.birth;
      const born = age >= -CLOCK_TOLERANCE;
      stalkEnd(standOn(symbol, flower.below, clock, elongationAge, stand).base, flower, end);
      const outward = Math.sin(flower.splay);
      out[o] = end[0];
      out[o + 1] = end[1];
      out[o + 2] = end[2];
      out[o + 3] = born ? radius * Math.sqrt(flower.size) * smoothstep(age / openingAge) : 0;
      out[o + 4] = outward * Math.cos(flower.azimuth);
      out[o + 5] = outward * Math.sin(flower.azimuth);
      out[o + 6] = Math.cos(flower.splay);
      out[o + 7] = flower.turn;
      out[o + 8] = flower.stalk_m;
      out[o + 9] = flower.prevHealth + (flower.health - flower.prevHealth) * alpha;
      out[o + 10] = born ? fadedAt(flower.fadeStart, time, fadeSeconds) : 1;
      out[o + 11] = row;
    }
  }
}

/**
 * Appends one record per stem piece and per flower of the plant, living or fading, to `parts`, which grows as needed.
 * @param {import('./plant.mjs').Plant} plant
 * @param {import('./species.mjs').Species} species
 * @param {number} row the plant's row in the plant table
 * @param {number} alpha in [0, 1], from the state before the last step (0) to the state after it (1)
 * @param {PartRecords} parts changed in place
 */
export function poseParts(plant, species, row, alpha, parts) {
  if (plant.pieces.length > 0) appendStems(plant, species, row, alpha, parts);
  if (plant.flowers.length > 0) appendFlowers(plant, species, row, alpha, parts);
}

/**
 * Moves the bases in the leaf records of poseLeaves, which stand at the end of the step, to the moment `alpha`, so
 * that a leaf stays on the end of its growing piece. Leaves without a piece below keep their base.
 * @param {import('./plant.mjs').Plant} plant
 * @param {import('./species.mjs').Species} species
 * @param {number} alpha as for poseParts
 * @param {Float32Array} out the leaf records, changed in place
 * @param {number} index the plant's first record, as handed to poseLeaves
 */
export function poseLeafBases(plant, species, alpha, out, index) {
  if (!plant.stemmed) return;
  const elongationAge = stemOf(species).elongation_age;
  const clock = clockAt(plant, alpha);
  let o = index * LEAF_FLOATS;
  for (const { symbol, leaves } of plant.shoots) {
    for (const { below } of leaves) {
      if (below !== null) {
        const { base } = standOn(symbol, below, clock, elongationAge, stand);
        out[o] = base[0];
        out[o + 1] = base[1];
        out[o + 2] = base[2];
      }
      o += LEAF_FLOATS;
    }
  }
}
