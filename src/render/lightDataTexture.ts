// 灯光数据纹理：宽布局，每盏灯一行 36 列（9 个 vec4）
// 位置用 16 位双字节编码（精度 ~0.008m），方向/颜色单字节
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { Scene } from "@babylonjs/core/scene";
import { buildFrame, cctToRgb } from "../core/photometry";
import type { LuminaireDef, PhotometricData, PlacementDef } from "../core/types";

const TEX_W = 36; // 每灯一行
export const LIGHT_TEX_WIDTH = TEX_W;
const POS_SCALE = 250; // 位置半跨度 ±250m
const FLUX_SCALE_MAX = 24;

export class LightDataTexture {
  texture: RawTexture;
  readonly capacity: number;
  private data: Uint8Array;
  private height: number;

  constructor(scene: Scene, capacity: number) {
    this.capacity = capacity;
    this.height = capacity;
    this.data = new Uint8Array(TEX_W * this.height * 4);
    this.texture = new RawTexture(
      this.data,
      TEX_W,
      this.height,
      Constants.TEXTUREFORMAT_RGBA,
      scene,
      false,
      false,
      Constants.TEXTURE_NEAREST_SAMPLINGMODE,
      Constants.TEXTURETYPE_UNSIGNED_BYTE
    );
    this.texture.wrapU = Constants.TEXTURE_CLAMP_ADDRESSMODE;
    this.texture.wrapV = Constants.TEXTURE_CLAMP_ADDRESSMODE;
  }

  private enc01(x: number): number {
    return Math.round(Math.min(1, Math.max(0, x)) * 255);
  }
  private encSigned(x: number): number {
    return this.enc01(x * 0.5 + 0.5);
  }
  /** 0..1 值拆成两个字节（16 位精度） */
  private enc16(x: number): [number, number] {
    const v = Math.round(Math.min(1, Math.max(0, x)) * 65535);
    return [v >> 8, v & 255];
  }

  update(
    placements: PlacementDef[],
    defMap: Map<string, LuminaireDef>,
    photoMap: Map<string, PhotometricData>,
    atlasV: (photoId: string) => number,
    atlasBand: (photoId: string) => { rowStart: number; rows: number; symmetric: boolean } | undefined,
    programState?: Map<string, { intensity: number; rgb: [number, number, number] | null }>
  ): number {
    const d = this.data;
    d.fill(0);
    let count = 0;
    for (const p of placements.slice(0, this.capacity)) {
      const def = defMap.get(p.luminaireId);
      const photo = def && photoMap.get(def.photometricId);
      if (!def || !photo) continue;
      const frame = buildFrame(p);
      const dimmer = (programState?.get(p.groupId ?? p.id)?.intensity ?? 1) * (p.dimmer ?? 1);
      const rgbOverride = programState?.get(p.groupId ?? p.id)?.rgb ?? null;
      const rgb = rgbOverride ?? def.rgb ?? cctToRgb(def.cct);
      const band = atlasBand(photo.id);
      const b = count * TEX_W * 4;
      const E = (x: number) => this.enc01(x);
      const S = (x: number) => this.encSigned(x);

      // 位置 16 位编码（归一化 0..1）
      const nx = this.enc16(p.position.x / POS_SCALE * 0.5 + 0.5);
      const ny = this.enc16(p.position.y / POS_SCALE);
      const nz = this.enc16(p.position.z / POS_SCALE * 0.5 + 0.5);
      // 像素0-2: 位置高字节；像素3: 位置低字节 xyz + flux
      d[b] = nx[0]; d[b + 1] = ny[0]; d[b + 2] = nz[0]; d[b + 3] = E(((def.luminousFlux / photo.referenceFlux) * dimmer) / FLUX_SCALE_MAX);
      d[b + 4] = nx[1]; d[b + 5] = ny[1]; d[b + 6] = nz[1]; d[b + 7] = E(atlasV(photo.id));
      // 像素4-6: 三个基向量（9 分量），像素7: asym/rowStart/rows
      d[b + 8] = S(frame.axisX.x); d[b + 9] = S(frame.axisX.y); d[b + 10] = S(frame.axisX.z);
      d[b + 11] = photo.symmetric ? 0 : 255;
      d[b + 12] = S(frame.axisY.x); d[b + 13] = S(frame.axisY.y); d[b + 14] = S(frame.axisY.z);
      d[b + 15] = Math.min(255, band?.rowStart ?? 0);
      d[b + 16] = S(frame.axisZ.x); d[b + 17] = S(frame.axisZ.y); d[b + 18] = S(frame.axisZ.z);
      d[b + 19] = Math.min(255, band?.rows ?? 1);
      // 像素8: 颜色
      d[b + 20] = E(rgb[0] * dimmer); d[b + 21] = E(rgb[1] * dimmer); d[b + 22] = E(rgb[2] * dimmer);
      d[b + 23] = 255;
      count++;
    }
    this.texture.update(d);
    return count;
  }

  dispose() {
    this.texture.dispose();
  }
}

export const LIGHT_TEXTURE_CONSTANTS = { POS_SCALE, FLUX_SCALE_MAX, TEX_W };
