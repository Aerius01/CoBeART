// Grass VAT shaders (GP roadmap, Phase 5, G51 to G54 and G60). The vertex shader fetches the two bake stages around
// its instance's model time, rebuilds the per-vertex inputs by the grass profile (../../dev/plant/grass_vat_profile.md),
// applies the decline rule of ../../dev/lpy/decline.py (declined_vertex, ported in one delimited block), then the wind of
// ../../dev/wind/renderer.mjs on the declined mesh, then places the plant in the arena. With CAPTURE defined the same
// source also writes the declined model-space values for transform feedback (the GLSL check against Python).

import {
  GLSL_ANGLE_CONSTANTS,
  GLSL_ROTATE_ABOUT,
  GLSL_DECLINE_BASE,
  GLSL_LEAF_LOOK,
  GLSL_CHORD_CHANGE,
  GLSL_VAT_FETCH,
  GLSL_WIND_UNIFORMS,
  GLSL_WIND,
  GLSL_IGN,
} from '../glsl.mjs';

/** Attribute locations shared by the shader and the renderer. */
export const LOCATIONS = Object.freeze({
  organ: 0, // uint, the vertex's organ index
  kind: 1, // uint, 0 sheath, 1 blade
  s: 2, // float, fraction along the organ
  place: 3, // instance: x mm, y mm, rotation rad, mm per model metre
  motion: 4, // instance: lean x, lean y (arena axes, rad), wind x, wind y (arena axes, m/s)
  growth: 5, // instance: t (P), v, i0 (stage index, as a float), w (blend weight of stage i0 + 1)
});

/** Texture units of the shader's samplers. */
export const TEXTURE_UNITS = Object.freeze({
  position: 0,
  normal: 1,
  organStage: 2,
  organStatic: 3,
});

/** Transform feedback varyings of the capture program, interleaved: 11 floats per vertex. */
export const CAPTURE_VARYINGS = Object.freeze(['tf_position', 'tf_pivot', 'tf_axis', 'tf_browning', 'tf_opacity']);
export const CAPTURE_FLOATS = 11;

const VERTEX_BODY = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp isampler2D;
precision highp sampler2DArray;

layout(location = ${LOCATIONS.organ}) in uint a_organ;
layout(location = ${LOCATIONS.kind}) in uint a_kind;
layout(location = ${LOCATIONS.s}) in float a_s;
layout(location = ${LOCATIONS.place}) in vec4 i_place;
layout(location = ${LOCATIONS.motion}) in vec4 i_motion;
layout(location = ${LOCATIONS.growth}) in vec4 i_growth;

uniform sampler2D u_position;        // RGB16F, vertexTexel(): healthy position (m)
uniform isampler2D u_normal;         // RG16I, vertexTexel(): oct16 underside normal
uniform int u_vertexRowWidth;        // texels per row (vertexCount when it fits, G51)
uniform int u_vertexRowsPerStage;    // rows per stage (1 when vertexCount fits)
uniform sampler2DArray u_organStage; // RGBA32F, x organ, y stage; layers: collar+arch, direction+sheath_length, emergence
uniform sampler2D u_organStatic;     // RGBA32F, x organ, y row (vat-textures.mjs ORGAN_STATIC_ROWS)
uniform int u_stageCount;
uniform float u_fadeDuration;        // P

${GLSL_WIND_UNIFORMS}
out vec3 v_normal;
flat out float v_kind;
out float v_s;
out float v_browning;
out float v_opacity;

#ifdef CAPTURE
out vec3 tf_position;
out vec3 tf_pivot;
out vec3 tf_axis;
out float tf_browning;
out float tf_opacity;
#endif

${GLSL_ANGLE_CONSTANTS}
${GLSL_ROTATE_ABOUT}
// ==== BEGIN decline port: decline.py declined_vertex (look, health, death_point, plant_fade, tiller_lean_rad,
// opacity, bend_cumulants, _profile_moment, chord_change). Clamps stand where Python raises. ====

${GLSL_DECLINE_BASE}
float deathPoint(float age, float draw) {
  float offset = clamp(u_decline.DECLINE_AGE_SPREAD * min(age / u_decline.DECLINE_AGE_REF, 1.0)
    + u_decline.DECLINE_JITTER * draw, 0.0, MAX_DEATH_OFFSET);
  return u_decline.V_DEAD + (1.0 - u_decline.V_DEAD) * offset;
}

float leafHealth(float sen, float v, float age, float draw) {
  float vk = deathPoint(age, draw);
  return min(1.0 - sen, clamp((v - vk) / (1.0 - vk), 0.0, 1.0));
}

${GLSL_LEAF_LOOK}
float plantFade(float v) {
  return clamp((u_decline.V_DEAD - v) / u_decline.V_DEAD, 0.0, 1.0);
}

float tillerLeanRad(float v) {
  return u_decline.DECLINE_SPLAY_DEG * DEG_TO_RAD * smoothstep01((1.0 - v) / (1.0 - u_decline.V_DEAD));
}

float leafOpacity(float fade, float v) {
  return (1.0 - fade) * (1.0 - plantFade(v));
}

${GLSL_CHORD_CHANGE}
struct Declined {
  vec3 position;
  vec3 normal;
  vec3 pivot;
  vec3 axis;
  float sizeScale;
  float health;
  float browning;
  float opacity;
};

// declined_vertex, plus the normal turned by the blade's chord turn and the tiller lean (Python leaves normals).
Declined declinedVertex(vec3 position, vec3 normal, bool blade, float s, vec3 collar, vec3 side, vec3 axis,
                        vec3 tillerBase, vec3 tillerAxis, float tillerAz, bool leans, float age, float draw,
                        float sen, float fade, float arch, float v) {
  float h = leafHealth(clamp(sen, 0.0, 1.0), v, max(age, 0.0), clamp(draw, -1.0, 1.0));
  Look lk = leafLook(h);
  vec3 drawn;
  vec3 n = normal;
  vec3 pivot;
  vec3 outAxis;
  if (!blade) {
    drawn = tillerBase + (position - tillerBase) * lk.sizeScale;
    pivot = tillerBase;
    outAxis = tillerAxis;
  } else {
    vec3 newCollar = tillerBase + (collar - tillerBase) * lk.sizeScale;
    // A healthy leaf (no extra angle or arch) has chord change (0, 1) exactly; skip the moments.
    vec2 chord = vec2(0.0, 1.0);
    if (lk.extraAngle != 0.0 || lk.extraArch != 0.0) {
      float angle = acos(clamp(dot(axis, tillerAxis), -1.0, 1.0));
      chord = chordChange(angle, arch, lk.extraAngle, lk.extraArch, clamp(s, 0.0, 1.0), u_collarBend);
    }
    vec3 offset = (position - collar) * (lk.sizeScale * chord.y);
    drawn = newCollar + rotateAbout(offset, side, chord.x);
    n = rotateAbout(n, side, chord.x);
    pivot = newCollar;
    outAxis = rotateAbout(axis, side, lk.extraAngle);
  }
  float lean = leans ? tillerLeanRad(v) : 0.0;
  if (lean != 0.0) {
    vec3 leanAxis = vec3(-sin(tillerAz), cos(tillerAz), 0.0);
    drawn = tillerBase + rotateAbout(drawn - tillerBase, leanAxis, lean);
    pivot = tillerBase + rotateAbout(pivot - tillerBase, leanAxis, lean);
    outAxis = rotateAbout(outAxis, leanAxis, lean);
    n = rotateAbout(n, leanAxis, lean);
  }
  return Declined(drawn, n, pivot, outAxis, lk.sizeScale, h, lk.browning, leafOpacity(clamp(fade, 0.0, 1.0), v));
}

// ==== END decline port ====

${GLSL_VAT_FETCH}
vec4 organStage(int organ, int layer, int i0, int i1, float w) {
  return mix(texelFetch(u_organStage, ivec3(organ, i0, layer), 0),
             texelFetch(u_organStage, ivec3(organ, i1, layer), 0), w);
}

vec4 organStatic(int organ, int row) {
  return texelFetch(u_organStatic, ivec2(organ, row), 0);
}

void main() {
  int organ = int(a_organ);
  bool blade = a_kind == 1u;
  float s = a_s;
  float v = clamp(i_growth.y, 0.0, 1.0);
  float t = max(i_growth.x, 0.0);
  vec4 life = organStatic(organ, 0);        // appear, vanish, draw, phase
  vec4 events = organStatic(organ, 1);      // senescent_time, senescence_duration, death_time, tiller
  float fade = clamp((t - events.z) / u_fadeDuration, 0.0, 1.0);

#ifndef CAPTURE
  // G53: a hidden organ's vertices go outside the clip volume after only the life and events fetches, so its
  // triangles are clipped away cheaply. The capture program keeps every vertex.
  if (t < life.x || t >= life.y || leafOpacity(fade, v) <= 0.0) {
    v_normal = vec3(0.0, 0.0, 1.0);
    v_kind = 0.0;
    v_s = 0.0;
    v_browning = 0.0;
    v_opacity = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
#endif

  // The stage pair comes with the instance (vat-textures.mjs stagePair of t).
  int last = u_stageCount - 1;
  int i0 = clamp(int(i_growth.z + 0.5), 0, last);
  int i1 = min(i0 + 1, last);
  float w = clamp(i_growth.w, 0.0, 1.0);
  int vid = gl_VertexID;
  ivec2 at0 = vertexTexel(vid, i0);
  ivec2 at1 = vertexTexel(vid, i1);
  vec3 position = mix(texelFetch(u_position, at0, 0).xyz, texelFetch(u_position, at1, 0).xyz, w);
  vec3 n0 = octDecode(texelFetch(u_normal, at0, 0).xy);
  vec3 nb = mix(n0, octDecode(texelFetch(u_normal, at1, 0).xy), w);
  vec3 normal = length(nb) > 1e-6 ? normalize(nb) : n0;

  vec4 collarArch = organStage(organ, 0, i0, i1, w);
  vec4 directionSheath = organStage(organ, 1, i0, i1, w);
  float emergence = organStage(organ, 2, i0, i1, w).x;
  vec4 baseAz = organStatic(organ, 2);      // tiller_base, tiller_az
  vec3 tillerAxis = organStatic(organ, 3).xyz;
  vec3 side = organStatic(organ, 4).xyz;

  // Rebuild rules of the grass profile.
  float age = t - life.x;
  float sen = clamp((t - events.x) / events.y, 0.0, 1.0);
  vec3 dir = directionSheath.xyz;
  vec3 axis = blade ? (length(dir) > 1e-6 ? normalize(dir) : tillerAxis) : tillerAxis;
  float stemT = blade ? emergence / u_stemHeight : directionSheath.w * s / u_stemHeight;
  float phase = life.w;

  Declined dv = declinedVertex(position, normal, blade, s, collarArch.xyz, side, axis, baseAz.xyz, tillerAxis,
    baseAz.w, events.w > 0.5, age, life.z, sen, fade, collarArch.w, v);

#ifdef CAPTURE
  tf_position = dv.position;
  tf_pivot = dv.pivot;
  tf_axis = dv.axis;
  tf_browning = dv.browning;
  tf_opacity = dv.opacity;
#endif

${GLSL_WIND}  v_kind = blade ? 1.0 : 0.0;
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
export function grassVertexShader({ capture = false } = {}) {
  return `#version 300 es\n${capture ? '#define CAPTURE\n' : ''}${VERTEX_BODY}`;
}

export const GRASS_FRAGMENT_SHADER = /* glsl */ `#version 300 es
precision highp float;

in vec3 v_normal;
flat in float v_kind;
in float v_s;
in float v_browning;
in float v_opacity;

uniform vec3 u_lightDir;  // toward the light, arena axes

out vec4 outColor;

const vec3 LEAF_TOP = vec3(0.16, 0.42, 0.10);
const vec3 LEAF_UNDER = vec3(0.55, 0.66, 0.42);
const vec3 STEM = vec3(0.42, 0.52, 0.20);
const vec3 BROWN_TOP = vec3(0.55, 0.42, 0.22);
const vec3 BROWN_UNDER = vec3(0.70, 0.60, 0.40);
const vec3 BROWN_STEM = vec3(0.62, 0.50, 0.30);

${GLSL_IGN}
void main() {
  if (v_opacity < 1.0 && v_opacity <= ign(gl_FragCoord.xy)) discard;
  vec3 n = normalize(v_normal);
  if (!gl_FrontFacing) n = -n;
  bool sheath = v_kind < 0.5;
  // Leaf faces are wound so their normals point to the underside (away from the sky at rest).
  vec3 green = sheath ? STEM : (gl_FrontFacing ? LEAF_UNDER : LEAF_TOP);
  vec3 brown = sheath ? BROWN_STEM : (gl_FrontFacing ? BROWN_UNDER : BROWN_TOP);
  vec3 albedo = mix(green, brown, clamp(v_browning, 0.0, 1.0));
  float light = 0.35 + 0.65 * max(dot(n, u_lightDir), 0.0);
  float occlusion = mix(0.55, 1.0, smoothstep(0.0, 0.35, v_s));
  outColor = vec4(albedo * light * occlusion, 1.0);
}
`;
