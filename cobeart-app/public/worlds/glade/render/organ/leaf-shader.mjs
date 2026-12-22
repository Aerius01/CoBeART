// Leaf organ shaders (GE roadmap, Phase 1). One instance is one living leaf. The vertex shader blends the two stages
// of the single-leaf bake around the leaf's age, places the reference leaf as dev/organ/placement.py place_vertex does,
// wilts it by its health as decline.py does, turns it onto its shoot and adds the grass wind (grass/shader.mjs shares
// that code through glsl.mjs). With CAPTURE defined it also writes the clump-frame vertices before wind for transform
// feedback (dev/organ-check.html).

import {
  GLSL_ANGLE_CONSTANTS, GLSL_CHORD_CHANGE, GLSL_DECLINE_BASE, GLSL_IGN, GLSL_LEAF_LOOK, GLSL_ROTATE_ABOUT,
  GLSL_VAT_FETCH, GLSL_WIND, GLSL_WIND_UNIFORMS,
} from '../glsl.mjs';

/** Attribute locations shared by the shader and the renderer. */
export const LEAF_LOCATIONS = Object.freeze({
  kind: 0, // uint, 0 sheath, 1 blade
  s: 1, // float, sheath height fraction or blade free-length fraction
  uv: 2, // vec2
  record0: 3, // instance: the four vec4s of leaf-layout.mjs, at 3 to 6
});

/** Texture units of the shaders' samplers. */
export const LEAF_TEXTURE_UNITS = Object.freeze({
  position: 0,
  normal: 1,
  stages: 2,
  plants: 3,
  leafTextures: 4,
});

/** Transform feedback varyings of the capture program, interleaved: 11 floats per vertex. */
export const LEAF_CAPTURE_VARYINGS = Object.freeze(['tf_position', 'tf_pivot', 'tf_axis', 'tf_browning', 'tf_opacity']);
export const LEAF_CAPTURE_FLOATS = 11;

/**
 * @param {boolean} capture whether to add the capture-only lines that the draw source does not carry
 * @returns {string}
 */
const vertexBody = (capture) => /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp isampler2D;

layout(location = ${LEAF_LOCATIONS.kind}) in uint a_kind;
layout(location = ${LEAF_LOCATIONS.s}) in float a_s;
layout(location = ${LEAF_LOCATIONS.uv}) in vec2 a_uv;
layout(location = ${LEAF_LOCATIONS.record0}) in vec4 i_base;     // base xyz, scale
layout(location = ${LEAF_LOCATIONS.record0 + 1}) in vec4 i_axis;  // shoot axis xy, azimuth, age
layout(location = ${LEAF_LOCATIONS.record0 + 2}) in vec4 i_state; // health, fade, enclosed length, phase
layout(location = ${LEAF_LOCATIONS.record0 + 3}) in vec4 i_shape; // plant, variant, angle offset, sheath offset

uniform sampler2D u_position;        // RGB16F, vertexTexel(): reference position (m)
uniform isampler2D u_normal;         // RG16I, vertexTexel(): oct16 underside normal
uniform int u_vertexRowWidth;
uniform int u_vertexRowsPerStage;
uniform sampler2D u_stages;          // RGBA32F, x stage, y row (leaf-bake.mjs LEAF_STAGE_ROWS)
uniform float u_stageFirst;          // P
uniform float u_stagesPerP;
uniform int u_stageLast;
uniform sampler2D u_plants;          // RGBA32F, the plant table (leaf-layout.mjs)
uniform int u_plantsPerRow;

${GLSL_WIND_UNIFORMS}
out vec3 v_normal;
out vec2 v_uv;
flat out float v_variant;
out float v_s;
out float v_browning;
out float v_opacity;

#ifdef CAPTURE
out vec3 tf_position;
${capture ? 'out vec3 tf_pivot;\nout vec3 tf_axis;\n' : ''}out float tf_browning;
out float tf_opacity;
#endif

${GLSL_ANGLE_CONSTANTS}
${GLSL_ROTATE_ABOUT}
${GLSL_DECLINE_BASE}
${GLSL_LEAF_LOOK}
${GLSL_CHORD_CHANGE}
${GLSL_VAT_FETCH}
const vec3 SIDE = vec3(0.0, 1.0, 0.0); // the reference leaf's arch axis
const vec3 UP = vec3(0.0, 0.0, 1.0);

/** What GLSL_WIND reads of a posed vertex. */
struct Posed {
  vec3 position;
  vec3 normal;
  vec3 pivot;
  vec3 axis;
  float sizeScale;
  float health;
  float browning;
  float opacity;
};

void main() {
  float health = clamp(i_state.x, 0.0, 1.0);
  float opacity = 1.0 - clamp(i_state.y, 0.0, 1.0);

#ifndef CAPTURE
  // A fully faded leaf goes outside the clip volume before any fetch.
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
  float at = clamp((i_axis.w - u_stageFirst) * u_stagesPerP, 0.0, float(u_stageLast));
  int i0 = int(at);
  int i1 = min(i0 + 1, u_stageLast);
  float w = at - float(i0);
  ivec2 at0 = vertexTexel(gl_VertexID, i0);
  ivec2 at1 = vertexTexel(gl_VertexID, i1);
  vec3 position = mix(texelFetch(u_position, at0, 0).xyz, texelFetch(u_position, at1, 0).xyz, w);
  vec3 n0 = octDecode(texelFetch(u_normal, at0, 0).xy);
  vec3 nb = mix(n0, octDecode(texelFetch(u_normal, at1, 0).xy), w);
  vec3 normal = length(nb) > 1e-6 ? normalize(nb) : n0;
  vec4 collarArch = mix(texelFetch(u_stages, ivec2(i0, 0), 0), texelFetch(u_stages, ivec2(i1, 0), 0), w);
  vec4 directionSheath = mix(texelFetch(u_stages, ivec2(i0, 1), 0), texelFetch(u_stages, ivec2(i1, 1), 0), w);
  float bladeLength = mix(texelFetch(u_stages, ivec2(i0, 2), 0).x, texelFetch(u_stages, ivec2(i1, 2), 0).x, w);

  // Placement (placement.py place_vertex, steps 1 to 4): scale, raise by the sheath offset, slide and shorten the
  // blade, turn it by the angle offset.
  float scale = i_base.w;
  float sheathOffset = i_shape.w;
  float angleOffset = i_shape.z;
  float ownSheath = scale * directionSheath.w + sheathOffset;
  vec3 posed = position * scale + vec3(0.0, 0.0, sheathOffset * (blade ? 1.0 : s));
  float blength = bladeLength * scale;
  float enclosed = clamp(i_state.z, 0.0, blength);
  float free = blength > 0.0 ? (blength - enclosed) / blength : 0.0;
  vec3 unslid = collarArch.xyz * scale + vec3(0.0, 0.0, sheathOffset);
  vec3 slid = unslid + vec3(0.0, 0.0, enclosed);
  if (blade) {
    posed = slid + rotateAbout((posed - unslid) * free, SIDE, angleOffset);
    normal = rotateAbout(normal, SIDE, angleOffset);
  }

  // Wilting in the leaf frame (decline.py declined_vertex): the whole leaf shrinks about the shoot base, the blade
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
  float azimuth = i_axis.z;
  posed = rotateAbout(posed, UP, azimuth);
  normal = rotateAbout(normal, UP, azimuth);
  pivot = rotateAbout(pivot, UP, azimuth);
  axis = rotateAbout(axis, UP, azimuth);
  vec3 shoot = vec3(i_axis.xy, sqrt(max(1.0 - dot(i_axis.xy, i_axis.xy), 0.0)));
  float tiltSine = length(shoot.xy);
  if (tiltSine > 1e-7) {
    vec3 tiltAxis = vec3(-shoot.y, shoot.x, 0.0) / tiltSine;
    float tilt = atan(tiltSine, shoot.z);
    posed = rotateAbout(posed, tiltAxis, tilt);
    normal = rotateAbout(normal, tiltAxis, tilt);
    pivot = rotateAbout(pivot, tiltAxis, tilt);
    axis = rotateAbout(axis, tiltAxis, tilt);
  }
  Posed dv = Posed(posed + i_base.xyz, normal, pivot + i_base.xyz, axis, lk.sizeScale, health, lk.browning, opacity);

#ifdef CAPTURE
  tf_position = dv.position;
${capture ? '  tf_pivot = dv.pivot;\n  tf_axis = dv.axis;\n' : ''}  tf_browning = dv.browning;
  tf_opacity = dv.opacity;
#endif

  // The wind's stem height of this vertex, from the leaf's own sheath and enclosed length.
  float stemT = (blade ? ownSheath + enclosed : ownSheath * s) / u_stemHeight;

  // The plant's table entry, named as the grass instance attributes GLSL_WIND reads.
  int plant = int(i_shape.x + 0.5);
  ivec2 cell = ivec2((plant % u_plantsPerRow) * 2, plant / u_plantsPerRow);
  vec4 i_place = texelFetch(u_plants, cell, 0);
  vec4 i_motion = texelFetch(u_plants, cell + ivec2(1, 0), 0);

${GLSL_WIND}  v_uv = a_uv;
  v_variant = i_shape.y;
  v_s = s;
  v_browning = dv.browning;
  v_opacity = dv.opacity;
  gl_Position = u_viewProj * vec4(world, 1.0);
}
`;

/**
 * The vertex shader source; `capture` adds the transform feedback outputs.
 * @param {{capture?: boolean}} [options]
 * @returns {string}
 */
export function leafVertexShader({ capture = false } = {}) {
  return `#version 300 es\n${capture ? '#define CAPTURE\n' : ''}${vertexBody(capture)}`;
}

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
uniform sampler2DArray u_leafTextures; // two layers per variant: healthy, withered
uniform float u_vCollar;

out vec4 outColor;

// The underside of the blade is the texture mixed toward a warm white.
const vec3 UNDERSIDE_TINT = vec3(1.0, 1.0, 0.8);
const float UNDERSIDE_MIX = 0.4;

${GLSL_IGN}
void main() {
  if (v_opacity < 1.0 && v_opacity <= ign(gl_FragCoord.xy)) discard;
  float layer = 2.0 * floor(v_variant + 0.5);
  vec4 healthy = texture(u_leafTextures, vec3(v_uv, layer));
  vec4 withered = texture(u_leafTextures, vec3(v_uv, layer + 1.0));
  vec4 texel = mix(healthy, withered, clamp(v_browning, 0.0, 1.0));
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
