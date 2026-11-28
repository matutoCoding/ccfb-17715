// 页面5: 光污染校核 —— 住户窗垂直照度 / 溢散光 / 眩光 / 精度自测 / 报告导出
import { App, Page, CheckReport } from '../app';
import { h, row, button, numberInput, checkbox } from '../ui/dom';
import { runAccuracyTest } from '../core/verify';
import { fmt } from '../core/util';

function pct(v: number): string {
  return (v * 100).toFixed(1) + '%';
}

export function createCheckPage(app: App): Page {
  const el = h('div');
  let report: CheckReport | null = null;
  let showAll = false;
  let accuracyText = '尚未运行';

  const exportCsv = () => {
    if (!report) return;
    const L: string[] = [];
    L.push('﻿楼体泛光照明光污染校核报告');
    L.push(`方案,${app.scheme.name}`);
    L.push(`住户窗垂直照度限值(lx),${app.scheme.windowEvLimit}`);
    L.push('');
    L.push('楼栋,窗户,垂直照度(lx),判定');
    for (const w of report.windows) {
      L.push(`${w.building},${w.id},${w.ev.toFixed(2)},${w.over ? '超限' : '合格'}`);
    }
    L.push('');
    L.push('溢散光分析');
    L.push(`射向天空,${pct(report.spill.sky)}`);
    L.push(`射向非目标楼,${pct(report.spill.other)}`);
    L.push(`射向地面,${pct(report.spill.ground)}`);
    L.push(`有效(目标楼),${pct(report.spill.target)}`);
    L.push('');
    L.push('眩光(简化TI)');
    report.ti.forEach((t, i) => L.push(`视点${i + 1},${t.toFixed(1)}%`));
    const blob = new Blob([L.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `光污染校核_${app.scheme.name}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const render = () => {
    el.innerHTML = '';
    el.append(h('h3', {}, '光污染校核'));

    el.append(numberInput('住户窗垂直照度限值 lx', app.scheme.windowEvLimit, (v) => {
      app.scheme.windowEvLimit = Math.max(0.5, v);
      app.schedulePersist();
      runCheck();
    }, 0.5));
    el.append(h('div', { class: 'hint' },
      '参考: CIE 150 / GB 环境照明分区 E2 居住区熄灯前 5lx, 熄灯后 1lx; E3 为 10/2lx。'));

    el.append(row(
      button('运行校核', () => runCheck()),
      button('清除标红', () => { report = null; app.flagOverWindows(null); render(); }, 'act ghost'),
      button('导出报告 CSV', () => exportCsv(), 'act ghost'),
    ));

    if (report) {
      el.append(h('div', { class: 'grid2' },
        h('div', { class: 'card' },
          h('div', { class: 'big' + (report.overCount > 0 ? ' bad' : '') }, `${report.overCount}`),
          h('div', { class: 'lbl' }, `超限住户窗 / 共 ${report.windows.length} 扇`)),
        h('div', { class: 'card' },
          h('div', { class: 'big' }, fmt(report.maxEv, 1)),
          h('div', { class: 'lbl' }, '最大窗垂直照度 lx')),
      ));

      // 溢散光
      el.append(h('h4', {}, '溢散光比例'));
      const s = report.spill;
      const bar = (label: string, v: number, color: string) => {
        el.append(h('div', { class: 'hint' }, `${label} ${pct(v)}`));
        el.append(h('div', { class: 'bar' }, h('div', { style: `width:${pct(v)};background:${color}` })));
      };
      bar('射向天空', s.sky, '#7fb4ff');
      bar('溢散到非目标楼', s.other, '#ffb47f');
      bar('落到地面', s.ground, '#8a94a6');
      bar('有效利用(目标楼)', s.target, '#7bd68a');

      // 眩光
      el.append(h('h4', {}, '眩光评价 (简化 TI 阈值增量)'));
      el.append(h('div', { class: 'hint' }, `路面平均亮度 ${fmt(report.roadLum, 2)} cd/m²`));
      report.ti.forEach((t, i) => {
        el.append(h('div', { class: 'hint' },
          `街道视点${i + 1}: TI = ${fmt(t, 1)}% ${t > 15 ? '⚠ 超过15%建议值' : '(≤15% 可接受)'}`));
      });

      // 窗户明细
      el.append(h('h4', {}, `住户窗垂直照度明细`));
      el.append(checkbox('只显示超限', !showAll, (v) => { showAll = !v; render(); }));
      const rows = showAll ? report.windows : report.windows.filter((w) => w.over);
      const table = h('table', { class: 'data' });
      table.append(h('tr', {}, h('th', {}, '楼栋'), h('th', {}, '窗户'), h('th', {}, 'Ev (lx)'), h('th', {}, '判定')));
      for (const w of rows.slice(0, 300)) {
        table.append(h('tr', { class: w.over ? 'over' : 'ok' },
          h('td', {}, w.building), h('td', {}, w.id),
          h('td', {}, fmt(w.ev, 2)), h('td', {}, w.over ? '超限' : '合格')));
      }
      el.append(table);
      if (rows.length > 300) el.append(h('div', { class: 'hint' }, `仅显示前 300 行, 完整数据请导出 CSV (共 ${rows.length} 行)`));
    }

    // 精度自测
    el.append(h('h4', {}, '照度精度自测 (单灯对墙 vs 手算)'));
    el.append(h('div', { class: 'hint' },
      '测试场景: cos³ 配光投光灯距墙 10m, 手算 E=I(γ)·cosθ/d²。'));
    el.append(row(button('运行精度自测', async () => {
      accuracyText = '计算中…';
      render();
      const r = await runAccuracyTest(app.engine, () => app.pauseLoop(), () => app.resumeLoop());
      accuracyText =
        `CPU管线 vs 手算: 最大 ${fmt(r.cpuVsHand.maxErr, 2)}% / 平均 ${fmt(r.cpuVsHand.meanErr, 2)}% (n=${r.cpuVsHand.n})\n` +
        (r.gpuVsHand
          ? `GPU渲染 vs 手算: 最大 ${fmt(r.gpuVsHand.maxErr, 2)}% / 平均 ${fmt(r.gpuVsHand.meanErr, 2)}% (n=${r.gpuVsHand.n})`
          : r.note);
      render();
    }, 'act ghost')));
    el.append(h('pre', { class: 'hint', style: 'white-space:pre-wrap' }, accuracyText));
  };

  const runCheck = () => {
    report = app.computeReport(app.scheme);
    app.flagOverWindows(report);
    render();
  };

  return {
    el,
    activate() {
      app.setViewpoint('far');
      runCheck();
    },
    deactivate() {
      app.flagOverWindows(null);
    },
  };
}
