import { useMemo, useState } from 'react';
import type { PageContext } from '../types';
import { Chip, Stat } from '../widgets';
import { targetsFor, ZONES } from '../../core/compliance';
import { downloadText, windowsToCsv } from '../../store/exportImport';
import { WindowHeatmap } from '../WindowHeatmap';

type Tab = 'summary' | 'windows' | 'spill' | 'glare';

export function ReportPage(ctx: PageContext) {
  const { state, scheme, analysis, types, navigate } = ctx;
  const p = state.project;
  const targets = targetsFor(p.zone, p.curfew);
  const [tab, setTab] = useState<Tab>('summary');
  const [filter, setFilter] = useState<'all' | 'exceed'>('all');

  const buildingName = (id: string) => p.buildings.find((b) => b.id === id)?.name ?? id;
  const windows = filter === 'exceed' ? analysis.windows.filter((w) => w.exceed) : analysis.windows;
  const generatedAt = new Date().toLocaleString('zh-CN');

  const fixturesByType = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of scheme.fixtures) if (f.enabled) m.set(f.typeId, (m.get(f.typeId) ?? 0) + 1);
    return Array.from(m.entries()).sort((a, b) => b[1] - a[1]);
  }, [scheme.fixtures]);

  return (
    <div style={{ display: 'flex', width: '100%', minHeight: 0 }}>
      <div style={{ width: 260, flexShrink: 0, borderRight: '1px solid var(--line)', background: 'var(--bg-2)', overflow: 'auto', padding: 14 }}>
        <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 2 }}>校核报告</div>
        <div className="small dim" style={{ marginBottom: 12 }}>{p.name}</div>
        <div style={{ fontSize: 11, color: 'var(--fg-2)', marginBottom: 4 }}>方案</div>
        <div className="mono small" style={{ marginBottom: 12 }}>{scheme.name}</div>
        <div style={{ fontSize: 11, color: 'var(--fg-2)', marginBottom: 4 }}>生成时间</div>
        <div className="mono small dim" style={{ marginBottom: 14 }}>{generatedAt}</div>

        <div style={{ fontSize: 11, color: 'var(--fg-2)', marginBottom: 5 }}>判定</div>
        <Chip tone={analysis.summary.pass ? 'ok' : 'bad'}>{analysis.summary.pass ? '✓ 满足限值' : `✕ ${analysis.summary.violations.length} 项超限`}</Chip>

        <div className="sep" />
        <div style={{ fontSize: 11, color: 'var(--fg-2)', marginBottom: 6 }}>导出</div>
        <div className="col gap6">
          <button onClick={() => downloadText(windowsToCsv(analysis), `${scheme.name}-窗面照度.csv`, 'text/csv')}>下载逐窗照度 CSV</button>
          <button onClick={() => window.print()}>打印 / 存为 PDF</button>
          <button onClick={() => navigate('compare')}>进入方案对比</button>
        </div>

        <div className="sep" />
        <div className="small dim" style={{ lineHeight: 1.7 }}>
          校核依据 CIE 150:2017 及《城市夜景照明设计规范》。照度由 CPU 光度引擎按 E=I(γ,φ)cosθ/d² 逐点计算，与预览渲染同源。
        </div>
      </div>

      <main style={{ flex: 1, minWidth: 0, overflow: 'auto', background: 'var(--bg-1)' }}>
        <div style={{ display: 'flex', gap: 2, padding: '0 20px', borderBottom: '1px solid var(--line)', background: 'var(--bg-2)', position: 'sticky', top: 0, zIndex: 2 }}>
          {([
            ['summary', '总览'],
            ['windows', '逐窗照度'],
            ['spill', '溢散光'],
            ['glare', '眩光'],
          ] as [Tab, string][]).map(([id, label]) => (
            <button key={id} onClick={() => setTab(id)} style={{ border: 'none', borderBottom: tab === id ? '2px solid var(--amber)' : '2px solid transparent', borderRadius: 0, background: 'transparent', color: tab === id ? 'var(--amber-2)' : 'var(--fg-2)', padding: '10px 14px' }}>
              {label}
            </button>
          ))}
        </div>

        <div style={{ padding: 20 }}>
          {tab === 'summary' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div style={{ background: 'var(--bg-2)', border: '1px solid var(--line)', borderRadius: 9, padding: 16, display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16 }}>
                <Stat label="灯具总数" value={analysis.summary.fixtureCount} unit="盏" sub={`${fixturesByType.length} 种型号`} />
                <Stat label="总光通量" value={Math.round(analysis.summary.totalLumens).toLocaleString()} unit="lm" />
                <Stat label="总功率" value={(analysis.summary.totalPowerW / 1000).toFixed(2)} unit="kW" />
                <Stat label="平均立面亮度" value={analysis.summary.avgLuminance.toFixed(1)} unit="cd/m²" />
                <Stat label="最不利窗照度" value={analysis.summary.worstWindowEv.toFixed(1)} unit="lx" tone={analysis.summary.worstWindowEv > targets.windowEv ? 'bad' : 'ok'} sub={`限 ${targets.windowEv}`} />
                <Stat label="超限窗数" value={analysis.summary.windowExceedCount} unit="扇" tone={analysis.summary.windowExceedCount ? 'bad' : 'ok'} sub={`共 ${analysis.windows.length}`} />
                <Stat label="上射天空" value={analysis.summary.skyPct.toFixed(1)} unit="%" tone={analysis.summary.skyPct > 5 ? 'warn' : 'ok'} />
                <Stat label="眩光 GR" value={analysis.summary.glareGr.toFixed(1)} tone={analysis.summary.glareGr > targets.glareLimit ? 'bad' : 'ok'} />
              </div>

              <Card title="限值符合性一览">
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                  <thead>
                    <tr style={{ color: 'var(--fg-3)', fontSize: 10.5, textAlign: 'left' }}>
                      <th style={th}>校核项</th><th style={th}>计算值</th><th style={th}>限值</th><th style={th}>判定</th><th style={th}>依据</th>
                    </tr>
                  </thead>
                  <tbody>
                    <CheckRow name="住户窗面垂直照度（峰值）" value={`${analysis.summary.maxWindowEv.toFixed(1)} lx`} limit={`≤ ${targets.windowEv} lx`} pass={analysis.summary.maxWindowEv <= targets.windowEv} basis={`CIE 150 · ${p.zone} · ${p.curfew === 'pre' ? '熄灯前' : '熄灯后'}`} />
                    <CheckRow name="住户窗面垂直照度（均值）" value={`${analysis.summary.worstWindowEv.toFixed(1)} lx`} limit={`≤ ${targets.windowEv} lx`} pass={analysis.summary.worstWindowEv <= targets.windowEv} basis="最不利单窗" />
                    <CheckRow name="上射光通比 ULR" value={`${analysis.spill.opticalULR.toFixed(1)}%`} limit={`≤ ${targets.ulr}%`} pass={analysis.spill.opticalULR <= targets.ulr} basis="灯具配光上射分量" />
                    <CheckRow name="溢出至天空（含遮挡）" value={`${analysis.summary.skyPct.toFixed(1)}%`} limit="参考" pass basis="光线追迹实测" />
                    <CheckRow name="对面楼立面溢散" value={`${analysis.summary.otherFacadePct.toFixed(1)}%`} limit={`≤ ${targets.spillSideLimit}%`} pass={analysis.summary.otherFacadePct <= targets.spillSideLimit} basis="项目外建筑受照光通占比" />
                    <CheckRow name="眩光指数 GR" value={analysis.summary.glareGr.toFixed(1)} limit={`≤ ${targets.glareLimit}`} pass={analysis.summary.glareGr <= targets.glareLimit} basis="CIE 112 幕墙泛光" />
                    <CheckRow name="立面平均亮度" value={`${analysis.summary.avgLuminance.toFixed(1)} cd/m²`} limit={`≤ ${targets.facadeLuminance} cd/m²`} pass={analysis.summary.avgLuminance <= targets.facadeLuminance || targets.facadeLuminance === 0} basis="按 L=E·ρ/π" />
                  </tbody>
                </table>
              </Card>

              {analysis.summary.violations.length > 0 && (
                <Card title="需整改事项">
                  {analysis.summary.violations.map((v, i) => (
                    <div key={i} style={{ display: 'flex', gap: 8, padding: '5px 0', borderBottom: '1px solid var(--line)', fontSize: 12 }}>
                      <span style={{ color: 'var(--red)' }}>●</span><span>{v}</span>
                    </div>
                  ))}
                </Card>
              )}

              <Card title="灯具清单">
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5 }}>
                  <thead><tr style={{ color: 'var(--fg-3)', fontSize: 10.5, textAlign: 'left' }}>
                    <th style={th}>型号</th><th style={th}>数量</th><th style={th}>单灯功率</th><th style={th}>总功率</th><th style={th}>光通量</th><th style={th}>色温</th>
                  </tr></thead>
                  <tbody>
                    {fixturesByType.map(([id, n]) => {
                      const t = types.get(id);
                      if (!t) return null;
                      return (
                        <tr key={id} style={{ borderTop: '1px solid var(--line)' }}>
                          <td style={td}>{t.name}</td>
                          <td style={td} className="mono">{n}</td>
                          <td style={td} className="mono">{t.power} W</td>
                          <td style={td} className="mono">{((t.power * n) / 1000).toFixed(2)} kW</td>
                          <td style={td} className="mono">{(n * t.lumens).toLocaleString()} lm</td>
                          <td style={td} className="mono">{Math.round(t.cct)}K</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </Card>
            </div>
          )}

          {tab === 'windows' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="row gap10">
                <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>全部 {analysis.windows.length}</button>
                <button className={filter === 'exceed' ? 'on' : ''} onClick={() => setFilter('exceed')}>仅超限 {analysis.summary.windowExceedCount}</button>
                <div style={{ flex: 1 }} />
                <button onClick={() => downloadText(windowsToCsv(analysis), `${scheme.name}-窗面照度.csv`, 'text/csv')}>导出 CSV</button>
              </div>
              <Card title="窗面分布" subtitle="按建筑立面展开">
                <WindowHeatmap windows={analysis.windows} limit={targets.windowEv} building={p.buildings.find((b) => b.id === analysis.windows[0]?.window.buildingId)} />
              </Card>
              <Card title="逐窗明细" subtitle={`${windows.length} 扇`}>
                <div style={{ maxHeight: 460, overflow: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5 }}>
                    <thead style={{ position: 'sticky', top: 0, background: 'var(--bg-2)' }}>
                      <tr style={{ color: 'var(--fg-3)', fontSize: 10.5, textAlign: 'left' }}>
                        <th style={th}>建筑</th><th style={th}>立面</th><th style={th}>楼层</th><th style={th}>开间</th>
                        <th style={th}>E_avg</th><th style={th}>E_max</th><th style={th}>限值</th><th style={th}>限值比</th><th style={th}>状态</th>
                      </tr>
                    </thead>
                    <tbody>
                      {windows.map((w) => (
                        <tr key={w.window.id} style={{ borderTop: '1px solid var(--line)', background: w.exceed ? 'rgba(255,90,78,0.05)' : undefined }}>
                          <td style={td}>{buildingName(w.window.buildingId)}</td>
                          <td style={td} className="mono">{w.window.wallIndex + 1}</td>
                          <td style={td} className="mono">{w.window.floor + 1}F</td>
                          <td style={td} className="mono">{w.window.bay + 1}</td>
                          <td style={{ ...td }} className="mono"><b style={{ color: w.exceed ? 'var(--red)' : 'var(--fg-1)' }}>{w.evAvg.toFixed(2)}</b></td>
                          <td style={td} className="mono">{w.evMax.toFixed(2)}</td>
                          <td style={td} className="mono dim">{w.limit}</td>
                          <td style={td} className="mono">{(w.ratio * 100).toFixed(0)}%</td>
                          <td style={td}><Chip tone={w.exceed ? 'bad' : 'ok'}>{w.exceed ? '超限' : '合格'}</Chip></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>
          )}

          {tab === 'spill' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <Card title="光通量分配台账">
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                  <thead><tr style={{ color: 'var(--fg-3)', fontSize: 10.5, textAlign: 'left' }}>
                    <th style={th}>去向</th><th style={th}>光通量</th><th style={th}>占比</th><th style={th}>说明</th>
                  </tr></thead>
                  <tbody>
                    <SpillLine name="路面 / 场地" lm={analysis.spill.groundLumens} pct={analysis.spill.groundPct} note="有效利用光" good />
                    <SpillLine name="本项目立面" lm={analysis.spill.ownFacadeLumens} pct={analysis.spill.ownFacadePct} note="有效利用光" good />
                    <SpillLine name="对面楼立面（项目外）" lm={analysis.spill.otherFacadeLumens} pct={analysis.spill.otherFacadePct} note={`限值 ${targets.spillSideLimit}%`} bad={analysis.spill.otherFacadePct > targets.spillSideLimit} />
                    <SpillLine name="屋顶" lm={analysis.spill.roofLumens} pct={analysis.spill.roofPct} note="屋面受照" />
                    <SpillLine name="溢出至天空" lm={analysis.spill.skyLumens} pct={analysis.spill.skyPct} note={`上射光通比 ${analysis.spill.opticalULR.toFixed(1)}%`} bad={analysis.spill.opticalULR > targets.ulr} />
                    <SpillLine name="射入住户窗" lm={analysis.spill.windowLumens} pct={analysis.spill.windowPct} note="落入窗洞口的光" />
                  </tbody>
                  <tfoot>
                    <tr style={{ borderTop: '2px solid var(--line-2)' }}>
                      <td style={{ ...td, fontWeight: 700 }}>合计</td>
                      <td style={{ ...td, fontWeight: 700 }} className="mono">{Math.round(analysis.spill.totalLumens).toLocaleString()} lm</td>
                      <td style={td} colSpan={2} className="dim small">通过 {analysis.spill.rays.toLocaleString()} 条追迹光线统计</td>
                    </tr>
                  </tfoot>
                </table>
              </Card>
            </div>
          )}

          {tab === 'glare' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <Card title="眩光计算">
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 16 }}>
                  <Stat label="眩光指数 GR" value={analysis.glare.gr.toFixed(1)} tone={analysis.glare.gr > targets.glareLimit ? 'bad' : 'ok'} sub={`限 ${targets.glareLimit}`} />
                  <Stat label="遮蔽亮度 Lvl" value={analysis.glare.veiling.toFixed(2)} unit="cd/m²" />
                  <Stat label="立面平均亮度" value={analysis.glare.avgFacadeLuminance.toFixed(1)} unit="cd/m²" />
                </div>
                <div className="small dim" style={{ marginTop: 14, lineHeight: 1.7 }}>
                  GR = 27 + 24·lg(L<sub>vl</sub> / L<sub>ve</sub><sup>0.9</sup>)。观察者位于街道 1.65 m 眼高。GR ≤ 50 为可接受，&gt; 55 为明显眩光。
                </div>
              </Card>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

const th: React.CSSProperties = { padding: '5px 8px', fontWeight: 500 };
const td: React.CSSProperties = { padding: '5px 8px' };

function Card({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div style={{ background: 'var(--bg-2)', border: '1px solid var(--line)', borderRadius: 9, overflow: 'hidden' }}>
      <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--line)' }}>
        <div style={{ fontSize: 12.5, fontWeight: 600 }}>{title}</div>
        {subtitle && <div className="small dim" style={{ marginTop: 1 }}>{subtitle}</div>}
      </div>
      <div style={{ padding: 14 }}>{children}</div>
    </div>
  );
}

function CheckRow({ name, value, limit, pass, basis }: { name: string; value: string; limit: string; pass: boolean; basis: string }) {
  return (
    <tr style={{ borderTop: '1px solid var(--line)' }}>
      <td style={td}>{name}</td>
      <td style={{ ...td, color: pass ? 'var(--fg-1)' : 'var(--red)' }} className="mono">{value}</td>
      <td style={td} className="mono dim">{limit}</td>
      <td style={td}><Chip tone={pass ? 'ok' : 'bad'}>{pass ? '合格' : '超限'}</Chip></td>
      <td style={{ ...td, fontSize: 11 }} className="dim">{basis}</td>
    </tr>
  );
}

function SpillLine({ name, lm, pct, note, good, bad }: { name: string; lm: number; pct: number; note: string; good?: boolean; bad?: boolean }) {
  return (
    <tr style={{ borderTop: '1px solid var(--line)' }}>
      <td style={td}>{name}</td>
      <td style={td} className="mono">{Math.round(lm).toLocaleString()}</td>
      <td style={{ ...td, color: bad ? 'var(--red)' : good ? 'var(--green)' : 'var(--fg-1)' }} className="mono">{pct.toFixed(2)}%</td>
      <td style={{ ...td, fontSize: 11 }} className="dim">{note}</td>
    </tr>
  );
}
