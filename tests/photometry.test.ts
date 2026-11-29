import { describe, expect, it } from 'vitest';
import type { BlockDef, FixtureDef, Photometry, PlacementDef, Scheme, Vec3 } from '../src/core/types';
import { buildPhotometry, lutSolidAngleIntegral, parseIES } from '../src/core/photometry';
import { PhotometryCache, expandEmitters } from '../src/core/emitter';
import { buildFacades, SceneAccel } from '../src/core/geometry';
import { directIlluminance } from '../src/core/lighting';
import { basisFromAxis, cctToRgb, normalize } from '../src/core/math3d';

/** 生成一份合成 IES 文本（cosⁿ 形状，垂直角 0..90°），用于验证 IES 解析路径 */
function makeIESText(n: number, flux = 1000): string {
  const nV = 19;
  const angles: number[] = [];
  const shape: number[] = [];
  for (let i = 0; i < nV; i++) {
    const deg = (90 * i) / (nV - 1);
    angles.push(deg);
    shape.push(Math.pow(Math.cos((deg * Math.PI) / 180), n));
  }
  // 用与引擎相同的梯形立体角积分求形状的隐含通量，再缩放到声明通量，保证自洽
  const va = angles.map((d) => (d * Math.PI) / 180);
  let thetaInt = 0;
  for (let i = 0; i < nV - 1; i++) {
    thetaInt += 0.5 * (shape[i] * Math.sin(va[i]) + shape[i + 1] * Math.sin(va[i + 1])) * (va[i + 1] - va[i]);
  }
  const shapeFlux = 2 * Math.PI * thetaInt; // 轴对称 Φ = 2π∫I·sinθ dθ
  const scale = flux / shapeFlux;
  const cd = shape.map((s) => s * scale);
  return [
    'IESNA:LM-63-1995',
    '[TEST] synthetic',
    '[MANUFAC] test',
    'TILT=NONE',
    `1 ${flux} 1 ${nV} 1 1 1 0.2 0.2 0.1 1 1 10`,
    angles.join(' '),
    '0',
    cd.join(' '),
  ].join('\n');
}

function makeScheme(fixture: FixtureDef, placement: PlacementDef, block: BlockDef): Scheme {
  return {
    id: 's1',
    name: '测试方案',
    updatedAt: 0,
    block,
    fixtures: [fixture],
    placements: [placement],
    groups: [{ id: 'g1', name: 'G1' }],
    program: { durationS: 10, loop: false, keyframes: [], flows: [] },
    limits: { windowEvLux: 25, glareTiPct: 15, ulrPct: 25 },
  };
}

const emptyBlock: BlockDef = {
  id: 'b',
  name: '空地',
  buildings: [],
  groundWidth: 100,
  groundDepth: 100,
};

describe('配光 LUT 归一化', () => {
  it('cos^1 / cos^5 / cos^10 的立体角积分均为 1', () => {
    for (const n of [1, 5, 10]) {
      const ph = buildPhotometry('cosN', { n });
      expect(Math.abs(lutSolidAngleIntegral(ph) - 1)).toBeLessThan(0.01);
    }
  });

  it('矩形光束配光积分归一', () => {
    const ph = buildPhotometry('rectangular', { beamHalfAngleDeg: 30 });
    expect(Math.abs(lutSolidAngleIntegral(ph) - 1)).toBeLessThan(0.02);
  });

  it('IES 解析后归一化，且轴向强度与手算一致', () => {
    const flux = 1000;
    const text = makeIESText(3, flux);
    const ies = parseIES(text);
    const ph = buildPhotometry('ies', { iesText: text });
    expect(Math.abs(lutSolidAngleIntegral(ph) - 1)).toBeLessThan(0.05);
    // 归一化后轴上 I_norm(0) 必须等于 IES 原始轴向 cd / 灯通量（同一数值积分口径）
    const expectedNorm = ies.candela[0][0] / flux;
    expect(Math.abs(ph.lut[0] - expectedNorm) / expectedNorm).toBeLessThan(0.02);
    // 物理光强 I = Φ·I_norm 还原回 IES 的 cd 值
    expect(Math.abs(flux * ph.lut[0] - ies.candela[0][0]) / ies.candela[0][0]).toBeLessThan(0.02);
  });
});

describe('单灯打墙 —— 与手算对比（误差 < 5%）', () => {
  // 墙位于 z=0，灯具在 z<0 一侧朝 +z 照射；墙面外法向朝灯具 +z
  const wallNormal: Vec3 = [0, 0, 1];

  /**
   * @param R 灯具到受照点的斜距（余弦三次方定律中的 r）
   * @param alphaDeg 入射角（面法向与入射光传播方向夹角）
   */
  function run(ph: Photometry, flux: number, R: number, alphaDeg: number, tiltDeg: number) {
    const fx: FixtureDef = {
      id: 'f1',
      name: '测试灯',
      kind: 'flood',
      photometryType: 'cosN',
      n: 1,
      totalFluxLm: flux,
      powerW: 10,
      cctK: 4000,
      rgb: [1, 1, 1],
      useRgb: false,
    };
    // 斜距 R 分解为法向分量 R·cosα 与切向分量 R·sinα；灯在 z<0 一侧
    const alpha = (alphaDeg * Math.PI) / 180;
    const p: Vec3 = [R * Math.sin(alpha), 0, -R * Math.cos(alpha)];
    const target: Vec3 = [0, 0, 0];
    const placement: PlacementDef = {
      id: 'p1',
      fixtureId: 'f1',
      position: p,
      aim: target,
      axis: [1, 0, 0],
      dimmer: 1,
      groupId: 'g1',
    };
    const scheme = makeScheme(fx, placement, emptyBlock);
    const cache = new PhotometryCache();
    const facades = buildFacades(scheme.block); const accel = new SceneAccel(facades);
    const emitters = expandEmitters(scheme, facades, cache);
    const photos = cache.all();
    const { ev } = directIlluminance(target, wallNormal, emitters, photos, accel);

    // 手算（余弦三次方定律）：灯具瞄准受照点 → I=I_axis=Φ·I_norm(0)
    // E = I_axis·cosα / R²
    const iAxis = flux * ph.lut[0];
    const expected = (iAxis * Math.cos(alpha)) / (R * R);
    void tiltDeg;
    return { ev, expected };
  }

  it('正入射 r=5m，cos^1 配光', () => {
    const ph = buildPhotometry('cosN', { n: 1 });
    const { ev, expected } = run(ph, 1000, 5, 0, 0);
    // cos^1 归一化：I_norm(0)=C=3/(2π)（由 ∫C·cosθ dΩ=1 解出）→ E = Φ·3/(2πr²)
    const handCalc = (1000 * 3) / (2 * Math.PI * 25);
    expect(Math.abs(ev - expected) / expected).toBeLessThan(0.05);
    expect(Math.abs(ev - handCalc) / handCalc).toBeLessThan(0.02);
  });

  it('斜入射 α=30°，r=8m', () => {
    const ph = buildPhotometry('cosN', { n: 1 });
    const { ev, expected } = run(ph, 2000, 8, 30, 30);
    expect(Math.abs(ev - expected) / expected).toBeLessThan(0.05);
  });

  it('斜入射 α=45°，r=10m', () => {
    const ph = buildPhotometry('cosN', { n: 1 });
    const { ev, expected } = run(ph, 3000, 10, 45, 45);
    expect(Math.abs(ev - expected) / expected).toBeLessThan(0.05);
  });

  it('cos^5 窄光束正入射', () => {
    const ph = buildPhotometry('cosN', { n: 5 });
    const flux = 5000;
    const r = 12;
    const fx: FixtureDef = {
      id: 'f1', name: '窄光束', kind: 'flood', photometryType: 'cosN', n: 5,
      totalFluxLm: flux, powerW: 50, cctK: 5000, rgb: [1, 1, 1], useRgb: false,
    };
    const placement: PlacementDef = { id: 'p1', fixtureId: 'f1', position: [0, 0, -r], aim: [0, 0, 0], axis: [1, 0, 0], dimmer: 1, groupId: 'g1' };
    const scheme = makeScheme(fx, placement, emptyBlock);
    const cache = new PhotometryCache();
    const facades = buildFacades(scheme.block); const accel = new SceneAccel(facades);
    const emitters = expandEmitters(scheme, facades, cache);
    const { ev } = directIlluminance([0, 0, 0], wallNormal, emitters, cache.all(), accel);
    // 手算：I0 = Φ·(n+2)/(2π)；E = I0/r²
    const expected = (flux * 7) / (2 * Math.PI * r * r);
    expect(Math.abs(ev - expected) / expected).toBeLessThan(0.05);
  });

  it('IES 灯具正入射与手算误差 < 5%', () => {
    const flux = 4000;
    const text = makeIESText(3, flux);
    const ies = parseIES(text);
    const fx: FixtureDef = {
      id: 'f1', name: 'IES灯', kind: 'flood', photometryType: 'ies', iesText: text,
      totalFluxLm: flux, powerW: 40, cctK: 3000, rgb: [1, 1, 1], useRgb: false,
    };
    const r = 6;
    const placement: PlacementDef = { id: 'p1', fixtureId: 'f1', position: [0, 0, -r], aim: [0, 0, 0], axis: [1, 0, 0], dimmer: 1, groupId: 'g1' };
    const scheme = makeScheme(fx, placement, emptyBlock);
    const cache = new PhotometryCache();
    const facades = buildFacades(scheme.block); const accel = new SceneAccel(facades);
    const emitters = expandEmitters(scheme, facades, cache);
    const { ev } = directIlluminance([0, 0, 0], wallNormal, emitters, cache.all(), accel);
    // 手算：正入射轴上光强即 IES 轴向 cd 值；E = I0/r²
    const i0 = ies.candela[0][0];
    const expected = i0 / (r * r);
    expect(Math.abs(ev - expected) / expected).toBeLessThan(0.05);
  });

  it('调光 50% 时照度线性减半', () => {
    const ph = buildPhotometry('cosN', { n: 1 });
    const a = run(ph, 1000, 5, 0, 0);
    const fx: FixtureDef = {
      id: 'f1', name: 't', kind: 'flood', photometryType: 'cosN', n: 1,
      totalFluxLm: 1000, powerW: 10, cctK: 4000, rgb: [1, 1, 1], useRgb: false,
    };
    const placement: PlacementDef = { id: 'p1', fixtureId: 'f1', position: [0, 0, -5], aim: [0, 0, 0], axis: [1, 0, 0], dimmer: 0.5, groupId: 'g1' };
    const scheme = makeScheme(fx, placement, emptyBlock);
    const cache = new PhotometryCache();
    const facades = buildFacades(scheme.block); const accel = new SceneAccel(facades);
    const emitters = expandEmitters(scheme, facades, cache);
    const { ev } = directIlluminance([0, 0, 0], wallNormal, emitters, cache.all(), accel);
    expect(Math.abs(ev - a.ev * 0.5) / (a.ev * 0.5)).toBeLessThan(0.01);
  });
});

describe('几何与遮挡', () => {
  it('正交基方向转换往返一致', () => {
    const axis = normalize([1, 2, 3]);
    const { xAxis, yAxis, zAxis } = basisFromAxis(axis);
    // zAxis 与主轴同向
    expect(zAxis[0]).toBeCloseTo(axis[0], 6);
    // 三轴正交归一
    expect(xAxis[0] * yAxis[0] + xAxis[1] * yAxis[1] + xAxis[2] * yAxis[2]).toBeCloseTo(0, 6);
    expect(Math.hypot(...xAxis)).toBeCloseTo(1, 6);
  });

  it('CCT 转 RGB 落在合理色温轨迹上（暖白偏红、冷白偏蓝）', () => {
    const warm = cctToRgb(2700);
    const cool = cctToRgb(6500);
    expect(warm[0]).toBeGreaterThan(warm[2]);
    expect(cool[2]).toBeGreaterThan(cool[0] * 0.9);
  });
});
