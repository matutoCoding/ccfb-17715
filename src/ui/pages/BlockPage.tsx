import { useMemo, useState } from 'react';
import type { PageContext } from '../types';
import { Field, NumField, Slider, Toggle, Chip, Section } from '../widgets';
import { MATERIALS, buildWalls, buildWindows, reflectanceOf, type Building, type FacadeMaterial } from '../../core/geometry';
import { ZoneMap } from '../ZoneMap';

export function BlockPage(ctx: PageContext) {
  const { state, dispatch, scheme } = ctx;
  const p = state.project;
  const sel = p.buildings.find((b) => b.id === state.selectedBuildingId) ?? null;

  const stats = useMemo(() => {
    let windows = 0;
    let wallArea = 0;
    let residential = 0;
    for (const b of p.buildings) {
      const walls = buildWalls(b);
      wallArea += walls.reduce((s, w) => s + w.width * w.height, 0);
      windows += buildWindows(b, walls).length;
      if (b.residential) residential++;
    }
    return { windows, wallArea, residential, total: p.buildings.length };
  }, [p.buildings]);

  const patchBuilding = (id: string, patch: Partial<Building>) =>
    dispatch({
      type: 'patchProject',
      patch: { buildings: p.buildings.map((b) => (b.id === id ? { ...b, ...patch } : b)) },
    });

  return (
    <div style={{ display: 'flex', width: '100%', minHeight: 0 }}>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', background: 'var(--bg-1)' }}>
        <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--line)', display: 'flex', gap: 20, alignItems: 'center', flexShrink: 0 }}>
          <span style={{ fontSize: 11, letterSpacing: '0.08em', color: 'var(--fg-2)', textTransform: 'uppercase', fontWeight: 600 }}>街区平面</span>
          <span className="small dim">点击建筑选择 · 拖动视图平移</span>
          <div style={{ flex: 1 }} />
          <div className="row gap14 mono small" style={{ color: 'var(--fg-2)' }}>
            <span>建筑 <b style={{ color: 'var(--amber-2)' }}>{stats.total}</b></span>
            <span>住户窗 <b style={{ color: 'var(--amber-2)' }}>{stats.windows}</b></span>
            <span>立面 <b style={{ color: 'var(--amber-2)' }}>{(stats.wallArea / 1000).toFixed(1)}k m²</b></span>
          </div>
        </div>
        <div style={{ flex: 1, minHeight: 0 }}>
          <ZoneMap
            project={p}
            selectedId={state.selectedBuildingId}
            onSelect={(id) => dispatch({ type: 'selectBuilding', id })}
            fixtures={scheme.fixtures}
          />
        </div>
      </div>

      <aside style={{ width: 340, flexShrink: 0, borderLeft: '1px solid var(--line)', background: 'var(--bg-2)', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        {!sel && (
          <>
            <Section title="项目">
              <Field label="项目名称">
                <input value={p.name} onChange={(e) => dispatch({ type: 'patchProject', patch: { name: e.target.value } })} />
              </Field>
              <NumField label="街道宽度" value={p.streetWidth} unit="m" onChange={(v) => dispatch({ type: 'patchProject', patch: { streetWidth: v } })} />
              <div className="small dim" style={{ marginTop: 8, lineHeight: 1.6 }}>
                左侧为完整示范街区：南侧 10 栋、北侧 10 栋沿街建筑，另有 3 栋后排建筑（项目外，用于统计溢散光）。点击任意建筑可编辑层数、立面材质与住户窗。
              </div>
            </Section>
            <Section title="环境亮度分区" defaultOpen={false}>
              <div className="small" style={{ lineHeight: 1.7, color: 'var(--fg-1)' }}>
                当前分区 <Chip tone="info">{p.zone}</Chip>，限值在顶栏调整。住宅密集的老街通常按 E2 / E3 校核。
              </div>
            </Section>
          </>
        )}
        {sel && <BuildingEditor key={sel.id} b={sel} patch={(x) => patchBuilding(sel.id, x)} />}
      </aside>
    </div>
  );
}

function BuildingEditor({ b, patch }: { b: Building; patch: (x: Partial<Building>) => void }) {
  const mats: FacadeMaterial[] = ['stone', 'glass', 'paint'];
  return (
    <>
      <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>{b.name}</span>
        <Chip tone={b.inScope ? 'info' : 'neutral'}>{b.inScope ? '项目内' : '项目外'}</Chip>
        {b.residential && <Chip tone="warn">住宅</Chip>}
        <div style={{ flex: 1 }} />
        <span className="mono small dim">{b.id}</span>
      </div>
      <div style={{ overflow: 'auto', flex: 1, minHeight: 0 }}>
        <Section title="体量">
          <Field label="名称">
            <input value={b.name} onChange={(e) => patch({ name: e.target.value })} />
          </Field>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <NumField label="层数" value={b.floors} min={1} max={80} onChange={(v) => patch({ floors: Math.max(1, Math.round(v)) })} />
            <NumField label="层高" value={b.floorHeight} step={0.05} unit="m" onChange={(v) => patch({ floorHeight: v })} />
          </div>
          <NumField label="檐口高度" value={b.parapet} step={0.1} unit="m" onChange={(v) => patch({ parapet: v })} />
          <div className="row wrap gap6" style={{ marginTop: 4 }}>
            <Toggle label="住宅（统计住户窗）" checked={b.residential} onChange={(v) => patch({ residential: v })} />
          </div>
          <Toggle label="计入项目范围（溢散光归属）" checked={b.inScope} onChange={(v) => patch({ inScope: v })} />
        </Section>

        <Section title="立面材质">
          <div className="row wrap gap6" style={{ marginBottom: 10 }}>
            {mats.map((m) => (
              <button
                key={m}
                className={b.defaultMaterial === m ? 'on' : ''}
                onClick={() => patch({ defaultMaterial: m, wallMaterials: {} })}
                style={{ flex: 1 }}
              >
                {MATERIALS[m].label}
              </button>
            ))}
          </div>
          {mats.map((m) => (
            <Slider
              key={m}
              label={`${MATERIALS[m].label} 反射率 ρ`}
              value={reflectanceOf(b, m)}
              min={0.02}
              max={0.95}
              step={0.01}
              onChange={(v) => patch({ reflectances: { ...b.reflectances, [m]: v } })}
            />
          ))}
          <div className="small dim" style={{ lineHeight: 1.6, marginTop: 2 }}>
            亮度 L = E·ρ/π。反射率是校核报告里立面亮度的唯一材质输入。
          </div>
        </Section>

        <Section title="住户窗" defaultOpen>
          {!b.residential && <div className="small dim" style={{ marginBottom: 8 }}>该建筑未标记为住宅，不生成住户窗。</div>}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <NumField label="窗宽" value={b.windows.width} step={0.1} unit="m" onChange={(v) => patch({ windows: { ...b.windows, width: v } })} />
            <NumField label="窗高" value={b.windows.height} step={0.1} unit="m" onChange={(v) => patch({ windows: { ...b.windows, height: v } })} />
            <NumField label="窗台高" value={b.windows.sill} step={0.05} unit="m" onChange={(v) => patch({ windows: { ...b.windows, sill: v } })} />
            <NumField label="窗间距" value={b.windows.gapX} step={0.1} unit="m" onChange={(v) => patch({ windows: { ...b.windows, gapX: v } })} />
          </div>
        </Section>

        <Section title="立面分段材质" defaultOpen={false}>
          <div className="small dim" style={{ marginBottom: 8, lineHeight: 1.6 }}>
            逐面指定材质；未指定的面使用默认材质。
          </div>
          {b.footprint.map((_, i) => (
            <div key={i} className="row" style={{ marginBottom: 6, justifyContent: 'space-between' }}>
              <span className="small muted">立面 {i + 1}</span>
              <select
                value={b.wallMaterials[i] ?? b.defaultMaterial}
                onChange={(e) => patch({ wallMaterials: { ...b.wallMaterials, [i]: e.target.value as FacadeMaterial } })}
                style={{ width: 120, padding: '2px 6px' }}
              >
                {(['stone', 'glass', 'paint'] as FacadeMaterial[]).map((m) => (
                  <option key={m} value={m}>{MATERIALS[m].label}</option>
                ))}
              </select>
            </div>
          ))}
        </Section>
      </div>
    </>
  );
}
