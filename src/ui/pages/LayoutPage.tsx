import { useMemo, useState } from 'react';
import type { PageContext } from '../types';
import { Section, NumField, Slider, Chip, Toggle } from '../widgets';
import { AUTO_PRESETS, autoLayout, type AutoMode, type AutoParams } from '../../core/autolayout';
import { buildWalls, buildWindows, wallPoint, type Wall } from '../../core/geometry';
import { aimToward } from '../../core/luminaire';
import { exportSchemeJson } from '../../store/exportImport';
import { uid } from '../../core/design';
import { norm } from '../../core/math';
import { ZoneMap } from '../ZoneMap';

export function LayoutPage(ctx: PageContext) {
  const { state, dispatch, scheme, types, analysis } = ctx;
  const p = state.project;
  const [mode, setMode] = useState<AutoMode>('up-flood');
  const [params, setParams] = useState<AutoParams>(() => ({
    mode: 'up-flood',
    typeId: 'flood-36x18-48w',
    spacing: 6,
    mountHeight: 1.2,
    offset: 0.7,
    aimFraction: 0.62,
    buildingIds: null,
    span: 1.2,
    minWallHeight: 0,
    nonResidentialOnly: false,
    podiumFloors: 0,
    corniceStandoff: 0,
    group: 'A',
    dim: 1,
  }));
  const [selectedB, setSelectedB] = useState<string[] | null>(null);
  const [status, setStatus] = useState('');
  const selFx = scheme.fixtures.find((f) => f.id === state.selectedFixtureId) ?? null;

  const walls = useMemo(() => p.buildings.flatMap((b) => buildWalls(b).filter((w) => b.inScope)), [p.buildings]);
  const wallPreview = useMemo(() => {
    if (!selectedB) return walls.filter((w) => {
      const b = p.buildings.find((x) => x.id === w.buildingId)!;
      const cz = b.footprint.reduce((s, q) => s + q[1], 0) / b.footprint.length;
      const toStreet = cz > 0 ? -1 : 1;
      return w.n[2] * toStreet > 0.5;
    });
    return walls.filter((w) => selectedB.includes(w.buildingId));
  }, [walls, selectedB, p.buildings]);

  const runAuto = (apply: boolean) => {
    const r = autoLayout(selectedB, p.buildings, types, { ...params, mode });
    if (!apply) {
      setStatus(`预览：将生成 ${r.fixtures.length} 盏灯于 ${r.perWall.length} 个立面`);
      return;
    }
    dispatch({ type: 'addFixtures', fixtures: r.fixtures });
    setStatus(`已生成并放置 ${r.fixtures.length} 盏灯（${r.perWall.length} 个立面）`);
  };

  const groups = useMemo(() => {
    const set = new Set(scheme.fixtures.map((f) => f.group));
    for (const t of scheme.timeline.tracks) set.add(t.group);
    return Array.from(set).sort();
  }, [scheme.fixtures, scheme.timeline.tracks]);

  return (
    <div style={{ display: 'flex', width: '100%', minHeight: 0 }}>
      <aside style={{ width: 320, flexShrink: 0, borderRight: '1px solid var(--line)', background: 'var(--bg-2)', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        <div style={{ overflow: 'auto', flex: 1, minHeight: 0 }}>
          <Section title="排布方式">
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginBottom: 8 }}>
              {(Object.keys(AUTO_PRESETS) as AutoMode[]).map((m) => (
                <button key={m} className={mode === m ? 'on' : ''} style={{ fontSize: 11, padding: '6px 4px' }} onClick={() => { setMode(m); setParams((q) => ({ ...q, ...AUTO_PRESETS[m].defaults })); }}>
                  {AUTO_PRESETS[m].label}
                </button>
              ))}
            </div>
            <div className="small dim" style={{ marginBottom: 8, lineHeight: 1.6 }}>{AUTO_PRESETS[mode].hint}</div>
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 3 }}>
              <span className="small" style={{ color: 'var(--fg-2)' }}>灯具型号</span>
            </div>
            <select value={params.typeId} onChange={(e) => setParams({ ...params, typeId: e.target.value })} style={{ marginBottom: 8 }}>
              {Array.from(types.values()).map((t) => (
                <option key={t.id} value={t.id}>{t.name} · {t.lumens}lm</option>
              ))}
            </select>
            <NumField label="布灯间距" value={params.spacing} step={0.5} unit="m" onChange={(v) => setParams({ ...params, spacing: v })} />
            <NumField label="安装高度" value={params.mountHeight} step={0.1} unit="m" onChange={(v) => setParams({ ...params, mountHeight: v })} />
            <NumField label="离墙距离" value={params.offset} step={0.05} unit="m" onChange={(v) => setParams({ ...params, offset: v })} />
            <Slider label="瞄准点高度比" value={params.aimFraction} min={0.1} max={0.95} step={0.01} onChange={(v) => setParams({ ...params, aimFraction: v })} format={(v) => v.toFixed(2)} />
            <NumField label="线条灯单段长度" value={params.span} step={0.1} unit="m" onChange={(v) => setParams({ ...params, span: v })} />
            <div className="row gap6" style={{ marginTop: 6 }}>
              <div className="grow">
                <span className="small" style={{ color: 'var(--fg-2)' }}>灯组</span>
                <input value={params.group} onChange={(e) => setParams({ ...params, group: e.target.value })} style={{ marginTop: 3 }} />
              </div>
              <div className="grow">
                <span className="small" style={{ color: 'var(--fg-2)' }}>亮度</span>
                <input type="number" min={0} max={1} step={0.05} value={params.dim} onChange={(e) => setParams({ ...params, dim: Number(e.target.value) })} style={{ marginTop: 3 }} />
              </div>
            </div>
            <div className="row gap6" style={{ marginTop: 10 }}>
              <button className="primary grow" onClick={() => runAuto(true)}>生成布灯</button>
              <button onClick={() => runAuto(false)}>预览数量</button>
            </div>
            {status && <div className="small" style={{ marginTop: 8, color: 'var(--cyan)', lineHeight: 1.5 }}>{status}</div>}
          </Section>

          <Section title="作用范围">
            <div className="row gap6" style={{ marginBottom: 8 }}>
              <button className={selectedB === null ? 'on' : ''} onClick={() => setSelectedB(null)}>全部临街面</button>
              <button className={selectedB !== null ? 'on' : ''} onClick={() => setSelectedB(state.selectedBuildingId ? [state.selectedBuildingId] : [])}>当前选中</button>
            </div>
            <div className="small dim" style={{ lineHeight: 1.6 }}>
              在右侧平面点选建筑后可按「当前选中」只对该栋生成。已选 {wallPreview.length} 个立面，将布 {Math.round(wallPreview.reduce((s, w) => s + w.width / Math.max(1.2, params.spacing), 0))} 盏。
            </div>
          </Section>

          <Section title={`方案灯具 · ${scheme.fixtures.length}`}>
            <div className="row gap6" style={{ marginBottom: 8 }}>
              <button className="danger" style={{ flex: 1 }} onClick={() => dispatch({ type: 'clearFixtures' })}>清空</button>
              <button style={{ flex: 1 }} onClick={() => exportSchemeJson(scheme, ctx.analysis, types)}>导出 JSON</button>
            </div>
            <div style={{ maxHeight: 260, overflow: 'auto' }}>
              {scheme.fixtures.slice(0, 200).map((f) => {
                const t = types.get(f.typeId);
                return (
                  <div
                    key={f.id}
                    onClick={() => dispatch({ type: 'select', fixtureId: f.id })}
                    style={{
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 6px', borderRadius: 4, cursor: 'pointer', fontSize: 11,
                      background: state.selectedFixtureId === f.id ? 'rgba(255,180,58,0.1)' : 'transparent',
                    }}
                  >
                    <span className="mono" style={{ color: 'var(--fg-2)' }}>{f.group} · {t?.name.split(' ')[0] ?? f.typeId}</span>
                    <span className="mono dim">{f.dim.toFixed(2)}</span>
                  </div>
                );
              })}
              {scheme.fixtures.length > 200 && <div className="small dim" style={{ padding: 6 }}>… 共 {scheme.fixtures.length} 盏</div>}
            </div>
          </Section>

          {selFx && (
            <Section title="选中灯具">
              <div className="small mono dim" style={{ marginBottom: 8 }}>
                {selFx.position.map((v) => v.toFixed(2)).join(', ')}
              </div>
              <Slider label="亮度" value={selFx.dim} min={0} max={1} step={0.01} format={(v) => (v * 100).toFixed(0) + '%'} onChange={(v) => dispatch({ type: 'updateFixture', id: selFx.id, patch: { dim: v } })} />
              <div className="row gap6" style={{ marginTop: 4 }}>
                <span className="small" style={{ color: 'var(--fg-2)' }}>灯组</span>
                <input value={selFx.group} onChange={(e) => dispatch({ type: 'updateFixture', id: selFx.id, patch: { group: e.target.value } })} style={{ flex: 1 }} />
              </div>
              <div className="row gap6" style={{ marginTop: 8 }}>
                <button className="danger" style={{ flex: 1 }} onClick={() => dispatch({ type: 'removeFixtures', ids: [selFx.id] })}>删除此灯</button>
              </div>
            </Section>
          )}
        </div>
      </aside>

      <main style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', background: 'var(--bg-1)' }}>
        <div style={{ padding: '8px 14px', borderBottom: '1px solid var(--line)', display: 'flex', gap: 16, alignItems: 'center', flexShrink: 0 }}>
          <span style={{ fontSize: 11, letterSpacing: '0.08em', color: 'var(--fg-2)', textTransform: 'uppercase', fontWeight: 600 }}>布灯平面</span>
          <Chip tone={scheme.fixtures.length ? 'info' : 'neutral'}>{scheme.fixtures.length} 盏</Chip>
          <Chip tone="neutral">{groups.length} 个灯组</Chip>
          <div style={{ flex: 1 }} />
          <span className="small dim">点击建筑选择作用范围 · 点击灯具高亮</span>
        </div>
        <div style={{ flex: 1, minHeight: 0 }}>
          <ZoneMap project={p} selectedId={state.selectedBuildingId} onSelect={(id) => { dispatch({ type: 'selectBuilding', id }); if (id && selectedB !== null) setSelectedB([id]); }} fixtures={scheme.fixtures} showFixtures />
        </div>
      </main>
    </div>
  );
}
