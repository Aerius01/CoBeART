// Stand-in shapes of stem pieces and flowers, one instance per record of engine/pose-parts.mjs, without buffers for a
// mesh: the vertex shader makes the triangles from gl_VertexID. A stem is a thin tube; a flower is its stalk, a tube,
// four flat petals and a pale centre. No wind.

import { GLSL_IGN } from '../glsl.mjs';
import { PLANT_TEXELS } from './leaf-layout.mjs';

const TUBE_SIDES = 6;
const CENTRE_SIDES = 8;
const PETAL_TRIANGLES = 3;
/** Two triangles per side and one that closes the far end, which would show as a hole from above. */
const TUBE_VERTICES = 9 * TUBE_SIDES;
const PETAL_VERTICES = 4 * 3 * PETAL_TRIANGLES;

export const STEM_VERTICES = TUBE_VERTICES;
export const FLOWER_VERTICES = TUBE_VERTICES + PETAL_VERTICES + 3 * CENTRE_SIDES;

/** The texture unit of the plant table, after those of the leaf renderer. */
export const PART_PLANT_UNIT = 5;

/** A record as three vec4 attributes. */
export const PART_LOCATION = 0;

const HEAD = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

layout(location = ${PART_LOCATION}) in vec4 i_a;
layout(location = ${PART_LOCATION + 1}) in vec4 i_b;
layout(location = ${PART_LOCATION + 2}) in vec4 i_c;

uniform mat4 u_viewProj;
uniform sampler2D u_plants;          // RGBA32F, the plant table (leaf-layout.mjs)
uniform int u_plantsPerRow;

out vec3 v_normal;
flat out vec3 v_color;
flat out float v_opacity;

const float TAU = 6.2831853;
const vec3 STEM_COLOR = vec3(0.58, 0.38, 0.27);
const vec3 WILTED_COLOR = vec3(0.5, 0.47, 0.45);

/** The colour of a part of the given health, 1 to 0. */
vec3 wilting(vec3 color, float health) {
  return mix(WILTED_COLOR, color, clamp(health, 0.0, 1.0));
}

/** The shortest rotation that takes +Z onto the unit vector a, a.z >= 0, applied to v. */
vec3 tipped(vec3 a, vec3 v) {
  float q = 1.0 / (1.0 + a.z);
  vec3 x = vec3(1.0 - a.x * a.x * q, -a.x * a.y * q, -a.x);
  vec3 y = vec3(-a.x * a.y * q, 1.0 - a.y * a.y * q, -a.y);
  return x * v.x + y * v.y + a * v.z;
}

/** Vertex k of a tube of the given radius from 'from' along the axis a. Sets the normal. */
vec3 tube(int k, vec3 from, vec3 a, float len, float radius) {
  int cap = k - ${6 * TUBE_SIDES};
  if (cap >= 0) {
    int corner = cap % 3;
    float turn = TAU * float(cap / 3 + (corner == 2 ? 1 : 0)) / ${TUBE_SIDES}.0;
    v_normal = a;
    return from + a * len + (corner == 0 ? vec3(0.0) : tipped(a, vec3(cos(turn), sin(turn), 0.0)) * radius);
  }
  const int CORNER_SIDE[6] = int[6](0, 1, 1, 0, 1, 0);
  const float CORNER_END[6] = float[6](0.0, 0.0, 1.0, 0.0, 1.0, 1.0);
  int side = k / 6 + CORNER_SIDE[k % 6];
  float angle = TAU * float(side) / ${TUBE_SIDES}.0;
  vec3 out_ = tipped(a, vec3(cos(angle), sin(angle), 0.0));
  v_normal = out_;
  return from + a * (len * CORNER_END[k % 6]) + out_ * radius;
}

/** Places a point of plant coordinates (model m) of the plant in the given row, and the normal with it. */
void place(vec3 p, float row, float opacity) {
  int plant = int(row + 0.5);
  vec4 at = texelFetch(u_plants, ivec2((plant % u_plantsPerRow) * ${PLANT_TEXELS}, plant / u_plantsPerRow), 0);
  float cs = cos(at.z);
  float sn = sin(at.z);
  vec3 pl = p * at.w;
  v_normal = vec3(cs * v_normal.x - sn * v_normal.y, sn * v_normal.x + cs * v_normal.y, v_normal.z);
  v_opacity = opacity;
  gl_Position = opacity > 0.0
    ? u_viewProj * vec4(cs * pl.x - sn * pl.y + at.x, sn * pl.x + cs * pl.y + at.y, pl.z, 1.0)
    : vec4(2.0, 2.0, 2.0, 1.0);
}
`;

export const STEM_VERTEX_SHADER = /* glsl */ `${HEAD}
void main() {
  // base and length; direction and thickness; faded share, row and health
  v_color = wilting(STEM_COLOR, i_c.z);
  vec3 p = tube(gl_VertexID, i_a.xyz, i_b.xyz, i_a.w, 0.5 * i_b.w);
  place(p, i_c.y, 1.0 - i_c.x);
}
`;

export const FLOWER_VERTEX_SHADER = /* glsl */ `${HEAD}
const vec3 PETAL_COLOR = vec3(0.95, 0.42, 0.72);
const vec3 CENTRE_COLOR = vec3(0.98, 0.95, 0.72);
const float STALK_RADIUS_M = 0.0007;
const float CENTRE_RADIUS = 0.22;    // of the flower's radius
const float BUD_RADIUS_M = 0.0015;   // the centre of a flower that has hardly opened
const float CENTRE_LIFT_M = 0.0002;  // above the petals, so that it wins the depth test

// A petal as a fan of three triangles from the flower's centre, in radii along and across it. Two of its points lie on
// the lines between the petals: up to there it touches its neighbours, and beyond them the outline has a notch.
const vec2 PETAL[9] = vec2[9](
  vec2(0.0, 0.0), vec2(0.42, -0.42), vec2(0.92, -0.4),
  vec2(0.0, 0.0), vec2(0.92, -0.4), vec2(0.92, 0.4),
  vec2(0.0, 0.0), vec2(0.92, 0.4), vec2(0.42, 0.42));

void main() {
  // centre and radius; axis and turn; stalk, health, faded share and row
  vec3 centre = i_a.xyz;
  vec3 axis = i_b.xyz;
  float radius = i_a.w;
  float turn = i_b.w;
  int k = gl_VertexID;
  vec3 p;
  vec3 color;
  if (k < ${TUBE_VERTICES}) {
    color = STEM_COLOR;
    p = tube(k, centre - axis * i_c.x, axis, i_c.x, STALK_RADIUS_M);
  } else if (k < ${TUBE_VERTICES + PETAL_VERTICES}) {
    int v = k - ${TUBE_VERTICES};
    color = PETAL_COLOR;
    float angle = turn + TAU * float(v / ${3 * PETAL_TRIANGLES}) / 4.0;
    vec2 at = PETAL[v % ${3 * PETAL_TRIANGLES}] * radius;
    vec3 along = vec3(cos(angle), sin(angle), 0.0);
    vec3 across = vec3(-along.y, along.x, 0.0);
    p = centre + tipped(axis, along * at.x + across * at.y);
    v_normal = axis;
  } else {
    int v = k - ${TUBE_VERTICES + PETAL_VERTICES};
    color = CENTRE_COLOR;
    int corner = v % 3;
    float angle = turn + TAU * float(v / 3 + (corner == 2 ? 1 : 0)) / ${CENTRE_SIDES}.0;
    float r = corner == 0 ? 0.0 : max(CENTRE_RADIUS * radius, BUD_RADIUS_M);
    p = centre + tipped(axis, vec3(r * cos(angle), r * sin(angle), 0.0)) + axis * CENTRE_LIFT_M;
    v_normal = axis;
  }
  v_color = wilting(color, i_c.y);
  place(p, i_c.w, 1.0 - i_c.z);
}
`;

export const PART_FRAGMENT_SHADER = /* glsl */ `#version 300 es
precision highp float;

in vec3 v_normal;
flat in vec3 v_color;
flat in float v_opacity;

uniform vec3 u_lightDir;             // toward the light, arena axes

out vec4 outColor;

${GLSL_IGN}
void main() {
  if (v_opacity < 1.0 && v_opacity <= ign(gl_FragCoord.xy)) discard;
  vec3 n = normalize(v_normal);
  if (!gl_FrontFacing) n = -n;
  float facing = max(dot(n, u_lightDir), 0.0);
  outColor = vec4(v_color * (0.45 + 0.55 * facing), 1.0);
}
`;
