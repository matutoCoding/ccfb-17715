// CPU 照度/溢散光/眩光计算 —— 与 GPU 着色器使用完全相同的物理模型:
//   E = I(gamma, C) * cos(入射角) / d^2
import { PhotometricWeb, sampleWeb, kelvinToRgb } from './photometry';
import { LuminaireDef, PlacedLight, DistrictSpec, BuildingSpec } from '../types';

export interface V3 { x: number; y: number; z: number }
export const V = (x: number, y: number, z: number): V3 => ({ x, y, z });
export const add = (a: V3, b: V3): V3 => V(a.x + b.x, a.y + b.y, a.z + b.z);
export const sub = (a: V3, b: V3): V3 => V(a.x - b.x, a.y - b.y, a.z - b.z);
export const mul = (a: V3, s: number): V3 => V(a.x * s, a.y * s, a.z * s);
export const dot = (a: V3, b: V3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const vlen = (a: V3): number => Math.sqrt(dot(a, a));
export const norm = (a: V3): V3 => { const l = vlen(a); return l > 1e-9 ? mul(a, 1 / l) : V(0, 0, 0); };
export const cross = (a: V3, b: V3): V3 => V(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
export const dist = (a: V3, b: V3): number => vlen(sub(a, b));

export function rotateByQuat(v: V3, q: [number, number, number, number]): V3 {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v.z - z * v.y), ty = 2 * (z * v.x - x * v.z), tz = 2 * (x * v.y - y * v.x);
  return V(
    v.x + w * tx + (y * tz - z * ty),
    v.y + w * ty + (z * tx - x * tz),
    v.z + w * tz + (x * ty - y * tx),
  );
}

/** 由瞄准方向构造灯具姿态 (局部 -Y = 光轴) */
export function quatFromAxis(axis: V3): [number, number, number, number] {
  const y = mul(norm(axis), -1);
  let x = cross(V(0, 1, 0), y);
  if (vlen(x) < 1e-4) x = V(1, 0, 0);
  x = norm(x);
  const z = cross(x, y);
  const m00 = x.x, m01 = y.x, m02 = z.x, m10 = x.y, m11 = y.y, m12 = z.y, m20 = x.z, m21 = y.z, m22 = z.z;
  const tr = m00 + m11 + m22;
  let q: [number, number, number, number];
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, s / 4];
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    q = [s / 4, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    q = [(m01 + m10) / s, s / 4, (m12 + m21) / s, (m02 - m20) / s];
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    q = [(m02 + m20) / s, (m12 + m21) / s, s / 4, (m10 - m01) / s];
  }
  return q;
}

export interface DynMult { color: [number, number, number]; intensity: number }

/** 一个虚拟点源(线条灯展开为多个) */
export interface Emitter {
  pos: V3; axis: V3; u: V3; v: V3;
  scale: number;          // 光强缩放 = 调光 * 动态强度 * 额定流明/文件流明 / 发射器数
  defId: string; defIdx: number;
  r: number; g: number; b: number;
  maxGamma: number;
  lightId: string;
  targetId?: string;
}

export function buildEmitters(
  lights: PlacedLight[], defs: LuminaireDef[], dyn?: Map<string, DynMult>,
): Emitter[] {
  const out: Emitter[] = [];
  for (const l of lights) {
    const defIdx = defs.findIndex((d) => d.id === l.defId);
    if (defIdx < 0) continue;
    const def = defs[defIdx];
    const web = def.web;
    if (!web) continue;
    const q = l.quaternion;
    const axis = rotateByQuat(V(0, -1, 0), q);
    const u = rotateByQuat(V(1, 0, 0), q);
    const v = rotateByQuat(V(0, 0, 1), q);
    const base = l.useRgb ? l.rgb : kelvinToRgb(l.colorTempK);
    const dm = dyn?.get(l.id);
    const col: [number, number, number] = dm
      ? [base[0] * dm.color[0], base[1] * dm.color[1], base[2] * dm.color[2]]
      : base;
    const inten = l.dimmer * (dm ? dm.intensity : 1);
    const k = def.kind === 'linear' ? Math.max(1, def.emitters) : 1;
    const scale = (inten * def.ratedLumens) / Math.max(1, web.lumensPerLamp) / k;
    const pos = V(l.position[0], l.position[1], l.position[2]);
    for (let i = 0; i < k; i++) {
      const t = k === 1 ? 0.5 : (i + 0.5) / k;
      const p = add(pos, mul(u, (t - 0.5) * def.length));
      out.push({
        pos: p, axis, u, v, scale, defId: def.id, defIdx,
        r: col[0], g: col[1], b: col[2],
        maxGamma: web.maxGamma, lightId: l.id, targetId: l.targetBuildingId,
      });
    }
  }
  return out;
}

/** 点照度(彩色三通道, lx) */
export function illuminanceAt(
  p: V3, n: V3, emitters: Emitter[], webs: PhotometricWeb[],
): [number, number, number] {
  let er = 0, eg = 0, eb = 0;
  for (const e of emitters) {
    const L = sub(p, e.pos);
    const d2 = dot(L, L);
    if (d2 < 1e-6) continue;
    const d = Math.sqrt(d2);
    const ld = mul(L, 1 / d);
    const cg = dot(ld, e.axis);
    const gamma = Math.acos(Math.min(1, Math.max(-1, cg))) * 180 / Math.PI;
    if (gamma > e.maxGamma + 0.5) continue;
    let c = Math.atan2(dot(ld, e.v), dot(ld, e.u)) * 180 / Math.PI;
    if (c < 0) c += 360;
    const I = sampleWeb(webs[e.defIdx], gamma, c) * e.scale;
    const ci = Math.max(0, -dot(ld, n));
    const E = (I * ci) / d2;
    er += E * e.r; eg += E * e.g; eb += E * e.b;
  }
  return [er, eg, eb];
}

/** 标量照度(不计颜色), 用于住户窗垂直照度校核 */
export function illuminanceScalar(
  p: V3, n: V3, emitters: Emitter[], webs: PhotometricWeb[],
): number {
  let sum = 0;
  for (const e of emitters) {
    const L = sub(p, e.pos);
    const d2 = dot(L, L);
    if (d2 < 1e-6) continue;
    const d = Math.sqrt(d2);
    const ld = mul(L, 1 / d);
    const cg = dot(ld, e.axis);
    const gamma = Math.acos(Math.min(1, Math.max(-1, cg))) * 180 / Math.PI;
    if (gamma > e.maxGamma + 0.5) continue;
    let c = Math.atan2(dot(ld, e.v), dot(ld, e.u)) * 180 / Math.PI;
    if (c < 0) c += 360;
    const I = sampleWeb(webs[e.defIdx], gamma, c) * e.scale;
    const ci = Math.max(0, -dot(ld, n));
    sum += (I * ci) / d2;
  }
  return sum;
}

export interface WindowPoint {
  id: string;
  buildingId: string;
  pos: V3;
  normal: V3;
  residential: boolean;
  index: number;
}

// ---------- 溢散光分析 ----------

export interface AABB { id: string; min: V3; max: V3 }

export function buildingAABBs(spec: DistrictSpec): AABB[] {
  return spec.buildings.map((b) => ({
    id: b.id,
    min: V(b.x - b.width / 2, 0, b.z - b.depth / 2),
    max: V(b.x + b.width / 2, b.floors * b.floorHeight, b.z + b.depth / 2),
  }));
}

function rayAABB(o: V3, d: V3, b: AABB): number {
  let tmin = 0.05, tmax = Infinity;
  const axes: (keyof V3)[] = ['x', 'y', 'z'];
  for (const ax of axes) {
    const inv = 1 / d[ax];
    let t0 = (b.min[ax] - o[ax]) * inv;
    let t1 = (b.max[ax] - o[ax]) * inv;
    if (t0 > t1) { const t = t0; t0 = t1; t1 = t; }
    tmin = Math.max(tmin, t0);
    tmax = Math.min(tmax, t1);
    if (tmin > tmax) return Infinity;
  }
  return tmin;
}

export interface SpillResult {
  sky: number; other: number; ground: number; target: number; total: number;
}

/** 蒙特卡洛(分层采样)溢散光比例: 天空 / 对面楼 / 地面 / 目标楼 */
export function spillAnalysis(
  emitters: Emitter[], webs: PhotometricWeb[], boxes: AABB[], groundY = 0,
): SpillResult {
  const res: SpillResult = { sky: 0, other: 0, ground: 0, target: 0, total: 0 };
  const NG = 12, NC = 24;
  for (const e of emitters) {
    const web = webs[e.defIdx];
    const gMax = Math.max(5, e.maxGamma) * Math.PI / 180;
    for (let i = 0; i < NG; i++) {
      const g0 = (i / NG) * gMax, g1 = ((i + 1) / NG) * gMax;
      const gm = (g0 + g1) / 2;
      const dOm = (Math.cos(g0) - Math.cos(g1)) * ((2 * Math.PI) / NC);
      for (let j = 0; j < NC; j++) {
        const c = ((j + 0.5) / NC) * 2 * Math.PI;
        const I = sampleWeb(web, gm * 180 / Math.PI, c * 180 / Math.PI) * e.scale;
        if (I <= 0) continue;
        const flux = I * dOm;
        const dir = add(
          mul(e.axis, Math.cos(gm)),
          mul(add(mul(e.u, Math.cos(c)), mul(e.v, Math.sin(c))), Math.sin(gm)),
        );
        let tBest = Infinity;
        let hit: 'sky' | 'other' | 'ground' | 'target' = dir.y > 1e-6 ? 'sky' : 'ground';
        if (dir.y < -1e-6) {
          const t = (groundY - e.pos.y) / dir.y;
          if (t > 0.05) { tBest = t; hit = 'ground'; }
        }
        for (const b of boxes) {
          const t = rayAABB(e.pos, dir, b);
          if (t < tBest) { tBest = t; hit = b.id === e.targetId ? 'target' : 'other'; }
        }
        res[hit] += flux;
        res.total += flux;
      }
    }
  }
  return res;
}

// ---------- 眩光(简化 TI 阈值增量法) ----------

export interface Observer { pos: V3; look: V3 }

/** 等效光幕亮度 Lv = Σ 10·Eeye/θ², TI = 65·Lv/Lavg^0.8 (%) */
export function glareTI(
  observers: Observer[], emitters: Emitter[], webs: PhotometricWeb[], roadLum: number,
): number[] {
  return observers.map((ob) => {
    let Lv = 0;
    for (const e of emitters) {
      const L = sub(e.pos, ob.pos);
      const d = vlen(L);
      if (d < 1) continue;
      const ld = mul(L, 1 / d);
      const cosLook = dot(ld, norm(ob.look));
      if (cosLook <= 0) continue;
      const theta = Math.acos(Math.min(1, cosLook)) * 180 / Math.PI;
      if (theta < 1.5 || theta > 60) continue;
      const cg = dot(mul(ld, -1), e.axis);
      const gamma = Math.acos(Math.min(1, Math.max(-1, cg))) * 180 / Math.PI;
      if (gamma > e.maxGamma + 0.5) continue;
      const toward = mul(ld, -1);
      let c = Math.atan2(dot(toward, e.v), dot(toward, e.u)) * 180 / Math.PI;
      if (c < 0) c += 360;
      const I = sampleWeb(webs[e.defIdx], gamma, c) * e.scale;
      const Eeye = I / (d * d); // 垂直于视线的眼位照度
      Lv += (10 * Eeye) / (theta * theta);
    }
    return (65 * Lv) / Math.pow(Math.max(roadLum, 0.05), 0.8);
  });
}

/** 街道路面平均亮度估计 (cd/m²), 用于 TI 计算 */
export function avgRoadLuminance(
  emitters: Emitter[], webs: PhotometricWeb[], streetWidth: number, length = 240,
): number {
  const up = V(0, 1, 0);
  let sum = 0, n = 0;
  for (let x = -length / 2; x <= length / 2; x += 12) {
    for (let z = -streetWidth / 2 + 2; z <= streetWidth / 2 - 2; z += 4) {
      sum += illuminanceScalar(V(x, 0, z), up, emitters, webs);
      n++;
    }
  }
  const avgE = n > 0 ? sum / n : 0;
  return (avgE * 0.15) / Math.PI; // 沥青反射比 0.15
}
