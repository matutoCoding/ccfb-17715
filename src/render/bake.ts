/**
 * Per-wall illuminance baking for the GPU.
 *
 * This module is the bridge between the CPU physics engine and the shader: the
 * SAME `evalLight` used by the reports fills these tiles, so what the preview
 * shows and what the compliance report states come from one dataset.
 *
 * Eight light groups are addressed: tile0's RGBA holds groups 0-3, tile1's RGBA
 * holds groups 4-7. The fragment shader multiplies each tile's channels by that
 * group's timeline colour and level.
 */

import type { LightEnv, PreparedLight } from '../core/analysis';
import type { Wall } from '../core/geometry';
import { clamp } from '../core/math';
import { evalLight } from '../core/analysis';

/** Float32 -> IEEE 754 half-float bits, for upload to a filterable GPU texture. */
const _f32 = new Float32Array(1);
const _u32 = new Uint32Array(_f32.buffer);
export function f32ToF16(v: number): number {
  _f32[0] = v;
  const x = _u32[0];
  const sign = (x >>> 16) & 0x8000;
  let exp = (x >>> 23) & 0xff;
  let mant = x & 0x7fffff;
  if (exp === 0xff) return sign | 0x7c00 | (mant ? 0x200 : 0);
  let e = exp - 127 + 15;
  if (e >= 0x1f) return sign | 0x7c00;
  if (e <= 0) {
    if (e < -10) return sign;
    mant = (mant | 0x800000) >>> (1 - e);
    return sign | (mant >>> 13);
  }
  return sign | (e << 10) | (mant >>> 13);
}

export function toHalf(data: Float32Array): Uint16Array {
  const out = new Uint16Array(data.length);
  for (let i = 0; i < data.length; i++) out[i] = f32ToF16(data[i]);
  return out;
}

export const BAKE_GROUPS = 8;

export interface BakedWall {
  key: string;
  w: number;
  h: number;
  /** RGBA lux: groups 0..3 */
  tile0: Float32Array;
  /** RGBA lux: groups 4..7 */
  tile1: Float32Array;
  maxLux: number;
  avgLux: number;
  /** max per group, for exposure auto-fit */
  groupMax: Float32Array;
}

/** Group -> slot index. Deterministic; the shader assumes slots 0..7. */
export function makeGroupResolver(groupOrder: string[]) {
  const index = new Map<string, number>();
  const order: string[] = [];
  for (const g of groupOrder) {
    if (!index.has(g) && order.length < BAKE_GROUPS) {
      index.set(g, order.length);
      order.push(g);
    }
  }
  return {
    order,
    slotOf(group: string): number {
      let s = index.get(group);
      if (s === undefined) {
        if (order.length < BAKE_GROUPS) {
          s = order.length;
          index.set(group, s);
          order.push(group);
        } else {
          s = BAKE_GROUPS - 1; // overflow onto the last slot
        }
      }
      return s;
    },
  };
}

function texelDim(metres: number, max: number, minTexels: number): number {
  // ~4 texels per metre, clamped to powers of two between 8 and `max`
  const ideal = clamp(Math.round(metres * 4), minTexels, max);
  const p = Math.pow(2, Math.round(Math.log2(Math.max(minTexels, ideal))));
  return clamp(p, 8, max);
}

export function bakeWall(
  wall: Wall,
  lights: PreparedLight[],
  slotOf: (group: string) => number,
): BakedWall {
  const w = texelDim(wall.width, 256, 16);
  const h = texelDim(wall.height, 256, 16);
  const n = w * h;
  const tile0 = new Float32Array(n * 4);
  const tile1 = new Float32Array(n * 4);
  const groupMax = new Float32Array(BAKE_GROUPS);
  let maxLux = 0;
  let sum = 0;

  const [nx, ny, nz] = wall.n;
  const [ux, , uz] = wall.u;
  const ox = wall.origin[0],
    oy = wall.baseY,
    oz = wall.origin[2];
  const du = wall.width / w;
  const dv = wall.height / h;
  const slots = new Int32Array(lights.length);
  for (let k = 0; k < lights.length; k++) slots[k] = slotOf(lights[k].group);

  for (let j = 0; j < h; j++) {
    const py = oy + (j + 0.5) * dv;
    for (let i = 0; i < w; i++) {
      const u = (i + 0.5) * du;
      const px = ox + ux * u;
      const pz = oz + uz * u;
      let g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0;
      let total = 0;
      const nrm: [number, number, number] = [nx, ny, nz];
      for (let k = 0; k < lights.length; k++) {
        const lg = lights[k];
        const dx = px - lg.pos[0],
          dy = py - lg.pos[1],
          dz = pz - lg.pos[2];
        if (dx * dx + dy * dy + dz * dz > 90_000) continue; // 300 m
        const E = evalLight(lg, [px, py, pz], nrm);
        if (E < 1e-6) continue;
        total += E;
        switch (slots[k]) {
          case 0: g0 += E; break;
          case 1: g1 += E; break;
          case 2: g2 += E; break;
          case 3: g3 += E; break;
          case 4: g4 += E; break;
          case 5: g5 += E; break;
          case 6: g6 += E; break;
          case 7: g7 += E; break;
        }
      }
      const o = (j * w + i) * 4;
      tile0[o] = g0;
      tile0[o + 1] = g1;
      tile0[o + 2] = g2;
      tile0[o + 3] = g3;
      tile1[o] = g4;
      tile1[o + 1] = g5;
      tile1[o + 2] = g6;
      tile1[o + 3] = g7;
      if (g0 > groupMax[0]) groupMax[0] = g0;
      if (g1 > groupMax[1]) groupMax[1] = g1;
      if (g2 > groupMax[2]) groupMax[2] = g2;
      if (g3 > groupMax[3]) groupMax[3] = g3;
      if (g4 > groupMax[4]) groupMax[4] = g4;
      if (g5 > groupMax[5]) groupMax[5] = g5;
      if (g6 > groupMax[6]) groupMax[6] = g6;
      if (g7 > groupMax[7]) groupMax[7] = g7;
      if (total > maxLux) maxLux = total;
      sum += total;
    }
  }
  return {
    key: `${wall.buildingId}#${wall.edge}`,
    w,
    h,
    tile0,
    tile1,
    maxLux,
    avgLux: sum / n,
    groupMax,
  };
}

/** True when some fixture is plausibly aimed at this wall. */
function wallIsLit(wall: Wall, lights: PreparedLight[]): boolean {
  const cx = wall.origin[0] + wall.u[0] * wall.width * 0.5;
  const cz = wall.origin[2] + wall.u[2] * wall.width * 0.5;
  for (const l of lights) {
    const dx = cx - l.pos[0];
    const dz = cz - l.pos[2];
    const dh = dx * dx + dz * dz;
    if (dh > 90_000) continue;
    // the wall faces the light
    if (-(wall.n[0] * dx + wall.n[2] * dz) > -2) return true;
  }
  return false;
}

export function bakeWalls(
  walls: Wall[],
  env: LightEnv,
  groupOrder: string[],
): { baked: Map<string, BakedWall>; groupOrder: string[] } {
  const resolver = makeGroupResolver(groupOrder);
  const baked = new Map<string, BakedWall>();
  for (const w of walls) {
    if (!wallIsLit(w, env.lights)) continue;
    baked.set(`${w.buildingId}#${w.edge}`, bakeWall(w, env.lights, resolver.slotOf));
  }
  return { baked, groupOrder: resolver.order };
}
