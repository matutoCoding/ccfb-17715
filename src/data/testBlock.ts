import type { Building, WindowLayout, FacadeMaterial, Pt2 } from '../core/geometry';
import type { CameraView, DesignScheme, Project } from '../core/design';
import { newScheme, uid } from '../core/design';
import { autoLayout } from '../core/autolayout';
import { buildCatalog } from './catalog';
import type { LuminaireType } from '../core/luminaire';

/**
 * A believable 20-building block for the "老街亮化改造" case:
 * two rows fronting a 22 m street, mixed heights, three facade materials,
 * residential windows on most of them, plus out-of-scope neighbours behind
 * the rows that catch spill light.
 */

const STREET_HALF = 11; // facade line at z = ±11
const DEPTH = 13;

interface RowSpec {
  x: number;
  width: number;
  floors: number;
  material: FacadeMaterial;
  residential: boolean;
  name: string;
  setback?: number;
}

const SOUTH: RowSpec[] = [
  { x: -66, width: 17, floors: 6, material: 'stone', residential: true, name: '沿街 1 号' },
  { x: -47.5, width: 18, floors: 8, material: 'paint', residential: true, name: '沿街 3 号' },
  { x: -84, width: 15, floors: 7, material: 'glass', residential: false, name: '沿街商厦' },
  { x: -28, width: 19, floors: 5, material: 'stone', residential: true, name: '沿街 5 号' },
  { x: -8, width: 19.5, floors: 11, material: 'glass', residential: false, name: '商厦 A 座' },
  { x: 12.5, width: 20, floors: 7, material: 'stone', residential: true, name: '沿街 9 号' },
  { x: 92, width: 16, floors: 9, material: 'glass', residential: false, name: '沿街支行' },
  { x: 33, width: 19, floors: 9, material: 'paint', residential: true, name: '沿街 11 号' },
  { x: 53, width: 18, floors: 6, material: 'stone', residential: true, name: '沿街 13 号' },
  { x: 72, width: 18, floors: 4, material: 'paint', residential: true, name: '沿街 15 号' },
];

const NORTH: RowSpec[] = [
  { x: -60, width: 18, floors: 7, material: 'paint', residential: true, name: '沿街 2 号' },
  { x: -40.5, width: 19, floors: 10, material: 'stone', residential: true, name: '沿街 4 号' },
  { x: -20, width: 19.5, floors: 6, material: 'stone', residential: true, name: '沿街 6 号' },
  { x: 0, width: 20, floors: 8, material: 'glass', residential: true, name: '沿街 8 号' },
  { x: 21, width: 20, floors: 6, material: 'paint', residential: true, name: '沿街 10 号' },
  { x: 42, width: 19, floors: 12, material: 'stone', residential: true, name: '沿街 12 号' },
  { x: 84, width: 18, floors: 8, material: 'paint', residential: false, name: '沿街百货' },
  { x: 62, width: 18, floors: 5, material: 'paint', residential: true, name: '沿街 14 号' },
];

function rect(cx: number, z0: number, width: number, depth: number): Pt2[] {
  const x0 = cx - width / 2;
  const x1 = cx + width / 2;
  // CCW in (x, z) so outward normals point away from the street
  return [
    [x0, z0],
    [x0, z0 + depth],
    [x1, z0 + depth],
    [x1, z0],
  ];
}

const WINDOWS: WindowLayout = {
  width: 1.8,
  height: 1.6,
  sill: 0.95,
  gapX: 1.5,
  marginX: 1.2,
  streetFacingOnly: true,
};

export function buildTestBlock(): { buildings: Building[]; streetWidth: number } {
  const buildings: Building[] = [];
  let i = 0;

  for (const r of SOUTH) {
    const id = `b${String(++i).padStart(2, '0')}`;
    buildings.push({
      id,
      name: r.name,
      footprint: rect(r.x, -STREET_HALF - DEPTH, r.width, DEPTH),
      floors: r.floors,
      floorHeight: 3.35,
      baseY: 0,
      defaultMaterial: r.material,
      wallMaterials: { 3: r.material === 'stone' ? 'stone' : r.material },
      reflectances: {},
      windows: WINDOWS,
      residential: r.residential,
      parapet: 0.9,
      inScope: true,
    });
  }
  for (const r of NORTH) {
    const id = `b${String(++i).padStart(2, '0')}`;
    buildings.push({
      id,
      name: r.name,
      footprint: rect(r.x, STREET_HALF, r.width, DEPTH),
      floors: r.floors,
      floorHeight: 3.35,
      baseY: 0,
      defaultMaterial: r.material,
      wallMaterials: {},
      reflectances: {},
      windows: WINDOWS,
      residential: r.residential,
      parapet: 0.9,
      inScope: true,
    });
  }

  // Out-of-scope neighbours behind the south row: they receive spill from the
  // north row's lights, which is exactly what the study has to report.
  const neighbours: RowSpec[] = [
    { x: -46, width: 24, floors: 9, material: 'paint', residential: true, name: '后排住宅 1', setback: -44 },
    { x: -6, width: 26, floors: 14, material: 'glass', residential: false, name: '后排办公楼', setback: -46 },
    { x: 38, width: 24, floors: 8, material: 'stone', residential: true, name: '后排住宅 2', setback: -44 },
  ];
  for (const r of neighbours) {
    const id = `n${String(++i).padStart(2, '0')}`;
    buildings.push({
      id,
      name: r.name,
      footprint: rect(r.x, r.setback!, 24, 16),
      floors: r.floors,
      floorHeight: 3.5,
      baseY: 0,
      defaultMaterial: r.material,
      wallMaterials: {},
      reflectances: {},
      windows: WINDOWS,
      residential: r.residential,
      parapet: 1.1,
      inScope: false,
    });
  }

  return { buildings, streetWidth: STREET_HALF * 2 };
}

export function buildTestViews(): CameraView[] {
  return [
    {
      id: 'street',
      name: '街道视点',
      kind: 'street',
      position: [-72, 1.65, 2.5],
      target: [4, 11, -2],
      fov: 0.98,
    },
    {
      id: 'distant',
      name: '远处视点',
      kind: 'distant',
      position: [138, 46, 104],
      target: [-2, 12, 0],
      fov: 0.7,
    },
    {
      id: 'aerial',
      name: '鸟瞰',
      kind: 'aerial',
      position: [64, 118, 96],
      target: [0, 6, 0],
      fov: 0.86,
    },
    {
      id: 'opposite',
      name: '对面楼窗视点',
      kind: 'free',
      position: [0, 16, 9.5],
      target: [0, 10, -11],
      fov: 1.1,
    },
  ];
}

export function buildDemoProject(): Project {
  const { buildings, streetWidth } = buildTestBlock();
  const a = newScheme('方案 A · 檐口上照');
  const b = newScheme('方案 B · 洗墙+线条');
  const now = new Date().toISOString();
  return {
    id: uid('proj'),
    name: '老街亮化改造 · 示范街区',
    createdAt: now,
    updatedAt: now,
    zone: 'E2',
    curfew: 'pre',
    buildings,
    streetWidth,
    schemes: [seedSchemeA(a, buildings), seedSchemeB(b, buildings)],
    views: buildTestViews(),
    activeSchemeId: a.id,
    compareSchemeId: null,
    ambient: { skyLuminance: 0.28, streetLuminance: 1.1, moon: true },
  };
}


/**
 * Two seeded schemes with a real design intent and a real trade-off:
 *
 *  A — cornice uplights on every street facade. The look the owner fell in love
 *      with, and the one that flooded the residents: wide-beamed floods aimed up
 *      the facade throw a lot of light past the parapet.
 *
 *  B — wall-washers + linear cornice runs, tighter beams, lower aim points and
 *      a low-level cut-off pair. Almost the same wall luminance with far less
 *      upward and cross-street spill.
 *
 * Both are generated through the same autoLayout the user can invoke, so the
 * seeded state is reachable by hand.
 */
function seedSchemeA(a: DesignScheme, buildings: Building[]): DesignScheme {
  const types = new Map(buildCatalog().types.map((t) => [t.id, t]));
  const r = autoLayout(null, buildings, types, {
    mode: 'up-flood',
    typeId: 'flood-36x18-48w',
    spacing: 9.0,
    mountHeight: 0.35,
    offset: 6.5,
    aimFraction: 0.8,
    buildingIds: null,
    span: 1.2,
    minWallHeight: 0,
    nonResidentialOnly: false,
    podiumFloors: 0,
    corniceStandoff: 0,
    group: 'A',
    dim: 1,
  });
  a.fixtures = r.fixtures;
  a.name = '方案 A · 檐口上照泛光';
  a.targets = { facadeLuminance: 10, uniformityMin: 0.35 };
  a.timeline = {
    duration: 24,
    loop: true,
    tracks: [
      {
        group: 'A',
        label: 'A 组 · 主立面',
        keys: [
          { t: 0, color: { r: 1.0, g: 0.86, b: 0.66 }, level: 1 },
          { t: 12, color: { r: 1.0, g: 0.94, b: 0.86 }, level: 1 },
          { t: 24, color: { r: 1.0, g: 0.86, b: 0.66 }, level: 1 },
        ],
        fx: { type: 'none', speed: 0.4, amount: 0, colorB: { r: 0.3, g: 0.6, b: 1 }, wavelength: 18 },
      },
    ],
  };
  return a;
}

function seedSchemeB(b: DesignScheme, buildings: Building[]): DesignScheme {
  const types = new Map(buildCatalog().types.map((t) => [t.id, t]));
  const commercial = buildings.filter((x) => !x.residential).map((x) => x.id);

  // Shielded ground-mounted uplights on the commercial frontages. The deep louvre
  // holds the beam inside the facade it is lighting, which is what keeps the
  // dwellings opposite inside their limit.
  const up = autoLayout(null, buildings, types, {
    mode: 'up-flood',
    typeId: 'flood-shielded-10x6-36w',
    spacing: 7,
    mountHeight: 0.35,
    offset: 3.5,
    aimFraction: 0.8,
    buildingIds: null,
    span: 1.0,
    minWallHeight: 0,
    nonResidentialOnly: true,
    podiumFloors: 0,
    corniceStandoff: 0,
    group: 'W',
    dim: 1.0,
  });
  // A quiet cornice outline on the same commercial blocks
  const line = autoLayout(commercial, buildings, types, {
    mode: 'linear-cornice',
    typeId: 'linear-15-12w',
    spacing: 1.0,
    mountHeight: 0.25,
    offset: 0.25,
    aimFraction: 0.18,
    buildingIds: commercial,
    span: 1.0,
    minWallHeight: 0,
    nonResidentialOnly: true,
    podiumFloors: 0,
    corniceStandoff: 0,
    group: 'L',
    dim: 0.5,
  });
  b.fixtures = [...up.fixtures, ...line.fixtures];
  b.name = '方案 B · 截光地埋灯 + 线条勾边';
  b.targets = { facadeLuminance: 8, uniformityMin: 0.45 };
  b.timeline = {
    duration: 30,
    loop: true,
    tracks: [
      {
        group: 'W',
        label: 'W 组 · 截光地埋主光',
        keys: [
          { t: 0, color: { r: 1.0, g: 0.9, b: 0.75 }, level: 0.92 },
          { t: 15, color: { r: 1.0, g: 0.93, b: 0.83 }, level: 0.96 },
          { t: 30, color: { r: 1.0, g: 0.9, b: 0.75 }, level: 0.92 },
        ],
        fx: { type: 'none', speed: 0.3, amount: 0, colorB: { r: 0.3, g: 0.6, b: 1 }, wavelength: 20 },
      },
      {
        group: 'L',
        label: 'L 组 · 檐口线条',
        keys: [
          { t: 0, color: { r: 0.42, g: 0.7, b: 1.0 }, level: 0.9 },
          { t: 10, color: { r: 0.95, g: 0.62, b: 0.3 }, level: 0.95 },
          { t: 20, color: { r: 0.42, g: 0.7, b: 1.0 }, level: 0.9 },
          { t: 30, color: { r: 0.42, g: 0.7, b: 1.0 }, level: 0.9 },
        ],
        fx: { type: 'flow', speed: 0.55, amount: 0.55, colorB: { r: 0.15, g: 0.45, b: 0.95 }, wavelength: 14 },
      },
    ],
  };
  return b;
}
