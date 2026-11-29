// 自写 GLSL 光照着色器（Babylon ShaderMaterial，GLSL 1.0 风格，WebGL1/2 通用）
// 与 CPU 引擎同一公式：E = Σ Φ·I_norm(θ,φ)·cosα / r²
// 发光体参数经数据纹理传入（避免 uniform 数组数量限制），配光经图集纹理采样

export const LIGHT_VERTEX = `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
uniform mat4 world;
uniform mat4 viewProjection;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
void main(void) {
  vec4 wp = world * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(world) * normal);
  gl_Position = viewProjection * wp;
}
`;

export const LIGHT_FRAGMENT = `
precision highp float;
#define MAX_DIST 220.0
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

uniform sampler2D emitterT0; // pos.xyz, flux
uniform sampler2D emitterT1; // zAxis.xyz, rgb.r
uniform sampler2D emitterT2; // xAxis.xyz, rgb.g
uniform sampler2D emitterT3; // yAxis.xyz, rgb.b
uniform sampler2D emitterT4; // lutVOffset, lutVScale, unused, unused
uniform sampler2D photometryAtlas; // 配光图集（宽 72，高 91*灯型数）
uniform float emitterCount;
uniform vec3 albedo;
uniform float reflectance;
uniform float ambient;       // 夜间环境光
uniform float heatmap;       // 0 自然色 / 1 亮度热力图
uniform float maxLux;        // 热力图归一上限
uniform float showWindows;   // 窗户面用自发光标识（由独立网格处理，这里保留）

const float PI = 3.14159265359;

vec3 heatRamp(float t) {
  t = clamp(t, 0.0, 1.0);
  vec3 c0 = vec3(0.05, 0.05, 0.20); // 深蓝（暗）
  vec3 c1 = vec3(0.10, 0.45, 0.85); // 蓝
  vec3 c2 = vec3(0.20, 0.80, 0.35); // 绿
  vec3 c3 = vec3(0.95, 0.85, 0.20); // 黄
  vec3 c4 = vec3(0.95, 0.18, 0.12); // 红（亮/超限）
  if (t < 0.25) return mix(c0, c1, t / 0.25);
  if (t < 0.5) return mix(c1, c2, (t - 0.25) / 0.25);
  if (t < 0.75) return mix(c2, c3, (t - 0.5) / 0.25);
  return mix(c3, c4, (t - 0.75) / 0.25);
}

void main(void) {
  vec3 n = normalize(vWorldNormal);
  float illum = 0.0;
  vec3 colorIllum = vec3(0.0);
  float countN = max(emitterCount, 1.0);

  for (int i = 0; i < 1024; i++) {
    if (float(i) >= emitterCount) break;
    vec2 uvE = vec2((float(i) + 0.5) / countN, 0.5);
    vec4 d0 = texture2D(emitterT0, uvE);
    vec4 d1 = texture2D(emitterT1, uvE);
    vec4 d2 = texture2D(emitterT2, uvE);
    vec4 d3 = texture2D(emitterT3, uvE);
    vec4 d4 = texture2D(emitterT4, uvE);
    vec3 ePos = d0.xyz;
    float flux = d0.w;
    vec3 eZ = d1.xyz;
    vec3 eX = d2.xyz;
    vec3 eY = d3.xyz;
    vec3 eRgb = vec3(d1.w, d2.w, d3.w);

    vec3 toLight = ePos - vWorldPos;
    float r2 = dot(toLight, toLight);
    if (r2 < 0.02 || r2 > MAX_DIST * MAX_DIST) continue;
    float r = sqrt(r2);
    vec3 propDir = -toLight / r; // 光传播方向：发光体→受照点
    float lz = dot(propDir, eZ);
    if (lz <= 0.001) continue;   // 后半球无配光（cosⁿ 为 0）
    float lx = dot(propDir, eX);
    float ly = dot(propDir, eY);
    float theta = acos(clamp(lz, -1.0, 1.0));
    float phi = atan(ly, lx);
    float u = phi / (2.0 * PI) + 0.5;
    float vLocal = theta / PI;
    vec2 lutUv = vec2(u, d4.x + vLocal * d4.y);
    float iNorm = texture2D(photometryAtlas, lutUv).r;
    if (iNorm <= 0.0) continue;
    float cosA = max(dot(n, propDir), 0.0);
    float E = flux * iNorm * cosA / r2;
    illum += E;
    colorIllum += E * eRgb;
  }

  if (heatmap > 0.5) {
    gl_FragColor = vec4(heatRamp(illum / max(maxLux, 1.0)), 1.0);
    return;
  }
  // 漫反射出射度 L = E·ρ/π；加微弱夜间环境光保证暗部可见
  vec3 lit = albedo * (ambient + colorIllum * reflectance / PI);
  // 轻微色调映射，防止高亮溢出
  lit = lit / (lit + vec3(1.0)) * 1.6;
  gl_FragColor = vec4(lit, 1.0);
}
`;

// 灯具本体/光锥的简单发光着色器
export const GLOW_VERTEX = `
precision highp float;
attribute vec3 position;
uniform mat4 world;
uniform mat4 viewProjection;
void main(void) { gl_Position = viewProjection * world * vec4(position, 1.0); }
`;

export const GLOW_FRAGMENT = `
precision highp float;
uniform vec3 glowColor;
uniform float intensity;
void main(void) {
  vec3 c = glowColor * (0.35 + intensity);
  gl_FragColor = vec4(min(c, vec3(2.0)), 1.0);
}
`;
