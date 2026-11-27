// 光污染校核引擎：窗户垂直照度 / 溢散光比例 / 眩光指数
import type {
  AnalysisReport,
  BuildingDef,
  LuminaireDef,
  PhotometricData,
  PlacementDef,
  Scheme,
  SpillResult,
  Vec3,
  WindowResult,
} from "./types";
import { DEFAULT_LIMITS } from "./types";
import { add, deg2rad, dist, normalize, scale, sub } from "./math3d";
import {
  buildFrame,
  cctToRgb,
  directIlluminance,
  intensityAt,
  Photometry,
  type RuntimeLuminaire,
} from "./photometry";
import { facadeGeoms, OcclusionWorld, windowCenter } from "./geometry";

export interface EngineContext {
  scheme: Scheme;
  luminaireDefs: Map<string, LuminaireDef>;
  photometries: Map<string, PhotometricData>;
  occlusion: OcclusionWorld;
  runtime: RuntimeLuminaire[];
}

export function buildContext(
  scheme: Scheme,
  luminaireDefs: LuminaireDef[],
  photometries: PhotometricData[]
): EngineContext {
  const defMap = new Map(luminaireDefs.map((d) => [d.id, d]));
  const phoMap = new Map(photometries.map((p) => [p.id, p]));
  const occlusion = new OcclusionWorld(scheme.street.buildings);
  const runtime: RuntimeLuminaire[] = [];
  for (const p of scheme.placements) {
    const def = defMap.get(p.luminaireId);
    if (!def) continue;
    const pho = phoMap.get(def.photometricId);
    if (!pho) continue;
    const photometry = new Photometry(pho);
    runtime.push({
      placement: p,
      frame: buildFrame(p),
      photometry,
      fluxScale: (def.luminousFlux / pho.referenceFlux) * (p.dimmer ?? 1),
      sourceArea: def.sourceArea,
    });
  }
  return { scheme, luminaireDefs: defMap, photometries: phoMap, occlusion, runtime };
}

/** 灯具发光颜色（线性 RGB），动态节目在 t 时刻覆盖 */
export function luminaireColor(
  def: LuminaireDef,
  override?: { rgb: [number, number, number] | null; cct?: number }
): [number, number, number] {
  if (override?.rgb) return override.rgb;
  if (def.rgb) return def.rgb;
  return cctToRgb(override?.cct ?? def.cct);
}

// ---------------- 窗户垂直照度 ----------------

export function computeWindowIlluminance(ctx: EngineContext): WindowResult[] {
  const limit = ctx.scheme.limits.windowVerticalLux ?? DEFAULT_LIMITS.windowVerticalLux;
  const results: WindowResult[] = [];
  for (const b of ctx.scheme.street.buildings) {
    const geoms = facadeGeoms(b);
    geoms.forEach((g, fi) => {
      for (const w of g.def.windows) {
        const center = windowCenter(b, g, w);
        // 测点外移 5cm 到窗外侧（灯所在一侧）
        const point = add(center, scale(g.normal, 0.05));
        // 接收面法线：指向建筑内部，与窗外入射光同向（外法线取反）
        const receiveNormal = scale(g.normal, -1);
        let lux = 0;
        for (const rt of ctx.runtime) {
          const d = sub(point, rt.frame.position);
          const r = dist(point, rt.frame.position);
          if (r < 0.05) continue;
          const dir = scale(d, 1 / r);
          // 被其它建筑遮挡则无直射贡献
          if (ctx.occlusion.blocked(rt.frame.position, dir, r - 0.03, rt.placement.hostBuildingId)) continue;
          lux += directIlluminance(rt, point, receiveNormal).lux;
        }
        results.push({
          windowId: w.id,
          buildingId: b.id,
          facadeIndex: fi,
          center,
          normal: g.normal,
          lux,
          limit,
          pass: lux <= limit,
        });
      }
    });
  }
  return results;
}

// ---------------- 溢散光：球面方向采样积分 ----------------

export interface SpillOptions {
  samples?: number;
  traceDistance?: number;
}

/**
 * 对每盏灯在单位球上做 Fibonacci 等立体角采样，
 * 沿方向追踪并分类：目标立面 / 邻楼 / 天空 / 地面。
 * 通量按 Φ = Σ I(ωᵢ)·(4π/N) 求和（每个样本等立体角）。
 */
export function computeSpill(
  ctx: EngineContext,
  opts: SpillOptions = {}
): SpillResult {
  const N = opts.samples ?? 1024;
  const traceDistance = opts.traceDistance ?? 200;
  const solidAngle = (4 * Math.PI) / N;
  const golden = Math.PI * (3 - Math.sqrt(5));

  let targetFlux = 0, skyFlux = 0, otherFlux = 0, groundFlux = 0, totalFlux = 0;

  for (const rt of ctx.runtime) {
    const hostId = rt.placement.hostBuildingId;
    for (let k = 0; k < N; k++) {
      // Fibonacci 全球均匀方向。yLocal：+1 = 本地 +Y（天顶方向），-1 = 本地 -Y（nadir）
      const yLocal = 1 - (2 * (k + 0.5)) / N;
      const r = Math.sqrt(Math.max(0, 1 - yLocal * yLocal));
      const theta = golden * k;
      const local = { x: r * Math.cos(theta), y: yLocal, z: r * Math.sin(theta) };
      // 本地→世界：world = axisX·lx + axisY·ly + axisZ·lz
      const f = rt.frame;
      const dir = normalize({
        x: f.axisX.x * local.x + f.axisY.x * local.y + f.axisZ.x * local.z,
        y: f.axisX.y * local.x + f.axisY.y * local.y + f.axisZ.y * local.z,
        z: f.axisX.z * local.x + f.axisY.z * local.y + f.axisZ.z * local.z,
      });
      const cd = intensityAt(rt, dir);
      if (cd <= 1e-9) continue;
      const flux = cd * solidAngle;
      totalFlux += flux;

      if (dir.y > 0.02) {
        skyFlux += flux;
        continue;
      }
      const hitId = ctx.occlusion.trace(rt.frame.position, dir, traceDistance);
      if (hitId === null) {
        // 未命中建筑：朝下且打到地平面 → 地面，否则天空
        if (dir.y < -0.02 && ctx.occlusion.groundHitT(rt.frame.position, dir, traceDistance) !== null) {
          groundFlux += flux;
        } else {
          skyFlux += flux;
        }
      } else if (hitId === hostId) {
        targetFlux += flux;
      } else {
        otherFlux += flux;
      }
    }
  }

  const safe = totalFlux > 0 ? totalFlux : 1;
  return {
    targetFlux,
    skyFlux,
    otherBuildingFlux: otherFlux,
    groundFlux,
    totalFlux,
    skyRatio: skyFlux / safe,
    otherBuildingRatio: otherFlux / safe,
    spillRatio: (skyFlux + otherFlux) / safe,
    targetRatio: targetFlux / safe,
  };
}

// ---------------- 眩光：简化 UGR ----------------

/**
 * 统一眩光值（CIE 117 简化实现）
 * UGR = 8·lg[ 0.25/Lb · Σ Ls²·ω / p² ]
 * 位置指数按 Guth 表近似 p ≈ exp(0.028γ)，γ 为视线与光源方向夹角（度）
 */
export function computeGlare(
  ctx: EngineContext,
  observers: { id: string; position: Vec3; viewDir: Vec3 }[]
) {
  const lb = estimateBackgroundLuminance(ctx);
  return observers.map((ob) => {
    let sum = 0;
    let worst: string | null = null;
    let worstTerm = -1;
    const view = normalize(ob.viewDir);
    for (const rt of ctx.runtime) {
      const d = sub(rt.frame.position, ob.position);
      const r = Math.hypot(d.x, d.y, d.z);
      if (r < 1) continue;
      const dir = scale(d, 1 / r);
      // 背后或被遮挡的灯不计
      const cv = view.x * dir.x + view.y * dir.y + view.z * dir.z;
      if (cv <= 0.05) continue;
      if (ctx.occlusion.blocked(ob.position, dir, r - 0.05, null)) continue;
      const gamma = (Math.acos(Math.min(1, cv)) * 180) / Math.PI;
      if (gamma > 80) continue;
      const cd = intensityAt(rt, dir);
      if (cd <= 0) continue;
      const ls = cd / rt.sourceArea;                 // 光源亮度 cd/m²
      const omega = rt.sourceArea / (r * r);          // 立体角
      const p = Math.exp(0.028 * gamma);              // Guth 位置指数近似
      const term = (ls * ls * omega) / (p * p);
      sum += term;
      if (term > worstTerm) { worstTerm = term; worst = rt.placement.id; }
    }
    const index = sum > 0 ? 8 * Math.log10((0.25 / lb) * sum) : 0;
    return { observer: ob.position, index: Math.max(0, index), worstLuminaireId: worst };
  });
}

/** 背景亮度 Lb：立面平均照度 × 平均反射率 / π，叠加夜间环境底亮 */
function estimateBackgroundLuminance(ctx: EngineContext): number {
  const pts: { p: Vec3; n: Vec3; rho: number }[] = [];
  for (const b of ctx.scheme.street.buildings) {
    const geoms = facadeGeoms(b);
    for (const g of geoms) {
      for (let j = 1; j <= 3; j++) {
        for (let i = 1; i <= 4; i++) {
          const u = i / 5;
          const y = (j / 4) * g.height;
          const surf = add(add(g.start, scale(g.tangent, u * g.length)), { x: 0, y, z: 0 });
          pts.push({
            p: add(surf, scale(g.normal, 0.05)), // 外移到灯侧
            n: scale(g.normal, -1),              // 接收法线朝内
            rho: g.def.reflectance,
          });
        }
      }
    }
  }
  let acc = 0;
  for (const s of pts) {
    const point = add(s.p, scale(s.n, 0.05));
    let lux = 0;
    for (const rt of ctx.runtime) {
      const d = sub(point, rt.frame.position);
      const r = Math.hypot(d.x, d.y, d.z);
      if (r < 0.05) continue;
      const dir = scale(d, 1 / r);
      if (ctx.occlusion.blocked(rt.frame.position, dir, r - 0.03, rt.placement.hostBuildingId)) continue;
      lux += directIlluminance(rt, point, s.n).lux;
    }
    acc += (lux * s.rho) / Math.PI;
  }
  const ambient = 0.3; // 夜间环境底亮 cd/m²
  return ambient + (pts.length ? acc / pts.length : 0);
}

// ---------------- 完整报告 ----------------

export function runAnalysis(
  scheme: Scheme,
  luminaireDefs: LuminaireDef[],
  photometries: PhotometricData[],
  opts: SpillOptions = {}
): AnalysisReport {
  const t0 = performance.now();
  const ctx = buildContext(scheme, luminaireDefs, photometries);
  const windows = computeWindowIlluminance(ctx);
  const spill = computeSpill(ctx, opts);
  const glare = computeGlare(ctx, defaultObservers(scheme.street.buildings));
  const totalFlux = scheme.placements.reduce((sum, p) => {
    const def = ctx.luminaireDefs.get(p.luminaireId);
    return sum + (def ? def.luminousFlux * (p.dimmer ?? 1) : 0);
  }, 0);
  const totalPower = scheme.placements.reduce((sum, p) => {
    const def = ctx.luminaireDefs.get(p.luminaireId);
    return sum + (def ? def.power * (p.dimmer ?? 1) : 0);
  }, 0);
  const windowPass = windows.every((w) => w.pass);
  const spillPass = spill.spillRatio <= scheme.limits.maxSpillRatio;
  const glarePass = glare.every((g) => g.index <= scheme.limits.maxGlare);
  return {
    id: `rpt-${scheme.id}-${Math.round(t0)}`,
    schemeId: scheme.id,
    createdAt: Math.round(t0),
    windows,
    spill,
    glare,
    totalFlux,
    totalPower,
    windowPass,
    spillPass,
    glarePass,
    pass: windowPass && spillPass && glarePass,
    elapsedMs: performance.now() - t0,
  };
}

function defaultObservers(buildings: BuildingDef[]) {
  // 街道中点 1.5m 高，朝街道两端各一个视点
  if (buildings.length === 0) return [];
  const xs = buildings.flatMap((b) => b.footprint.map((p) => p.x));
  const zs = buildings.flatMap((b) => b.footprint.map((p) => p.z));
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cz = (Math.min(...zs) + Math.max(...zs)) / 2;
  const pos: Vec3 = { x: cx, y: 1.5, z: cz };
  return [
    { id: "obs-street-x", position: pos, viewDir: { x: 1, y: 0, z: 0 } },
    { id: "obs-street-z", position: pos, viewDir: { x: 0, y: 0, z: 1 } },
  ];
}
