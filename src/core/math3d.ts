// 向量与通用数值工具（避免引入 three/math 等依赖，引擎可在 Node 单测）
import type { Vec3 } from './types';

export const v = (x = 0, y = 0, z = 0): Vec3 => [x, y, z];
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const dist = (a: Vec3, b: Vec3): number => len(sub(a, b));
export const normalize = (a: Vec3): Vec3 => {
  const l = len(a);
  return l < 1e-12 ? [0, 0, 1] : scale(a, 1 / l);
};
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
export const deg2rad = (d: number): number => (d * Math.PI) / 180;
export const rad2deg = (r: number): number => (r * 180) / Math.PI;

/** 以 z 为主轴，给定轴方向 axis 与参考 up，构造正交基 (xAxis, yAxis, zAxis) */
export function basisFromAxis(axis: Vec3, upHint: Vec3 = [0, 1, 0]): { xAxis: Vec3; yAxis: Vec3; zAxis: Vec3 } {
  const zAxis = normalize(axis);
  let xAxis = cross(upHint, zAxis);
  if (len(xAxis) < 1e-6) xAxis = cross([1, 0, 0], zAxis);
  xAxis = normalize(xAxis);
  const yAxis = normalize(cross(zAxis, xAxis));
  return { xAxis, yAxis, zAxis };
}

/** 世界方向 d 转到灯具局部坐标后的 (theta, phi)，theta∈[0,π]，phi∈[0,2π) */
export function directionToLocalAngles(d: Vec3, xAxis: Vec3, yAxis: Vec3, zAxis: Vec3): { theta: number; phi: number } {
  const lx = dot(d, xAxis);
  const ly = dot(d, yAxis);
  const lz = dot(d, zAxis);
  const theta = Math.acos(clamp(lz, -1, 1));
  let phi = Math.atan2(ly, lx);
  if (phi < 0) phi += Math.PI * 2;
  return { theta, phi };
}

/** 双线性采样，支持嵌套二维 number[][]、扁平一维 number[] 与 Float32Array */
export function sampleGrid2D(
  grid: Float32Array | number[][] | number[],
  rows: number,
  cols: number,
  rowT: number,
  colT: number,
): number {
  const rf = clamp(rowT, 0, 1) * (rows - 1);
  const cf = clamp(colT, 0, 1) * (cols - 1);
  const r0 = Math.floor(rf);
  const c0 = Math.floor(cf);
  const r1 = Math.min(r0 + 1, rows - 1);
  const c1 = Math.min(c0 + 1, cols - 1);
  const tr = rf - r0;
  const tc = cf - c0;
  // 支持嵌套二维数组（number[][]）、扁平一维数组（number[]）与 Float32Array
  const nested = Array.isArray(grid) && Array.isArray((grid as unknown[])[0]);
  const get = (r: number, c: number): number => {
    if (nested) return (grid as number[][])[r][c];
    if (Array.isArray(grid)) return (grid as number[])[r * cols + c];
    return (grid as Float32Array)[r * cols + c];
  };
  const v00 = get(r0, c0);
  const v01 = get(r0, c1);
  const v10 = get(r1, c0);
  const v11 = get(r1, c1);
  return lerp(lerp(v00, v01, tc), lerp(v10, v11, tc), tr);
}

/** 角度数组（升序）中的归一化位置 t */
export function angleT(angles: number[], deg: number): number {
  if (deg <= angles[0]) return 0;
  if (deg >= angles[angles.length - 1]) return 1;
  for (let i = 0; i < angles.length - 1; i++) {
    if (deg >= angles[i] && deg <= angles[i + 1]) {
      return (i + (deg - angles[i]) / (angles[i + 1] - angles[i])) / (angles.length - 1);
    }
  }
  return 1;
}

/** CCT(开尔文) → 线性 RGB（Tanner Helland 近似，结果归一化） */
export function cctToRgb(kelvin: number): Vec3 {
  const t = clamp(kelvin, 1000, 40000) / 100;
  let r: number;
  let g: number;
  let b: number;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    b = 255;
  }
  // sRGB → 线性
  const s2l = (c: number): number => {
    const x = clamp(c, 0, 255) / 255;
    return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  };
  return normalize([s2l(r), s2l(g), s2l(b)]) as Vec3;
}
