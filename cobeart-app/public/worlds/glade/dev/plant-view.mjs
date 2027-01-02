// The plant page's camera and row layout: positions in arena mm, x_max at the left as in the world (D18). Pure module.

import { obliqueMatrix, topDownMatrix } from '../render/view.mjs';

/** Room each plant of the row gets, mm. */
export const SPACING_MM = 400;
/** Height of the view that one full plant fills well, mm, and the extra for a top view, which shows its width. */
const MIN_HEIGHT_MM = { oblique: 480, top: 520 };
/** The height the oblique view aims at, mm above the floor. */
const LOOK_HEIGHT_MM = 100;
/** Visible height of obliqueMatrix at its look-at point, over the arena span at zoom 1. */
const OBLIQUE_HEIGHT_PER_SPAN = 1.3 * 2 * Math.tan((35 * Math.PI) / 360);
const TOP_Z_MAX_MM = 1000;
/** Elevation of obliqueMatrix's camera above the floor, degrees. */
export const OBLIQUE_ELEVATION_DEG = 40;

/**
 * x of each place in a row centred on the origin, the first at the largest x, which the view shows at the left.
 * @param {number} places
 * @returns {number[]}
 */
export const rowPositions = (places) => Array.from({ length: places }, (_, i) => ((places - 1) / 2 - i) * SPACING_MM);

/** `m` times a translation down by `height`, so that the view looks at that height. */
function lifted(m, height) {
  const out = Float32Array.from(m);
  for (let row = 0; row < 4; row++) out[12 + row] = m[12 + row] - m[8 + row] * height;
  return out;
}

/** `m` after the scene is turned by `turn` about z and then tipped by `tip` about x, in degrees. */
function turned(m, turn, tip) {
  const [ct, st, cp, sp] = [turn, tip].flatMap((deg) => [Math.cos(deg * Math.PI / 180), Math.sin(deg * Math.PI / 180)]);
  // Columns: where the scene's x, y and z axes go.
  const axes = [[ct, st * cp, st * sp], [-st, ct * cp, ct * sp], [0, -sp, cp]];
  const out = Float32Array.from(m);
  axes.forEach(([x, y, z], c) => {
    for (let row = 0; row < 4; row++) out[4 * c + row] = m[row] * x + m[4 + row] * y + m[8 + row] * z;
  });
  return out;
}

/**
 * @param {'top' | 'oblique'} view
 * @param {number} places in the row
 * @param {number} aspect canvas width / height
 * @param {number} zoom 1 frames the whole row, a single plant large
 * @param {number} [turn] degrees the row is turned about its centre; positive moves its near side to the right
 * @param {number} [elevation] degrees the camera of the oblique view stands above the floor
 * @returns {Float32Array} view-projection
 */
export function viewMatrix(view, places, aspect, zoom, turn = 0, elevation = OBLIQUE_ELEVATION_DEG) {
  const height = Math.max(MIN_HEIGHT_MM[view], (places * SPACING_MM) / aspect);
  if (view === 'top') {
    const half = { x: (height * aspect) / 2, y: height / 2 };
    return turned(topDownMatrix({ x: [-half.x, half.x], y: [-half.y, half.y] }, zoom, TOP_Z_MAX_MM), turn, 0);
  }
  const half = height / OBLIQUE_HEIGHT_PER_SPAN / 2;
  const oblique = obliqueMatrix({ x: [-half, half], y: [-half, half] }, zoom, aspect);
  return lifted(turned(oblique, turn, OBLIQUE_ELEVATION_DEG - elevation), LOOK_HEIGHT_MM);
}

/**
 * @param {Float32Array} m a view-projection
 * @param {number} x in half widths of the canvas, to the right
 * @param {number} y in half heights of the canvas, up
 * @returns {Float32Array} `m` with its picture moved by that much
 */
export function pannedMatrix(m, x, y) {
  const out = Float32Array.from(m);
  for (let column = 0; column < 4; column++) {
    out[4 * column] += x * m[4 * column + 3];
    out[4 * column + 1] += y * m[4 * column + 3];
  }
  return out;
}

/** @typedef {[number, number]} Point px from the left and the top of the canvas */

/**
 * @param {Float32Array} m a view-projection
 * @param {readonly [number, number, number]} position arena mm
 * @param {readonly [number, number]} size of the canvas, px
 * @returns {Point | null} where the position shows; null behind the camera
 */
export function projectPoint(m, [x, y, z], [width, height]) {
  const [cx, cy, w] = [0, 1, 3].map((row) => m[row] * x + m[4 + row] * y + m[8 + row] * z + m[12 + row]);
  return w > 0 ? [(cx / w + 1) * width / 2, (1 - cy / w) * height / 2] : null;
}

/** Distance of `point` to the straight line from `from` to `to`. */
function distanceToSegment([px, py], [ax, ay], [bx, by]) {
  const [dx, dy] = [bx - ax, by - ay];
  const length2 = dx * dx + dy * dy;
  const share = length2 > 0 ? Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / length2)) : 0;
  return Math.hypot(px - ax - share * dx, py - ay - share * dy);
}

/**
 * The plant of a row that a click means: that whose upright line, from the floor to its top, shows nearest.
 * @param {Float32Array} m the view-projection of the picture clicked on
 * @param {readonly number[]} tops height of each plant of the row, mm, in the order of rowPositions
 * @param {Point} point clicked
 * @param {readonly [number, number]} size of the canvas, px
 * @returns {number} its place in the row
 */
export function pickPlant(m, tops, point, size) {
  const distances = rowPositions(tops.length).map((x, i) => {
    const [foot, top] = [0, tops[i]].map((z) => projectPoint(m, [x, 0, z], size));
    return foot && top ? distanceToSegment(point, foot, top) : Infinity;
  });
  return distances.indexOf(Math.min(...distances));
}
