// 光度学核心: IES(LM-63) 解析、配光插值、光通量积分、色温
// 照度模型: E = I(gamma, C) * cos(入射角) / d^2  (点光源平方反比定律)

export interface PhotometricWeb {
  nV: number;            // 垂直角数量
  nH: number;            // 水平角数量
  vAngles: number[];     // 垂直角(度), 0 = 灯具正下方(光轴)
  hAngles: number[];     // 水平角(度)
  candela: number[];     // nH 行 x nV 列, candela[j*nV+i]
  lumensPerLamp: number; // IES 文件标称光通量
  ballastFactor: number;
  inputWatts: number;
  photoType: number;     // 1=C 2=B 3=A
  maxGamma: number;
}

const NUM_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

/** 解析 IESNA LM-63 文件 (支持 TILT=NONE / INCLUDE, C 型配光) */
export function parseIES(text: string): PhotometricWeb {
  const lines = text.split(/\r?\n/);
  let idx = 0;
  let tiltIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim().toUpperCase().startsWith('TILT=')) { tiltIdx = i; break; }
  }
  if (tiltIdx < 0) throw new Error('不是有效的 IES 文件(缺少 TILT 行)');
  const tiltVal = lines[tiltIdx].trim().substring(5).trim().toUpperCase();
  idx = tiltIdx + 1;

  let buf: number[] = [];
  const next = (): number => {
    while (buf.length === 0) {
      if (idx >= lines.length) throw new Error('IES 数据不完整');
      buf = lines[idx].split(/[\s,]+/).filter((t) => NUM_RE.test(t)).map(parseFloat);
      idx++;
    }
    return buf.shift()!;
  };

  if (tiltVal === 'INCLUDE') {
    const nPairs = next();
    for (let i = 0; i < nPairs * 2; i++) next();
  }
  // 10 个参数: 光源数 每灯光通量 光强倍数 nV nH 测光类型 单位 宽 长 高
  next(); // nLamps
  const lumensPerLamp = next();
  const candMult = next();
  const nV = Math.round(next());
  const nH = Math.round(next());
  const photoType = Math.round(next());
  next(); // units
  next(); next(); next(); // width length height
  const ballastFactor = next();
  next(); // future use
  const inputWatts = next();
  const vAngles: number[] = [];
  for (let i = 0; i < nV; i++) vAngles.push(next());
  const hAngles: number[] = [];
  for (let i = 0; i < nH; i++) hAngles.push(next());
  const candela: number[] = [];
  for (let i = 0; i < nV * nH; i++) candela.push(next() * candMult);

  if (photoType !== 1) {
    console.warn(`IES 测光类型 ${photoType} 非 C 型, 按 C 型近似处理`);
  }
  return {
    nV, nH, vAngles, hAngles, candela,
    lumensPerLamp: Math.abs(lumensPerLamp) || 1,
    ballastFactor, inputWatts, photoType,
    maxGamma: vAngles[nV - 1],
  };
}

/** 双线性插值取光强 I(gamma, C), 自动处理 0-90 / 0-180 对称配光 */
export function sampleWeb(web: PhotometricWeb, gammaDeg: number, cDeg: number): number {
  const { nV, nH, vAngles, hAngles, candela } = web;
  const g = Math.min(Math.max(gammaDeg, vAngles[0]), vAngles[nV - 1]);
  let i = 0;
  while (i < nV - 2 && vAngles[i + 1] < g) i++;
  const dv = vAngles[i + 1] - vAngles[i];
  const tg = dv > 1e-6 ? (g - vAngles[i]) / dv : 0;

  const hMax = hAngles[nH - 1];
  let c = ((cDeg % 360) + 360) % 360;
  if (hMax <= 90.01) {
    if (c > 90 && c <= 180) c = 180 - c;
    else if (c > 180 && c <= 270) c = c - 180;
    else if (c > 270) c = 360 - c;
  } else if (hMax <= 180.01) {
    if (c > 180) c = 360 - c;
  }
  c = Math.min(Math.max(c, hAngles[0]), hMax);
  let j = 0;
  while (j < nH - 2 && hAngles[j + 1] < c) j++;
  const j1 = Math.min(j + 1, nH - 1);
  const dh = hAngles[j1] - hAngles[j];
  const th = dh > 1e-6 ? (c - hAngles[j]) / dh : 0;

  const at = (jj: number, ii: number) => candela[Math.min(jj, nH - 1) * nV + Math.min(ii, nV - 1)];
  const v0 = at(j, i) * (1 - tg) + at(j, i + 1) * tg;
  const v1 = at(j1, i) * (1 - tg) + at(j1, i + 1) * tg;
  return v0 * (1 - th) + v1 * th;
}

/** 重采样到 GPU 图集用的均匀网格 (NV x NH), 布局 [gi*NH + j] */
export function resampleUniform(web: PhotometricWeb, NV = 37, NH = 72): Float32Array {
  const out = new Float32Array(NV * NH);
  for (let gi = 0; gi < NV; gi++) {
    const gamma = (gi / (NV - 1)) * 180;
    for (let j = 0; j < NH; j++) {
      const c = (j / NH) * 360;
      out[gi * NH + j] = sampleWeb(web, gamma, c);
    }
  }
  return out;
}

/** 总光通量积分 (lm) */
export function totalFlux(web: PhotometricWeb): number {
  const { nV, nH, vAngles, hAngles } = web;
  const edges: number[] = [vAngles[0]];
  for (let i = 1; i < nV; i++) edges.push(((vAngles[i - 1] + vAngles[i]) / 2));
  edges.push(vAngles[nV - 1]);
  const hMax = hAngles[nH - 1];
  const mirror = hMax <= 90.01 ? 4 : hMax <= 180.01 ? 2 : 1;
  const d2r = Math.PI / 180;
  let flux = 0;
  for (let j = 0; j < nH; j++) {
    let dC: number;
    if (hMax >= 359.9) dC = (2 * Math.PI) / nH;
    else {
      const prev = j === 0 ? hAngles[0] : hAngles[j - 1];
      const nextA = j === nH - 1 ? hAngles[nH - 1] : hAngles[j + 1];
      dC = ((nextA - prev) / 2) * d2r;
    }
    for (let i = 0; i < nV; i++) {
      const band = Math.cos(edges[i] * d2r) - Math.cos(edges[i + 1] * d2r);
      flux += web.candela[j * nV + i] * band * dC;
    }
  }
  return flux * mirror;
}

/** 色温(K) → 线性 RGB 近似 (Tanner Helland), 归一化到 max=1 */
export function kelvinToRgb(kelvin: number): [number, number, number] {
  const t = Math.min(40000, Math.max(1000, kelvin)) / 100;
  let r: number, g: number, b: number;
  if (t <= 66) r = 255;
  else r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
  if (t <= 66) g = 99.4708025861 * Math.log(t) - 161.1195681661;
  else g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  if (t >= 66) b = 255;
  else if (t <= 19) b = 0;
  else b = 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const cl = (v: number) => Math.min(255, Math.max(0, v)) / 255;
  const rr = cl(r), gg = cl(g), bb = cl(b);
  const m = Math.max(rr, gg, bb, 1e-6);
  return [rr / m, gg / m, bb / m];
}
