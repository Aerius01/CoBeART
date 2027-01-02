// Layout of the records of stem pieces and flowers and of the movement of leaves on stem pieces, which
// engine/pose-parts.mjs poseStepParts and growth/drawing.mjs writeRecords write, and how to read them at a
// moment, as the vertex shaders do. Pure module: no DOM, no WebGL.
import { smoothstep } from '../../engine/blade.mjs';
import { LEAF_FLOATS } from '../../engine/pose.mjs';
import { LIFT_FLOATS, STEP_FLOWER_FLOATS, STEP_STEM_FLOATS } from '../../engine/pose-parts.mjs';
import { mulberry32 } from '../wind.mjs';

/**
 * A record holds what its organ goes through in the last step of its plant, from the state before the step to the state
 * after it. The three numbers of the plant's pose clock (texel 2 of its row in the plant table, PLANT_CLOCK of
 * leaf-layout.mjs) tell the moment:
 * - `clock` (P, phyllochrons): the plant's age, counted from the zero that all births of its records count from. That
 *   is the end of the step that wrote them, so `clock` runs from minus the step's length to 0, and above 0 while the
 *   plant rests and keeps its records;
 * - `alpha`: 0 before the step, 1 after it;
 * - `fadeClock`: shares of the LEAF's fade_s, from minus the step's length to 0.
 * For a dead plant of growth/, which takes no more steps, all three run on at their pace, `alpha` above 1.
 *
 * Positions and lengths are in model metres and plant coordinates, before the plant's rotation, size and place. A
 * direction is a unit vector that never points down; its record holds x and y, and z = sqrt(max(0, 1 - x² - y²)).
 *
 * Common to stem pieces and flowers, slots 0 to 7 and 12 to 15:
 * - 0 to 2: base x, y, z at `clock` 0. Of a stem piece where it starts, of a flower the foot of its stalk, not its
 *   centre. The z of a base is its height above the ground;
 * - 3: birth (P), at most 0. The organ is hidden while clock - birth < -BIRTH_TOLERANCE: one that the step built is
 *   born at its end;
 * - 4 to 7: its lift, below;
 * - 12: health before the step, 13: health after it, 1 (sound) to 0 (withered). Now: mix(before, after, alpha) from 0
 *   to 1;
 * - 14: fade at `fadeClock` 0, in shares of the organ's OWN fade_s. Below 0 it has not begun, and one that is not to
 *   fade has -1e6; it may be above 1. Now: clamp(fade + fadeClock * rate, 0, 1), `rate` being stemFadeRate or
 *   flowerFadeRate of partShape. 1 is invisible;
 * - 15: the plant's row in the plant table.
 *
 * A lift, four numbers, is how the pieces below still move the base:
 * - x, y, z (m): how far the piece below that still lengthens carries the base over its whole growth. If nothing
 *   below lengthened in the step it is 0, or that of a piece full grown since, which moves nothing any more;
 * - birth of that piece (P), at most 0; 0 without one.
 * Base now: base + lift.xyz * (grown(clock - lift.w) - grown(-lift.w)), where grown(age) = smoothstep(0, elongationAge,
 * age). This is exact while one piece below lengthens, as in the stock, whose pieces follow each other by at least
 * their growth. With several it follows the one that lengthens the most, right at both ends of the step.
 *
 * Stem piece, STEM_RECORD_FLOATS = four vec4s:
 * - 8, 9: direction x, y;
 * - 10: full length (m). Now: full length * grown(clock - birth);
 * - 11: thickness, the diameter (m).
 * The height of a vertex, base.z included, is the number by which stems can darken towards the top: it does not jump
 * where two pieces meet.
 */
export const STEM_RECORD_FLOATS = STEP_STEM_FLOATS;

/**
 * How far the calyx of an open flower reaches back from its centre, in flower radii: there the drawn stalk ends. That
 * of the bake (flower-bake.mjs).
 */
export const CALYX_DEPTH = 0.8;

/** Share of the opening up to which the bud is closed, that of the bake. Meanwhile the drawn stalk lengthens. */
export const UNFOLDS = 0.45;

/** Share of the opening in which the newborn bud swells to its size. */
export const BUD_SWELLS = 0.12;

/**
 * Flower, five vec4s; slots 0 to 7 and 12 to 15 as above.
 * - 8, 9: axis x, y: the way the flower faces and its stalk points;
 * - 10: full length of the stalk (m), from its foot to the centre of the open flower. The last part of it, `calyx` =
 *   min(stalk, CALYX_DEPTH * radius), is the calyx; the rest lengthens with the share of the opening that has passed.
 *   Centre now: base + axis * (calyx + (stalk - calyx) * smoothstep(0, UNFOLDS, opened));
 * - 11: turn (rad) about the axis: with the axis upright the first petal points `turn` from the x axis, and the
 *   shortest rotation then tips the flower to its axis;
 * - 16: size, above 0 and at most 1. The open radius is radius_m * sqrt(size) (`radius` of partShape);
 * - 17: phase in [0, 1), the flower's own random number, for sway and colour;
 * - 18, 19: nothing, 0.
 * How far it has opened follows from its age, clock - birth, over openingAge of partShape, less the time it has been
 * losing health and fading, taken at the pace of a lack of water: opened = clamp((age - (1 - health) * wiltAge - fade *
 * flowerFadeAge) / openingAge, 0, 1). So a bud that wilts stays closed.
 */
export const FLOWER_RECORD_FLOATS = STEP_FLOWER_FLOATS;

/** The slots of the record of a stem piece or flower that hold births: its own and that in its lift. */
export const PART_BIRTHS = /** @type {const} */ ([3, 7]);

/**
 * The lift of a leaf, one vec4 in an array beside the leaf records, record by record: that of the base in slots 0 to 2
 * of its leaf record (leaf-layout.mjs), all 0 for a leaf that does not move. A group whose `liftCount` is 0 has none,
 * as the grass, and its leaves do not move: the renderer draws them with a shader compiled without the lift.
 */
export { LIFT_FLOATS };

/** The slot of a leaf's lift that holds a birth. */
export const LIFT_BIRTHS = /** @type {const} */ ([3]);

/** Phyllochrons by which a clock may fall short of a birth it reaches, as both are rounded. */
export const BIRTH_TOLERANCE = 1e-5;

/**
 * Records drawn in one call, of the same plants: the leaves and the parts that go with them. `version` stands for all
 * of its arrays. Every array may be longer than its count.
 * @typedef {import('./leaf-layout.mjs').LeafGroup & {
 *   lifts: Float32Array,
 *   liftCount: number,
 *   stems: Float32Array,
 *   stemCount: number,
 *   flowers: Float32Array,
 *   flowerCount: number
 * }} PartGroup
 *   `liftCount` is `leafCount`, or 0 for a species without stem pieces
 */

/**
 * The colours of stem pieces and stalks in health, as RGB from 0 to 1.
 * @typedef {object} StemColours
 * @property {readonly [number, number, number]} low near the ground
 * @property {readonly [number, number, number]} high
 * @property {readonly [number, number]} darkens_m the heights between which `low` goes over into `high`, model m
 * @property {boolean} stalksRipen whether a stalk turns straw with its flower, over `colourAge`
 */

/** Green at the ground, brownish towards the top as in the photos of the stock, but brighter. */
export const BROWNING_STEMS = /** @type {Readonly<StemColours>} */ (Object.freeze({
  low: [0.46, 0.60, 0.25], high: [0.50, 0.42, 0.34], darkens_m: [0.03, 0.20], stalksRipen: false,
}));

/**
 * What drawing the records takes from the species, the same for all of its plants: uniforms.
 * @typedef {object} PartShape
 * @property {number} elongationAge P over which a stem piece lengthens; 1 for a species without, which has no lifts
 * @property {number} openingAge P from the birth of a flower until it is open
 * @property {number} radius m, of an open flower of size 1
 * @property {number} stemFadeRate fade_s of a leaf over that of a stem piece
 * @property {number} flowerFadeRate the same over that of a flower
 * @property {number} wiltAge P an organ without water takes to lose its health
 * @property {number} flowerFadeAge P a flower takes to fade
 * @property {number} colourAge P at which a flower has its end colour
 * @property {number} bladeWidth how wide the blades of leaves are drawn, over the width in their bake
 * @property {Readonly<StemColours>} stemColours
 */

/**
 * @param {import('../../engine/species.mjs').Species} species
 * @returns {PartShape}
 */
export function partShape({ phyllochron_s: phyllochron, water, organs: { leaf, flower, stem } }) {
  return {
    elongationAge: stem?.elongation_age ?? 1,
    openingAge: flower.opening_age,
    radius: flower.radius_m,
    stemFadeRate: stem === undefined ? 1 : leaf.fade_s / stem.fade_s,
    flowerFadeRate: leaf.fade_s / flower.fade_s,
    wiltAge: water.wilt_s / phyllochron,
    flowerFadeAge: flower.fade_s / phyllochron,
    colourAge: flower.colour_age,
    bladeWidth: 1,
    stemColours: BROWNING_STEMS,
  };
}

/** The three numbers of a plant's pose clock: clock, alpha, fade clock. @typedef {ArrayLike<number>} PoseClock */

/** @returns {[number, number, number]} the base at `o` of `records`, moved by the lift at `l` of `lifts` */
function liftedBase(records, o, lifts, l, clock, elongationAge) {
  const birth = lifts[l + 3];
  const moved = smoothstep((clock - birth) / elongationAge) - smoothstep(-birth / elongationAge);
  return [
    records[o] + lifts[l] * moved, records[o + 1] + lifts[l + 1] * moved, records[o + 2] + lifts[l + 2] * moved,
  ];
}

/** What stem pieces and flowers share at a moment; null for one that is not born. */
function readPart(records, o, [clock, alpha, fadeClock], elongationAge, fadeRate) {
  const age = clock - records[o + 3];
  if (age < -BIRTH_TOLERANCE) return null;
  const x = records[o + 8];
  const y = records[o + 9];
  return {
    base: liftedBase(records, o, records, o + 4, clock, elongationAge),
    direction: /** @type {[number, number, number]} */ ([x, y, Math.sqrt(Math.max(0, 1 - x * x - y * y))]),
    age: Math.max(0, age),
    health: Math.min(1, Math.max(0, records[o + 12] + (records[o + 13] - records[o + 12]) * alpha)),
    fade: Math.min(1, Math.max(0, records[o + 14] + fadeClock * fadeRate)),
    row: records[o + 15],
  };
}

/**
 * The stem piece of a record at a moment, or null before its birth.
 * @param {Float32Array} records
 * @param {number} index
 * @param {PoseClock} poseClock of its plant
 * @param {PartShape} shape
 */
export function readStem(records, index, poseClock, { elongationAge, stemFadeRate }) {
  const o = index * STEM_RECORD_FLOATS;
  const part = readPart(records, o, poseClock, elongationAge, stemFadeRate);
  return part && {
    ...part, length: records[o + 10] * smoothstep(part.age / elongationAge), thickness: records[o + 11],
  };
}

/**
 * The flower of a record at a moment, or null before its birth. `opened` is the share of its opening that has passed,
 * `radius` that of the flower once open and `stalk` the distance from the foot of its stalk to its centre now, both m.
 * It stands as in still air and in full health: the shader lets a wilting flower hang and all nod in the wind.
 * @param {Float32Array} records
 * @param {number} index
 * @param {PoseClock} poseClock of its plant
 * @param {PartShape} shape
 */
export function readFlower(records, index, poseClock, shape) {
  const o = index * FLOWER_RECORD_FLOATS;
  const part = readPart(records, o, poseClock, shape.elongationAge, shape.flowerFadeRate);
  if (part === null) return null;
  const radius = shape.radius * Math.sqrt(records[o + 16]);
  const calyx = Math.min(records[o + 10], CALYX_DEPTH * radius);
  const lost = (1 - part.health) * shape.wiltAge + part.fade * shape.flowerFadeAge;
  const opened = Math.min(1, Math.max(0, (part.age - lost) / shape.openingAge));
  return {
    ...part, stalk: calyx + (records[o + 10] - calyx) * smoothstep(opened / UNFOLDS), turn: records[o + 11], opened,
    radius, phase: records[o + 17],
  };
}

/**
 * The base of a leaf at a moment, model m.
 * @param {Float32Array} records leaf records
 * @param {Float32Array} lifts
 * @param {number} index of the leaf in both
 * @param {PoseClock} poseClock of its plant
 * @param {PartShape} shape
 * @returns {[number, number, number]}
 */
export const readLeafBase = (records, lifts, index, [clock], { elongationAge }) =>
  liftedBase(records, index * LEAF_FLOATS, lifts, index * LIFT_FLOATS, clock, elongationAge);

/** Where the tint stands in a plant's floats of the plant table: the number after its pose clock. */
export const PLANT_TINT = 11;

/** Steps of a tint, so that rounding to float32 cannot make it 1. */
const TINT_STEPS = 2 ** 24;

/**
 * The tint of a plant, by which its flowers get their base colour: constant for life, evenly spread and independent of
 * its sway frequency, which takes the first draw of the same seed.
 * @param {number} seed of the plant
 * @returns {number} in [0, 1), exact in float32
 */
export function plantTint(seed) {
  const draw = mulberry32(seed);
  draw();
  return Math.floor(draw() * TINT_STEPS) / TINT_STEPS;
}
