import { useMemo, useState } from 'react';
import type { PageContext } from '../types';
import { Panel, Chip, Slider, Field } from '../widgets';
import type { LuminaireType } from '../../core/luminaire';
import { PolarDiagram } from '../PolarDiagram';
import { parseIes } from '../../core/ies';
import { Photometry } from '../../core/photometry';
import { toLuminaireType } from '../../store/catalog';
import { saveImportedIes, deleteImportedIes, listImportedIes, type ImportedIes } from '../../store/db';
import { cctTint, rgbToCss } from '../../core/color';

export function LibraryPage(ctx: PageContext) {
  const { state, dispatch, types, scheme } = ctx;
  const [selId, setSelId] = useState<string>(types.keys().next().value ?? '');
  const [previewCct, setPreviewCct] = useState(3000);
  const sel = types.get(selId);
  const [importErr, setImportErr] = useState<string | null>(null);
  const fileRef = useState<HTMLInputElement | null>(null);

  const selType = sel;
  const usage = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of scheme.fixtures) m.set(f.typeId, (m.get(f.typeId) ?? 0) + 1);
    return m;
  }, [scheme.fixtures]);

  const onImport = async (files: FileList | null) => {
    if (!files) return;
    setImportErr(null);
    for (const file of Array.from(files)) {
      try {
        const text = await file.text();
        const ies = parseIes(text);
        const id = `ies_${Math.random().toString(36).slice(2, 8)}`;
        const entry: ImportedIes = { id, name: file.name.replace(/\.ies$/i, ''), text };
        await saveImportedIes(entry);
        dispatch({ type: 'imported', list: await listImportedIes() });
        dispatch({ type: 'status', text: `已导入 ${file.name}（${ies.vertical.length}×${ies.horizontal.length} 配光网格）` });
      } catch (e) {
        setImportErr(`${file.name}：${(e as Error).message}`);
      }
    }
  };

  return (
    <div style={{ display: 'flex', width: '100%', minHeight: 0 }}>
      <aside style={{ width: 330, flexShrink: 0, borderRight: '1px solid var(--line)', background: 'var(--bg-2)', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        <div style={{ padding: '8px 12px', borderBottom: '1px solid var(--line)', display: 'flex', gap: 6, alignItems: 'center' }}>
          <span style={{ fontSize: 11, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--fg-2)', fontWeight: 600 }}>灯具库</span>
          <span className="small dim">{types.size} 款</span>
          <div style={{ flex: 1 }} />
          <label style={{ padding: '4px 9px', background: 'var(--bg-3)', border: '1px solid var(--line-2)', borderRadius: 6, cursor: 'pointer', fontSize: 11, color: 'var(--fg-1)' }}>
            导入 IES
            <input type="file" accept=".ies,.IES,.txt" multiple style={{ display: 'none' }} onChange={(e) => onImport(e.target.files)} />
          </label>
        </div>
        {importErr && (
          <div style={{ padding: '6px 12px', fontSize: 11, color: 'var(--red)', background: '#2a1614', borderBottom: '1px solid #4a2523' }}>{importErr}</div>
        )}
        <div style={{ overflow: 'auto', flex: 1, minHeight: 0 }}>
          {Array.from(types.values()).map((t) => {
            const used = usage.get(t.id) ?? 0;
            return (
              <div
                key={t.id}
                onClick={() => setSelId(t.id)}
                style={{
                  padding: '9px 12px',
                  borderBottom: '1px solid var(--line)',
                  cursor: 'pointer',
                  background: selId === t.id ? 'rgba(255,180,58,0.07)' : 'transparent',
                  borderLeft: selId === t.id ? '2px solid var(--amber)' : '2px solid transparent',
                }}
              >
                <div className="row" style={{ justifyContent: 'space-between', marginBottom: 2 }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: selId === t.id ? 'var(--amber-2)' : 'var(--fg)' }}>{t.name}</span>
                  {used > 0 && <Chip tone="ok">×{used}</Chip>}
                </div>
                <div className="row small dim gap6" style={{ flexWrap: 'wrap' }}>
                  <span className="mono">{t.lumens} lm</span>
                  <span>·</span>
                  <span className="mono">{t.ies.inputWatts || t.power} W</span>
                  <span>·</span>
                  <span className="mono">{Math.round(t.cct)}K</span>
                  <span>·</span>
                  <span>{kindLabel(t.kind)}</span>
                </div>
              </div>
            );
          })}
        </div>
      </aside>

      <main style={{ flex: 1, minWidth: 0, overflow: 'auto', background: 'var(--bg-1)' }}>
        {!selType && <div style={{ padding: 30 }} className="muted">选择一款灯具查看配光。</div>}
        {selType && (
          <div style={{ padding: 20, display: 'grid', gridTemplateColumns: 'minmax(320px, 1fr) 380px', gap: 20, alignItems: 'start' }}>
            <div>
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 14 }}>
                <div>
                  <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: '0.01em' }}>{selType.name}</div>
                  <div className="row gap6 small dim" style={{ marginTop: 3 }}>
                    <span>{selType.brand}</span>
                    <span>·</span>
                    <span className="mono">{selType.ip}</span>
                    <span>·</span>
                    <span>{kindLabel(selType.kind)}</span>
                  </div>
                </div>
                <div className="row gap6">
                  <button
                    className="primary"
                    onClick={() => {
                      dispatch({ type: 'status', text: `已选择 ${selType.name}，可在布灯设计页放置` });
                      ctx.navigate('layout');
                    }}
                  >
                    在布灯页使用
                  </button>
                  {selType.id.startsWith('ies_') && (
                    <button
                      className="danger"
                      onClick={async () => {
                        await deleteImportedIes(selType.id);
                        dispatch({ type: 'imported', list: await listImportedIes() });
                      }}
                    >
                      删除
                    </button>
                  )}
                </div>
              </div>

              <div style={{ background: 'var(--bg-2)', border: '1px solid var(--line)', borderRadius: 8, padding: 16 }}>
                <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
                  <span style={{ fontSize: 11, letterSpacing: '0.06em', color: 'var(--fg-2)', textTransform: 'uppercase' }}>配光曲线 · 极坐标</span>
                  <div className="row gap6">
                    <span className="small dim">色温试色</span>
                    <input type="range" min={2000} max={6500} step={100} value={previewCct} onChange={(e) => setPreviewCct(Number(e.target.value))} style={{ width: 100 }} />
                    <span className="mono small" style={{ color: 'var(--amber-2)', width: 46 }}>{previewCct}K</span>
                    <svg width="16" height="16"><circle cx="8" cy="8" r="7" fill={rgbToCss(cctTint(previewCct))} stroke="#333" /></svg>
                  </div>
                </div>
                <PolarDiagram type={selType} tint={cctTint(previewCct)} />
              </div>

              <div style={{ marginTop: 16, display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 }}>
                <MetricCard label="额定光通量" value={selType.lumens} unit="lm" />
                <MetricCard label="功率" value={selType.ies.inputWatts || selType.power} unit="W" />
                <MetricCard label="光效" value={Math.round(selType.lumens / Math.max(1, selType.ies.inputWatts || selType.power))} unit="lm/W" />
                <MetricCard label="峰值光强" value={Math.round(selType.photometry.maxCandela)} unit="cd" />
                <MetricCard label="光束角 (50%)" value={selType.beamAngle.toFixed(0)} unit="°" />
                <MetricCard label="上射光通比" value={((1 - selType.photometry.downlightFraction()) * 100).toFixed(1)} unit="%" />
              </div>
            </div>

            <div>
              <PanelDense title="光电参数">
                <Row k="型号" v={selType.id} mono />
                <Row k="配光对称" v={selType.ies.horizontal.length === 1 ? '轴对称' : selType.ies.horizontal[selType.ies.horizontal.length - 1] <= 90 ? '四分之一对称' : '双面对称'} />
                <Row k="垂直角采样" v={`${selType.ies.vertical.length} 点`} mono />
                <Row k="水平角采样" v={`${selType.ies.horizontal.length} 点`} mono />
                <Row k="配电值" v={`${selType.ies.numLamps} × ${selType.ies.lumensPerLamp} lm`} mono />
                <Row k="可调 RGB" v={selType.rgb ? '是' : '否'} />
                <Row k="尺寸" v={`${selType.length.toFixed(2)} m`} mono />
              </PanelDense>
              <div style={{ height: 12 }} />
              <PanelDense title="说明">
                <div style={{ fontSize: 12, color: 'var(--fg-1)', lineHeight: 1.7 }}>{selType.notes}</div>
              </PanelDense>
              <div style={{ height: 12 }} />
              <PanelDense title="IES 原始数据">
                <pre className="mono" style={{ fontSize: 10, color: 'var(--fg-2)', margin: 0, maxHeight: 180, overflow: 'auto', background: 'var(--bg-1)', padding: 10, borderRadius: 5, border: '1px solid var(--line)' }}>
                  {selType.iesText.split('\n').slice(0, 22).join('\n')}
                  {'\n…'}
                </pre>
              </PanelDense>
              <div style={{ marginTop: 12 }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', background: 'var(--bg-3)', border: '1px solid var(--line-2)', borderRadius: 6, cursor: 'pointer', fontSize: 11 }}>
                  导入自定义 IES（LM-63）
                  <input type="file" accept=".ies,.IES" multiple style={{ display: 'none' }} onChange={(e) => onImport(e.target.files)} />
                </label>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

function kindLabel(k: LuminaireType['kind']) {
  return { flood: '投光灯', wash: '洗墙灯', linear: '线条灯', point: '点光源' }[k];
}

function MetricCard({ label, value, unit }: { label: string; value: React.ReactNode; unit: string }) {
  return (
    <div style={{ background: 'var(--bg-2)', border: '1px solid var(--line)', borderRadius: 7, padding: '10px 12px' }}>
      <div className="small dim" style={{ marginBottom: 2 }}>{label}</div>
      <div className="mono" style={{ fontSize: 18, fontWeight: 600, color: 'var(--amber-2)' }}>
        {value}
        <span style={{ fontSize: 10.5, color: 'var(--fg-3)', marginLeft: 3, fontWeight: 400 }}>{unit}</span>
      </div>
    </div>
  );
}

export function PanelDense({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ background: 'var(--bg-2)', border: '1px solid var(--line)', borderRadius: 8, overflow: 'hidden' }}>
      <div style={{ padding: '7px 12px', borderBottom: '1px solid var(--line)', fontSize: 10.5, letterSpacing: '0.07em', textTransform: 'uppercase', color: 'var(--fg-2)', fontWeight: 600 }}>{title}</div>
      <div style={{ padding: '8px 12px' }}>{children}</div>
    </div>
  );
}

function Row({ k, v, mono }: { k: string; v: React.ReactNode; mono?: boolean }) {
  return (
    <div className="row" style={{ justifyContent: 'space-between', padding: '2.5px 0', fontSize: 11.5 }}>
      <span className="dim">{k}</span>
      <span className={mono ? 'mono' : ''} style={{ color: 'var(--fg-1)' }}>{v}</span>
    </div>
  );
}
