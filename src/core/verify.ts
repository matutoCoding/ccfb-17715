// 精度自测: 单灯打一面墙, GPU 渲染读回 vs CPU 管线 vs 手算公式, 三方对比
// GPU 读回: 暂停主渲染循环, 将测试场景正交渲染到画布, 着色器把照度编码到 RG 两通道(16bit), 同步读回
import * as BABYLON from '@babylonjs/core';
import { GpuLights } from '../scene/gpuLights';
import { createFacadeMaterial } from '../scene/shaders';
import { Emitter, V, illuminanceScalar } from './illum';
import { PhotometricWeb, sampleWeb } from './photometry';
import { syntheticWeb } from './iesGen';

export interface AccuracyResult {
  gpuVsHand: { maxErr: number; meanErr: number; n: number } | null;
  cpuVsHand: { maxErr: number; meanErr: number; n: number };
  note: string;
}

function relStats(pairs: { a: number; b: number }[]): { maxErr: number; meanErr: number; n: number } {
  let maxE = 0, sum = 0, n = 0;
  const maxVal = Math.max(...pairs.map((p) => p.b), 1e-9);
  for (const { a, b } of pairs) {
    if (b < maxVal * 0.01) continue; // 忽略弱光区(绝对误差噪声)
    const e = Math.abs(a - b) / Math.max(b, maxVal * 0.01);
    maxE = Math.max(maxE, e);
    sum += e;
    n++;
  }
  return { maxErr: maxE * 100, meanErr: n ? (sum / n) * 100 : 0, n };
}

export async function runAccuracyTest(
  engine: BABYLON.Engine,
  pause: () => void,
  resume: () => void,
): Promise<AccuracyResult> {
  pause();
  try {
    return await runInner(engine);
  } finally {
    resume();
  }
}

async function runInner(engine: BABYLON.Engine): Promise<AccuracyResult> {
  const scene = new BABYLON.Scene(engine);
  const SIZE_W = engine.getRenderWidth();
  const SIZE_H = engine.getRenderHeight();
  const WALL_X = 10;

  // 测试灯: cos^3 配光, 解析式已知 I(g)=Imax*cos^3(g)
  const { web } = syntheticWeb('flood');
  const webs: PhotometricWeb[] = [web];
  const Imax = sampleWeb(web, 0, 0);
  const emitter: Emitter = {
    pos: V(0, 0, 0), axis: V(1, 0, 0), u: V(0, 1, 0), v: V(0, 0, 1),
    scale: 1, defId: 'test', defIdx: 0, r: 1, g: 1, b: 1,
    maxGamma: web.maxGamma, lightId: 't',
  };

  // 手算: E = Imax * cos^3(gamma) * cos(入射) / d^2
  const handCalc = (p: { x: number; y: number; z: number }): number => {
    const dx = p.x, dy = p.y, dz = p.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    const d = Math.sqrt(d2);
    const cosG = dx / d;
    if (cosG <= 0) return 0;
    return (Imax * Math.pow(cosG, 3) * (dx / d)) / d2;
  };

  const wallN = V(-1, 0, 0);
  const cpuCalc = (p: { x: number; y: number; z: number }): number =>
    illuminanceScalar(V(p.x, p.y, p.z), wallN, [emitter], webs);

  const pts: { x: number; y: number; z: number }[] = [];
  for (let iy = 0; iy < 32; iy++) {
    for (let iz = 0; iz < 32; iz++) {
      pts.push({
        x: WALL_X,
        y: 10 - ((iy + 0.5) / 32) * 20,
        z: -10 + ((iz + 0.5) / 32) * 20,
      });
    }
  }
  const cpuVsHand = relStats(pts.map((p) => ({ a: cpuCalc(p), b: handCalc(p) })));

  let gpuVsHand: AccuracyResult['gpuVsHand'] = null;
  let note = '';
  try {
    const gpu = new GpuLights(scene);
    const def = {
      id: 'test', name: 'test', kind: 'flood' as const, ratedLumens: web.lumensPerLamp,
      powerW: 0, iesText: '', emitters: 1, length: 0, web,
    };
    gpu.setDefs([def]);
    gpu.setEmitters([emitter]);

    const wall = BABYLON.MeshBuilder.CreatePlane('wall', { width: 20, height: 20 }, scene);
    wall.position.set(WALL_X, 0, 0);
    wall.rotation.y = Math.PI / 2; // 法线朝 -x (面向相机)
    const mat = createFacadeMaterial(scene, 'verifyMat');
    gpu.bindMaterial(mat);
    mat.setFloat('uMode', 2); // 照度编码输出
    mat.setInt('uCount', 1);
    mat.setFloats('uIdx', [0, ...new Array(47).fill(0)]);
    wall.material = mat;

    const cam = new BABYLON.FreeCamera('vcam', new BABYLON.Vector3(0, 0, 0), scene);
    cam.setTarget(new BABYLON.Vector3(10, 0, 0));
    cam.mode = BABYLON.Camera.ORTHOGRAPHIC_CAMERA;
    cam.orthoLeft = -10; cam.orthoRight = 10;
    cam.orthoTop = 10; cam.orthoBottom = -10;
    cam.minZ = 0.1; cam.maxZ = 100;
    scene.activeCamera = cam;

    // 等着色器异步编译完成: 反复渲染直到墙面真的画出来(中心像素不再是清屏色)
    const gl = engine._gl as WebGL2RenderingContext;
    const probe = new Uint8Array(4);
    let drawn = false;
    for (let i = 0; i < 60 && !drawn; i++) {
      scene.render();
      gl.readPixels(Math.floor(SIZE_W / 2), Math.floor(SIZE_H / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, probe);
      // 清屏色为 (51,51,77); 墙面照度编码后 R 通道为照度整数部分
      drawn = !(probe[0] === 51 && probe[1] === 51 && probe[2] === 77);
      if (!drawn) await new Promise((r) => setTimeout(r, 50));
    }
    if (!drawn) throw new Error('验证场景渲染超时');
    scene.render();

    // 同步读回画布像素 (默认帧缓冲, RGBA8)
    const buf = new Uint8Array(SIZE_W * SIZE_H * 4);
    gl.readPixels(0, 0, SIZE_W, SIZE_H, gl.RGBA, gl.UNSIGNED_BYTE, buf);

    const view = cam.getViewMatrix();
    const proj = cam.getProjectionMatrix();
    const zDepth = (WALL_X - cam.minZ) / (cam.maxZ - cam.minZ);
    const pairs: { a: number; b: number }[] = [];
    // readPixels 原点在左下; Unproject 的 y 原点在左上
    for (let iy = 0; iy < SIZE_H; iy += 6) {
      for (let ix = 0; ix < SIZE_W; ix += 6) {
        const o = (iy * SIZE_W + ix) * 4;
        const e = buf[o] + buf[o + 1] / 255; // 16bit 解码
        const world = BABYLON.Vector3.Unproject(
          new BABYLON.Vector3(ix + 0.5, SIZE_H - iy - 0.5, zDepth),
          SIZE_W, SIZE_H, BABYLON.Matrix.Identity(), view, proj);
        const p = { x: WALL_X, y: world.y, z: world.z };
        if (Math.abs(p.y) > 10 || Math.abs(p.z) > 10) continue;
        pairs.push({ a: e, b: handCalc(p) });
      }
    }
    gpuVsHand = relStats(pairs);
    gpu.dispose();
    note = 'GPU 画布读回(照度16bit编码)';
  } catch (err) {
    note = `GPU 读回失败, 仅 CPU 校验: ${String(err)}`;
  }
  scene.dispose();
  return { gpuVsHand, cpuVsHand, note };
}
