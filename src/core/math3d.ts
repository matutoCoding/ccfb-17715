import type { Vec3 } from "./types";

export const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
export const clone = (a: Vec3): Vec3 => ({ x: a.x, y: a.y, z: a.z });
export const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const scale = (a: Vec3, s: number): Vec3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });
export const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export const len = (a: Vec3): number => Math.hypot(a.x, a.y, a.z);
export const dist = (a: Vec3, b: Vec3): number => len(sub(a, b));
export const normalize = (a: Vec3): Vec3 => {
  const l = len(a);
  return l > 1e-12 ? scale(a, 1 / l) : { x: 0, y: 0, z: 0 };
};
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
export const deg2rad = (d: number): number => (d * Math.PI) / 180;
export const rad2deg = (r: number): number => (r * 180) / Math.PI;

/** 线性插值查找（表已按 x 升序），越界取端点值 */
export function interp1(xs: number[], ys: number[], x: number): number {
  if (x <= xs[0]) return ys[0];
  const n = xs.length;
  if (x >= xs[n - 1]) return ys[n - 1];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid;
    else hi = mid;
  }
  const t = (x - xs[lo]) / (xs[hi] - xs[lo]);
  return lerp(ys[lo], ys[hi], t);
}

/** 双线性插值（IES 坎德拉表：行=水平角，列=垂直角） */
export function interp2(
  horiz: number[],
  vert: number[],
  table: number[][],
  h: number,
  theta: number
): number {
  if (horiz.length === 1) {
    // 旋转对称：只有一行，直接做垂直角一维插值
    return interp1(vert, table[0], theta);
  }
  const hi = wrapIndex(horiz, h);
  const v0 = interp1(vert, table[hi.i0], theta);
  const v1 = interp1(vert, table[hi.i1], theta);
  return lerp(v0, v1, hi.t);
}

function wrapIndex(xs: number[], x: number) {
  const n = xs.length;
  if (n === 1) return { i0: 0, i1: 0, t: 0 };
  const span = xs[n - 1] - xs[0];
  let xx = ((x - xs[0]) % span + span) % span + xs[0];
  let i = 0;
  while (i < n - 2 && xs[i + 1] <= xx) i++;
  const t = (xx - xs[i]) / (xs[i + 1] - xs[i]);
  return { i0: i, i1: i + 1, t };
}

/** 角度差，结果落到 [-180,180] */
export function angleDelta(a: number, b: number): number {
  let d = ((a - b + 540) % 360) - 180;
  return d;
}
