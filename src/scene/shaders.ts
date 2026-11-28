// 自定义 GLSL: 立面泛光照度着色器 + 窗户实例着色器
// 物理模型与 CPU 一致: E = I(gamma,C)*cos/d^2, 亮度 L = albedo*E/π
import * as BABYLON from '@babylonjs/core';

export function registerShaders(): void {
  BABYLON.Effect.ShadersStore['facadeVertexShader'] = /* glsl */ `
    attribute vec3 position;
    attribute vec3 normal;
    uniform mat4 world;
    uniform mat4 worldViewProjection;
    varying vec3 vW;
    varying vec3 vN;
    void main(void) {
      vW = (world * vec4(position, 1.0)).xyz;
      vN = normalize((world * vec4(normal, 0.0)).xyz);
      gl_Position = worldViewProjection * vec4(position, 1.0);
    }
  `;

  BABYLON.Effect.ShadersStore['facadeFragmentShader'] = /* glsl */ `
    varying vec3 vW;
    varying vec3 vN;
    uniform vec3 uAlbedo;
    uniform float uAmbient;
    uniform sampler2D tLights;   // 256 x 5 RGBA float
    uniform sampler2D tPhoto;    // 配光图集 37x72 / 灯具
    uniform vec2 uAtlasSize;
    uniform float uTilesPerRow;
    uniform int uCount;
    uniform float uIdx[48];
    uniform float uExposure;
    uniform float uMode;         // 0=夜景 1=伪彩亮度 2=输出照度(校验用)

    float photoAt(float tile, float gi, float cj) {
      float col = mod(tile, uTilesPerRow);
      float row = floor(tile / uTilesPerRow);
      vec2 uv = (vec2(col * 72.0 + cj, row * 37.0 + gi) + 0.5) / uAtlasSize;
      return texture2D(tPhoto, uv).r;
    }
    float photoI(float tile, float gamma, float c) {
      float fy = clamp(gamma / 5.0, 0.0, 36.0);
      float i0 = floor(fy);
      float i1 = min(i0 + 1.0, 36.0);
      float ty = fy - i0;
      float fx = c / 5.0;
      float j0 = mod(floor(fx), 72.0);
      float j1 = mod(j0 + 1.0, 72.0);
      float tx = fx - floor(fx);
      float a = mix(photoAt(tile, i0, j0), photoAt(tile, i1, j0), ty);
      float b = mix(photoAt(tile, i0, j1), photoAt(tile, i1, j1), ty);
      return mix(a, b, tx);
    }
    vec4 lightRow(float idx, float row) {
      return texture2D(tLights, vec2((idx + 0.5) / 1024.0, (row + 0.5) / 5.0));
    }
    vec3 falseColor(float l) {
      float x = clamp((log(max(l, 1e-4)) / 2.302585 + 2.0) / 4.0, 0.0, 1.0); // 0.01..100 cd/m2
      vec3 c = vec3(0.0);
      c = mix(vec3(0.02, 0.02, 0.25), vec3(0.0, 0.6, 1.0), smoothstep(0.0, 0.33, x));
      c = mix(c, vec3(0.1, 0.9, 0.3), smoothstep(0.33, 0.6, x));
      c = mix(c, vec3(1.0, 0.9, 0.1), smoothstep(0.6, 0.82, x));
      c = mix(c, vec3(1.0, 0.15, 0.1), smoothstep(0.82, 1.0, x));
      return c;
    }
    void main(void) {
      vec3 N = normalize(vN);
      vec3 E = vec3(0.0);
      for (int k = 0; k < 48; k++) {
        if (k >= uCount) break;
        float idx = uIdx[k];
        vec4 r0 = lightRow(idx, 0.0); // pos.xyz, scale
        vec4 r1 = lightRow(idx, 1.0); // axis.xyz, tile
        vec4 r2 = lightRow(idx, 2.0); // color.rgb, maxGamma
        vec4 r3 = lightRow(idx, 3.0); // u.xyz
        vec4 r4 = lightRow(idx, 4.0); // v.xyz
        vec3 L = vW - r0.xyz; // 光线方向: 灯 → 片元
        float d2 = dot(L, L);
        if (d2 < 1e-4) continue;
        float d = sqrt(d2);
        vec3 ld = L / d;
        float cg = dot(ld, r1.xyz);
        float gamma = acos(clamp(cg, -1.0, 1.0)) * 57.2957795;
        if (gamma > r2.w + 0.5) continue;
        float cu = dot(ld, r3.xyz);
        float cv = dot(ld, r4.xyz);
        float c = atan(cv, cu) * 57.2957795;
        if (c < 0.0) c += 360.0;
        float I = photoI(r1.w, gamma, c) * r0.w;
        float ci = max(0.0, dot(-ld, N));
        E += r2.rgb * (I * ci / d2);
      }
      if (uMode > 4.5) { gl_FragColor = vec4(uAlbedo, uExposure); return; } // 诊断: 材质参数
      if (uMode > 2.5 && uMode < 3.5) { gl_FragColor = lightRow(uIdx[0], 0.0); return; } // 诊断: 灯具纹理行0
      if (uMode > 3.5) { gl_FragColor = vec4(vec3(photoI(lightRow(uIdx[0], 1.0).w, 10.0, 0.0)), 1.0); return; } // 诊断: 图集采样
      if (uMode > 1.5) { // 照度编码输出: R=整数部分 G=小数部分 (16bit)
        float e = E.r;
        float r8 = floor(min(e, 254.9));
        float g8 = floor(fract(e) * 255.0);
        gl_FragColor = vec4(r8 / 255.0, g8 / 255.0, 0.0, 1.0);
        return;
      }
      vec3 lum = uAlbedo * E / 3.14159265 + uAlbedo * uAmbient;
      if (uMode > 0.5) {
        gl_FragColor = vec4(falseColor(dot(lum, vec3(0.2126, 0.7152, 0.0722))), 1.0);
        return;
      }
      vec3 col = vec3(1.0) - exp(-lum * uExposure);
      gl_FragColor = vec4(col, 1.0);
    }
  `;

  BABYLON.Effect.ShadersStore['windowVertexShader'] = /* glsl */ `
    attribute vec3 position;
    attribute vec4 world0;
    attribute vec4 world1;
    attribute vec4 world2;
    attribute vec4 world3;
    attribute vec4 instanceColor;
    uniform mat4 viewProjection;
    varying vec4 vColor;
    void main(void) {
      mat4 w = mat4(world0, world1, world2, world3);
      vColor = instanceColor;
      gl_Position = viewProjection * w * vec4(position, 1.0);
    }
  `;

  BABYLON.Effect.ShadersStore['windowFragmentShader'] = /* glsl */ `
    varying vec4 vColor;
    uniform float uBoost;
    void main(void) {
      gl_FragColor = vec4(vColor.rgb * uBoost, 1.0);
    }
  `;
}

export function createFacadeMaterial(scene: BABYLON.Scene, name: string): BABYLON.ShaderMaterial {
  const mat = new BABYLON.ShaderMaterial(name, scene, { vertex: 'facade', fragment: 'facade' }, {
    attributes: ['position', 'normal'],
    uniforms: [
      'world', 'worldViewProjection', 'uAlbedo', 'uAmbient',
      'uAtlasSize', 'uTilesPerRow', 'uCount', 'uIdx', 'uExposure', 'uMode',
    ],
    samplers: ['tLights', 'tPhoto'],
  });
  mat.setFloat('uAmbient', 0.02);
  mat.setFloat('uExposure', 1.0);
  mat.setFloat('uMode', 0);
  mat.setInt('uCount', 0);
  mat.setFloats('uIdx', new Array(48).fill(0));
  mat.backFaceCulling = true;
  return mat;
}

export function createWindowMaterial(scene: BABYLON.Scene, name: string): BABYLON.ShaderMaterial {
  const mat = new BABYLON.ShaderMaterial(name, scene, { vertex: 'window', fragment: 'window' }, {
    attributes: ['position', 'world0', 'world1', 'world2', 'world3', 'instanceColor'],
    uniforms: ['viewProjection', 'uBoost'],
  });
  mat.setFloat('uBoost', 1.0);
  mat.backFaceCulling = false;
  return mat;
}
