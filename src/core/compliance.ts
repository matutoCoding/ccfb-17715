/**
 * CIE 150:2017 environmental zones and the national (JGJ/T 163-2008 style) limits
 * used for facade lighting schemes. All values are the limits the report checks.
 */

export type Zone = 'E1' | 'E2' | 'E3' | 'E4';

export interface ZoneLimits {
  zone: Zone;
  label: string;
  /** vertical illuminance on residential windows, lux (pre-curfew / post-curfew) */
  evPre: number;
  evPost: number;
  /** upward light ratio limit, percent of installed flux */
  ulr: number;
  /** luminous intensity limit toward dwellings, cd */
  intensity: number;
  /** facade luminance limit, cd/m² (pre / post) */
  luminancePre: number;
  luminancePost: number;
}

export const ZONES: Record<Zone, ZoneLimits> = {
  E1: {
    zone: 'E1',
    label: 'E1 自然暗环境（自然保护区、近郊）',
    evPre: 2,
    evPost: 1,
    ulr: 0,
    intensity: 2500,
    luminancePre: 0,
    luminancePost: 0,
  },
  E2: {
    zone: 'E2',
    label: 'E2 低亮度环境（城郊、居住区）',
    evPre: 5,
    evPost: 3,
    ulr: 5,
    intensity: 7500,
    luminancePre: 5,
    luminancePost: 3,
  },
  E3: {
    zone: 'E3',
    label: 'E3 中亮度环境（城市、商业混合区）',
    evPre: 10,
    evPost: 5,
    ulr: 15,
    intensity: 10000,
    luminancePre: 10,
    luminancePost: 5,
  },
  E4: {
    zone: 'E4',
    label: 'E4 高亮度环境（城市中心、商业区）',
    evPre: 25,
    evPost: 10,
    ulr: 25,
    intensity: 25000,
    luminancePre: 25,
    luminancePost: 10,
  },
};

export interface ComplianceTargets {
  zone: Zone;
  curfew: 'pre' | 'post';
  /** vertical illuminance limit on windows, lux */
  windowEv: number;
  /** upward light ratio limit, % */
  ulr: number;
  /** facade luminance limit, cd/m² */
  facadeLuminance: number;
  /** glare limit, UGR-like GR value (CIE 154 uses GR); 50 is the usual threshold */
  glareLimit: number;
  /** spill onto the opposite facade as a fraction of the scheme flux, % */
  spillSideLimit: number;
}

export function targetsFor(zone: Zone, curfew: 'pre' | 'post'): ComplianceTargets {
  const z = ZONES[zone];
  return {
    zone,
    curfew,
    windowEv: curfew === 'pre' ? z.evPre : z.evPost,
    ulr: z.ulr,
    facadeLuminance: curfew === 'pre' ? z.luminancePre : z.luminancePost,
    glareLimit: 50,
    spillSideLimit: 20,
  };
}

/**
 * GR (glare rating) as defined by CIE 112 for a floodlit facade:
 * GR = 27 + 24 lg(Lvl / Lve^0.9)
 * where Lvl is the veiling luminance from the luminaires and Lve the average
 * facade luminance. This is the same formulation BG201/PJ uses.
 */
export function glareRating(veiling: number, avgFacadeLuminance: number): number {
  const Lve = Math.max(0.05, avgFacadeLuminance);
  const Lvl = Math.max(0.005, veiling);
  return 27 + 24 * Math.log10(Lvl / Math.pow(Lve, 0.9));
}

export function grBand(gr: number): { label: string; tone: 'ok' | 'warn' | 'bad' } {
  if (gr <= 35) return { label: '不可察觉', tone: 'ok' };
  if (gr <= 45) return { label: '轻微', tone: 'ok' };
  if (gr <= 50) return { label: '可接受', tone: 'ok' };
  if (gr <= 55) return { label: '略感不适', tone: 'warn' };
  return { label: '明显眩光', tone: 'bad' };
}

/** Veiling luminance at an observer's eye from a set of luminaires (Stiles–Holladay). */
export function veilingLuminance(
  observer: [number, number, number],
  viewDir: [number, number, number],
  luminaires: { position: [number, number, number]; intensity: number; area: number }[],
): number {
  const [ox, oy, oz] = observer;
  const [vx, vy, vz] = viewDir;
  let Lv = 0;
  for (const l of luminaires) {
    const dx = l.position[0] - ox;
    const dy = l.position[1] - oy;
    const dz = l.position[2] - oz;
    const r = Math.hypot(dx, dy, dz);
    if (r < 1) continue;
    const cosTheta = Math.max(0, (dx * vx + dy * vy + dz * vz) / r);
    const theta = Math.acos(Math.min(1, cosTheta));
    if (theta < 1e-4) continue;
    const Eeye = (l.intensity * cosTheta) / (r * r);
    Lv += (10 * Eeye) / (theta * theta);
  }
  return Lv;
}
