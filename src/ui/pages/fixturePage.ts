// 灯具库页：四类灯具参数编辑、IES 导入、色温/RGB、配光极坐标曲线预览
import { appState, toast } from '../appState';
import { buildPhotometry } from '../../core/photometry';
import { cctToRgb } from '../../core/math3d';
import { FIXTURE_LABEL, FixtureDef, FixtureKind } from '../../core/types';
import { sampleIESText } from '../../data/demoData';

const KINDS: FixtureKind[] = ['flood', 'wallwasher', 'linear', 'point'];

export function renderFixturePage(root: HTMLElement): void {
  const scheme = appState.scheme;
  if (!scheme) return;
  root.innerHTML = `
    <div class="split">
      <div class="sidebar">
        <div class="panel-section">
          <h3>灯具库（${scheme.fixtures.length}）</h3>
          <div class="toolbar">
            <button class="btn small" id="fx-add">新增灯具</button>
            <button class="btn small" id="fx-ies-sample">载入示例 IES</button>
          </div>
          <div class="list" id="fx-list">
            ${scheme.fixtures
              .map(
                (f) => `
              <div class="list-item" data-fid="${f.id}">
                <div>${f.name} <span class="tag">${FIXTURE_LABEL[f.kind]}</span></div>
                <div class="meta">${f.totalFluxLm} lm · ${f.powerW} W · ${f.useRgb ? 'RGB' : f.cctK + 'K'}</div>
              </div>`,
              )
              .join('')}
          </div>
        </div>
      </div>
      <div style="flex:1;overflow:auto;padding:18px;">
        <div id="fx-detail"></div>
        <div class="panel-section" style="margin-top:18px;">
          <h3>配光曲线（极坐标，归一化光强）</h3>
          <canvas id="polar" width="420" height="420" style="background:var(--bg-panel);border-radius:8px;"></canvas>
        </div>
      </div>
    </div>
  `;

  let selectedId = scheme.fixtures[0]?.id;

  const drawList = (): void => {
    const list = root.querySelector('#fx-list') as HTMLElement;
    list.innerHTML = scheme.fixtures
      .map(
        (f) => `
      <div class="list-item ${f.id === selectedId ? 'selected' : ''}" data-fid="${f.id}">
        <div>${f.name} <span class="tag">${FIXTURE_LABEL[f.kind]}</span></div>
        <div class="meta">${f.totalFluxLm} lm · ${f.powerW} W · ${f.useRgb ? 'RGB' : f.cctK + 'K'}</div>
      </div>`,
      )
      .join('');
  };

  const drawPolar = (f: FixtureDef): void => {
    const ph = buildPhotometry(f.photometryType, { n: f.n, beamHalfAngleDeg: f.beamHalfAngleDeg, iesText: f.iesText });
    const cv = root.querySelector('#polar') as HTMLCanvasElement;
    const ctx = cv.getContext('2d')!;
    const W = cv.width;
    const cx = W / 2;
    const cy = W / 2;
    const R = W / 2 - 30;
    ctx.clearRect(0, 0, W, W);
    // 网格
    ctx.strokeStyle = '#2a333f';
    ctx.fillStyle = '#8a94a2';
    ctx.font = '11px monospace';
    for (let ring = 1; ring <= 4; ring++) {
      ctx.beginPath();
      ctx.arc(cx, cy, (R * ring) / 4, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let a = 0; a < 360; a += 30) {
      const rad = (a * Math.PI) / 180;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + R * Math.sin(rad), cy - R * Math.cos(rad));
      ctx.stroke();
    }
    // 配光（取过轴的一个切面）
    ctx.strokeStyle = '#4d9fff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let deg = 0; deg <= 360; deg += 2) {
      const theta = (deg * Math.PI) / 180;
      const iNorm = ph.lut[Math.round((theta / Math.PI) * (ph.lutRows - 1)) * ph.lutCols];
      const rr = R * Math.min(1, iNorm / Math.max(1e-6, ph.lut[0]));
      const x = cx + rr * Math.sin(theta);
      const y = cy - rr * Math.cos(theta);
      if (deg === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.fillStyle = '#d7dde5';
    ctx.fillText('轴向峰值 I_norm(0)=' + ph.lut[0].toFixed(3), 12, 20);
  };

  const drawDetail = (f: FixtureDef): void => {
    const host = root.querySelector('#fx-detail') as HTMLElement;
    const rgb = f.useRgb ? f.rgb : cctToRgb(f.cctK);
    host.innerHTML = `
      <div class="panel-section">
        <h3>灯具参数</h3>
        <div class="field"><label>名称</label><input id="f-name" value="${f.name}" /></div>
        <div class="field-row">
          <div class="field"><label>类型</label>
            <select id="f-kind">${KINDS.map((k) => `<option value="${k}" ${k === f.kind ? 'selected' : ''}>${FIXTURE_LABEL[k]}</option>`).join('')}</select>
          </div>
          <div class="field"><label>配光模型</label>
            <select id="f-photo">
              <option value="cosN" ${f.photometryType === 'cosN' ? 'selected' : ''}>cosⁿ 解析</option>
              <option value="rectangular" ${f.photometryType === 'rectangular' ? 'selected' : ''}>矩形光束</option>
              <option value="ies" ${f.photometryType === 'ies' ? 'selected' : ''}>IES 配光</option>
            </select>
          </div>
        </div>
        <div class="field-row">
          <div class="field"><label>光通量 lm</label><input id="f-flux" type="number" value="${f.totalFluxLm}" /></div>
          <div class="field"><label>功率 W</label><input id="f-power" type="number" value="${f.powerW}" /></div>
        </div>
        <div class="field-row" id="cosn-row" style="${f.photometryType === 'cosN' ? '' : 'display:none'}">
          <div class="field"><label>配光指数 n（越大越窄）</label><input id="f-n" type="number" step="0.5" value="${f.n ?? 1}" /></div>
        </div>
        <div class="field-row" id="rect-row" style="${f.photometryType === 'rectangular' ? '' : 'display:none'}">
          <div class="field"><label>光束半角 °</label><input id="f-beam" type="number" value="${f.beamHalfAngleDeg ?? 30}" /></div>
        </div>
        ${f.kind === 'linear' ? `
        <div class="field-row">
          <div class="field"><label>线灯长度 m</label><input id="f-len" type="number" step="0.1" value="${f.lengthM ?? 1}" /></div>
          <div class="field"><label>拆段间距 m</label><input id="f-seg" type="number" step="0.05" value="${f.segmentSpacingM ?? 0.2}" /></div>
        </div>` : ''}
        <div class="checkbox-row">
          <input type="checkbox" id="f-usergb" ${f.useRgb ? 'checked' : ''} />
          <label for="f-usergb" style="margin:0;">使用 RGB 混色（否则按色温）</label>
        </div>
        <div class="field-row" id="cct-row" style="${f.useRgb ? 'display:none' : ''}">
          <div class="field"><label>色温 K</label><input id="f-cct" type="number" min="1800" max="10000" value="${f.cctK}" /></div>
        </div>
        <div class="field-row" id="rgb-row" style="${f.useRgb ? '' : 'display:none'}">
          <div class="field"><label>R</label><input id="f-r" type="number" step="0.05" min="0" max="1" value="${f.rgb[0]}" /></div>
          <div class="field"><label>G</label><input id="f-g" type="number" step="0.05" min="0" max="1" value="${f.rgb[1]}" /></div>
          <div class="field"><label>B</label><input id="f-b" type="number" step="0.05" min="0" max="1" value="${f.rgb[2]}" /></div>
        </div>
        <div class="field"><span class="color-swatch" style="background:rgb(${rgb.map((c) => Math.round(c * 255)).join(',')})"></span> 实际发光颜色（线性空间）</div>
        <div class="toolbar" style="margin-top:10px;">
          <button class="btn small" id="f-ies-import">导入 IES 文件</button>
          <input type="file" id="f-ies-file" accept=".ies,text/plain" style="display:none" />
          <button class="btn danger small" id="f-del">删除</button>
        </div>
      </div>
    `;
    bindDetail(f);
  };

  const bindDetail = (f: FixtureDef): void => {
    const num = (id: string): number => Number((root.querySelector(id) as HTMLInputElement).value);
    root.querySelector('#f-name')!.addEventListener('change', (e) => appState.mutate((s) => {
      const x = s.fixtures.find((q) => q.id === f.id)!; x.name = (e.target as HTMLInputElement).value;
    }));
    root.querySelector('#f-kind')!.addEventListener('change', (e) => appState.mutate((s) => {
      const x = s.fixtures.find((q) => q.id === f.id)!; x.kind = (e.target as HTMLSelectElement).value as FixtureKind;
    }));
    root.querySelector('#f-photo')!.addEventListener('change', (e) => {
      const type = (e.target as HTMLSelectElement).value as FixtureDef['photometryType'];
      appState.mutate((s) => {
        const x = s.fixtures.find((q) => q.id === f.id)!;
        x.photometryType = type;
        if (type === 'ies' && !x.iesText) x.iesText = sampleIESText();
      });
      const cur = appState.scheme!.fixtures.find((q) => q.id === f.id)!;
      drawDetail(cur); drawPolar(cur);
    });
    root.querySelector('#f-flux')!.addEventListener('change', () => appState.mutate((s) => { s.fixtures.find((q) => q.id === f.id)!.totalFluxLm = num('#f-flux'); }));
    root.querySelector('#f-power')!.addEventListener('change', () => appState.mutate((s) => { s.fixtures.find((q) => q.id === f.id)!.powerW = num('#f-power'); }));
    const nEl = root.querySelector('#f-n');
    nEl?.addEventListener('change', () => appState.mutate((s) => { s.fixtures.find((q) => q.id === f.id)!.n = num('#f-n'); }));
    const beamEl = root.querySelector('#f-beam');
    beamEl?.addEventListener('change', () => appState.mutate((s) => { s.fixtures.find((q) => q.id === f.id)!.beamHalfAngleDeg = num('#f-beam'); }));
    const lenEl = root.querySelector('#f-len');
    lenEl?.addEventListener('change', () => appState.mutate((s) => { s.fixtures.find((q) => q.id === f.id)!.lengthM = num('#f-len'); }));
    const segEl = root.querySelector('#f-seg');
    segEl?.addEventListener('change', () => appState.mutate((s) => { s.fixtures.find((q) => q.id === f.id)!.segmentSpacingM = num('#f-seg'); }));
    root.querySelector('#f-usergb')!.addEventListener('change', (e) => {
      const use = (e.target as HTMLInputElement).checked;
      appState.mutate((s) => { s.fixtures.find((q) => q.id === f.id)!.useRgb = use; });
      const cur = appState.scheme!.fixtures.find((q) => q.id === f.id)!;
      drawDetail(cur);
    });
    root.querySelector('#f-cct')?.addEventListener('change', () => appState.mutate((s) => { s.fixtures.find((q) => q.id === f.id)!.cctK = num('#f-cct'); }));
    ['#f-r', '#f-g', '#f-b'].forEach((sel, idx) => root.querySelector(sel)?.addEventListener('change', () => appState.mutate((s) => {
      s.fixtures.find((q) => q.id === f.id)!.rgb[idx] = num(sel);
    })));

    root.querySelector('#f-ies-import')!.addEventListener('click', () => (root.querySelector('#f-ies-file') as HTMLInputElement).click());
    root.querySelector('#f-ies-file')!.addEventListener('change', async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const text = await file.text();
      appState.mutate((s) => {
        const x = s.fixtures.find((q) => q.id === f.id)!;
        x.iesText = text; x.photometryType = 'ies';
      });
      toast(`已导入 IES：${file.name}`);
      const cur = appState.scheme!.fixtures.find((q) => q.id === f.id)!;
      drawDetail(cur); drawPolar(cur);
    });
    root.querySelector('#f-del')!.addEventListener('click', () => {
      appState.mutate((s) => {
        s.fixtures = s.fixtures.filter((q) => q.id !== f.id);
        s.placements = s.placements.filter((p) => p.fixtureId !== f.id);
      });
      selectedId = appState.scheme!.fixtures[0]?.id;
      drawList();
      if (selectedId) { const cur = appState.scheme!.fixtures.find((q) => q.id === selectedId)!; drawDetail(cur); drawPolar(cur); }
    });
  };

  root.querySelector('#fx-list')!.addEventListener('click', (e) => {
    const item = (e.target as HTMLElement).closest('[data-fid]') as HTMLElement | null;
    if (!item) return;
    selectedId = item.dataset.fid!;
    const f = scheme.fixtures.find((q) => q.id === selectedId)!;
    drawList(); drawDetail(f); drawPolar(f);
  });
  root.querySelector('#fx-add')!.addEventListener('click', () => {
    appState.mutate((s) => {
      const id = `fx-${Date.now()}`;
      s.fixtures.push({
        id, name: `新灯具 ${s.fixtures.length + 1}`, kind: 'flood', photometryType: 'cosN', n: 4,
        totalFluxLm: 5000, powerW: 60, cctK: 4000, rgb: [1, 1, 1], useRgb: false,
      });
      selectedId = id;
    });
    drawList();
    const cur = appState.scheme!.fixtures.find((q) => q.id === selectedId)!;
    drawDetail(cur); drawPolar(cur);
  });
  root.querySelector('#fx-ies-sample')!.addEventListener('click', () => {
    appState.mutate((s) => {
      const id = `fx-ies-${Date.now()}`;
      s.fixtures.push({
        id, name: 'IES 投光灯（示例）', kind: 'flood', photometryType: 'ies', iesText: sampleIESText(),
        totalFluxLm: 8000, powerW: 100, cctK: 3500, rgb: [1, 1, 1], useRgb: false,
      });
      selectedId = id;
    });
    drawList();
    const cur = appState.scheme!.fixtures.find((q) => q.id === selectedId)!;
    drawDetail(cur); drawPolar(cur);
    toast('已载入示例 IES 配光');
  });

  if (selectedId) {
    const f = scheme.fixtures.find((q) => q.id === selectedId)!;
    drawDetail(f); drawPolar(f);
  }
}
