// 演示数据：20 栋楼的合成街区 + 四类灯具库 + 默认布灯方案
import type {
  BlockDef,
  BuildingDef,
  FacadeMaterial,
  FixtureDef,
  PlacementDef,
  Scheme,
  Vec3,
  WindowDef,
} from '../core/types';
import { DEFAULT_REFLECTANCE } from '../core/types';

function rid(prefix: string, i: number): string {
  return `${prefix}-${String(i).padStart(3, '0')}`;
}

/** 生成矩形 footprint（x,z 为地面坐标，y=0） */
function rectFootprint(cx: number, cz: number, w: number, d: number): Vec3[] {
  return [
    [cx - w / 2, 0, cz - d / 2],
    [cx + w / 2, 0, cz - d / 2],
    [cx + w / 2, 0, cz + d / 2],
    [cx - w / 2, 0, cz + d / 2],
  ];
}

/** 在某条立面上按楼层生成住户窗 */
function makeWindows(b: BuildingDef, facadeIndex: number, edgeLength: number, floors: number, floorHeight: number): WindowDef[] {
  const out: WindowDef[] = [];
  const perFloor = Math.max(2, Math.floor(edgeLength / 3.2));
  const winW = Math.min(1.6, edgeLength / (perFloor + 1) * 0.6);
  const winH = 1.4;
  for (let f = 1; f <= floors; f++) {
    const v = f * floorHeight - floorHeight * 0.55; // 窗中心高度
    for (let k = 0; k < perFloor; k++) {
      const u = (edgeLength * (k + 1)) / (perFloor + 1);
      out.push({
        id: `${b.id}-w${facadeIndex}-${f}-${k}`,
        buildingId: b.id,
        facadeIndex,
        u,
        v,
        width: winW,
        height: winH,
      });
    }
  }
  return out;
}

/** 20 栋楼、两排夹街的合成街区 */
export function makeDemoBlock(): BlockDef {
  const buildings: BuildingDef[] = [];
  const materials: FacadeMaterial[] = ['stone', 'glass', 'paint'];
  const perRow = 10;
  const spacingX = 14;
  const startX = 8;
  const rowZ = [-14, 14]; // 南北两排，中间街道
  let idx = 0;
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < perRow; i++) {
      idx++;
      const w = 9 + ((idx * 7) % 4); // 9..12
      const d = 8 + ((idx * 3) % 3); // 8..10
      const cx = startX + i * spacingX;
      const cz = rowZ[row] + ((idx % 2) * 1.5);
      const floors = 6 + ((idx * 5) % 12); // 6..17 层
      const floorHeight = 3;
      const footprint = rectFootprint(cx, cz, w, d);
      const mat: Record<number, FacadeMaterial> = {};
      const refl: Record<number, number> = {};
      for (let e = 0; e < 4; e++) {
        const m = materials[(idx + e) % 3];
        mat[e] = m;
        refl[e] = DEFAULT_REFLECTANCE[m];
      }
      const b: BuildingDef = {
        id: rid('B', idx),
        name: `楼 ${idx} 号`,
        footprint,
        floors,
        floorHeight,
        materials: mat,
        reflectance: refl,
        windows: [],
      };
      // 沿街立面（row0 朝南 edge2，row1 朝北 edge0）布窗，侧立面少量
      const streetEdge = row === 0 ? 2 : 0;
      b.windows.push(...makeWindows(b, streetEdge, w, floors, floorHeight));
      b.windows.push(...makeWindows(b, 1, d, Math.min(floors, 8), floorHeight));
      buildings.push(b);
    }
  }
  return {
    id: 'block-demo',
    name: '示范街区（20 栋）',
    buildings,
    groundWidth: startX * 2 + (perRow - 1) * spacingX + 12,
    groundDepth: 48,
  };
}

/** 四类内置灯具 + 一条 IES 示例 */
export function makeDemoFixtures(): FixtureDef[] {
  return [
    {
      id: 'fx-flood-3000', name: 'LED 投光灯 3000K 150W', kind: 'flood', photometryType: 'cosN', n: 5,
      totalFluxLm: 12000, powerW: 150, cctK: 3000, rgb: [1, 1, 1], useRgb: false,
    },
    {
      id: 'fx-flood-rgb', name: 'RGB 投光灯 100W', kind: 'flood', photometryType: 'cosN', n: 8,
      totalFluxLm: 7000, powerW: 100, cctK: 4000, rgb: [0.4, 0.6, 1], useRgb: true,
    },
    {
      id: 'fx-wallwasher', name: '洗墙灯 4000K 60W', kind: 'wallwasher', photometryType: 'rectangular', beamHalfAngleDeg: 35,
      totalFluxLm: 4500, powerW: 60, cctK: 4000, rgb: [1, 1, 1], useRgb: false,
    },
    {
      id: 'fx-linear', name: '线条灯 2700K 1m 15W', kind: 'linear', photometryType: 'cosN', n: 2,
      totalFluxLm: 1200, powerW: 15, cctK: 2700, rgb: [1, 1, 1], useRgb: false,
      lengthM: 1, segmentSpacingM: 0.2,
    },
    {
      id: 'fx-point', name: '点光源 RGB 3W', kind: 'point', photometryType: 'cosN', n: 1,
      totalFluxLm: 240, powerW: 3, cctK: 5000, rgb: [1, 0.3, 0.3], useRgb: true,
    },
  ];
}

/** 一条最小自洽 IES（cos^3 形状，通量 8000 lm） */
export function sampleIESText(flux = 8000, n = 3): string {
  const nV = 19;
  const angles: number[] = [];
  const shape: number[] = [];
  for (let i = 0; i < nV; i++) {
    const deg = (90 * i) / (nV - 1);
    angles.push(deg);
    shape.push(Math.pow(Math.cos((deg * Math.PI) / 180), n));
  }
  const va = angles.map((d) => (d * Math.PI) / 180);
  let ti = 0;
  for (let i = 0; i < nV - 1; i++) {
    ti += 0.5 * (shape[i] * Math.sin(va[i]) + shape[i + 1] * Math.sin(va[i + 1])) * (va[i + 1] - va[i]);
  }
  const scale = flux / (2 * Math.PI * ti);
  const cd = shape.map((s) => s * scale);
  return [
    'IESNA:LM-63-1995',
    '[TEST] sample',
    '[MANUFAC] demo',
    'TILT=NONE',
    `1 ${flux} 1 ${nV} 1 1 1 0.3 0.3 0.15 1 1 100`,
    angles.join(' '),
    '0',
    cd.join(' '),
  ].join('\n');
}

/**
 * 默认布灯：每栋楼沿街立面底部布一排投光灯（阵列），屋顶加线条灯。
 * 故意让近街楼栋灯通量偏高，制造部分窗户超标，便于演示校核标红。
 */
export function makeDemoPlacements(block: BlockDef, fixtures: FixtureDef[]): PlacementDef[] {
  const flood = fixtures.find((f) => f.kind === 'flood')!;
  const linear = fixtures.find((f) => f.kind === 'linear')!;
  const out: PlacementDef[] = [];
  block.buildings.forEach((b, bi) => {
    const fp = b.footprint;
    const streetEdge = bi < 10 ? 2 : 0; // 与 makeDemoBlock 一致
    const a = fp[streetEdge];
    const c = fp[(streetEdge + 1) % 4];
    const width = Math.hypot(c[0] - a[0], c[2] - a[2]);
    const dir: Vec3 = [(c[0] - a[0]) / width, 0, (c[2] - a[2]) / width];
    const normal: Vec3 = [dir[2], 0, -dir[0]];
    const count = Math.max(2, Math.round(width / 3));
    const height = 0.4;
    // 投光灯阵列：贴墙 0.6m，瞄准立面中部偏上
    out.push({
      id: rid('P', bi + 1),
      fixtureId: flood.id,
      position: [a[0] + normal[0] * 0.6, height, a[2] + normal[2] * 0.6],
      aim: [a[0] + dir[0] * width * 0.5, b.floors * b.floorHeight * 0.55, a[2] + dir[2] * width * 0.5],
      axis: [1, 0, 0],
      dimmer: bi % 4 === 0 ? 1 : 0.7,
      groupId: 'g-flood',
      array: { buildingId: b.id, facadeIndex: streetEdge, spacingM: 3, marginM: 1, count, heightM: height, offsetM: 0.6 },
    });
    // 屋顶线条灯：沿立面顶边
    const topY = b.floors * b.floorHeight;
    out.push({
      id: rid('PL', bi + 1),
      fixtureId: linear.id,
      position: [a[0] + normal[0] * 0.2, topY, a[2] + normal[2] * 0.2],
      aim: [a[0] + normal[0] * 1.2, topY, a[2] + normal[2] * 1.2],
      axis: dir,
      dimmer: 0.8,
      groupId: 'g-linear',
    });
  });
  return out;
}

export function makeDemoScheme(): Scheme {
  const block = makeDemoBlock();
  const fixtures = makeDemoFixtures();
  const placements = makeDemoPlacements(block, fixtures);
  return {
    id: 'scheme-demo',
    name: '示范方案',
    updatedAt: Date.now(),
    block,
    fixtures,
    placements,
    groups: [
      { id: 'g-flood', name: '立面投光' },
      { id: 'g-linear', name: '屋顶线条' },
    ],
    program: {
      durationS: 30,
      loop: true,
      keyframes: [
        { timeS: 0, channels: { 'g-flood': { intensity: 0.8 }, 'g-linear': { rgb: [1, 0.6, 0.3] } } },
        { timeS: 15, channels: { 'g-flood': { intensity: 1 }, 'g-linear': { rgb: [0.3, 0.6, 1] } } },
        { timeS: 30, channels: { 'g-flood': { intensity: 0.8 }, 'g-linear': { rgb: [1, 0.6, 0.3] } } },
      ],
      flows: [{ groupId: 'g-linear', periodS: 8, wave: 'chase' }],
    },
    limits: { windowEvLux: 25, glareTiPct: 15, ulrPct: 25 },
  };
}
