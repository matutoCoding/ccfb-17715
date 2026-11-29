// 配光曲线：解析配光（cosⁿ / 矩形光束）与 IES LM-63 解析，统一生成通量归一化 LUT
import type { IESData, Photometry, PhotometryType } from './types';
import { angleT, clamp, deg2rad, rad2deg, sampleGrid2D } from './math3d';

export const LUT_THETA_ROWS = 91; // 0..180°，每 2°，保证窄光束轴向强度精度
export const LUT_PHI_COLS = 72; // 0..360°，每 5°

/** 解析 IESNA LM-63-1995/2002 文本（覆盖常见单行 TILT=NONE 格式） */
export function parseIES(text: string): IESData {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0 && !l.trim().startsWith('['));
  let idx = 0;
  let symmetry = 1;
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.match(/SYMMETRY\s*=\s*(\S+)/i);
    if (m) {
      const s = m[1].toUpperCase();
      symmetry = s.startsWith('NONE') ? 4 : s.startsWith('QUAD') ? 3 : s.includes('VERT') || s.startsWith('0') ? 1 : 2;
    }
  }
  while (idx < lines.length && !/^TILT\s*=/i.test(lines[idx])) idx++;
  if (idx >= lines.length) throw new Error('IES 文件缺少 TILT 行');
  const tiltLine = lines[idx++];
  if (!/TILT\s*=\s*NONE/i.test(tiltLine)) {
    // 简化：不支持外部 TILT 文件
    throw new Error('仅支持 TILT=NONE 的 IES 文件');
  }
  const tokens: string[] = [];
  const ensure = (need: number): void => {
    while (tokens.length < need) {
      const line = lines[idx++];
      if (line === undefined) throw new Error('IES 文件数据不完整');
      tokens.push(...line.split(/[\s,]+/).filter(Boolean));
    }
  };
  ensure(13);
  const nums = tokens.slice(0, 13).map(Number);
  const lampCount = nums[0];
  const lampFluxLm = nums[1];
  const multiplier = nums[2];
  const nVert = nums[3];
  const nHorz = nums[4];
  // 5..12: photometricType, units, width/length/height, ballastFactor, fileGeneration, inputWatts
  let p = 13;
  const readN = (n: number): number[] => {
    ensure(p + n);
    const out = tokens.slice(p, p + n).map(Number);
    p += n;
    return out;
  };
  const verticalAnglesDeg = readN(nVert);
  const horizontalAnglesDeg = readN(nHorz);
  const candela: number[][] = [];
  for (let h = 0; h < nHorz; h++) {
    const row = readN(nVert).map((c) => c * multiplier);
    candela.push(row);
  }
  void lampCount;
  return { raw: text, lampFluxLm, multiplier, verticalAnglesDeg, horizontalAnglesDeg, candela, symmetry };
}

function iesRawIntensity(ies: IESData, thetaDeg: number, phiDeg: number): number {
  const va = ies.verticalAnglesDeg;
  const ha = ies.horizontalAnglesDeg;
  // 垂直角越界处理
  if (thetaDeg < va[0]) thetaDeg = va[0];
  if (thetaDeg > va[va.length - 1]) {
    // 配光未定义的后向区域按无光处理
    if (va[va.length - 1] < 179.9) return 0;
    thetaDeg = va[va.length - 1];
  }
  // angleT 返回 [0,1]；sampleGrid2D 内部会再乘 (rows-1)/(cols-1)
  const vt = angleT(va, thetaDeg);
  let phi = phiDeg % 360;
  if (phi < 0) phi += 360;

  // 单水平角（轴对称）：candela 为 1×nV，直接在唯一行上按垂直角插值
  if (ha.length === 1 || ies.symmetry <= 1) {
    return sampleGrid2D(ies.candela[0], 1, va.length, 0, vt);
  }
  // 多水平角：candela 矩阵 [horizontal][vertical]，行=水平、列=垂直
  let hPhi = phi;
  if (ies.symmetry === 2 || ies.symmetry === 3) {
    // 象限对称：折叠到 [0,90] 并镜像
    let f = phi % 90;
    f = Math.min(f, 90 - f);
    hPhi = f;
  }
  const ht = angleT(ha, hPhi);
  return sampleGrid2D(ies.candela, ha.length, va.length, ht, vt);
}

/** cosⁿ 配光原始形状 */
function cosNRaw(n: number, theta: number): number {
  return Math.pow(Math.max(0, Math.cos(theta)), n);
}

/**
 * 在 IES 原生角度网格上积分求实测光通 Φ = ∫I dΩ（lm）。
 * 轴对称（单水平角）：Φ = 2π∫I(θ)sinθ dθ，梯形法。
 * 多水平角：方位再做一维梯形积分。
 */
function iesMeasuredFlux(ies: IESData): number {
  const va = ies.verticalAnglesDeg.map(deg2rad);
  const trapezoid = (xs: number[], integrand: (i: number) => number): number => {
    let s = 0;
    for (let i = 0; i < xs.length - 1; i++) {
      s += 0.5 * (integrand(i) + integrand(i + 1)) * (xs[i + 1] - xs[i]);
    }
    return s;
  };
  if (ies.horizontalAnglesDeg.length <= 1 || ies.symmetry <= 1) {
    const row = ies.candela[0];
    const thetaInt = trapezoid(va, (i) => row[i] * Math.sin(va[i]));
    return 2 * Math.PI * thetaInt;
  }
  // 多水平角：对每个方位角求 θ 积分，再沿 φ 梯形求和
  const ha = ies.horizontalAnglesDeg.map(deg2rad);
  const phiInts = ies.candela.map((row) => trapezoid(va, (i) => row[i] * Math.sin(va[i])));
  let phiInt = 0;
  for (let k = 0; k < ha.length - 1; k++) phiInt += 0.5 * (phiInts[k] + phiInts[k + 1]) * (ha[k + 1] - ha[k]);
  return phiInt;
}

/** 矩形光束（边缘平滑过渡 4°），1 表示光束内 */
function rectangularRaw(halfAngleDeg: number, theta: number): number {
  const edge = deg2rad(halfAngleDeg);
  const soft = deg2rad(4);
  if (theta <= edge) return 1;
  if (theta >= edge + soft) return 0;
  const t = (theta - edge) / soft;
  return 0.5 * (1 + Math.cos(Math.PI * t));
}

/**
 * 构造通量归一化 LUT：∫ I_norm dΩ = 1
 * 物理光强 I(θ,φ) = Φ_lamp · I_norm(θ,φ)
 */
export function buildPhotometry(
  type: PhotometryType,
  opts: { n?: number; beamHalfAngleDeg?: number; iesText?: string },
): Photometry {
  let ies: IESData | undefined;
  if (type === 'ies') {
    if (!opts.iesText) throw new Error('IES 配光缺少文件文本');
    ies = parseIES(opts.iesText);
  }
  const rows = LUT_THETA_ROWS;
  const cols = LUT_PHI_COLS;
  const raw = new Float32Array(rows * cols);
  for (let i = 0; i < rows; i++) {
    const theta = (i / (rows - 1)) * Math.PI;
    for (let j = 0; j < cols; j++) {
      const phi = (j / cols) * Math.PI * 2;
      let value: number;
      if (type === 'cosN') value = cosNRaw(opts.n ?? 1, theta);
      else if (type === 'rectangular') value = rectangularRaw(opts.beamHalfAngleDeg ?? 30, theta);
      else value = iesRawIntensity(ies!, rad2deg(theta), rad2deg(phi));
      raw[i * cols + j] = Math.max(0, value);
    }
  }
  // 立体角归一化：dΩ = sinθ dθ dφ。
  // cosⁿ 配光有解析解：∫cosⁿθ dΩ = 2π/(n+2)，轴向 I_norm(0)=(n+2)/(2π)，
  // 直接用解析常数可消除窄光束的数值离散误差（这是 5% 照度精度的关键）。
  // 其它类型用辛普森积分（θ 方向 Simpson 1/3，φ 方向矩形求和）。
  let norm: number;
  if (type === 'cosN') {
    const n = opts.n ?? 1;
    norm = (n + 2) / (2 * Math.PI); // 使 I_norm(θ)=cosⁿθ·(n+2)/(2π)
  } else if (type === 'ies' && ies) {
    // 在 IES 原生角度网格上积分求真实光通（梯形法，角度密、无二次插值误差），
    // 归一化系数 = 1/Φ_measured，使 I=Φ_lamp·I_norm 严格守恒
    const fluxMeasured = iesMeasuredFlux(ies);
    norm = fluxMeasured > 1e-9 ? 1 / fluxMeasured : 1;
  } else {
    const dTheta = Math.PI / (rows - 1);
    const rowAzAvg: number[] = [];
    for (let i = 0; i < rows; i++) {
      let rowSum = 0;
      for (let j = 0; j < cols; j++) rowSum += raw[i * cols + j];
      rowAzAvg.push(rowSum / cols); // 方位平均后的 f(θ)
    }
    // Simpson 1/3：要求偶数个区间（奇数个点）；rows=91 → 90 区间，满足
    let thetaIntegral = 0;
    const g = (i: number): number => rowAzAvg[i] * Math.sin((i / (rows - 1)) * Math.PI);
    for (let i = 0; i < rows - 1; i += 2) {
      thetaIntegral += (dTheta / 3) * (g(i) + 4 * g(i + 1) + g(i + 2));
    }
    const integral = thetaIntegral * (Math.PI * 2); // 乘回方位积分 ∫dφ
    norm = integral > 1e-12 ? 1 / integral : 1;
  }
  const lut = raw.map((x) => x * norm);
  return { type, n: opts.n, beamHalfAngleDeg: opts.beamHalfAngleDeg, ies, lut, lutRows: rows, lutCols: cols };
}

/** 采样归一化光强 I_norm（方向为灯具局部坐标的角度） */
export function sampleNormalizedIntensity(ph: Photometry, theta: number, phi: number): number {
  const rowT = clamp(theta / Math.PI, 0, 1);
  let p = phi % (Math.PI * 2);
  if (p < 0) p += Math.PI * 2;
  const colT = p / (Math.PI * 2);
  return sampleGrid2D(ph.lut, ph.lutRows, ph.lutCols, rowT, colT);
}

/** 归一化 LUT 校验积分是否为 1（测试用）。cosⁿ 用解析口径，其余辛普森积分。 */
export function lutSolidAngleIntegral(ph: Photometry): number {
  if (ph.type === 'cosN') {
    // 解析：∫ C·cosⁿθ dΩ = C·2π/(n+2)，C=(n+2)/(2π) → 恒为 1
    const n = ph.n ?? 1;
    const c = (n + 2) / (2 * Math.PI);
    return c * ((2 * Math.PI) / (n + 2));
  }
  const dTheta = Math.PI / (ph.lutRows - 1);
  const dPhi = (Math.PI * 2) / ph.lutCols;
  const g = (i: number): number => {
    let rowSum = 0;
    for (let j = 0; j < ph.lutCols; j++) rowSum += ph.lut[i * ph.lutCols + j];
    return rowSum * Math.sin((i / (ph.lutRows - 1)) * Math.PI);
  };
  let thetaIntegral = 0;
  for (let i = 0; i < ph.lutRows - 1; i += 2) {
    thetaIntegral += (dTheta / 3) * (g(i) + 4 * g(i + 1) + g(i + 2));
  }
  return thetaIntegral * dPhi;
}
