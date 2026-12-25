// Text chunks inserted into the leaf organ shader (organ/leaf-shader.mjs). Pure module: strings only.
import { ELONGATION_AGE } from '../engine/blade.mjs';

/** TAU and the snorm16 divisor of octDecode. */
export const GLSL_ANGLE_CONSTANTS = /* glsl */ `const float TAU = 6.2831853;
const float SNORM16 = 32767.0;
`;

/** rotateAbout(v, unit axis, angle). */
export const GLSL_ROTATE_ABOUT = /* glsl */ `// Rodrigues rotation in half-angle form: 1 - cos(a) = 2 sin^2(a / 2) stays accurate for small angles even where
// the GL's cos() is coarse, so the rotation stays norm-preserving.
vec3 rotateAbout(vec3 v, vec3 k, float a) {
  float h = 0.5 * a;
  float sh = sin(h);
  float s = 2.0 * sh * cos(h);
  float oneMinusC = 2.0 * sh * sh;
  return v * (1.0 - oneMinusC) + cross(k, v) * s + k * dot(k, v) * oneMinusC;
}
`;

/** The DeclineParams struct with its uniforms u_decline and u_collarBend, and smoothstep01. */
export const GLSL_DECLINE_BASE = /* glsl */ `struct DeclineParams {
  float DECLINE_RESIDUAL;
  float SHRIVEL_FRACTION;
  float ANGLE_SENESCENT_DEG;
  float SHRIVEL_ANGLE_DEG;
  float SHRIVEL_ARCH_RAD;
};
uniform DeclineParams u_decline;
uniform float u_collarBend;   // GeometryParams.collar_bend

const float DEG_TO_RAD = 0.017453292519943295;

float smoothstep01(float x) {
  x = clamp(x, 0.0, 1.0);
  return x * x * (3.0 - 2.0 * x);
}
`;

/** look(h) of dev/organ/decline.py. Needs GLSL_DECLINE_BASE. */
export const GLSL_LEAF_LOOK = /* glsl */ `struct Look {
  float sizeScale;
  float extraAngle;
  float extraArch;
  float browning;
};

Look leafLook(float h) {
  float shrivel = smoothstep01(1.0 - h / u_decline.SHRIVEL_FRACTION);
  return Look(
    1.0 + (u_decline.DECLINE_RESIDUAL - 1.0) * shrivel,
    (u_decline.ANGLE_SENESCENT_DEG * (1.0 - h) + u_decline.SHRIVEL_ANGLE_DEG * shrivel) * DEG_TO_RAD,
    u_decline.SHRIVEL_ARCH_RAD * shrivel,
    1.0 - h);
}
`;

/**
 * chordChange: how the chord of the blade midrib turns and shortens when its bend grows, from the cumulants of the
 * midrib angle (second order for the length, third for the turn).
 */
export const GLSL_CHORD_CHANGE = /* glsl */ `float ipow(float x, int n) {
  float r = 1.0;
  for (int k = 0; k < n; k++) r *= x;
  return r;
}

// Integral over [0, x] of smoothstep(u)^i u^n (smoothstep(u) = 3 u^2 - 2 u^3), i <= 3.
float smoothPowerIntegral(int i, int n, float x) {
  float m = float(n);
  if (i == 0) return ipow(x, n + 1) / (m + 1.0);
  if (i == 1) return 3.0 * ipow(x, n + 3) / (m + 3.0) - 2.0 * ipow(x, n + 4) / (m + 4.0);
  if (i == 2) {
    return 9.0 * ipow(x, n + 5) / (m + 5.0) - 12.0 * ipow(x, n + 6) / (m + 6.0) + 4.0 * ipow(x, n + 7) / (m + 7.0);
  }
  return 27.0 * ipow(x, n + 7) / (m + 7.0) - 54.0 * ipow(x, n + 8) / (m + 8.0)
    + 36.0 * ipow(x, n + 9) / (m + 9.0) - 8.0 * ipow(x, n + 10) / (m + 10.0);
}

// Mean over u in [0, s] of smoothstep(u / c)^i u^(2 j), s > 0.
float profileMoment(int i, int j, float s, float c) {
  int n = 2 * j;
  float total = ipow(c, n + 1) * smoothPowerIntegral(i, n, min(s, c) / c);
  if (s > c) total += (ipow(s, n + 1) - ipow(c, n + 1)) / float(n + 1);
  return total / s;
}

// The nine profile moments m(i, j) that bendCumulants uses, for one s; shared by the healthy and declined sets.
struct Moments {
  float m10;
  float m01;
  float m20;
  float m11;
  float m02;
  float m30;
  float m21;
  float m12;
  float m03;
};

Moments profileMoments(float s, float c) {
  return Moments(
    profileMoment(1, 0, s, c), profileMoment(0, 1, s, c),
    profileMoment(2, 0, s, c), profileMoment(1, 1, s, c), profileMoment(0, 2, s, c),
    profileMoment(3, 0, s, c), profileMoment(2, 1, s, c), profileMoment(1, 2, s, c), profileMoment(0, 3, s, c));
}

// Mean, variance and third central moment of the midrib angle over [0, s], s > 0.
vec3 bendCumulants(float a, float b, Moments m) {
  float e1 = a * m.m10 + b * m.m01;
  float e2 = a * a * m.m20 + 2.0 * a * b * m.m11 + b * b * m.m02;
  float e3 = a * a * a * m.m30 + 3.0 * a * a * b * m.m21 + 3.0 * a * b * b * m.m12 + b * b * b * m.m03;
  return vec3(e1, e2 - e1 * e1, e3 - 3.0 * e1 * e2 + 2.0 * e1 * e1 * e1);
}

// chord_change: (turn rad, length factor) of the midrib chord from the collar to s when the bend grows.
// (0, 1) at s = 0 (both cumulant sets are 0 there).
vec2 chordChange(float angle, float arch, float extraAngle, float extraArch, float s, float c) {
  if (s <= 0.0) return vec2(0.0, 1.0);
  Moments m = profileMoments(s, c);
  vec3 h = bendCumulants(angle, arch, m);
  vec3 d = bendCumulants(angle + extraAngle, arch + extraArch, m);
  return vec2((d.x - d.z / 6.0) - (h.x - h.z / 6.0), exp(-(d.y - h.y) / 2.0));
}
`;

/**
 * What a leaf record (organ/leaf-layout.mjs) says at a moment of the plant's pose clock. Needs smoothstep01
 * (GLSL_DECLINE_BASE). Fades are capped only here, after they have moved, so one that starts or ends within a step does
 * so at its moment.
 */
export const GLSL_LEAF_POSE = /* glsl */ `const float ELONGATION_AGE = ${ELONGATION_AGE.toFixed(4)}; // P

float extensionAt(float age) {
  return smoothstep01(age / ELONGATION_AGE);
}

float fadeAt(float fade, float fadeClock) {
  return clamp(fade + fadeClock, 0.0, 1.0);
}

// Through v.x at 0, v.y at a half and v.z at 1.
float parabola(vec3 v, float t) {
  return dot(v, vec3((1.0 - t) * (1.0 - 2.0 * t), 4.0 * t * (1.0 - t), t * (2.0 * t - 1.0)));
}

// How far the encloser (full sheath, birth, fade) holds up a blade whose own sheath ends at ownSheath.
float enclosedBy(vec3 encloser, float ownSheath, float clock, float fadeClock) {
  float raised = encloser.x * extensionAt(clock - encloser.y) - ownSheath;
  return max(raised, 0.0) * (1.0 - fadeAt(encloser.z, fadeClock));
}
`;

/** octDecode. Needs SNORM16. */
export const GLSL_VAT_FETCH = /* glsl */ `vec3 octDecode(ivec2 e) {
  vec2 f = max(vec2(e) / SNORM16, vec2(-1.0));
  float z = 1.0 - abs(f.x) - abs(f.y);
  if (z < 0.0) {
    f = (1.0 - abs(f.yx)) * vec2(f.x >= 0.0 ? 1.0 : -1.0, f.y >= 0.0 ? 1.0 : -1.0);
  }
  return normalize(vec3(f, z));
}
`;

/** The view, time and wind uniforms of GLSL_WIND (gl.mjs setViewAndWindUniforms). */
export const GLSL_WIND_UNIFORMS = /* glsl */ `uniform mat4 u_viewProj;
uniform float u_time;
uniform float u_stemHeight;   // model metres, the reference leaf's full sheath length
uniform float u_speedRef;     // m/s
uniform float u_leafBend;     // rad at full drive, at the leaf tip
uniform float u_leafSwayHz;
uniform float u_flutter;      // rad at full drive
uniform float u_flutterHz;
uniform vec2 u_flip;          // wind speeds (m/s) where flipping starts and is complete
uniform float u_dryWindResponse; // drive factor of a dead leaf (health 0)
`;

/** The wind on a posed mesh and the plant's placement in the arena, a piece of main(). It needs
 * GLSL_WIND_UNIFORMS, GLSL_ROTATE_ABOUT and the constant TAU (GLSL_ANGLE_CONSTANTS). It reads the locals i_place,
 * i_motion, blade, s, phase, stemT and dv (position, normal, pivot, axis, sizeScale, health) and writes the output
 * v_normal. It declares in the caller's main(): cs, sn, toLocal, windL, speed, windDir, drive, p, n, leanL, phi, pl
 * and world. */
export const GLSL_WIND = /* glsl */ `  // Wind on the posed mesh.
  float cs = cos(i_place.z);
  float sn = sin(i_place.z);
  mat2 toLocal = mat2(cs, -sn, sn, cs);
  vec2 windL = toLocal * i_motion.zw;
  float speed = length(windL);
  vec3 windDir = speed > 1e-4 ? vec3(windL / speed, 0.0) : vec3(1.0, 0.0, 0.0);
  float drive = tanh(speed / u_speedRef) * mix(1.0, u_dryWindResponse, 1.0 - dv.health);
  vec3 p = dv.position;
  vec3 n = dv.normal;

  if (blade) {
    vec3 A = normalize(dv.axis);
    vec3 pivot = dv.pivot;
    // Flip and flutter: twist about the leaf's base axis, growing over the first half of the blade.
    vec3 flipSide = cross(vec3(0.0, 0.0, 1.0), A);
    float flipSign = (length(flipSide) > 1e-3 && dot(flipSide, windDir) < 0.0) ? -1.0 : 1.0;
    float flip = 3.14159265 * smoothstep(u_flip.x, u_flip.y, speed) * flipSign;
    float flutter = u_flutter * drive * sin(u_time * TAU * u_flutterHz * (0.8 + 0.4 * phase) + phase * TAU);
    float twist = (flip + flutter) * smoothstep(0.0, 0.5, s);
    p = pivot + rotateAbout(p - pivot, A, twist);
    n = rotateAbout(n, A, twist);
    // Sway: bend toward the wind about the pivot, progressively along the blade.
    vec3 K = cross(A, windDir);
    float kLen = length(K);
    if (kLen > 1e-3) {
      K /= kLen;
      float osc = 0.75 + 0.25 * sin(u_time * TAU * u_leafSwayHz * (0.8 + 0.4 * phase) + phase * TAU);
      float bend = u_leafBend * drive * osc * s;
      p = pivot + rotateAbout(p - pivot, K, bend);
      n = rotateAbout(n, K, bend);
    }
  }

  // Stem arc from the spring lean; each vertex rides with the stem point at its wilted attachment height.
  vec2 leanL = toLocal * i_motion.xy;
  float phi = length(leanL);
  if (phi > 1e-5) {
    float stemTd = stemT * dv.sizeScale;
    vec3 ld = vec3(leanL / phi, 0.0);
    vec3 B = vec3(-ld.y, ld.x, 0.0);
    float h = stemTd * u_stemHeight;
    float x = phi * stemTd;
    float arcSide = x > 1e-4 ? h * (1.0 - cos(x)) / x : 0.5 * h * x;
    float arcUp = x > 1e-4 ? h * sin(x) / x : h;
    p = ld * arcSide + vec3(0.0, 0.0, arcUp) + rotateAbout(p - vec3(0.0, 0.0, h), B, x);
    n = rotateAbout(n, B, x);
  }

  vec3 pl = p * i_place.w;
  vec3 world = vec3(cs * pl.x - sn * pl.y + i_place.x, sn * pl.x + cs * pl.y + i_place.y, pl.z);
  v_normal = vec3(cs * n.x - sn * n.y, sn * n.x + cs * n.y, n.z);
`;

/** ign(pixel): the threshold of the dithered fade. */
export const GLSL_IGN = /* glsl */ `// Interleaved gradient noise: a stable per-pixel threshold in [0, 1) for the dithered fade.
float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}
`;
