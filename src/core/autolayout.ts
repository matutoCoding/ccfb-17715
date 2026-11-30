import type { Fixture } from '../core/luminaire';
import type { Building, Wall } from '../core/geometry';
import { buildWalls } from '../core/geometry';
import { uid } from '../core/design';
import { aimToward } from '../core/luminaire';
import { add, mul, norm, sub, type V3, len, clamp, dot } from '../core/math';
import type { LuminaireType } from '../core/luminaire';

export type AutoMode = 'down-wash' | 'up-flood' | 'linear-cornice' | 'linear-vertical';

export interface AutoParams {
  mode: AutoMode;
  typeId: string;
  /** horizontal spacing between luminaires, m */
  spacing: number;
  /**
   * Cornice-mounted presets (down-wash, linear) measure this DOWN from the
   * parapet; up-flood measures it UP from the wall base.
   */
  mountHeight: number;
  /** metres inset from the wall face */
  offset: number;
  /** aim point relative height as a fraction of wall height */
  aimFraction: number;
  /** only these buildings */
  buildingIds: string[] | null;
  /** only facades at least this tall (m); 0 = all */
  minWallHeight: number;
  /**
   * Skip residential facades: a cornice light directly above someone's window
   * is the single worst thing you can do in an obtrusive-light study, so the
   * auto-layout must be able to exclude them the way a designer would.
   */
  nonResidentialOnly: boolean;
  /**
   * For residential blocks: light only the commercial podium, i.e. the first
   * `podiumFloors` storeys. The dwellings above keep unlit soffits and the
   * window illuminance stays inside the limit while the street still reads as lit.
   * 0 = light the full facade.
   */
  podiumFloors: number;
  /**
   * Mount the cornice run on a stand-off bracket so it clears the parapet by this
   * distance, and hand the fixture a downward-only aim. Without it a wash light
   * mounted 0.3 m proud of the wall at podium height has the parlour windows
   * directly above it in its beam — the exact complaint this study is about.
   */
  corniceStandoff: number;
  /** linear fixture run length, m */
  span: number;
  group: string;
  dim: number;
}

export interface AutoResult {
  fixtures: Fixture[];
  /** per-wall count for the summary */
  perWall: { buildingId: string; edge: number; count: number }[];
  skipped: string[];
}

/**
 * Generates a cornice uplight (or wash / linear) scheme for the selected walls.
 *
 * Spacing is driven by the beam and the wall height: a wide wash needs fewer
 * points, a narrow flood needs more. The aim is placed at `aimFraction` of the
 * wall height so the brightest part of the beam lands mid-facade, which is what
 * keeps uniformity up without over-driving the cornice.
 */
export function autoLayout(
  buildingIds: string[] | null,
  buildings: Building[],
  types: Map<string, LuminaireType>,
  p: AutoParams,
): AutoResult {
  const type = types.get(p.typeId);
  if (!type) return { fixtures: [], perWall: [], skipped: ['未选择灯具型号'] };

  const fixtures: Fixture[] = [];
  const perWall: AutoResult['perWall'] = [];
  const skipped: string[] = [];
  const targets = buildings.filter(
    (b) =>
      b.inScope &&
      (buildingIds === null || buildingIds.includes(b.id)) &&
      // residential status is a property of the building, so this must be decided
      // before we get to individual walls — a residential block has no "safe" wall
      (!p.nonResidentialOnly || !b.residential),
  );

  for (const b of targets) {
    const walls = buildWalls(b);
    const streetFacing = walls.filter((w) => isStreetFacing(w, b));
    const chosen = streetFacing.length ? streetFacing : walls;
    for (const w of chosen) {
      // A podium run covers only the lower storeys: the lit part of the wall is
      // shorter, so the cornice it hangs from sits at podium height.
      const storey = b.floorHeight || 3.3;
      const podiumH = p.podiumFloors > 0 ? Math.min(w.height, p.podiumFloors * storey) : w.height;
      const wEff: Wall = podiumH < w.height ? { ...w, height: podiumH } : w;
      // cornice presets hang from the top of the facade; uplights stand at its foot
      const corniceY =
        w.baseY + wEff.height - (p.mode === 'down-wash' || p.mode === 'linear-cornice' ? p.mountHeight : 0);
      // a wall-washer is set back under the cornice, not proud on it
      const mountOffset = p.mode === 'down-wash' ? Math.max(0.2, p.offset) : p.offset;
      const baseY = w.baseY + (p.mode === 'down-wash' || p.mode === 'linear-cornice' ? 0 : p.mountHeight);
      if (w.width < 2) {
        skipped.push(`${b.name} 立面${w.edge + 1} 过窄`);
        continue;
      }
      if (p.mode === 'linear-cornice') {
        // a continuous run along the cornice, one fixture per `span` metres
        const n = Math.max(1, Math.round(w.width / Math.max(1.2, p.span)));
        const step = w.width / n;
        for (let i = 0; i < n; i++) {
          const u = (i + 0.5) * step;
          const mount: V3 = [
            w.origin[0] + w.u[0] * u + w.n[0] * p.offset,
            corniceY,
            w.origin[2] + w.u[2] * u + w.n[2] * p.offset,
          ];
          const aimPt: V3 = [
            w.origin[0] + w.u[0] * u + w.n[0] * 0.05,
            w.baseY + wEff.height * (1 - p.aimFraction),
            w.origin[2] + w.u[2] * u + w.n[2] * 0.05,
          ];
          fixtures.push(mkFixture(mount, aimPt, w, u, p, type, step * 0.98, 'linear'));
        }
      } else if (p.mode === 'linear-vertical') {
        // vertical corner accents: one run per wall edge
        for (const end of [0.4, w.width - 0.4]) {
          const mount: V3 = [
            w.origin[0] + w.u[0] * end + w.n[0] * p.offset,
            w.baseY + p.mountHeight,
            w.origin[2] + w.u[2] * end + w.n[2] * p.offset,
          ];
          const aimPt: V3 = [
            w.origin[0] + w.u[0] * end + w.n[0] * 0.05,
            w.baseY + wEff.height * 0.55,
            w.origin[2] + w.u[2] * end + w.n[2] * 0.05,
          ];
          fixtures.push(mkFixture(mount, aimPt, w, end, p, type, wEff.height * 0.8, 'vert'));
        }
      } else {
        const spacing = Math.max(1.2, p.spacing);
        const n = Math.max(1, Math.round(w.width / spacing));
        const step = w.width / n;
        for (let i = 0; i < n; i++) {
          const u = (i + 0.5) * step;
          const downMode = p.mode === 'down-wash';
          const mount: V3 = [
            w.origin[0] + w.u[0] * u + w.n[0] * (downMode ? mountOffset : p.offset),
            downMode ? corniceY - 0.12 : baseY,
            w.origin[2] + w.u[2] * u + w.n[2] * (downMode ? mountOffset : p.offset),
          ];
          // Down-wash hangs on the underside of the cornice and throws its beam
          // down onto the wall below, so nothing above the fixture is lit.
          const aimPt: V3 = [
            w.origin[0] + w.u[0] * u + w.n[0] * 0.05,
            downMode ? w.baseY + wEff.height * p.aimFraction : w.baseY + wEff.height * (1 - p.aimFraction),
            w.origin[2] + w.u[2] * u + w.n[2] * 0.05,
          ];
          const span = downMode ? Math.min(step * 0.9, 1.6) : Math.min(step * 0.9, 1.2);
          fixtures.push(mkFixture(mount, aimPt, w, u, p, type, span, p.mode));
        }
      }
      perWall.push({ buildingId: b.id, edge: w.edge, count: fixtures.length });
    }
  }
  // recompute per-wall counts properly
  const counts = new Map<string, number>();
  for (const f of fixtures) {
    const k = `${f.host?.buildingId}#${f.host?.wallIndex}`;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return {
    fixtures,
    perWall: Array.from(counts.entries()).map(([k, count]) => {
      const [buildingId, edge] = k.split('#');
      return { buildingId, edge: Number(edge), count };
    }),
    skipped,
  };
}

function mkFixture(
  mount: V3,
  aimPt: V3,
  w: Wall,
  u: number,
  p: AutoParams,
  type: LuminaireType,
  span: number,
  mode: string,
): Fixture {
  return {
    id: uid('fx'),
    typeId: p.typeId,
    position: mount,
    aim: aimToward(mount, aimPt),
    azRef: w.u,
    dim: p.dim,
    group: p.group,
    host: { buildingId: w.buildingId, wallIndex: w.edge, u, v: p.mountHeight },
    span: type.kind === 'linear' ? span : undefined,
    enabled: true,
  };
}

/** A wall belongs to the street if its outward normal points toward z = 0. */
export function isStreetFacing(w: Wall, b: Building): boolean {
  // the street runs along x with the centreline at z ≈ 0
  const cz = b.footprint.reduce((s, q) => s + q[1], 0) / b.footprint.length;
  const toStreet = cz > 0 ? -1 : 1;
  return w.n[2] * toStreet > 0.5;
}

export const AUTO_PRESETS: Record<AutoMode, { label: string; hint: string; defaults: Partial<AutoParams> }> = {
  'up-flood': {
    label: '地面投光上照',
    hint: '灯具立在街侧退界地面，离墙数米向上投射——老街区最常用，也最容易造成窗面超限与上射光',
    defaults: { spacing: 6.5, mountHeight: 0.35, offset: 5.5, aimFraction: 0.72, span: 1.2 },
  },
  'down-wash': {
    label: '檐口下照洗墙',
    hint: '灯具装在檐口，贴着立面往下洗，光不外溢到街道',
    defaults: { spacing: 3.6, mountHeight: 0.6, offset: 0.45, aimFraction: 0.8, span: 1.2 },
  },
  'linear-cornice': {
    label: '檐口线条灯',
    hint: '沿檐口连续布线条灯，勾勒建筑轮廓',
    defaults: { spacing: 1.2, mountHeight: 0.25, offset: 0.25, aimFraction: 0.18, span: 1.0 },
  },
  'linear-vertical': {
    label: '竖向棱线灯',
    hint: '在墙角竖向布灯，强调体量分段',
    defaults: { spacing: 1.5, mountHeight: 0.5, offset: 0.3, aimFraction: 0.7, span: 1.0 },
  },
};
