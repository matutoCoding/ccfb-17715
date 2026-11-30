import type { DesignScheme, Project, TimelineTrack } from '../core/design';
import type { LuminaireType } from '../core/luminaire';
import { parseIes } from '../core/ies';
import { Photometry } from '../core/photometry';
import { beamAngleOf } from '../core/luminaire';
import { cctTint, mixRgb, type RGB } from '../core/color';

/** Build LuminaireType objects from the built-in catalog plus any imported IES. */
export interface CatalogState {
  types: LuminaireType[];
  byId: Map<string, LuminaireType>;
  iesTexts: Record<string, string>;
}

export function toLuminaireType(
  id: string,
  name: string,
  brand: string,
  kind: LuminaireType['kind'],
  iesText: string,
  power: number,
  cct: number,
  rgb: boolean,
  notes: string,
  length = 0.3,
): LuminaireType {
  const ies = parseIes(iesText);
  const ph = new Photometry(ies);
  return {
    id,
    name,
    brand,
    kind,
    ies,
    photometry: ph,
    power,
    lumens: ph.ratedLumens || ph.fluxFromDistribution,
    cct,
    rgb,
    beamAngle: beamAngleOf(ph),
    iesText,
    length,
    ip: 'IP66',
    notes,
  };
}

/** Sample the timeline for one group at time t. */
export interface GroupSample {
  color: RGB;
  level: number;
  fx: TimelineTrack['fx'] | null;
}

export function sampleTrack(track: TimelineTrack, t: number, duration: number): GroupSample {
  const keys = track.keys;
  if (!keys.length) {
    return { color: cctTint(3000), level: 1, fx: track.fx };
  }
  // wrap time into the track's span
  const t0 = keys[0].t;
  const tn = keys[keys.length - 1].t;
  const span = Math.max(1e-6, tn - t0);
  let tt = t;
  if (duration > 0) tt = t % duration;
  if (tt <= t0) return { color: keys[0].color, level: keys[0].level, fx: track.fx };
  if (tt >= tn) return { color: keys[keys.length - 1].color, level: keys[keys.length - 1].level, fx: track.fx };
  let i = 0;
  while (i < keys.length - 1 && keys[i + 1].t < tt) i++;
  const a = keys[i],
    b = keys[i + 1];
  const f = (tt - a.t) / Math.max(1e-6, b.t - a.t);
  // smoothstep so gradient programs ease rather than snap
  const e = f * f * (3 - 2 * f);
  return {
    color: mixRgb(a.color, b.color, e),
    level: a.level + (b.level - a.level) * e,
    fx: track.fx,
  };
}

export interface TimelineState {
  /** per slot 0..7 */
  slots: ({
    group: string;
    color: RGB;
    level: number;
    colorB: RGB;
    fxType: number;
    fxAmount: number;
    fxSpeed: number;
    wavelength: number;
  } | null)[];
}

const FX_INDEX: Record<TimelineTrack['fx']['type'], number> = {
  none: 0,
  gradient: 1,
  flow: 2,
  chase: 3,
  breathe: 4,
};

/** Resolve the timeline into the 8 shader slots, honouring the bake's group order. */
export function buildTimelineState(
  scheme: DesignScheme,
  groupOrder: string[],
  t: number,
): TimelineState {
  const slots: TimelineState['slots'] = new Array(8).fill(null);
  for (let i = 0; i < 8; i++) {
    const g = groupOrder[i];
    if (g === undefined) continue;
    const track = scheme.timeline.tracks.find((tr) => tr.group === g);
    if (track) {
      const s = sampleTrack(track, t, scheme.timeline.duration);
      slots[i] = {
        group: g,
        color: s.color,
        level: s.level,
        colorB: track.fx.colorB,
        fxType: FX_INDEX[track.fx.type] ?? 0,
        fxAmount: track.fx.amount,
        fxSpeed: track.fx.speed,
        wavelength: track.fx.wavelength,
      };
    } else {
      // group with fixtures but no programmed track: full warm white
      const anyFixture = scheme.fixtures.find((f) => f.group === g);
      const tint = cctTint(3000);
      slots[i] = {
        group: g,
        color: tint,
        level: 1,
        colorB: tint,
        fxType: 0,
        fxAmount: 0,
        fxSpeed: 0,
        wavelength: 10,
      };
    }
  }
  return { slots };
}

export function makeCatalog(catalogTypes: LuminaireType[], imported: { id: string; name: string; text: string }[]): CatalogState {
  const types = [...catalogTypes];
  const iesTexts: Record<string, string> = {};
  for (const t of catalogTypes) iesTexts[t.id] = t.iesText;
  for (const imp of imported) {
    try {
      const t = toLuminaireType(
        imp.id,
        imp.name,
        '导入 IES',
        'flood',
        imp.text,
        0,
        4000,
        false,
        '用户导入的 IES 配光文件',
      );
      types.push(t);
      iesTexts[t.id] = imp.text;
    } catch {
      // skip invalid files rather than breaking the catalog
    }
  }
  return { types, byId: new Map(types.map((t) => [t.id, t])), iesTexts };
}
