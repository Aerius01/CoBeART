// Leaf organ shaders. One instance is one leaf. The vertex shader moves the leaf between the two states of its record
// by its plant's pose clock (leaf-layout.mjs), blends the two stages of the single-leaf bake around the leaf's
// age, places the reference leaf as dev/organ/placement.py place_vertex does, wilts it by its health as
// dev/organ/decline.py look does, turns it onto its shoot and adds the wind (glsl.mjs). With CAPTURE defined it
// also writes the clump-frame vertices before wind, and the placed ones after it, for transform feedback
// (dev/organ-check.html).

import {
  GLSL_ANGLE_CONSTANTS, GLSL_CHORD_CHANGE, GLSL_DECLINE_BASE, GLSL_IGN, GLSL_LEAF_LOOK, GLSL_LEAF_POSE, GLSL_LIFT,
  GLSL_PLANT_CELL, GLSL_ROTATE_ABOUT, GLSL_VAT_FETCH, GLSL_WIND, GLSL_WIND_UNIFORMS,
} from '../glsl.mjs';
import { BIRTH_TOLERANCE } from './part-layout.mjs';

/** Attribute locations shared by the shader and the renderer. */
export const LEAF_LOCATIONS = Object.freeze({
  kind: 0, // uint, 0 sheath, 1 blade
  s: 1, // float, sheath height fraction or blade free-length fraction
  uv: 2, // vec2
  record0: 3, // instance: the seven vec4s of leaf-layout.mjs, at 3 to 9
  lift: 10, // instance: the leaf's lift (part-layout.mjs)
});

/** Texture units of the shaders' samplers beside the plant table, which is at PLANT_UNIT. */
export const LEAF_TEXTURE_UNITS = Object.freeze({
  position: 0,
  normal: 1,
  stages: 2,
  leafTextures: 4,
});

/** Floats of what the capture program writes per vertex, by its name without `tf_`. */
export const LEAF_VARYINGS = Object.freeze({
  position: 3, pivot: 3, axis: 3, browning: 1, opacity: 1, placed: 3, base: 3,
});

const VERTEX_BODY = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp isampler2D;

layout(location = ${LEAF_LOCATIONS.kind}) in uint a_kind;
layout(location = ${LEAF_LOCATIONS.s}) in float a_s;
layout(location = ${LEAF_LOCATIONS.uv}) in vec2 a_uv;
layout(location = ${LEAF_LOCATIONS.record0}) in vec4 i_base;     // base xyz, scale
layout(location = ${LEAF_LOCATIONS.record0 + 1}) in vec4 i_shape; // azimuth, angle offset, birth, full sheath offset
layout(location = ${LEAF_LOCATIONS.record0 + 2}) in vec4 i_lean;  // shoot azimuth, lean sine before, midway, after
layout(location = ${LEAF_LOCATIONS.record0 + 3}) in vec4 i_state; // health before and after, fade, phase
layout(location = ${LEAF_LOCATIONS.record0 + 4}) in vec4 i_encloserA; // full sheath, birth, fade; plant row
layout(location = ${LEAF_LOCATIONS.record0 + 5}) in vec4 i_encloserB; // full sheath, birth, fade; variant
layout(location = ${LEAF_LOCATIONS.record0 + 6}) in vec4 i_encloserC; // full sheath, birth, fade
#ifdef LIFTED
layout(location = ${LEAF_LOCATIONS.lift}) in vec4 i_lift;
#endif

uniform sampler2D u_position;        // RGB16F, x vertex, y stage: reference position (m)
uniform isampler2D u_normal;         // RG16I, x vertex, y stage: oct16 underside normal
uniform sampler2D u_stages;          // RGBA32F, x stage, y row (leaf-bake.mjs LEAF_STAGE_ROWS)
uniform float u_stageFirst;          // P
uniform float u_stagesPerP;
uniform int u_stageLast;
uniform float u_sheathLength;        // model metres, the reference leaf's full sheath length
uniform float u_bladeWidth;          // drawn over baked width of the blade

${GLSL_WIND_UNIFORMS}
out vec3 v_normal;
out vec2 v_uv;
flat out float v_variant;
out float v_s;
out float v_browning;
out float v_opacity;

#ifdef CAPTURE
out vec3 tf_position;
out vec3 tf_pivot;
out vec3 tf_axis;
out float tf_browning;
out float tf_opacity;
out vec3 tf_placed;
out vec3 tf_base;
#endif

${GLSL_ANGLE_CONSTANTS}
${GLSL_ROTATE_ABOUT}
${GLSL_WIND}
${GLSL_PLANT_CELL}
${GLSL_DECLINE_BASE}
${GLSL_LEAF_LOOK}
${GLSL_LEAF_POSE}
#ifdef LIFTED
${GLSL_LIFT}
// The height below which the long leaves of a tuft, hanging when withered, settle on the ground instead of going
// through it. Points stay in the order of their heights, or leaves that lie on each other would flicker.
const float SETTLES_M = 0.004;

float settled(float z) {
  return z < SETTLES_M ? SETTLES_M * exp(z / SETTLES_M - 1.0) : z;
}
#endif
${GLSL_CHORD_CHANGE}
${GLSL_VAT_FETCH}
const vec3 SIDE = vec3(0.0, 1.0, 0.0); // the reference leaf's arch axis
const vec3 UP = vec3(0.0, 0.0, 1.0);

void main() {
  ivec2 cell = plantCell(i_encloserA.w);
  vec4 poseClock = texelFetch(u_plants, cell + ivec2(2, 0), 0); // clock, alpha, fade clock
  float clock = poseClock.x;
  float alpha = poseClock.y;
  float fadeClock = poseClock.z;

  float age = clock - i_shape.z;
  bool born = age >= -${BIRTH_TOLERANCE.toExponential()};
  float health = clamp(mix(i_state.x, i_state.y, alpha), 0.0, 1.0);
  float opacity = born ? 1.0 - fadeAt(i_state.z, fadeClock) : 0.0;

#ifndef CAPTURE
  // A leaf that is not born yet or fully faded goes outside the clip volume before any fetch of the bake.
  if (opacity <= 0.0) {
    v_normal = UP;
    v_uv = vec2(0.0);
    v_variant = 0.0;
    v_s = 0.0;
    v_browning = 0.0;
    v_opacity = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
#endif

  bool blade = a_kind == 1u;
  float s = a_s;
  float phase = i_state.w;

  // The stage pair of the leaf's age (leaf-bake.mjs leafStagePair).
  float at = clamp((age - u_stageFirst) * u_stagesPerP, 0.0, float(u_stageLast));
  int i0 = int(at);
  int i1 = min(i0 + 1, u_stageLast);
  float w = at - float(i0);
  ivec2 at0 = ivec2(gl_VertexID, i0);
  ivec2 at1 = ivec2(gl_VertexID, i1);
  vec3 position = mix(texelFetch(u_position, at0, 0).xyz, texelFetch(u_position, at1, 0).xyz, w);
  vec3 n0 = octDecode(texelFetch(u_normal, at0, 0).xy);
  vec3 nb = mix(n0, octDecode(texelFetch(u_normal, at1, 0).xy), w);
  vec3 normal = length(nb) > 1e-6 ? normalize(nb) : n0;
  vec4 collarArch = mix(texelFetch(u_stages, ivec2(i0, 0), 0), texelFetch(u_stages, ivec2(i1, 0), 0), w);
  vec4 directionSheath = mix(texelFetch(u_stages, ivec2(i0, 1), 0), texelFetch(u_stages, ivec2(i1, 1), 0), w);
  float bladeLength = mix(texelFetch(u_stages, ivec2(i0, 2), 0).x, texelFetch(u_stages, ivec2(i1, 2), 0).x, w);

  // The blade narrows or widens across its midrib, which lies at y = 0, from its full wrap at the collar on.
  // The depth of its channel stays.
  if (blade && u_bladeWidth != 1.0) {
    float across = mix(1.0, u_bladeWidth, smoothstep01(s / u_collarBend));
    position.y *= across;
    normal = normalize(vec3(normal.x, normal.y / across, normal.z));
  }

  // Placement (placement.py place_vertex, steps 1 to 4): scale, raise by the sheath offset, slide and shorten the
  // blade, turn it by the angle offset.
  float scale = i_base.w;
  float extension = extensionAt(age);
  float sheathOffset = i_shape.w * extension;
  float angleOffset = i_shape.y;
  float ownSheath = scale * directionSheath.w + sheathOffset;
  vec3 posed = position * scale + vec3(0.0, 0.0, sheathOffset * (blade ? 1.0 : s));
  float blength = bladeLength * scale;
  // The engine's own sheath length, which it compares with the enclosing ones: the bake's is that between two stages.
  float grownSheath = (scale * u_sheathLength + i_shape.w) * extension;
  float enclosed = min(blength, max(max(
    enclosedBy(i_encloserA.xyz, grownSheath, clock, fadeClock),
    enclosedBy(i_encloserB.xyz, grownSheath, clock, fadeClock)),
    enclosedBy(i_encloserC.xyz, grownSheath, clock, fadeClock)));
  float free = blength > 0.0 ? (blength - enclosed) / blength : 0.0;
  vec3 unslid = collarArch.xyz * scale + vec3(0.0, 0.0, sheathOffset);
  vec3 slid = unslid + vec3(0.0, 0.0, enclosed);
  if (blade) {
    posed = slid + rotateAbout((posed - unslid) * free, SIDE, angleOffset);
    normal = rotateAbout(normal, SIDE, angleOffset);
  }

  // Wilting in the leaf frame: the whole leaf shrinks about the shoot base, the blade
  // turns about SIDE at its start by the chord change of the grown bend.
  Look lk = leafLook(health);
  float angle = atan(length(directionSheath.xy), directionSheath.z) + angleOffset;
  vec3 pivot = vec3(0.0);
  vec3 axis = UP;
  if (blade) {
    // A healthy leaf (no extra angle or arch) has chord change (0, 1) exactly; skip the moments.
    vec2 chord = vec2(0.0, 1.0);
    if (lk.extraAngle != 0.0 || lk.extraArch != 0.0) {
      chord = chordChange(angle, collarArch.w, lk.extraAngle, lk.extraArch, clamp(s, 0.0, 1.0), u_collarBend);
    }
    pivot = slid * lk.sizeScale;
    posed = pivot + rotateAbout((posed - slid) * (lk.sizeScale * chord.y), SIDE, chord.x);
    normal = rotateAbout(normal, SIDE, chord.x);
    axis = vec3(sin(angle + lk.extraAngle), 0.0, cos(angle + lk.extraAngle));
  } else {
    posed *= lk.sizeScale;
  }

  // Steps 5 to 7: azimuth, the minimal rotation taking +Z onto the shoot axis, the base.
  float azimuth = i_shape.x;
  posed = rotateAbout(posed, UP, azimuth);
  normal = rotateAbout(normal, UP, azimuth);
  pivot = rotateAbout(pivot, UP, azimuth);
  axis = rotateAbout(axis, UP, azimuth);
  float tiltSine = parabola(i_lean.yzw, alpha);
  if (tiltSine > 1e-7) {
    vec3 tiltAxis = vec3(-sin(i_lean.x), cos(i_lean.x), 0.0);
    float tilt = atan(tiltSine, sqrt(max(1.0 - tiltSine * tiltSine, 0.0)));
    posed = rotateAbout(posed, tiltAxis, tilt);
    normal = rotateAbout(normal, tiltAxis, tilt);
    pivot = rotateAbout(pivot, tiltAxis, tilt);
    axis = rotateAbout(axis, tiltAxis, tilt);
  }
  // A macro, as copying i_base to a variable alone changes how positions round.
#ifdef LIFTED
  vec3 lifted = liftedBase(i_base.xyz, i_lift, clock);
#define BASE lifted
#else
#define BASE i_base.xyz
#endif
  posed += BASE;
  pivot += BASE;
#ifdef LIFTED
  posed.z = settled(posed.z);
#endif

#ifdef CAPTURE
  tf_position = posed;
  tf_pivot = pivot;
  tf_axis = axis;
  tf_browning = lk.browning;
  tf_opacity = opacity;
  tf_base = BASE;
#endif

  // The height at which this vertex rides on its plant: that of the leaf's base and, along its sheath, as much as the
  // leaf has above it. That part is cut at the bend height before it shrinks with a wilted leaf.
  float above = min(1.0, (blade ? ownSheath + enclosed : ownSheath * s) / u_bendHeight) * lk.sizeScale;
  float share = BASE.z / u_bendHeight + above;
  usePlant(texelFetch(u_plants, cell, 0), texelFetch(u_plants, cell + ivec2(1, 0), 0));
  if (blade) swayBlade(posed, normal, pivot, axis, s, phase, health);
  vec3 world = placePoint(rideAtShare(posed, share));
  v_normal = placeNormal(rideNormalAtShare(normal, share));
  v_uv = a_uv;
  v_variant = i_encloserB.w;
  v_s = s;
  v_browning = lk.browning;
  v_opacity = opacity;
  gl_Position = u_viewProj * vec4(world, 1.0);
#ifdef CAPTURE
  tf_placed = world;
#endif
}
`;

/**
 * The vertex shader source: `lifted` for leaves whose stem pieces move them, `capture` adds the transform feedback
 * outputs.
 * @param {{lifted: boolean, capture: boolean}} options
 * @returns {string}
 */
export const leafVertexShader = ({ lifted, capture }) =>
  `#version 300 es\n${lifted ? '#define LIFTED\n' : ''}${capture ? '#define CAPTURE\n' : ''}${VERTEX_BODY}`;

export const LEAF_FRAGMENT_SHADER = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2DArray;

in vec3 v_normal;
in vec2 v_uv;
flat in float v_variant;
in float v_s;
in float v_browning;
in float v_opacity;

uniform vec3 u_lightDir;            // toward the light, arena axes
uniform sampler2DArray u_leafTextures; // u_healthStages layers per variant, health 1 to 0
uniform int u_healthStages;         // at least 2, evenly spaced in health
uniform float u_vCollar;

out vec4 outColor;

// The underside of the blade is the texture mixed toward a warm white.
const vec3 UNDERSIDE_TINT = vec3(1.0, 1.0, 0.8);
const float UNDERSIDE_MIX = 0.4;

${GLSL_IGN}
void main() {
  if (v_opacity < 1.0 && v_opacity <= ign(gl_FragCoord.xy)) discard;
  // The two images around the leaf's health.
  float at = clamp(v_browning, 0.0, 1.0) * float(u_healthStages - 1);
  float stage = min(floor(at), float(u_healthStages - 2));
  float layer = float(u_healthStages) * floor(v_variant + 0.5) + stage;
  vec4 healthier = texture(u_leafTextures, vec3(v_uv, layer));
  vec4 drier = texture(u_leafTextures, vec3(v_uv, layer + 1.0));
  vec4 texel = mix(healthier, drier, at - stage);
  if (texel.a < 0.5) discard;
  vec3 n = normalize(v_normal);
  if (!gl_FrontFacing) n = -n;
  // Leaf faces are wound so their normals point to the underside (away from the sky at rest).
  vec3 albedo = gl_FrontFacing && v_uv.y > u_vCollar ? mix(texel.rgb, UNDERSIDE_TINT, UNDERSIDE_MIX) : texel.rgb;
  float light = 0.35 + 0.65 * max(dot(n, u_lightDir), 0.0);
  float occlusion = mix(0.55, 1.0, smoothstep(0.0, 0.35, v_s));
  outColor = vec4(albedo * light * occlusion, 1.0);
}
`;
