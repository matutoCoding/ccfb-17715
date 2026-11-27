// 自定义泛光照着色器 GLSL
// 灯光数据从 UNSIGNED_BYTE 纹理采样（每灯 6 行），配光从图集纹理采样
// 与 src/core/photometry.ts 的 directIlluminance 同公式：E = I(θ,φ)·cos(i)/r²

export const FacadeVertex = `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
uniform mat4 world;
uniform mat4 view;
uniform mat4 projection;
varying vec3 vWorldPos;
varying vec3 vNormal;
void main() {
  vec4 wp = world * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize(mat3(world) * normal);
  gl_Position = projection * view * wp;
}
`;

export const FacadeFragment = `
precision highp float;

#define MAX_LIGHTS 512
#define LIGHT_TEX_W 36.0
#define POS_SCALE 250.0
#define FLUX_SCALE_MAX 24.0

varying vec3 vWorldPos;
varying vec3 vNormal;

uniform vec3 uCameraPos;
uniform vec3 uBaseColor;
uniform float uReflectance;
uniform float uMode;
uniform float uNightMix;
uniform sampler2D uPhotoAtlas;
uniform sampler2D uLightTex;
uniform float uLightTexHeight;
uniform int uLightCount;
uniform float uAtlasHeight;

const float CD_FROM_TEX = 4000.0 / 255.0;

// 每盏灯占纹理一行（36 列），col 为像素列号
vec4 lightCell(int i, int col) {
  float u = (float(col) + 0.5) / LIGHT_TEX_W;
  float v = (float(i) + 0.5) / uLightTexHeight;
  return texture2D(uLightTex, vec2(u, v));
}

// 双字节还原 0..1
float dec16(float hi, float lo) {
  return (hi * 255.0 * 256.0 + lo * 255.0) / 65535.0;
}

float decSigned(float b) { return b * 2.0 - 1.0; }

float candelaPer1000(vec3 dirWorld, vec3 ax, vec3 ay, vec3 az, float atlasV, int asym, int rowStart, int rows) {
  vec3 local = normalize(vec3(dot(dirWorld, ax), dot(dirWorld, ay), dot(dirWorld, az)));
  float cosTheta = clamp(-local.y, -1.0, 1.0);
  float theta = acos(cosTheta) * 57.2957795;
  float u = clamp(theta / 180.0, 0.0, 1.0);
  float v;
  if (asym == 1) {
    float phi = atan(local.z, local.x) * 57.2957795;
    if (phi < 0.0) phi += 360.0;
    float frac = phi / 360.0;
    float rowFloat = float(rowStart) + min(float(rows) - 1.0, frac * float(rows));
    v = (rowFloat + 0.5) / uAtlasHeight;
  } else {
    v = atlasV;
  }
  return texture2D(uPhotoAtlas, vec2(u, v)).r * CD_FROM_TEX;
}

vec3 falseColor(float t) {
  vec3 c0 = vec3(0.05, 0.10, 0.55);
  vec3 c1 = vec3(0.05, 0.65, 0.85);
  vec3 c2 = vec3(0.20, 0.80, 0.25);
  vec3 c3 = vec3(0.95, 0.85, 0.15);
  vec3 c4 = vec3(0.85, 0.10, 0.08);
  if (t < 0.25) return mix(c0, c1, t / 0.25);
  if (t < 0.5) return mix(c1, c2, (t - 0.25) / 0.25);
  if (t < 0.75) return mix(c2, c3, (t - 0.5) / 0.25);
  return mix(c3, c4, (t - 0.75) / 0.25);
}

void main() {
  vec3 N = normalize(vNormal);
  vec3 color = vec3(0.0);
  float totalLux = 0.0;

  for (int i = 0; i < MAX_LIGHTS; i++) {
    if (i >= uLightCount) break;
    vec4 r0 = lightCell(i, 0); // 位置高字节 + flux
    vec4 rLow = lightCell(i, 1); // 位置低字节 + atlasV
    // 16 位位置解码
    float nxv = dec16(r0.x, rLow.x);
    float nyv = dec16(r0.y, rLow.y);
    float nzv = dec16(r0.z, rLow.z);
    vec3 lightPos = vec3(
      (nxv - 0.5) * 2.0 * POS_SCALE,
      nyv * POS_SCALE,
      (nzv - 0.5) * 2.0 * POS_SCALE
    );
    float fluxScale = r0.w * FLUX_SCALE_MAX;

    vec4 r1 = lightCell(i, 2);
    vec3 ax = normalize(vec3(decSigned(r1.x), decSigned(r1.y), decSigned(r1.z)));
    float atlasV = rLow.w;
    vec4 row2d = lightCell(i, 3);
    vec3 ay = normalize(vec3(decSigned(row2d.x), decSigned(row2d.y), decSigned(row2d.z)));
    int asym = row2d.w > 0.5 ? 1 : 0;
    vec4 r3 = lightCell(i, 4);
    vec3 az = normalize(vec3(decSigned(r3.x), decSigned(r3.y), decSigned(r3.z)));
    int rowStart = int(r3.w * 255.0 + 0.5);
    vec4 r4 = lightCell(i, 5);
    vec3 lightColor = r4.xyz;
    int rows = int(r4.w * 255.0 + 0.5);

    vec3 toP = vWorldPos - lightPos;
    float dist2 = dot(toP, toP);
    if (dist2 < 0.01) continue;
    // 距离剔除：60m 外贡献可忽略，跳过昂贵的配光采样
    if (dist2 > 3600.0) continue;
    float r = sqrt(dist2);
    vec3 dir = toP / r;
    float cosI = dot(N, -dir);
    if (cosI <= 0.001) continue;
    float cd = candelaPer1000(dir, ax, ay, az, atlasV, asym, rowStart, rows) * fluxScale;
    if (cd <= 0.0) continue;
    float lux = cd * cosI / dist2;
    totalLux += lux;
    color += lightColor * lux;
  }

  if (uMode > 0.5) {
    // 伪彩：按立面照度分布（0..150 lx 映射）
    float t = clamp(totalLux / 150.0, 0.0, 1.0);
    gl_FragColor = vec4(falseColor(t), 1.0);
    return;
  }

  vec3 lit = color * (uReflectance / 3.14159265);
  vec3 ambient = uBaseColor * uNightMix;
  float exposure = 0.8;
  vec3 outColor = ambient + lit * uBaseColor * exposure;
  vec3 mapped = outColor / (outColor + vec3(0.25));
  vec3 finalColor = pow(clamp(mapped, 0.0, 1.0), vec3(1.0 / 2.2));
  gl_FragColor = vec4(finalColor, 1.0);
}
`;
