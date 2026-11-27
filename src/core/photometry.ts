// 光度学内核 —— 校核计算与 GPU 渲染共用同一套公式
// 约定（与 IES NAES 标准一致）：
//   垂直角 θ = 0 指向灯具本地 -Y（天底），90° 水平，180° 指向 +Y（天顶）
//   水平角 φ 在本地 XZ 平面，φ=0 沿 +X，绕 +Y 逆时针增至 360
import type { PhotometricData, PlacementDef, Vec3 } from "./types";
import { clamp, cross, deg2rad, dot, interp2, normalize, rad2deg, scale, sub } from "./math3d";

/** 灯具本地坐标系（世界基向量）。nadir = 本地 -Y，lengthAxis = 本地 +Z（滚转轴） */
export interface LuminaireFrame {
  position: Vec3;
  /** 本地 +X */
  axisX: Vec3;
  /** 本地 +Y */
  axisY: Vec3;
  /** 本地 +Z */
  axisZ: Vec3;
}

/** 由位置、瞄准点、滚转角构造本地坐标系 */
export function buildFrame(p: PlacementDef): LuminaireFrame {
  // nadir（本地 -Y，θ=0 方向）= 灯→瞄准点
  const nadir = normalize(sub(p.aim, p.position));
  const axisY = scale(nadir, -1);
  // 初始滚转参考轴：世界 Y 与 axisY 不平行时用 Y，否则用 Z
  const ref = Math.abs(dot(axisY, { x: 0, y: 1, z: 0 })) > 0.95 ? { x: 0, y: 0, z: 1 } : { x: 0, y: 1, z: 0 };
  // Gram-Schmidt：axisZ 与 axisY 正交
  let axisZ = normalize(sub(ref, scale(axisY, dot(ref, axisY))));
  // 绕 axisY 滚转（Rodrigues）
  const c = Math.cos(p.roll);
  const s = Math.sin(p.roll);
  const k = axisY;
  const kCrossV = cross(k, axisZ);
  const kDotV = dot(k, axisZ); // 0，保留公式完整性
  axisZ = normalize({
    x: axisZ.x * c + kCrossV.x * s + k.x * kDotV * (1 - c),
    y: axisZ.y * c + kCrossV.y * s + k.y * kDotV * (1 - c),
    z: axisZ.z * c + kCrossV.z * s + k.z * kDotV * (1 - c),
  });
  // 右手系：X = Y × Z
  const axisX = normalize(cross(axisY, axisZ));
  return { position: p.position, axisX, axisY, axisZ };
}

/** 世界方向 → 本地 (θ度, φ度) */
export function worldToAngles(frame: LuminaireFrame, dirWorld: Vec3): { theta: number; phi: number } {
  const d = normalize(dirWorld);
  const lx = dot(d, frame.axisX);
  const ly = dot(d, frame.axisY);
  const lz = dot(d, frame.axisZ);
  const cosTheta = clamp(-ly, -1, 1); // 本地 -Y 方向 θ=0
  const theta = rad2deg(Math.acos(cosTheta));
  let phi = rad2deg(Math.atan2(lz, lx));
  if (phi < 0) phi += 360;
  return { theta, phi };
}

export class Photometry {
  constructor(readonly data: PhotometricData) {}

  /** 该方向上的光强，单位 cd（已按基准光通量 1000lm 归一） */
  candelaPer1000(thetaDeg: number, phiDeg: number): number {
    if (this.data.symmetric) {
      return interp2([0], this.data.verticalAngles, this.data.candela, 0, thetaDeg);
    }
    return interp2(this.data.horizontalAngles, this.data.verticalAngles, this.data.candela, phiDeg, thetaDeg);
  }

  /** 配光表总光通量 lm（数值积分校验用） */
  integratedFlux(samples = 360): number {
    let flux = 0;
    const dTheta = 180 / samples;
    for (let i = 0; i < samples; i++) {
      const theta = deg2rad((i + 0.5) * dTheta);
      const ring = 2 * Math.PI * Math.sin(theta) * deg2rad(dTheta);
      if (this.data.symmetric) {
        flux += this.candelaPer1000(rad2deg(theta), 0) * ring;
      } else {
        const nPhi = 72;
        let avg = 0;
        for (let j = 0; j < nPhi; j++) avg += this.candelaPer1000(rad2deg(theta), (j * 360) / nPhi);
        flux += (avg / nPhi) * ring;
      }
    }
    return flux;
  }
}

export interface RuntimeLuminaire {
  placement: PlacementDef;
  frame: LuminaireFrame;
  photometry: Photometry;
  /** cd 缩放系数：额定流明 / 基准流明 × 调光 */
  fluxScale: number;
  sourceArea: number;
}

/** 世界方向上的光强 I (cd)，无光输出时返回 0 */
export function intensityAt(rt: RuntimeLuminaire, dirWorld: Vec3): number {
  const { theta, phi } = worldToAngles(rt.frame, dirWorld);
  const cd = rt.photometry.candelaPer1000(theta, phi);
  return cd * rt.fluxScale;
}

/**
 * 单灯在接收点产生的照度 E (lx)
 * 平方反比 + 余弦定律：E = I(θ,φ)·cos(i) / r²
 * @param normal 接收面外法线；光线落在背面时返回 0
 */
export function directIlluminance(
  rt: RuntimeLuminaire,
  point: Vec3,
  normal: Vec3
): { lux: number; distance: number; cd: number } {
  const toPoint = sub(point, rt.frame.position);
  const r2 = toPoint.x * toPoint.x + toPoint.y * toPoint.y + toPoint.z * toPoint.z;
  if (r2 < 1e-6) return { lux: 0, distance: 0, cd: 0 };
  const r = Math.sqrt(r2);
  const dir = scale(toPoint, 1 / r);
  const cd = intensityAt(rt, dir);
  if (cd <= 0) return { lux: 0, distance: r, cd: 0 };
  const cosIncidence = dot(normalize(normal), dir); // 光线方向与接收面法线
  if (cosIncidence <= 1e-9) return { lux: 0, distance: r, cd };
  return { lux: (cd * cosIncidence) / r2, distance: r, cd };
}

/** 漫反射立面亮度 L = E·ρ/π (cd/m²) */
export function diffuseLuminance(illuminance: number, reflectance: number): number {
  return (illuminance * reflectance) / Math.PI;
}

/** 色温(K) → 线性 sRGB（Tanner Helland 黑体近似） */
export function cctToRgb(kelvin: number): [number, number, number] {
  const t = clamp(kelvin, 1000, 40000) / 100;
  let r: number, g: number, b: number;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    b = 255;
  }
  // sRGB → 线性
  const s2l = (c: number) => {
    const cs = clamp(c, 0, 255) / 255;
    return cs <= 0.04045 ? cs / 12.92 : Math.pow((cs + 0.055) / 1.055, 2.4);
  };
  return [s2l(r), s2l(g), s2l(b)];
}
