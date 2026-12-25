// Grass wind: the wind field (global direction and speed plus travelling noise gusts) and one damped spring per
// plant for whole-plant lean. Pure module: no DOM, no WebGL. Positions in arena mm, wind in m/s, lean in radians.

/**
 * @typedef {object} WindParams
 * @property {number} speed_mps global wind speed
 * @property {number} direction_deg direction the wind blows toward, arena axes (0 = +x, 90 = +y)
 * @property {number} gust_mps peak extra speed the noise gusts add along the wind
 * @property {number} gust_scale_mm size of a gust patch
 * @property {number} gust_travel_mps how fast gust patches travel downwind
 * @property {number} max_lean_deg stem tip angle the plant approaches in very strong wind
 * @property {number} speed_ref_mps wind speed giving about 76% of max lean (tanh(1))
 * @property {number} spring_hz natural sway frequency of a plant at scale 1
 * @property {number} damping damping ratio of the sway spring (below 1 overshoots)
 */

/** Wind values that are not parameters, tuned by eye. */
export const GRASS_WIND = Object.freeze({
  gust_scale_mm: 1500,
  gust_travel_mps: 3,
  max_lean_deg: 60,
  speed_ref_mps: 8,
  spring_hz: 0.9,
  damping: 0.25,
  leaf_bend_deg: 35,
  leaf_sway_hz: 1.3,
  flutter_deg: 12,
  flutter_hz: 3,
  flip_start_mps: 7,
  flip_end_mps: 12,
  dry_wind_response: 0.3,
});

/**
 * The wind draw uniforms of gl.mjs's ViewWindUniforms, angles in radians.
 * @param {Pick<typeof GRASS_WIND, 'speed_ref_mps' | 'leaf_bend_deg' | 'leaf_sway_hz' | 'flutter_deg' | 'flutter_hz' |
 *   'flip_start_mps' | 'flip_end_mps' | 'dry_wind_response'>} w
 * @returns {Pick<import('./gl.mjs').ViewWindUniforms,
 *   'speedRef' | 'leafBend' | 'leafSwayHz' | 'flutter' | 'flutterHz' | 'flip' | 'dryWindResponse'>}
 */
export function windUniforms(w) {
  return {
    speedRef: w.speed_ref_mps,
    leafBend: w.leaf_bend_deg * Math.PI / 180,
    leafSwayHz: w.leaf_sway_hz,
    flutter: w.flutter_deg * Math.PI / 180,
    flutterHz: w.flutter_hz,
    flip: [w.flip_start_mps, w.flip_end_mps],
    dryWindResponse: w.dry_wind_response,
  };
}

/**
 * Deterministic 32-bit generator (mulberry32).
 * @param {number} seed
 * @returns {() => number} next value in [0, 1)
 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Hash of an integer lattice point to [0, 1). */
function hash2(ix, iy) {
  let h = Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iy, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/**
 * Smooth value noise in [0, 1].
 * @param {number} x
 * @param {number} y
 * @returns {number}
 */
export function valueNoise(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/**
 * Speed (m/s) the gusts add along the wind at arena (x, y) mm. Gusts are noise patches offset by how far they have
 * travelled, shaped so calm stretches separate the gusts.
 * @param {WindParams} p
 * @param {number} x
 * @param {number} y
 * @param {number} gustX how far the gust pattern has travelled, arena mm
 * @param {number} gustY
 * @returns {number}
 */
export function gustAt(p, x, y, gustX, gustY) {
  const u = (x - gustX) / p.gust_scale_mm;
  const v = (y - gustY) / p.gust_scale_mm;
  const n = 0.65 * valueNoise(u, v) + 0.35 * valueNoise(2.1 * u + 17.3, 2.1 * v - 5.7);
  return p.gust_mps * Math.max(0, (n - 0.4) / 0.6) ** 2;
}

/**
 * @typedef {object} PlantField
 * @property {number} count
 * @property {Float32Array} x arena mm
 * @property {Float32Array} y arena mm
 * @property {Float32Array} rotation rad
 * @property {Float32Array} scale relative to the mean plant size
 * @property {Float32Array} freq natural-frequency multiplier
 * @property {Float32Array} leanX tip angle components, arena axes, rad
 * @property {Float32Array} leanY
 * @property {Float32Array} velX
 * @property {Float32Array} velY
 * @property {Float32Array} windX wind sampled at the plant this step, m/s
 * @property {Float32Array} windY
 * @property {number} gustX how far the gust pattern has travelled, arena mm
 * @property {number} gustY
 */

/**
 * Moves the gust pattern downwind by the travel of `dt`. Step by step, so that a new direction bends its path from here
 * on instead of turning the travel so far. Mutates the field's gust offset.
 * @param {Pick<PlantField, 'gustX' | 'gustY'>} field
 * @param {Pick<WindParams, 'direction_deg' | 'gust_travel_mps'>} p
 * @param {number} dt s
 */
export function moveGusts(field, p, dt) {
  const direction = p.direction_deg * Math.PI / 180;
  const travel = p.gust_travel_mps * 1000 * dt;
  field.gustX += Math.cos(direction) * travel;
  field.gustY += Math.sin(direction) * travel;
}

/** Lean (rad) and lean velocity (rad/s) up to which a plant counts as upright and still: far below a pixel. */
const STILL = 1e-5;

/**
 * Sets every plant upright and still if none leans or moves by more than STILL. Otherwise changes nothing.
 * @param {PlantField} field
 * @returns {boolean} whether it did
 */
export function settlePlants({ count, leanX, leanY, velX, velY }) {
  const motion = [leanX, leanY, velX, velY];
  for (const values of motion) {
    for (let i = 0; i < count; i++) if (!(Math.abs(values[i]) <= STILL)) return false;
  }
  for (const values of motion) values.fill(0, 0, count);
  return true;
}

/**
 * Moves the gust pattern downwind, samples the wind at every plant and steps its lean spring (semi-implicit Euler).
 * Taller plants lean further and sway slower. Mutates the field's gust offset and lean, velocity and wind arrays.
 * @param {PlantField} field
 * @param {WindParams} p
 * @param {number} dt s
 */
export function stepPlants(field, p, dt) {
  moveGusts(field, p, dt);
  const direction = p.direction_deg * Math.PI / 180;
  const dx = Math.cos(direction);
  const dy = Math.sin(direction);
  const maxLean = p.max_lean_deg * Math.PI / 180;
  const limit = 1.25 * maxLean;
  for (let i = 0; i < field.count; i++) {
    const speed = p.speed_mps + (p.gust_mps > 0 ? gustAt(p, field.x[i], field.y[i], field.gustX, field.gustY) : 0);
    const windX = dx * speed;
    const windY = dy * speed;
    field.windX[i] = windX;
    field.windY[i] = windY;
    const s = field.scale[i];
    const target = speed > 1e-6 ? maxLean * Math.tanh(speed * s / p.speed_ref_mps) / speed : 0;
    const omega = 2 * Math.PI * p.spring_hz * field.freq[i] / Math.sqrt(s);
    const k = omega * omega;
    const c = 2 * p.damping * omega;
    field.velX[i] += (k * (windX * target - field.leanX[i]) - c * field.velX[i]) * dt;
    field.velY[i] += (k * (windY * target - field.leanY[i]) - c * field.velY[i]) * dt;
    let lx = field.leanX[i] + field.velX[i] * dt;
    let ly = field.leanY[i] + field.velY[i] * dt;
    const lean = Math.sqrt(lx * lx + ly * ly);
    if (lean > limit) {
      lx *= limit / lean;
      ly *= limit / lean;
    }
    field.leanX[i] = lx;
    field.leanY[i] = ly;
  }
}
