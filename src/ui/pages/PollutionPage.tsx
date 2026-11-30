import { useMemo, useState } from 'react';
import type { PageContext } from '../types';
import { Section, Stat, Chip, Toggle } from '../widgets';
import { buildWindows, buildWalls } from '../../core/geometry';
import { SpillDonut } from '../SpillDonut';
import { WindowHeatmap } from '../WindowHeatmap';
import { targetsFor, ZONES } from '../../core/compliance';

export function PollutionPage(ctx: PageContext) {
  const { state, dispatch, scheme, analysis, types } = ctx;
  const p = state.project;
  const targets = targetsFor(p.zone, p.curfew);
  const [selBuilding, setSelBuilding] = useState<string | null>(null);
  const [curtain, setCurtain] = useState(true);

  const residential = useMemo(
    () => p.buildings.filter((b) => b.residential),
    [p.buildings],
  );

  const byBuilding = useMemo(() => {
    const m = new Map<string, { count: number; exceed: number; maxEv: number; worst: number; avgEv: number }>();
    for (const w of analysis.windows) {
      const cur = m.get(w.window.buildingId) ?? { count: 0, exceed: 0, maxEv: 0, worst: 0, avgEv: 0 };
      cur.count++;
      if (w.exceed) cur.exceed++;
      cur.maxEv = Math.max(cur.maxEv, w.evMax);
      cur.avgEv += w.evAvg;
      cur.worst = Math.max(cur.worst, w.ratio);
      m.set(w.window.buildingId, cur);
    }
    return m;
  }, [analysis.windows]);

  const activeB = selBuilding ?? residential[0]?.id ?? null;
  const windowsForB = useMemo(
    () => analysis.windows.filter((w) => w.window.buildingId === activeB),
    [analysis.windows, activeB],
  );
  const building = p.buildings.find((b) => b.id === activeB);

  const spill = analysis.spill;
  const ulrPass = spill.opticalULR <= targets.ulr;
  const sidePass = spill.otherFacadePct <= targets.spillSideLimit;

  return (
    <div style={{ display: 'flex', width: '100%', minHeight: 0 }}>
      <aside style={{ width: 300, flexShrink: 0, borderRight: '1px solid var(--line)', background: 'var(--bg-2)', overflow: 'auto', minHeight: 0 }}>
        <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--line)' }}>
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <span style={{ fontSize: 11, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--fg-2)', fontWeight: 600 }}>校核结论</span>
            <Chip tone={analysis.summary.pass ? 'ok' : 'bad'}>{analysis.summary.pass ? '全部达标' : `${analysis.summary.violations.length} 项超限`}</Chip>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 11 }}>
            <Stat label="限值" value={targets.windowEv} unit="lx" sub="窗面垂直照度" />
            <Stat label="最不利窗" value={analysis.summary.worstWindowEv.toFixed(1)} unit="lx" tone={analysis.summary.worstWindowEv > targets.windowEv ? 'bad' : 'ok'} sub={`限值 ${targets.windowEv}`} />
            <Stat label="超限窗数" value={analysis.summary.windowExceedCount} unit="扇" tone={analysis.summary.windowExceedCount ? 'bad' : 'ok'} sub={`共 ${analysis.windows.length} 扇`} />
            <Stat label="眩光 GR" value={analysis.summary.glareGr.toFixed(1)} tone={analysis.summary.glareGr > targets.glareLimit ? 'bad' : 'ok'} sub={`限 ${targets.glareLimit}`} />
          </div>
        </div>

        {analysis.summary.violations.length > 0 && (
          <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--line)' }}>
            {analysis.summary.violations.map((v, i) => (
              <div key={i} className="small" style={{ display: 'flex', gap: 6, color: 'var(--red)', lineHeight: 1.5, marginBottom: 4 }}>
                <span>•</span><span>{v}</span>
              </div>
            ))}
          </div>
        )}

        <Section title="限值依据">
          <div className="small" style={{ lineHeight: 1.7, color: 'var(--fg-1)' }}>
            <div style={{ marginBottom: 6 }}>{ZONES[p.zone].label}</div>
            <div className="mono small" style={{ color: 'var(--fg-2)', lineHeight: 1.8 }}>
              窗面垂直照度 E<sub>v</sub> ≤ {targets.windowEv} lx<br />
              上射光通比 ULR ≤ {targets.ulr}%<br />
              对面楼溢散 ≤ {targets.spillSideLimit}%<br />
              眩光指数 GR ≤ {targets.glareLimit}
            </div>
            <div className="dim" style={{ marginTop: 6, fontSize: 10.5 }}>
              依据 CIE 150:2017 环境亮度分区限值，项目当前按 {p.curfew === 'pre' ? '熄灯前' : '熄灯后'} 时段校核。
            </div>
          </div>
        </Section>

        <Section title="住户建筑">
          <div style={{ maxHeight: 280, overflow: 'auto' }}>
            {residential.map((b) => {
              const s = byBuilding.get(b.id);
              return (
                <div
                  key={b.id}
                  onClick={() => setSelBuilding(b.id)}
                  style={{
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '5px 6px', borderRadius: 4, cursor: 'pointer',
                    background: activeB === b.id ? 'rgba(255,180,58,0.09)' : 'transparent',
                  }}
                >
                  <span className="small" style={{ color: activeB === b.id ? 'var(--amber-2)' : 'var(--fg-1)' }}>{b.name}</span>
                  {s ? (
                    <span className="mono small" style={{ color: s.exceed ? 'var(--red)' : 'var(--green)' }}>
                      {s.exceed}/{s.count}
                    </span>
                  ) : (
                    <span className="small dim">—</span>
                  )}
                </div>
              );
            })}
          </div>
        </Section>
      </aside>

      <main style={{ flex: 1, minWidth: 0, overflow: 'auto', background: 'var(--bg-1)' }}>
        <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 18 }}>
            <Card title="溢散光通量分配" subtitle="方案全部光通量去向">
              <div className="row" style={{ gap: 20, alignItems: 'center' }}>
                <SpillDonut spill={spill} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <SpillRow label="路面 / 场地" pct={spill.groundPct} lumens={spill.groundLumens} color="#46c8d8" />
                  <SpillRow label="本项目立面" pct={spill.ownFacadePct} lumens={spill.ownFacadeLumens} color="#ffb43a" />
                  <SpillRow label="对面楼立面" pct={spill.otherFacadePct} lumens={spill.otherFacadeLumens} color="#ff5a4e" warn={!sidePass} />
                  <SpillRow label="打到天空" pct={spill.skyPct} lumens={spill.skyLumens} color="#9b7bff" warn={!ulrPass} />
                  <SpillRow label="屋顶" pct={spill.roofPct} lumens={spill.roofLumens} color="#6b7284" />
                </div>
              </div>
              <div className="row gap14" style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
                <Stat label="上射光通比 ULR" value={spill.opticalULR.toFixed(1)} unit="%" tone={ulrPass ? 'ok' : 'bad'} sub={`限 ${targets.ulr}%`} />
                <Stat label="溢出天空比" value={spill.skyPct.toFixed(1)} unit="%" tone={spill.skyPct > 8 ? 'warn' : 'ok'} sub="含遮挡后实测" />
                <Stat label="落到对面楼" value={spill.otherFacadePct.toFixed(1)} unit="%" tone={sidePass ? 'ok' : 'bad'} sub={`限 ${targets.spillSideLimit}%`} />
                <Stat label="射入窗内" value={spill.windowPct.toFixed(2)} unit="%" sub={`${Math.round(spill.windowLumens).toLocaleString()} lm`} />
              </div>
            </Card>

            <Card title="眩光指数 GR" subtitle="CIE 112 幕墙泛光眩光公式">
              <GlareGauge gr={analysis.glare.gr} limit={targets.glareLimit} veiling={analysis.glare.veiling} avgL={analysis.glare.avgFacadeLuminance} />
            </Card>
          </div>

          <Card
            title={`窗面垂直照度分布 · ${building?.name ?? ''}`}
            subtitle={`${windowsForB.length} 扇窗 · 限值 ${targets.windowEv} lx · 点击窗格查看明细`}
            right={
              <div className="row gap10">
                <Toggle label="窗帘遮挡系数" checked={curtain} onChange={setCurtain} hint="×1.0" />
                <Chip tone="bad">{windowsForB.filter((w) => w.exceed).length} 超限</Chip>
              </div>
            }
          >
            <WindowHeatmap windows={windowsForB} limit={targets.windowEv} building={building} />
          </Card>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 18 }}>
            <Card title="最不利窗（前 12）" subtitle="按平均垂直照度排序">
              <WorstWindowTable windows={analysis.windows.slice(0, 12)} limit={targets.windowEv} buildings={p.buildings} />
            </Card>
            <Card title="溢散光来源分解" subtitle="按灯组统计落到对面楼与天空的光通">
              <SpillByGroup ctx={ctx} />
            </Card>
          </div>
        </div>
      </main>
    </div>
  );
}

function Card({ title, subtitle, right, children }: { title: string; subtitle?: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div style={{ background: 'var(--bg-2)', border: '1px solid var(--line)', borderRadius: 9, overflow: 'hidden' }}>
      <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 10 }}>
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 600 }}>{title}</div>
          {subtitle && <div className="small dim" style={{ marginTop: 1 }}>{subtitle}</div>}
        </div>
        <div style={{ flex: 1 }} />
        {right}
      </div>
      <div style={{ padding: 14 }}>{children}</div>
    </div>
  );
}

function SpillRow({ label, pct, lumens, color, warn }: { label: string; pct: number; lumens: number; color: string; warn?: boolean }) {
  return (
    <div style={{ marginBottom: 7 }}>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 2 }}>
        <span className="small row gap4" style={{ color: warn ? 'var(--red)' : 'var(--fg-1)' }}>
          <span style={{ width: 8, height: 8, borderRadius: 2, background: color, display: 'inline-block' }} />
          {label}
        </span>
        <span className="mono small" style={{ color: warn ? 'var(--red)' : 'var(--fg-1)' }}>
          {pct.toFixed(1)}% <span className="dim">· {Math.round(lumens).toLocaleString()} lm</span>
        </span>
      </div>
      <div style={{ height: 4, background: 'var(--bg-4)', borderRadius: 2, overflow: 'hidden' }}>
        <div style={{ width: `${Math.min(100, pct)}%`, height: '100%', background: color, borderRadius: 2 }} />
      </div>
    </div>
  );
}

function GlareGauge({ gr, limit, veiling, avgL }: { gr: number; limit: number; veiling: number; avgL: number }) {
  const pct = Math.max(0, Math.min(1, (gr - 20) / 60));
  const angle = -110 + pct * 220;
  const color = gr > limit + 5 ? 'var(--red)' : gr > limit ? 'var(--amber)' : 'var(--green)';
  const band = gr <= 35 ? '不可察觉' : gr <= 45 ? '轻微' : gr <= 50 ? '可接受' : gr <= 55 ? '略感不适' : '明显眩光';
  return (
    <div className="row" style={{ gap: 18, alignItems: 'center' }}>
      <svg width={170} height={110} viewBox="0 0 170 110">
        <defs>
          <linearGradient id="gg" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#35c98a" />
            <stop offset="55%" stopColor="#ffb43a" />
            <stop offset="100%" stopColor="#ff5a4e" />
          </linearGradient>
        </defs>
        <path d="M 20 95 A 70 70 0 0 1 150 95" fill="none" stroke="#202634" strokeWidth={11} strokeLinecap="round" />
        <path d="M 20 95 A 70 70 0 0 1 150 95" fill="none" stroke="url(#gg)" strokeWidth={3} strokeLinecap="round" opacity={0.55} />
        {/* needle */}
        <g transform={`rotate(${angle} 85 95)`}>
          <line x1="85" y1="95" x2="85" y2="32" stroke={color} strokeWidth={2.5} strokeLinecap="round" />
        </g>
        <circle cx="85" cy="95" r="4" fill={color} />
        <text x="85" y="76" textAnchor="middle" fontSize={24} fontWeight={700} fill={color} className="mono">{gr.toFixed(1)}</text>
        <text x="85" y="90" textAnchor="middle" fontSize={9} fill="#8892a6">GR · {band}</text>
      </svg>
      <div style={{ flex: 1 }}>
        <Stat label="眩光限值" value={limit} sub="CIE 112 幕墙泛光" />
        <div style={{ height: 8 }} />
        <Stat label="遮蔽亮度 Lvl" value={veiling.toFixed(2)} unit="cd/m²" sub="观察者眼中" />
        <div style={{ height: 8 }} />
        <Stat label="立面平均亮度" value={avgL.toFixed(1)} unit="cd/m²" />
        <div className="small dim" style={{ marginTop: 8, lineHeight: 1.5 }}>
          街道视点 1.65 m 眼高，朝主立面方向计算。
        </div>
      </div>
    </div>
  );
}

function WorstWindowTable({ windows, limit, buildings }: { windows: import('../../core/analysis').WindowResult[]; limit: number; buildings: import('../../core/geometry').Building[] }) {
  const nameOf = (id: string) => buildings.find((b) => b.id === id)?.name ?? id;
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5 }}>
      <thead>
        <tr style={{ color: 'var(--fg-3)', textAlign: 'left', fontSize: 10.5 }}>
          <th style={{ padding: '4px 6px', fontWeight: 500 }}>建筑 / 楼层</th>
          <th style={{ padding: '4px 6px', fontWeight: 500, textAlign: 'right' }}>E<sub>v</sub> av</th>
          <th style={{ padding: '4px 6px', fontWeight: 500, textAlign: 'right' }}>E<sub>v</sub> max</th>
          <th style={{ padding: '4px 6px', fontWeight: 500, textAlign: 'right' }}>限值比</th>
          <th style={{ padding: '4px 6px', fontWeight: 500, textAlign: 'right' }}>状态</th>
        </tr>
      </thead>
      <tbody>
        {windows.map((w) => (
          <tr key={w.window.id} style={{ borderTop: '1px solid var(--line)' }}>
            <td style={{ padding: '4px 6px' }}>{nameOf(w.window.buildingId)} · {w.window.floor + 1}F</td>
            <td className="mono" style={{ padding: '4px 6px', textAlign: 'right', color: w.exceed ? 'var(--red)' : 'var(--fg-1)' }}>{w.evAvg.toFixed(2)}</td>
            <td className="mono" style={{ padding: '4px 6px', textAlign: 'right' }}>{w.evMax.toFixed(2)}</td>
            <td className="mono" style={{ padding: '4px 6px', textAlign: 'right' }}>{(w.ratio * 100).toFixed(0)}%</td>
            <td style={{ padding: '4px 6px', textAlign: 'right' }}>
              <Chip tone={w.exceed ? 'bad' : 'ok'}>{w.exceed ? '超限' : '合格'}</Chip>
            </td>
          </tr>
        ))}
        {windows.length === 0 && (
          <tr><td colSpan={5} className="small dim" style={{ padding: 12 }}>该方案尚未布灯，无窗面照度数据。</td></tr>
        )}
      </tbody>
    </table>
  );
}

function SpillByGroup({ ctx }: { ctx: PageContext }) {
  const { scheme, env, analysis } = ctx;
  const rows = useMemo(() => {
    const groups = new Map<string, { lumens: number; lights: number }>();
    for (const l of env.lights) {
      const g = groups.get(l.group) ?? { lumens: 0, lights: 0 };
      g.lumens += l.lumens;
      g.lights++;
      groups.set(l.group, g);
    }
    const total = env.totalLumens || 1;
    return Array.from(groups.entries())
      .map(([group, g]) => ({ group, ...g, pct: (g.lumens / total) * 100 }))
      .sort((a, b) => b.lumens - a.lumens);
  }, [env]);

  return (
    <div>
      <div className="small dim" style={{ marginBottom: 10, lineHeight: 1.6 }}>
        全方案溢散到对面楼 <b style={{ color: 'var(--red)' }}>{analysis.spill.otherFacadePct.toFixed(1)}%</b>，打到天空 <b style={{ color: 'var(--violet)' }}>{analysis.spill.skyPct.toFixed(1)}%</b>。
        降低上射角与加装遮光格栅可显著减小这两项。
      </div>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5 }}>
        <thead>
          <tr style={{ color: 'var(--fg-3)', textAlign: 'left', fontSize: 10.5 }}>
            <th style={{ padding: '4px 6px', fontWeight: 500 }}>灯组</th>
            <th style={{ padding: '4px 6px', fontWeight: 500, textAlign: 'right' }}>灯具数</th>
            <th style={{ padding: '4px 6px', fontWeight: 500, textAlign: 'right' }}>光通量</th>
            <th style={{ padding: '4px 6px', fontWeight: 500 }}>占比</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.group} style={{ borderTop: '1px solid var(--line)' }}>
              <td style={{ padding: '4px 6px' }}>{r.group}</td>
              <td className="mono" style={{ padding: '4px 6px', textAlign: 'right' }}>{r.lights}</td>
              <td className="mono" style={{ padding: '4px 6px', textAlign: 'right' }}>{Math.round(r.lumens).toLocaleString()}</td>
              <td style={{ padding: '4px 6px' }}>
                <div style={{ height: 4, background: 'var(--bg-4)', borderRadius: 2 }}>
                  <div style={{ width: `${r.pct}%`, height: '100%', background: 'var(--amber)', borderRadius: 2 }} />
                </div>
              </td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={4} className="small dim" style={{ padding: 12 }}>尚未布灯。</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
