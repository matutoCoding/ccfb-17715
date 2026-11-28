// GPU 灯具数据: 灯具参数纹理 + 配光图集纹理
import * as BABYLON from '@babylonjs/core';
import { Emitter, V3 } from '../core/illum';
import { PhotometricWeb, resampleUniform } from '../core/photometry';
import { LuminaireDef } from '../types';

export const MAX_LIGHTS = 1024;
export const PER_MESH = 48;
export const NV = 37;
export const NH = 72;
const CUTOFF = 60; // m, 灯具影响半径

export class GpuLights {
  lightTex: BABYLON.RawTexture;
  photoTex: BABYLON.RawTexture | null = null;
  lightData = new Float32Array(MAX_LIGHTS * 5 * 4);
  atlasW = 2048;
  atlasH = NV;
  tilesPerRow = Math.floor(2048 / NH); // 28
  atlasData = new Float32Array(this.atlasW * NV * 4);
  defTile = new Map<string, number>();
  count = 0;
  emitters: Emitter[] = [];

  constructor(private scene: BABYLON.Scene) {
    this.lightTex = new BABYLON.RawTexture(
      this.lightData, MAX_LIGHTS, 5,
      BABYLON.Constants.TEXTUREFORMAT_RGBA, scene, false, false,
      BABYLON.Constants.TEXTURE_NEAREST_SAMPLINGMODE, BABYLON.Constants.TEXTURETYPE_FLOAT,
    );
    this.rebuildAtlasTexture();
  }

  private rebuildAtlasTexture(): void {
    if (this.photoTex) this.photoTex.dispose();
    this.photoTex = new BABYLON.RawTexture(
      this.atlasData, this.atlasW, this.atlasH,
      BABYLON.Constants.TEXTUREFORMAT_RGBA, this.scene, false, false,
      BABYLON.Constants.TEXTURE_NEAREST_SAMPLINGMODE, BABYLON.Constants.TEXTURETYPE_FLOAT,
    );
  }

  /** 灯具库变化时重建配光图集 */
  setDefs(defs: LuminaireDef[]): void {
    const rows = Math.max(1, Math.ceil(Math.max(1, defs.length) / this.tilesPerRow));
    const newH = rows * NV;
    this.defTile.clear();
    if (newH !== this.atlasH) {
      this.atlasH = newH;
      this.atlasData = new Float32Array(this.atlasW * this.atlasH * 4);
      this.rebuildAtlasTexture();
    } else {
      this.atlasData.fill(0);
    }
    defs.forEach((d, i) => {
      if (!d.web) return;
      this.defTile.set(d.id, i);
      const uni = resampleUniform(d.web, NV, NH);
      const col = i % this.tilesPerRow;
      const row = Math.floor(i / this.tilesPerRow);
      for (let gi = 0; gi < NV; gi++) {
        for (let j = 0; j < NH; j++) {
          const x = col * NH + j;
          const y = row * NV + gi;
          this.atlasData[(y * this.atlasW + x) * 4] = uni[gi * NH + j];
        }
      }
    });
    this.photoTex!.update(this.atlasData);
  }

  /** 灯具布置/节目帧变化时更新参数纹理 */
  setEmitters(emitters: Emitter[]): void {
    this.emitters = emitters;
    this.count = Math.min(emitters.length, MAX_LIGHTS);
    this.lightData.fill(0);
    for (let i = 0; i < this.count; i++) {
      const e = emitters[i];
      const tile = this.defTile.get(e.defId) ?? 0;
      const W = MAX_LIGHTS;
      const o0 = (0 * W + i) * 4;
      this.lightData[o0] = e.pos.x; this.lightData[o0 + 1] = e.pos.y; this.lightData[o0 + 2] = e.pos.z; this.lightData[o0 + 3] = e.scale;
      const o1 = (1 * W + i) * 4;
      this.lightData[o1] = e.axis.x; this.lightData[o1 + 1] = e.axis.y; this.lightData[o1 + 2] = e.axis.z; this.lightData[o1 + 3] = tile;
      const o2 = (2 * W + i) * 4;
      this.lightData[o2] = e.r; this.lightData[o2 + 1] = e.g; this.lightData[o2 + 2] = e.b; this.lightData[o2 + 3] = e.maxGamma;
      const o3 = (3 * W + i) * 4;
      this.lightData[o3] = e.u.x; this.lightData[o3 + 1] = e.u.y; this.lightData[o3 + 2] = e.u.z;
      const o4 = (4 * W + i) * 4;
      this.lightData[o4] = e.v.x; this.lightData[o4 + 1] = e.v.y; this.lightData[o4 + 2] = e.v.z;
    }
    this.lightTex.update(this.lightData);
  }

  /** 为某个网格挑选影响它的灯具索引 (按距离排序, 上限 PER_MESH) */
  assignMesh(center: V3, radius: number): number[] {
    const cands: { i: number; d: number }[] = [];
    for (let i = 0; i < this.count; i++) {
      const e = this.emitters[i];
      const dx = e.pos.x - center.x, dy = e.pos.y - center.y, dz = e.pos.z - center.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) - radius;
      if (d < CUTOFF) cands.push({ i, d });
    }
    cands.sort((a, b) => a.d - b.d);
    return cands.slice(0, PER_MESH).map((c) => c.i);
  }

  bindMaterial(mat: BABYLON.ShaderMaterial): void {
    mat.setTexture('tLights', this.lightTex);
    if (this.photoTex) mat.setTexture('tPhoto', this.photoTex);
    mat.setFloat('uTilesPerRow', this.tilesPerRow);
    mat.setVector2('uAtlasSize', new BABYLON.Vector2(this.atlasW, this.atlasH));
  }

  dispose(): void {
    this.lightTex.dispose();
    if (this.photoTex) this.photoTex.dispose();
  }
}
