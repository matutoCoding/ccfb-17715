import { describe, expect, it } from "vitest";
import { Photometry, buildFrame, directIlluminance, intensityAt } from "./photometry";
import { buildPhotometricLibrary, parseIes } from "./photometrics";
import { interp1, rad2deg, deg2rad, normalize, sub, scale, dot } from "./math3d";
import { computeSpill, buildContext } from "./analysis";
import { OcclusionWorld, rectFootprint } from "./geometry";
import type { BuildingDef, PlacementDef, Scheme } from "./types";
import { createTestData } from "./testData";

const PHOTOS = buildPhotometricLibrary();
const photo = (id: string) => new Photometry(PHOTOS.find((p) => p.id === id)!);

function rt(
  photometricId: string,
  flux: number,
  position: PlacementDef["position"],
  aim: PlacementDef["aim"],
  host: string | null = null
) {
  const p: PlacementDef = {
    id: "t", luminaireId: "x", position, aim, roll: 0, dimmer: 1,
    hostBuildingId: host, groupId: null,
  };
  const photometry = photo(photometricId);
  return {
    placement: p,
    frame: buildFrame(p),
    photometry,
    fluxScale: flux / photometry.data.referenceFlux,
    sourceArea: 0.02,
  };
}

describe("光度学内核 —— 手算基准对照（误差 < 5%）", () => {
  it("正入射：E = I / r²", () => {
    // 宽角投光灯，1000lm，瞄准墙上正对点，距离 5m
    // 墙面位于 z=0，灯在 z=-r 侧，光线朝 +z；受光面法线与光线同向 +z
    const r = 5;
    const lamp = rt("ies-flood-wide", 1000, { x: 0, y: 3, z: -r }, { x: 0, y: 3, z: 0 });
    const normal = { x: 0, y: 0, z: 1 };
    // 测点放在灯侧表面 z=-0.02
    const pointLit = { x: 0, y: 3, z: -0.02 };
    const resLit = directIlluminance(lamp, pointLit, normal);
    const cd0 = interp1(lamp.photometry.data.verticalAngles, lamp.photometry.data.candela[0], 0);
    const rr = r - 0.02;
    const expected = cd0 / (rr * rr);
    expect(resLit.cd).toBeCloseTo(cd0, 6);
    expect(Math.abs(resLit.lux - expected) / expected).toBeLessThan(0.002);
  });

  it("斜入射：E = I(θ)·cos(i) / r²，三点不同入射角", () => {
    // 灯在 z=-6，光线朝 +z，受光面法线 +z，测点 z=-0.02
    const lamp = rt("ies-flood-medium", 1000, { x: 0, y: 4, z: -6 }, { x: 0, y: 4, z: 0 });
    const normal = { x: 0, y: 0, z: 1 };
    for (const dy of [-2, 0, 2.5]) {
      const point = { x: 0, y: 4 + dy, z: -0.02 };
      const res = directIlluminance(lamp, point, normal);

      const dx = point.x - lamp.frame.position.x;
      const dyy = point.y - lamp.frame.position.y;
      const dz = point.z - lamp.frame.position.z;
      const r = Math.hypot(dx, dyy, dz);
      const cosI = dz / r;                 // 法线 +z 与光线（dz>0）同向
      const theta = rad2deg(Math.acos(cosI));
      const cdTable = interp1(lamp.photometry.data.verticalAngles, lamp.photometry.data.candela[0], theta);
      const expected = (cdTable * cosI) / (r * r);
      expect(Math.abs(res.lux - expected) / expected).toBeLessThan(0.005);
    }
  });

  it("离轴水平角：旋转对称灯具任意方位结果一致", () => {
    const lamp = rt("ies-flood-wide", 1000, { x: 0, y: 6, z: -8 }, { x: 0, y: 6, z: 0 });
    const normal = { x: 0, y: 0, z: 1 };
    const e1 = directIlluminance(lamp, { x: 2, y: 7, z: -0.02 }, normal).lux;
    const e2 = directIlluminance(lamp, { x: -2, y: 5, z: -0.02 }, normal).lux;
    expect(e1).toBeGreaterThan(0);
    expect(Math.abs(e1 - e2) / e1).toBeLessThan(0.01);
  });

  it("实际工程灯 12000lm / 8m 距墙量级检查", () => {
    const lamp = rt("ies-flood-medium", 12000, { x: 0, y: 3, z: -8 }, { x: 0, y: 9, z: 0 });
    const point = { x: 0, y: 9, z: -0.02 };
    const res = directIlluminance(lamp, point, { x: 0, y: 0, z: 1 });
    // 独立手算
    const aimDir = normalize(sub(lamp.placement.aim, lamp.placement.position)); // 瞄准轴
    const d = sub(point, lamp.placement.position);
    const r = Math.hypot(d.x, d.y, d.z);
    const rayDir = scale(d, 1 / r);
    const cosAngle = Math.min(1, dot(aimDir, rayDir));  // 光线与瞄准轴夹角余弦
    const theta = rad2deg(Math.acos(cosAngle));
    const cosI = rayDir.z;                               // 法线 +z
    const cdTable = interp1(lamp.photometry.data.verticalAngles, lamp.photometry.data.candela[0], theta);
    const expected = (cdTable * 12 * cosI) / (r * r);    // fluxScale=12
    expect(Math.abs(res.lux - expected) / expected).toBeLessThan(0.01);
    expect(res.lux).toBeGreaterThan(50);
  });

  it("背面受光返回 0", () => {
    // 灯在墙 -z 侧，测墙背面（z=+0.02），该面外法线朝 +z，与入射光反向
    const lamp = rt("ies-flood-wide", 1000, { x: 0, y: 3, z: -5 }, { x: 0, y: 3, z: 0 });
    const res = directIlluminance(lamp, { x: 0, y: 3, z: 0.02 }, { x: 0, y: 0, z: -1 });
    expect(res.lux).toBe(0);
  });
});

describe("配光曲线物理一致性", () => {
  it("积分光通量与标称 1000lm 偏差 < 8%（高斯瓣近似的固有偏差）", () => {
    for (const p of PHOTOS) {
      const photometry = new Photometry(p);
      const flux = photometry.integratedFlux(720);
      expect(Math.abs(flux - 1000) / 1000, p.name).toBeLessThan(0.08);
    }
  });

  it("IES 解析器回环：解析出的表与原始文本一致", () => {
    const ies = `[TEST] demo
[MANUFAC] studio
TILT=NONE
1 1000 1 5 1 1 1 0.1 0.1 0.1 1 1 50
0 30 60 90 120
0
1600 1200 600 100 0`;
    const parsed = parseIes(ies);
    expect(parsed.verticalAngles).toEqual([0, 30, 60, 90, 120]);
    expect(parsed.candela[0]).toEqual([1600, 1200, 600, 100, 0]);
    const pm = new Photometry(parsed);
    // 15° 位于 0°(1600) 与 30°(1200) 中点 → 线性插值 1400
    expect(pm.candelaPer1000(15, 0)).toBeCloseTo(1400, 6);
    // 越界取端点
    expect(pm.candelaPer1000(150, 0)).toBe(0);
  });
});

describe("遮挡与溢散光", () => {
  const b1: BuildingDef = {
    id: "A", name: "A", footprint: rectFootprint(10, 0, 8, 8),
    floors: 3, floorHeight: 3,
    facades: [],
  };
  const b2: BuildingDef = {
    id: "B", name: "B", footprint: rectFootprint(30, 0, 8, 8),
    floors: 3, floorHeight: 3,
    facades: [],
  };

  it("射线被中间建筑遮挡 / 越过屋顶不遮挡", () => {
    const world = new OcclusionWorld([b1, b2]);
    const origin = { x: 0, y: 1.5, z: 0 };
    // 水平射线必被挡
    expect(world.blocked(origin, normalize({ x: 1, y: 0, z: 0 }), 40, null)).toBe(true);
    // 60° 仰角：到 x=6 时 y≈11.9 > 建筑高 9m，越过屋顶
    expect(world.blocked(origin, normalize({ x: 1, y: Math.tan(Math.PI / 3), z: 0 }), 40, null)).toBe(false);
    expect(world.trace(origin, normalize({ x: 1, y: 0, z: 0 }), 40)).toBe("A");
    // 从建筑外侧入射也能命中
    const outside = { x: -10, y: 1.5, z: 0 };
    expect(world.trace(outside, normalize({ x: 1, y: 0, z: 0 }), 40)).toBe("A");
  });

  it("溢散光比例守恒：各分类通量之和 = 总通量（<2% 误差）", () => {
    const data = createTestData();
    const ctx = buildContext(data.scheme, data.luminaires, data.photometries);
    const spill = computeSpill(ctx, { samples: 512 });
    const sum = spill.targetFlux + spill.skyFlux + spill.otherBuildingFlux + spill.groundFlux;
    expect(Math.abs(sum - spill.totalFlux) / spill.totalFlux).toBeLessThan(0.02);
    expect(spill.spillRatio).toBeGreaterThan(0);
    expect(spill.spillRatio).toBeLessThan(1);
  });

  it("朝地瞄准的灯上天光比例应接近 0", () => {
    const scheme: Scheme = {
      ...createTestData().scheme,
      placements: [
        {
          id: "down", luminaireId: "lum-flood-100", dimmer: 1, roll: 0, hostBuildingId: null, groupId: null,
          position: { x: 0, y: 10, z: 0 },
          // aim 在灯正下方 → nadir 垂直向下（-Y）
          aim: { x: 0, y: 9, z: 0 },
        },
      ],
      street: { id: "s", name: "s", width: 10, length: 10, buildings: [] },
    };
    const data = createTestData();
    const ctx = buildContext(scheme, data.luminaires, data.photometries);
    const spill = computeSpill(ctx, { samples: 1024 });
    expect(spill.skyRatio).toBeLessThan(0.05);
  });
});

describe("街区规模与性能", () => {
  it("测试街为 20 栋楼且每栋都有住户窗", () => {
    const data = createTestData();
    expect(data.scheme.street.buildings).toHaveLength(20);
    for (const b of data.scheme.street.buildings) {
      const total = b.facades.reduce((s, f) => s + f.windows.length, 0);
      expect(total).toBeGreaterThan(20);
    }
    expect(data.scheme.placements.length).toBeGreaterThan(100);
  });
});
