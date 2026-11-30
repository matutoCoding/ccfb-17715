import { useEffect, useMemo, useRef, useState } from 'react';
import type { Project } from '../core/design';
import type { Fixture } from '../core/luminaire';
import type { Building } from '../core/geometry';
import { buildWalls, buildWindows, MATERIALS } from '../core/geometry';
import { polygonCentroid, toCCW } from '../core/geometry';

/**
 * 2D plan view of the block, drawn as SVG. Used as the selection surface for the
 * building editor and as the spatial context for the layout page.
 */
export function ZoneMap({
  project,
  selectedId,
  onSelect,
  fixtures,
  showFixtures = false,
}: {
  project: Project;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  fixtures?: Fixture[];
  showFixtures?: boolean;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  // start fitted to the block instead of a fixed scale, so the plan is usable
  // whatever size the street is
  const [view, setView] = useState({ x: 0, z: 0, s: 0 });
  const drag = useRef<{ x: number; y: number; vx: number; vz: number } | null>(null);
  const [hover, setHover] = useState<string | null>(null);

  const bounds = useMemo(() => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const b of project.buildings)
      for (const p of b.footprint) {
        minX = Math.min(minX, p[0]);
        maxX = Math.max(maxX, p[0]);
        minZ = Math.min(minZ, p[1]);
        maxZ = Math.max(maxZ, p[1]);
      }
    return { minX, maxX, minZ, maxZ };
  }, [project.buildings]);

  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;

  const fit = () => {
    const el = svgRef.current;
    if (!el) return;
    const w = el.clientWidth || 800, h = el.clientHeight || 600;
    const spanX = Math.max(1, bounds.maxX - bounds.minX) + 24;
    const spanZ = Math.max(1, bounds.maxZ - bounds.minZ) + 24;
    setView({ x: 0, z: 0, s: Math.min(w / spanX, h / spanZ) });
  };

  // fit on mount and whenever the container or block changes size
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    let raf = 0;
    const doFit = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(fit);
    };
    doFit();
    const ro = new ResizeObserver(doFit);
    ro.observe(el);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ]);

  const scale = view.s || 2;
  const toScreen = (x: number, z: number) => {
    const el = svgRef.current;
    const w = el?.clientWidth ?? 800;
    const h = el?.clientHeight ?? 600;
    return [w / 2 + (x - cx - view.x) * scale, h / 2 + (z - cz - view.z) * scale];
  };

  const pts = (b: Building) =>
    toCCW(b.footprint)
      .map((p) => toScreen(p[0], p[1]).join(','))
      .join(' ');

  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    setView((v) => ({ ...v, s: Math.max(0.6, Math.min(14, v.s * (e.deltaY > 0 ? 0.9 : 1.1))) }));
  };
  const onDown = (e: React.MouseEvent) => {
    drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vz: view.z };
  };
  const onMove = (e: React.MouseEvent) => {
    if (!drag.current) return;
    const dx = (e.clientX - drag.current.x) / scale;
    const dz = (e.clientY - drag.current.y) / scale;
    setView((v) => ({ ...v, x: drag.current!.vx + dx, z: drag.current!.vz + dz }));
  };
  const onUp = () => (drag.current = null);

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', background: 'radial-gradient(ellipse at 50% 40%, #0c1119 0%, #06080d 80%)' }}>
      <svg
        ref={svgRef}
        width="100%"
        height="100%"
        style={{ display: 'block', cursor: drag.current ? 'grabbing' : 'grab' }}
        onWheel={onWheel}
        onMouseDown={onDown}
        onMouseMove={onMove}
        onMouseUp={onUp}
        onMouseLeave={onUp}
        onClick={(e) => {
          if (e.target === svgRef.current) onSelect(null);
        }}
      >
        {/* street ground band */}
        <rect
          x={toScreen(bounds.minX - 60, 0)[0]}
          y={toScreen(0, -project.streetWidth / 2)[1]}
          width={toScreen(bounds.maxX + 60, 0)[0] - toScreen(bounds.minX - 60, 0)[0]}
          height={toScreen(0, project.streetWidth / 2)[1] - toScreen(0, -project.streetWidth / 2)[1]}
          fill="#12161f"
        />
        {/* street centre line */}
        <line
          x1={toScreen(bounds.minX - 60, 0)[0]}
          y1={toScreen(0, 0)[1]}
          x2={toScreen(bounds.maxX + 60, 0)[0]}
          y2={toScreen(0, 0)[1]}
          stroke="#2a3140"
          strokeWidth={1.2}
          strokeDasharray="10 8"
        />
        {project.buildings.map((b) => {
          const isSel = b.id === selectedId;
          const isHover = b.id === hover;
          const c = polygonCentroid(toCCW(b.footprint));
          const mat = MATERIALS[b.defaultMaterial];
          const [sx, sy] = toScreen(c[0], c[1]);
          const tint = mat.tint;
          const fill = `rgb(${tint[0] * 46 + 12},${tint[1] * 46 + 12},${tint[2] * 46 + 14})`;
          return (
            <g key={b.id}>
              <polygon
                points={pts(b)}
                fill={isSel ? 'rgba(255,180,58,0.22)' : isHover ? 'rgba(255,180,58,0.11)' : fill}
                stroke={isSel ? 'var(--amber)' : b.inScope ? '#39435a' : '#4a3b3b'}
                strokeWidth={isSel ? 2 : 1}
                style={{ cursor: 'pointer', transition: 'fill 0.12s' }}
                onMouseEnter={() => setHover(b.id)}
                onMouseLeave={() => setHover(null)}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect(b.id);
                }}
              />
              {view.s > 1.6 && (
                <>
                  <text x={sx} y={sy - 3} textAnchor="middle" fontSize={10} fill={isSel ? 'var(--amber-2)' : '#8b95a8'} style={{ pointerEvents: 'none', fontFamily: 'var(--mono)' }}>
                    {b.name}
                  </text>
                  <text x={sx} y={sy + 9} textAnchor="middle" fontSize={9} fill="#5d6779" style={{ pointerEvents: 'none', fontFamily: 'var(--mono)' }}>
                    {b.floors}F · {mat.label}
                    {b.residential ? ' · 住宅' : ''}
                  </text>
                </>
              )}
            </g>
          );
        })}

        {showFixtures &&
          fixtures?.map((f) => {
            const [sx, sy] = toScreen(f.position[0], f.position[2]);
            return (
              <g key={f.id} style={{ pointerEvents: 'none' }}>
                <circle cx={sx} cy={sy} r={2.4} fill="var(--amber-2)" />
                <line x1={sx} y1={sy} x2={sx + f.aim[0] * 8} y2={sy + f.aim[2] * 8} stroke="rgba(255,180,58,0.5)" strokeWidth={1} />
              </g>
            );
          })}
      </svg>

      <div style={{ position: 'absolute', right: 12, bottom: 12, display: 'flex', gap: 6 }}>
        <button className="small" style={{ padding: '3px 8px' }} onClick={fit}>适应</button>
        <button className="small" style={{ padding: '3px 8px' }} onClick={() => setView((v) => ({ ...v, s: Math.max(0.6, v.s / 1.25) }))}>−</button>
        <button className="small" style={{ padding: '3px 8px' }} onClick={() => setView((v) => ({ ...v, s: Math.min(14, v.s * 1.25) }))}>+</button>
      </div>
      <div style={{ position: 'absolute', left: 12, bottom: 12, fontSize: 10, color: 'var(--fg-3)', fontFamily: 'var(--mono)' }}>
        比例 1 格 ≈ 10 m · 滚轮缩放
      </div>
    </div>
  );
}
