// Where a leaf's blade lies and how much of it faces up (GM24): 4 points per blade, in plant coordinates. A flower
// lies as a level disc at the end of its stalk (GF17, GF33), in as many points. The age curves are
// those of dev/organ/leaf_curves.py, the placement that of dev/organ/placement.py, the outline and curl those of
// dev/organ/leaf_mesh.py. Wind, wilting and the lean of an unhealthy shoot are left out. Pure module.

/** @typedef {import('./species.mjs').ShootSymbol} ShootSymbol */
/** @typedef {import('./species.mjs').Leaf} Leaf */
/** @typedef {import('./species.mjs').Flower} Flower */

export const BLADE_POINTS = 4;
/**
 * Age in phyllochrons from which the light map takes a leaf's shape as final. The blade's start on the sheath's wrap
 * still moves outward until about age 7, by under 1 mm.
 */
export const MATURE_AGE = 3;

/** Sheath length of a full-size leaf, m. */
export const SHEATH_M = 0.08;
/** Midrib length of a full-size leaf, m. */
export const BLADE_M = 0.2;
/** Age in phyllochrons at which a leaf is fully extended. */
export const ELONGATION_AGE = 2;
const WIDTH_M = 0.013;
/** Blade fraction over which the midrib turns from the shoot axis to its angle. */
const COLLAR_BEND = 0.15;
const DEG = Math.PI / 180;

/**
 * @param {number} x clamped to 0 to 1
 * @returns {number} 3x² - 2x³
 */
export const smoothstep = (x) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/** Width of the flat blade at fraction s, less what the curl of its cross-section hides. */
function visibleWidth(s) {
  const curl = 0.35 + 2.6 * (1 - s) ** 1.5;
  return WIDTH_M * Math.min(1, 0.5 + 1.6 * s) * (1 - s) ** 0.6 * (Math.sin(curl / 2) / (curl / 2));
}

/** Blade fraction of each point: the middle of its piece. */
const AT = Float64Array.from({ length: BLADE_POINTS }, (_, i) => (i + 0.5) / BLADE_POINTS);
/** Area of each piece at full size, m². */
const PIECE_M2 = Float64Array.from({ length: BLADE_POINTS }, (_, i) => {
  let width = 0;
  for (let j = 0; j < 16; j++) width += visibleWidth((i + (j + 0.5) / 16) / BLADE_POINTS) / 16;
  return (width * BLADE_M) / BLADE_POINTS;
});
/** How far the midrib has turned at each point, 0 to 1. */
const BENT = AT.map((s) => smoothstep(s / COLLAR_BEND));

/**
 * Writes the BLADE_POINTS points of a blade into `out` as x, y, z (m, plant coordinates) and projected area (m²).
 * The midrib's collar bend is taken as a straight piece half a bend long along the axis, then the full angle.
 * @param {Pick<ShootSymbol, 'base' | 'azimuth' | 'splay'>} shoot
 * @param {Pick<Leaf, 'azimuth' | 'angle_offset' | 'scale' | 'sheath_m'>} leaf
 * @param {number} age phyllochrons
 * @param {number} enclosing_m longest full-length sheath among the older leaves that enclose this one, 0 for none
 * @param {number} areaFactor `area_factor` of the species' leaves; it changes the areas, not where the points lie
 * @param {Float64Array} out 4 numbers per point
 */
export function bladePoints(shoot, leaf, age, enclosing_m, areaFactor, out) {
  const extension = smoothstep(age / ELONGATION_AGE);
  const angle = (8 + 12 * extension + 28 * smoothstep(age - 2)) * DEG;
  const arch = 0.4 + 0.5 * smoothstep(age / 3);
  const open = smoothstep((age - 0.6) / 1.2);
  const offset = leaf.angle_offset;
  const size = leaf.scale * extension;
  const own = leaf.sheath_m * extension;
  const length = BLADE_M * size;
  const enclosed = Math.min(length, Math.max(0, enclosing_m - own));
  const free = length > 0 ? 1 - enclosed / length : 0;
  // A rolled blade still shades a little.
  const facing = size * size * free * free * (0.2 + 0.8 * open) * areaFactor;

  // The minimal rotation taking +Z onto the shoot axis (ax, ay, az).
  const outward = Math.sin(shoot.splay);
  const ax = outward * Math.cos(shoot.azimuth);
  const ay = outward * Math.sin(shoot.azimuth);
  const az = Math.cos(shoot.splay);
  const q = 1 / (1 + az);
  const xx = 1 - ax * ax * q;
  const xy = -ax * ay * q;
  const yy = 1 - ay * ay * q;
  const c = Math.cos(leaf.azimuth);
  const s = Math.sin(leaf.azimuth);
  // Where the leaf's outward direction (c, s, 0) goes.
  const ox = xx * c + xy * s;
  const oy = xy * c + yy * s;
  const oz = -(ax * c + ay * s);

  // The midrib in the leaf plane: r outward from the axis, h along it. It starts on the sheath's wrap.
  const half = COLLAR_BEND / 2;
  const reach = length * free;
  let r = size * Math.min(0.0008 + 0.00025 * age, 0.0025) + reach * half * Math.sin(offset);
  let h = own + enclosed + reach * half * Math.cos(offset);
  let from = half;
  for (let i = 0; i < BLADE_POINTS; i++) {
    const at = AT[i];
    const mid = (from + at) / 2;
    const step = offset + angle + arch * mid * mid;
    r += reach * (at - from) * Math.sin(step);
    h += reach * (at - from) * Math.cos(step);
    from = at;
    const turn = offset + angle * BENT[i] + arch * at * at;
    const o = 4 * i;
    out[o] = shoot.base[0] + r * ox + h * ax;
    out[o + 1] = shoot.base[1] + r * oy + h * ay;
    out[o + 2] = shoot.base[2] + r * oz + h * az;
    out[o + 3] = PIECE_M2[i] * facing * Math.abs(Math.cos(turn) * oz - Math.sin(turn) * az);
  }
}

/** How far the centroid of a quarter disc lies from the centre, in radii. */
const QUARTER_CENTROID = (4 * Math.SQRT2) / (3 * Math.PI);

/**
 * The end of a flower's stalk, where its centre is. The stalk stands in its full length from the flower's birth on.
 * @param {readonly number[]} base x, y, z in m where the flower grows, plant coordinates
 * @param {Pick<Flower, 'azimuth' | 'splay' | 'stalk_m'>} flower
 * @param {number[] | Float64Array} out its first 3 numbers are written. Not the `base` of a Stand, which can be
 *   the shoot's own
 */
export function stalkEnd(base, { azimuth, splay, stalk_m: length }, out) {
  const outward = length * Math.sin(splay);
  out[0] = base[0] + outward * Math.cos(azimuth);
  out[1] = base[1] + outward * Math.sin(azimuth);
  out[2] = base[2] + length * Math.cos(splay);
}

/**
 * How wide a flower is shown at every twentieth of its opening, over its open width (GF53): the radius of each stage of
 * the bake (dev/organ/flower_mesh.py), with the bud swelling to its size at first (BUD_SWELLS of
 * render/organ/part-layout.mjs).
 */
const OPENING_WIDTHS = Object.freeze([0, 0.031, 0.08, 0.093, 0.101, 0.109, 0.113, 0.12, 0.128, 0.13, 0.149, 0.21, 0.299,
  0.409, 0.546, 0.714, 0.845, 0.913, 0.954, 0.987, 1]);

/**
 * @param {number} opened share of the opening that has passed, from 0; above 1 it is open
 * @returns {number} the width it shows over that of the open flower
 */
export function openingWidth(opened) {
  const at = opened * (OPENING_WIDTHS.length - 1);
  const stage = Math.floor(at);
  if (stage >= OPENING_WIDTHS.length - 1) return 1;
  return OPENING_WIDTHS[stage] + (at - stage) * (OPENING_WIDTHS[stage + 1] - OPENING_WIDTHS[stage]);
}

/**
 * Writes the points of a flower into `out` as bladePoints does: one per quarter of its disc, with the quarter's area.
 * The disc lies level at the end of the stalk, however the flower is tilted (GF33).
 * @param {readonly number[]} base x, y, z in m where the flower grows, plant coordinates
 * @param {Pick<Flower, 'size' | 'azimuth' | 'splay' | 'turn' | 'stalk_m'>} flower
 * @param {Pick<import('./species.mjs').FlowerOrgan, 'radius_m' | 'opening_age'>} organ
 * @param {number} age phyllochrons
 * @param {Float64Array} out 4 numbers per point
 */
export function flowerPoints(base, flower, organ, age, out) {
  const { size, turn } = flower;
  const radius = organ.radius_m * Math.sqrt(size) * openingWidth(age / organ.opening_age);
  stalkEnd(base, flower, out);
  const x = out[0];
  const y = out[1];
  const z = out[2];
  for (let i = 0; i < BLADE_POINTS; i++) {
    const towards = turn + (2 * Math.PI * i) / BLADE_POINTS;
    const o = 4 * i;
    out[o] = x + QUARTER_CENTROID * radius * Math.cos(towards);
    out[o + 1] = y + QUARTER_CENTROID * radius * Math.sin(towards);
    out[o + 2] = z;
    out[o + 3] = (Math.PI * radius * radius) / BLADE_POINTS;
  }
}

/** Projected area of a full-size mature leaf of the grass on an upright shoot at 1000 mm per model metre, mm². */
export const REFERENCE_AREA_MM2 = (() => {
  const out = new Float64Array(4 * BLADE_POINTS);
  bladePoints({ base: [0, 0, 0], azimuth: 0, splay: 0 }, { azimuth: 0, angle_offset: 0, scale: 1, sheath_m: SHEATH_M },
    MATURE_AGE, 0, 1, out);
  let area = 0;
  for (let i = 0; i < BLADE_POINTS; i++) area += out[4 * i + 3];
  return area * 1e6;
})();
