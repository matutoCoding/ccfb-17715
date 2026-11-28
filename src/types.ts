// 全局数据模型
import type { PhotometricWeb } from './core/photometry';

export type FacadeMaterialKind = 'stone' | 'glass' | 'paint';

export interface BuildingSpec {
  id: string;
  name: string;
  x: number;            // 轮廓中心
  z: number;
  width: number;        // 沿 x
  depth: number;        // 沿 z
  floors: number;
  floorHeight: number;
  material: FacadeMaterialKind;
  albedo: number;       // 立面反射率 0.05 - 0.9
  residential: boolean; // 是否住宅(其窗户计入住户窗校核)
  windowRatio: number;  // 开窗率 0-1
}

export interface DistrictSpec {
  seed: number;
  streetWidth: number;
  buildings: BuildingSpec[];
}

export type LuminaireKind = 'flood' | 'wallwasher' | 'linear' | 'point';

export interface LuminaireDef {
  id: string;
  name: string;
  kind: LuminaireKind;
  ratedLumens: number;  // 额定光通量 lm
  powerW: number;       // 功率 W
  iesText: string;      // IES 原文(配光唯一数据源)
  emitters: number;     // 线条灯:虚拟点源数量
  length: number;       // 线条灯:长度 m
  web?: PhotometricWeb; // 运行时解析缓存, 不持久化
}

export interface PlacedLight {
  id: string;
  defId: string;
  position: [number, number, number];
  quaternion: [number, number, number, number]; // 局部 -Y 为光轴(瞄准方向)
  colorTempK: number;
  rgb: [number, number, number];
  useRgb: boolean;
  dimmer: number;       // 0-1
  group: string;        // 灯光节目分组
  targetBuildingId?: string; // 目标楼(溢散光"有效"判定)
}

export interface ShowKeyframe {
  t: number;                          // 秒
  color: [number, number, number];    // 0-1
  intensity: number;                  // 0-1
}

export interface ShowTrack {
  group: string;
  effect: 'static' | 'gradient' | 'flow'; // 静态 / 整体渐变 / 流动
  speed: number;
  keyframes: ShowKeyframe[];
}

export interface LightShow {
  duration: number; // 秒, 循环
  tracks: ShowTrack[];
}

export interface Scheme {
  id: string;
  name: string;
  updatedAt: number;
  lights: PlacedLight[];
  show: LightShow;
  windowEvLimit: number; // 住户窗垂直照度限值 lx
}
