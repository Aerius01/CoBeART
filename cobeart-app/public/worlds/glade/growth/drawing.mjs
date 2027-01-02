// What the renderer draws of a plant of this engine: the records of its leaves, stem pieces and flowers, in the layouts
// of render/organ/leaf-layout.mjs and part-layout.mjs, and its pose clock. A Drawing remembers what the plant itself
// does not: how well each part was a turn ago, and the parts that are lost but still to be seen. Pure module; the
// plant is only read, a Drawing and the arrays of a group are changed in place.
//
// How to use it:
// 1. createDrawing() with the plant, and noteTurn after every turn that it takes, up to the one in which it dies;
// 2. after each turn, and only then, write its records: recordCounts for the room they need, then writeRecords
//    (appendDrawing of render/organ/part-groups.mjs does both). They hold until its next turn, or for good if it died;
// 3. on every frame writePoseClock, which moves the plant along them;
// 4. forget the plant once isGone.
//
// The picture runs one turn behind the engine: between the turns at T and T + dt it goes from T - dt to T. What the
// turn at T built shows from T + dt on, what it lost starts to wilt at once. Births and ages are in P, `pace.build_s`.

import { BLADE_M, ELONGATION_AGE, SHEATH_M, smoothstep } from '../engine/blade.mjs';
import { LEAF_FLOATS, fadeAt } from '../engine/pose.mjs';
import { LIFT_FLOATS, STEP_FLOWER_FLOATS, STEP_STEM_FLOATS } from '../engine/pose-parts.mjs';
import { organsOf } from './tree.mjs';

/** @typedef {import('./tree.mjs').Piece} Piece */
/** @typedef {import('./tree.mjs').Organ} Organ */

/** Seconds in which a part that was dropped loses the health it had left, and in which every lost part then fades. */
const WILT_S = 1;
export const FADE_S = 1;
/** P over which a stem piece is drawn lengthening; to the engine it has its full length at once. */
export const PIECE_GROWS_P = 1;
/** Seconds by which two sums of the same turns may differ. */
const TIME_TOLERANCE_S = 1e-6;
/** Steps of a wind phase, so that rounding to float32 cannot make it 1. */
const PHASE_STEPS = 2 ** 16;

/**
 * How a part fares over the last turn. Health goes evenly from `before` to `after`.
 * @typedef {object} Condition
 * @property {number} before
 * @property {number} after
 * @property {number} wilting health lost per s by a part that was dropped, 0 for all others
 * @property {number} fadeStart s, Infinity while it is part of the plant
 */

/**
 * @typedef {object} Drawing
 * @property {Map<Piece | Organ, Condition>} parts all to be drawn, without the crown, which has no length
 * @property {number} time s, of the last turn
 * @property {number} dt s, its length; 0 before the first
 * @property {number} build_s `pace.build_s` of the plant in that turn
 * @property {boolean} isDead
 */

/**
 * What the records take from the look of the species (render/organ/growth-look.mjs).
 * @typedef {object} DrawnLook
 * @property {boolean} hasSheaths whether the foot of a leaf wraps its stem piece
 * @property {number} stemThickness_m
 * @property {number} flowerRadius_m of an open flower as drawn
 * @property {readonly unknown[]} variants of the leaf's texture
 */

/**
 * Where the records go: a PartGroup of render/organ/part-layout.mjs, or the like.
 * @typedef {object} RecordArrays
 * @property {Float32Array} records of leaves
 * @property {number} leafCount
 * @property {Float32Array} lifts
 * @property {number} liftCount
 * @property {Float32Array} stems
 * @property {number} stemCount
 * @property {Float32Array} flowers
 * @property {number} flowerCount
 */

/** @returns {Drawing} of a plant that has not taken a turn yet, of which nothing shows */
export const createDrawing = () => ({ parts: new Map(), time: 0, dt: 0, build_s: 1, isDead: false });

const isOrgan = (part) => 'kind' in part;

/** The condition of a part over the turn that `drawing` is at, new for one that it does not know yet. */
function conditionOf({ parts }, part) {
  let condition = parts.get(part);
  if (condition === undefined) {
    condition = { before: part.health, after: part.health, wilting: 0, fadeStart: Infinity };
    parts.set(part, condition);
  }
  return condition;
}

/** Notes a part that the turn from `began` to `time` took from the plant. */
function noteLoss(condition, health, began, time) {
  if (health <= 0) {
    condition.after = 0;
    condition.fadeStart = time;
    return;
  }
  condition.wilting = condition.before / WILT_S;
  condition.after = Math.max(0, condition.before - condition.wilting * (time - began));
  condition.fadeStart = began + WILT_S;
}

/**
 * Takes in a turn of the plant. Call it after every one, also if the plant rested, and before the next.
 * @param {Drawing} drawing changed in place
 * @param {Pick<import('./plant.mjs').Plant, 'species' | 'pieces'>} plant as the turn left it
 * @param {Pick<import('./plant.mjs').Turn, 'lost' | 'hasDied'>} turn
 * @param {number} time s, the `time` of the turn's Around
 * @param {number} dt s since its last turn, as given to takeTurn
 */
export function noteTurn(drawing, plant, { lost, hasDied }, time, dt) {
  if (drawing.isDead) throw new Error('noteTurn: this plant has died and takes no more turns; draw it until isGone');
  if (!(dt > 0)) throw new Error(`noteTurn: dt is ${dt}; give the seconds since the last turn, above 0`);
  if (drawing.dt > 0 && Math.abs(time - drawing.time - dt) > TIME_TOLERANCE_S) {
    throw new Error(`noteTurn: a turn of ${dt} s at ${time} s does not follow the last one, at ${drawing.time} s; ` +
      'note every turn of the plant, with its own time');
  }
  const began = time - dt;
  const { parts } = drawing;
  for (const [part, condition] of parts) {
    if (began >= condition.fadeStart + FADE_S - TIME_TOLERANCE_S) parts.delete(part);
    condition.before = condition.after;
    condition.after = Math.max(0, condition.before - condition.wilting * dt);
  }
  Object.assign(drawing, { time, dt, build_s: plant.species.pace.build_s, isDead: hasDied });
  for (const part of lost) noteLoss(conditionOf(drawing, part), part.health, began, time);
  if (hasDied) return;
  for (const part of [...plant.pieces.slice(1), ...organsOf(plant)]) {
    conditionOf(drawing, part).after = part.health;
  }
}

/** Seconds from the start of the last turn to the moment shown at `time`. Only a dead plant goes on past its end. */
function shownSince(caller, { time: noted, dt, isDead }, time) {
  const since = time - noted;
  if (!(since >= -TIME_TOLERANCE_S)) {
    throw new Error(`${caller}: the time is ${time} s, before the last turn of the plant at ${noted} s; give that of ` +
      'the world now');
  }
  return isDead ? Math.max(0, since) : Math.min(dt, Math.max(0, since));
}

/**
 * @param {Drawing} drawing
 * @param {number} time s, of the world now
 * @returns {boolean} whether the plant has died and nothing of it is left to be seen, so that it can be forgotten
 */
export function isGone(drawing, time) {
  if (!drawing.isDead) return false;
  const shown = drawing.time - drawing.dt + shownSince('isGone', drawing, time);
  return [...drawing.parts.values()].every(({ fadeStart }) => shown >= fadeStart + FADE_S - TIME_TOLERANCE_S);
}

/**
 * Writes the three numbers of a plant's pose clock (render/organ/part-layout.mjs), which place its records in time.
 * @param {Drawing} drawing
 * @param {number} time s, of the world now: from the last turn of the plant to its next. If that is late the plant
 *   stands still; a dead one goes on
 * @param {Float32Array} out
 * @param {number} o where they start
 */
export function writePoseClock(drawing, time, out, o) {
  const { dt, build_s: p } = drawing;
  if (dt === 0) {
    out.fill(0, o, o + 3);
    return;
  }
  const since = shownSince('writePoseClock', drawing, time);
  out[o] = (since - dt) / p;
  out[o + 1] = since / dt;
  out[o + 2] = (since - dt) / FADE_S;
}

/**
 * Whether the sheath of its leaf hides a piece over the whole turn: it has its full length then, and shrinks as soon
 * as the leaf loses health. So the piece comes and goes while it is hidden, but for a few pixels that can show at the
 * joints.
 */
function isCovered({ parts, time, dt, build_s: p }, { leaf }, { hasSheaths }) {
  if (!hasSheaths || leaf === null) return false;
  const { before, after, fadeStart } = parts.get(leaf) ?? { fadeStart: 0 };
  return fadeStart === Infinity && before === 1 && after === 1 && (time - dt - leaf.birth) / p >= ELONGATION_AGE;
}

/** The parts to be drawn, by the kind of their record. */
function sorted(drawing, look) {
  /** @type {{leaves: Organ[], flowers: Organ[], stems: Piece[]}} */
  const kinds = { leaves: [], flowers: [], stems: [] };
  for (const part of drawing.parts.keys()) {
    if (!isOrgan(part)) {
      if (!isCovered(drawing, part, look)) kinds.stems.push(part);
    } else if (part.kind === 'leaf') kinds.leaves.push(part);
    else kinds.flowers.push(part);
  }
  return kinds;
}

/**
 * @param {Drawing} drawing
 * @param {DrawnLook} look
 * @returns {{leaves: number, stems: number, flowers: number}} how many records writeRecords writes; as many lifts as
 *   leaves
 */
export function recordCounts(drawing, look) {
  const { leaves, stems, flowers } = sorted(drawing, look);
  return { leaves: leaves.length, stems: stems.length, flowers: flowers.length };
}

/**
 * Writes where the end of `piece` is once the turn is over, and its lift: how the pieces up to it that still lengthen
 * move it. All follow the one that lengthens the most, scaled so that both ends of the turn are right.
 */
function writeEnd({ time, dt, build_s: p }, piece, base, baseAt, lift, liftAt) {
  for (let k = 0; k < 3; k++) base[baseAt + k] = piece.end[k];
  lift.fill(0, liftAt, liftAt + LIFT_FLOATS);
  const shrunk = [0, 0, 0];
  const moved = [0, 0, 0];
  let most = 0;
  let share = 1;
  let birth = 0;
  // A piece is never older than the one it stands on, so below a full-grown one nothing moves.
  for (let at = piece; at.parent !== null; at = at.parent) {
    const age = (time - at.birth) / p;
    const grownBefore = smoothstep((age - dt / p) / PIECE_GROWS_P);
    if (grownBefore === 1) break;
    const grown = smoothstep(age / PIECE_GROWS_P);
    for (let k = 0; k < 3; k++) {
      const length = at.end[k] - at.parent.end[k];
      shrunk[k] += (1 - grown) * length;
      moved[k] += (grown - grownBefore) * length;
    }
    if ((grown - grownBefore) * at.length_m > most) {
      most = (grown - grownBefore) * at.length_m;
      share = grown - grownBefore;
      birth = -age;
    }
  }
  for (let k = 0; k < 3; k++) {
    base[baseAt + k] -= shrunk[k];
    lift[liftAt + k] = moved[k] / share;
  }
  lift[liftAt + 3] = birth;
}

/**
 * A number in [0, 1) that stays with a piece and what grows on it: taken from what its own chance has made of it, not
 * from the random numbers of the plant, whose growth must not depend on how it is drawn.
 * @param {Piece} piece
 * @param {number} salt another one gives another number
 */
function numberOf({ turn, jitter, place, order }, salt) {
  const at = salt * (turn + 3 * jitter + 0.7 * place + 0.1 * order);
  return at - Math.floor(at);
}
const PHASE_SALT = 1009;
const VARIANT_SALT = 2741;
const phaseOf = (piece) => Math.floor(numberOf(piece, PHASE_SALT) * PHASE_STEPS) / PHASE_STEPS;

/** Writes at `o` the health before and after the turn and the fade at its end. */
function writeCondition(out, o, { parts, time }, part) {
  const { before, after, fadeStart } = parts.get(part);
  out[o] = before;
  out[o + 1] = after;
  out[o + 2] = fadeAt(fadeStart, time, FADE_S);
}

/** Writes at `o` x and y of a direction. */
function writeDirection(out, o, { azimuth, splay }) {
  out[o] = Math.sin(splay) * Math.cos(azimuth);
  out[o + 1] = Math.sin(splay) * Math.sin(azimuth);
}

/** A leaf of a species with sheaths starts where its piece does, so that its blade starts where the piece ends. */
function writeLeaf(drawing, leaf, { hasSheaths, variants }, row, out, index, lifts, liftIndex) {
  const { piece, scale } = leaf;
  const o = index * LEAF_FLOATS;
  out.fill(0, o, o + LEAF_FLOATS);
  writeEnd(drawing, hasSheaths ? piece.parent : piece, out, o, lifts, liftIndex * LIFT_FLOATS);
  out[o + 3] = scale;
  out[o + 4] = leaf.azimuth;
  out[o + 5] = leaf.angle_offset;
  out[o + 6] = (leaf.birth - drawing.time) / drawing.build_s;
  out[o + 7] = (hasSheaths ? piece.length_m : 0) - scale * SHEATH_M;
  out[o + 8] = piece.azimuth;
  out[o + 9] = out[o + 10] = out[o + 11] = Math.sin(piece.splay);
  writeCondition(out, o + 12, drawing, leaf);
  out[o + 15] = phaseOf(piece);
  out[o + 19] = row;
  out[o + 23] = Math.floor(numberOf(piece, VARIANT_SALT) * variants.length);
  return piece.end[2] + scale * BLADE_M;
}

/** Writes what stem pieces and flowers share: where they stand, when they were born and how they fare. */
function writeStand(drawing, part, foot, row, out, o) {
  writeEnd(drawing, foot, out, o, out, o + 4);
  out[o + 3] = (part.birth - drawing.time) / drawing.build_s;
  writeCondition(out, o + 12, drawing, part);
  out[o + 15] = row;
}

function writeStem(drawing, piece, { stemThickness_m: thickness }, row, out, index) {
  const o = index * STEP_STEM_FLOATS;
  writeStand(drawing, piece, piece.parent, row, out, o);
  writeDirection(out, o + 8, piece);
  out[o + 10] = piece.length_m;
  out[o + 11] = thickness;
  return piece.end[2];
}

function writeFlower(drawing, flower, { flowerRadius_m: radius }, row, out, index) {
  const { piece } = flower;
  const o = index * STEP_FLOWER_FLOATS;
  writeStand(drawing, flower, piece, row, out, o);
  writeDirection(out, o + 8, flower);
  out[o + 10] = flower.stalk_m;
  out[o + 11] = flower.turn;
  out[o + 16] = flower.size;
  out[o + 17] = phaseOf(piece);
  out[o + 18] = 0;
  out[o + 19] = 0;
  return piece.end[2] + flower.stalk_m * Math.cos(flower.splay) + radius * Math.sqrt(flower.size);
}

function checkRoom(out, floats, index, count, name) {
  if ((index + count) * floats > out.length) {
    throw new Error(`writeRecords: record ${index + count - 1} of the ${name} does not fit ${out.length} floats; ` +
      `make room for recordCounts, ${floats} floats each`);
  }
}

/**
 * Writes the records of all parts of a plant, also those it has lost that still wilt or fade.
 * @param {Drawing} drawing
 * @param {DrawnLook} look
 * @param {number} row the plant's row in the plant table
 * @param {RecordArrays} out its arrays are written from the counts on; the counts stay. A lift goes with every leaf
 * @returns {number} how high above the ground the plant can reach, m; 0 if nothing is to be drawn
 */
export function writeRecords(drawing, look, row, out) {
  const { leaves, stems, flowers } = sorted(drawing, look);
  checkRoom(out.records, LEAF_FLOATS, out.leafCount, leaves.length, 'leaves');
  checkRoom(out.lifts, LIFT_FLOATS, out.liftCount, leaves.length, 'lifts');
  checkRoom(out.stems, STEP_STEM_FLOATS, out.stemCount, stems.length, 'stems');
  checkRoom(out.flowers, STEP_FLOWER_FLOATS, out.flowerCount, flowers.length, 'flowers');
  return Math.max(0,
    ...leaves.map((leaf, i) =>
      writeLeaf(drawing, leaf, look, row, out.records, out.leafCount + i, out.lifts, out.liftCount + i)),
    ...stems.map((piece, i) => writeStem(drawing, piece, look, row, out.stems, out.stemCount + i)),
    ...flowers.map((flower, i) => writeFlower(drawing, flower, look, row, out.flowers, out.flowerCount + i)));
}
