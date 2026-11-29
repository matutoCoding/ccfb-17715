// 核心数据类型定义 —— 纯数据，不依赖任何渲染库，CPU 校核引擎与 GPU 着色器共用

export type Vec3 = [number, number, number];

export type FacadeMaterial = 'stone' | 'glass' | 'paint';

/** 立面材质的默认反射率（漫反射假设 L = E·ρ/π） */
export const DEFAULT_REFLECTANCE: Record<FacadeMaterial, number> = {
  stone: 0.35,
  glass: 0.12,
  paint: 0.6,
};

export const MATERIAL_LABEL: Record<FacadeMaterial, string> = {
  stone: '石材',
  glass: '玻璃幕墙',
  paint: '涂料',
};

export interface WindowDef {
  id: string;
  buildingId: string;
  facadeIndex: number;
  /** 沿立面水平方向的位置（m，自边起点） */
  u: number;
  /** 窗中心离地高度（m） */
  v: number;
  width: number;
  height: number;
}

export interface BuildingDef {
  id: string;
  name: string;
  /** 首层地面轮廓（逆时针/顺时针均可，y 取 0） */
  footprint: Vec3[];
  floors: number;
  floorHeight: number;
  /** 每条边（立面）的材质，key 为边序号 */
  materials: Record<number, FacadeMaterial>;
  /** 每条边反射率覆盖值；不设则按材质默认值 */
  reflectance: Record<number, number>;
  windows: WindowDef[];
}

export interface BlockDef {
  id: string;
  name: string;
  buildings: BuildingDef[];
  groundWidth: number;
  groundDepth: number;
}

export type FixtureKind = 'flood' | 'wallwasher' | 'linear' | 'point';
export type PhotometryType = 'cosN' | 'rectangular' | 'ies';

export const FIXTURE_LABEL: Record<FixtureKind, string> = {
  flood: '投光灯',
  wallwasher: '洗墙灯',
  linear: '线条灯',
  point: '点光源',
};

/** IESNA LM-63 解析后的 C 类配光（光强分布） */
export interface IESData {
  raw: string;
  lampFluxLm: number;
  multiplier: number;
  verticalAnglesDeg: number[];
  horizontalAnglesDeg: number[];
  /** candela 矩阵 [horizontal][vertical]，已乘 multiplier */
  candela: number[][];
  /** 1=全周对称单水平角, 3=象限对称, 其它=完整水平角 */
  symmetry: number;
}

export interface Photometry {
  type: PhotometryType;
  n?: number;
  beamHalfAngleDeg?: number;
  ies?: IESData;
  /** 通量归一化后的光强查找表 I_norm，满足 ∫I_norm dΩ = 1；row-major，azimuth 最快 */
  lut: Float32Array;
  lutRows: number; // 极角 θ 行数
  lutCols: number; // 方位角 φ 列数
}

export interface FixtureDef {
  id: string;
  name: string;
  kind: FixtureKind;
  photometryType: PhotometryType;
  n?: number;
  beamHalfAngleDeg?: number;
  iesText?: string;
  /** 灯具总额定光通量 lm */
  totalFluxLm: number;
  powerW: number;
  cctK: number;
  rgb: Vec3;
  useRgb: boolean;
  /** 线型灯具长度 m */
  lengthM?: number;
  /** 线型灯具拆段间距 m */
  segmentSpacingM?: number;
}

export interface ArraySpec {
  buildingId: string;
  facadeIndex: number;
  spacingM: number;
  marginM: number;
  count: number;
  /** 相对立面顶/底的安装高度（m，离地） */
  heightM: number;
  /** 离墙距离（m，向外） */
  offsetM: number;
}

export interface PlacementDef {
  id: string;
  fixtureId: string;
  position: Vec3;
  /** 瞄准点 */
  aim: Vec3;
  /** 线型灯具的长度方向（单位向量） */
  axis: Vec3;
  dimmer: number; // 0..1
  groupId: string;
  array?: ArraySpec;
}

export interface FixtureGroup {
  id: string;
  name: string;
}

export interface ChannelState {
  rgb?: Vec3;
  intensity?: number;
}

export interface TimelineKeyframe {
  timeS: number;
  channels: Record<string, ChannelState>;
}

export interface FlowEffect {
  groupId: string;
  periodS: number;
  wave: 'chase' | 'gradient';
}

export interface ShowProgram {
  durationS: number;
  loop: boolean;
  keyframes: TimelineKeyframe[];
  flows: FlowEffect[];
}

export interface SchemeLimits {
  /** 住户窗户垂直照度限值 lx（JGJ/T 163 居住区夜间 E_v 限值 25 lx） */
  windowEvLux: number;
  /** 眩光阈值增量 TI 限值 % */
  glareTiPct: number;
  /** 上射光通比 ULR 限值 % */
  ulrPct: number;
}

export interface Scheme {
  id: string;
  name: string;
  updatedAt: number;
  block: BlockDef;
  fixtures: FixtureDef[];
  placements: PlacementDef[];
  groups: FixtureGroup[];
  program: ShowProgram;
  limits: SchemeLimits;
}

/** 展开后的点发光体（线灯/阵列灯全部拆成点光源参与计算） */
export interface PointEmitter {
  pos: Vec3;
  xAxis: Vec3;
  yAxis: Vec3;
  zAxis: Vec3; // 光束主轴
  fluxLm: number; // 该发光体通量（已含拆段与调光）
  rgb: Vec3;
  fixtureId: string;
  placementId: string;
  groupId: string;
  photometryIndex: number;
}

export interface WindowResult {
  windowId: string;
  buildingId: string;
  facadeIndex: number;
  evLux: number;
  exceed: boolean;
  /** 主要贡献的灯具 */
  topContributor: string | null;
}

export interface FacadeSample {
  buildingId: string;
  facadeIndex: number;
  u: number;
  v: number;
  pos: Vec3;
  normal: Vec3;
  evLux: number;
  luminance: number; // cd/m²
}

export interface SpillResult {
  totalFluxLm: number;
  targetFluxLm: number;
  otherBuildingFluxLm: number;
  groundFluxLm: number;
  /** 能量平衡法：未被任何表面截获而逃向天空的通量 */
  skyFluxLm: number;
  /** 直接积分法：上半球出射通量 */
  upwardFluxLm: number;
  ulrPct: number;
  skyRatioPct: number;
  otherRatioPct: number;
  targetRatioPct: number;
  groundRatioPct: number;
}

export interface GlareObserver {
  id: string;
  pos: Vec3;
  viewDir: Vec3;
  tiPct: number;
  veilLv: number;
  worstFixture: string | null;
}

export interface VerificationReport {
  generatedAt: number;
  windowCount: number;
  exceedCount: number;
  windows: WindowResult[];
  spill: SpillResult;
  observers: GlareObserver[];
  facadeSamples: FacadeSample[];
  limits: SchemeLimits;
  computeMs: number;
}
