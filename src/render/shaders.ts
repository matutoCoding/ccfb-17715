/**
 * Facade lighting shaders.
 *
 * Split of work:
 *  - The CPU engine bakes, per facade wall, the illuminance contributed by each
 *    light group into a pair of RGBA16F textures (8 groups per wall).
 *  - The fragment shader composites those baked values with the timeline's
 *    per-group colour/level/flow state. Per frame it costs two texture fetches
 *    plus a handful of uniforms, which is what keeps 1080p at 60 fps with 20
 *    buildings and a few hundred luminaires.
 *
 * The physics in the shader is the same relation the CPU engine uses:
 *   E = I(gamma, phi) * cos(theta) / d^2      [lux]
 *   L = E * rho / pi                          [cd/m^2]
 */

export const MAX_GROUPS = 8;

export const GLSL_COMMON = /* glsl */ `
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float sat(float x) { return clamp(x, 0.0, 1.0); }
vec3 sat3(vec3 x) { return clamp(x, 0.0, 1.0); }

vec3 linearToSRGB(vec3 c) {
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(max(c, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}

// Khronos PBR neutral-style shoulder: keeps mid-greys linear, rolls off highlights
// so floodlit stone does not clip to flat white.
vec3 tonemapNeutral(vec3 color) {
  const float startCompression = 0.76;
  const float desaturation = 0.15;
  float x = min(color.r, min(color.g, color.b));
  float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  color -= offset;
  float peak = max(color.r, max(color.g, color.b));
  if (peak < startCompression) return color;
  const float d = 1.0 - startCompression;
  float newPeak = 1.0 - d * d / (peak + d - startCompression);
  color *= newPeak / peak;
  float g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
  return mix(color, vec3(newPeak), g);
}

// Night-sky gradient used by both the sky dome and the fog term.
vec3 nightSky(vec3 dir) {
  float h = sat(dir.y * 0.5 + 0.5);
  vec3 zenith = vec3(0.010, 0.015, 0.035);
  vec3 horizon = vec3(0.085, 0.075, 0.075);
  vec3 c = mix(horizon, zenith, pow(h, 0.75));
  // sodium/LED city glow lifting the horizon
  c += vec3(0.075, 0.048, 0.022) * pow(1.0 - h, 5.0);
  return c;
}
`;

export const FACADE_VERTEX = /* glsl */ `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
attribute vec2 uv2;
uniform mat4 world;
uniform mat4 worldViewProjection;
varying vec3 vNormalW;
varying vec3 vPosW;
varying vec2 vFacadeUV;

void main() {
  vec4 wp = world * vec4(position, 1.0);
  vPosW = wp.xyz;
  vNormalW = normalize((world * vec4(normal, 0.0)).xyz);
  vFacadeUV = uv2;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;

export const FACADE_FRAGMENT = /* glsl */ `
precision highp float;
varying vec3 vNormalW;
varying vec3 vPosW;
varying vec2 vFacadeUV;

uniform sampler2D uBake0;      // RGBA = groups 0..3, lux
uniform sampler2D uBake1;      // RGBA = groups 4..7, lux
uniform vec4 uGroupColor[8];   // rgb = linear colour, a = level 0..1
uniform vec4 uGroupColorB[8];  // rgb = secondary colour, a = fx amount
uniform vec4 uGroupFx[8];      // x = type, y = speed, z = wavelength, w = unused

uniform float uTime;
uniform vec3 uMaterialTint;
uniform float uReflectance;
uniform float uSpecular;
uniform float uRoughness;
uniform float uExposure;
uniform vec3 uAmbientSky;
uniform vec3 uAmbientGround;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uHighlightGain;
uniform vec3 uCameraPos;
uniform vec2 uFacadeUVScale;   // 1 / (wall width, wall height): metres -> 0..1
uniform float uBaked;          // 0 = no bake yet (flat), 1 = textures valid
uniform float uDebugMode;
uniform float uSelectedWall;   // 1 = outline this wall
uniform vec3 uOutlineColor;

${GLSL_COMMON}

vec3 groupInfluence(int i, float grain) {
  vec4 c = uGroupColor[i];
  vec4 cb = uGroupColorB[i];
  vec4 fx = uGroupFx[i];
  float level = c.a;
  if (level <= 0.0001) return vec3(0.0);

  vec3 tint = c.rgb;
  // spatial flow: a travelling band along the wall's u axis
  if (fx.x > 0.5) {
    float k = 6.2831853 / max(fx.z, 1.0);
    float phase = vFacadeUV.x * k - uTime * fx.y;
    float wave = 0.5 + 0.5 * sin(phase);
    if (fx.x < 1.5) {
      // gradient: blends toward the secondary colour with position
      tint = mix(c.rgb, cb.rgb, sat(wave * cb.a));
    } else if (fx.x < 2.5) {
      // flow: brightness pulse travels along the facade
      tint = mix(c.rgb, cb.rgb, sat(wave * cb.a));
      level *= mix(1.0, 0.55 + 0.75 * wave, cb.a);
    } else if (fx.x < 3.5) {
      // chase: hard-edged band
      float band = step(0.62, fract(vFacadeUV.x * k - uTime * fx.y));
      tint = mix(c.rgb, cb.rgb, band * cb.a);
      level *= mix(1.0, band, cb.a * 0.75);
    } else {
      // breathe: whole-group slow pulse
      float b = 0.5 + 0.5 * sin(uTime * fx.y);
      level *= mix(1.0, 0.35 + 0.65 * b, cb.a);
    }
  }
  return tint * level;
}

void main() {
  // vFacadeUV arrives in metres along/up the wall; the bake tiles are 0..1
  vec2 bakeUV = vFacadeUV * uFacadeUVScale;
  vec4 b0 = texture2D(uBake0, bakeUV);
  vec4 b1 = texture2D(uBake1, bakeUV);
  float grain = fract(sin(dot(vFacadeUV, vec2(12.9898, 78.233))) * 43758.5453);

  vec3 E = vec3(0.0);
  if (uDebugMode > 0.5) { gl_FragColor = vec4(b0.rg * 0.2, b1.r * 0.2, 1.0); return; }
  E += groupInfluence(0, grain) * b0.r;
  E += groupInfluence(1, grain) * b0.g;
  E += groupInfluence(2, grain) * b0.b;
  E += groupInfluence(3, grain) * b0.a;
  E += groupInfluence(4, grain) * b1.r;
  E += groupInfluence(5, grain) * b1.g;
  E += groupInfluence(6, grain) * b1.b;
  E += groupInfluence(7, grain) * b1.a;

  // A small analytic fill so a wall with no bake still reads its material.
  float flatFill = uBaked < 0.5 ? 0.35 : 0.0;
  E += vec3(flatFill) * uMaterialTint;

  // Lambertian reflectance -> luminance
  vec3 L = E * (uReflectance / 3.14159265) * uMaterialTint;

  // Ambient: hemisphere sky above, street bounce below
  vec3 nW = normalize(vNormalW);
  float up = sat(nW.y * 0.5 + 0.5);
  // Night sky ambient is faint but it must not flatten the facade: keep it well
  // under the lit level so the bake drives the image.
  vec3 amb = mix(uAmbientGround, uAmbientSky, up) * uReflectance * 0.5;
  L += amb;

  // Specular sheen (glass catches luminaires); cheap Blinn-ish fresnel
  vec3 V = normalize(uCameraPos - vPosW);
  float fres = pow(1.0 - sat(dot(V, nW)), 4.0);
  L += uSpecular * fres * (0.25 + 0.75 * luma(E) * uHighlightGain);

  vec3 c = L * uExposure;
  c = tonemapNeutral(c);
  c = linearToSRGB(c);

  // Night haze: near-invisible up close, thickens with distance
  float d = length(uCameraPos - vPosW);
  float fog = 1.0 - exp(-uFogDensity * d * d * 0.00025);
  c = mix(c, uFogColor, sat(fog) * 0.9);

  // Selection outline drawn on uv borders
  if (uSelectedWall > 0.5) {
    float edge = min(min(vFacadeUV.x, 1.0 - vFacadeUV.x), 0.0);
    if (vFacadeUV.x < 0.004 || vFacadeUV.y < 0.004) c = mix(c, uOutlineColor, 0.85);
  }

  gl_FragColor = vec4(c, 1.0);
}
`;

export const SKY_VERTEX = /* glsl */ `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;

export const SKY_FRAGMENT = /* glsl */ `
precision highp float;
varying vec3 vDir;
uniform float uSkyLuminance;
uniform float uMoon;
uniform vec3 uFogColor;
${GLSL_COMMON}
void main() {
  vec3 dir = normalize(vDir);
  vec3 c = nightSky(dir) * uSkyLuminance;
  // a small soft moon
  if (uMoon > 0.5) {
    vec3 mdir = normalize(vec3(-0.45, 0.55, 0.70));
    float d = max(dot(dir, mdir), 0.0);
    c += vec3(0.85, 0.86, 0.92) * pow(d, 900.0) * 1.6;
    c += vec3(0.25, 0.28, 0.38) * pow(d, 20.0) * 0.06;
  }
  c = linearToSRGB(c);
  gl_FragColor = vec4(c, 1.0);
}
`;

export const GROUND_FRAGMENT = /* glsl */ `
precision highp float;
varying vec3 vNormalW;
varying vec3 vPosW;
varying vec2 vFacadeUV;
uniform vec3 uAmbientSky;
uniform float uStreetLuminance;
uniform float uExposure;
uniform float uFogDensity;
uniform vec3 uFogColor;
uniform float uStripe;
uniform vec3 uCameraPos;
${GLSL_COMMON}
void main() {
  vec3 n = normalize(vNormalW);
  // asphalt, with a wet-ish sheen and lane hint
  vec3 base = vec3(0.055, 0.056, 0.062);
  float dash = 0.0;
  if (uStripe > 0.5) {
    float lane = abs(fract(vPosW.z / 7.0 + 0.5) - 0.5);
    dash = smoothstep(0.02, 0.0, lane) * step(0.55, fract(vPosW.x / 6.0));
  }
  vec3 L = base * (uStreetLuminance + uAmbientSky.r * 0.6) + vec3(0.32, 0.30, 0.22) * dash * 0.06;
  vec3 c = L * uExposure;
  c = tonemapNeutral(c);
  c = linearToSRGB(c);
  float d = length(uCameraPos - vPosW);
  float fog = 1.0 - exp(-uFogDensity * d * d * 0.00025);
  c = mix(c, uFogColor, sat(fog) * 0.9);
  gl_FragColor = vec4(c, 1.0);
}
`;

export const WINDOW_VERTEX = /* glsl */ `
precision highp float;
attribute vec3 position;
attribute vec2 uv2;
uniform mat4 world;
uniform mat4 worldViewProjection;
varying vec2 vUV;
varying vec3 vPosW;
void main() {
  vec4 wp = world * vec4(position, 1.0);
  vPosW = wp.xyz;
  vUV = uv2;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;

/** Windows: show the interior glow, plus a compliance overlay when the check is on. */
export const WINDOW_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vUV;
varying vec3 vPosW;
uniform vec4 uWindowColor;    // rgb tint, a = interior glow
uniform float uCheckMode;     // 0 normal, 1 compliance overlay
uniform float uCompliance;    // 0 = pass, >0 = fail intensity
uniform vec3 uCameraPos;
uniform float uExposure;
uniform float uFogDensity;
uniform vec3 uFogColor;
${GLSL_COMMON}
void main() {
  // mullion cross
  float bar = smoothstep(0.46, 0.5, abs(vUV.x - 0.5)) + smoothstep(0.46, 0.5, abs(vUV.y - 0.5));
  bar = sat(bar);
  vec3 inner = uWindowColor.rgb * uWindowColor.a * (1.0 - bar);
  vec3 frame = vec3(0.05, 0.05, 0.06);
  vec3 c = mix(frame, inner, 1.0 - bar * 0.85);

  if (uCheckMode > 0.5) {
    vec3 pass = vec3(0.10, 0.62, 0.42);
    vec3 fail = vec3(0.98, 0.16, 0.14);
    vec3 tint = mix(pass, fail, sat(uCompliance));
    float a = mix(0.55, 0.95, sat(uCompliance));
    c = mix(c, tint, a);
    // hot centre when failing, so it reads at a distance
    c += fail * sat(uCompliance) * pow(1.0 - length(vUV - 0.5) * 1.6, 2.0) * 0.35;
  }
  c *= uExposure * 0.5 + 0.5;
  c = tonemapNeutral(c);
  c = linearToSRGB(c);
  float d = length(uCameraPos - vPosW);
  float fog = 1.0 - exp(-uFogDensity * d * d * 0.00025);
  c = mix(c, uFogColor, sat(fog) * 0.9);
  gl_FragColor = vec4(c, 1.0);
}
`;

/** Simple unlit shader for luminaire bodies and aim gizmos. */
export const SIMPLE_FRAGMENT = /* glsl */ `
precision highp float;
varying vec3 vNormalW;
varying vec3 vPosW;
varying vec2 vFacadeUV;
uniform vec4 uColor;
uniform float uEmissive;
uniform float uFogDensity;
uniform vec3 uFogColor;
uniform vec3 uCameraPos;
${GLSL_COMMON}
void main() {
  vec3 n = normalize(vNormalW);
  float lambert = 0.55 + 0.45 * sat(dot(n, normalize(vec3(0.35, 0.8, 0.45))));
  vec3 c = uColor.rgb * (uEmissive + (1.0 - uEmissive) * lambert);
  c = linearToSRGB(c);
  float d = length(uCameraPos - vPosW);
  float fog = 1.0 - exp(-uFogDensity * d * d * 0.00025);
  c = mix(c, uFogColor, sat(fog) * 0.9);
  gl_FragColor = vec4(c, uColor.a);
}
`;
