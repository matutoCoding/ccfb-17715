// 光污染校核页：窗户垂直照度、溢散光比例、眩光 TI、限值设置与标红
import { appState, toast } from '../appState';
import { mountViewport, ViewportHandle } from '../viewport';
import { runVerification } from '../../core/lighting';
import type { VerificationReport } from '../../core/types';

export function renderVerifyPage(root: HTMLElement): void {
  const scheme = appState.scheme;
  if (!scheme) return;
  root.innerHTML = `
    <div class="split">
      <div class="sidebar" style="width:420px;">
        <div class="panel-section">
          <h3>校核限值</h3>
          <div class="field-row">
            <div class="field"><label>窗户 Ev 限值 lx</label><input id="lim-ev" type="number" value="${scheme.limits.windowEvLux}" /></div>
            <div class="field"><label>眩光 TI 限值 %</label><input id="lim-ti" type="number" value="${scheme.limits.glareTiPct}" /></div>
          </div>
          <div class="field"><label>上射光通比 ULR 限值 %</label><input id="lim-ulr" type="number" value="${scheme.limits.ulrPct}" /></div>
          <button class="btn primary" id="run-verify" style="width:100%;">运行校核</button>
          <p class="hint" id="verify-status">尚未运行。校核基于余弦三次方定律 E=I·cosα/r²，与单测同源（单灯误差 &lt;5%）。</p>
        </div>
        <div id="verify-summary"></div>
      </div>
      <div style="flex:1;display:flex;flex-direction:column;min-width:0;">
        <div id="verify-viewport" style="flex:1;position:relative;"></div>
        <div class="scroll-table" id="verify-table" style="height:38%;border-top:1px solid var(--border);"></div>
      </div>
    </div>
  `;

  const handle = mountViewport(root.querySelector('#verify-viewport') as HTMLElement);
  handle.studio.setView('street');

  const run = (): void => {
    const status = root.querySelector('#verify-status') as HTMLElement;
    status.textContent = '计算中…';
    // 异步让出主线程，使提示先渲染
    setTimeout(() => {
      appState.mutate((s) => {
        s.limits.windowEvLux = Number((root.querySelector('#lim-ev') as HTMLInputElement).value);
        s.limits.glareTiPct = Number((root.querySelector('#lim-ti') as HTMLInputElement).value);
        s.limits.ulrPct = Number((root.querySelector('#lim-ulr') as HTMLInputElement).value);
      });
      const report: VerificationReport = runVerification(appState.scheme!);
      appState.setReport(report);
      handle.studio.applyWindowResults(report.windows);
      renderSummary(root, report);
      renderTable(root, report);
      status.textContent = `校核完成，耗时 ${report.computeMs.toFixed(0)} ms，${report.windowCount} 扇窗，超标 ${report.exceedCount} 扇。`;
      toast(`校核完成：超标 ${report.exceedCount}/${report.windowCount} 扇窗`);
    }, 30);
  };
  root.querySelector('#run-verify')!.addEventListener('click', run);

  if (appState.report) {
    renderSummary(root, appState.report);
    renderTable(root, appState.report);
    handle.studio.applyWindowResults(appState.report.windows);
    (root.querySelector('#verify-status') as HTMLElement).textContent = `上次校核耗时 ${appState.report.computeMs.toFixed(0)} ms。`;
  }
}

function renderSummary(root: HTMLElement, r: VerificationReport): void {
  const s = r.spill;
  const tiMax = Math.max(...r.observers.map((o) => o.tiPct));
  const cls = (bad: boolean): string => (bad ? 'danger' : 'ok');
  const host = root.querySelector('#verify-summary') as HTMLElement;
  host.innerHTML = `
    <div class="panel-section">
      <h3>窗户垂直照度</h3>
      <div class="metric-grid">
        <div class="metric ${cls(r.exceedCount > 0)}"><div class="value">${r.exceedCount}/${r.windowCount}</div><div class="label">超标窗 / 总窗</div></div>
        <div class="metric"><div class="value">${r.limits.windowEvLux}</div><div class="label">Ev 限值 lx</div></div>
      </div>
    </div>
    <div class="panel-section">
      <h3>溢散光（能量平衡 + 上射积分双口径）</h3>
      <div class="metric-grid">
        <div class="metric ${cls(s.ulrPct > r.limits.ulrPct)}"><div class="value">${s.ulrPct.toFixed(1)}%</div><div class="label">上射光通比 ULR</div></div>
        <div class="metric warn"><div class="value">${s.skyRatioPct.toFixed(1)}%</div><div class="label">逃逸天空</div></div>
        <div class="metric"><div class="value">${s.otherRatioPct.toFixed(1)}%</div><div class="label">打到对面楼</div></div>
        <div class="metric"><div class="value">${s.targetRatioPct.toFixed(1)}%</div><div class="label">命中目标立面</div></div>
        <div class="metric"><div class="value">${s.groundRatioPct.toFixed(1)}%</div><div class="label">落到地面</div></div>
      </div>
      <p class="hint">总通量 ${s.totalFluxLm.toFixed(0)} lm；各去向合计 ${(s.targetRatioPct + s.otherRatioPct + s.groundRatioPct + s.skyRatioPct).toFixed(1)}%（守恒校验）。</p>
    </div>
    <div class="panel-section">
      <h3>眩光阈值增量 TI</h3>
      <div class="metric-grid">
        ${r.observers
          .map(
            (o) => `<div class="metric ${cls(o.tiPct > r.limits.glareTiPct)}">
              <div class="value">${o.tiPct.toFixed(1)}%</div><div class="label">${o.id}</div></div>`,
          )
          .join('')}
      </div>
      <p class="hint">适应亮度按 0.4 cd/m²，CIE 140 简化式；TI 限值 ${r.limits.glareTiPct}%。</p>
    </div>
  `;
}

function renderTable(root: HTMLElement, r: VerificationReport): void {
  const host = root.querySelector('#verify-table') as HTMLElement;
  const rows = [...r.windows].sort((a, b) => b.evLux - a.evLux);
  host.innerHTML = `
    <table>
      <thead><tr><th>窗户</th><th>建筑</th><th>立面</th><th class="num">垂直照度 lx</th><th>状态</th><th>主要贡献灯具</th></tr></thead>
      <tbody>
        ${rows
          .map(
            (w) => `<tr class="${w.exceed ? 'exceed' : ''}">
            <td>${w.windowId}</td><td>${w.buildingId}</td><td>${w.facadeIndex + 1}</td>
            <td class="num">${w.evLux.toFixed(2)}</td>
            <td>${w.exceed ? '🔴 超限' : '🟢 合格'}</td>
            <td>${w.topContributor ?? '—'}</td></tr>`,
          )
          .join('')}
      </tbody>
    </table>
  `;
}
