import { useMemo, useRef, useState } from 'react';
import type { PageContext } from '../types';
import { Slider, Chip, NumField } from '../widgets';
import type { TimelineKey, TimelineTrack } from '../../core/design';
import { rgbToHex, hexToRgb, type RGB } from '../../core/color';

const TRACK_H = 46;
const HEADER_W = 132;

export function TimelinePage(ctx: PageContext) {
  const { state, dispatch, scheme, env } = ctx;
  const [selTrack, setSelTrack] = useState<string | null>(null);
  const [scrub, setScrub] = useState<number | null>(null);
  const railRef = useRef<HTMLDivElement>(null);

  const groups = useMemo(() => {
    const s = new Set<string>();
    for (const f of scheme.fixtures) s.add(f.group);
    for (const t of scheme.timeline.tracks) s.add(t.group);
    if (!s.size) s.add('A');
    return Array.from(s).sort();
  }, [scheme.fixtures, scheme.timeline.tracks]);

  const tracksFor = (g: string): TimelineTrack | undefined => scheme.timeline.tracks.find((t) => t.group === g);
  const track = selTrack ? tracksFor(selTrack) : null;

  const ensureTrack = (g: string) => {
    const existing = tracksFor(g);
    if (existing) return existing;
    const t: TimelineTrack = {
      group: g,
      label: `${g} 组`,
      keys: [
        { t: 0, color: { r: 1, g: 0.91, b: 0.76 }, level: 1 },
        { t: scheme.timeline.duration, color: { r: 1, g: 0.91, b: 0.76 }, level: 1 },
      ],
      fx: { type: 'none', speed: 0.5, amount: 0.3, colorB: { r: 0.3, g: 0.6, b: 1 }, wavelength: 16 },
    };
    dispatch({ type: 'addTrack', track: t });
    return t;
  };

  const setTrack = (g: string, patch: Partial<TimelineTrack>) => dispatch({ type: 'patchTrack', group: g, patch });

  const addKey = (g: string, t: number) => {
    const tr = tracksFor(g);
    if (!tr) return;
    const color = sampleColor(tr.keys, t);
    const keys = [...tr.keys, { t, color, level: 1 }].sort((a, b) => a.t - b.t);
    setTrack(g, { keys });
  };

  const xOf = (t: number) => (t / Math.max(0.001, scheme.timeline.duration)) * 100;

  const onRailClick = (g: string) => (e: React.MouseEvent) => {
    const el = railRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    // only add on double-click to avoid accidental keys while scrubbing
    if (e.detail === 2) addKey(g, pct * scheme.timeline.duration);
  };

  return (
    <div style={{ display: 'flex', width: '100%', minHeight: 0 }}>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', background: 'var(--bg-1)' }}>
        <div style={{ padding: '8px 14px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0 }}>
          <span style={{ fontSize: 11, letterSpacing: '0.08em', color: 'var(--fg-2)', textTransform: 'uppercase', fontWeight: 600 }}>灯光节目时间线</span>
          <Chip tone="info">{scheme.timeline.duration}s {scheme.timeline.loop ? '循环' : '单次'}</Chip>
          <div style={{ flex: 1 }} />
          <NumField label="时长" value={scheme.timeline.duration} step={1} unit="s" onChange={(v) => dispatch({ type: 'patchScheme', patch: { timeline: { ...scheme.timeline, duration: Math.max(2, v) } } })} />
          <span className="small dim">双击轨道空白处添加关键帧</span>
        </div>

        <div style={{ flex: 1, overflow: 'auto', padding: '14px 16px' }}>
          <div style={{ minWidth: 720 }}>
            {/* time ruler */}
            <div style={{ display: 'flex', marginBottom: 6 }}>
              <div style={{ width: HEADER_W, flexShrink: 0 }} />
              <div ref={railRef} style={{ flex: 1, position: 'relative', height: 18 }}>
                {Array.from({ length: 9 }).map((_, i) => {
                  const t = (i / 8) * scheme.timeline.duration;
                  return (
                    <div key={i} style={{ position: 'absolute', left: `${(i / 8) * 100}%`, transform: 'translateX(-50%)' }} className="mono small dim">
                      {t.toFixed(0)}s
                    </div>
                  );
                })}
              </div>
            </div>

            {groups.map((g) => {
              const tr = tracksFor(g);
              // count physical fixtures in the group, not the virtual sub-sources
              // the baker splits linear runs into
              const lights = scheme.fixtures.filter((f) => f.group === g && f.enabled).length;
              return (
                <div key={g} style={{ display: 'flex', alignItems: 'stretch', marginBottom: 6 }}>
                  <div
                    onClick={() => setSelTrack(g)}
                    style={{
                      width: HEADER_W, flexShrink: 0, padding: '6px 8px', borderRadius: '5px 0 0 5px', cursor: 'pointer',
                      background: selTrack === g ? 'rgba(255,180,58,0.1)' : 'var(--bg-2)',
                      border: '1px solid var(--line)', borderRight: 'none',
                    }}
                  >
                    <div style={{ fontSize: 12, fontWeight: 600, color: selTrack === g ? 'var(--amber-2)' : 'var(--fg)' }}>{g} 组</div>
                    <div className="small dim mono">{lights} 灯</div>
                  </div>
                  <div
                    onClick={onRailClick(g)}
                    onDoubleClick={onRailClick(g)}
                    style={{
                      flex: 1, position: 'relative', height: TRACK_H, background: 'var(--bg-2)',
                      border: '1px solid var(--line)', borderRadius: '0 5px 5px 0', overflow: 'hidden', cursor: 'copy',
                    }}
                  >
                    {/* gradient strip from keys */}
                    {tr && (
                      <div
                        style={{
                          position: 'absolute', inset: 0,
                          background: `linear-gradient(90deg, ${tr.keys.map((k) => `${rgbToHex(k.color)} ${xOf(k.t)}%`).join(', ')})`,
                          opacity: 0.55,
                        }}
                      />
                    )}
                    {tr && (
                      <div style={{ position: 'absolute', inset: 0 }}>
                        {tr.keys.map((k, i) => (
                          <div
                            key={i}
                            title={`${k.t.toFixed(1)}s · ${rgbToHex(k.color)} · ${(k.level * 100).toFixed(0)}%`}
                            style={{
                              position: 'absolute', left: `${xOf(k.t)}%`, top: 0, bottom: 0, width: 2, background: '#0a0d13',
                              boxShadow: '0 0 0 1px rgba(255,255,255,0.35)',
                            }}
                          />
                        ))}
                        {tr.fx.type !== 'none' && (
                          <span className="mono" style={{ position: 'absolute', right: 6, top: 4, fontSize: 9.5, color: '#0a0d13', fontWeight: 700 }}>
                            {fxLabel(tr.fx.type)}
                          </span>
                        )}
                      </div>
                    )}
                    {!tr && (
                      <div className="small dim" style={{ position: 'absolute', left: 10, top: 14 }}>未编排 · 单击新建轨道</div>
                    )}
                  </div>
                </div>
              );
            })}

            {/* playhead */}
            <div style={{ display: 'flex', marginTop: 14, paddingTop: 10, borderTop: '1px solid var(--line)', alignItems: 'center', gap: 12 }}>
              <button style={{ width: 34, height: 28, padding: 0 }} onClick={() => dispatch({ type: 'setPlaying', playing: !state.playing })}>
                {state.playing ? '❚❚' : '▶'}
              </button>
              <span className="mono small" style={{ color: 'var(--amber-2)', width: 44 }}>{state.time.toFixed(1)}s</span>
              <input
                type="range" min={0} max={scheme.timeline.duration} step={0.05} value={scrub ?? state.time}
                onChange={(e) => setScrub(Number(e.target.value))}
                onPointerUp={() => setScrub(null)}
                onPointerDown={() => setScrub(state.time)}
                style={{ flex: 1 }}
              />
              <button className="ghost small" onClick={() => dispatch({ type: 'setTime', t: 0 })}>归零</button>
            </div>
          </div>
        </div>
      </div>

      <aside style={{ width: 320, flexShrink: 0, borderLeft: '1px solid var(--line)', background: 'var(--bg-2)', overflow: 'auto', minHeight: 0 }}>
        {!track && (
          <div style={{ padding: 16 }} className="small muted">
            在左侧选择或新建一个灯组轨道，即可编辑颜色关键帧、亮度与流动效果。
            <div style={{ marginTop: 12 }}>
              {groups.map((g) => (
                <button key={g} className="ghost" style={{ display: 'block', width: '100%', textAlign: 'left', marginBottom: 4 }} onClick={() => { ensureTrack(g); setSelTrack(g); }}>
                  + 新建 {g} 组轨道
                </button>
              ))}
            </div>
          </div>
        )}
        {track && (
          <div>
            <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>{track.label || track.group + ' 组'}</span>
              <div style={{ flex: 1 }} />
              <button className="danger small" onClick={() => { dispatch({ type: 'removeTrack', group: track.group }); setSelTrack(null); }}>删除轨道</button>
            </div>

            <div style={{ padding: 12 }}>
              <div className="small" style={{ color: 'var(--fg-2)', marginBottom: 6 }}>流动效果</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5, marginBottom: 10 }}>
                {(['none', 'gradient', 'flow', 'chase', 'breathe'] as const).map((f) => (
                  <button key={f} className={track.fx.type === f ? 'on' : ''} style={{ fontSize: 11, padding: '5px 2px' }} onClick={() => setTrack(track.group, { fx: { ...track.fx, type: f } })}>
                    {fxLabel(f)}
                  </button>
                ))}
              </div>
              {track.fx.type !== 'none' && (
                <>
                  <Slider label="速度" value={track.fx.speed} min={0.02} max={3} step={0.02} onChange={(v) => setTrack(track.group, { fx: { ...track.fx, speed: v } })} format={(v) => v.toFixed(2) + ' /s'} />
                  <Slider label="强度" value={track.fx.amount} min={0} max={1} step={0.01} onChange={(v) => setTrack(track.group, { fx: { ...track.fx, amount: v } })} format={(v) => (v * 100).toFixed(0) + '%'} />
                  <Slider label="空间波长" value={track.fx.wavelength} min={2} max={60} step={1} unit="m" onChange={(v) => setTrack(track.group, { fx: { ...track.fx, wavelength: v } })} />
                  <label className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
                    <span className="small" style={{ color: 'var(--fg-2)' }}>第二颜色</span>
                    <input type="color" value={rgbToHex(track.fx.colorB)} onChange={(e) => setTrack(track.group, { fx: { ...track.fx, colorB: hexToRgb(e.target.value) } })} style={{ width: 60 }} />
                  </label>
                </>
              )}
            </div>

            <div style={{ borderTop: '1px solid var(--line)', padding: 12 }}>
              <div className="small" style={{ color: 'var(--fg-2)', marginBottom: 8 }}>关键帧 · {track.keys.length}</div>
              {track.keys.map((k, i) => (
                <KeyRow
                  key={i}
                  k={k}
                  duration={scheme.timeline.duration}
                  onChange={(nk) => setTrack(track.group, { keys: track.keys.map((x, j) => (j === i ? nk : x)) })}
                  onRemove={() => track.keys.length > 2 && setTrack(track.group, { keys: track.keys.filter((_, j) => j !== i) })}
                />
              ))}
              <button className="ghost small" style={{ width: '100%', marginTop: 4 }} onClick={() => addKey(track.group, scheme.timeline.duration / 2)}>
                + 在中间加关键帧
              </button>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}

function KeyRow({ k, duration, onChange, onRemove }: { k: TimelineKey; duration: number; onChange: (k: TimelineKey) => void; onRemove: () => void }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
      <input type="color" value={rgbToHex(k.color)} onChange={(e) => onChange({ ...k, color: hexToRgb(e.target.value) })} style={{ width: 34, height: 24, flexShrink: 0 }} />
      <input
        type="number" className="mono" value={k.t} min={0} max={duration} step={0.5}
        onChange={(e) => onChange({ ...k, t: Math.max(0, Math.min(duration, Number(e.target.value))) })}
        style={{ width: 48, padding: '2px 4px', textAlign: 'right' }}
      />
      <span className="small dim">s</span>
      <input
        type="range" min={0} max={1} step={0.01} value={k.level}
        onChange={(e) => onChange({ ...k, level: Number(e.target.value) })}
        style={{ flex: 1 }}
      />
      <span className="mono small dim" style={{ width: 30 }}>{(k.level * 100).toFixed(0)}%</span>
      <button className="ghost" style={{ padding: '1px 5px' }} onClick={onRemove}>×</button>
    </div>
  );
}

function fxLabel(t: TimelineTrack['fx']['type']) {
  return { none: '静态', gradient: '渐变', flow: '流动', chase: '追逐', breathe: '呼吸' }[t];
}

function sampleColor(keys: TimelineKey[], t: number): RGB {
  if (!keys.length) return { r: 1, g: 1, b: 1 };
  let a = keys[0], b = keys[keys.length - 1];
  for (let i = 0; i < keys.length - 1; i++) {
    if (keys[i].t <= t && keys[i + 1].t >= t) { a = keys[i]; b = keys[i + 1]; break; }
  }
  const f = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
  return { r: a.color.r + (b.color.r - a.color.r) * f, g: a.color.g + (b.color.g - a.color.g) * f, b: a.color.b + (b.color.b - a.color.b) * f };
}
