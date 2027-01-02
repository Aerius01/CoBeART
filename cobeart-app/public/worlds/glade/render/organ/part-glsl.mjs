// Shader code that stem pieces, flowers and their stalks share: reading a record (part-layout.mjs) at a moment, how
// a flower stands on its stalk, with the uniforms these take, and how thin a part may be drawn.

import { BIRTH_TOLERANCE, CALYX_DEPTH, UNFOLDS } from './part-layout.mjs';

export const glslFloat = (/** @type {number} */ x) => x.toFixed(6);

/**
 * The least width on screen, of the whole picture. A thinner part would hit other samples of a pixel with every
 * movement and flicker, so it is drawn this wide and loses in alpha what it gains.
 */
export const GLSL_MIN_WIDTH = /* glsl */ `const float MIN_WIDTH_PX = 1.0;`;

/** The uniforms of GLSL_PART_RECORD, without `u_`. */
export const PART_RECORD_UNIFORMS = Object.freeze(['fadeRate']);

/**
 * What the shaders of stem pieces and flowers do first: read the plant's clock and what every part's record says now
 * (part-layout.mjs). Needs GLSL_WIND, GLSL_LIFT, GLSL_PLANT_CELL and their needs.
 */
export const GLSL_PART_RECORD = /* glsl */ `uniform float u_fadeRate; // fade_s of a leaf over that of this part

struct Part {
  vec3 base;
  vec3 direction;
  float age;      // P
  float health;
  float fade;
  float opacity;  // 0 before the birth
  float tint;     // of the plant
};

// Also makes the plant that of GLSL_WIND.
Part readPart(vec4 baseBirth, vec4 lift, vec2 direction, vec4 state) {
  ivec2 cell = plantCell(state.w);
  usePlant(texelFetch(u_plants, cell, 0), texelFetch(u_plants, cell + ivec2(1, 0), 0));
  vec4 clock = texelFetch(u_plants, cell + ivec2(2, 0), 0); // clock, alpha, fade clock, tint
  float age = clock.x - baseBirth.w;
  float fade = clamp(state.z + clock.z * u_fadeRate, 0.0, 1.0);
  return Part(liftedBase(baseBirth.xyz, lift, clock.x),
    vec3(direction, sqrt(max(0.0, 1.0 - dot(direction, direction)))), max(age, 0.0),
    clamp(mix(state.x, state.y, clock.y), 0.0, 1.0), fade, age < -${BIRTH_TOLERANCE.toExponential()} ? 0.0 : 1.0 - fade,
    clock.w);
}
`;

/** The uniforms of GLSL_FLOWER_STAND, without `u_`. */
export const FLOWER_STAND_UNIFORMS = Object.freeze(['radius', 'openingAge', 'wiltAge', 'flowerFadeAge']);

/**
 * How a flower stands on its stalk, for the flower and the stalk alike: how far it has opened, and how both hang as it
 * wilts and nod in the wind. Needs GLSL_PART_RECORD.
 */
export const GLSL_FLOWER_STAND = /* glsl */ `uniform float u_radius;              // m, of an open flower of size 1
uniform float u_openingAge;          // P
uniform float u_wiltAge;             // P
uniform float u_flowerFadeAge;       // P

const float CALYX_DEPTH = ${glslFloat(CALYX_DEPTH)}; // radii
const float UNFOLDS = ${glslFloat(UNFOLDS)};         // share of the opening
// By how much a dead flower's head has sunk, and the angle from upright beyond which none sinks. Wilted petals lie
// along the calyx, so in a head that hung further they would point up again.
const float HANG = 0.9;
const float HANG_LIMIT = 1.75;
// The nod in the wind at full drive: a steady part and a swing.
const float NOD = 0.12;
const float NOD_SWING = 0.10;
const float NOD_HZ = 1.1;
// The share of both that the stalk takes; the rest is the bend at the calyx.
const float STALK_SHARE = 0.45;

struct FlowerStand {
  float opened;
  float radius;      // m, once open
  float calyx;       // m
  float stalk;       // m, up to the calyx
  vec3 stalkAxis;
  vec3 headAxis;
};

FlowerStand flowerStand(Part part, float fullStalk, float turn, float size, float phase) {
  FlowerStand s;
  s.radius = u_radius * sqrt(size);
  s.calyx = min(fullStalk, CALYX_DEPTH * s.radius);
  float lost = 1.0 - part.health;
  s.opened = clamp((part.age - lost * u_wiltAge - part.fade * u_flowerFadeAge) / u_openingAge, 0.0, 1.0);
  s.stalk = (fullStalk - s.calyx) * smoothstep01(s.opened / UNFOLDS);

  vec3 axis = part.direction;
  vec2 outward = length(axis.xy) > 1e-3 ? normalize(axis.xy) : vec2(cos(turn), sin(turn));
  vec3 across = vec3(-outward.y, outward.x, 0.0);
  float hang = lost * clamp(HANG_LIMIT - acos(clamp(axis.z, -1.0, 1.0)), 0.0, HANG);
  s.stalkAxis = rotateAbout(axis, across, STALK_SHARE * hang);
  s.headAxis = rotateAbout(axis, across, hang);
  vec3 K = cross(axis, windPlant.windDir);
  float kLen = length(K);
  if (kLen > 1e-3) {
    K /= kLen;
    float swing = sin(u_time * TAU * NOD_HZ * (0.8 + 0.4 * phase) + phase * TAU);
    float nod = windDrive(part.health) * (NOD + NOD_SWING * swing);
    s.stalkAxis = rotateAbout(s.stalkAxis, K, STALK_SHARE * nod);
    s.headAxis = rotateAbout(s.headAxis, K, nod);
  }
  return s;
}
`;

/**
 * Sets the uniforms of GLSL_FLOWER_STAND on the program in use.
 * @param {WebGL2RenderingContext} gl
 * @param {Record<string, WebGLUniformLocation | null>} u
 * @param {import('./part-layout.mjs').PartShape} shape
 */
export function setFlowerStandUniforms(gl, u, { radius, openingAge, wiltAge, flowerFadeAge }) {
  gl.uniform1f(u.radius, radius);
  gl.uniform1f(u.openingAge, openingAge);
  gl.uniform1f(u.wiltAge, wiltAge);
  gl.uniform1f(u.flowerFadeAge, flowerFadeAge);
}
