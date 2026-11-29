// 方案对比页：从 IndexedDB 选两个方案，并排对比效果指标，差异着色
import { appState, toast } from '../appState';
import { schemeStore } from '../../storage/schemeStore';
import { runVerification } from '../../core/lighting';
import type { Scheme, VerificationReport } from '../../core/types';

interface Compared {
  scheme: Scheme;
  report: VerificationReport;
}

export async function renderComparePage(root: HTMLElement): Promise<void> {
  const saved = await schemeStore.list();
  const all: Scheme[] = appState.scheme && !saved.some((s) => s.id === appState.scheme!.id) ? [appState.scheme, ...saved] : saved;

  if (all.length < 2) {
    root.innerHTML = `
      <div class="empty" style="margin:auto;max-width:460px;">
        <h3 style="color:var(--text);">需要至少两个方案才能对比</h3>
        <p>当前只有「${all[0]?.name ?? '无方案'}」。可基于当前方案复制一个变体，调整布灯/调光后再回来对比。</p>
        <button class="btn primary" id="cmp-clone">复制当前方案为对比方案</button>
      </div>`;
    root.querySelector('#cmp-clone')!.addEventListener('click', async () => {
      if (!appState.scheme) return;
      const copy = structuredClone(appState.scheme);
      copy.id = `scheme-${Date.now()}`;
      copy.name = `${appState.scheme.name} · 对比副本`;
      copy.updatedAt = Date.now();
      await schemeStore.put(copy);
      toast('已创建对比副本，可在其它页面调整后回到此处对比');
      void renderComparePage(root);
    });
    return;
  }

  root.innerHTML = `
    <div style="width:100%;height:100%;overflow:auto;padding:16px;">
      <div class="toolbar">
        <div class="field" style="margin:0;min-width:260px;">
          <label>方案 A</label>
          <select id="cmp-a">${all.map((s, i) => `<option value="${s.id}" ${i === 0 ? 'selected' : ''}>${s.name}</option>`).join('')}</select>
        </div>
        <div class="field" style="margin:0;min-width:260px;">
          <label>方案 B</label>
          <select id="cmp-b">${all.map((s, i) => `<option value="${s.id}" ${i === Math.min(1, all.length - 1) ? 'selected' : ''}>${s.name}</option>`).join('')}</select>
        </div>
        <button class="btn primary" id="cmp-run">对比校核</button>
        <button class="btn" id="cmp-clone2">再复制一个方案</button>
      </div>
      <div id="cmp-result"></div>
    </div>
  `;

  const run = (): void => {
    const idA = (root.querySelector('#cmp-a') as HTMLSelectElement).value;
    const idB = (root.querySelector('#cmp-b') as HTMLSelectElement).value;
    const sa = all.find((s) => s.id === idA);
    const sb = all.find((s) => s.id === idB);
    if (!sa || !sb) {
      toast('请选择两个方案');
      return;
    }
    const compared: Compared[] = [
      { scheme: sa, report: runVerification(sa) },
      { scheme: sb, report: runVerification(sb) },
    ];
    renderResult(root, compared);
  };
  root.querySelector('#cmp-run')!.addEventListener('click', run);
  root.querySelector('#cmp-clone2')!.addEventListener('click', async () => {
    if (!appState.scheme) return;
    const copy = structuredClone(appState.scheme);
    copy.id = `scheme-${Date.now()}`;
    copy.name = `${appState.scheme.name} · 副本`;
    copy.updatedAt = Date.now();
    await schemeStore.put(copy);
    toast('已复制新方案');
    void renderComparePage(root);
  });
  run();
}

function metricRow(label: string, va: number, vb: number, unit: string, lowerBetter: boolean): string {
  const diff = vb - va;
  const better = lowerBetter ? diff < 0 : diff > 0;
  const cls = Math.abs(diff) < 1e-9 ? '' : better ? 'diff-better' : 'diff-worse';
  const arrow = Math.abs(diff) < 1e-9 ? '＝' : diff > 0 ? '▲' : '▼';
  return `<tr>
    <td>${label}</td>
    <td class="num">${va.toFixed(1)}${unit}</td>
    <td class="num">${vb.toFixed(1)}${unit}</td>
    <td class="num ${cls}">${arrow} ${Math.abs(diff).toFixed(1)}${unit}</td>
  </tr>`;
}

function renderResult(root: HTMLElement, c: Compared[]): void {
  const [A, B] = c;
  const host = root.querySelector('#cmp-result') as HTMLElement;
  const avgEv = (r: VerificationReport): number => (r.windows.length ? r.windows.reduce((s, w) => s + w.evLux, 0) / r.windows.length : 0);
  const maxEv = (r: VerificationReport): number => Math.max(0, ...r.windows.map((w) => w.evLux));
  host.innerHTML = `
    <div class="compare-grid">
      ${c
        .map(
          (x) => `
        <div class="compare-card">
          <h3>${x.scheme.name}</h3>
          <p class="hint">${x.scheme.block.buildings.length} 栋楼 · ${x.scheme.placements.length} 组灯具 · ${x.scheme.fixtures.reduce((s, f) => s + f.powerW, 0)} W</p>
          <div class="metric-grid">
            <div class="metric ${x.report.exceedCount > 0 ? 'danger' : 'ok'}"><div class="value">${x.report.exceedCount}</div><div class="label">超标窗户</div></div>
            <div class="metric ${x.report.spill.ulrPct > x.scheme.limits.ulrPct ? 'danger' : 'ok'}"><div class="value">${x.report.spill.ulrPct.toFixed(1)}%</div><div class="label">ULR 上射</div></div>
            <div class="metric"><div class="value">${x.report.spill.skyRatioPct.toFixed(1)}%</div><div class="label">逃逸天空</div></div>
            <div class="metric"><div class="value">${x.report.spill.otherRatioPct.toFixed(1)}%</div><div class="label">溢散邻楼</div></div>
          </div>
        </div>`,
        )
        .join('')}
    </div>
    <div class="compare-card">
      <h3>指标对照（B 相对 A，绿优红劣）</h3>
      <table>
        <thead><tr><th>指标</th><th class="num">方案 A</th><th class="num">方案 B</th><th class="num">差异</th></tr></thead>
        <tbody>
          ${metricRow('超标窗户数', A.report.exceedCount, B.report.exceedCount, '', true)}
          ${metricRow('平均窗户 Ev', avgEv(A.report), avgEv(B.report), ' lx', true)}
          ${metricRow('最大窗户 Ev', maxEv(A.report), maxEv(B.report), ' lx', true)}
          ${metricRow('上射光通比 ULR', A.report.spill.ulrPct, B.report.spill.ulrPct, '%', true)}
          ${metricRow('逃逸天空比例', A.report.spill.skyRatioPct, B.report.spill.skyRatioPct, '%', true)}
          ${metricRow('溢散邻楼比例', A.report.spill.otherRatioPct, B.report.spill.otherRatioPct, '%', true)}
          ${metricRow('命中目标比例', A.report.spill.targetRatioPct, B.report.spill.targetRatioPct, '%', false)}
          ${metricRow('最大眩光 TI', Math.max(...A.report.observers.map((o) => o.tiPct)), Math.max(...B.report.observers.map((o) => o.tiPct)), '%', true)}
          ${metricRow('总装灯功率', A.scheme.fixtures.reduce((s, f) => s + f.powerW, 0), B.scheme.fixtures.reduce((s, f) => s + f.powerW, 0), ' W', true)}
        </tbody>
      </table>
    </div>
  `;
}
