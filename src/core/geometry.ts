// 街区几何：建筑轮廓挤出、立面参数化、光线-场景求交（供 CPU 校核与遮挡判断）
import type { BlockDef, Vec3 } from './types';
import { cross, dot, normalize, sub, v } from './math3d';

export interface FacadeEdge {
  buildingId: string;
  index: number;
  a: Vec3; // 地面起点
  b: Vec3; // 地面终点
  topA: Vec3;
  topB: Vec3;
  width: number;
  height: number;
  normal: Vec3; // 朝外单位法向
  dir: Vec3; // a→b 单位向量
  center: Vec3;
}

export function buildingHeight(floors: number, floorHeight: number): number {
  return floors * floorHeight;
}

export function buildFacades(block: BlockDef): Map<string, FacadeEdge[]> {
  const map = new Map<string, FacadeEdge[]>();
  for (const b of block.buildings) {
    const h = buildingHeight(b.floors, b.floorHeight);
    const edges: FacadeEdge[] = [];
    const fp = b.footprint;
    for (let i = 0; i < fp.length; i++) {
      const a = fp[i];
      const c = fp[(i + 1) % fp.length];
      const dir2 = sub(c, a);
      const width = Math.hypot(dir2[0], dir2[2]);
      const dir = normalize(v(dir2[0] / 1, 0, dir2[2] / 1));
      dir[1] = 0;
      const n = normalize(v(dir[2], 0, -dir[0]));
      const up: Vec3 = [0, h, 0];
      edges.push({
        buildingId: b.id,
        index: i,
        a: [...a],
        b: [...c],
        topA: [a[0], h, a[2]],
        topB: [c[0], h, c[2]],
        width,
        height: h,
        normal: n,
        dir,
        center: [(a[0] + c[0]) / 2, h / 2, (a[2] + c[2]) / 2],
      });
    }
    map.set(b.id, edges);
  }
  return map;
}

export function pointOnFacade(e: FacadeEdge, u: number, heightY: number): Vec3 {
  return [e.a[0] + e.dir[0] * u, heightY, e.a[2] + e.dir[2] * u];
}

/** 射线-三角形（Möller–Trumbore），返回 t 或 null */
function rayTriangle(origin: Vec3, dir: Vec3, a: Vec3, b: Vec3, c: Vec3): number | null {
  const EPS = 1e-9;
  const edge1 = sub(b, a);
  const edge2 = sub(c, a);
  const h = cross(dir, edge2);
  const det = dot(edge1, h);
  if (Math.abs(det) < EPS) return null;
  const f = 1 / det;
  const s = sub(origin, a);
  const u = f * dot(s, h);
  if (u < 0 || u > 1) return null;
  const q = cross(s, edge1);
  const w = f * dot(dir, q);
  if (w < 0 || u + w > 1) return null;
  const t = f * dot(edge2, q);
  return t > EPS ? t : null;
}

/** 射线-四边形（两个三角形） */
export function rayQuad(origin: Vec3, dir: Vec3, a: Vec3, b: Vec3, c: Vec3, d: Vec3): number | null {
  return rayTriangle(origin, dir, a, b, c) ?? rayTriangle(origin, dir, a, c, d);
}

export interface SceneHit {
  t: number;
  buildingId: string | null; // null = 地面/天空
  facadeIndex: number;
  point: Vec3;
  normal: Vec3;
}

/** 最近场景交点：建筑立面 + 地面 */
export function nearestSceneHit(
  facades: Map<string, FacadeEdge[]>,
  origin: Vec3,
  dir: Vec3,
  excludeBuildingId?: string,
  maxT = 500,
): SceneHit | null {
  let best: SceneHit | null = null;
  for (const [buildingId, edges] of facades) {
    if (buildingId === excludeBuildingId) continue;
    for (const e of edges) {
      const t = rayQuad(origin, dir, e.a, e.b, e.topB, e.topA);
      if (t !== null && t < maxT && (!best || t < best.t)) {
        best = { t, buildingId, facadeIndex: e.index, point: [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t], normal: e.normal };
      }
    }
  }
  // 地面 y=0
  if (Math.abs(dir[1]) > 1e-9) {
    const t = -origin[1] / dir[1];
    if (t > 1e-6 && t < maxT && (!best || t < best.t)) {
      best = { t, buildingId: null, facadeIndex: -1, point: [origin[0] + dir[0] * t, 0, origin[2] + dir[2] * t], normal: [0, 1, 0] };
    }
  }
  return best;
}

/** 线段（P→Q）是否被其它建筑遮挡（地面不遮挡空中光路） */
export function segmentOccluded(facades: Map<string, FacadeEdge[]>, p: Vec3, q: Vec3, excludeBuildingId?: string): boolean {
  const d = sub(q, p);
  const segLen = Math.hypot(d[0], d[1], d[2]);
  const dir = normalize(d);
  for (const [buildingId, edges] of facades) {
    if (buildingId === excludeBuildingId) continue;
    for (const e of edges) {
      const t = rayQuad(p, dir, e.a, e.b, e.topB, e.topA);
      if (t !== null && t < segLen - 1e-4) return true;
    }
  }
  return false;
}

interface AABB {
  min: Vec3;
  max: Vec3;
}

interface AccelQuad {
  a: Vec3;
  b: Vec3;
  c: Vec3;
  d: Vec3;
  box: AABB;
  buildingId: string;
  facadeIndex: number;
  normal: Vec3;
}

/** 射线-AABB（slab 法），返回是否在 [tmin,tmax] 内相交 */
function rayAABB(origin: Vec3, dir: Vec3, box: AABB, tmax: number): boolean {
  let t0 = 0;
  let t1 = tmax;
  for (let ax = 0; ax < 3; ax++) {
    const ad = dir[ax];
    if (Math.abs(ad) < 1e-12) {
      if (origin[ax] < box.min[ax] || origin[ax] > box.max[ax]) return false;
    } else {
      let ta = (box.min[ax] - origin[ax]) / ad;
      let tb = (box.max[ax] - origin[ax]) / ad;
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta);
      t1 = Math.min(t1, tb);
      if (t0 > t1) return false;
    }
  }
  return true;
}

/**
 * 场景加速结构：所有立面四边形扁平化 + AABB 预剔除。
 * 把逐光线 O(楼×立面) 的精确求交降为少量 AABB + 少量三角形测试。
 */
export class SceneAccel {
  private quads: AccelQuad[] = [];

  constructor(facades: Map<string, FacadeEdge[]>) {
    for (const [buildingId, edges] of facades) {
      for (const e of edges) {
        const min: Vec3 = [
          Math.min(e.a[0], e.b[0], e.topA[0], e.topB[0]),
          0,
          Math.min(e.a[2], e.b[2], e.topA[2], e.topB[2]),
        ];
        const max: Vec3 = [
          Math.max(e.a[0], e.b[0], e.topA[0], e.topB[0]),
          e.height,
          Math.max(e.a[2], e.b[2], e.topA[2], e.topB[2]),
        ];
        this.quads.push({ a: e.a, b: e.b, c: e.topB, d: e.topA, box: { min, max }, buildingId, facadeIndex: e.index, normal: e.normal });
      }
    }
  }

  /** 最近交点（含地面），可排除某栋建筑 */
  trace(origin: Vec3, dir: Vec3, excludeBuildingId?: string, maxT = 500): SceneHit | null {
    let best: SceneHit | null = null;
    for (const q of this.quads) {
      if (q.buildingId === excludeBuildingId) continue;
      if (!rayAABB(origin, dir, q.box, maxT)) continue;
      const t = rayQuad(origin, dir, q.a, q.b, q.c, q.d);
      if (t !== null && t < maxT && (!best || t < best.t)) {
        best = {
          t,
          buildingId: q.buildingId,
          facadeIndex: q.facadeIndex,
          point: [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t],
          normal: q.normal,
        };
      }
    }
    if (Math.abs(dir[1]) > 1e-9) {
      const t = -origin[1] / dir[1];
      if (t > 1e-6 && t < maxT && (!best || t < best.t)) {
        best = { t, buildingId: null, facadeIndex: -1, point: [origin[0] + dir[0] * t, 0, origin[2] + dir[2] * t], normal: [0, 1, 0] };
      }
    }
    return best;
  }

  /** 线段是否被其它建筑遮挡（不含地面） */
  occluded(p: Vec3, q: Vec3, excludeBuildingId?: string): boolean {
    const d = sub(q, p);
    const segLen = Math.hypot(d[0], d[1], d[2]);
    const dir = normalize(d);
    for (const qd of this.quads) {
      if (qd.buildingId === excludeBuildingId) continue;
      if (!rayAABB(p, dir, qd.box, segLen - 1e-4)) continue;
      const t = rayQuad(p, dir, qd.a, qd.b, qd.c, qd.d);
      if (t !== null && t < segLen - 1e-4) return true;
    }
    return false;
  }
}

/** XZ 平面点是否在轮廓内（射线法） */
export function pointInFootprint(footprint: Vec3[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = footprint.length - 1; i < footprint.length; j = i++) {
    const xi = footprint[i][0];
    const zi = footprint[i][2];
    const xj = footprint[j][0];
    const zj = footprint[j][2];
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}
