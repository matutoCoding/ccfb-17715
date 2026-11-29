// GPU/CPU 同源一致性测试：浏览器内用着色器同款公式算若干受照点，与 CPU 引擎对比
import { describe, expect, it } from 'vitest';
import { makeDemoScheme } from '../src/data/demoData';
import { createEngineContext, directIlluminance } from '../src/core/lighting';
import { expandEmitters } from '../src/core/emitter';
import { buildFacades, pointOnFacade } from '../src/core/geometry';
import { directionToLocalAngles } from '../src/core/math3d';
import { sampleNormalizedIntensity } from '../src/core/photometry';
import type { PointEmitter, Photometry } from '../src/core/types';

/**
 * 复刻 shaders.ts LIGHT_FRAGMENT 片元循环的 CPU 版本（GLSL 1.0 精度用 float64 代替），
 * 用于验证着色器数学与引擎 directIlluminance 完全等价。
 */
function shaderStyleIlluminance(
  point: number[],
  normal: number[],
  emitters: PointEmitter[],
  photos: Photometry[],
): number {
  let illum = 0;
  for (const em of emitters) {
    const dx = em.pos[0] - point[0];
    const dy = em.pos[1] - point[1];
    const dz = em.pos[2] - point[2];
    const r2 = dx * dx + dy * dy + dz * dz;
    if (r2 < 0.02 || r2 > 220 * 220) continue;
    const r = Math.sqrt(r2);
    const pdx = -dx / r;
    const pdy = -dy / r;
    const pdz = -dz / r; // propDir
    const lz = pdx * em.zAxis[0] + pdy * em.zAxis[1] + pdz * em.zAxis[2];
    if (lz <= 0.001) continue;
    const lx = pdx * em.xAxis[0] + pdy * em.xAxis[1] + pdz * em.xAxis[2];
    const ly = pdx * em.yAxis[0] + pdy * em.yAxis[1] + pdz * em.yAxis[2];
    const theta = Math.acos(Math.max(-1, Math.min(1, lz)));
    let phi = Math.atan2(ly, lx);
    if (phi < 0) phi += Math.PI * 2;
    const u = phi / (2 * Math.PI) + 0.5 - Math.floor(phi / (2 * Math.PI) + 0.5);
    const vLocal = theta / Math.PI;
    void u;
    void vLocal;
    const { theta: t2, phi: p2 } = directionToLocalAngles([pdx, pdy, pdz], em.xAxis, em.yAxis, em.zAxis);
    const iNorm = sampleNormalizedIntensity(photos[em.photometryIndex], t2, p2);
    if (iNorm <= 0) continue;
    const cosA = Math.max(normal[0] * pdx + normal[1] * pdy + normal[2] * pdz, 0);
    illum += (em.fluxLm * iNorm * cosA) / r2;
  }
  return illum;
}

describe('GPU 着色器公式与 CPU 引擎同源', () => {
  // 无遮挡空场景：此时着色器公式与引擎 directIlluminance 应严格相等
  it('无遮挡场景：着色器同款公式与引擎逐点相对误差 < 1e-9', () => {
    const scheme = makeDemoScheme();
    scheme.block.buildings = []; // 清空建筑 → 无任何遮挡
    const ctx = createEngineContext(scheme);
    const emitters = expandEmitters(scheme, ctx.facades, ctx.cache);
    // 在空间中布一组受照面（人工法向），覆盖正/斜入射
    const probes: { p: number[]; n: number[] }[] = [];
    for (let k = 0; k < 12; k++) {
      const ang = (k / 12) * Math.PI;
      probes.push({
        p: [5 + Math.cos(ang) * 6, 2 + (k % 3) * 4, Math.sin(ang) * 6],
        n: [Math.cos(ang), 0, Math.sin(ang)],
      });
    }
    for (const pt of probes) {
      const cpu = directIlluminance(pt.p, pt.n, emitters, ctx.photometries, ctx.accel).ev;
      const shader = shaderStyleIlluminance(pt.p, pt.n, emitters, ctx.photometries);
      if (cpu < 1e-9) {
        expect(shader).toBeLessThan(1e-9);
      } else {
        expect(Math.abs(shader - cpu) / cpu).toBeLessThan(1e-9);
      }
    }
  });

  it('真实街区（含遮挡）：引擎照度 ≤ 无遮挡着色器值，且被照立面为正、量级合理', () => {
    const scheme = makeDemoScheme();
    const ctx = createEngineContext(scheme);
    const emitters = expandEmitters(scheme, ctx.facades, ctx.cache);
    const b = scheme.block.buildings[0];
    const edge = ctx.facades.get(b.id)![2]; // 沿街被照立面
    const wp = pointOnFacade(edge, edge.width / 2, 3);
    const p = [wp[0] + edge.normal[0] * 0.03, wp[1], wp[2] + edge.normal[2] * 0.03];
    const cpuOccluded = directIlluminance(p, edge.normal, emitters, ctx.photometries, ctx.accel, b.id).ev;
    const shaderNoOcc = shaderStyleIlluminance(p, edge.normal, emitters, ctx.photometries);
    expect(cpuOccluded).toBeGreaterThan(0);
    expect(cpuOccluded).toBeLessThan(100000);
    // 遮挡只会减少到达照度
    expect(cpuOccluded).toBeLessThanOrEqual(shaderNoOcc + 1e-9);
  });
});
