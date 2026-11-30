import type { IesFile } from './ies';
import { clamp, DEG, RAD, type V3, norm, add, mul, sub, dot, cross, len } from './math';

/**
 * Photometric distribution backed by an LM-63 Type C grid.
 *
 * All public angles are degrees, gamma measured from nadir (IES convention),
 * phi measured from the 0° plane (IES convention).
 *
 * Interpolation is bilinear over the file's own grid, with horizontal-angle
 * symmetry folding derived from the grid span (90° = quadrant, 180° = bilateral,
 * 360° = none, single column = axially symmetric).
 */
export class Photometry {
  readonly ies: IesFile;
  readonly vertical: Float64Array;
  readonly horizontal: Float64Array;
  readonly nV: number;
  readonly nH: number;
  /** candela values, scaled by multiplier */
  readonly candela: Float64Array;
  readonly ratedLumens: number;
  readonly watts: number;
  readonly maxCandela: number;
  /** integral of the distribution over the full sphere, lumens */
  readonly fluxFromDistribution: number;

  constructor(ies: IesFile) {
    this.ies = ies;
    this.nV = ies.vertical.length;
    this.nH = ies.horizontal.length;
    this.vertical = Float64Array.from(ies.vertical);
    this.horizontal = Float64Array.from(ies.horizontal);
    const m = ies.multiplier || 1;
    this.candela = new Float64Array(this.nV * this.nH);
    for (let h = 0; h < this.nH; h++) {
      for (let v = 0; v < this.nV; v++) {
        this.candela[h * this.nV + v] = ies.candela[h][v] * m;
      }
    }
    this.ratedLumens = ies.numLamps * ies.lumensPerLamp * ies.ballastFactor;
    this.watts = ies.inputWatts && ies.inputWatts > 0 ? ies.inputWatts : 0;

    let mx = 0;
    for (let i = 0; i < this.candela.length; i++) mx = Math.max(mx, this.candela[i]);
    this.maxCandela = mx;
    this.fluxFromDistribution = this.integrateFlux();
  }

  /** Fold a phi into the file's own horizontal span using its symmetry. */
  private foldPhi(phi: number): number {
    if (this.nH === 1) return this.horizontal[0];
    const h0 = this.horizontal[0];
    const hLast = this.horizontal[this.nH - 1];
    const span = hLast - h0;
    let p = (((phi - h0) % 360) + 360) % 360;
    if (span <= 90 + 1e-6) {
      // quadrant symmetry: mirror at 90, 180, 270
      p = p % 180;
      if (p > 90) p = 180 - p;
      return h0 + p;
    }
    if (span <= 180 + 1e-6) {
      // bilateral symmetry about h0..h0+180
      if (p > 180) p = 360 - p;
      return h0 + p;
    }
    // full or partial revolution: treat as periodic, clamp at the ends
    return h0 + Math.min(p, span);
  }

  /** Bilinear candela lookup. */
  candelaAt(gamma: number, phi: number): number {
    const v = this.vertical;
    const h = this.horizontal;
    // find vertical bracket
    let vi = 0;
    if (gamma <= v[0]) vi = 0;
    else if (gamma >= v[this.nV - 1]) vi = this.nV - 2;
    else {
      let lo = 0,
        hi = this.nV - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (v[mid] <= gamma) lo = mid;
        else hi = mid;
      }
      vi = lo;
    }
    const vf = this.nV === 1 ? 0 : clamp((gamma - v[vi]) / (v[vi + 1] - v[vi] || 1), 0, 1);

    const pf = this.foldPhi(phi);
    let hi2 = 0;
    if (this.nH === 1) hi2 = 0;
    else if (pf <= h[0]) hi2 = 0;
    else if (pf >= h[this.nH - 1]) hi2 = this.nH - 2;
    else {
      let lo = 0,
        hi = this.nH - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (h[mid] <= pf) lo = mid;
        else hi = mid;
      }
      hi2 = lo;
    }
    const hf = this.nH === 1 ? 0 : clamp((pf - h[hi2]) / (h[hi2 + 1] - h[hi2] || 1), 0, 1);

    const v1 = Math.min(vi + 1, this.nV - 1);
    const h1 = Math.min(hi2 + 1, this.nH - 1);
    const c00 = this.candela[hi2 * this.nV + vi];
    const c01 = this.candela[hi2 * this.nV + v1];
    const c10 = this.candela[h1 * this.nV + vi];
    const c11 = this.candela[h1 * this.nV + v1];
    return (
      c00 * (1 - vf) * (1 - hf) +
      c01 * vf * (1 - hf) +
      c10 * (1 - vf) * hf +
      c11 * vf * hf
    );
  }

  /** Kelvin-scaled intensity: LEDs dim linearly with dimming factor. */
  intensity(gamma: number, phi: number, dim: number): number {
    return this.candelaAt(gamma, phi) * dim;
  }

  /** Integrate I(g,p) sin(g) dg dp over the full sphere -> lumens. */
  private integrateFlux(): number {
    const nV = 256;
    const nH = 256;
    let flux = 0;
    const dg = Math.PI / nV;
    const dp = (2 * Math.PI) / nH;
    for (let i = 0; i < nV; i++) {
      const g = ((i + 0.5) * dg) * RAD;
      const sg = Math.sin(g * DEG);
      let ring = 0;
      for (let j = 0; j < nH; j++) {
        const p = (j + 0.5) * dp * RAD;
        ring += this.candelaAt(g, p);
      }
      flux += ring * sg * dg * dp;
    }
    return flux;
  }

  /** Fraction of emitted flux below the horizontal plane (gamma <= 90°). */
  downlightFraction(): number {
    const nV = 256,
      nH = 128;
    let down = 0,
      total = 0;
    const dg = Math.PI / nV;
    const dp = (2 * Math.PI) / nH;
    for (let i = 0; i < nV; i++) {
      const g = ((i + 0.5) * dg) * RAD;
      const sg = Math.sin(g * DEG);
      let ring = 0;
      for (let j = 0; j < nH; j++) ring += this.candelaAt(g, (j + 0.5) * dp * RAD);
      const f = ring * sg * dg * dp;
      total += f;
      if (g < 90) down += f;
    }
    return total > 0 ? down / total : 0;
  }

  /** Sampling table used to draw physically-weighted rays (for spill analysis). */
  buildSampler(nV = 180, nH = 360): FluxSampler {
    const weights = new Float64Array(nV * nH);
    let acc = 0;
    const cdf = new Float64Array(nV * nH);
    const dg = Math.PI / nV;
    const dp = (2 * Math.PI) / nH;
    const gCenter = new Float64Array(nV);
    for (let i = 0; i < nV; i++) gCenter[i] = (i + 0.5) * dg * RAD;
    for (let i = 0; i < nV; i++) {
      const sg = Math.sin(gCenter[i] * DEG);
      for (let j = 0; j < nH; j++) {
        const p = (j + 0.5) * dp * RAD;
        const w = this.candelaAt(gCenter[i], p) * sg;
        const idx = i * nH + j;
        weights[idx] = w;
        acc += w;
        cdf[idx] = acc;
      }
    }
    return { cdf, total: acc, nV, nH, gCenter, dg, dp, pCenterDeg: (j: number) => (j + 0.5) * dp * RAD };
  }

  /** Sample a local direction weighted by the luminous intensity distribution. */
  static sampleLocal(s: FluxSampler, u: number): { gamma: number; phi: number } {
    const target = u * s.total;
    // binary search the cdf
    let lo = 0,
      hi = s.cdf.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (s.cdf[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    const i = Math.floor(lo / s.nH);
    const j = lo % s.nH;
    const g = s.gCenter[i] + (Math.random() - 0.5) * s.dg * RAD;
    const p = j * s.dp * RAD + Math.random() * s.dp * RAD;
    return { gamma: clamp(g, 0, 180), phi: (((p % 360) + 360) % 360) };
  }
}

export interface FluxSampler {
  cdf: Float64Array;
  total: number;
  nV: number;
  nH: number;
  gCenter: Float64Array;
  dg: number;
  dp: number;
  pCenterDeg: (j: number) => number;
}

/** Convert an IES local (gamma, phi) to a local direction vector (IES frame). */
export function anglesToLocal(gammaDeg: number, phiDeg: number): V3 {
  const g = gammaDeg * DEG;
  const p = phiDeg * DEG;
  const sg = Math.sin(g);
  // IES: nadir = (0,-1,0); gamma=90 in the phi direction
  return [sg * Math.sin(p), -Math.cos(g), sg * Math.cos(p)];
}

/** Direction in world space from a photometric local direction and a basis. */
export function localToWorld(local: V3, basis: { X: V3; Y: V3; Z: V3 }): V3 {
  return norm(
    add(add(mul(basis.X, local[0]), mul(basis.Y, local[1])), mul(basis.Z, local[2])),
  );
}
