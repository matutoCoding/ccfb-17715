import { DEG, type V3, norm, cross, sub, dot, add, mul, len, clamp } from './math';
import earcut from 'earcut';

export type Pt2 = [number, number];

export type FacadeMaterial = 'stone' | 'glass' | 'paint';

export const MATERIALS: Record<
  FacadeMaterial,
  { label: string; defaultReflectance: number; roughness: number; specular: number; tint: [number, number, number] }
> = {
  stone: { label: '石材', defaultReflectance: 0.32, roughness: 0.72, specular: 0.06, tint: [0.86, 0.82, 0.74] },
  glass: { label: '玻璃幕墙', defaultReflectance: 0.12, roughness: 0.18, specular: 0.65, tint: [0.42, 0.55, 0.62] },
  paint: { label: '涂料', defaultReflectance: 0.58, roughness: 0.88, specular: 0.03, tint: [0.92, 0.9, 0.86] },
};

export interface WindowLayout {
  /**
   * Only generate windows on street-facing walls. A mid-terrace block has party
   * walls on both flanks with no openings at all, so modelling windows there
   * would invent dwellings that no one can complain about — and, worse, would
   * report spurious exceedances from light grazing a party wall.
   */
  streetFacingOnly: boolean;
  /** window width / height in metres */
  width: number;
  height: number;
  /** sill height above floor slab, metres */
  sill: number;
  /** horizontal pier between windows, metres */
  gapX: number;
  /** fraction of floor height occupied by the spandrel above the window */
  /** left/right margin on each wall, metres */
  marginX: number;
}

export interface Building {
  id: string;
  name: string;
  /** polygon in XZ plane, metres, CCW normalised on build */
  footprint: Pt2[];
  floors: number;
  floorHeight: number;
  baseY: number;
  /** material per wall edge index; missing -> defaultMaterial */
  defaultMaterial: FacadeMaterial;
  wallMaterials: Record<number, FacadeMaterial>;
  /** albedo override per material kind, 0..1 */
  reflectances: Partial<Record<FacadeMaterial, number>>;
  windows: WindowLayout;
  residential: boolean;
  /** rooftop parapet height, metres */
  parapet: number;
  /** false for a building not owned by the scheme (context / neighbour) */
  inScope: boolean;
}

export interface Wall {
  buildingId: string;
  edge: number;
  /** origin at the wall's inner-bottom-left corner (x,y,z) */
  origin: V3;
  /** unit vectors: u along the wall, v up, n outward */
  u: V3;
  v: V3;
  n: V3;
  width: number;
  height: number;
  baseY: number;
  material: FacadeMaterial;
  reflectivity: number;
  residential: boolean;
}

export interface WindowInst {
  id: string;
  buildingId: string;
  wallIndex: number;
  floor: number;
  bay: number;
  center: V3;
  normal: V3;
  /** u along wall, v up, world extents */
  u: V3;
  v: V3;
  width: number;
  height: number;
  area: number;
  /** the four corners, for outline drawing */
  corners: [V3, V3, V3, V3];
}

export function polygonArea(poly: Pt2[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

export function toCCW(poly: Pt2[]): Pt2[] {
  const a = polygonArea(poly);
  return a >= 0 ? poly.slice() : poly.slice().reverse();
}

export function polygonCentroid(poly: Pt2[]): Pt2 {
  let cx = 0,
    cz = 0,
    a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const f = p[0] * q[1] - q[0] * p[1];
    a += f;
    cx += (p[0] + q[0]) * f;
    cz += (p[1] + q[1]) * f;
  }
  a *= 0.5;
  if (Math.abs(a) < 1e-9) {
    const n = poly.length || 1;
    return [poly.reduce((s, p) => s + p[0], 0) / n, poly.reduce((s, p) => s + p[1], 0) / n];
  }
  return [cx / (6 * a), cz / (6 * a)];
}

export function reflectanceOf(b: Building, mat: FacadeMaterial): number {
  return clamp(b.reflectances[mat] ?? MATERIALS[mat].defaultReflectance, 0.02, 0.95);
}

/** Outward normal for a CCW edge in XZ (x right, z up). */
function outwardNormal2(p0: Pt2, p1: Pt2): [number, number] {
  const dx = p1[0] - p0[0];
  const dz = p1[1] - p0[1];
  const l = Math.hypot(dx, dz) || 1;
  return [dz / l, -dx / l];
}

export function buildWalls(b: Building): Wall[] {
  const poly = toCCW(b.footprint);
  const walls: Wall[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p0 = poly[i];
    const p1 = poly[(i + 1) % poly.length];
    const dx = p1[0] - p0[0];
    const dz = p1[1] - p0[1];
    const w = Math.hypot(dx, dz);
    if (w < 0.25) continue;
    const mat = b.wallMaterials[i] ?? b.defaultMaterial;
    walls.push({
      buildingId: b.id,
      edge: i,
      origin: [p0[0], b.baseY, p0[1]],
      u: [dx / w, 0, dz / w],
      v: [0, 1, 0],
      n: [0, 0, 0],
      width: w,
      height: b.floors * b.floorHeight,
      baseY: b.baseY,
      material: mat,
      reflectivity: reflectanceOf(b, mat),
      residential: b.residential,
    });
    const nrm = outwardNormal2(p0, p1);
    walls[walls.length - 1].n = [nrm[0], 0, nrm[1]];
  }
  return walls;
}

export function wallPoint(w: Wall, u: number, v: number): V3 {
  return [w.origin[0] + w.u[0] * u, w.origin[1] + v, w.origin[2] + w.u[2] * u];
}

/** Window instances for a building, laid out per wall on a regular grid. */
export function buildWindows(b: Building, walls: Wall[]): WindowInst[] {
  if (!b.residential) return [];
  const out: WindowInst[] = [];
  const L = b.windows;
  // The street runs along X with its centreline at z = 0.
  const cz = b.footprint.reduce((s, q) => s + q[1], 0) / Math.max(1, b.footprint.length);
  const toStreet = cz > 0 ? -1 : 1;
  for (let wi = 0; wi < walls.length; wi++) {
    const w = walls[wi];
    if (L.streetFacingOnly && w.n[2] * toStreet <= 0.5) continue;
    const usable = w.width - L.marginX * 2;
    if (usable < L.width) continue;
    const bayStep = L.width + L.gapX;
    const bays = Math.max(1, Math.floor((usable + L.gapX) / bayStep));
    const usedWidth = bays * L.width + (bays - 1) * L.gapX;
    const start = L.marginX + (usable - usedWidth) / 2;
    for (let f = 0; f < b.floors; f++) {
      const sill = b.baseY + f * b.floorHeight + L.sill;
      if (sill + L.height > b.baseY + b.floors * b.floorHeight) continue;
      for (let by = 0; by < bays; by++) {
        const u0 = start + by * bayStep;
        const u1 = u0 + L.width;
        const uc = (u0 + u1) / 2;
        const vc = sill + L.height / 2;
        const center = wallPoint(w, uc, vc);
        const c0 = wallPoint(w, u0, sill);
        const c1 = wallPoint(w, u1, sill);
        const c2 = wallPoint(w, u1, sill + L.height);
        const c3 = wallPoint(w, u0, sill + L.height);
        out.push({
          id: `${b.id}:${wi}:${f}:${by}`,
          buildingId: b.id,
          wallIndex: wi,
          floor: f,
          bay: by,
          center,
          normal: w.n,
          u: w.u,
          v: w.v,
          width: L.width,
          height: L.height,
          area: L.width * L.height,
          corners: [c0, c1, c2, c3],
        });
      }
    }
  }
  return out;
}

/** Triangulated roof (XZ polygon at y = top). Returns triangle list with up normals. */
export function roofTriangles(b: Building): V3[][] {
  const poly = toCCW(b.footprint);
  const flat: number[] = [];
  for (const p of poly) flat.push(p[0], p[1]);
  const idx = earcut(flat, undefined, 2);
  const y = b.baseY + b.floors * b.floorHeight + b.parapet;
  const tris: V3[][] = [];
  for (let i = 0; i < idx.length; i += 3) {
    tris.push([
      [flat[idx[i] * 2], y, flat[idx[i] * 2 + 1]],
      [flat[idx[i + 1] * 2], y, flat[idx[i + 1] * 2 + 1]],
      [flat[idx[i + 2] * 2], y, flat[idx[i + 2] * 2 + 1]],
    ]);
  }
  return tris;
}

export interface RayHit {
  t: number;
  kind: 'wall' | 'roof' | 'ground';
  buildingId?: string;
  wallIndex?: number;
  point: V3;
  normal: V3;
}

/** Möller–Trumbore. Returns t or -1. */
function rayTri(orig: V3, dir: V3, a: V3, b: V3, c: V3): number {
  const e1 = sub(b, a);
  const e2 = sub(c, a);
  const p = cross(dir, e2);
  const det = dot(e1, p);
  if (Math.abs(det) < 1e-9) return -1;
  const inv = 1 / det;
  const tv = sub(orig, a);
  const uu = dot(tv, p) * inv;
  if (uu < 0 || uu > 1) return -1;
  const q = cross(tv, e1);
  const vv = dot(dir, q) * inv;
  if (vv < 0 || uu + vv > 1) return -1;
  const t = dot(e2, q) * inv;
  return t > 1e-4 ? t : -1;
}

export interface SceneGeometry {
  walls: Wall[];
  wallTris: { tri: [V3, V3, V3]; wall: Wall }[];
  roofTris: { tri: [V3, V3, V3]; buildingId: string }[];
  /** bounding box per building for early rejection */
  boxes: { id: string; min: V3; max: V3 }[];
  groundY: number;
}

export function buildSceneGeometry(buildings: Building[], groundY = 0): SceneGeometry {
  const walls: Wall[] = [];
  const wallTris: { tri: [V3, V3, V3]; wall: Wall }[] = [];
  const roofTris: { tri: [V3, V3, V3]; buildingId: string }[] = [];
  const boxes: { id: string; min: V3; max: V3 }[] = [];
  for (const b of buildings) {
    const ws = buildWalls(b);
    walls.push(...ws);
    for (const w of ws) {
      const a = w.origin;
      const b1 = add(w.origin, mul(w.u, w.width));
      const c = add(add(w.origin, mul(w.u, w.width)), mul(w.v, w.height));
      const d = add(w.origin, mul(w.v, w.height));
      wallTris.push({ tri: [a, b1, c], wall: w });
      wallTris.push({ tri: [a, c, d], wall: w });
    }
    for (const t of roofTriangles(b)) roofTris.push({ tri: [t[0], t[1], t[2]], buildingId: b.id });
    let mn: V3 = [Infinity, Infinity, Infinity];
    let mx: V3 = [-Infinity, -Infinity, -Infinity];
    for (const p of b.footprint) {
      mn[0] = Math.min(mn[0], p[0]);
      mn[2] = Math.min(mn[2], p[1]);
      mx[0] = Math.max(mx[0], p[0]);
      mx[2] = Math.max(mx[2], p[1]);
    }
    mn[1] = b.baseY;
    mx[1] = b.baseY + b.floors * b.floorHeight + b.parapet;
    boxes.push({ id: b.id, min: mn, max: [mx[0] + 0.01, mx[1], mx[2] + 0.01] });
  }
  return { walls, wallTris, roofTris, boxes, groundY };
}

function rayBox(orig: V3, dir: V3, mn: V3, mx: V3): boolean {
  let t0 = 0,
    t1 = Infinity;
  for (let i = 0; i < 3; i++) {
    const d = dir[i];
    if (Math.abs(d) < 1e-12) {
      if (orig[i] < mn[i] || orig[i] > mx[i]) return false;
    } else {
      let a = (mn[i] - orig[i]) / d;
      let b = (mx[i] - orig[i]) / d;
      if (a > b) [a, b] = [b, a];
      t0 = Math.max(t0, a);
      t1 = Math.min(t1, b);
      if (t0 > t1) return false;
    }
  }
  return true;
}

export function castRay(scene: SceneGeometry, orig: V3, dir: V3): RayHit | null {
  let best = Infinity;
  let hit: RayHit | null = null;

  // ground plane y = groundY
  if (dir[1] < -1e-6) {
    const t = (scene.groundY - orig[1]) / dir[1];
    if (t > 1e-4 && t < best) {
      best = t;
      hit = { t, kind: 'ground', point: add(orig, mul(dir, t)), normal: [0, 1, 0] };
    }
  }

  // early-reject buildings whose bounding box the ray misses
  const candidates = scene.boxes.filter((bx) => rayBox(orig, dir, bx.min, bx.max));
  if (candidates.length === 0) return hit;
  const candIds = new Set(candidates.map((c) => c.id));

  for (const wt of scene.wallTris) {
    if (!candIds.has(wt.wall.buildingId)) continue;
    const t = rayTri(orig, dir, wt.tri[0], wt.tri[1], wt.tri[2]);
    if (t > 0 && t < best) {
      best = t;
      hit = {
        t,
        kind: 'wall',
        buildingId: wt.wall.buildingId,
        wallIndex: wt.wall.edge,
        point: add(orig, mul(dir, t)),
        normal: wt.wall.n,
      };
    }
  }
  for (const rt of scene.roofTris) {
    if (!candIds.has(rt.buildingId)) continue;
    const t = rayTri(orig, dir, rt.tri[0], rt.tri[1], rt.tri[2]);
    if (t > 0 && t < best) {
      best = t;
      hit = {
        t,
        kind: 'roof',
        buildingId: rt.buildingId,
        point: add(orig, mul(dir, t)),
        normal: [0, 1, 0],
      };
    }
  }
  return hit;
}
