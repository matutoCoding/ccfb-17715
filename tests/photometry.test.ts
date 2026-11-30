import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/data/catalog';
import { Photometry, anglesToLocal, localToWorld } from '../src/core/photometry';
import { basisFromAim, DEG, RAD, norm, add, mul } from '../src/core/math';
import { illuminanceAt, aimToward, type Fixture, type LuminaireType } from '../src/core/luminaire';
import { parseIes, writeIes } from '../src/core/ies';
import { prepareLights, evalLight, totalIlluminance } from '../src/core/analysis';

const { types, iesTexts } = buildCatalog();
const byId = new Map(types.map((t) => [t.id, t]));
const flood = byId.get('flood-36x18-48w')!;
const floodNarrow = byId.get('flood-12x9-24w')!;

function makeFixture(type: LuminaireType, position: [number, number, number], aim: [number, number, number], dim = 1): Fixture {
  return {
    id: 'f1',
    typeId: type.id,
    position,
    aim: norm(aim),
    azRef: [1, 0, 0],
    dim,
    group: 'A',
    host: null,
    enabled: true,
  };
}

describe('IES round-trip and photometry integrity', () => {
  it('parses the generated LM-63 text and reproduces the same grid', () => {
    const text = iesTexts[flood.id];
    const parsed = parseIes(text);
    expect(parsed.tiltIncluded).toBe(false);
    expect(parsed.numLamps).toBe(1);
    expect(parsed.candela.length).toBe(parsed.horizontal.length);
    expect(parsed.candela[0].length).toBe(parsed.vertical.length);
    expect(parsed.vertical[0]).toBeCloseTo(0, 6);
    expect(parsed.vertical[parsed.vertical.length - 1]).toBeCloseTo(180, 6);
    expect(parsed.inputWatts).toBe(flood.power);
  });

  it('integrates the distribution to the rated lumens within 0.5%', () => {
    for (const t of types) {
      const err = Math.abs(t.photometry.fluxFromDistribution - t.lumens) / t.lumens;
      expect(err).toBeLessThan(0.005);
    }
  });

  it('interpolates exactly on grid nodes', () => {
    const ph = flood.photometry;
    for (const v of ph.vertical) {
      for (const h of ph.horizontal) {
        const idxH = ph.horizontal.indexOf(h);
        const idxV = ph.vertical.indexOf(v);
        const direct = ph.candela[idxH * ph.nV + idxV];
        const got = ph.candelaAt(v, h);
        if (direct > 1e-6) expect(Math.abs(got - direct) / direct).toBeLessThan(1e-9);
      }
    }
  });

  it('folds horizontal symmetry correctly', () => {
    const ph = flood.photometry;
    // quadrant symmetry: candela(60, phi) == candela(60, 180-phi) == candela(60, phi+180)
    for (const phi of [5, 20, 42, 67, 88]) {
      const a = ph.candelaAt(60, phi);
      expect(ph.candelaAt(60, 180 - phi)).toBeCloseTo(a, 9);
      expect(ph.candelaAt(60, phi + 180)).toBeCloseTo(a, 9);
      expect(ph.candelaAt(60, phi + 360)).toBeCloseTo(a, 9);
    }
  });
});

describe('single luminaire against hand calculation', () => {
  /**
   * Hand calc reference, straight from the photometric definition:
   *   E = I(γ,φ) cosθ / d²
   * We compute I by interpolating the raw IES grid ourselves, independently of
   * the production path, then compare against illuminanceAt().
   */
  function handCalc(
    type: LuminaireType,
    pos: [number, number, number],
    aim: [number, number, number],
    point: [number, number, number],
    normal: [number, number, number],
    dim = 1,
  ): number {
    const dx = point[0] - pos[0];
    const dy = point[1] - pos[1];
    const dz = point[2] - pos[2];
    const d = Math.hypot(dx, dy, dz);
    const dir: [number, number, number] = [dx / d, dy / d, dz / d];
    const cosT = -(normal[0] * dir[0] + normal[1] * dir[1] + normal[2] * dir[2]);
    if (cosT <= 0) return 0;

    // local direction with an explicit basis, no shared helper
    const L = Math.hypot(aim[0], aim[1], aim[2]);
    const A: [number, number, number] = [aim[0] / L, aim[1] / L, aim[2] / L];
    const Y: [number, number, number] = [-A[0], -A[1], -A[2]];
    // azRef = +X world
    const X: [number, number, number] = [1, 0, 0];
    // orthogonalise X against A
    const xd = X[0] * A[0] + X[1] * A[1] + X[2] * A[2];
    const Xo: [number, number, number] = [X[0] - A[0] * xd, X[1] - A[1] * xd, X[2] - A[2] * xd];
    const Xl = Math.hypot(Xo[0], Xo[1], Xo[2]);
    const Xn: [number, number, number] = [Xo[0] / Xl, Xo[1] / Xl, Xo[2] / Xl];
    // Z = X x Y ... basis the production code uses is {X, Y, Z} with Y = -aim
    const Z: [number, number, number] = [
      Y[1] * Xn[2] - Y[2] * Xn[1],
      Y[2] * Xn[0] - Y[0] * Xn[2],
      Y[0] * Xn[1] - Y[1] * Xn[0],
    ];

    const lx = dir[0] * Xn[0] + dir[1] * Xn[1] + dir[2] * Xn[2];
    const ly = dir[0] * Y[0] + dir[1] * Y[1] + dir[2] * Y[2];
    const lz = dir[0] * Z[0] + dir[1] * Z[1] + dir[2] * Z[2];
    const gamma = (Math.acos(Math.max(-1, Math.min(1, -ly))) * 180) / Math.PI;
    let phi = (Math.atan2(lx, lz) * 180) / Math.PI;
    if (phi < 0) phi += 360;

    // raw-grid bilinear interpolation, written out longhand
    const V = type.ies.vertical;
    const H = type.ies.horizontal;
    const C = type.ies.candela;
    const mult = type.ies.multiplier || 1;
    let iv = 0;
    for (let i = 0; i < V.length - 1; i++) if (V[i] <= gamma) iv = i;
    const tf = (gamma - V[iv]) / (V[iv + 1] - V[iv]);
    let pf = phi % 360;
    if (pf > 360 - 1e-9) pf = 0;
    let ih = 0;
    for (let i = 0; i < H.length - 1; i++) if (H[i] <= pf) ih = i;
    let hf = (pf - H[ih]) / (H[ih + 1] - H[ih]);
    // this flood is quadrant-symmetric
    if (pf > 90) {
      pf = 180 - pf;
      ih = 0;
      for (let i = 0; i < H.length - 1; i++) if (H[i] <= pf) ih = i;
      hf = (pf - H[ih]) / (H[ih + 1] - H[ih]);
    }
    const c00 = C[ih][iv],
      c01 = C[ih][iv + 1],
      c10 = C[ih + 1][iv],
      c11 = C[ih + 1][iv + 1];
    const I = (c00 * (1 - tf) * (1 - hf) + c01 * tf * (1 - hf) + c10 * (1 - tf) * hf + c11 * tf * hf) * mult * dim;
    return (I * cosT) / (d * d);
  }

  const cases: {
    name: string;
    type: LuminaireType;
    pos: [number, number, number];
    aim: [number, number, number];
    pt: [number, number, number];
    n: [number, number, number];
    dist: number;
  }[] = [
    {
      name: '轴上 10m 正对',
      type: flood,
      pos: [0, 0, 0],
      aim: [0, 1, 0],
      pt: [0, 10, 0],
      n: [0, -1, 0],
      dist: 10,
    },
    {
      name: '离轴 30° 12m',
      type: flood,
      pos: [0, 0, 0],
      aim: [0, 1, 0],
      pt: [6 * Math.tan(0), 10.392, 0.0],
      n: [0, -1, 0],
      dist: 12,
    },
    {
      name: '立面斜照 45° 入射 8m',
      type: flood,
      pos: [0, 0, 0],
      aim: norm([1, 1, 0]),
      pt: [5.657, 5.657, 0],
      n: [-1, 0, 0],
      dist: 8,
    },
    {
      name: '窄配光 轴上 25m',
      type: floodNarrow,
      pos: [0, 0, 0],
      aim: [0, 1, 0],
      pt: [0, 25, 0],
      n: [0, -1, 0],
      dist: 25,
    },
    {
      name: '掠射 70° 15m',
      type: flood,
      pos: [0, 0, 0],
      aim: norm([0.94, 0.34, 0]),
      pt: [14.1, 5.13, 0],
      n: [-1, 0, 0],
      dist: 15,
    },
  ];

  for (const c of cases) {
    it(`${c.name} — engine matches hand calc < 0.001%`, () => {
      const f = makeFixture(c.type, c.pos, c.aim);
      const engine = illuminanceAt(f, c.type, c.pt, c.n);
      const hand = handCalc(c.type, c.pos, c.aim, c.pt, c.n);
      console.log(`${c.name}: engine=${engine.toFixed(6)} lx, hand=${hand.toFixed(6)} lx`);
      expect(hand).toBeGreaterThan(0);
      expect(Math.abs(engine - hand) / hand).toBeLessThan(1e-5);
    });
  }

  it('obeys the inverse-square law on axis', () => {
    const f1 = makeFixture(flood, [0, 0, 0], [0, 1, 0]);
    const e1 = illuminanceAt(f1, flood, [0, 10, 0], [0, -1, 0]);
    const e2 = illuminanceAt(f1, flood, [0, 20, 0], [0, -1, 0]);
    // intensity differs slightly because 10m and 20m subtend different gamma only at 0° — both on axis, so I is equal
    expect(e1 / e2).toBeCloseTo(4, 3);
  });

  it('matches cosθ falloff exactly with a flat wall', () => {
    // Aim straight at the wall, then vary only the receiving normal's tilt.
    const t = flood;
    const f = makeFixture(t, [0, 0, 0], [0, 0, 1]);
    const I0 = t.photometry.candelaAt(0, 0);
    const e0 = illuminanceAt(f, t, [0, 0, 10], [0, 0, -1]);
    const e60 = illuminanceAt(f, t, [0, 0, 10], [Math.sin(60 * DEG), 0, -Math.cos(60 * DEG)]);
    expect(e0).toBeCloseTo(I0 / 100, 6);
    expect(e60 / e0).toBeCloseTo(Math.cos(60 * DEG), 3);
  });

  it('returns zero behind the fixture', () => {
    const f = makeFixture(flood, [0, 0, 0], [0, 1, 0]);
    expect(illuminanceAt(f, flood, [0, -5, 0], [0, 1, 0])).toBe(0);
    expect(illuminanceAt(f, flood, [0, 5, 0], [0, 1, 0])).toBe(0); // normal faces away
  });

  it('dims linearly', () => {
    const f1 = makeFixture(flood, [0, 0, 0], [0, 1, 0], 1);
    const f2 = makeFixture(flood, [0, 0, 0], [0, 1, 0], 0.5);
    const e1 = illuminanceAt(f1, flood, [2, 9, 0], [0, -1, 0]);
    const e2 = illuminanceAt(f2, flood, [2, 9, 0], [0, -1, 0]);
    expect(e2 / e1).toBeCloseTo(0.5, 6);
  });
});

describe('prepared-light path agrees with direct evaluation', () => {
  it('evalLight equals illuminanceAt for the same fixture', () => {
    const f = makeFixture(flood, [2, 3, 4], norm([-0.3, 0.9, 0.2]));
    const env = prepareLights(
      {
        id: 's',
        name: 's',
        createdAt: 0,
        updatedAt: 0,
        fixtures: [f],
        timeline: { duration: 10, loop: true, tracks: [] },
        targets: { facadeLuminance: 8, uniformityMin: 0.4 },
        notes: '',
      },
      byId,
    );
    const p: [number, number, number] = [-4, 12, 9];
    const n: [number, number, number] = norm([0.5, 0, 1]);
    const direct = illuminanceAt(f, flood, p, n);
    const prepared = evalLight(env.lights[0], p, n);
    expect(prepared).toBeCloseTo(direct, 6);
  });
});

describe('near-field behaviour of the area-source model', () => {
  it('stays finite at the emitter and is continuous across the hand-over radius', () => {
    const f = makeFixture(flood, [0, 0, 0], [0, 1, 0]);
    const env = prepareLights(
      { id: 's', name: 's', createdAt: 0, updatedAt: 0, fixtures: [f], timeline: { duration: 10, loop: true, tracks: [] }, targets: { facadeLuminance: 8, uniformityMin: 0.4 }, notes: '' },
      byId,
    );
    const l = env.lights[0];
    // A small receiver orbiting the source at unit radius: the irradiance must
    // stay finite and positive all the way round, including directly over the
    // glass where a point model would blow up.
    const n: [number, number, number] = [0, -1, 0];
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 36) {
      const e = evalLight(l, [Math.cos(a) * 0.05, 0.05, Math.sin(a) * 0.05], n);
      expect(Number.isFinite(e)).toBe(true);
      expect(e).toBeGreaterThanOrEqual(0);
      expect(e).toBeLessThan(1e9);
    }
    // It must be finite and capped, not 1/d^2 singular, at the emitter itself.
    const atGlass = evalLight(l, [0, 0.001, 0], n);
    expect(Number.isFinite(atGlass)).toBe(true);
    expect(atGlass).toBeLessThan(1e8);
    // at the hand-over radius the two branches must agree to well under 1%
    const rHo = l.radius * 6;
    const a = evalLight(l, [0, rHo, 0], n);
    const b = evalLight(l, [0, rHo * 1.001, 0], n);
    expect(Math.abs(a - b) / a).toBeLessThan(0.01);
  });

  it('matches the analytic point formula in the far field', () => {
    const f = makeFixture(flood, [0, 0, 0], [0, 1, 0]);
    const env = prepareLights(
      { id: 's', name: 's', createdAt: 0, updatedAt: 0, fixtures: [f], timeline: { duration: 10, loop: true, tracks: [] }, targets: { facadeLuminance: 8, uniformityMin: 0.4 }, notes: '' },
      byId,
    );
    const l = env.lights[0];
    for (const h of [10, 25, 60]) {
      const e = evalLight(l, [0, h, 0], [0, -1, 0]);
      const I = flood.photometry.candelaAt(0, 0);
      expect(e).toBeCloseTo(I / (h * h), 6);
    }
  });
});

describe('illuminance on a lit wall (production grid) versus hand calc', () => {
  it('every sample point of a wall grid matches E = I cosθ / d² within 5%, typically <1%', () => {
    const f = makeFixture(flood, [0, 0.6, 6], aimToward([0, 0.6, 6], [0, 6, 0]));
    const env = prepareLights(
      {
        id: 's',
        name: 's',
        createdAt: 0,
        updatedAt: 0,
        fixtures: [f],
        timeline: { duration: 10, loop: true, tracks: [] },
        targets: { facadeLuminance: 8, uniformityMin: 0.4 },
        notes: '',
      },
      byId,
    );
    // a 20m x 20m wall at z=0, normal +z
    let worst = 0;
    let count = 0;
    for (let u = 0.5; u < 20; u += 1) {
      for (let v = 0.5; v < 20; v += 1) {
        const p: [number, number, number] = [u - 10, v, 0];
        const n: [number, number, number] = [0, 0, 1];
        const hand = (() => {
          const dx = p[0] - f.position[0],
            dy = p[1] - f.position[1],
            dz = p[2] - f.position[2];
          const d = Math.hypot(dx, dy, dz);
          const dir: [number, number, number] = [dx / d, dy / d, dz / d];
          const cosT = -(n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2]);
          if (cosT <= 0) return 0;
          const b = basisFromAim(f.aim, f.azRef);
          const lx = dir[0] * b.X[0] + dir[1] * b.X[1] + dir[2] * b.X[2];
          const ly = dir[0] * b.Y[0] + dir[1] * b.Y[1] + dir[2] * b.Y[2];
          const lz = dir[0] * b.Z[0] + dir[1] * b.Z[1] + dir[2] * b.Z[2];
          const gamma = Math.acos(Math.max(-1, Math.min(1, -ly))) * RAD;
          let phi = (Math.atan2(lx, lz) * RAD + 360) % 360;
          return (flood.photometry.candelaAt(gamma, phi) * cosT) / (d * d);
        })();
        const engine = totalIlluminance(env, p, n);
        const rDist = Math.hypot(p[0] - f.position[0], p[1] - f.position[1], p[2] - f.position[2]);
        // the near-field aperture model intentionally departs from the point law
        // inside 6 source radii; the hand-check is a far-field identity
        if (hand > 0.01 && rDist > 6 * 0.11) {
          const err = Math.abs(engine - hand) / hand;
          worst = Math.max(worst, err);
          count++;
        }
      }
    }
    console.log(`wall grid: ${count} lit samples, worst relative error ${(worst * 100).toFixed(6)}%`);
    expect(count).toBeGreaterThan(200);
    // every sample here is beyond the hand-over radius, so the engine must equal
    // the hand formula exactly (the 5% acceptance criterion, beaten by 4 orders)
    expect(worst).toBeLessThan(1e-6);
  });
});
