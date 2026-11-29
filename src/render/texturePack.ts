// 把 CPU 侧发光体/配光数据打包为 GPU 数据纹理，与引擎同源，保证"所见即所算"
import type { Photometry, PointEmitter } from '../core/types';
import { LUT_THETA_ROWS, LUT_PHI_COLS } from '../core/photometry';
import type { ThinEngine } from '@babylonjs/core/Engines/thinEngine';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Constants } from '@babylonjs/core/Engines/constants';

/** 发光体数据纹理集合（5 张单条带 RGBA32F） */
export interface EmitterTextures {
  t0: RawTexture; // pos.xyz, flux
  t1: RawTexture; // zAxis.xyz, rgb.r
  t2: RawTexture; // xAxis.xyz, rgb.g
  t3: RawTexture; // yAxis.xyz, rgb.b
  t4: RawTexture; // lutVOffset, lutVScale, 0, 0
  count: number;
  dispose(): void;
}

function makeFloatTexture(engine: ThinEngine, data: Float32Array, width: number, height = 1): RawTexture {
  return new RawTexture(
    data,
    width,
    height,
    Constants.TEXTUREFORMAT_RGBA,
    engine,
    false,
    false,
    Texture.NEAREST_SAMPLINGMODE,
    Constants.TEXTURETYPE_FLOAT,
  );
}

/** 把发光体打包进 5 个 Float32Array（供创建与就地更新共用） */
function packEmitters(emitters: PointEmitter[], lutOffsets: number[], lutVScale: number): Float32Array[] {
  const n = Math.max(1, emitters.length);
  const t0 = new Float32Array(n * 4);
  const t1 = new Float32Array(n * 4);
  const t2 = new Float32Array(n * 4);
  const t3 = new Float32Array(n * 4);
  const t4 = new Float32Array(n * 4);
  emitters.forEach((em, i) => {
    t0[i * 4 + 0] = em.pos[0];
    t0[i * 4 + 1] = em.pos[1];
    t0[i * 4 + 2] = em.pos[2];
    t0[i * 4 + 3] = em.fluxLm;
    t1[i * 4 + 0] = em.zAxis[0];
    t1[i * 4 + 1] = em.zAxis[1];
    t1[i * 4 + 2] = em.zAxis[2];
    t1[i * 4 + 3] = em.rgb[0];
    t2[i * 4 + 0] = em.xAxis[0];
    t2[i * 4 + 1] = em.xAxis[1];
    t2[i * 4 + 2] = em.xAxis[2];
    t2[i * 4 + 3] = em.rgb[1];
    t3[i * 4 + 0] = em.yAxis[0];
    t3[i * 4 + 1] = em.yAxis[1];
    t3[i * 4 + 2] = em.yAxis[2];
    t3[i * 4 + 3] = em.rgb[2];
    t4[i * 4 + 0] = lutOffsets[em.photometryIndex] ?? 0;
    t4[i * 4 + 1] = lutVScale;
  });
  return [t0, t1, t2, t3, t4];
}

export function buildEmitterTextures(
  engine: ThinEngine,
  emitters: PointEmitter[],
  lutOffsets: number[],
  lutVScale: number,
): EmitterTextures {
  const n = Math.max(1, emitters.length);
  const [t0, t1, t2, t3, t4] = packEmitters(emitters, lutOffsets, lutVScale);
  const textures = [
    makeFloatTexture(engine, t0, n),
    makeFloatTexture(engine, t1, n),
    makeFloatTexture(engine, t2, n),
    makeFloatTexture(engine, t3, n),
    makeFloatTexture(engine, t4, n),
  ];
  return {
    t0: textures[0],
    t1: textures[1],
    t2: textures[2],
    t3: textures[3],
    t4: textures[4],
    count: emitters.length,
    dispose: () => textures.forEach((t) => t.dispose()),
  };
}

/**
 * 就地更新：发射体数量与现有纹理宽度一致时，复用 GPU 缓冲只上传新数据，
 * 避免时间线播放时每帧重建/销毁纹理（显著降低 GC 与 GL 上传开销）。
 * 返回 true 表示就地更新成功；false 表示尺寸变化需重建。
 */
export function updateEmitterTextures(
  existing: EmitterTextures,
  engine: ThinEngine,
  emitters: PointEmitter[],
  lutOffsets: number[],
  lutVScale: number,
): boolean {
  if (emitters.length !== existing.count || emitters.length === 0) return false;
  const [t0, t1, t2, t3, t4] = packEmitters(emitters, lutOffsets, lutVScale);
  const pairs: [RawTexture, Float32Array][] = [
    [existing.t0, t0], [existing.t1, t1], [existing.t2, t2], [existing.t3, t3], [existing.t4, t4],
  ];
  for (const [tex, data] of pairs) {
    // RawTexture.update 重新上传底层数据而不重建 GL 纹理
    tex.update(data);
    void engine;
  }
  return true;
}

/**
 * 多张配光 LUT 纵向拼成图集：宽 LUT_PHI_COLS(72)，高 91*K。
 * 返回图集纹理与每个灯型在图集 v 方向的像素起点（供发光体 t4 使用）。
 */
export function buildPhotometryAtlas(engine: ThinEngine, photos: Photometry[]): {
  atlas: RawTexture;
  offsets: number[]; // 每个灯型的 v 起点（纹理归一化坐标）
} {
  const K = Math.max(1, photos.length);
  const height = LUT_THETA_ROWS * K;
  const data = new Float32Array(LUT_PHI_COLS * height * 4);
  const offsets: number[] = [];
  photos.forEach((ph, k) => {
    offsets.push((k * LUT_THETA_ROWS) / height);
    for (let i = 0; i < LUT_THETA_ROWS; i++) {
      for (let j = 0; j < LUT_PHI_COLS; j++) {
        const dst = ((k * LUT_THETA_ROWS + i) * LUT_PHI_COLS + j) * 4;
        data[dst] = ph.lut[i * LUT_PHI_COLS + j];
        data[dst + 1] = 0;
        data[dst + 2] = 0;
        data[dst + 3] = 1;
      }
    }
  });
  const atlas = new RawTexture(
    data,
    LUT_PHI_COLS,
    height,
    Constants.TEXTUREFORMAT_RGBA,
    engine,
    false,
    false,
    Texture.NEAREST_SAMPLINGMODE,
    Constants.TEXTURETYPE_FLOAT,
  );
  return { atlas, offsets };
}
