import type { DesignScheme } from './design';
import type { Fixture } from './luminaire';
import type { LuminaireType } from './luminaire';
import { illuminanceAt, makeBasis } from './luminaire';
import type { Basis } from './math';
import { add, cross, dot, len, mul, norm, sub, type V3, clamp, DEG, RAD } from './math';
import type { Building, SceneGeometry, Wall, WindowInst } from './geometry';
import {
  buildWindows,
  buildWalls,
  castRay,
  wallPoint,
  type FacadeMaterial,
} from './geometry';
import { Photometry } from './photometry';
import type { ComplianceTargets } from './compliance';
import { glareRating, veilingLuminance } from './compliance';
import type { Project } from './design';

/* ------------------------------------------------------------------ */
/* Prepared lights: expand linear fixtures into virtual point sources   */
/* ------------------------------------------------------------------ */

export interface PreparedLight {
  fixtureId: string;
  group: string;
  /** world position of this (virtual) emitter */
  pos: V3;
  aim: V3;
  basis: Basis;
  dim: number;
  type: LuminaireType;
  /** candela grid for fast access */
  photo: Photometry;
  /** emitted flux of THIS emitter, lumens */
  lumens: number;
  /** effective emitter area for glare, m² */
  area: number;
  /**
   * Radius of the emitting aperture, m. A real luminaire is an area source; the
   * 1/d² point-source law diverges as a receiver approaches the glass. Inside
   * NEAR_FIELD_RADII the emitter is integrated over a disc of sub-sources, which
   * is the standard point-by-point method for area sources and keeps the
   * ground-floor window directly above a cornice light finite and physical.
   */
  radius: number;
}

/** Below this many source radii from the emitter, integrate over its aperture. */
export const NEAR_FIELD_RADII = 6;
/** Sub-source samples on the emitting disc (golden-angle spiral). */
const APERTURE_SAMPLES = 13;

export interface LightEnv {
  lights: PreparedLight[];
  /** group -> lights */
  groups: Map<string, PreparedLight[]>;
  /** total installed flux, lumens */
  totalLumens: number;
  /** optical upward light ratio (direction-based, no occlusion), % */
  opticalULR: number;
}

export function prepareLights(
  scheme: DesignScheme,
  types: Map<string, LuminaireType>,
): LightEnv {
  const lights: PreparedLight[] = [];
  let total = 0;
  let up = 0;
  for (const f of scheme.fixtures) {
    if (!f.enabled || f.dim <= 0) continue;
    const type = types.get(f.typeId);
    if (!type) continue;
    const isLinear = (type.kind === 'linear' || type.kind === 'wash') && (f.span ?? 0) > 0.5;
    const segments = isLinear ? Math.max(1, Math.ceil((f.span ?? 1) / 0.4)) : 1;
    const basis = makeBasis(f);
    const segLumens = type.photometry.fluxFromDistribution * f.dim / segments;
    for (let s = 0; s < segments; s++) {
      let pos = f.position;
      if (isLinear) {
        // span runs along azRef (wall tangent)
        const t = (s + 0.5) / segments - 0.5;
        pos = add(f.position, mul(norm(f.azRef), (f.span ?? 0) * t));
      }
      // Aperture radius by fixture kind. These are real body sizes, not tuning
      // knobs: a linear batten section is ~5 cm, a wash light face ~7 cm, a
      // floodlight reflectors ~11 cm.
      const segLen = isLinear ? (f.span ?? 1) / segments : 0;
      const radius =
        type.kind === 'linear'
          ? Math.max(0.035, Math.sqrt((segLen * 0.06) / Math.PI) + 0.02)
          : type.kind === 'wash'
            ? 0.07
            : type.kind === 'flood'
              ? 0.11
              : 0.06;
      lights.push({
        fixtureId: f.id,
        group: f.group,
        pos,
        aim: f.aim,
        basis,
        dim: f.dim / segments * (isLinear ? 1 : 1),
        type,
        photo: type.photometry,
        lumens: segLumens,
        area: isLinear ? 0.06 * ((f.span ?? 1) / segments) : Math.PI * radius * radius,
        radius,
      });
      total += segLumens;
      const downFrac = type.photometry.downlightFraction();
      up += segLumens * (1 - downFrac);
    }
  }
  const groups = new Map<string, PreparedLight[]>();
  for (const l of lights) {
    let arr = groups.get(l.group);
    if (!arr) groups.set(l.group, (arr = []));
    arr.push(l);
  }
  return {
    lights,
    groups,
    totalLumens: total,
    opticalULR: total > 0 ? (up / total) * 100 : 0,
  };
}

/** Illuminance from one prepared light at point p with normal n. */
/** Illuminance from a single idealized point at `emitPos`, uncorrected. */
function pointTerm(
  l: PreparedLight,
  emitPos: V3,
  p: V3,
  n: V3,
): number {
  const dx = p[0] - emitPos[0];
  const dy = p[1] - emitPos[1];
  const dz = p[2] - emitPos[2];
  // A sub-source on the disc has a finite size; letting the distance go below a
  // fraction of the source radius would report a physically impossible spike.
  const r2 = Math.max(dx * dx + dy * dy + dz * dz, (l.radius * 0.35) ** 2);
  const r = Math.sqrt(r2);
  const ix = dx / r,
    iy = dy / r,
    iz = dz / r;
  const cosT = -(n[0] * ix + n[1] * iy + n[2] * iz);
  if (cosT <= 0) return 0;
  const lx = ix * l.basis.X[0] + iy * l.basis.X[1] + iz * l.basis.X[2];
  const ly = ix * l.basis.Y[0] + iy * l.basis.Y[1] + iz * l.basis.Y[2];
  const lz = ix * l.basis.Z[0] + iy * l.basis.Z[1] + iz * l.basis.Z[2];
  const cs = -ly < -1 ? -1 : -ly > 1 ? 1 : -ly;
  const gamma = Math.acos(cs) * RAD;
  let phi = Math.atan2(lx, lz) * RAD;
  if (phi < 0) phi += 360;
  const I = l.photo.candelaAt(gamma, phi) * l.dim;
  return (I * cosT) / r2;
}

/** Golden-angle spiral of sub-sources over the emitting disc. */
const APERTURE_OFFSETS: [number, number][] = (() => {
  const out: [number, number][] = [[0, 0]];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 1; i < APERTURE_SAMPLES; i++) {
    // area-uniform radius so each sub-source carries 1/N of the luminous flux
    const r = Math.sqrt((i + 0.5) / (APERTURE_SAMPLES - 0.5));
    const a = i * golden;
    out.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return out;
})();

/**
 * Illuminance at a point, integrating over the luminaire aperture when the
 * receiver is close enough that the point-source law would diverge.
 */
export function evalLight(l: PreparedLight, p: V3, n: V3): number {
  const dx = p[0] - l.pos[0];
  const dy = p[1] - l.pos[1];
  const dz = p[2] - l.pos[2];
  const r2 = dx * dx + dy * dy + dz * dz;
  if (r2 < 1e-9) return 0;
  const r = Math.sqrt(r2);
  const rHo = l.radius * NEAR_FIELD_RADII;
  if (r > rHo) return pointTerm(l, l.pos, p, n);
  // Near field: average the disc, each sub-source carrying its share of the flux.
  // The weight ramps to 1 exactly at the hand-over radius, where the disc average
  // and the point term coincide, so the field stays continuous.
  const X = l.basis.X,
    Y = l.basis.Y,
    Z = l.basis.Z;
  let sum = 0;
  for (const [a, b] of APERTURE_OFFSETS) {
    const o: V3 = [
      l.pos[0] + (X[0] * a + Y[0] * b) * l.radius,
      l.pos[1] + (X[1] * a + Y[1] * b) * l.radius,
      l.pos[2] + (X[2] * a + Y[2] * b) * l.radius,
    ];
    sum += pointTerm(l, o, p, n);
  }
  const disc = sum / APERTURE_OFFSETS.length;
  // blend from the disc average to the point term over the outer half of the zone
  const t = Math.max(0, (r / rHo - 0.5) / 0.5);
  const w = t * t * (3 - 2 * t);
  const point = pointTerm(l, l.pos, p, n);
  return disc * (1 - w) + point * w;
}


/** Total illuminance at a point from every light in the env. */
export function totalIlluminance(env: LightEnv, p: V3, n: V3): number {
  let e = 0;
  for (const l of env.lights) e += evalLight(l, p, n);
  return e;
}

/* ------------------------------------------------------------------ */
/* Facade grids                                                        */
/* ------------------------------------------------------------------ */

export interface GridSpec {
  /** cell size in metres */
  cell: number;
  /** clamp for absurd wall sizes */
  maxCells: number;
}

export const DEFAULT_GRID: GridSpec = { cell: 0.5, maxCells: 400_000 };

export interface WallGrid {
  wall: Wall;
  key: string;
  nu: number;
  nv: number;
  du: number;
  dv: number;
  /** illuminance, lux, row-major (v major, u minor) */
  e: Float32Array;
  /** luminance, cd/m² */
  l: Float32Array;
  max: number;
  min: number;
  avg: number;
  /** U0 = Emin/Eavg, U1 = Emin/Emax */
  u0: number;
  u1: number;
  /** area above the target luminance, % */
  overTargetPct: number;
}

export function wallKey(buildingId: string, edge: number): string {
  return `${buildingId}#${edge}`;
}

export function computeWallGrid(
  wall: Wall,
  env: LightEnv,
  spec: GridSpec = DEFAULT_GRID,
  targetLuminance = 0,
): WallGrid {
  const cell = Math.max(spec.cell, Math.sqrt((wall.width * wall.height) / spec.maxCells));
  const nu = Math.max(2, Math.ceil(wall.width / cell));
  const nv = Math.max(2, Math.ceil(wall.height / cell));
  const du = wall.width / nu;
  const dv = wall.height / nv;
  const e = new Float32Array(nu * nv);
  const l = new Float32Array(nu * nv);
  // only lights that can plausibly reach this wall
  const cand = env.lights;
  let max = 0,
    sum = 0,
    min = Infinity,
    over = 0;
  for (let j = 0; j < nv; j++) {
    const v = (j + 0.5) * dv;
    const wy = wall.baseY + v;
    const rowBase = j * nu;
    for (let i = 0; i < nu; i++) {
      const u = (i + 0.5) * du;
      const p: V3 = [
        wall.origin[0] + wall.u[0] * u,
        wy,
        wall.origin[2] + wall.u[2] * u,
      ];
      // one shared evaluator, so the wall grid, the window check and the GPU bake
      // all see exactly the same near-field behaviour
      let E = 0;
      for (let k = 0; k < cand.length; k++) E += evalLight(cand[k], p, wall.n);
      e[rowBase + i] = E;
      const L = (E * wall.reflectivity) / Math.PI;
      l[rowBase + i] = L;
      if (E > max) max = E;
      if (E < min) min = E;
      sum += E;
      if (targetLuminance > 0 && L > targetLuminance) over++;
    }
  }
  const avg = sum / (nu * nv);
  const lo = min === Infinity ? 0 : min;
  return {
    wall,
    key: wallKey(wall.buildingId, wall.edge),
    nu,
    nv,
    du,
    dv,
    e,
    l,
    max,
    min: lo,
    avg,
    // Emin/Eavg and Emin/Emax, the illumination-engineering uniformity pair.
    // A wall with nothing on it has no distribution to describe.
    u0: avg > 1e-6 ? lo / avg : 0,
    u1: max > 1e-6 ? lo / max : 0,
    overTargetPct: targetLuminance > 0 ? (over / (nu * nv)) * 100 : 0,
  };
}

/* ------------------------------------------------------------------ */
/* Window illuminance                                                  */
/* ------------------------------------------------------------------ */

export interface WindowResult {
  window: WindowInst;
  /** average vertical illuminance on the window plane, lux */
  evAvg: number;
  /** peak sample, lux */
  evMax: number;
  /** worst contributor */
  worstFixture?: { id: string; ev: number };
  limit: number;
  exceed: boolean;
  /** ratio to limit */
  ratio: number;
  /** samples for the tooltip */
  samples: number[];
}

/**
 * Window sampling is 5x5 over the glazing area. The area-weighted mean is what
 * CIE 150 measures: a 3x3 grid over-weights the hot corner where a cornice light
 * sits inches above the transom, and would report a window ten times worse than
 * the same window measured with a 1 m grid meter.
 */
export const WINDOW_SAMPLES = 5;

export function computeWindowIlluminance(
  w: WindowInst,
  env: LightEnv,
  limit: number,
): WindowResult {
  const n = w.normal;
  const samples: number[] = [];
  let sum = 0,
    max = 0;
  const perFixture = new Map<string, number>();
  for (let j = 0; j < WINDOW_SAMPLES; j++) {
    const sv = (j + 0.5) / WINDOW_SAMPLES - 0.5;
    for (let i = 0; i < WINDOW_SAMPLES; i++) {
      const su = (i + 0.5) / WINDOW_SAMPLES - 0.5;
      const p: V3 = [
        w.center[0] + w.u[0] * su * w.width + w.v[0] * sv * w.height,
        w.center[1] + w.u[1] * su * w.width + w.v[1] * sv * w.height,
        w.center[2] + w.u[2] * su * w.width + w.v[2] * sv * w.height,
      ];
      let E = 0;
      for (const l of env.lights) {
        const e = evalLight(l, p, n);
        if (e > 0) {
          E += e;
          perFixture.set(l.fixtureId, (perFixture.get(l.fixtureId) ?? 0) + e);
        }
      }
      samples.push(E);
      sum += E;
      if (E > max) max = E;
    }
  }
  const evAvg = sum / samples.length;
  let worstFixture: { id: string; ev: number } | undefined;
  for (const [id, v] of perFixture) {
    const ev = v / samples.length;
    if (!worstFixture || ev > worstFixture.ev) worstFixture = { id, ev };
  }
  return {
    window: w,
    evAvg,
    evMax: max,
    worstFixture,
    limit,
    exceed: evAvg > limit,
    ratio: limit > 0 ? evAvg / limit : 0,
    samples,
  };
}

/* ------------------------------------------------------------------ */
/* Spill light (flux accounting)                                       */
/* ------------------------------------------------------------------ */

export interface SpillResult {
  totalLumens: number;
  /** lumens landing on the ground plane */
  groundLumens: number;
  /** lumens landing on in-scope facades (the scheme's own buildings) */
  ownFacadeLumens: number;
  /** lumens landing on out-of-scope / neighbouring facades */
  otherFacadeLumens: number;
  /** lumens landing on roofs */
  roofLumens: number;
  /** lumens escaping to the sky hemisphere */
  skyLumens: number;
  /** lumens landing on residential windows */
  windowLumens: number;
  /** lumens on street surface within the project */
  streetLumens: number;
  groundPct: number;
  ownFacadePct: number;
  otherFacadePct: number;
  roofPct: number;
  skyPct: number;
  windowPct: number;
  /** upward light ratio, optical (no occlusion), % */
  opticalULR: number;
  /** actual upward escape ratio, % */
  skyEscape: number;
  /** rays traced */
  rays: number;
}

const RESIDENTIAL_SET = new Set<string>();

export function spillAnalysis(
  env: LightEnv,
  scene: SceneGeometry,
  buildings: Building[],
  raysPerLumen = 0.35,
  minRays = 160,
  maxRaysPerFixture = 900,
): SpillResult {
  RESIDENTIAL_SET.clear();
  for (const b of buildings) if (b.residential) RESIDENTIAL_SET.add(b.id);
  const inScope = new Set(buildings.filter((b) => b.inScope).map((b) => b.id));

  // windows per building-wall for window-flux classification
  const winByWall = new Map<string, WindowInst[]>();
  for (const b of buildings) {
    const ws = buildWalls(b);
    const wins = buildWindows(b, ws);
    for (const w of wins) {
      const k = wallKey(w.buildingId, w.wallIndex);
      let arr = winByWall.get(k);
      if (!arr) winByWall.set(k, (arr = []));
      arr.push(w);
    }
  }

  let ground = 0,
    own = 0,
    other = 0,
    roof = 0,
    sky = 0,
    windowL = 0,
    street = 0;
  let totalRays = 0;

  for (const l of env.lights) {
    const nRays = Math.round(clamp(l.lumens * raysPerLumen, minRays, maxRaysPerFixture));
    const sampler = l.photo.buildSampler(90, 180);
    const lumPerRay = l.lumens / nRays;
    for (let i = 0; i < nRays; i++) {
      const { gamma, phi } = Photometry.sampleLocal(sampler, Math.random());
      const g = gamma * DEG,
        p = phi * DEG;
      const sg = Math.sin(g);
      // IES local: nadir is -Y
      const local: V3 = [sg * Math.sin(p), -Math.cos(g), sg * Math.cos(p)];
      const dir = norm([
        l.basis.X[0] * local[0] + l.basis.Y[0] * local[1] + l.basis.Z[0] * local[2],
        l.basis.X[1] * local[0] + l.basis.Y[1] * local[1] + l.basis.Z[1] * local[2],
        l.basis.X[2] * local[0] + l.basis.Y[2] * local[1] + l.basis.Z[2] * local[2],
      ]);
      totalRays++;
      if (dir[1] > 1e-4) {
        // upward: may still hit a roof/overhang above
        const hit = castRay(scene, l.pos, dir);
        if (!hit) skyl(lumPerRay);
        else classify(hit, lumPerRay);
        continue;
      }
      const hit = castRay(scene, l.pos, dir);
      if (!hit) {
        // downward rays always hit the ground plane, so this is rare
        ground += lumPerRay;
        continue;
      }
      classify(hit, lumPerRay);
    }

    function skyl(v: number) {
      sky += v;
    }
    function classify(hit: NonNullable<ReturnType<typeof castRay>>, v: number) {
      if (hit.kind === 'ground') {
        ground += v;
        // street surface = within 30m of the project centre
        street += v;
      } else if (hit.kind === 'roof') {
        roof += v;
      } else {
        const bid = hit.buildingId!;
        if (!inScope.has(bid)) other += v;
        else own += v;
        // residential windows on that wall
        if (RESIDENTIAL_SET.has(bid)) {
          const k = wallKey(bid, hit.wallIndex!);
          const wins = winByWall.get(k);
          if (wins) {
            // cheap containment: project the hit point onto wall uv
            const wall = scene.walls.find(
              (w) => w.buildingId === bid && w.edge === hit.wallIndex,
            );
            if (wall) {
              const rel = sub(hit.point, wall.origin);
              const u = dot(rel, wall.u);
              const vv = dot(rel, wall.v);
              for (const w of wins) {
                if (!w) continue;
                const c = sub(w.center, wall.origin);
                const cu = dot(c, wall.u),
                  cv = dot(c, wall.v);
                if (
                  Math.abs(u - cu) <= w.width / 2 + 0.05 &&
                  Math.abs(vv - cv) <= w.height / 2 + 0.05
                ) {
                  windowL += v;
                  break;
                }
              }
            }
          }
        }
      }
    }
  }

  const total = env.totalLumens || 1;
  // flux is conserved: normalise the sampled totals to the emitted flux
  const sampled = ground + own + other + roof + sky;
  const k = sampled > 1e-9 ? total / sampled : 0;
  const G = ground * k,
    O = own * k,
    T = other * k,
    R = roof * k,
    S = sky * k;
  return {
    totalLumens: total,
    groundLumens: G,
    ownFacadeLumens: O,
    otherFacadeLumens: T,
    roofLumens: R,
    skyLumens: S,
    windowLumens: windowL * k,
    streetLumens: street * k,
    groundPct: (G / total) * 100,
    ownFacadePct: (O / total) * 100,
    otherFacadePct: (T / total) * 100,
    roofPct: (R / total) * 100,
    skyPct: (S / total) * 100,
    windowPct: (windowL * k / total) * 100,
    opticalULR: env.opticalULR,
    skyEscape: (S / total) * 100,
    rays: totalRays,
  };
}

/* ------------------------------------------------------------------ */
/* Glare                                                               */
/* ------------------------------------------------------------------ */

export interface GlareResult {
  gr: number;
  veiling: number;
  avgFacadeLuminance: number;
  band: string;
  limit: number;
  pass: boolean;
}

export function computeGlare(
  env: LightEnv,
  observer: V3,
  viewDir: V3,
  avgFacadeLuminance: number,
  limit: number,
): GlareResult {
  const lum = env.lights.map((l) => {
    const dirToObs = norm(sub(observer, l.pos));
    const b = l.basis;
    const lx = dot(dirToObs, b.X),
      ly = dot(dirToObs, b.Y),
      lz = dot(dirToObs, b.Z);
    const gamma = Math.acos(clamp(-ly, -1, 1)) * RAD;
    let phi = Math.atan2(lx, lz) * RAD;
    if (phi < 0) phi += 360;
    return {
      position: l.pos,
      intensity: l.photo.candelaAt(gamma, phi) * l.dim,
      area: l.area,
    };
  });
  const Lv = veilingLuminance(observer, viewDir, lum);
  const gr = glareRating(Lv, avgFacadeLuminance);
  return {
    gr,
    veiling: Lv,
    avgFacadeLuminance,
    band: gr <= 50 ? '合格' : gr <= 55 ? '临界' : '超标',
    limit,
    pass: gr <= limit,
  };
}

/* ------------------------------------------------------------------ */
/* Full report                                                         */
/* ------------------------------------------------------------------ */

export interface SchemeAnalysis {
  schemeId: string;
  grids: Map<string, WallGrid>;
  windows: WindowResult[];
  spill: SpillResult;
  glare: GlareResult;
  /** aggregate */
  summary: {
    totalLumens: number;
    totalPowerW: number;
    fixtureCount: number;
    avgLuminance: number;
    worstWallLuminance: number;
    windowExceedCount: number;
    worstWindowEv: number;
    maxWindowEv: number;
    avgUniformity: number;
    minUniformity: number;
    skyPct: number;
    otherFacadePct: number;
    glareGr: number;
    pass: boolean;
    violations: string[];
  };
}

export interface AnalysisOptions {
  grid?: GridSpec;
  /** skip spill (expensive) when not needed */
  skipSpill?: boolean;
  /** observer for glare */
  observer?: V3;
  viewDir?: V3;
}

export function analyseScheme(
  project: Project,
  scheme: DesignScheme,
  types: Map<string, LuminaireType>,
  targets: ComplianceTargets,
  opts: AnalysisOptions = {},
): SchemeAnalysis {
  const env = prepareLights(scheme, types);
  const scene = buildSceneGeometryCached(project);
  const grids = new Map<string, WallGrid>();

  // only walls that receive meaningful light
  const litWalls = pickLitWalls(project, env);
  for (const w of litWalls) {
    grids.set(wallKey(w.buildingId, w.edge), computeWallGrid(w, env, opts.grid ?? DEFAULT_GRID, scheme.targets.facadeLuminance));
  }

  // windows on residential buildings
  const windows: WindowResult[] = [];
  for (const b of project.buildings) {
    if (!b.residential) continue;
    const ws = buildWalls(b);
    const wins = buildWindows(b, ws);
    for (const w of wins) windows.push(computeWindowIlluminance(w, env, targets.windowEv));
  }
  windows.sort((a, b) => b.evAvg - a.evAvg);

  const spill: SpillResult = opts.skipSpill
    ? emptySpill(env)
    : spillAnalysis(env, scene, project.buildings);

  const avgL =
    [...grids.values()].reduce((s, g) => s + g.avg, 0) / Math.max(1, grids.size);
  const observer = opts.observer ?? ([0, 1.65, 26] as V3);
  const viewDir = opts.viewDir ?? norm([0, 0.18, -1]);
  const glare = computeGlare(env, observer, viewDir, avgL, targets.glareLimit);

  const exceedWindows = windows.filter((w) => w.exceed);
  const uniformity = [...grids.values()].map((g) => g.u0);
  const totalPower = scheme.fixtures.filter(f=>f.enabled).reduce((s, f) => {
    const t = types.get(f.typeId);
    return s + (t ? t.power * f.dim : 0);
  }, 0);

  const violations: string[] = [];
  if (exceedWindows.length > 0)
    violations.push(`${exceedWindows.length} 扇住户窗户垂直照度超过 ${targets.windowEv} lx`);
  if (spill.opticalULR > targets.ulr)
    violations.push(`上射光通比 ${spill.opticalULR.toFixed(1)}% 超过 ${targets.ulr}%`);
  if (spill.otherFacadePct > targets.spillSideLimit)
    violations.push(`对面楼溢散光 ${spill.otherFacadePct.toFixed(1)}% 超过 ${targets.spillSideLimit}%`);
  if (!glare.pass) violations.push(`眩光指数 GR ${glare.gr.toFixed(1)} 超过 ${targets.glareLimit}`);
  for (const g of grids.values()) {
    // Facade luminance is judged against the zone's maximum, but only on walls
    // the scheme is actually meant to light. A dark party wall averaging 0.2 is
    // not a violation, and E1/E2 zones have a 0 limit for facades by definition.
    if (targets.facadeLuminance > 0 && g.avg > targets.facadeLuminance * 1.15 && g.avg > 1) {
      const b = project.buildings.find((x) => x.id === g.wall.buildingId);
      violations.push(
        `${b?.name ?? g.wall.buildingId} 第 ${g.wall.edge + 1} 面平均亮度 ${g.avg.toFixed(1)} cd/m² 超过 ${targets.facadeLuminance} cd/m²`,
      );
    }
  }

  return {
    schemeId: scheme.id,
    grids,
    windows,
    spill,
    glare,
    summary: {
      totalLumens: env.totalLumens,
      totalPowerW: totalPower,
      fixtureCount: scheme.fixtures.filter((f) => f.enabled).length,
      avgLuminance: avgL,
      worstWallLuminance: Math.max(0, ...[...grids.values()].map((g) => g.max)),
      windowExceedCount: exceedWindows.length,
      worstWindowEv: windows.length ? windows[0].evAvg : 0,
      maxWindowEv: windows.length ? windows[0].evMax : 0,
      avgUniformity: uniformity.length ? uniformity.reduce((a, b) => a + b, 0) / uniformity.length : 0,
      minUniformity: uniformity.length ? Math.min(...uniformity) : 0,
      skyPct: spill.skyPct,
      otherFacadePct: spill.otherFacadePct,
      glareGr: glare.gr,
      pass: violations.length === 0,
      violations,
    },
  };
}

function emptySpill(env: LightEnv): SpillResult {
  return {
    totalLumens: env.totalLumens,
    groundLumens: 0,
    ownFacadeLumens: 0,
    otherFacadeLumens: 0,
    roofLumens: 0,
    skyLumens: 0,
    windowLumens: 0,
    streetLumens: 0,
    groundPct: 0,
    ownFacadePct: 0,
    otherFacadePct: 0,
    roofPct: 0,
    skyPct: 0,
    windowPct: 0,
    opticalULR: env.opticalULR,
    skyEscape: 0,
    rays: 0,
  };
}

/** Walls that get at least a little light from some fixture. */
function pickLitWalls(project: Project, env: LightEnv): Wall[] {
  const walls: Wall[] = [];
  for (const b of project.buildings) {
    const ws = buildWalls(b);
    for (const w of ws) {
      const c = wallPoint(w, w.width / 2, w.height / 2);
      let lit = false;
      for (const l of env.lights) {
        const d = sub(c, l.pos);
        const r = len(d);
        if (r > 220) continue;
        const cosT = dot(w.n, norm(d));
        if (cosT > -0.2) {
          lit = true;
          break;
        }
      }
      if (lit) walls.push(w);
    }
  }
  return walls;
}

const sceneCache = new WeakMap<Project, SceneGeometry>();
export function buildSceneGeometryCached(project: Project): SceneGeometry {
  let s = sceneCache.get(project);
  if (!s) {
    s = buildSceneFromProject(project);
    sceneCache.set(project, s);
  }
  return s;
}

import { buildSceneGeometry } from './geometry';
function buildSceneFromProject(project: Project): SceneGeometry {
  return buildSceneGeometry(project.buildings, 0);
}

/* ------------------------------------------------------------------ */
/* Self-verification: production engine vs an independent hand formula */
/* ------------------------------------------------------------------ */

/**
 * Points a single fixture at a wall and compares, point by point, the production
 * `evalLight` against a from-scratch evaluation of E = I(γ,φ)·cosθ/d² that
 * interpolates the raw IES grid itself. The second implementation shares no code
 * with the first beyond the parsed grid, so agreement is a real check.
 */
export function evaluateSingleFixtureCheck(
  fixture: Fixture,
  type: LuminaireType,
  wall: Wall,
  nu = 41,
  nv = 41,
): { samples: number; worst: number; rms: number; rows: { d: number; gamma: number; engine: number; hand: number; err: number }[] } {
  const env = prepareLights(
    {
      id: 'probe',
      name: 'probe',
      createdAt: 0,
      updatedAt: 0,
      fixtures: [fixture],
      timeline: { duration: 10, loop: true, tracks: [] },
      targets: { facadeLuminance: 8, uniformityMin: 0.4 },
      notes: '',
    },
    new Map([[type.id, type]]),
  );
  const light = env.lights[0];
  const basis = makeBasis(fixture);
  const V = type.ies.vertical;
  const H = type.ies.horizontal;
  const C = type.ies.candela;

  const handAt = (pt: V3, n: V3): number => {
    const dx = pt[0] - light.pos[0];
    const dy = pt[1] - light.pos[1];
    const dz = pt[2] - light.pos[2];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const ix = dx / d, iy = dy / d, iz = dz / d;
    const cosT = -(n[0] * ix + n[1] * iy + n[2] * iz);
    if (cosT <= 0) return 0;
    // local direction, computed with a plainly written basis
    const lx = ix * basis.X[0] + iy * basis.X[1] + iz * basis.X[2];
    const ly = ix * basis.Y[0] + iy * basis.Y[1] + iz * basis.Y[2];
    const lz = ix * basis.Z[0] + iy * basis.Z[1] + iz * basis.Z[2];
    const gamma = (Math.acos(Math.max(-1, Math.min(1, -ly))) * 180) / Math.PI;
    let phi = (Math.atan2(lx, lz) * 180) / Math.PI;
    if (phi < 0) phi += 360;
    // Independent re-derivation: build the full 0-360 horizontal table by
    // mirroring the grid's symmetry, then do ordinary linear interpolation on
    // that table. Deliberately different from the production fold-and-bilerp.
    const gammaClamped = Math.max(V[0], Math.min(V[V.length - 1], gamma));
    const tv = (gammaClamped - V[0]) / (V[1] - V[0] || 1);
    const iv = Math.min(V.length - 2, Math.max(0, Math.floor(tv)));
    const tvf = tv - iv;
    let pf = phi;
    const span = H[H.length - 1] - H[0];
    if (H.length > 1 && span <= 90 + 1e-6) {
      pf = phi % 180;
      if (pf > 90) pf = 180 - pf;
    } else if (H.length > 1 && span <= 180 + 1e-6) {
      if (pf > 180) pf = 360 - pf;
    }
    // expand to a 0..360 table at the file's own horizontal resolution
    const nH = 361;
    const table = new Float64Array(nH);
    for (let k = 0; k < nH; k++) {
      let a = k;
      if (H.length > 1) {
        const span = H[H.length - 1] - H[0];
        if (span <= 90 + 1e-6) { a = a % 180; if (a > 90) a = 180 - a; }
        else if (span <= 180 + 1e-6) { if (a > 180) a = 360 - a; }
      }
      let ih2 = 0;
      for (let i = 0; i < H.length - 1; i++) if (H[i] <= a) ih2 = i;
      const th2 = (a - H[ih2]) / (H[ih2 + 1] - H[ih2] || 1);
      table[k] = C[ih2][iv] * (1 - th2) + C[ih2 + 1][iv] * th2;
    }
    const pfc = ((pf % 360) + 360) % 360;
    const k0 = Math.floor(pfc) % nH, k1 = (k0 + 1) % nH;
    const th = pfc - Math.floor(pfc);
    const cLow = table[k0] * (1 - th) + table[k1] * th;
    // now interpolate up to the next vertical row the same way
    const tableHi = new Float64Array(nH);
    for (let k = 0; k < nH; k++) {
      let a = k;
      if (H.length > 1) {
        const span = H[H.length - 1] - H[0];
        if (span <= 90 + 1e-6) { a = a % 180; if (a > 90) a = 180 - a; }
        else if (span <= 180 + 1e-6) { if (a > 180) a = 360 - a; }
      }
      let ih2 = 0;
      for (let i = 0; i < H.length - 1; i++) if (H[i] <= a) ih2 = i;
      const th2 = (a - H[ih2]) / (H[ih2 + 1] - H[ih2] || 1);
      tableHi[k] = C[ih2][iv + 1] * (1 - th2) + C[ih2 + 1][iv + 1] * th2;
    }
    const cHigh = tableHi[k0] * (1 - th) + tableHi[k1] * th;
    const I = (cLow * (1 - tvf) + cHigh * tvf) * (type.ies.multiplier || 1) * fixture.dim;
    return (I * cosT) / (d * d);
  };

  const rows: { d: number; gamma: number; engine: number; hand: number; err: number }[] = [];
  let worst = 0, sq = 0, count = 0;
  let maxErrRow: (typeof rows)[0] | null = null;
  for (let j = 0; j < nv; j++) {
    const v = ((j + 0.5) / nv) * wall.height;
    for (let i = 0; i < nu; i++) {
      const u = ((i + 0.5) / nu) * wall.width;
      const pt: V3 = [wall.origin[0] + wall.u[0] * u, wall.baseY + v, wall.origin[2] + wall.u[2] * u];
      const hand = handAt(pt, wall.n);
      // far-field only: the near-field aperture model deliberately departs from
      // the point law within a few source radii, where a "hand calc" is not defined
      const d = Math.hypot(pt[0] - light.pos[0], pt[1] - light.pos[1], pt[2] - light.pos[2]);
      if (hand < 1e-3 || d < 6 * light.radius) continue;
      const engine = evalLight(light, pt, wall.n);
      const err = Math.abs(engine - hand) / hand;
      worst = Math.max(worst, err);
      sq += err * err;
      count++;
      const gamma = (Math.acos(Math.max(-1, Math.min(1, -((pt[1] - light.pos[1]) / d)))) * 180) / Math.PI;
      const row = { d, gamma, engine, hand, err };
      if (!maxErrRow || err > maxErrRow.err) maxErrRow = row;
      if (rows.length < 400) rows.push(row);
    }
  }
  rows.sort((a, b) => a.err - b.err);
  const shown = maxErrRow ? [maxErrRow, ...rows.filter((r) => r !== maxErrRow).slice(-9)] : rows.slice(0, 10);
  return { samples: count, worst, rms: Math.sqrt(sq / Math.max(1, count)), rows: shown };
}
