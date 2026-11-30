export type V3 = [number, number, number];

export const v3 = (x: number, y: number, z: number): V3 => [x, y, z];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V3): V3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const lerp3 = (a: V3, b: V3, t: number): V3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
export const dist = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;

/** Orthonormal basis from an aim vector and an azimuth reference. */
export interface Basis {
  X: V3;
  Y: V3;
  Z: V3;
}

/**
 * Build a luminaire local basis.
 * Optical axis (IES nadir, local -Y) points along `aim`.
 * Local +Z (IES 0° azimuth plane) is `azRef` projected perpendicular to aim.
 */
export function basisFromAim(aim: V3, azRef: V3 = [0, 1, 0]): Basis {
  const a = norm(aim);
  const Y: V3 = [-a[0], -a[1], -a[2]];
  let z = sub(azRef, mul(a, dot(azRef, a)));
  if (len(z) < 1e-6) {
    const alt: V3 = Math.abs(a[1]) > 0.9 ? [0, 0, 1] : [1, 0, 0];
    z = sub(alt, mul(a, dot(alt, a)));
  }
  const Z = norm(z);
  const X = norm(cross(Y, Z));
  return { X, Y, Z };
}

/** Local direction -> (gamma deg from nadir, phi deg azimuth). */
export function localDirToAngles(local: V3): { gamma: number; phi: number } {
  const l = norm(local);
  const gamma = Math.acos(clamp(-l[1], -1, 1)) * RAD;
  let phi = Math.atan2(l[0], l[2]) * RAD;
  if (phi < 0) phi += 360;
  return { gamma, phi };
}
