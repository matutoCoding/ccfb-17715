import { parseIes, writeIes, type IesFile } from '../core/ies';
import type { LuminaireType } from '../core/luminaire';
import { beamAngleOf } from '../core/luminaire';
import { Photometry } from '../core/photometry';

/**
 * Analytic photometric builders. Every built-in luminaire is generated as a real
 * LM-63 grid and parsed back through the same parser used for imported files, so
 * there is exactly one photometric code path in the application.
 */

interface GridSpec {
  /** vertical angles from nadir, degrees */
  vAngles: number[];
  /** horizontal angles, degrees */
  hAngles: number[];
  /** candela(gamma, phi) */
  I: (gamma: number, phi: number) => number;
}

const range = (a: number, b: number, step: number) => {
  const out: number[] = [];
  for (let v = a; v <= b + 1e-9; v += step) out.push(Math.round(v * 1000) / 1000);
  return out;
};

function buildIes(
  spec: GridSpec,
  meta: Record<string, string>,
  lumens: number,
  watts: number,
): IesFile {
  const candela = spec.hAngles.map((h) => spec.vAngles.map((v) => spec.I(v, h)));
  // The written grid — not the analytic function — defines the luminaire, so make
  // the grid's integrated flux equal the rated lumens exactly. This keeps the
  // file honest even where a narrow beam is under-sampled by the grid spacing.
  const ies = {
    meta,
    numLamps: 1,
    lumensPerLamp: lumens,
    multiplier: 1,
    photometricType: 1 as const,
    unitsType: 1,
    width: 0.2,
    length: 0.2,
    height: 0.0,
    ballastFactor: 1,
    inputWatts: watts,
    vertical: spec.vAngles,
    horizontal: spec.hAngles,
    candela,
  };
  const first = parseIes(writeIes(ies));
  const gridFlux = new Photometry(first).fluxFromDistribution;
  const k = lumens / Math.max(1e-9, gridFlux);
  const scaled = {
    ...ies,
    candela: candela.map((row) => row.map((c) => c * k)),
  };
  return parseIes(writeIes(scaled));
}

/** Normalise an analytic function so the grid integrates to `lumens`. */
function normalise(
  spec: GridSpec,
  lumens: number,
): GridSpec {
  // integrate I*sin(gamma) over the sphere on a fine quadrature,
  // independent of the coarse grid we hand to the IES writer
  let flux = 0;
  const dg = (Math.PI / 180) * 0.25;
  const dp = (Math.PI / 180) * 0.5;
  for (let g = 0.125; g < 180; g += 0.25) {
    let ring = 0;
    for (let p = 0.25; p < 360; p += 0.5) ring += spec.I(g, p);
    flux += ring * Math.sin((g * Math.PI) / 180) * dg * dp;
  }
  const k = lumens / Math.max(1e-9, flux);
  return { ...spec, I: (g, p) => spec.I(g, p) * k };
}

/**
 * A floodlight aimed by the bracket: a cosine-power lobe whose peak sits at `tilt`
 * degrees from nadir, rotationally symmetric in the issuing hemisphere.
 */
function floodLobe(
  lumens: number,
  beamHalfAngleDeg: number,
  tiltDeg = 0,
  spillFrac = 0.02,
): GridSpec {
  const m = Math.log(0.5) / Math.log(Math.cos((beamHalfAngleDeg * Math.PI) / 180));
  const spec: GridSpec = {
    vAngles: range(0, 180, 2.5),
    hAngles: range(0, 90, 5), // quadrant symmetry
    I: (g, _p) => {
      if (g > 168) return 0;
      const d = (g - tiltDeg) * (Math.PI / 180);
      if (Math.abs(d) > Math.PI / 2) return 0;
      const c = Math.max(0, Math.cos(d));
      // main lobe + a small isotropic halo standing in for the optical spill
      return Math.pow(c, m) + spillFrac * 0.02;
    },
  };
  return normalise(spec, lumens);
}

/**
 * A floodlight behind a deep louvre: the same cosine lobe, but the beam is
 * truncated hard at `cutoffDeg` from the optical axis. Everything beyond that
 * cone is blocked by the shield, which is how a retrofit kills the windows
 * across the street without dimming the facade it is lighting.
 */
function shieldedFloodLobe(lumens: number, vHalfDeg: number, hHalfDeg: number, cutoffDeg: number): GridSpec {
  const mv = Math.log(0.5) / Math.log(Math.cos((vHalfDeg * Math.PI) / 180));
  const mh = Math.log(0.5) / Math.log(Math.cos((hHalfDeg * Math.PI) / 180));
  const spec: GridSpec = {
    vAngles: range(0, 180, 2.5),
    hAngles: range(0, 90, 5), // quadrant symmetry
    I: (g, p) => {
      if (g >= cutoffDeg) return 0;
      // soft shoulder over the outer 6 deg so the grid has no hard shelf
      const t = Math.max(0, Math.min(1, (cutoffDeg - g) / 6));
      const shield = t * t * (3 - 2 * t);
      let dp = (p * Math.PI) / 180;
      if (dp > Math.PI / 2) dp = Math.PI - dp;
      const cv = Math.max(0, Math.cos((g * Math.PI) / 180));
      const ch = Math.max(0, Math.cos(dp));
      return Math.pow(cv, mv) * Math.pow(ch, mh) * shield + 1e-6;
    },
  };
  return normalise(spec, lumens);
}

/** Asymmetric wall-washer: wide across the wall, narrow vertically, cut off below horizontal. */
function washLobe(lumens: number, verticalDeg: number, horizontalDeg: number, upTiltDeg: number, cutoffDeg = 112): GridSpec {
  const mv = Math.log(0.5) / Math.log(Math.cos((verticalDeg * Math.PI) / 360));
  const mh = Math.log(0.5) / Math.log(Math.cos((horizontalDeg * Math.PI) / 360));
  // A wall-washer is aimed up the facade: its peak sits just above the horizontal
  // plane (gamma = 90 deg), never below it. Photometric spill above ~135 deg is
  // what shows up as upward light ratio, so keep it tiny.
  const peak = 90 - upTiltDeg;
  const spec: GridSpec = {
    vAngles: range(0, 180, 2.5),
    hAngles: range(0, 180, 5), // bilateral
    I: (g, p) => {
      if (g > cutoffDeg) return 0;
      const t = Math.max(0, Math.min(1, (cutoffDeg - g) / 10));
      const shield = t * t * (3 - 2 * t);
      let dp = ((p - 90) * Math.PI) / 180;
      if (dp > Math.PI) dp -= 2 * Math.PI;
      const dElev = ((g - peak) * Math.PI) / 180;
      if (Math.abs(dElev) > Math.PI / 2) return 0;
      const cv = Math.max(0, Math.cos(dElev));
      const ch = Math.max(0, Math.cos(dp));
      // a faint halo stands in for the source body and real optical spill
      return (Math.pow(cv, mv) * Math.pow(ch, mh) + 0.0002) * shield;
    },
  };
  return normalise(spec, lumens);
}

/**
 * Linear luminaire: a fan in the vertical plane, uniform along its length.
 *
 * Cornice linear luminaires carry a louvre/asymmetric reflector so the light
 * stays on the wall: beyond `cutoffDeg` from the optical axis there is effectively
 * none. Without this the model would report a 15-20% upward light ratio, which
 * no real cornice product has and which would poison the spill calculation.
 */
function linearLobe(lumens: number, elevDeg: number, fanDeg: number, cutoffDeg = 100): GridSpec {
  const m = Math.log(0.5) / Math.log(Math.cos((fanDeg * Math.PI) / 360));
  const spec: GridSpec = {
    vAngles: range(0, 180, 2.5),
    hAngles: range(0, 180, 5),
    I: (g, p) => {
      if (g > cutoffDeg) return 0;
      // soft shoulder over the last 8 deg so the grid has no shelf
      const t = Math.max(0, Math.min(1, (cutoffDeg - g) / 8));
      const shield = t * t * (3 - 2 * t);
      g = Math.min(g, cutoffDeg);
      let dp = ((p - 90) * Math.PI) / 180;
      if (dp > Math.PI) dp -= 2 * Math.PI;
      const dElev = ((g - elevDeg) * Math.PI) / 180;
      if (Math.abs(dElev) > Math.PI / 2) return 0;
      const cv = Math.max(0, Math.cos(dElev));
      // near-uniform along the luminaire axis, so a run reads as a continuous line
      const along = Math.max(0.35, Math.abs(Math.cos(dp)));
      return (Math.pow(cv, m) * along + 1e-5) * shield;
    },
  };
  return normalise(spec, lumens);
}

/** Small point source with a symmetric batwing-free cosine lobe. */
function pointLobe(lumens: number, halfAngle: number): GridSpec {
  const m = Math.log(0.5) / Math.log(Math.cos((halfAngle * Math.PI) / 180));
  const spec: GridSpec = {
    vAngles: range(0, 180, 2.5),
    hAngles: [0],
    I: (g) => (g > 170 ? 0 : Math.pow(Math.max(0, Math.cos((g * Math.PI) / 180)), m) + 1e-4),
  };
  return normalise(spec, lumens);
}

function meta(name: string, brand: string, extra: Record<string, string> = {}) {
  return {
    MANUFAC: brand,
    'LUMCAT': name,
    'LUMINAIRE': name,
    TEST: 'SIMULATED',
    ISSUEDATE: '2024-01-01',
    OTHER: 'analytic model generated by Facade Flood Studio',
    ...extra,
  };
}

interface CatalogEntry {
  id: string;
  name: string;
  brand: string;
  kind: LuminaireType['kind'];
  lumens: number;
  power: number;
  cct: number;
  rgb: boolean;
  length: number;
  ip: string;
  notes: string;
  spec: GridSpec;
  symmetryNote: string;
}

const ENTRIES: CatalogEntry[] = [
  {
    id: 'flood-12x9-24w',
    name: '窄配光投光灯 FL-24',
    brand: '朗晖 Lumora',
    kind: 'flood',
    lumens: 2400,
    power: 24,
    cct: 3000,
    rgb: false,
    length: 0.22,
    ip: 'IP66',
    notes: '24° 窄光束，适合 6–12 层石材立面的远距泛光',
    spec: floodLobe(2400, 12, 0, 0.015),
    symmetryNote: '轴对称',
  },
  {
    id: 'flood-36x18-48w',
    name: '中配光投光灯 FL-48',
    brand: '朗晖 Lumora',
    kind: 'flood',
    lumens: 4800,
    power: 48,
    cct: 4000,
    rgb: false,
    length: 0.28,
    ip: 'IP66',
    notes: '36° 光束，常规檐口上照主力灯型',
    spec: floodLobe(4800, 18, 0, 0.02),
    symmetryNote: '轴对称',
  },
  {
    id: 'flood-shielded-10x6-36w',
    name: '截光格栅投光灯 FL-S36',
    brand: '朗晖 Lumora',
    kind: 'flood',
    lumens: 3600,
    power: 36,
    cct: 3000,
    rgb: false,
    length: 0.26,
    ip: 'IP66',
    notes: '40°×28° 格栅截光，照亮立面中上部而把光束收在越界角以内——窗面超限整改的常用选型',
    spec: shieldedFloodLobe(3600, 20, 26, 92),
    symmetryNote: '轴对称',
  },
  {
    id: 'flood-60x30-rgbw-72w',
    name: 'RGBW 变色投光灯 FL-72',
    brand: '光屿 Lumenbay',
    kind: 'flood',
    lumens: 7200,
    power: 72,
    cct: 4000,
    rgb: true,
    length: 0.3,
    ip: 'IP67',
    notes: '60° 泛光 + 全彩，适合动态灯光节目',
    spec: floodLobe(7200, 30, 0, 0.03),
    symmetryNote: '轴对称',
  },
  {
    id: 'wash-120x15-36w',
    name: '洗墙灯 WX-36',
    brand: '光屿 Lumenbay',
    kind: 'wash',
    lumens: 3600,
    power: 36,
    cct: 2700,
    rgb: false,
    length: 0.5,
    ip: 'IP67',
    notes: '120°×15° 椭圆配光，紧贴墙面安装洗亮一层高',
    spec: washLobe(3600, 16, 120, 14),
    symmetryNote: '双面对称',
  },
  {
    id: 'wash-90x10-24w',
    name: '窄洗墙灯 WX-24',
    brand: '朗晖 Lumora',
    kind: 'wash',
    lumens: 2400,
    power: 24,
    cct: 3000,
    rgb: false,
    length: 0.35,
    ip: 'IP67',
    notes: '90°×10°，远投洗墙，光斑更收敛',
    spec: washLobe(2400, 11, 90, 16),
    symmetryNote: '双面对称',
  },
  {
    id: 'linear-15-12w',
    name: '线条灯 LX-12',
    brand: '光屿 Lumenbay',
    kind: 'linear',
    lumens: 1200,
    power: 12,
    cct: 4000,
    rgb: true,
    length: 1.0,
    ip: 'IP67',
    notes: '1m 线条灯，15° 上射，勾勒檐口与檐下线脚',
    spec: linearLobe(1200, 76, 34, 96),
    symmetryNote: '双面对称',
  },
  {
    id: 'linear-30-6w',
    name: '轮廓线条灯 LX-06',
    brand: '朗晖 Lumora',
    kind: 'linear',
    lumens: 600,
    power: 6,
    cct: 4000,
    rgb: true,
    length: 0.5,
    ip: 'IP67',
    notes: '0.5m 短线条，适合窗间墙与竖向棱线',
    spec: linearLobe(600, 72, 44, 94),
    symmetryNote: '双面对称',
  },
  {
    id: 'point-8w',
    name: '点光源 DP-08',
    brand: '光屿 Lumenbay',
    kind: 'point',
    lumens: 700,
    power: 8,
    cct: 2700,
    rgb: true,
    length: 0.08,
    ip: 'IP68',
    notes: '小功率点光源，用于檐口星光点缀',
    spec: pointLobe(700, 55),
    symmetryNote: '轴对称',
  },
];

export function buildCatalog(): { types: LuminaireType[]; iesTexts: Record<string, string> } {
  const types: LuminaireType[] = [];
  const iesTexts: Record<string, string> = {};
  for (const e of ENTRIES) {
    const ies = buildIes(e.spec, meta(e.name, e.brand, { OTHER: e.notes }), e.lumens, e.power);
    const ph = new Photometry(ies);
    const text = writeIes({ ...ies, inputWatts: e.power });
    iesTexts[e.id] = text;
    types.push({
      id: e.id,
      name: e.name,
      brand: e.brand,
      kind: e.kind,
      ies,
      photometry: ph,
      power: e.power,
      lumens: e.lumens,
      cct: e.cct,
      rgb: e.rgb,
      beamAngle: beamAngleOf(ph),
      iesText: text,
      length: e.length,
      ip: e.ip,
      notes: e.notes,
    });
  }
  return { types, iesTexts };
}

export const CATALOG_IES = () => {
  const out: Record<string, string> = {};
  for (const e of ENTRIES) {
    const ies = buildIes(e.spec, meta(e.name, e.brand), e.lumens, e.power);
    out[e.id] = writeIes({ ...ies, inputWatts: e.power });
  }
  return out;
};
