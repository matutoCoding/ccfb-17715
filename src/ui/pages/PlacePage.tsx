import { useMemo, useState } from 'react';
import type { PageContext } from '../types';
import { Viewport } from '../Viewport';
import { Section, Slider, NumField, Chip, Toggle } from '../widgets';
import { autoLayout, AUTO_PRESETS, type AutoMode, type AutoParams } from '../../core/autolayout';
import { aimToward } from '../../core/luminaire';
import { add, mul, norm, sub, dot, len, type V3 } from '../../core/math';
import { uid } from '../../core/design';
import { buildWalls } from '../../core/geometry';
import type { CameraView } from '../../core/design';

/**
 * 3D placement: click a wall to choose it, auto-lay out onto it, then click the
 * fixtures and drag to re-aim. Every change updates the analysis immediately,
 * so the window illuminance panel on the right is the live consequence.
 */
export function PlacePage(ctx: PageContext) {
  const { state, dispatch, scheme, types, env, baked, groupOrder, analysis, view } = ctx;
  const p = state.project;
  const [mode, setMode] = useState<AutoMode>('up-flood');
  const [params, setParams] = useState<AutoParams>({
    mode: 'up-flood',
    typeId: 'flood-36x18-48w',
    spacing: 7,
    mountHeight: 0.35,
    offset: 4,
    aimFraction: 0.75,
    buildingIds: null,
    span: 1.2,
    minWallHeight: 0,
    nonResidentialOnly: true,
    podiumFloors: 0,
    corniceStandoff: 0,
    group: 'A',
    dim: 1,
  });
  const [selWall, setSelWall] = useState<string | null>(null);
  const [localAim, setLocalAim] = useState<Record<string, [number, number, number]>>({});

  const sel = scheme.fixtures.find((f) => f.id === state.selectedFixtureId) ?? null;

  // Keep the user's camera. A dense street makes automatic framing unreliable
  // (the stand-off point is often inside the neighbouring block), so selecting a
  // wall highlights it in place and the user orbits as they like.
  const camView: CameraView = view;

  const layOut = () => {
    if (!selWall) return;
    const [bid] = selWall.split('#');
    const r = autoLayout([bid], p.buildings, types, { ...params, mode });
    dispatch({ type: 'addFixtures', fixtures: r.fixtures });
    dispatch({ type: 'status', text: `已在 ${bid} 布置 ${r.fixtures.length} 盏灯` });
  };

  const aimChange = (id: string, aim: [number, number, number]) => {
    setLocalAim((m) => ({ ...m, [id]: aim }));
    dispatch({ type: 'updateFixture', id, patch: { aim } });
  };

  return (
    <div style={{ display: 'flex', width: '100%', minHeight: 0 }}>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <div style={{ padding: '6px 12px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 8, background: 'var(--bg-2)', flexShrink: 0 }}>
          <span style={{ fontSize: 11, letterSpacing: '0.08em', color: 'var(--fg-2)', textTransform: 'uppercase', fontWeight: 600 }}>三维布灯</span>
          <Chip tone={selWall ? 'info' : 'neutral'}>{selWall ? `立面 ${selWall}` : '点击立面选择'}</Chip>
          <div style={{ flex: 1 }} />
          <span className="small dim">左键点灯选中 · 按住拖动改瞄准 · 拖空白旋转</span>
        </div>
        <div style={{ flex: 1, minHeight: 0 }}>
          <Viewport
            project={p}
            scheme={scheme}
            types={types}
            env={env}
            baked={baked}
            groupOrder={groupOrder}
            playing={state.playing}
            checkMode={false}
            windowCompliance={new Map()}
            selectedWall={selWall}
            selectedFixtureId={state.selectedFixtureId}
            view={camView}
            onPickFixture={(id) => dispatch({ type: 'select', fixtureId: id })}
            onPickWall={(k) => setSelWall(k)}
            editableFixture={sel ? { id: sel.id, position: sel.position, aim: sel.aim } : null}
            onAimChange={aimChange}
          />
        </div>
      </div>

      <aside style={{ width: 330, flexShrink: 0, borderLeft: '1px solid var(--line)', background: 'var(--bg-2)', overflow: 'auto', minHeight: 0 }}>
        <Section title="布到选中立面">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5, marginBottom: 8 }}>
            {(Object.keys(AUTO_PRESETS) as AutoMode[]).map((m) => (
              <button key={m} className={mode === m ? 'on' : ''} style={{ fontSize: 11, padding: '5px 3px' }} onClick={() => { setMode(m); setParams((q) => ({ ...q, ...AUTO_PRESETS[m].defaults })); }}>
                {AUTO_PRESETS[m].label}
              </button>
            ))}
          </div>
          <select value={params.typeId} onChange={(e) => setParams({ ...params, typeId: e.target.value })} style={{ marginBottom: 8 }}>
            {Array.from(types.values()).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <NumField label="间距" value={params.spacing} step={0.5} unit="m" onChange={(v) => setParams({ ...params, spacing: v })} />
          <NumField label="安装高度" value={params.mountHeight} step={0.1} unit="m" onChange={(v) => setParams({ ...params, mountHeight: v })} />
          <NumField label="离墙" value={params.offset} step={0.1} unit="m" onChange={(v) => setParams({ ...params, offset: v })} />
          <button className="primary" style={{ width: '100%', marginTop: 6 }} disabled={!selWall} onClick={layOut}>
            {selWall ? '布到该立面' : '先点选一个立面'}
          </button>
        </Section>

        {sel && (
          <Section title="选中灯具">
            <div className="mono small dim" style={{ marginBottom: 6 }}>
              位置 {sel.position.map((v) => v.toFixed(2)).join(', ')}
            </div>
            <div className="mono small dim" style={{ marginBottom: 8 }}>
              瞄准 {sel.aim.map((v) => v.toFixed(2)).join(', ')}
            </div>
            <Slider label="亮度" value={sel.dim} min={0} max={1} step={0.01} format={(v) => (v * 100).toFixed(0) + '%'} onChange={(v) => dispatch({ type: 'updateFixture', id: sel.id, patch: { dim: v } })} />
            <div className="row gap6" style={{ marginTop: 4 }}>
              <span className="small" style={{ color: 'var(--fg-2)' }}>灯组</span>
              <input value={sel.group} onChange={(e) => dispatch({ type: 'updateFixture', id: sel.id, patch: { group: e.target.value } })} style={{ flex: 1 }} />
            </div>
            <div className="row gap6" style={{ marginTop: 8 }}>
              <button style={{ flex: 1 }} onClick={() => dispatch({ type: 'updateFixture', id: sel.id, patch: { aim: norm([-0.2, 1, 0]) } })}>瞄向上</button>
              <button style={{ flex: 1 }} onClick={() => dispatch({ type: 'updateFixture', id: sel.id, patch: { aim: norm([-0.2, -1, 0]) } })}>瞄向下</button>
            </div>
            <button className="danger" style={{ width: '100%', marginTop: 6 }} onClick={() => dispatch({ type: 'removeFixtures', ids: [sel.id] })}>删除</button>
            <div className="small dim" style={{ marginTop: 8, lineHeight: 1.6 }}>
              在视口中按住这盏灯并拖动，可实时改变瞄准方向；窗面照度随之变化。
            </div>
          </Section>
        )}

        <Section title="窗面影响（实时）">
          {selWall ? (
            <div className="small" style={{ lineHeight: 1.8 }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span className="dim">本方案超限窗</span>
                <span className="mono" style={{ color: analysis.summary.windowExceedCount ? 'var(--red)' : 'var(--green)' }}>{analysis.summary.windowExceedCount} 扇</span>
              </div>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span className="dim">最不利窗照度</span>
                <span className="mono" style={{ color: analysis.summary.worstWindowEv > 5 ? 'var(--red)' : 'var(--green)' }}>{analysis.summary.worstWindowEv.toFixed(1)} lx</span>
              </div>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span className="dim">平均立面亮度</span>
                <span className="mono">{analysis.summary.avgLuminance.toFixed(2)} cd/m²</span>
              </div>
            </div>
          ) : (
            <div className="small dim">选中一个立面后显示该栋的窗面影响。</div>
          )}
        </Section>
      </aside>
    </div>
  );
}
