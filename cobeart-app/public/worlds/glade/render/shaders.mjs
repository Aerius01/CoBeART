// GLSL ES 3.00 sources of the two ground views, water and light (BRIEF.md "Rendering"); the leaf shaders are in
// organ/leaf-shader.mjs. Each is one full-screen pass over a texture of one value per grid cell.
//
// Arena to clip space (D18, stretch to fill): ndc = 1 - 2 * (p - arenaMin) / arenaSpan on both axes, so
// x_max lands on the left edge, x_min on the right, y_min at the top and y_max at the bottom.

/** Vertex shader of both ground views: one full-screen triangle from gl_VertexID, no attributes. */
export const SCREEN_VERTEX_SHADER = /* glsl */ `#version 300 es
precision highp float;

uniform vec2 u_cover; // arena span over the span of the grid, which may reach past the arena

out vec2 v_cell;

void main() {
  vec2 ndc = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  // Inverse of the D18 map: (p - arenaMin) / arenaSpan = (1 - ndc) / 2, i.e. the grid texture coordinate
  // whose s follows arena x (ix) and t follows arena y (iy, the texture row).
  v_cell = (1.0 - ndc) * 0.5 * u_cover;
  gl_Position = vec4(ndc, 0.0, 1.0);
}
`;

/** Water view: density (water/m²) on a ramp from 0 to u_waterCap, magenta tint above the cap. */
export const WATER_FRAGMENT_SHADER = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;

uniform sampler2D u_cells;   // R32F, NEAREST, water density per cell
uniform float u_waterCap;    // water_cap in water/m²

in vec2 v_cell;
out vec4 outColor;

const vec3 RAMP_LOW = vec3(0.04, 0.08, 0.32);
const vec3 RAMP_MID = vec3(0.06, 0.50, 0.50);
const vec3 RAMP_HIGH = vec3(0.95, 0.88, 0.30);
const vec3 OVER_LOW = vec3(0.70, 0.08, 0.55);
const vec3 OVER_HIGH = vec3(1.00, 0.50, 0.95);

void main() {
  float d = max(texture(u_cells, v_cell).r, 0.0);
  float t = clamp(d / u_waterCap, 0.0, 1.0);
  // Black at zero so an unpowered floor stays black, then blue, teal and yellow at the cap.
  vec3 ramp = t < 0.5
    ? mix(RAMP_LOW * smoothstep(0.0, 0.15, t), RAMP_MID, smoothstep(0.15, 0.5, t))
    : mix(RAMP_MID, RAMP_HIGH, (t - 0.5) * 2.0);
  float over = clamp((d - u_waterCap) / u_waterCap, 0.0, 1.0);
  outColor = vec4(d > u_waterCap ? mix(OVER_LOW, OVER_HIGH, over) : ramp, 1.0);
}
`;

/** Light view: the share of light that reaches the floor, on a grey ramp linear in the share. */
export const LIGHT_FRAGMENT_SHADER = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;

uniform sampler2D u_cells; // R32F, NEAREST, share of light per column, 0 to 1

in vec2 v_cell;
out vec4 outColor;

// Grey of full light; no light is black.
const float FULL_LIGHT = 0.95;

void main() {
  outColor = vec4(vec3(texture(u_cells, v_cell).r * FULL_LIGHT), 1.0);
}
`;
