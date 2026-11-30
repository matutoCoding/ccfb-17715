import type { SpillResult } from '../core/analysis';

/** Donut of where the scheme's lumens go: street, own facades, opposite facades, sky. */
export function SpillDonut({ spill }: { spill: SpillResult }) {
  const segs = [
    { v: spill.groundPct, c: '#46c8d8', label: '路面' },
    { v: spill.ownFacadePct, c: '#ffb43a', label: '本立面' },
    { v: spill.otherFacadePct, c: '#ff5a4e', label: '对面楼' },
    { v: spill.roofPct, c: '#6b7284', label: '屋顶' },
    { v: spill.skyPct, c: '#9b7bff', label: '天空' },
  ].filter((s) => s.v > 0.05);
  const total = segs.reduce((s, x) => s + x.v, 0) || 1;
  const R = 54;
  const r = 38;
  let a0 = -Math.PI / 2;
  const paths = segs.map((s) => {
    const a1 = a0 + (s.v / total) * Math.PI * 2;
    const p = arc(a0, a1, R, r);
    a0 = a1;
    return { d: p, c: s.c };
  });

  return (
    <div style={{ position: 'relative', width: 140, height: 140, flexShrink: 0 }}>
      <svg width={140} height={140} viewBox="0 0 140 140">
        {paths.map((p, i) => (
          <path key={i} d={p.d} fill={p.c} opacity={0.9} />
        ))}
        <circle cx="70" cy="70" r={r - 1} fill="var(--bg-2)" />
        <text x="70" y="66" textAnchor="middle" fontSize={18} fontWeight={700} fill="var(--fg)" className="mono">
          {spill.skyPct.toFixed(1)}%
        </text>
        <text x="70" y="81" textAnchor="middle" fontSize={9} fill="var(--fg-3)">上射天空</text>
      </svg>
    </div>
  );
}

function arc(a0: number, a1: number, R: number, r: number): string {
  const p = (a: number, rad: number): [number, number] => [70 + Math.cos(a) * rad, 70 + Math.sin(a) * rad];
  const [x0, y0] = p(a0, R);
  const [x1, y1] = p(a1, R);
  const [x2, y2] = p(a1, r);
  const [x3, y3] = p(a0, r);
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M ${x0} ${y0} A ${R} ${R} 0 ${large} 1 ${x1} ${y1} L ${x2} ${y2} A ${r} ${r} 0 ${large} 0 ${x3} ${y3} Z`;
}
