# 楼体泛光照明设计与光污染校核系统（Facade Lighting Studio）

TypeScript + Babylon.js（自定义 GLSL 着色器）实现的浏览器端照明设计工具。
光照计算内核与 GPU 渲染共用同一套光度学公式，保证「所见即所算」。

## 运行

```bash
npm install
npm run dev        # 开发服务器
npm run build      # 生产构建
npm run test       # 光度学内核单元测试（11 项，含手算基准 <5% 误差）
node scripts/smoke.mjs   # headless Chrome 端到端冒烟（需先 npm run dev）
```

## 六大功能页面

| 页面 | 能力 |
| --- | --- |
| 街区模型 | 轮廓按层数挤出建筑；每条立面设石材/玻璃/涂料材质与反射率；住户窗独立标记、可重排 |
| 灯具库 | 投光/洗墙/线条/点光四类；IES LM-63 文件导入；色温滑块与 RGB 覆盖 |
| 布灯设计 | 单点摆放、沿立面线自动排灯、拖拽移动、Shift+拖拽改瞄准、滚转角/调光编辑 |
| 夜景预览 | 1.5m 街道视点与远视点；真实夜景 / 伪彩亮度分布；时间线 cue 渐变与流动跑灯节目 |
| 光污染校核 | Web Worker 后台计算：每扇住户窗垂直照度、溢散光（上天/邻楼/地面）球面积分、UGR 眩光；JSON/CSV 导出 |
| 方案对比 | 双 3D 视口并排，指标对照与优劣判定 |

方案、灯具库、校核报告均持久化到 **IndexedDB**。

## 核心架构

```
src/core/           纯 TS 光度学内核（无 DOM 依赖，可单测）
  photometry.ts     IES 配光插值、灯具坐标系、E = I(θ,φ)·cos(i)/r²
  geometry.ts       建筑挤出、立面/窗户几何、射线遮挡（棱柱）
  analysis.ts       窗照度 + Fibonacci 球面积分溢散光 + UGR
  program.ts        时间线 cue 插值、颜色渐变、流动效果
src/render/
  shaders.ts        自定义 GLSL：与内核同公式的逐片元照度 + 伪彩 + 色调映射
  photometricAtlas.ts  配光曲线打包成 GPU 纹理
  lightDataTexture.ts  灯光位姿/颜色/通量打包成宽纹理（规避 uniform 数组上限）
  analysis.worker.ts   校核 Worker，不阻塞渲染
src/data/storage.ts IndexedDB 封装
src/ui/             六页面 + 应用外壳
```

## 精度与性能

- **照度精度**：单灯打墙正入射、斜入射、12000lm/8m 等手算基准与内核误差 < 5%（见 `src/core/photometry.test.ts`）。
- **性能**：20 栋楼、2336 扇窗、372 盏灯场景，独立显卡 1080p 实测约 160 FPS（目标 ≥40）。
  窗户按栋合并为单 mesh，灯光数据走纹理而非 uniform 数组，片元着色器带 60m 距离剔除。

## 关键约定

- IES 垂直角 θ=0 为灯具 nadir（本地 -Y），θ≥90° 硬截止（投光类灯具无上半球光）。
- 所有配光表归一化到 1000 lm 积分通量，运行时按额定流明缩放。
- 校核接收法线取立面内法线，与渲染 shader 的 `N·(-dir)` 余弦等价。
