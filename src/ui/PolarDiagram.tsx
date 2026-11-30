import { useMemo, useState } from 'react';
import type { LuminaireType } from '../core/luminaire';
import type { RGB } from '../core/color';
import { rgbToCss } from '../core/color';

/**
 * Polar candela diagram drawn straight from the IES grid. Two vertical planes are
 * plotted: the C0-C180 plane (0°/180° azimuth) and the C90-C270 plane, which is
 * what lighting designers read off a photometric sheet.
 */
export function PolarDiagram({ type, tint }: { type: LuminaireType; tint: RGB }) {
  const [plane, setPlane] = useState<0 | 90>(0);
  const W = 420;
  const H = 340;
  const cx = W / 2;
  const cy = 150;
  const R = 128;

  const curves = useMemo(() => {
    const ph = type.photometry;
    const maxI = ph.maxCandela;
    const mk = (phi: number) => {
      const pts: [number, number][] = [];
      for (let g = 0; g <= 180; g += 1) {
        const I = ph.candelaAt(g, phi);
        pts.push([g, I / maxI]);
      }
      return pts;
    };
    return {
      0: [mk(0), mk(180)],
      90: [mk(90), mk(270)],
    } as Record<0 | 90, [number, number][][]>;
  }, [type]);

  const toXY = (gamma: number, v: number, mirror: boolean) => {
    const r = v * R;
    const a = ((gamma * Math.PI) / 180) * (mirror ? -1 : 1);
    // gamma 0 = straight down (nadir)
    return [cx + Math.sin(a) * r, cy + Math.cos(a) * r];
  };

  const path = (pts: [number, number][], mirror: boolean) =>
    pts.map(([g, v], i) => `${i === 0 ? 'M' : 'L'}${toXY(g, v, mirror).map((n) => n.toFixed(1)).join(',')}`).join(' ') + ' Z';

  const fill = rgbToCss(tint);
  const rings = [0.25, 0.5, 0.75, 1];

  const [c0, c180] = curves[plane];
  const [c90, c270] = plane === 0 ? curves[90] : curves[0];

  return (
    <div>
      <div className="row gap6" style={{ marginBottom: 8 }}>
        <button className={plane === 0 ? 'on' : 'ghost'} style={{ padding: '2px 10px', fontSize: 11 }} onClick={() => setPlane(0)}>C0–C180</button>
        <button className={plane === 90 ? 'on' : 'ghost'} style={{ padding: '2px 10px', fontSize: 11 }} onClick={() => setPlane(90)}>C90–C270</button>
        <div style={{ flex: 1 }} />
        <span className="small dim mono">峰值 {Math.round(type.photometry.maxCandela)} cd</span>
      </div>
      <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{ display: 'block' }}>
        {/* rings */}
        {rings.map((r) => (
          <ellipse key={r} cx={cx} cy={cy} rx={r * R} ry={r * R} fill="none" stroke="#202634" strokeWidth={1} />
        ))}
        {rings.map((r) => (
          <text key={`t${r}`} x={cx + 3} y={cy + R - r * R + 9} fontSize={8.5} fill="#4a5468" className="mono">
            {Math.round(type.photometry.maxCandela * r)}
          </text>
        ))}
        {/* axes */}
        <line x1={cx - R - 10} y1={cy} x2={cx + R + 10} y2={cy} stroke="#2a3140" strokeWidth={1} />
        <line x1={cx} y1={cy - R - 10} x2={cx} y2={cy + R + 10} stroke="#2a3140" strokeWidth={1} />
        <text x={cx} y={cy - R - 14} textAnchor="middle" fontSize={9} fill="#5d6779">0°</text>
        <text x={cx} y={cy + R + 20} textAnchor="middle" fontSize={9} fill="#5d6779">180°</text>
        <text x={cx - R - 14} y={cy + 3} textAnchor="middle" fontSize={9} fill="#5d6779">90°</text>
        <text x={cx + R + 14} y={cy + 3} textAnchor="middle" fontSize={9} fill="#5d6779">270°</text>
        {/* lower half is the useful hemisphere; dim the upper */}
        <rect x={cx - R - 12} y={cy - R - 12} width={2 * R + 24} height={R + 12} fill="rgba(5,7,11,0.35)" />

        <path d={path(c90, false)} fill={`${fill}18`} stroke={fill} strokeWidth={1.4} />
        <path d={path(c270, true)} fill={`${fill}18`} stroke={fill} strokeWidth={1.4} />
        <path d={path(c0, false)} fill={`${fill}30`} stroke={fill} strokeWidth={2} />
        <path d={path(c180, true)} fill={`${fill}30`} stroke={fill} strokeWidth={2} />

        <circle cx={cx} cy={cy} r={2.5} fill={fill} />
      </svg>
      <div className="row gap14 small dim" style={{ justifyContent: 'center', marginTop: 2 }}>
        <span className="row gap4"><span style={{ width: 14, height: 2, background: fill }} />C0–C180</span>
        <span className="row gap4"><span style={{ width: 14, height: 2, background: `${fill}99` }} />C90–C270</span>
        <span>·</span>
        <span>单位 cd，网格 {type.ies.vertical.length}×{type.ies.horizontal.length}</span>
      </div>
    </div>
  );
}
