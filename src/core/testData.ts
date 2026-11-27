// 测试数据：20 栋楼的街区 + 自动布灯方案
import type {
  BuildingDef,
  FacadeMaterial,
  LuminaireDef,
  PhotometricData,
  PlacementDef,
  Scheme,
  StreetDef,
} from "./types";
import { DEFAULT_LIMITS } from "./types";
import { buildLuminaireLibrary, buildPhotometricLibrary } from "./photometrics";
import { add, normalize, scale, sub } from "./math3d";
import { facadeGeoms, generateWindows, rectFootprint } from "./geometry";

export interface TestData {
  photometries: PhotometricData[];
  luminaires: LuminaireDef[];
  scheme: Scheme;
}

const MATERIAL_CYCLE: { material: FacadeMaterial; reflectance: number }[] = [
  { material: "stone", reflectance: 0.35 },
  { material: "glass", reflectance: 0.18 },
  { material: "paint", reflectance: 0.55 },
];

function makeBuilding(index: number, side: 1 | -1, row: number): BuildingDef {
  const width = 12 + (index % 3) * 3;          // 12..18 m
  const depth = 10 + ((index + 1) % 2) * 2;    // 10..12 m
  const floors = 6 + (index % 6);              // 6..11 层
  const floorHeight = 3.2;
  const x = -90 + row * 20;
  const z = side * (10 + depth / 2);
  const footprint = rectFootprint(x, z, width, depth);
  const id = `b-${index + 1}`;
  const b: BuildingDef = {
    id,
    name: `${side === -1 ? "北" : "南"}侧 ${row + 1}号楼`,
    footprint,
    floors,
    floorHeight,
    facades: footprint.map((_, edgeIndex) => {
      const m = MATERIAL_CYCLE[(index + edgeIndex) % 3];
      return { edgeIndex, material: m.material, reflectance: m.reflectance, windows: [] };
    }),
  };
  // 开窗：每条立面按长度决定列数
  const geoms = facadeGeoms(b);
  b.facades.forEach((f) => {
    const g = geoms[f.edgeIndex];
    const cols = Math.max(2, Math.round(g.length / 4));
    f.windows = generateWindows(f, g, floors, floorHeight, cols);
  });
  return b;
}

export function createTestStreet(): StreetDef {
  const buildings: BuildingDef[] = [];
  let idx = 0;
  for (let row = 0; row < 10; row++) {
    buildings.push(makeBuilding(idx++, -1, row));
    buildings.push(makeBuilding(idx++, 1, row));
  }
  return { id: "street-demo", name: "示范街（20 栋）", width: 20, length: 220, buildings };
}

/** 每栋楼每条立面自动布灯：地面宽角投光灯洗墙 + 檐口线条灯，保证各视点都有光照 */
export function autoPlaceLights(street: StreetDef): PlacementDef[] {
  const placements: PlacementDef[] = [];
  let n = 0;
  for (const b of street.buildings) {
    const geoms = facadeGeoms(b);
    const h = b.floors * b.floorHeight;
    // 对每条立面布灯，使建筑四周都被洗亮；控制密度保证总灯数在渲染容量内
    for (const facade of geoms) {
      const count = Math.max(2, Math.round(facade.length / 6));
      for (let i = 0; i < count; i++) {
        const u = (i + 0.5) / count;
        const wallPoint = add(add(facade.start, scale(facade.tangent, u * facade.length)),
          scale(facade.normal, 0.05));
        const base = add(wallPoint, scale(facade.normal, 1.2));
        base.y = 0.3;
        const aim = { ...wallPoint, y: Math.min(h * 0.45, 8) };
        placements.push({
          id: `p-${++n}`,
          luminaireId: "lum-flood-wide",
          position: base,
          aim,
          roll: 0,
          dimmer: 0.9,
          hostBuildingId: b.id,
          groupId: `grp-${b.id}`,
        });
      }
      // 檐口线条灯：瞄准下方墙面，方向严格向下
      const segCount = Math.max(2, Math.round(facade.length / 6));
      for (let i = 0; i < segCount; i++) {
        const u = (i + 0.5) / segCount;
        const wallPoint = add(add(facade.start, scale(facade.tangent, u * facade.length)),
          scale(facade.normal, 0.05));
        const pos = add(wallPoint, scale(facade.normal, 0.15));
        pos.y = h - 0.4;
        const aim = add(wallPoint, scale(facade.normal, 0.02));
        aim.y = Math.max(0.5, h - 2.5);
        placements.push({
          id: `p-${++n}`,
          luminaireId: "lum-linear-12",
          position: pos,
          aim,
          roll: 0,
          dimmer: 0.7,
          hostBuildingId: b.id,
          groupId: `grp-${b.id}-top`,
        });
      }
    }
  }
  return placements;
}

export function createTestData(): TestData {
  const photometries = buildPhotometricLibrary();
  const luminaires = buildLuminaireLibrary();
  const street = createTestStreet();
  const placements = autoPlaceLights(street);
  const scheme: Scheme = {
    id: `scheme-${Date.now()}`,
    name: "示范街默认方案",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    street,
    placements,
    program: null,
    limits: { ...DEFAULT_LIMITS },
  };
  return { photometries, luminaires, scheme };
}

/** 沿立面线条等距自动排灯（布灯设计页调用） */
export function placeAlongLine(
  start: { position: { x: number; y: number; z: number } },
  end: { position: { x: number; y: number; z: number } },
  count: number,
  luminaireId: string,
  hostBuildingId: string | null,
  idPrefix: string
): PlacementDef[] {
  const out: PlacementDef[] = [];
  const dir = normalize(sub(end.position, start.position));
  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count;
    const position = {
      x: start.position.x + (end.position.x - start.position.x) * t,
      y: start.position.y + (end.position.y - start.position.y) * t,
      z: start.position.z + (end.position.z - start.position.z) * t,
    };
    out.push({
      id: `${idPrefix}-${i + 1}-${Math.round(position.x * 10)}`,
      luminaireId,
      position,
      aim: { x: position.x + dir.x, y: position.y + dir.y - 0.2, z: position.z + dir.z },
      roll: 0,
      dimmer: 1,
      hostBuildingId,
      groupId: null,
    });
  }
  return out;
}
