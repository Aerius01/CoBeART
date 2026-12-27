// Flower organ shaders. One instance is one flower. The vertex shader reads its record at the moment of its plant's
// pose clock (part-layout.mjs readFlower), blends the two stages of the bake around how far it has opened, blends in
// the wilted stage by its lost health, and puts it on the end of its stalk, which stem-shader.mjs draws. The fragment
// shader mixes the petals' colours from the masks of petal.png. With CAPTURE defined the vertex shader also writes what
// it read and the placed vertices for transform feedback.

import {
  GLSL_ANGLE_CONSTANTS, GLSL_IGN, GLSL_LIFT, GLSL_ROTATE_ABOUT, GLSL_SMOOTHSTEP, GLSL_TIPPED, GLSL_VAT_FETCH, GLSL_WIND,
  GLSL_WIND_UNIFORMS,
} from '../glsl.mjs';
import { PLANT_TEXELS } from './leaf-layout.mjs';
import { BIRTH_TOLERANCE, CALYX_DEPTH, UNFOLDS } from './part-layout.mjs';

/** Attribute locations shared by the shader and the renderer. */
export const FLOWER_LOCATIONS = Object.freeze({
  part: 0, // uint, 0 calyx, 1 petal
  uv: 1, // vec2
  record0: 2, // instance: the five vec4s of a flower record, at 2 to 6
});

/** Texture units of the shaders' samplers beside the plant table, which is at PLANT_UNIT. */
export const FLOWER_TEXTURE_UNITS = Object.freeze({ position: 0, normal: 1, petal: 4 });

/** Floats of what the capture program writes per vertex, by its name without `tf_`. */
export const FLOWER_VARYINGS = Object.freeze({
  base: 3, direction: 3, stalk: 1, opened: 1, radius: 1, health: 1, opacity: 1, position: 3, placed: 3,
});

const glslFloat = (/** @type {number} */ x) => x.toFixed(6);

/** The uniforms of GLSL_PART_RECORD, without `u_`. */
export const PART_RECORD_UNIFORMS = Object.freeze(['fadeRate']);

/**
 * What the shaders of stem pieces and flowers do first: read the plant's clock and what every part's record says now
 * (part-layout.mjs). Needs GLSL_WIND, GLSL_LIFT and their needs.
 */
export const GLSL_PART_RECORD = /* glsl */ `uniform sampler2D u_plants; // RGBA32F, the plant table (leaf-layout.mjs)
uniform int u_plantsPerRow;
uniform float u_fadeRate;            // fade_s of a leaf over that of this part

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
  int plant = int(state.w + 0.5);
  ivec2 cell = ivec2((plant % u_plantsPerRow) * ${PLANT_TEXELS}, plant / u_plantsPerRow);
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

const VERTEX_BODY = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp isampler2D;

layout(location = ${FLOWER_LOCATIONS.part}) in uint a_part;
layout(location = ${FLOWER_LOCATIONS.uv}) in vec2 a_uv;
layout(location = ${FLOWER_LOCATIONS.record0}) in vec4 i_base;      // base xyz, birth
layout(location = ${FLOWER_LOCATIONS.record0 + 1}) in vec4 i_lift;
layout(location = ${FLOWER_LOCATIONS.record0 + 2}) in vec4 i_shape; // axis xy, stalk, turn
layout(location = ${FLOWER_LOCATIONS.record0 + 3}) in vec4 i_state; // health before and after, fade, row
layout(location = ${FLOWER_LOCATIONS.record0 + 4}) in vec4 i_own;   // size, phase

uniform sampler2D u_position;        // RGB16F, x vertex, y stage: flower radii
uniform isampler2D u_normal;         // RG16I, x vertex, y stage: oct16
uniform int u_openingStages;         // stage of the open flower; the wilted one follows
uniform float u_colourAge;           // P

${GLSL_WIND_UNIFORMS}
out vec3 v_normal;
out vec2 v_uv;
flat out float v_petal;     // 1 petal, 0 calyx
flat out vec3 v_colour;     // of the petals
flat out float v_lost;      // health
flat out float v_opened;
flat out float v_opacity;

#ifdef CAPTURE
out vec3 tf_base;
out vec3 tf_direction;
out float tf_stalk;
out float tf_opened;
out float tf_radius;
out float tf_health;
out float tf_opacity;
out vec3 tf_position;
out vec3 tf_placed;
#endif

${GLSL_ANGLE_CONSTANTS}
${GLSL_ROTATE_ABOUT}
${GLSL_WIND}
${GLSL_SMOOTHSTEP}
${GLSL_LIFT}
${GLSL_TIPPED}
${GLSL_VAT_FETCH}
${GLSL_PART_RECORD}
${GLSL_FLOWER_STAND}
// The share of the opening in which the newborn bud swells to its size.
const float BUD_SWELLS = 0.12;
// By how much a bud that dies closed gets thinner and shorter.
const vec2 BUD_SHRIVELS = vec2(0.45, 0.25);

// Base colours from the photo, a little brighter: a plant's between the first two, pink to orchid, and the colours its
// flowers drift to with age, each to one of its own between lilac and, less often, deep violet.
const vec3 PINK = vec3(0.96, 0.52, 0.84);
const vec3 ORCHID = vec3(0.88, 0.54, 0.96);
const vec3 LILAC = vec3(0.76, 0.52, 0.95);
const vec3 VIOLET = vec3(0.54, 0.30, 0.78);
// How far a flower's first colour lies from its plant's, as a share of the way between pink and orchid.
const float COLOUR_SPREAD = 0.35;

vec3 petalColour(float tint, float phase, float age) {
  float own = fract(phase * 13.0);
  vec3 first = mix(PINK, ORCHID, clamp(tint + COLOUR_SPREAD * (own - 0.5), 0.0, 1.0));
  return mix(first, mix(LILAC, VIOLET, phase * phase), smoothstep01(age / u_colourAge));
}

void main() {
  Part part = readPart(i_base, i_lift, i_shape.xy, i_state);

#ifndef CAPTURE
  // A flower that is not born yet or has faded goes outside the clip volume before any fetch of the bake.
  if (part.opacity <= 0.0) {
    v_normal = vec3(0.0, 0.0, 1.0);
    v_uv = vec2(0.0);
    v_petal = 0.0;
    v_colour = vec3(0.0);
    v_lost = 0.0;
    v_opened = 0.0;
    v_opacity = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
#endif

  float turn = i_shape.w;
  float phase = i_own.y;
  FlowerStand s = flowerStand(part, i_shape.z, turn, i_own.x, phase);
  float lost = 1.0 - part.health;

  // The stages around the share that has passed; most flowers are open and sound and need one.
  float at = s.opened * float(u_openingStages);
  int stage = min(int(at), u_openingStages);
  float w = at - float(stage);
  vec3 p = texelFetch(u_position, ivec2(gl_VertexID, stage), 0).xyz;
  vec3 n = octDecode(texelFetch(u_normal, ivec2(gl_VertexID, stage), 0).xy);
  if (w > 0.0) {
    p = mix(p, texelFetch(u_position, ivec2(gl_VertexID, stage + 1), 0).xyz, w);
    n = mix(n, octDecode(texelFetch(u_normal, ivec2(gl_VertexID, stage + 1), 0).xy), w);
  }
  // A flower wilts towards the wilted stage only as far as it had unfolded; a closed bud shrivels as it is.
  float unfolded = smoothstep01((s.opened - UNFOLDS) / (1.0 - UNFOLDS));
  float wilted = lost * unfolded;
  if (wilted > 0.0) {
    p = mix(p, texelFetch(u_position, ivec2(gl_VertexID, u_openingStages + 1), 0).xyz, wilted);
    n = mix(n, octDecode(texelFetch(u_normal, ivec2(gl_VertexID, u_openingStages + 1), 0).xy), wilted);
  }
  vec2 shrivelled = 1.0 - BUD_SHRIVELS * lost * (1.0 - unfolded);
  p.xy *= shrivelled.x;
  p.z = (p.z + CALYX_DEPTH) * shrivelled.y - CALYX_DEPTH;

  // From radii to metres from the foot of the calyx, which a stalk shorter than it squeezes, then onto the stalk.
  p.z = (p.z + CALYX_DEPTH) * s.radius;
  if (p.z < CALYX_DEPTH * s.radius) p.z *= s.calyx / (CALYX_DEPTH * s.radius);
  else p.z -= CALYX_DEPTH * s.radius - s.calyx;
  p.xy *= s.radius;
  p *= smoothstep01(s.opened / BUD_SWELLS);
  vec3 up = vec3(0.0, 0.0, 1.0);
  p = part.base + s.stalkAxis * s.stalk + tipped(s.headAxis, rotateAbout(p, up, turn));
  n = tipped(s.headAxis, rotateAbout(n, up, turn));

  // The whole flower rides with the foot of its stalk.
  float height = part.base.z;
  vec3 world = placePoint(ride(p, height));
  v_normal = placeNormal(rideNormal(n, height));
  v_uv = a_uv;
  v_petal = float(a_part);
  v_colour = petalColour(part.tint, phase, part.age);
  v_lost = lost;
  v_opened = s.opened;
  v_opacity = part.opacity;
  gl_Position = u_viewProj * vec4(world, 1.0);
#ifdef CAPTURE
  tf_base = part.base;
  tf_direction = part.direction;
  tf_stalk = s.calyx + s.stalk;
  tf_opened = s.opened;
  tf_radius = s.radius;
  tf_health = part.health;
  tf_opacity = part.opacity;
  tf_position = p;
  tf_placed = world;
#endif
}
`;

/**
 * The vertex shader source; `capture` adds the transform feedback outputs.
 * @param {{capture: boolean}} options
 * @returns {string}
 */
export const flowerVertexShader = ({ capture }) =>
  `#version 300 es\n${capture ? '#define CAPTURE\n' : ''}${VERTEX_BODY}`;

export const FLOWER_FRAGMENT_SHADER = /* glsl */ `#version 300 es
precision highp float;

in vec3 v_normal;
in vec2 v_uv;
flat in float v_petal;
flat in vec3 v_colour;
flat in float v_lost;
flat in float v_opened;
flat in float v_opacity;

uniform vec3 u_lightDir;             // toward the light, arena axes
uniform sampler2D u_petal;           // R pigment, G white streaks, B yellow throat, A outline

out vec4 outColor;

const float VEINS = 0.9;             // how much darker full pigment is
const vec3 WHITE = vec3(1.0, 0.96, 1.0);
const vec3 THROAT = vec3(0.90, 0.84, 0.42);
const vec3 THROAT_DEPTH = vec3(0.42, 0.40, 0.14);
const float THROAT_RADIUS = 0.10;    // radii, up to which the throat is seen into
const vec3 CALYX_GREEN = vec3(0.50, 0.62, 0.26);
const vec3 CALYX_RED = vec3(0.72, 0.45, 0.42);
const vec3 DRY_PETAL = vec3(0.68, 0.56, 0.52);
const vec3 DRY_CALYX = vec3(0.76, 0.65, 0.42);
// The texels a pixel covers over which the image is lost: its outline gives way to that of the mesh, or small flowers
// would get thin, and the dark of the throat to its rim, or they would get a dark spot.
const vec2 IMAGE_LOST = vec2(3.0, 12.0);

${GLSL_IGN}
void main() {
  if (v_opacity < 1.0 && v_opacity <= ign(gl_FragCoord.xy)) discard;
  vec3 albedo;
  // Petals are thin and let light through, so their shading is weak.
  float shade;
  if (v_petal > 0.5) {
    vec2 texels = v_uv * vec2(textureSize(u_petal, 0));
    float covered = max(length(dFdx(texels)), length(dFdy(texels)));
    vec4 mask = texture(u_petal, v_uv);
    float far = smoothstep(IMAGE_LOST.x, IMAGE_LOST.y, covered);
    if (mask.a < 0.5 * (1.0 - far)) discard;
    albedo = v_colour * (1.0 + VEINS * (0.5 - mask.r));
    albedo = mix(albedo, WHITE, mask.g);
    vec3 throat = mix(THROAT_DEPTH, THROAT, max(far, smoothstep(0.0, THROAT_RADIUS, v_uv.y)));
    albedo = mix(albedo, throat, mask.b);
    // The underside, a back face, is paler.
    if (!gl_FrontFacing) albedo = mix(albedo, WHITE, 0.18);
    albedo = mix(albedo, DRY_PETAL * (0.65 + 0.35 * dot(albedo, vec3(0.34))), smoothstep(0.0, 0.9, v_lost));
    shade = 0.22;
  } else {
    // Green in the bud, later red towards the mouth.
    albedo = mix(CALYX_GREEN, CALYX_RED, smoothstep(0.5, 1.0, v_opened) * smoothstep(0.05, 0.7, v_uv.y));
    albedo = mix(albedo, DRY_CALYX, v_lost);
    shade = 0.55;
  }
  vec3 n = normalize(v_normal);
  if (!gl_FrontFacing) n = -n;
  outColor = vec4(albedo * (1.0 - shade + shade * max(dot(n, u_lightDir), 0.0)), 1.0);
}
`;
