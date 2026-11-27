// IES 配光库：程序化生成四类灯具配光 + 标准 IES LM-63 文件解析
import type { LuminaireDef, PhotometricData } from "./types";
import { deg2rad } from "./math3d";
import { Photometry } from "./photometry";

interface GaussLobe {
  center: number; // 中心垂直角（度）
  width: number;  // 高斯宽度（度）
  gain: number;
}

/** 旋转对称配光：多个高斯瓣叠加，地平线（θ=90°）以上硬截止，0/180 边界自然为 0 */
function symmetricPhotometry(id: string, name: string, lobes: GaussLobe[]): PhotometricData {
  const verticalAngles: number[] = [];
  for (let a = 0; a <= 180; a += 2) verticalAngles.push(a);
  const candela = verticalAngles.map((theta) => {
    if (theta >= 90) return 0; // 投光类灯具无上半球光
    let c = 0;
    for (const l of lobes) c += l.gain * Math.exp(-((theta - l.center) ** 2) / (2 * l.width * l.width));
    return c;
  });
  return {
    id, name,
    verticalAngles,
    horizontalAngles: [0],
    candela: [candela],
    referenceFlux: 1000,
    symmetric: true,
  };
}

/**
 * 非对称配光（椭圆/蝙蝠翼）：水平角做余弦拉伸
 * @param stretch 水平半宽与垂直半宽之比
 */
function asymmetricPhotometry(
  id: string,
  name: string,
  lobes: GaussLobe[],
  stretch: number
): PhotometricData {
  const verticalAngles: number[] = [];
  for (let a = 0; a <= 180; a += 2) verticalAngles.push(a);
  const horizontalAngles: number[] = [];
  for (let a = 0; a < 360; a += 10) horizontalAngles.push(a);
  const base = verticalAngles.map((theta) => {
    if (theta >= 90) return 0;
    let c = 0;
    for (const l of lobes) c += l.gain * Math.exp(-((theta - l.center) ** 2) / (2 * l.width * l.width));
    return c;
  });
  const candela = horizontalAngles.map((phi) => {
    const dp = Math.min(phi, 360 - phi); // 距 0° 轴的角度
    const widen = 1 + (stretch - 1) * Math.sin(deg2rad(dp));
    return verticalAngles.map((theta, i) => base[i] / widen);
  });
  return { id, name, verticalAngles, horizontalAngles, candela, referenceFlux: 1000, symmetric: false };
}

/** 将配光表整体缩放到积分通量 = referenceFlux，保证 cd/lm 物理自洽 */
function normalizeToFlux(p: PhotometricData, target = 1000): PhotometricData {
  const actual = new Photometry(p).integratedFlux(720);
  if (actual <= 0) return p;
  const k = target / actual;
  return { ...p, candela: p.candela.map((row) => row.map((c) => c * k)) };
}

export function buildPhotometricLibrary(): PhotometricData[] {
  return [
    // 窄角投光灯 15°
    normalizeToFlux(symmetricPhotometry("ies-flood-narrow", "投光灯 15° 窄角", [
      { center: 0, width: 7.5, gain: 1600 },
    ])),
    // 中角投光灯 36°
    normalizeToFlux(symmetricPhotometry("ies-flood-medium", "投光灯 36° 中角", [
      { center: 0, width: 18, gain: 700 },
    ])),
    // 宽角投光灯 60°
    normalizeToFlux(symmetricPhotometry("ies-flood-wide", "投光灯 60° 宽角", [
      { center: 0, width: 30, gain: 300 },
    ])),
    // 洗墙灯：非对称蝙蝠翼（峰值偏 30°，贴合墙面均匀洗亮）
    normalizeToFlux(asymmetricPhotometry("ies-wallwasher", "洗墙灯 非对称蝙蝠翼", [
      { center: 28, width: 22, gain: 520 },
      { center: 8, width: 10, gain: 180 },
    ], 1.6)),
    // 线条灯：横向极宽（椭圆光，拉伸比 4）
    normalizeToFlux(asymmetricPhotometry("ies-linear", "线条灯 椭圆宽配光", [
      { center: 0, width: 14, gain: 420 },
    ], 4)),
    // 点光源：近朗伯余弦
    normalizeToFlux(symmetricPhotometry("ies-point", "点光源 朗伯型", [
      { center: 0, width: 55, gain: 160 },
    ])),
  ];
}

export function buildLuminaireLibrary(): LuminaireDef[] {
  return [
    { id: "lum-flood-150", name: "LED 投光灯 150W 窄角", type: "flood", photometricId: "ies-flood-narrow", luminousFlux: 18000, power: 150, length: 0, sourceArea: 0.03, cct: 4000, rgb: null },
    { id: "lum-flood-100", name: "LED 投光灯 100W 中角", type: "flood", photometricId: "ies-flood-medium", luminousFlux: 12000, power: 100, length: 0, sourceArea: 0.025, cct: 4000, rgb: null },
    { id: "lum-flood-50", name: "LED 投光灯 50W 宽角", type: "flood", photometricId: "ies-flood-wide", luminousFlux: 6000, power: 50, length: 0, sourceArea: 0.02, cct: 3000, rgb: null },
    { id: "lum-wall-36", name: "LED 洗墙灯 36W/m", type: "wallwasher", photometricId: "ies-wallwasher", luminousFlux: 3600, power: 36, length: 1, sourceArea: 0.05, cct: 3000, rgb: null },
    { id: "lum-linear-12", name: "LED 线条灯 12W/m RGB", type: "linear", photometricId: "ies-linear", luminousFlux: 1000, power: 12, length: 1, sourceArea: 0.02, cct: 4000, rgb: [1, 1, 1] },
    { id: "lum-point-3", name: "LED 点光源 3W", type: "point", photometricId: "ies-point", luminousFlux: 240, power: 3, length: 0, sourceArea: 0.005, cct: 5000, rgb: null },
    { id: "lum-point-rgb", name: "LED 点光源 3W RGB", type: "point", photometricId: "ies-point", luminousFlux: 200, power: 3, length: 0, sourceArea: 0.005, cct: 4000, rgb: [1, 0.8, 0.4] },
  ];
}

/**
 * 解析 IES LM-63-1995/2002 文本。
 * 仅支持最常见的 TILT=NONE、单灯格式；返回的配光按本系统约定
 * （IES 标准垂直角 0=天底，与本系统一致，无需翻转）。
 */
export function parseIes(text: string): PhotometricData {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  let li = 0;
  // 跳过 [KEY] VALUE 标签行，定位 TILT 行
  while (li < lines.length && !lines[li].startsWith("TILT")) li++;
  if (li >= lines.length) throw new Error("未找到 TILT 关键字，不是合法 IES 文件");
  const tiltLine = lines[li++].replace(/=/g, " ");
  const tiltParts = tiltLine.split(/\s+/);
  if (tiltParts[1] !== "NONE") throw new Error("仅支持 TILT=NONE 的 IES 文件");
  // 剩余数值流（可能跨行，每行 1 个或多个值）
  const tokens: string[] = [];
  for (; li < lines.length; li++) tokens.push(...lines[li].split(/[\s,]+/).filter(Boolean));
  let i = 0;
  const nLamps = Number(tokens[i++]);
  const lumensPerLamp = Number(tokens[i++]);
  const multiplier = Number(tokens[i++]);
  const nVert = Number(tokens[i++]);
  const nHoriz = Number(tokens[i++]);
  i += 7; // 光度类型、单位、发光面尺寸×3、镇流系数、文件系数
  i += 1; // 输入功率
  const verticalAngles = tokens.slice(i, (i += nVert)).map(Number);
  const horizontalAngles = tokens.slice(i, (i += nHoriz)).map(Number);
  const raw = tokens.slice(i, i + nVert * nHoriz).map(Number);
  // IES 表排列：candela[水平][垂直]
  const candela: number[][] = [];
  for (let h = 0; h < nHoriz; h++) {
    const row: number[] = [];
    for (let v = 0; v < nVert; v++) row.push(raw[h * nVert + v] * multiplier);
    candela.push(row);
  }
  const symmetric = nHoriz === 1;
  return {
    id: `ies-import-${Date.now()}`,
    name: `导入配光 ${nVert}×${nHoriz}`,
    verticalAngles,
    horizontalAngles,
    candela,
    referenceFlux: lumensPerLamp * nLamps || 1000,
    symmetric,
  };
}
