// 光照校核引擎：余弦三次方定律 E = I·cosα/r²，遮挡、窗户照度、溢散光、眩光 TI
import type {
  BlockDef,
  FacadeSample,
  GlareObserver,
  Photometry,
  PointEmitter,
  Scheme,
  SpillResult,
  VerificationReport,
  WindowResult,
} from './types';
import { DEFAULT_REFLECTANCE } from './types';
import { buildFacades, FacadeEdge, pointOnFacade, SceneAccel } from './geometry';
import { directionToLocalAngles, dot, normalize, sub } from './math3d';
import { sampleNormalizedIntensity } from './photometry';
import { PhotometryCache, expandEmitters } from './emitter';

/**
 * 单点垂直照度（lx）。
 * E = Σ I(θ,φ)·cosα / r²，I = Φ·lut，cosα 为受照面法向与入射方向夹角。
 * 返回总照度与逐灯具贡献（用于追溯主要贡献源）。
 */
export function directIlluminance(
  point: ArrayLike<number>,
  normal: ArrayLike<number>,
  emitters: PointEmitter[],
  photometries: Photometry[],
  accel: SceneAccel,
  excludeBuildingId?: string,
): { ev: number; contributions: Map<string, number> } {
  let ev = 0;
  const contributions = new Map<string, number>();
  for (const em of emitters) {
    if (em.fluxLm <= 0) continue;
    const dx = em.pos[0] - point[0];
    const dy = em.pos[1] - point[1];
    const dz = em.pos[2] - point[2];
    const r2 = dx * dx + dy * dy + dz * dz;
    if (r2 < 1e-6) continue;
    const r = Math.sqrt(r2);
    // u = 受照点指向发光体；入射光传播方向（发光体→受照点）= -u
    const ux = dx / r;
    const uy = dy / r;
    const uz = dz / r;
    // 入射角余弦：面法向与入射光方向(-u)的夹角 → cosα = -u·n
    const cosAlpha = -(ux * normal[0] + uy * normal[1] + uz * normal[2]);
    if (cosAlpha <= 0) continue;
    if (accel.occluded([point[0], point[1], point[2]], em.pos, excludeBuildingId)) continue;
    // 配光按光传播方向在灯具局部系采样
    const { theta, phi } = directionToLocalAngles([-ux, -uy, -uz], em.xAxis, em.yAxis, em.zAxis);
    const iNorm = sampleNormalizedIntensity(photometries[em.photometryIndex], theta, phi);
    const candela = em.fluxLm * iNorm;
    const dEv = (candela * cosAlpha) / r2;
    ev += dEv;
    contributions.set(em.placementId, (contributions.get(em.placementId) ?? 0) + dEv);
  }
  return { ev, contributions };
}

/** 窗户逐扇校核：垂直照度 + 限值判定 + 主要贡献灯具 */
export function evaluateWindows(
  scheme: Scheme,
  facades: Map<string, FacadeEdge[]>,
  accel: SceneAccel,
  emitters: PointEmitter[],
  photometries: Photometry[],
): WindowResult[] {
  const out: WindowResult[] = [];
  const placementMap = new Map(scheme.placements.map((p) => [p.id, p]));
  for (const b of scheme.block.buildings) {
    const edges = facades.get(b.id)!;
    for (const w of b.windows) {
      const e = edges[w.facadeIndex];
      const p = pointOnFacade(e, w.u, w.v);
      // 窗面取墙外一点，避免自遮挡数值问题；本建筑不参与遮挡
      const surface: [number, number, number] = [
        p[0] + e.normal[0] * 0.03,
        p[1],
        p[2] + e.normal[2] * 0.03,
      ];
      const { ev, contributions } = directIlluminance(surface, e.normal, emitters, photometries, accel, b.id);
      let topContributor: string | null = null;
      let topValue = 0;
      for (const [pid, val] of contributions) {
        if (val > topValue) {
          topValue = val;
          topContributor = placementMap.get(pid)?.id ?? null;
        }
      }
      out.push({
        windowId: w.id,
        buildingId: b.id,
        facadeIndex: w.facadeIndex,
        evLux: ev,
        exceed: ev > scheme.limits.windowEvLux,
        topContributor,
      });
    }
  }
  return out;
}

/** 立面亮度采样网格（每立面 8 列 × 每 3 层 1 行，至少 6 行） */
export function sampleFacades(
  scheme: Scheme,
  facades: Map<string, FacadeEdge[]>,
  accel: SceneAccel,
  emitters: PointEmitter[],
  photometries: Photometry[],
): FacadeSample[] {
  const out: FacadeSample[] = [];
  for (const b of scheme.block.buildings) {
    const edges = facades.get(b.id)!;
    const rho = (fi: number): number => b.reflectance[fi] ?? DEFAULT_REFLECTANCE[b.materials[fi] ?? 'paint'];
    for (const e of edges) {
      const cols = 8;
      const rows = Math.max(6, Math.ceil(b.floors / 3) * 2);
      for (let i = 0; i < cols; i++) {
        const u = (e.width * (i + 0.5)) / cols;
        for (let j = 0; j < rows; j++) {
          const y = (e.height * (j + 0.5)) / rows;
          const p = pointOnFacade(e, u, y);
          const surface: [number, number, number] = [p[0] + e.normal[0] * 0.03, p[1], p[2] + e.normal[2] * 0.03];
          const { ev } = directIlluminance(surface, e.normal, emitters, photometries, accel, b.id);
          out.push({
            buildingId: b.id,
            facadeIndex: e.index,
            u,
            v: y,
            pos: surface,
            normal: e.normal,
            evLux: ev,
            luminance: (ev * rho(e.index)) / Math.PI,
          });
        }
      }
    }
  }
  return out;
}

/**
 * 溢散光：两种口径互证。
 * A 能量平衡法（发射通量守恒）：对每个发光体按立体角网格追迹，
 *   光线落到目标建筑/其它建筑/地面/逃逸(天空)，统计通量。
 * B 直接积分法：上半球方向直接出射的通量 → ULR。
 */
export function computeSpill(
  scheme: Scheme,
  accel: SceneAccel,
  emitters: PointEmitter[],
  photometries: Photometry[],
): SpillResult {
  const targetBuildingIds = new Set<string>();
  for (const p of scheme.placements) {
    if (p.array) targetBuildingIds.add(p.array.buildingId);
  }
  // 手动摆放的灯具：以瞄准点所在建筑为目标
  for (const p of scheme.placements) {
    if (!p.array) {
      const hit = accel.trace(p.position, normalize(sub(p.aim, p.position)));
      if (hit?.buildingId) targetBuildingIds.add(hit.buildingId);
    }
  }

  let total = 0;
  let target = 0;
  let other = 0;
  let ground = 0;
  let sky = 0;
  let upward = 0;

  // Fibonacci 全球采样；每个发光体 N 条光线。
  // 守恒做法：先累加该发光体所有光线的加权通量 W，再按 flux/W 缩放，
  // 这样即使部分方向 iNorm=0（有限束角），各去向之和仍严格等于发射通量。
  const N = 96;
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (const em of emitters) {
    if (em.fluxLm <= 0) continue;
    total += em.fluxLm;
    const ph = photometries[em.photometryIndex];
    let weightSum = 0;
    const rays: { dir: [number, number, number]; w: number; up: boolean }[] = [];
    for (let k = 0; k < N; k++) {
      const z = 1 - (2 * (k + 0.5)) / N;
      const thetaLocal = Math.acos(Math.max(-1, Math.min(1, z)));
      const phiLocal = golden * k;
      const iNorm = sampleNormalizedIntensity(ph, thetaLocal, phiLocal);
      if (iNorm <= 0) continue;
      const st = Math.sin(thetaLocal);
      const lx = st * Math.cos(phiLocal);
      const ly = st * Math.sin(phiLocal);
      const lz = Math.cos(thetaLocal);
      const wx = em.xAxis[0] * lx + em.yAxis[0] * ly + em.zAxis[0] * lz;
      const wy = em.xAxis[1] * lx + em.yAxis[1] * ly + em.zAxis[1] * lz;
      const wz = em.xAxis[2] * lx + em.yAxis[2] * ly + em.zAxis[2] * lz;
      const w = iNorm * ((4 * Math.PI) / N);
      weightSum += w;
      rays.push({ dir: [wx, wy, wz], w, up: wy > 0 });
    }
    if (weightSum <= 0) continue;
    const conv = em.fluxLm / weightSum; // 加权通量 → 真实通量
    for (const ray of rays) {
      const fluxRay = ray.w * conv;
      if (ray.up) upward += fluxRay;
      const hit = accel.trace(em.pos, ray.dir);
      if (!hit) {
        sky += fluxRay;
      } else if (hit.buildingId === null) {
        ground += fluxRay;
      } else if (targetBuildingIds.has(hit.buildingId)) {
        target += fluxRay;
      } else {
        other += fluxRay;
      }
    }
  }

  const pct = (x: number): number => (total > 0 ? (100 * x) / total : 0);
  return {
    totalFluxLm: total,
    targetFluxLm: target,
    otherBuildingFluxLm: other,
    groundFluxLm: ground,
    skyFluxLm: sky,
    upwardFluxLm: upward,
    ulrPct: pct(upward),
    skyRatioPct: pct(sky),
    otherRatioPct: pct(other),
    targetRatioPct: pct(target),
    groundRatioPct: pct(ground),
  };
}

/**
 * 眩光阈值增量 TI（CIE 140 / GB 50034 简化式）：
 * L_v = 10·Σ E_glare,i / θ_i²  (cd/m², θ 为视线与光源方向夹角, 1.5°..60°)
 * TI% = 65·L_v / 0.4^0.8（道路适应亮度 0.4 cd/m² 假设）
 */
export function evaluateGlare(
  scheme: Scheme,
  block: BlockDef,
  accel: SceneAccel,
  emitters: PointEmitter[],
  photometries: Photometry[],
): GlareObserver[] {
  // 街道视点：街区中线两侧人行道，高 1.5m，沿街区长边观望
  const observers: GlareObserver[] = [];
  const w = block.groundWidth;
  const d = block.groundDepth;
  const alongX = w >= d;
  const defs: { id: string; pos: [number, number, number]; viewDir: [number, number, number] }[] = [
    {
      id: '街道视点-东',
      pos: alongX ? [w * 0.15, 1.5, d * 0.5] : [w * 0.5, 1.5, d * 0.15],
      viewDir: alongX ? [1, 0, 0] : [0, 0, 1],
    },
    {
      id: '街道视点-西',
      pos: alongX ? [w * 0.85, 1.5, d * 0.5] : [w * 0.5, 1.5, d * 0.85],
      viewDir: alongX ? [-1, 0, 0] : [0, 0, -1],
    },
  ];
  for (const obs of defs) {
    let veilLv = 0;
    let worst: string | null = null;
    let worstVal = 0;
    for (const em of emitters) {
      if (em.fluxLm <= 0) continue;
      const toLight = sub(em.pos, obs.pos);
      const r = Math.hypot(toLight[0], toLight[1], toLight[2]);
      if (r < 0.5) continue;
      const dir = normalize(toLight);
      const cosTheta = dot(dir, obs.viewDir);
      const thetaRad = Math.acos(Math.max(-1, Math.min(1, cosTheta)));
      const thetaDeg = (thetaRad * 180) / Math.PI;
      if (thetaDeg < 1.5 || thetaDeg > 60) continue;
      // 光源在观察者方向的发光强度：传播方向为发光体→观察者
      const propDir = normalize(sub(em.pos, obs.pos));
      const ang = directionToLocalAngles(propDir, em.xAxis, em.yAxis, em.zAxis);
      const iNorm = sampleNormalizedIntensity(photometries[em.photometryIndex], ang.theta, ang.phi);
      if (iNorm <= 0) continue;
      if (accel.occluded(obs.pos, em.pos)) continue;
      // 观察者眼睛处的照度（光源法向近似按视线方向投影）
      const eEye = (em.fluxLm * iNorm) / (r * r);
      const theta2 = thetaDeg * thetaDeg;
      const term = (10 * eEye) / theta2;
      veilLv += term;
      if (term > worstVal) {
        worstVal = term;
        worst = em.placementId;
      }
    }
    const tiPct = (65 * veilLv) / Math.pow(0.4, 0.8);
    observers.push({ id: obs.id, pos: obs.pos, viewDir: obs.viewDir, tiPct, veilLv, worstFixture: worst });
  }
  return observers;
}

export interface EngineContext {
  facades: Map<string, FacadeEdge[]>;
  accel: SceneAccel;
  cache: PhotometryCache;
  photometries: Photometry[];
}

export function createEngineContext(scheme: Scheme): EngineContext {
  const cache = new PhotometryCache();
  for (const f of scheme.fixtures) cache.get(f);
  const facades = buildFacades(scheme.block);
  return { facades, accel: new SceneAccel(facades), cache, photometries: cache.all() };
}

/** 跑完整校核，产出报告 */
export function runVerification(scheme: Scheme, timeS?: number): VerificationReport {
  const t0 = performance.now();
  const ctx = createEngineContext(scheme);
  const emitters = expandEmitters(scheme, ctx.facades, ctx.cache, timeS !== undefined ? { timeS } : {});
  const windows = evaluateWindows(scheme, ctx.facades, ctx.accel, emitters, ctx.photometries);
  const spill = computeSpill(scheme, ctx.accel, emitters, ctx.photometries);
  const observers = evaluateGlare(scheme, scheme.block, ctx.accel, emitters, ctx.photometries);
  const facadeSamples = sampleFacades(scheme, ctx.facades, ctx.accel, emitters, ctx.photometries);
  return {
    generatedAt: Date.now(),
    windowCount: windows.length,
    exceedCount: windows.filter((x) => x.exceed).length,
    windows,
    spill,
    observers,
    facadeSamples,
    limits: scheme.limits,
    computeMs: performance.now() - t0,
  };
}

export type { BlockDef };
