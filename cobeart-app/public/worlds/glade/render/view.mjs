// View-projection matrices over the arena (positions in mm, z up). Pure module: no DOM, no WebGL.

/** @typedef {[number, number, number] | number[]} Vec3 */

/** @param {Vec3} a @param {Vec3} b @returns {number} */
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** @param {Vec3} a @param {Vec3} b @returns {number[]} */
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * @param {Vec3} a non-zero
 * @returns {number[]} the unit vector along a
 */
export const normalize = (a) => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };

/**
 * Column-major view-projection for the canonical top-down view (D18: arena x_max at the left, y_min at the top),
 * stretched to fill the canvas and zoomed about the arena centre.
 * @param {{x: [number, number], y: [number, number]}} arena
 * @param {number} zoom
 * @param {number} zMaxMm height mapped to the near plane
 * @returns {Float32Array}
 */
export function topDownMatrix(arena, zoom, zMaxMm) {
  const sx = (arena.x[1] - arena.x[0]) / zoom;
  const sy = (arena.y[1] - arena.y[0]) / zoom;
  const cx = (arena.x[0] + arena.x[1]) / 2;
  const cy = (arena.y[0] + arena.y[1]) / 2;
  const m = new Float32Array(16);
  m[0] = -2 / sx;
  m[12] = 2 * cx / sx;
  m[5] = -2 / sy;
  m[13] = 2 * cy / sy;
  // Depth spans -zMaxMm to zMaxMm because drooping leaves reach below the floor.
  m[10] = -1 / zMaxMm;
  m[15] = 1;
  return m;
}

/**
 * Column-major perspective view of the arena from its y_max side, tilted down, keeping D18's orientation
 * (x_max on the left, y_min away from the viewer).
 * @param {{x: [number, number], y: [number, number]}} arena
 * @param {number} zoom
 * @param {number} aspect canvas width / height
 * @returns {Float32Array}
 */
export function obliqueMatrix(arena, zoom, aspect) {
  const cx = (arena.x[0] + arena.x[1]) / 2;
  const cy = (arena.y[0] + arena.y[1]) / 2;
  const span = Math.max(arena.x[1] - arena.x[0], arena.y[1] - arena.y[0]);
  const dist = 1.3 * span / zoom;
  const elev = 40 * Math.PI / 180;
  const eye = [cx, cy + dist * Math.cos(elev), dist * Math.sin(elev)];
  const f = normalize([cx - eye[0], cy - eye[1], -eye[2]]);
  const r = normalize(cross(f, [0, 0, 1]));
  const u = cross(r, f);
  const view = [
    r[0], u[0], -f[0], 0,
    r[1], u[1], -f[1], 0,
    r[2], u[2], -f[2], 0,
    -dot(r, eye), -dot(u, eye), dot(f, eye), 1,
  ];
  const near = dist * 0.05;
  const far = dist * 4;
  const t = 1 / Math.tan((35 * Math.PI / 180) / 2);
  const proj = [
    t / aspect, 0, 0, 0,
    0, t, 0, 0,
    0, 0, (far + near) / (near - far), -1,
    0, 0, 2 * far * near / (near - far), 0,
  ];
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let row = 0; row < 4; row++) {
      let v = 0;
      for (let k = 0; k < 4; k++) v += proj[k * 4 + row] * view[c * 4 + k];
      out[c * 4 + row] = v;
    }
  }
  return out;
}
