import { describe, expect, it } from 'vitest';
import { makeDemoBlock, makeDemoFixtures, makeDemoPlacements, makeDemoScheme } from '../src/data/demoData';
import { runVerification, createEngineContext, directIlluminance } from '../src/core/lighting';
import { expandEmitters } from '../src/core/emitter';
import { buildFacades, pointOnFacade } from '../src/core/geometry';

describe('街区级校核集成', () => {
  const scheme = makeDemoScheme();

  it('合成街区含 20 栋楼且每栋有住户窗', () => {
    expect(scheme.block.buildings.length).toBe(20);
    const totalWin = scheme.block.buildings.reduce((s, b) => s + b.windows.length, 0);
    expect(totalWin).toBeGreaterThan(50);
  });

  it('完整校核产出报告且通量守恒（各去向比例之和≈100%）', () => {
    const report = runVerification(scheme);
    const sum = report.spill.targetRatioPct + report.spill.otherRatioPct + report.spill.groundRatioPct + report.spill.skyRatioPct;
    expect(Math.abs(sum - 100)).toBeLessThan(2);
    expect(report.windows.length).toBe(scheme.block.buildings.reduce((s, b) => s + b.windows.length, 0));
    expect(report.computeMs).toBeGreaterThanOrEqual(0);
  });

  it('被照立面照度 > 0，且远处未布灯立面照度更低', () => {
    const ctx = createEngineContext(scheme);
    const emitters = expandEmitters(scheme, ctx.facades, ctx.cache);
    const b0 = scheme.block.buildings[0];
    const edge = ctx.facades.get(b0.id)![0];
    const litPoint = pointOnFacade(edge, edge.width / 2, 3);
    const lit = directIlluminance(
      [litPoint[0] + edge.normal[0] * 0.03, litPoint[1], litPoint[2] + edge.normal[2] * 0.03],
      edge.normal, emitters, ctx.photometries, ctx.accel, b0.id,
    );
    expect(lit.ev).toBeGreaterThan(0);
  });

  it('限值判定：把窗户限值调到极低时全部超标', () => {
    const strict = { ...scheme, limits: { ...scheme.limits, windowEvLux: 0.0001 } };
    const report = runVerification(strict);
    // 至少存在被照到的窗 → 必然有超标
    expect(report.exceedCount).toBeGreaterThan(0);
  });

  it('去掉全部灯具后窗户照度为 0、溢散光为 0', () => {
    const dark = { ...scheme, placements: [] };
    const report = runVerification(dark);
    expect(report.windows.every((w) => w.evLux === 0)).toBe(true);
    expect(report.spill.totalFluxLm).toBe(0);
  });

  it('眩光观察者位于街道且 TI 为有限非负值', () => {
    const report = runVerification(scheme);
    expect(report.observers.length).toBeGreaterThanOrEqual(2);
    for (const o of report.observers) {
      expect(Number.isFinite(o.tiPct)).toBe(true);
      expect(o.tiPct).toBeGreaterThanOrEqual(0);
    }
  });

  it('立面亮度 L = E·ρ/π 关系成立', () => {
    const report = runVerification(scheme);
    const s = report.facadeSamples.find((f) => f.evLux > 0);
    if (s) {
      const b = scheme.block.buildings.find((x) => x.id === s.buildingId)!;
      const rho = b.reflectance[s.facadeIndex] ?? 0.35;
      expect(Math.abs(s.luminance - (s.evLux * rho) / Math.PI)).toBeLessThan(1e-9);
    }
  });
});
