// 配光曲线 GPU 图集：所有配光打包进一张单通道 RawTexture
// u = 垂直角 θ/180，v 按配光分区；线性过滤让硬件做双线性插值
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { Scene } from "@babylonjs/core/scene";
import type { PhotometricData } from "../core/types";

export interface AtlasBand {
  photometricId: string;
  /** 占用行数（旋转对称=1） */
  rows: number;
  /** 行起始（像素行） */
  rowStart: number;
  symmetric: boolean;
}

const TEX_W = 181; // 每度一个采样，θ=0..180
const CD_SCALE = 4000; // 纹理归一化基准 cd/1000lm

export class PhotometricAtlas {
  texture: RawTexture;
  bands = new Map<string, AtlasBand>();
  readonly height: number;

  constructor(scene: Scene, photometrics: PhotometricData[]) {
    let rowCursor = 0;
    const layout: { p: PhotometricData; rows: number }[] = [];
    for (const p of photometrics) {
      const rows = p.symmetric ? 1 : Math.max(1, p.horizontalAngles.length);
      layout.push({ p, rows });
      this.bands.set(p.id, {
        photometricId: p.id,
        rows,
        rowStart: rowCursor,
        symmetric: p.symmetric,
      });
      rowCursor += rows;
    }
    this.height = Math.max(1, rowCursor);
    // RGBA 四通道（数据复制到 RGB），兼容性最稳
    const data = new Uint8Array(TEX_W * this.height * 4);

    let bandStart = 0;
    for (const { p, rows } of layout) {
      for (let r = 0; r < rows; r++) {
        const tableRow = p.symmetric ? p.candela[0] : p.candela[Math.min(r, p.candela.length - 1)];
        for (let theta = 0; theta <= 180; theta++) {
          const value = sampleRow(p.verticalAngles, tableRow, theta);
          const norm = Math.min(1, Math.max(0, value / CD_SCALE));
          const byte = Math.round(norm * 255);
          const idx = ((bandStart + r) * TEX_W + theta) * 4;
          data[idx] = byte;
          data[idx + 1] = byte;
          data[idx + 2] = byte;
          data[idx + 3] = 255;
        }
      }
      bandStart += rows;
    }

    this.texture = new RawTexture(
      data,
      TEX_W,
      this.height,
      Constants.TEXTUREFORMAT_RGBA,
      scene,
      false, // generateMipMaps
      false, // invertY=false：数据首行落在纹理顶部(v=1)，故 v 坐标需 1- 翻转
      Constants.TEXTURE_BILINEAR_SAMPLINGMODE,
      Constants.TEXTURETYPE_UNSIGNED_BYTE
    );
    this.texture.wrapU = Constants.TEXTURE_CLAMP_ADDRESSMODE;
    this.texture.wrapV = Constants.TEXTURE_CLAMP_ADDRESSMODE;
  }

  /** 某配光在图集中的 v 坐标。invertY=false 时数据首行在纹理顶部，需 1- 翻转。 */
  vFor(photometricId: string, phiDeg: number): number {
    const band = this.bands.get(photometricId);
    if (!band) return 0;
    if (band.symmetric) return this.flip(band.rowStart);
    const frac = (((phiDeg % 360) + 360) % 360) / 360;
    const rowFloat = band.rowStart + Math.min(band.rows - 1, frac * band.rows);
    return this.flip(rowFloat);
  }

  private flip(rowFromTop: number): number {
    return 1 - (rowFromTop + 0.5) / this.height;
  }

  uFor(thetaDeg: number): number {
    return Math.min(1, Math.max(0, thetaDeg / 180));
  }
}

/** 纹理采样值还原为 cd/1000lm */
export const CD_FROM_TEXTURE = CD_SCALE / 255;

function sampleRow(angles: number[], values: number[], theta: number): number {
  if (theta <= angles[0]) return values[0];
  const n = angles.length;
  if (theta >= angles[n - 1]) return values[n - 1];
  let i = 0;
  while (i < n - 2 && angles[i + 1] <= theta) i++;
  const t = (theta - angles[i]) / (angles[i + 1] - angles[i]);
  return values[i] + (values[i + 1] - values[i]) * t;
}
