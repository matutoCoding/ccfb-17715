import { useEffect, useMemo, useState } from 'react';
import type { PageContext } from '../types';
import { Viewport } from '../Viewport';
import { Chip, Stat, Slider } from '../widgets';
import { prepareLights, analyseScheme } from '../../core/analysis';
import { bakeWalls } from '../../render/bake';
import { buildWalls } from '../../core/geometry';
import { targetsFor } from '../../core/compliance';
import type { DesignScheme } from '../../core/design';

/**
 * Side-by-side comparison. Each pane owns its own bake and renderer, so the two
 * schemes can be viewed at the same camera and same timeline instant without
 * interfering. A metric table below makes the trade-off explicit.
 */
export function ComparePage(ctx: PageContext) {
  const { state, dispatch, scheme, types, analysis, view, navigate } = ctx;
  const p = state.project;
  const targets = targetsFor(p.zone, p.curfew);
  const [scrub, setScrub] = useState<number | null>(null);
  const [showB, setShowB] = useState(true);

  const otherSchemes = p.schemes.filter((s) => s.id !== scheme.id);
  const compareId = p.compareSchemeId ?? otherSchemes[0]?.id ?? null;
  const schemeB = p.schemes.find((s) => s.id === compareId) ?? null;

  // ensure the demo actually has two populated schemes
  const bundleB = useMemo(() => {
    if (!schemeB) return null;
    const env = prepareLights(schemeB, types);
    const walls = p.buildings.flatMap((b) => buildWalls(b));
    const { baked, groupOrder } = bakeWalls(walls, env, schemeB.timeline.tracks.map((t) => t.group));
    const an = analyseScheme(p, schemeB, types, targets);
    return { env, baked, groupOrder, analysis: an };
  }, [schemeB, p.buildings, types, p.zone, p.curfew]);

  const setCompare = (id: string) => dispatch({ type: 'patchProject', patch: { compareSchemeId: id } });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', minHeight: 0 }}>
      <div style={{ display: 'flex', gap: 0, flex: 1, minHeight: 0 }}>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', borderRight: '1px solid var(--line-2)' }}>
          <PaneHeader
            label="方案 A"
            scheme={scheme}
            schemes={p.schemes}
            onPick={(id) => dispatch({ type: 'setScheme', scheme: p.schemes.find((s) => s.id === id)! })}
            summary={analysis.summary}
            active
          />
          <div style={{ flex: 1, minHeight: 0 }}>
            <Viewport
              project={p}
              scheme={scheme}
              types={types}
              env={ctx.env}
              baked={ctx.baked}
              groupOrder={ctx.groupOrder}
              playing={state.playing && scrub === null}
              checkMode={false}
              windowCompliance={new Map()}
              selectedWall={null}
              selectedFixtureId={null}
              view={view}
              scrubTime={scrub}
            />
          </div>
        </div>

        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          {!showB && (
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 12, background: 'var(--bg-1)' }}>
              <span className="muted">选择一个方案进行并排对比</span>
              <div className="row gap6">
                {otherSchemes.map((s) => (
                  <button key={s.id} onClick={() => { setShowB(true); setCompare(s.id); }}>{s.name}</button>
                ))}
              </div>
            </div>
          )}
          {showB && schemeB && bundleB && (
            <>
              <PaneHeader
                label="方案 B"
                scheme={schemeB}
                schemes={p.schemes}
                onPick={(id) => setCompare(id)}
                summary={bundleB.analysis.summary}
              />
              <div style={{ flex: 1, minHeight: 0 }}>
                <Viewport
                  project={p}
                  scheme={schemeB}
                  types={types}
                  env={bundleB.env}
                  baked={bundleB.baked}
                  groupOrder={bundleB.groupOrder}
                  playing={state.playing && scrub === null}
                  checkMode={false}
                  windowCompliance={new Map()}
                  selectedWall={null}
                  selectedFixtureId={null}
                  view={view}
                  scrubTime={scrub}
                />
              </div>
            </>
          )}
        </div>
      </div>

      <div style={{ borderTop: '1px solid var(--line)', background: 'var(--bg-2)', padding: '10px 16px', display: 'flex', gap: 14, alignItems: 'center', flexShrink: 0 }}>
        <div className="row gap6">
          {p.views.map((v) => (
            <button key={v.id} className={v.id === state.activeViewId ? 'on' : 'ghost'} style={{ padding: '2px 9px', fontSize: 11 }} onClick={() => dispatch({ type: 'setView', id: v.id })}>{v.name}</button>
          ))}
        </div>
        <div className="vsep" />
        <button style={{ width: 30, height: 24, padding: 0 }} onClick={() => dispatch({ type: 'setPlaying', playing: !state.playing })}>{state.playing ? '❚❚' : '▶'}</button>
        <input type="range" min={0} max={Math.max(scheme.timeline.duration, schemeB?.timeline.duration ?? 24)} step={0.05} value={scrub ?? state.time} onChange={(e) => setScrub(Number(e.target.value))} onPointerUp={() => setScrub(null)} onPointerDown={() => setScrub(state.time)} style={{ flex: 1, maxWidth: 320 }} />
        <span className="mono small dim">同步时间线</span>
        <div style={{ flex: 1 }} />
        <span className="small dim">两视口共用同一相机与时间码</span>
      </div>

      {schemeB && bundleB && (
        <div style={{ background: 'var(--bg-1)', borderTop: '1px solid var(--line)', padding: 16, maxHeight: 260, overflow: 'auto' }}>
          {bundleB.analysis.summary.windowExceedCount === 0 && analysis.summary.windowExceedCount > 0 && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 12, padding: '8px 11px', background: 'rgba(53,201,138,0.08)', border: '1px solid rgba(53,201,138,0.28)', borderRadius: 6 }}>
              <span style={{ color: 'var(--green)', fontSize: 13, lineHeight: 1.35 }}>●</span>
              <div className="small" style={{ lineHeight: 1.6, color: 'var(--fg-1)' }}>
                <b style={{ color: 'var(--green)' }}>方案 B 把 {analysis.summary.windowExceedCount} 扇超限窗降到 0</b>，做法是放弃照亮住宅立面、只做商业界面的截光泛光与檐口勾边。
                代价同样明显：从住宅段望过去立面是暗的，整体观感不如方案 A 强调的整街亮度。
                这是本项目最核心的取舍——业主想要的"整条街都亮"，正是投诉的来源。
              </div>
            </div>
          )}
          <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 10 }}>指标对照</div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr style={{ color: 'var(--fg-3)', fontSize: 10.5, textAlign: 'left' }}>
                <th style={{ padding: '5px 8px', fontWeight: 500, width: '30%' }}>指标</th>
                <th style={{ padding: '5px 8px', fontWeight: 500 }}>{scheme.name}</th>
                <th style={{ padding: '5px 8px', fontWeight: 500 }}>{schemeB.name}</th>
                <th style={{ padding: '5px 8px', fontWeight: 500, width: '22%' }}>更优</th>
              </tr>
            </thead>
            <tbody>
              <CompareRow label="灯具数量" a={analysis.summary.fixtureCount} b={bundleB.analysis.summary.fixtureCount} unit="盏" lowerBetter />
              <CompareRow label="总光通量" a={Math.round(analysis.summary.totalLumens)} b={Math.round(bundleB.analysis.summary.totalLumens)} unit="lm" lowerBetter />
              <CompareRow label="总功率" a={analysis.summary.totalPowerW} b={bundleB.analysis.summary.totalPowerW} unit="W" lowerBetter />
              <CompareRow label="超限住户窗" a={analysis.summary.windowExceedCount} b={bundleB.analysis.summary.windowExceedCount} unit="扇" lowerBetter />
              <CompareRow label="最不利窗照度" a={+analysis.summary.worstWindowEv.toFixed(2)} b={+bundleB.analysis.summary.worstWindowEv.toFixed(2)} unit="lx" lowerBetter limit={targets.windowEv} />
              <CompareRow label="上射天空比" a={+analysis.summary.skyPct.toFixed(2)} b={+bundleB.analysis.summary.skyPct.toFixed(2)} unit="%" lowerBetter />
              <CompareRow label="对面楼溢散" a={+analysis.summary.otherFacadePct.toFixed(2)} b={+bundleB.analysis.summary.otherFacadePct.toFixed(2)} unit="%" lowerBetter limit={targets.spillSideLimit} />
              <CompareRow label="眩光 GR" a={+analysis.summary.glareGr.toFixed(1)} b={+bundleB.analysis.summary.glareGr.toFixed(1)} unit="" lowerBetter limit={targets.glareLimit} />
              <CompareRow label="平均立面亮度" a={+analysis.summary.avgLuminance.toFixed(1)} b={+bundleB.analysis.summary.avgLuminance.toFixed(1)} unit="cd/m²" />
              <CompareRow label="立面均匀度 U0" a={+analysis.summary.avgUniformity.toFixed(2)} b={+bundleB.analysis.summary.avgUniformity.toFixed(2)} unit="" />
              <tr style={{ borderTop: '1px solid var(--line)' }}>
                <td style={{ padding: '6px 8px' }}>合规判定</td>
                <td style={{ padding: '6px 8px' }}><Chip tone={analysis.summary.pass ? 'ok' : 'bad'}>{analysis.summary.pass ? '达标' : `${analysis.summary.violations.length} 项超限`}</Chip></td>
                <td style={{ padding: '6px 8px' }}><Chip tone={bundleB.analysis.summary.pass ? 'ok' : 'bad'}>{bundleB.analysis.summary.pass ? '达标' : `${bundleB.analysis.summary.violations.length} 项超限`}</Chip></td>
                <td style={{ padding: '6px 8px' }} className="dim small">
                  {analysis.summary.pass === bundleB.analysis.summary.pass ? '相同' : analysis.summary.pass ? scheme.name : schemeB.name}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function PaneHeader({ label, scheme, schemes, onPick, summary, active }: { label: string; scheme: DesignScheme; schemes: DesignScheme[]; onPick: (id: string) => void; summary: import('../../core/analysis').SchemeAnalysis['summary']; active?: boolean }) {
  return (
    <div style={{ padding: '7px 12px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 10, background: 'var(--bg-2)' }}>
      <span style={{ fontSize: 10.5, color: 'var(--fg-3)', letterSpacing: '0.08em', textTransform: 'uppercase', fontWeight: 600 }}>{label}</span>
      <select value={scheme.id} onChange={(e) => onPick(e.target.value)} style={{ width: 'auto', minWidth: 140, padding: '2px 6px', fontSize: 11 }}>
        {schemes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      <div style={{ flex: 1 }} />
      <span className="mono small dim">{summary.fixtureCount} 灯</span>
      <Chip tone={summary.pass ? 'ok' : 'bad'}>{summary.pass ? '达标' : `${summary.violations.length} 超限`}</Chip>
    </div>
  );
}

function CompareRow({ label, a, b, unit, lowerBetter, limit }: { label: string; a: number; b: number; unit: string; lowerBetter?: boolean; limit?: number }) {
  const better = lowerBetter ? (a < b ? 'a' : b < a ? 'b' : null) : a > b ? 'a' : b > a ? 'b' : null;
  const overLimit = limit !== undefined && limit > 0;
  const fmt = (v: number) => (Math.abs(v) >= 1000 ? v.toLocaleString() : v.toString());
  return (
    <tr style={{ borderTop: '1px solid var(--line)' }}>
      <td style={{ padding: '5px 8px', color: 'var(--fg-1)' }}>{label}</td>
      <td className="mono" style={{ padding: '5px 8px', color: better === 'a' ? 'var(--green)' : overLimit && a > limit! ? 'var(--red)' : 'var(--fg-1)', fontWeight: better === 'a' ? 600 : 400 }}>
        {fmt(a)} <span className="dim" style={{ fontSize: 10 }}>{unit}</span>
      </td>
      <td className="mono" style={{ padding: '5px 8px', color: better === 'b' ? 'var(--green)' : overLimit && b > limit! ? 'var(--red)' : 'var(--fg-1)', fontWeight: better === 'b' ? 600 : 400 }}>
        {fmt(b)} <span className="dim" style={{ fontSize: 10 }}>{unit}</span>
      </td>
      <td style={{ padding: '5px 8px' }} className="small dim">
        {better ? (better === 'a' ? '方案 A' : '方案 B') : '持平'}
        {limit !== undefined && limit > 0 && <span> · 限值 {limit}</span>}
      </td>
    </tr>
  );
}
