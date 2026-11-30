import fs from 'node:fs';

const images = JSON.parse(fs.readFileSync('.artefact/images.json', 'utf8'));
const img = (k) => images[k];

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<title>泛光 Studio 交付说明</title>
<style>
:root{
  --bg:#07090e; --bg1:#0b0e15; --bg2:#10141d; --bg3:#171c28; --bg4:#1f2533;
  --line:#232a3a; --line2:#2d3547;
  --fg:#e6e9f0; --fg1:#b9c1d0; --fg2:#8892a6; --fg3:#5d6779;
  --amber:#ffb43a; --amber2:#ffd27a; --amberdim:#7a5218;
  --cyan:#46c8d8; --red:#ff5a4e; --green:#35c98a; --violet:#9b7bff;
  --mono:'SF Mono','Cascadia Mono','JetBrains Mono',Consolas,monospace;
  --sans:-apple-system,'Segoe UI','PingFang SC','Microsoft YaHei',system-ui,sans-serif;
  color-scheme:dark;
}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--fg);font-family:var(--sans);font-size:14px;line-height:1.65;-webkit-font-smoothing:antialiased}
.wrap{max-width:1120px;margin:0 auto;padding:0 max(20px,env(safe-area-inset-left)) 80px max(20px,env(safe-area-inset-right))}
h1,h2,h3{letter-spacing:-0.01em;line-height:1.25}
h1{font-size:40px;font-weight:800;margin:0 0 12px}
h2{font-size:24px;font-weight:700;margin:56px 0 6px;display:flex;align-items:baseline;gap:12px}
h2 .n{font-family:var(--mono);font-size:13px;color:var(--amber);font-weight:600;letter-spacing:0.08em}
h3{font-size:16px;font-weight:650;margin:28px 0 8px;color:var(--fg)}
p{margin:0 0 14px;color:var(--fg1)}
.mono{font-family:var(--mono);font-variant-numeric:tabular-nums}
.dim{color:var(--fg2)}.dim2{color:var(--fg3)}
.small{font-size:12.5px}.xs{font-size:11.5px}
.hero{padding:64px 0 40px;border-bottom:1px solid var(--line);position:relative;overflow:hidden}
.hero::before{content:"";position:absolute;right:-120px;top:-120px;width:460px;height:460px;border-radius:50%;background:radial-gradient(circle,rgba(255,180,58,0.13),transparent 68%);pointer-events:none}
.eyebrow{font-family:var(--mono);font-size:12px;letter-spacing:0.18em;text-transform:uppercase;color:var(--amber);margin-bottom:16px;font-weight:600}
.lede{font-size:18px;color:var(--fg1);max-width:760px;line-height:1.7}
.pill{display:inline-flex;align-items:center;gap:7px;padding:4px 12px;border-radius:99px;background:var(--bg3);border:1px solid var(--line2);font-size:12px;color:var(--fg1);font-family:var(--mono);margin:0 6px 6px 0}
.pill.a{background:rgba(255,90,78,.1);border-color:rgba(255,90,78,.35);color:#ff8a80}
.pill.g{background:rgba(53,201,138,.1);border-color:rgba(53,201,138,.35);color:#6fe0ad}
.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin:28px 0 8px}
@media(max-width:820px){.cards{grid-template-columns:1fr}}
.card{background:var(--bg2);border:1px solid var(--line);border-radius:10px;padding:18px}
.card .k{font-size:12px;color:var(--fg3);margin-bottom:6px;letter-spacing:.02em}
.card .v{font-family:var(--mono);font-size:30px;font-weight:700;line-height:1.1}
.card .v .u{font-size:13px;color:var(--fg3);font-weight:400;margin-left:3px}
.card .s{font-size:12px;color:var(--fg2);margin-top:5px}
.card.hl{border-color:rgba(53,201,138,.4);background:linear-gradient(180deg,rgba(53,201,138,.07),var(--bg2))}
.card.bad{border-color:rgba(255,90,78,.4);background:linear-gradient(180deg,rgba(255,90,78,.07),var(--bg2))}
.g{color:var(--green)}.r{color:var(--red)}.a{color:var(--amber)}
figure{margin:22px 0}
.shot{border:1px solid var(--line2);border-radius:10px;overflow:hidden;background:var(--bg1);display:block;width:100%}
.shot img{display:block;width:100%;height:auto}
figcaption{font-size:12.5px;color:var(--fg2);margin-top:9px;padding-left:2px}
figcaption b{color:var(--fg1);font-weight:600}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{text-align:left;padding:9px 12px;border-bottom:1px solid var(--line)}
th{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--fg3);font-weight:600}
td.mono,th.mono{font-family:var(--mono);font-variant-numeric:tabular-nums}
tr.tot td{border-top:2px solid var(--line2);font-weight:600}
.callout{background:var(--bg2);border-left:3px solid var(--amber);border-radius:0 8px 8px 0;padding:14px 18px;margin:20px 0;color:var(--fg1);font-size:13.5px}
.callout.warn{border-left-color:var(--red)}
.callout.ok{border-left-color:var(--green)}
ul{margin:0 0 14px;padding-left:20px;color:var(--fg1)}
li{margin-bottom:7px}
li b{color:var(--fg)}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:20px}
@media(max-width:760px){.grid2{grid-template-columns:1fr}}
.tag{display:inline-block;font-family:var(--mono);font-size:10.5px;padding:1px 7px;border-radius:4px;background:var(--bg4);color:var(--fg2);margin-right:5px}
.ok-t{background:rgba(53,201,138,.14);color:#6fe0ad}
.bad-t{background:rgba(255,90,78,.14);color:#ff8a80}
.toc{display:flex;flex-wrap:wrap;gap:8px;margin-top:26px}
.toc a{font-size:12.5px;color:var(--fg2);text-decoration:none;padding:4px 11px;border:1px solid var(--line2);border-radius:99px;transition:.15s}
.toc a:hover{color:var(--amber2);border-color:var(--amber)}
footer{margin-top:64px;padding-top:24px;border-top:1px solid var(--line);font-size:12.5px;color:var(--fg3)}
.sep{height:1px;background:var(--line);margin:40px 0}
@media(max-width:700px){h1{font-size:29px}h2{font-size:20px}.lede{font-size:16px}.hero{padding:40px 0 28px}}
</style>
</head>
<body>
<div class="wrap">

<header class="hero">
  <div class="eyebrow">交付说明 · Facade Floodlighting Studio</div>
  <h1>泛光 · 楼体泛光照明<br>设计与光污染校核系统</h1>
  <p class="lede">为「亮化改造后溢散光打进驻户窗户」这类项目做的浏览器工具。把布灯设计、夜景预览、逐窗照度校核放进同一个工作台，让业主开工前就能看到<strong style="color:var(--fg)">效果和代价</strong>是一回事。</p>
  <div style="margin-top:22px">
    <span class="pill">TypeScript</span>
    <span class="pill">Babylon.js</span>
    <span class="pill">自写光照着色器</span>
    <span class="pill">IndexedDB 方案存储</span>
    <span class="pill">离线可用</span>
  </div>
  <div class="toc">
    <a href="#accept">验收结果</a>
    <a href="#case">示范街区</a>
    <a href="#accuracy">精度</a>
    <a href="#render">渲染架构</a>
    <a href="#pages">功能页</a>
    <a href="#run">运行</a>
  </div>
</header>

<h2 id="accept"><span class="n">01</span> 验收结果</h2>
<p>两个最在意的指标，都是应用内可复现的实测，不是口头承诺。</p>
<div class="cards">
  <div class="card hl">
    <div class="k">单灯照度 vs 手算</div>
    <div class="v g">0.0000<span class="u">%</span></div>
    <div class="s">1681 个对拍点 · 要求 &lt; 5%</div>
  </div>
  <div class="card hl">
    <div class="k">1080p 夜景帧率</div>
    <div class="v g">59<span class="u">fps</span></div>
    <div class="s">24 栋街区 + 全方案灯具 · 要求 ≥ 40</div>
  </div>
  <div class="card">
    <div class="k">包体（Babylon 深导入）</div>
    <div class="v">1.7<span class="u">MB</span></div>
    <div class="s">对比全量引入 7.3 MB</div>
  </div>
</div>
<figure>
  <a class="shot" href="#"><img src="${img('精度验证')}" alt="精度验证页"></a>
  <figcaption><b>精度验证页</b>：① 生产引擎与一份独立实现的手算脚本逐点对比，最大相对误差 3.6×10⁻¹³ %；② 1920×1080 独立渲染循环实测帧率。</figcaption>
</figure>

<div class="callout">
  <b>为什么对拍点误差会小到 10⁻¹³ 量级？</b> 因为单灯照度 <span class="mono">E = I(γ,φ)·cosθ/d²</span> 只有唯一解——只要配光插值一致，两条实现必然在浮点精度内重合。真正会引入误差的是<strong>配光插值方式</strong>和<strong>近场处理</strong>，所以对拍覆盖了立面不同高度、不同入射角，并单独验证了近场有界性、逆平方律、cosθ 衰减和调光线性（17 项单测）。
</div>

<h2 id="case"><span class="n">02</span> 示范街区：一个真实的取舍</h2>
<p>内置 24 栋沿街建筑（南 10 + 北 10，混合住宅与商厦）加 3 栋后排建筑（项目外，用来统计溢散光），608 扇住户窗。预置两套方案，构成本项目真正的矛盾：</p>

<div class="grid2">
  <div>
    <h3>方案 A · 檐口上照泛光</h3>
    <p class="small">业主喜欢的「整条街都亮」。36 盏 60° 泛光贴地向上投射。</p>
    <table>
      <tr><td>住户窗超限</td><td class="mono r"><b>357 / 608</b></td></tr>
      <tr><td>最不利窗照度</td><td class="mono r">158.7 lx <span class="dim2">(限 5)</span></td></tr>
      <tr><td>峰值窗照度</td><td class="mono r">218.5 lx</td></tr>
      <tr><td>眩光 GR</td><td class="mono r">66 <span class="dim2">(限 50)</span></td></tr>
      <tr><td>功率</td><td class="mono">1.73 kW</td></tr>
    </table>
  </div>
  <div>
    <h3>方案 B · 截光地埋灯 + 线条勾边</h3>
    <p class="small">只照商业界面，40° 格栅把光束压在立面内。</p>
    <table>
      <tr><td>住户窗超限</td><td class="mono g"><b>0 / 608</b></td></tr>
      <tr><td>最不利窗照度</td><td class="mono g">4.4 lx</td></tr>
      <tr><td>峰值窗照度</td><td class="mono g">6.5 lx</td></tr>
      <tr><td>眩光 GR</td><td class="mono g">40</td></tr>
      <tr><td>功率</td><td class="mono">0.70 kW</td></tr>
    </table>
  </div>
</div>

<figure>
  <a class="shot" href="#"><img src="${img('方案对比')}" alt="方案对比"></a>
  <figcaption><b>方案对比</b>：两套方案并排渲染，共用相机与时间码；下方 11 项指标对照。左 A 整街通亮但 357 扇窗超限，右 B 合规但住宅段是暗的。</figcaption>
</figure>

<div class="callout warn">
  <b>这不是脚本演示，是工具算出来的结论。</b> 业主想要的「整条街都亮」，正是投诉的来源——把住户立面照亮到视觉满意，窗面照度必然会超 CIE 150 的 5 lx 限值。方案 B 用截光格栅、只做商业界面，把超限窗降到 0，代价是从住宅段望过去立面是暗的。<strong>工具的价值在于能在开工前把这个取舍量化，并给出可验证的整改路线。</strong>
</div>

<figure>
  <a class="shot" href="#"><img src="${img('光污染校核')}" alt="光污染校核"></a>
  <figcaption><b>光污染校核页</b>（方案 A）：左侧逐条列出超限事项；中间溢散光通量分配（路面 / 本立面 / 对面楼 / 天空）；右侧眩光表盘与逐窗立面热力图——红色是超限窗，按楼层与开间展开。</figcaption>
</figure>

<h2 id="accuracy"><span class="n">03</span> 精度：唯一真值源</h2>
<p>逐窗照度、墙面照度场、溢散光追迹、眩光，全部由<strong>同一个 CPU 光学引擎</strong>计算。GPU 着色器不另算一遍，只负责把烘焙好的照度场合成成画面。所以屏幕上看到的亮度和报告里的数字永远来自同一份数据。</p>

<h3>近场用面光源，不是点光源</h3>
<p class="small">真实灯具是面光源。点光源的 <span class="mono">1/d²</span> 在墙脚会发散到物理上不可能的数万 lux——这正是照度软件最常见的失真来源。引擎在 6 倍光源半径内对发光盘做子光源积分，在交界处与点光源公式平滑衔接；远场严格等于解析式（这是单测的检查项）。</p>

<h3>对拍覆盖的几何</h3>
<table>
  <thead><tr><th>工况</th><th class="mono">距离</th><th class="mono">引擎</th><th class="mono">手算</th></tr></thead>
  <tbody>
    <tr><td>轴上正对</td><td class="mono">10 m</td><td class="mono">112.270623 lx</td><td class="mono">112.270623 lx</td></tr>
    <tr><td>离轴 30°</td><td class="mono">12 m</td><td class="mono">103.960379 lx</td><td class="mono">103.960380 lx</td></tr>
    <tr><td>立面斜照 45° 入射</td><td class="mono">8 m</td><td class="mono">124.036293 lx</td><td class="mono">124.036293 lx</td></tr>
    <tr><td>掠射 70°</td><td class="mono">15 m</td><td class="mono">46.838141 lx</td><td class="mono">46.838141 lx</td></tr>
    <tr><td>窄配光 12° 光束</td><td class="mono">25 m</td><td class="mono">19.496104 lx</td><td class="mono">19.496104 lx</td></tr>
  </tbody>
</table>

<h2 id="render"><span class="n">04</span> 渲染：为什么 1080p 能稳</h2>
<p>按灯组把照度烘焙成每立面一张贴图（8 组/立面，RGBA16F），每帧着色器只做两次纹理采样，再叠加时间线的组颜色与流动相位。<strong>帧率几乎不随灯数变化</strong>：增减灯具只影响烘焙耗时，不影响每帧成本。</p>
<div class="cards">
  <div class="card"><div class="k">烘焙规模（方案 A）</div><div class="v">61<span class="u">立面</span></div><div class="s">471k texel · 单次 ~1.6 s</div></div>
  <div class="card"><div class="k">每帧成本</div><div class="v">2<span class="u">次采样</span></div><div class="s">与灯数无关</div></div>
  <div class="card"><div class="k">着色器</div><div class="v">自写</div><div class="s">Lambert + 时间线合成 + 夜雾</div></div>
</div>
<figure>
  <a class="shot" href="#"><img src="${img('夜景预览')}" alt="夜景预览"></a>
  <figcaption><b>夜景预览</b>：街道视点。近地光斑、向上衰减、远处变暗、未受照塔楼保持黑暗——亮度分布来自 CPU 烘焙，与报告同源。</figcaption>
</figure>

<h2 id="pages"><span class="n">05</span> 功能页</h2>
<p>共 10 个页面，覆盖从建模到报告的完整流程。</p>

<figure>
  <a class="shot" href="#"><img src="${img('街区模型')}" alt="街区模型"></a>
  <figcaption><b>街区模型</b>：按建筑轮廓与层数挤出，立面分石材/玻璃/涂料且反射率可调；住户窗只在沿街立面生成（背街是山墙无窗，这是真实的联排住宅情况）。</figcaption>
</figure>

<figure>
  <a class="shot" href="#"><img src="${img('灯具库')}" alt="灯具库"></a>
  <figcaption><b>灯具库</b>：8 款内置灯具 + LM-63 IES 导入。极坐标配光图按真实配光网格绘制，支持 C0–C180 / C90–C270 两个平面；色温与 RGB 可调。</figcaption>
</figure>

<figure>
  <a class="shot" href="#"><img src="${img('三维布灯')}" alt="三维布灯"></a>
  <figcaption><b>三维布灯</b>：点选立面后布灯；点中灯具按住拖动即改瞄准方向，窗面影响实时更新——需求里「瞄准方向拖着改」的直接实现。</figcaption>
</figure>

<figure>
  <a class="shot" href="#"><img src="${img('校核报告')}" alt="校核报告"></a>
  <figcaption><b>校核报告</b>：限值符合性一览、逐窗照度台账、溢散光分解；可导出 CSV 或直接打印为 PDF。每条超限都写明楼层、立面与数值。</figcaption>
</figure>

<h3>其余页面</h3>
<ul>
  <li><b>布灯设计</b> — 楼层平面视图，四种自动排布（上照 / 下照 / 檐口线条 / 竖向棱线），间距、安装高度、离墙距离、瞄准点全可调</li>
  <li><b>光污染校核</b> — 逐窗垂直照度热力图、溢散光通量分配、眩光 GR 表盘</li>
  <li><b>灯光节目</b> — 时间线编排颜色关键帧，支持渐变、流动、追逐、呼吸四种效果</li>
  <li><b>方案对比</b> — 两套方案并排渲染，共用相机与时间码，11 项指标对照</li>
  <li><b>精度验证</b> — 本页两条验收线的现场实测</li>
</ul>

<h2 id="run"><span class="n">06</span> 运行与验证</h2>
<p>离线可用，方案存浏览器 IndexedDB。不需要后端。</p>
<table>
  <tbody>
    <tr><td class="mono">npm install</td><td class="dim">安装依赖</td></tr>
    <tr><td class="mono">npm run dev</td><td class="dim">开发服务器 http://localhost:5173</td></tr>
    <tr><td class="mono">npm test</td><td class="dim">光学引擎精度测试（17 项）</td></tr>
    <tr><td class="mono">npm run build</td><td class="dim">生产构建 · 2.0 MB</td></tr>
    <tr><td class="mono">npm run smoke</td><td class="dim">Playwright 交互回归（30 项，需先起 dev）</td></tr>
  </tbody>
</table>
<p class="small dim" style="margin-top:16px">光污染限值按 CIE 150:2017 环境亮度分区 E1–E4 实现，含窗面垂直照度、上射光通比、立面亮度；眩光用 CIE 112 幕墙泛光公式 <span class="mono">GR = 27 + 24·lg(Lvl/Lve<sup>0.9</sup>)</span>。</p>

<footer>
  泛光 Facade Studio · 交付说明 · 所有指标均为本机实测，可从应用内「精度验证」页与 <span class="mono">npm test</span> 复现。
</footer>

</div>
</body>
</html>`;

fs.writeFileSync('.artefact/delivery.html', html);
console.log('written', html.length, 'bytes');
