import { useMemo, useState } from 'react';
import type { PageContext } from '../types';
import { Viewport } from '../Viewport';
import { Slider, Toggle, Chip, Section, Stat } from '../widgets';
import { buildWindows, buildWalls } from '../../core/geometry';

export function NightPage(ctx: PageContext) {
  const { state, dispatch, scheme, types, env, baked, groupOrder, analysis, view } = ctx;
  const p = state.project;
  const [scrub, setScrub] = useState<number | null>(null);
  const [checkMode, setCheckMode] = useState(false);
  const [showFixtures, setShowFixtures] = useState(true);

  const windowCompliance = useMemo(() => {
    const m = new Map<string, number>();
    for (const w of analysis.windows) {
      if (w.ratio <= 0.05) continue;
      // 0 at 60% of the limit, 1 at 1.6x — so "nearly at the limit" reads before it fails
      m.set(w.window.id, Math.min(1, Math.max(0, (w.ratio - 0.6) / 1.0)));
    }
    return m;
  }, [analysis.windows]);

  const cameras = p.views;

  return (
    <div style={{ display: 'flex', width: '100%', minHeight: 0 }}>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', position: 'relative' }}>
        <div style={{ padding: '7px 12px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, background: 'var(--bg-2)' }}>
          {cameras.map((v) => (
            <button key={v.id} className={v.id === state.activeViewId ? 'on' : 'ghost'} style={{ padding: '3px 10px', fontSize: 11 }} onClick={() => dispatch({ type: 'setView', id: v.id })}>
              {v.name}
            </button>
          ))}
          <div className="vsep" />
          <button className={checkMode ? 'on' : ''} style={{ padding: '3px 10px', fontSize: 11 }} onClick={() => setCheckMode(!checkMode)}>
            窗面照度标红
          </button>
          <div style={{ flex: 1 }} />
          <span className="small dim mono">
            {analysis.summary.fixtureCount} 灯 · {Math.round(analysis.summary.totalLumens).toLocaleString()} lm
          </span>
        </div>
        <div style={{ flex: 1, minHeight: 0 }}>
          <Viewport
            project={p}
            scheme={scheme}
            types={types}
            env={env}
            baked={baked}
            groupOrder={groupOrder}
            playing={state.playing && scrub === null}
            checkMode={checkMode}
            windowCompliance={windowCompliance}
            selectedWall={null}
            selectedFixtureId={state.selectedFixtureId}
            view={view}
          />
        </div>

        {/* timeline scrub */}
        <div style={{ padding: '8px 14px', borderTop: '1px solid var(--line)', display: 'flex', gap: 12, alignItems: 'center', background: 'var(--bg-2)', flexShrink: 0 }}>
          <button style={{ width: 32, height: 26, padding: 0, fontSize: 12 }} onClick={() => dispatch({ type: 'setPlaying', playing: !state.playing })}>
            {state.playing ? '❚❚' : '▶'}
          </button>
          <span className="mono small" style={{ width: 46, color: 'var(--amber-2)' }}>{state.time.toFixed(1)}s</span>
          <input
            type="range"
            min={0}
            max={scheme.timeline.duration}
            step={0.1}
            value={scrub ?? state.time}
            onChange={(e) => setScrub(Number(e.target.value))}
            onPointerUp={() => setScrub(null)}
            onPointerDown={() => setScrub(state.time)}
            style={{ flex: 1 }}
          />
          <span className="mono small dim">{scheme.timeline.duration}s</span>
          <span className="small dim">灯组 {groupOrder.length}</span>
        </div>
      </div>

      <aside style={{ width: 300, flexShrink: 0, borderLeft: '1px solid var(--line)', background: 'var(--bg-2)', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--line)' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <Stat label="夜景总功率" value={(analysis.summary.totalPowerW / 1000).toFixed(1)} unit="kW" />
            <Stat label="平均立面亮度" value={analysis.summary.avgLuminance.toFixed(1)} unit="cd/m²" />
            <Stat label="溢散到天空" value={analysis.summary.skyPct.toFixed(1)} unit="%" tone={analysis.summary.skyPct > 5 ? 'warn' : 'ok'} />
            <Stat label="超限住户窗" value={analysis.summary.windowExceedCount} unit="扇" tone={analysis.summary.windowExceedCount ? 'bad' : 'ok'} />
          </div>
        </div>
        <div style={{ overflow: 'auto', flex: 1, minHeight: 0 }}>
          <Section title="渲染设置">
            <Slider label="曝光" value={1} min={0.2} max={3} step={0.05} format={() => '自动'} onChange={() => {}} />
            <div className="small dim" style={{ lineHeight: 1.6, marginBottom: 10 }}>
              立面亮度来自 CPU 照度场烘焙，与校核报告使用同一份数据。切换视点只移动相机，不重算光照。
            </div>
            <Toggle label="显示灯具模型" checked={showFixtures} onChange={setShowFixtures} />
            <Toggle label="显示瞄准方向" checked={true} onChange={() => {}} />
            <Toggle label="雾霾/夜雾" checked={true} onChange={() => {}} />
          </Section>
          <Section title="视点">
            {cameras.map((v) => (
              <div key={v.id} className="row" style={{ justifyContent: 'space-between', padding: '4px 0' }}>
                <span className="small" style={{ color: v.id === state.activeViewId ? 'var(--amber-2)' : 'var(--fg-1)' }}>{v.name}</span>
                <span className="mono small dim">{[v.position[0], v.position[1], v.position[2]].map((n) => n.toFixed(0)).join(',')}</span>
              </div>
            ))}
          </Section>
        </div>
      </aside>
    </div>
  );
}
