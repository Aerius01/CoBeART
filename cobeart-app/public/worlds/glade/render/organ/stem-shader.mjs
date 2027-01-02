// Shaders of stem pieces and of the stalks of flowers: tubes of four sides that the vertex shader makes without a mesh
// (GF48), one instance per stem record, or with STALK defined per flower record (part-layout.mjs). Seen from far a stem
// is much thinner than a pixel, and which samples of a pixel it hit would change with every movement: it would flicker.
// So no tube is drawn thinner than MIN_WIDTH_PX, and what it gains in width it loses in alpha, which needs blending.
// A record fades by dithered discard, as a flower does: the tubes are unsorted and write depth, so a blended fade would
// let a tube that is nearly gone hide one behind it.
// With CAPTURE defined the vertex shader also writes what it read and the placed ends for transform feedback.

import {
  GLSL_ANGLE_CONSTANTS, GLSL_IGN, GLSL_LIFT, GLSL_PLANT_CELL, GLSL_ROTATE_ABOUT, GLSL_SMOOTHSTEP, GLSL_TIPPED, GLSL_WIND,
  GLSL_WIND_UNIFORMS,
} from '../glsl.mjs';
import { GLSL_FLOWER_STAND, GLSL_MIN_WIDTH, GLSL_PART_RECORD } from './part-glsl.mjs';

const SIDES = 4;
/** The ring at the foot of the tube, then the one at its end. */
export const STEM_VERTICES = 2 * SIDES;

/** Two triangles per side, counter-clockwise from outside, and the end, which would show as a hole from above. */
export const STEM_INDICES = new Uint16Array([
  ...Array.from({ length: SIDES }, (_, i) => {
    const next = (i + 1) % SIDES;
    return [i, next, SIDES + next, i, SIDES + next, SIDES + i];
  }).flat(),
  ...Array.from({ length: SIDES - 2 }, (_, i) => [SIDES, SIDES + i + 1, SIDES + i + 2]).flat(),
]);

/** Where the record's vec4s start. */
export const STEM_LOCATION = 0;

/** Floats of what the capture program writes per vertex, by its name without `tf_`. */
export const STEM_VARYINGS = Object.freeze({
  base: 3, direction: 3, length: 1, thickness: 1, health: 1, opacity: 1, placed: 3,
});

const VERTEX_BODY = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;

layout(location = ${STEM_LOCATION}) in vec4 i_base;      // base xyz, birth
layout(location = ${STEM_LOCATION + 1}) in vec4 i_lift;
layout(location = ${STEM_LOCATION + 2}) in vec4 i_shape; // direction xy; then length and thickness, or stalk and turn
layout(location = ${STEM_LOCATION + 3}) in vec4 i_state; // health before and after, fade, row
#ifdef STALK
layout(location = ${STEM_LOCATION + 4}) in vec4 i_own;   // size, phase
#endif

uniform vec2 u_viewport;             // px
uniform vec3 u_lowColour;
uniform vec3 u_highColour;
uniform vec2 u_darkens;              // heights, m
#ifdef STALK
uniform float u_ripens;              // 1 if the stalk turns straw with its flower, else 0
uniform float u_colourAge;           // P
#endif

${GLSL_WIND_UNIFORMS}
out vec3 v_normal;
out vec3 v_colour;
out float v_cover;          // the share of its drawn width that the tube fills
flat out float v_opacity;   // of the record

#ifdef CAPTURE
out vec3 tf_base;
out vec3 tf_direction;
out float tf_length;
out float tf_thickness;
out float tf_health;
out float tf_opacity;
out vec3 tf_placed;
#endif

${GLSL_ANGLE_CONSTANTS}
${GLSL_ROTATE_ABOUT}
${GLSL_WIND}
${GLSL_SMOOTHSTEP}
${GLSL_LIFT}
${GLSL_TIPPED}
${GLSL_PLANT_CELL}
${GLSL_PART_RECORD}
#ifdef STALK
${GLSL_FLOWER_STAND}
#endif

${GLSL_MIN_WIDTH}
// The mean width of a tube of four sides over the turns it can be seen from, in radii of its edges: 4 sqrt(2) / pi.
const float MEAN_WIDTH = 1.8006;
// How far a tube reaches into the next one, in diameters, so that no gap opens where they meet at an angle.
const float OVERLAP = 0.3;
const float STALK_THICKNESS_M = 0.0011;

// Dry or ripe.
const vec3 STRAW = vec3(0.80, 0.68, 0.42);

// Pixels that 1 mm across a tube covers where it runs in the direction d (arena axes, unit) through the point that is
// at clip: the screen moves by J times a small step, and a step across the tube moves only its outline's normal q.
float pixelsPerMm(vec3 d, vec4 clip) {
  vec2 ndc = clip.xy / clip.w;
  mat4 rows = transpose(u_viewProj);
  vec3 jx = (rows[0].xyz - ndc.x * rows[3].xyz) * (0.5 * u_viewport.x / clip.w);
  vec3 jy = (rows[1].xyz - ndc.y * rows[3].xyz) * (0.5 * u_viewport.y / clip.w);
  vec2 along = vec2(dot(jx, d), dot(jy, d));
  float len = length(along);
  // Seen from its end it has no direction on the screen: any will do.
  vec2 q = len > 1e-6 ? vec2(-along.y, along.x) / len : vec2(1.0, 0.0);
  return length(jx * q.x + jy * q.y);
}

void main() {
  Part part = readPart(i_base, i_lift, i_shape.xy, i_state);

#ifndef CAPTURE
  if (part.opacity <= 0.0) {
    v_normal = vec3(0.0, 0.0, 1.0);
    v_colour = vec3(0.0);
    v_cover = 0.0;
    v_opacity = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
#endif

  bool isEnd = gl_VertexID >= ${SIDES};
#ifdef STALK
  // Rides with its foot, as its flower does.
  FlowerStand s = flowerStand(part, i_shape.z, i_shape.w, i_own.x, i_own.y);
  vec3 direction = s.stalkAxis;
  float len = s.stalk;
  float thickness = STALK_THICKNESS_M;
#else
  vec3 direction = part.direction;
  float len = i_shape.z * smoothstep01(part.age / u_stemElongationAge);
  float thickness = i_shape.w;
#endif
  vec3 p = part.base + direction * (isEnd ? len : 0.0);
#ifdef STALK
  float height = part.base.z;
#else
  float height = p.z;
#endif
  vec3 axis = placeNormal(rideNormal(direction, height));
  vec3 centre = placePoint(ride(p, height));
#ifdef CAPTURE
  tf_base = part.base;
  tf_direction = part.direction;
  tf_length = len;
  tf_thickness = thickness;
  tf_health = part.health;
  tf_opacity = part.opacity;
  tf_placed = centre;
#endif

  float mm = thickness * windPlant.place.w;
  if (isEnd) centre += axis * (OVERLAP * mm);
  vec4 clip = u_viewProj * vec4(centre, 1.0);
  float widen = max(1.0, MIN_WIDTH_PX / (mm * pixelsPerMm(axis, clip)));
  float angle = TAU * (float(gl_VertexID % ${SIDES}) + 0.5) / ${SIDES}.0;
  v_normal = placeNormal(rideNormal(tipped(direction, vec3(cos(angle), sin(angle), 0.0)), height));
  vec3 colour = mix(u_lowColour, u_highColour, smoothstep(u_darkens.x, u_darkens.y, p.z));
#ifdef STALK
  colour = mix(colour, STRAW, u_ripens * smoothstep01(part.age / u_colourAge));
#endif
  v_colour = mix(colour, STRAW, 1.0 - part.health);
  v_cover = 1.0 / widen;
  v_opacity = part.opacity;
  gl_Position = u_viewProj * vec4(centre + v_normal * (mm * widen / MEAN_WIDTH), 1.0);
}
`;

/**
 * The vertex shader source: of stem pieces, or of the stalks of flowers. `capture` adds the transform feedback outputs.
 * @param {{stalk: boolean, capture: boolean}} options
 * @returns {string}
 */
export const stemVertexShader = ({ stalk, capture }) =>
  `#version 300 es\n${stalk ? '#define STALK\n' : ''}${capture ? '#define CAPTURE\n' : ''}${VERTEX_BODY}`;

export const STEM_FRAGMENT_SHADER = /* glsl */ `#version 300 es
precision highp float;

in vec3 v_normal;
in vec3 v_colour;
in float v_cover;
flat in float v_opacity;

uniform vec3 u_lightDir;             // toward the light, arena axes

out vec4 outColor;

${GLSL_IGN}
void main() {
  if (v_opacity < 1.0 && v_opacity <= ign(gl_FragCoord.xy)) discard;
  float facing = max(dot(normalize(v_normal), u_lightDir), 0.0);
  outColor = vec4(v_colour * (0.5 + 0.5 * facing), v_cover);
}
`;
