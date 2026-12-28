// The leaf records of engine/pose.mjs as the graphics card sees them, and what they must give. Not a test file.
//
// `posedLeaves` does in JavaScript what render/organ/leaf-shader.mjs does with a record and its plant's pose clock.
// `referenceLeaves` is the arithmetic that posed the leaves at any moment on the CPU before GM36. Both write a leaf as
// the same 16 numbers: base x, y, z, scale; shoot axis x, y, azimuth, age; health, fade, enclosed length, phase; plant,
// variant, angle offset, sheath offset.

const { smoothstep, standsOf } = require('./glade-engine-lives.js');
const { appendRecords, createGroup } = require('../../public/worlds/glade/render/organ/part-groups.mjs');
const { BIRTH_TOLERANCE } = require('../../public/worlds/glade/render/organ/part-layout.mjs');

const RECORD_FLOATS = 28;
const POSED_FLOATS = 16;
const HALF_PI = Math.PI / 2;

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const mix = (a, b, t) => a * (1 - t) + b * t;

/** The reference leaf of the bake, whose full sheath is the shader's u_sheathLength. */
const SHEATH_M = Math.fround(0.08);
const ELONGATION_AGE = 2;

/**
 * The leaf of the record at `o`, or null if it is not born yet.
 * @param {Float32Array} r
 * @param {number} o
 * @param {ArrayLike<number>} poseClock clock, alpha and fade clock of its plant
 * @returns {number[] | null}
 */
function shaderLeaf(r, o, [clock, alpha, fadeClock]) {
  const extensionAt = (age) => smoothstep(age / ELONGATION_AGE);
  const fadeAt = (fade) => clamp01(fade + fadeClock);
  const age = clock - r[o + 6];
  if (age < -BIRTH_TOLERANCE) return null;
  const extension = extensionAt(age);
  const own = (r[o + 3] * SHEATH_M + r[o + 7]) * extension;
  const enclosedBy = (at) =>
    Math.max(0, r[at] * extensionAt(clock - r[at + 1]) - own) * (1 - fadeAt(r[at + 2]));
  const outward = r[o + 9] * (1 - alpha) * (1 - 2 * alpha) + r[o + 10] * 4 * alpha * (1 - alpha) +
    r[o + 11] * alpha * (2 * alpha - 1);
  return [
    r[o], r[o + 1], r[o + 2], r[o + 3],
    outward * Math.cos(r[o + 8]), outward * Math.sin(r[o + 8]), r[o + 4], Math.max(0, age),
    mix(r[o + 12], r[o + 13], alpha), fadeAt(r[o + 14]),
    Math.max(enclosedBy(o + 16), enclosedBy(o + 20), enclosedBy(o + 24)),
    r[o + 15], r[o + 19], r[o + 23], r[o + 5], r[o + 7] * extension,
  ];
}

/**
 * Writes the born leaves of a plant at `alpha`, from its records.
 * @param {object} engine with writePoseClock
 * @param {object} plant
 * @param {object} species
 * @param {number} alpha
 * @param {number} row
 * @param {Float32Array} out POSED_FLOATS per leaf
 * @param {number} index first leaf to write
 * @returns {number} the leaf after the last one written
 */
function posedLeaves(engine, plant, species, alpha, row, out, index) {
  const group = createGroup();
  appendRecords(group, plant, species, row);
  const clock = new Float32Array(3);
  engine.writePoseClock(plant.clock - plant.shownClock, plant.lastClock, plant.lastDt / species.organs.leaf.fade_s,
    alpha, clock, 0);
  let next = index;
  for (let o = 0; o < RECORD_FLOATS * group.leafCount; o += RECORD_FLOATS) {
    const leaf = shaderLeaf(group.records, o, clock);
    if (leaf) out.set(leaf, POSED_FLOATS * next++);
  }
  return next;
}

const meanHealth = (weights, weighted, count, sum) => (weights > 0 ? weighted / weights : count > 0 ? sum / count : 0);

/**
 * The same leaves as posedLeaves by the arithmetic before GM36, read from the plant's leaf objects. A leaf on a stem
 * piece stands where the end of the step finds it, along the piece, and only leaves on the same piece enclose it.
 * `engine` gives the names of `dropped`.
 */
function referenceLeaves({ NOT_DROPPED, DROPPED_BEFORE, DROPPED_LAST }, plant, species, alpha, row, out, index) {
  const { fade_s: fadeSeconds, reference } = species.organs.leaf;
  const lean = (species.shoot_lean_deg * Math.PI) / 180;
  const clock = plant.clock - (1 - alpha) * plant.lastClock;
  const time = plant.time - (1 - alpha) * plant.lastDt;
  const stands = plant.pieces.length > 0 ?
    standsOf(plant.symbols, plant.clock, species.organs.stem.elongation_age) : null;
  let next = index;
  const bornOf = (organs, seconds) => organs.filter((leaf) => leaf.birth <= clock + 1e-9).map((leaf) => {
    const age = Math.max(0, clock - leaf.birth);
    const extension = smoothstep(age / reference.elongation_age);
    const fade = clamp01((time - leaf.fadeStart) / seconds);
    const health = leaf.prevHealth + (leaf.health - leaf.prevHealth) * alpha;
    return { leaf, age, extension, fade, health, own: leaf.sheath_m * extension, weight: extension * (1 - fade) };
  });
  for (const { symbol: shoot, leaves, flowers } of plant.shoots) {
    const born = bornOf(leaves, fadeSeconds);
    if (born.length === 0) continue;
    const meanOf = (some) => meanHealth(some.reduce((sum, l) => sum + l.weight, 0),
      some.reduce((sum, l) => sum + l.weight * l.health, 0), some.length, some.reduce((sum, l) => sum + l.health, 0));
    // Flowers that are drawn count in the lean as leaves do, and neither does on a stem piece of the shoot.
    const { flower } = species.organs;
    const organs = (flowers.length === 0 || flower.drawn === false ? born : [...born, ...bornOf(flowers, flower.fade_s)])
      .filter(({ leaf }) => !leaf.below || leaf.below.shoot !== shoot);
    const staying = organs.filter(({ leaf }) => leaf.dropped === NOT_DROPPED || leaf.dropped === DROPPED_LAST);
    const leaning = organs.filter(({ leaf }) => leaf.dropped !== DROPPED_BEFORE);
    let health = meanOf(staying);
    if (leaning.length > staying.length) health = meanOf(leaning) + (health - meanOf(leaning)) * alpha;
    born.forEach(({ leaf, age, extension, fade, health: ownHealth, own }, k) => {
      const { base, azimuth, splay, stretch } = stands?.get(leaf) ?? { ...shoot, stretch: 0 };
      // The lean is that of the shoot's own axis.
      const leans = azimuth === shoot.azimuth && splay === shoot.splay;
      const outward = Math.sin(Math.min(HALF_PI, splay + (leans ? lean * (1 - health) : 0)));
      let height = own;
      for (const older of born.slice(0, k)) {
        if (stands && stands.get(older.leaf).stretch !== stretch) continue;
        if (older.fade < 1) height = Math.max(height, own + (older.own - own) * (1 - older.fade));
      }
      out.set([
        ...base, leaf.scale, outward * Math.cos(azimuth), outward * Math.sin(azimuth), leaf.azimuth, age,
        ownHealth, fade, height - own, leaf.phase, row, leaf.variant, leaf.angle_offset,
        own - leaf.scale * reference.sheath_m * extension,
      ], POSED_FLOATS * next++);
    });
  }
  return next;
}

module.exports = { RECORD_FLOATS, POSED_FLOATS, shaderLeaf, posedLeaves, referenceLeaves };
