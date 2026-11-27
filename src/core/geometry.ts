// 街区几何：轮廓挤出棱柱、立面与窗户的世界坐标、光线遮挡
import type { BuildingDef, FacadeDef, Vec3, WindowDef } from "./types";
import { add, cross, normalize, scale, sub } from "./math3d";

export interface FacadeGeom {
  edgeIndex: number;
  start: Vec3;
  end: Vec3;
  center: Vec3;
  /** 外法线（水平） */
  normal: Vec3;
  /** 沿立面方向（单位） */
  tangent: Vec3;
  length: number;
  height: number;
  def: FacadeDef;
}

export function buildingHeight(b: BuildingDef): number {
  return b.floors * b.floorHeight;
}

export function facadeGeoms(b: BuildingDef): FacadeGeom[] {
  const h = buildingHeight(b);
  const n = b.footprint.length;
  const out: FacadeGeom[] = [];
  for (let i = 0; i < n; i++) {
    const start = b.footprint[i];
    const end = b.footprint[(i + 1) % n];
    const e = sub(end, start);
    const length = Math.hypot(e.x, e.z);
    const tangent = scale(e, 1 / length);
    // 轮廓逆时针（俯视）时，cross(up, tangent) 指向外侧
    const normal = normalize(cross({ x: 0, y: 1, z: 0 }, tangent));
    const def = b.facades.find((f) => f.edgeIndex === i) ?? b.facades[i];
    out.push({
      edgeIndex: i,
      start,
      end,
      center: { x: (start.x + end.x) / 2, y: h / 2, z: (start.z + end.z) / 2 },
      normal,
      tangent,
      length,
      height: h,
      def,
    });
  }
  return out;
}

export function pointOnFacade(f: FacadeGeom, u: number, y: number): Vec3 {
  return add(add(f.start, scale(f.tangent, u * f.length)), { x: 0, y, z: 0 });
}

export function windowCenter(b: BuildingDef, f: FacadeGeom, w: WindowDef): Vec3 {
  return pointOnFacade(f, w.u, w.bottom + w.height / 2);
}

/** 立面上规则排布住户窗 */
export function generateWindows(
  facade: FacadeDef,
  geom: FacadeGeom,
  floors: number,
  floorHeight: number,
  cols: number,
  opts: { winW?: number; winH?: number; sill?: number } = {}
): WindowDef[] {
  const winW = opts.winW ?? Math.min(1.8, geom.length / (cols + 1) * 0.6);
  const winH = opts.winH ?? 1.5;
  const sill = opts.sill ?? 0.9;
  const wins: WindowDef[] = [];
  for (let floor = 0; floor < floors; floor++) {
    for (let col = 0; col < cols; col++) {
      const u = (col + 1) / (cols + 1);
      wins.push({
        id: `w-${facade.edgeIndex}-${floor}-${col}`,
        floor,
        col,
        u,
        bottom: floor * floorHeight + sill,
        width: winW,
        height: winH,
        residential: true,
      });
    }
  }
  return wins;
}

export interface FacadeSample {
  position: Vec3;
  normal: Vec3;
  reflectance: number;
  material: string;
  facadeIndex: number;
}

/** 立面亮度采样网格（向外偏移 2cm 避免自遮挡） */
export function facadeSampleGrid(b: BuildingDef, nx: number, ny: number): FacadeSample[] {
  const geoms = facadeGeoms(b);
  const pts: FacadeSample[] = [];
  geoms.forEach((g, fi) => {
    for (let j = 0; j < ny; j++) {
      const y = ((j + 0.5) / ny) * g.height;
      for (let i = 0; i < nx; i++) {
        const u = (i + 0.5) / nx;
        const p = pointOnFacade(g, u, y);
        pts.push({
          position: add(p, scale(g.normal, 0.02)),
          normal: g.normal,
          reflectance: g.def.reflectance,
          material: g.def.material,
          facadeIndex: fi,
        });
      }
    }
  });
  return pts;
}

// ---------------- 遮挡：射线 vs 竖向棱柱 ----------------

interface Prism {
  poly: Vec3[];
  height: number;
  id: string;
}

export class OcclusionWorld {
  private prisms: Prism[] = [];

  constructor(buildings: BuildingDef[]) {
    for (const b of buildings) {
      this.prisms.push({ poly: b.footprint, height: buildingHeight(b), id: b.id });
    }
  }

  /**
   * 射线段是否被任意建筑挡住（不含地面）。
   * @param excludeId 发射源所在建筑（灯具宿主），不参与遮挡
   * @param eps 起始保护距离 m，避免表面自交
   */
  blocked(origin: Vec3, dir: Vec3, maxDist: number, excludeId: string | null): boolean {
    for (const prism of this.prisms) {
      if (prism.id === excludeId) continue;
      if (this.prismHitT(prism, origin, dir, maxDist) !== null) return true;
    }
    return false;
  }

  /** 返回命中的建筑 id，未命中（含只打到地面）返回 null */
  trace(origin: Vec3, dir: Vec3, maxDist: number): string | null {
    let best: { t: number; id: string } | null = null;
    for (const prism of this.prisms) {
      const t = this.prismHitT(prism, origin, dir, maxDist);
      if (t !== null && (best === null || t < best.t)) best = { t, id: prism.id };
    }
    return best ? best.id : null;
  }

  /** 射线与 y=0 地平面的命中距离，不命中返回 null */
  groundHitT(origin: Vec3, dir: Vec3, maxDist: number): number | null {
    if (dir.y >= -1e-12 || origin.y <= 0) return null;
    const t = -origin.y / dir.y;
    return t > 1e-4 && t < maxDist ? t : null;
  }

  private prismHitT(prism: Prism, o: Vec3, d: Vec3, maxDist: number): number | null {
    // 高度板片：交点 y 必须落在 [0, height]
    if (Math.abs(d.y) < 1e-9) {
      if (o.y < 0 || o.y > prism.height) return null;
    }
    const poly = prism.poly;
    let bestT: number | null = null;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      // 2D 线段相交（xz 平面）：o + t·d = a + s·(b-a)
      const ex = b.x - a.x;
      const ez = b.z - a.z;
      const denom = d.x * ez - d.z * ex;
      if (Math.abs(denom) < 1e-12) continue;
      const ox = a.x - o.x;
      const oz = a.z - o.z;
      // 解 [d, -e]·(t,s) = (ox, oz)：t = (ox·ez - oz·ex)/denom，s = (ox·dz - oz·dx)/denom
      const t = (ox * ez - oz * ex) / denom;
      const s = (ox * d.z - oz * d.x) / denom;
      if (t <= 1e-4 || t >= maxDist || s < 0 || s > 1) continue;
      const yHit = o.y + d.y * t;
      if (yHit < 0 || yHit > prism.height) continue;
      if (bestT === null || t < bestT) bestT = t;
    }
    return bestT;
  }
}

/** 点是否在棱柱内部（含边界），用于判断采样点归属 */
export function pointInBuilding(b: BuildingDef, p: Vec3): boolean {
  if (p.y < 0 || p.y > buildingHeight(b)) return false;
  const poly = b.footprint;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, zi = poly[i].z;
    const xj = poly[j].x, zj = poly[j].z;
    const intersect = zi > p.z !== zj > p.z && p.x < ((xj - xi) * (p.z - zi)) / (zj - zi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** 矩形建筑轮廓辅助 */
export function rectFootprint(cx: number, cz: number, w: number, d: number): Vec3[] {
  return [
    { x: cx - w / 2, y: 0, z: cz - d / 2 },
    { x: cx + w / 2, y: 0, z: cz - d / 2 },
    { x: cx + w / 2, y: 0, z: cz + d / 2 },
    { x: cx - w / 2, y: 0, z: cz + d / 2 },
  ];
}
