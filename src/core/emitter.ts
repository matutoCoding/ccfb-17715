// 发光体展开：把灯具布置（含线灯拆段、调光、颜色、节目状态）展开为点发光体数组
import type {
  FixtureDef,
  Photometry,
  PlacementDef,
  PointEmitter,
  Scheme,
  Vec3,
} from './types';
import type { FacadeEdge } from './geometry';
import { basisFromAxis, cctToRgb, normalize, scale, sub } from './math3d';
import { buildPhotometry } from './photometry';
import { pointOnFacade } from './geometry';

export class PhotometryCache {
  private map = new Map<string, Photometry>();

  get(fixture: FixtureDef): Photometry {
    let ph = this.map.get(fixture.id);
    if (!ph) {
      ph = buildPhotometry(fixture.photometryType, {
        n: fixture.n,
        beamHalfAngleDeg: fixture.beamHalfAngleDeg,
        iesText: fixture.iesText,
      });
      this.map.set(fixture.id, ph);
    }
    return ph;
  }

  all(): Photometry[] {
    return [...this.map.values()];
  }

  indexOf(id: string): number {
    return [...this.map.keys()].indexOf(id);
  }
}

export interface EmitterOptions {
  /** 节目时间 s（undefined = 静态，忽略 program） */
  timeS?: number;
}

/** 时间线上对某 group 在 timeS 的通道状态（线性插值） */
function channelStateAt(scheme: Scheme, groupId: string, timeS: number): { rgb: Vec3 | null; intensity: number | null } {
  const kfs = scheme.program.keyframes.filter((k) => k.channels[groupId]).sort((a, b) => a.timeS - b.timeS);
  if (kfs.length === 0) return { rgb: null, intensity: null };
  if (timeS <= kfs[0].timeS) return { rgb: kfs[0].channels[groupId].rgb ?? null, intensity: kfs[0].channels[groupId].intensity ?? null };
  const last = kfs[kfs.length - 1];
  if (timeS >= last.timeS) return { rgb: last.channels[groupId].rgb ?? null, intensity: last.channels[groupId].intensity ?? null };
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i];
    const b = kfs[i + 1];
    if (timeS >= a.timeS && timeS <= b.timeS) {
      const t = (timeS - a.timeS) / Math.max(1e-6, b.timeS - a.timeS);
      const ca = a.channels[groupId];
      const cb = b.channels[groupId];
      let rgb: Vec3 | null = null;
      if (ca.rgb && cb.rgb) rgb = [ca.rgb[0] + (cb.rgb[0] - ca.rgb[0]) * t, ca.rgb[1] + (cb.rgb[1] - ca.rgb[1]) * t, ca.rgb[2] + (cb.rgb[2] - ca.rgb[2]) * t];
      const intensity = ca.intensity !== undefined && cb.intensity !== undefined ? ca.intensity + (cb.intensity - ca.intensity) * t : (ca.intensity ?? cb.intensity ?? null);
      return { rgb, intensity };
    }
  }
  return { rgb: null, intensity: null };
}

function flowFactor(scheme: Scheme, groupId: string, emitterIndex: number, totalInGroup: number, timeS: number): number {
  const flow = scheme.program.flows.find((f) => f.groupId === groupId);
  if (!flow) return 1;
  const phase = (timeS / Math.max(0.1, flow.periodS) + emitterIndex / Math.max(1, totalInGroup)) % 1;
  if (flow.wave === 'chase') {
    const pulse = Math.exp(-Math.pow((phase - 0.5) * 4, 2));
    return 0.15 + 0.85 * pulse;
  }
  // gradient：正弦渐变
  return 0.5 + 0.5 * Math.sin(phase * Math.PI * 2);
}

/** 沿立面阵列生成的灯具位置（无阵列时返回单点） */
function arrayPositions(p: PlacementDef, facades: Map<string, FacadeEdge[]>): Vec3[] {
  if (!p.array) return [p.position];
  const edges = facades.get(p.array.buildingId);
  if (!edges) return [p.position];
  const e = edges[p.array.facadeIndex];
  if (!e) return [p.position];
  const out: Vec3[] = [];
  const usable = e.width - 2 * p.array.marginM;
  const n = p.array.count;
  for (let i = 0; i < n; i++) {
    const u = n === 1 ? e.width / 2 : p.array.marginM + (usable * i) / (n - 1);
    const base = pointOnFacade(e, u, p.array.heightM);
    out.push([base[0] + e.normal[0] * p.array.offsetM, p.array.heightM, base[2] + e.normal[2] * p.array.offsetM]);
  }
  return out;
}

/** 展开方案为点发光体；photometries 返回与 PointEmitter.photometryIndex 对应的配光表 */
export function expandEmitters(
  scheme: Scheme,
  facades: Map<string, FacadeEdge[]>,
  cache: PhotometryCache,
  opts: EmitterOptions = {},
): PointEmitter[] {
  const fixtureMap = new Map(scheme.fixtures.map((f) => [f.id, f]));
  const out: PointEmitter[] = [];
  const groupCounts = new Map<string, number>();
  const groupIndex = new Map<string, number>();

  // 先统计每组发光体数量（流动效果用）
  for (const p of scheme.placements) {
    const fx = fixtureMap.get(p.fixtureId);
    if (!fx) continue;
    const posList = arrayPositions(p, facades);
    const segCount = fx.kind === 'linear' ? Math.max(1, Math.round((fx.lengthM ?? 1) / (fx.segmentSpacingM ?? 0.25))) : 1;
    groupCounts.set(p.groupId, (groupCounts.get(p.groupId) ?? 0) + posList.length * segCount);
  }

  for (const p of scheme.placements) {
    const fx = fixtureMap.get(p.fixtureId);
    if (!fx) continue;
    const ph = cache.get(fx);
    const phIndex = cache.indexOf(fx.id);
    const baseColor: Vec3 = fx.useRgb ? fx.rgb : cctToRgb(fx.cctK);

    const state = opts.timeS !== undefined ? channelStateAt(scheme, p.groupId, opts.timeS) : { rgb: null, intensity: null };
    const color: Vec3 = state.rgb ?? baseColor;
    const programIntensity = state.intensity ?? 1;

    const posList = arrayPositions(p, facades);
    const aimAxis = normalize(sub(p.aim, p.position));
    const aimOffset: Vec3 = sub(p.aim, p.position); // 阵列各灯保持相同瞄准偏移

    for (const pos0 of posList) {
      const aim0: Vec3 = [pos0[0] + aimOffset[0], pos0[1] + aimOffset[1], pos0[2] + aimOffset[2]];
      if (fx.kind === 'linear') {
        const segCount = Math.max(1, Math.round((fx.lengthM ?? 1) / (fx.segmentSpacingM ?? 0.25)));
        const segFlux = (fx.totalFluxLm * p.dimmer * programIntensity) / segCount;
        const axisDir = normalize(p.axis);
        for (let s = 0; s < segCount; s++) {
          const t = (s + 0.5) / segCount - 0.5;
          const pos: Vec3 = [pos0[0] + axisDir[0] * t * (fx.lengthM ?? 1), pos0[1] + axisDir[1] * t * (fx.lengthM ?? 1), pos0[2] + axisDir[2] * t * (fx.lengthM ?? 1)];
          const basis = basisFromAxis(aimAxis, axisDir);
          const gi = groupIndex.get(p.groupId) ?? 0;
          const flow = flowFactor(scheme, p.groupId, gi, groupCounts.get(p.groupId) ?? 1, opts.timeS ?? 0);
          groupIndex.set(p.groupId, gi + 1);
          out.push({
            pos,
            xAxis: basis.xAxis,
            yAxis: basis.yAxis,
            zAxis: basis.zAxis,
            fluxLm: segFlux * flow,
            rgb: scale(normalize(color), 1),
            fixtureId: fx.id,
            placementId: p.id,
            groupId: p.groupId,
            photometryIndex: phIndex,
          });
        }
      } else {
        const basis = basisFromAxis(aimAxis, [0, 1, 0]);
        const gi = groupIndex.get(p.groupId) ?? 0;
        const flow = flowFactor(scheme, p.groupId, gi, groupCounts.get(p.groupId) ?? 1, opts.timeS ?? 0);
        groupIndex.set(p.groupId, gi + 1);
        out.push({
          pos: pos0,
          xAxis: basis.xAxis,
          yAxis: basis.yAxis,
          zAxis: basis.zAxis,
          fluxLm: fx.totalFluxLm * p.dimmer * programIntensity * flow,
          rgb: scale(normalize(color), 1),
          fixtureId: fx.id,
          placementId: p.id,
          groupId: p.groupId,
          photometryIndex: phIndex,
        });
      }
    }
  }
  return out;
}
