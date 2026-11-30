import type { IesFile } from './ies';
import { Photometry } from './photometry';
import type { V3 } from './math';
import { basisFromAim, type Basis, sub, dot, mul, norm, len, DEG, RAD } from './math';

export type FixtureKind = 'flood' | 'wash' | 'linear' | 'point';

export interface LuminaireType {
  id: string;
  name: string;
  brand: string;
  kind: FixtureKind;
  ies: IesFile;
  /** derived */
  photometry: Photometry;
  /** watts at full output */
  power: number;
  /** rated lumens (from IES), or scaled */
  lumens: number;
  /** CCT presets, K */
  cct: number;
  /** RGB modes supported */
  rgb: boolean;
  /** beam description for the UI */
  beamAngle: number;
  /** IES text so the design file is self-contained */
  iesText: string;
  /** body length for linear fixtures, m */
  length: number;
  ip: string;
  /** thumbs-up guidance from IES mounted vertically */
  notes: string;
}

export interface Fixture {
  id: string;
  typeId: string;
  position: V3;
  /** unit aim vector (optical axis) */
  aim: V3;
  /** azimuth reference for the photometric 0° plane */
  azRef: V3;
  /** 0..1 electronic dimming */
  dim: number;
  /** ganged group id, drives the timeline */
  group: string;
  /** static tint override; when set, overrides the type CCT */
  tint?: [number, number, number];
  /** mounting host for editing/deletion cascades */
  host: { buildingId: string; wallIndex: number; u: number; v: number } | null;
  /** linear fixtures: run length along the wall */
  span?: number;
  enabled: boolean;
}

export function makeBasis(f: Fixture): Basis {
  return basisFromAim(f.aim, f.azRef);
}

/**
 * Illuminance at a point produced by one fixture.
 * E = I(gamma, phi) * cos(theta) / r^2   [lux], with I in candela, r in metres.
 */
export function illuminanceAt(
  f: Fixture,
  type: LuminaireType,
  p: V3,
  n: V3,
  basis?: Basis,
): number {
  if (!f.enabled || f.dim <= 0) return 0;
  const toP = sub(p, f.position);
  const r2 = dot(toP, toP);
  if (r2 < 1e-6) return 0;
  const r = Math.sqrt(r2);
  const d = mul(toP, 1 / r); // luminaire -> point direction
  // cosine at the receiving surface
  const cosT = -dot(n, d);
  if (cosT <= 0) return 0;
  const b = basis ?? makeBasis(f);
  // local direction in the IES frame: X*lx + Y*ly + Z*lz
  const lx = dot(d, b.X);
  const ly = dot(d, b.Y);
  const lz = dot(d, b.Z);
  const gamma = Math.acos(Math.max(-1, Math.min(1, -ly))) * RAD;
  let phi = Math.atan2(lx, lz) * RAD;
  if (phi < 0) phi += 360;
  const I = type.photometry.candelaAt(gamma, phi) * f.dim;
  return (I * cosT) / r2;
}

/** Vector from fixture toward a world point. */
export function aimToward(from: V3, to: V3): V3 {
  const d = sub(to, from);
  const l = len(d);
  return l < 1e-9 ? [0, -1, 0] : [d[0] / l, d[1] / l, d[2] / l];
}

/** Approximate beam angle (full angle at 50% of peak) for display. */
export function beamAngleOf(p: Photometry): number {
  // locate the true peak over the whole distribution, not just one plane
  let bestPhi = 0;
  let bestGamma = 0;
  let bestI = -1;
  for (let g = 0; g <= 170; g += 2) {
    for (let phi = 0; phi < 360; phi += 5) {
      const i = p.candelaAt(g, phi);
      if (i > bestI) {
        bestI = i;
        bestPhi = phi;
        bestGamma = g;
      }
    }
  }
  if (bestI <= 0) return 0;
  // walk out from the peak in the vertical plane until the 50% crossing
  let lo = bestGamma;
  let hi = bestGamma;
  for (let g = bestGamma; g >= 0; g -= 0.5) {
    if (p.candelaAt(g, bestPhi) < bestI * 0.5) break;
    lo = g;
  }
  for (let g = bestGamma; g <= 180; g += 0.5) {
    if (p.candelaAt(g, bestPhi) < bestI * 0.5) break;
    hi = g;
  }
  return hi - lo;
}

/** Distance-based irradiance helper used by tests and the "hand calc" panel. */
export function inverseSquare(intensity: number, distance: number): number {
  return intensity / (distance * distance);
}
