import React from 'react';
import type { DesignScheme, Project } from '../core/design';
import type { LuminaireType } from '../core/luminaire';
import type { SchemeAnalysis } from '../core/analysis';
import type { BakedWall } from '../render/bake';
import type { LightEnv } from '../core/analysis';
import type { AppState } from '../state/store';
import type { Dispatch } from 'react';
import type { CameraView } from '../core/design';

export interface PageContext {
  state: AppState;
  dispatch: Dispatch<any>;
  scheme: DesignScheme;
  types: Map<string, LuminaireType>;
  env: LightEnv;
  baked: Map<string, BakedWall>;
  groupOrder: string[];
  analysis: SchemeAnalysis;
  compare: { scheme: DesignScheme; analysis: SchemeAnalysis } | null;
  view: CameraView;
  navigate: (page: PageId) => void;
}

export type PageId = 'block' | 'library' | 'layout' | 'night' | 'pollution' | 'timeline' | 'report' | 'compare' | 'verify' | 'place';

export const PAGES: { id: PageId; label: string; hint: string }[] = [
  { id: 'block', label: '街区模型', hint: '建筑轮廓 · 层数 · 立面材质' },
  { id: 'library', label: '灯具库', hint: 'IES 配光 · 色温 · RGB' },
  { id: 'layout', label: '布灯设计', hint: '自动排布 · 楼层平面' },
  { id: 'place', label: '三维布灯', hint: '点选立面 · 拖拽瞄准' },
  { id: 'night', label: '夜景预览', hint: '街道与远景视点' },
  { id: 'pollution', label: '光污染校核', hint: '窗面照度 · 溢散光 · 眩光' },
  { id: 'timeline', label: '灯光节目', hint: '时间线动画 · 渐变流动' },
  { id: 'report', label: '校核报告', hint: '逐窗照度 · 指标台账' },
  { id: 'compare', label: '方案对比', hint: '并排渲染 · 指标对照' },
  { id: 'verify', label: '精度验证', hint: '照度误差对拍 · 1080p 帧率实测' },
];
