// 合成 IES 配光: 内置灯具库 + 新建灯具时使用, 生成的 IES 文本再经解析器读回, 保证数据链路一致
import { PhotometricWeb, totalFlux, parseIES } from './photometry';
import { LuminaireDef, LuminaireKind } from '../types';
import { uid } from './util';

type DistFn = (gammaDeg: number, cDeg: number) => number;

function buildWeb(gMax: number, fn: DistFn): PhotometricWeb {
  const nV = Math.round(gMax / 5) + 1;
  const nH = 37; // 0..360 step 10
  const vAngles: number[] = [];
  const hAngles: number[] = [];
  for (let i = 0; i < nV; i++) vAngles.push((i * gMax) / (nV - 1));
  for (let j = 0; j < nH; j++) hAngles.push(j * 10);
  const candela: number[] = [];
  for (let j = 0; j < nH; j++)
    for (let i = 0; i < nV; i++)
      candela.push(Math.max(0, fn(vAngles[i], hAngles[j])));
  return {
    nV, nH, vAngles, hAngles, candela,
    lumensPerLamp: 1000, ballastFactor: 1, inputWatts: 0, photoType: 1, maxGamma: gMax,
  };
}

/** 缩放配光使总光通量 = ratedLumens */
function normalize(web: PhotometricWeb, ratedLumens: number): void {
  const f = totalFlux(web);
  if (f <= 0) return;
  const k = ratedLumens / f;
  for (let i = 0; i < web.candela.length; i++) web.candela[i] *= k;
  web.lumensPerLamp = ratedLumens;
}

export function iesFromWeb(name: string, web: PhotometricWeb, watts: number): string {
  const L: string[] = [];
  L.push('IESNA:LM-63-2002');
  L.push(`[TEST] synthetic ${name}`);
  L.push('[MANUFAC] FacadeStudio');
  L.push('TILT=NONE');
  L.push(`1 ${web.lumensPerLamp} 1.0 ${web.nV} ${web.nH} 1 1 0 0 0`);
  L.push(`1.0 1.0 ${watts}`);
  L.push(web.vAngles.map((v) => v.toFixed(1)).join(' '));
  L.push(web.hAngles.map((v) => v.toFixed(1)).join(' '));
  for (let j = 0; j < web.nH; j++) {
    const row: string[] = [];
    for (let i = 0; i < web.nV; i++) row.push(web.candela[j * web.nV + i].toFixed(2));
    L.push(row.join(' '));
  }
  return L.join('\n');
}

const d2r = Math.PI / 180;

export const KIND_LABEL: Record<LuminaireKind, string> = {
  flood: '投光灯', wallwasher: '洗墙灯', linear: '线条灯', point: '点光源',
};

/** 按类型生成合成配光 */
export function syntheticWeb(kind: LuminaireKind): { web: PhotometricWeb; lumens: number; watts: number } {
  switch (kind) {
    case 'flood': { // 中束投光
      const web = buildWeb(90, (g) => Math.pow(Math.max(0, Math.cos(g * d2r)), 3));
      normalize(web, 8000);
      return { web, lumens: 8000, watts: 60 };
    }
    case 'wallwasher': { // 偏配光洗墙, 峰值 gamma≈50°, 横向展宽
      const web = buildWeb(90, (g, c) => {
        const vshape = Math.exp(-Math.pow((g - 50) / 26, 2));
        const hshape = 0.45 + 0.55 * Math.pow(Math.abs(Math.cos(c * d2r)), 1.5);
        return vshape * hshape;
      });
      normalize(web, 4000);
      return { web, lumens: 4000, watts: 35 };
    }
    case 'linear': {
      const web = buildWeb(90, (g) => Math.pow(Math.max(0, Math.cos(g * d2r)), 1.5));
      normalize(web, 2000);
      return { web, lumens: 2000, watts: 18 };
    }
    case 'point': {
      const web = buildWeb(180, (g) => 0.85 + 0.15 * Math.cos(g * d2r));
      normalize(web, 800);
      return { web, lumens: 800, watts: 8 };
    }
  }
}

export function makeDef(kind: LuminaireKind, name?: string): LuminaireDef {
  const { web, lumens, watts } = syntheticWeb(kind);
  const iesText = iesFromWeb(name ?? KIND_LABEL[kind], web, watts);
  return {
    id: uid(),
    name: name ?? KIND_LABEL[kind],
    kind,
    ratedLumens: lumens,
    powerW: watts,
    iesText,
    emitters: kind === 'linear' ? 6 : 1,
    length: kind === 'linear' ? 1.0 : 0,
    web: parseIES(iesText),
  };
}

/** 内置灯具库 */
export function defaultLuminaires(): LuminaireDef[] {
  const defs: LuminaireDef[] = [];
  const narrow = buildWeb(60, (g) => Math.exp(-Math.pow(g / 9, 2)));
  normalize(narrow, 12000);
  defs.push({
    id: uid(), name: '投光灯·窄束 9°', kind: 'flood', ratedLumens: 12000, powerW: 100,
    iesText: iesFromWeb('投光灯·窄束', narrow, 100), emitters: 1, length: 0,
  });
  const medium = buildWeb(90, (g) => Math.pow(Math.max(0, Math.cos(g * d2r)), 3));
  normalize(medium, 8000);
  defs.push({
    id: uid(), name: '投光灯·中束', kind: 'flood', ratedLumens: 8000, powerW: 60,
    iesText: iesFromWeb('投光灯·中束', medium, 60), emitters: 1, length: 0,
  });
  const wide = buildWeb(90, (g) => Math.pow(Math.max(0, Math.cos(g * d2r)), 1.2));
  normalize(wide, 6000);
  defs.push({
    id: uid(), name: '投光灯·宽束', kind: 'flood', ratedLumens: 6000, powerW: 50,
    iesText: iesFromWeb('投光灯·宽束', wide, 50), emitters: 1, length: 0,
  });
  defs.push({ ...makeDef('wallwasher', '洗墙灯·偏配光'), });
  defs.push({ ...makeDef('linear', '线条灯 1m'), });
  defs.push({ ...makeDef('point', '点光源'), });
  for (const d of defs) d.web = parseIES(d.iesText);
  return defs;
}
