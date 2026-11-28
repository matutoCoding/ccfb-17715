// 测试街区与演示方案生成
import { DistrictSpec, BuildingSpec, Scheme, PlacedLight, LuminaireDef } from '../types';
import { mulberry32, uid } from '../core/util';
import { quatFromAxis, norm, sub, V } from '../core/illum';

export function defaultDistrict(seed = 7): DistrictSpec {
  const rng = mulberry32(seed);
  const streetWidth = 24;
  const buildings: BuildingSpec[] = [];
  const mats: BuildingSpec['material'][] = ['stone', 'glass', 'paint'];
  const albedoOf = (m: BuildingSpec['material']) => (m === 'stone' ? 0.45 : m === 'glass' ? 0.18 : 0.65);

  for (const side of [1, -1]) {
    let cursor = -135;
    for (let i = 0; i < 10; i++) {
      const w = 16 + rng() * 16;
      const d = 14 + rng() * 8;
      const floors = 4 + Math.floor(rng() * 23);
      const mat = mats[Math.floor(rng() * 3)];
      const x = cursor + w / 2;
      const z = side * (streetWidth / 2 + 4 + d / 2);
      buildings.push({
        id: uid(),
        name: `${side > 0 ? '北' : '南'}${i + 1}栋`,
        x, z, width: w, depth: d,
        floors, floorHeight: 3,
        material: mat,
        albedo: albedoOf(mat),
        residential: rng() < 0.5,
        windowRatio: 0.55 + rng() * 0.35,
      });
      cursor += w + 4 + rng() * 8;
    }
  }
  return { seed, streetWidth, buildings };
}

/** 演示方案: 几栋楼做洗墙 + 轮廓 + 投光 */
export function defaultScheme(defs: LuminaireDef[], district: DistrictSpec): Scheme {
  const lights: PlacedLight[] = [];
  const wallwasher = defs.find((d) => d.kind === 'wallwasher')!;
  const linear = defs.find((d) => d.kind === 'linear')!;
  const flood = defs.find((d) => d.name.includes('中束')) ?? defs.find((d) => d.kind === 'flood')!;

  const pick = [1, 4, 6, 12, 15, 18]; // 楼栋索引
  for (const bi of pick) {
    const b = district.buildings[bi];
    if (!b) continue;
    const h = b.floors * b.floorHeight;
    const side = Math.sign(b.z); // 北楼 +1, 立面朝向街道(-z 方向)
    const facadeZ = b.z - side * b.depth / 2;
    const out = -side; // 指向街道的外法线 z 分量

    // 洗墙灯: 沿立面底部, 间隔 4m, 离墙 2m, 瞄 75% 高度
    const nW = Math.max(2, Math.floor(b.width / 4));
    for (let i = 0; i < nW; i++) {
      const x = b.x - b.width / 2 + ((i + 0.5) / nW) * b.width;
      const pos: [number, number, number] = [x, 0.4, facadeZ + out * 2.0];
      const aim = V(x, h * 0.75, facadeZ);
      const axis = norm(sub(aim, V(pos[0], pos[1], pos[2])));
      lights.push({
        id: uid(), defId: wallwasher.id, position: pos, quaternion: quatFromAxis(axis),
        colorTempK: 3000, rgb: [1, 0.72, 0.4], useRgb: false, dimmer: 1,
        group: '洗墙', targetBuildingId: b.id,
      });
    }

    // 线条灯: 沿屋顶轮廓, 间隔 1.2m
    const nL = Math.max(2, Math.floor(b.width / 1.2));
    for (let i = 0; i < nL; i++) {
      const x = b.x - b.width / 2 + ((i + 0.5) / nL) * b.width;
      const pos: [number, number, number] = [x, h + 0.15, facadeZ + out * 0.3];
      const axis = norm(V(0, 0.5, out * 1)); // 略向上朝外
      lights.push({
        id: uid(), defId: linear.id, position: pos, quaternion: quatFromAxis(axis),
        colorTempK: 4000, rgb: [1, 0.75, 0.3], useRgb: true, dimmer: 0.9,
        group: '轮廓', targetBuildingId: b.id,
      });
    }

    // 投光灯: 街对面 2 台, 瞄 60% 高度
    for (const fx of [-0.25, 0.25]) {
      const pos: [number, number, number] = [b.x + fx * b.width, 0.3, facadeZ + out * 10];
      const aim = V(b.x + fx * b.width, h * 0.6, facadeZ);
      const axis = norm(sub(aim, V(pos[0], pos[1], pos[2])));
      lights.push({
        id: uid(), defId: flood.id, position: pos, quaternion: quatFromAxis(axis),
        colorTempK: 3000, rgb: [1, 1, 1], useRgb: false, dimmer: 0.9,
        group: '泛光', targetBuildingId: b.id,
      });
    }
  }

  return {
    id: uid(),
    name: '演示方案',
    updatedAt: Date.now(),
    lights,
    show: {
      duration: 12,
      tracks: [
        {
          group: '轮廓', effect: 'flow', speed: 1,
          keyframes: [
            { t: 0, color: [1, 0.25, 0.2], intensity: 1 },
            { t: 4, color: [0.2, 1, 0.55], intensity: 1 },
            { t: 8, color: [0.3, 0.5, 1], intensity: 1 },
          ],
        },
        {
          group: '洗墙', effect: 'gradient', speed: 0.5,
          keyframes: [
            { t: 0, color: [1, 0.75, 0.45], intensity: 1 },
            { t: 6, color: [0.85, 0.85, 1], intensity: 1 },
          ],
        },
      ],
    },
    windowEvLimit: 5,
  };
}
