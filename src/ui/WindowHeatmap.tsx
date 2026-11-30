import { useMemo, useState } from 'react';
import type { WindowResult } from '../core/analysis';
import type { Building } from '../core/geometry';
import { Chip } from './widgets';

/**
 * An unfolded facade elevation: floors run upward, bays run along the wall.
 * Each cell is one residential window, coloured by its vertical illuminance
 * against the limit. This is the view a lighting designer uses to see *where*
 * the problem is — e.g. a hot band on the 3rd-5th floor from a cornice uplight.
 */
export function WindowHeatmap({
  windows,
  limit,
  building,
}: {
  windows: WindowResult[];
  limit: number;
  building?: Building;
}) {
  const [hover, setHover] = useState<WindowResult | null>(null);

  const walls = useMemo(() => {
    const byWall = new Map<number, WindowResult[]>();
    for (const w of windows) {
      let a = byWall.get(w.window.wallIndex);
      if (!a) byWall.set(w.window.wallIndex, (a = []));
      a.push(w);
    }
    return Array.from(byWall.entries()).sort((a, b) => a[0] - b[0]);
  }, [windows]);

  if (!windows.length) {
    return <div className="small dim" style={{ padding: 24, textAlign: 'center' }}>该建筑没有住户窗，或方案尚未布灯。</div>;
  }

  const maxRatio = Math.max(1, ...windows.map((w) => w.ratio));

  return (
    <div style={{ display: 'flex', gap: 22, overflowX: 'auto', paddingBottom: 4 }}>
      {walls.map(([wallIdx, list]) => {
        const floors = Math.max(...list.map((w) => w.window.floor)) + 1;
        const bays = Math.max(...list.map((w) => w.window.bay)) + 1;
        const cellW = Math.max(16, Math.min(38, 420 / bays));
        const cellH = Math.max(14, Math.min(24, 260 / floors));
        return (
          <div key={wallIdx}>
            <div className="small dim" style={{ marginBottom: 5 }}>
              立面 {wallIdx + 1} · {bays} 开间 × {floors} 层
            </div>
            <div style={{ display: 'flex', gap: 4 }}>
              {/* floor labels */}
              <div style={{ display: 'flex', flexDirection: 'column-reverse', justifyContent: 'flex-start', gap: 2 }}>
                {Array.from({ length: floors }).map((_, f) => (
                  <div key={f} className="mono" style={{ height: cellH, fontSize: 9.5, color: 'var(--fg-3)', display: 'flex', alignItems: 'center' }}>
                    {f + 1}F
                  </div>
                ))}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column-reverse', gap: 2 }}>
                {Array.from({ length: floors }).map((_, f) => (
                  <div key={f} style={{ display: 'flex', gap: 2 }}>
                    {Array.from({ length: bays }).map((_, b) => {
                      const w = list.find((x) => x.window.floor === f && x.window.bay === b);
                      if (!w) return <div key={b} style={{ width: cellW, height: cellH, borderRadius: 2, background: 'var(--bg-3)', opacity: 0.4 }} />;
                      const ratio = w.ratio;
                      const color = ratioColor(ratio);
                      return (
                        <div
                          key={b}
                          onMouseEnter={() => setHover(w)}
                          onMouseLeave={() => setHover(null)}
                          title={`${f + 1}F ${b + 1} 开间 · ${w.evAvg.toFixed(1)} lx`}
                          style={{
                            width: cellW,
                            height: cellH,
                            borderRadius: 2,
                            background: color,
                            boxShadow: ratio > 1 ? `0 0 0 1px var(--red), 0 0 7px rgba(255,90,78,0.5)` : 'none',
                            cursor: 'crosshair',
                            transition: 'transform 0.1s',
                          }}
                        />
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          </div>
        );
      })}

      <div style={{ minWidth: 200 }}>
        <div className="small dim" style={{ marginBottom: 6 }}>图例 · 限值比</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          {[0.1, 0.4, 0.7, 0.95, 1.3, 1.8].map((r) => (
            <div key={r} className="row" style={{ gap: 8 }}>
              <div style={{ width: 22, height: 11, borderRadius: 2, background: ratioColor(r) }} />
              <span className="mono small dim">
                {r < 1 ? `< ${(r * 100).toFixed(0)}%` : r === 1.3 ? '100–160%' : `> ${(r * 100).toFixed(0)}%`}
              </span>
            </div>
          ))}
        </div>
        <div style={{ marginTop: 12, minHeight: 74, background: 'var(--bg-1)', border: '1px solid var(--line)', borderRadius: 5, padding: 8 }}>
          {hover ? (
            <>
              <div className="mono small" style={{ color: 'var(--amber-2)' }}>{hover.window.floor + 1}F · {hover.window.bay + 1} 开间</div>
              <div className="mono" style={{ fontSize: 17, fontWeight: 600, color: hover.exceed ? 'var(--red)' : 'var(--green)' }}>
                {hover.evAvg.toFixed(2)} <span className="small dim">lx</span>
              </div>
              <div className="small dim">峰值 {hover.evMax.toFixed(2)} lx · 限值 {limit} lx</div>
              <div style={{ marginTop: 3 }}><Chip tone={hover.exceed ? 'bad' : 'ok'}>{hover.exceed ? '超限' : '合格'} {(hover.ratio * 100).toFixed(0)}%</Chip></div>
            </>
          ) : (
            <div className="small dim">悬停窗格查看逐窗数据</div>
          )}
        </div>
      </div>
    </div>
  );
}

function ratioColor(ratio: number): string {
  if (ratio <= 0) return '#171c28';
  if (ratio > 1.6) return '#ff2e22';
  if (ratio > 1) return '#ff5a4e';
  if (ratio > 0.85) return '#ff9c3a';
  if (ratio > 0.6) return '#d8b23a';
  if (ratio > 0.3) return '#5f9a52';
  return '#2f6b46';
}
