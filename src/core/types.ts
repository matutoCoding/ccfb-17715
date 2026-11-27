// 领域模型类型定义 —— 所有方案数据均可序列化存入 IndexedDB

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type LuminaireType = "flood" | "wallwasher" | "linear" | "point";
export type FacadeMaterial = "stone" | "glass" | "paint";

/** IES 配光数据（归一化到每 1000lm 的坎德拉表） */
export interface PhotometricData {
  id: string;
  name: string;
  /** 垂直角（度），IES 标准：0 = 正下方（天底），180 = 正上方，单调递增 */
  verticalAngles: number[];
  /** 水平角（度），0..360；旋转对称灯具只有一个元素 0 */
  horizontalAngles: number[];
  /** 坎德拉表 candela[水平索引][垂直索引]，每 1000lm */
  candela: number[][];
  /** 配光表对应的基准光通量（lm），通常 1000 */
  referenceFlux: number;
  symmetric: boolean;
}

export interface LuminaireDef {
  id: string;
  name: string;
  type: LuminaireType;
  photometricId: string;
  /** 总额定光通量 lm */
  luminousFlux: number;
  /** 功率 W */
  power: number;
  /** 灯具长度 m（线条灯/洗墙灯用），点光源/投光灯为 0 */
  length: number;
  /** 发光面面积 m²（眩光计算用） */
  sourceArea: number;
  /** 相关色温 K；rgb 非空时被覆盖 */
  cct: number;
  rgb: [number, number, number] | null;
}

/** 立面上的住户窗户（参数化坐标，随建筑几何换算到世界坐标） */
export interface WindowDef {
  id: string;
  floor: number;
  col: number;
  /** 沿立面边的位置比例 0..1 */
  u: number;
  /** 窗底离地高度 m */
  bottom: number;
  width: number;
  height: number;
  residential: boolean;
}

export interface FacadeDef {
  /** 对应 footprint 边的索引 */
  edgeIndex: number;
  material: FacadeMaterial;
  /** 反射率 0..1 */
  reflectance: number;
  windows: WindowDef[];
}

export interface BuildingDef {
  id: string;
  name: string;
  /** 2D 轮廓多边形（y=0 平面），逆时针，单位 m */
  footprint: Vec3[];
  floors: number;
  floorHeight: number;
  facades: FacadeDef[];
}

export interface StreetDef {
  id: string;
  name: string;
  width: number;
  length: number;
  buildings: BuildingDef[];
}

/** 灯具实例（场景中的一次摆放） */
export interface PlacementDef {
  id: string;
  luminaireId: string;
  position: Vec3;
  /** 瞄准点 */
  aim: Vec3;
  /** 绕瞄准轴的滚转角（弧度），决定线条灯长度方向 */
  roll: number;
  /** 实例调光 0..1，缺省 1 */
  dimmer: number;
  hostBuildingId: string | null;
  /** 动态节目分组 id */
  groupId: string | null;
}

export interface ProgramGroup {
  id: string;
  name: string;
  placementIds: string[];
}

export interface CueState {
  intensity: number;
  rgb: [number, number, number] | null;
  /** 流动跑灯效果（同组按成员顺序相位偏移） */
  flow?: boolean;
}

export interface Cue {
  id: string;
  t: number;
  fade: number;
  states: Record<string, CueState>;
}

export interface LightingProgram {
  id: string;
  name: string;
  duration: number;
  groups: ProgramGroup[];
  cues: Cue[];
}

export interface PollutionLimits {
  /** 住户窗户垂直照度限值 lx */
  windowVerticalLux: number;
  /** 溢散光（上天+邻楼）比例限值 */
  maxSpillRatio: number;
  /** 眩光指数限值（简化 UGR 体系） */
  maxGlare: number;
}

export interface Scheme {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  street: StreetDef;
  placements: PlacementDef[];
  program: LightingProgram | null;
  limits: PollutionLimits;
}

// ---- 校核结果 ----

export interface WindowResult {
  windowId: string;
  buildingId: string;
  facadeIndex: number;
  center: Vec3;
  normal: Vec3;
  lux: number;
  limit: number;
  pass: boolean;
}

export interface SpillResult {
  targetFlux: number;
  skyFlux: number;
  otherBuildingFlux: number;
  groundFlux: number;
  totalFlux: number;
  skyRatio: number;
  otherBuildingRatio: number;
  spillRatio: number;
  targetRatio: number;
}

export interface GlareResult {
  observer: Vec3;
  index: number;
  worstLuminaireId: string | null;
}

export interface AnalysisReport {
  id: string;
  schemeId: string;
  createdAt: number;
  windows: WindowResult[];
  spill: SpillResult;
  glare: GlareResult[];
  totalFlux: number;
  totalPower: number;
  windowPass: boolean;
  spillPass: boolean;
  glarePass: boolean;
  pass: boolean;
  elapsedMs: number;
}

export const DEFAULT_LIMITS: PollutionLimits = {
  windowVerticalLux: 25,
  maxSpillRatio: 0.15,
  maxGlare: 22,
};
