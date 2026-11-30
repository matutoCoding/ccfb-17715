import { useEffect, useRef, useState } from 'react';
import { FacadeRenderer } from '../render/FacadeRenderer';
import type { DesignScheme, Project, CameraView } from '../core/design';
import type { LuminaireType } from '../core/luminaire';
import type { LightEnv } from '../core/analysis';
import type { BakedWall } from '../render/bake';
import { buildTimelineState } from '../store/catalog';

export interface ViewportProps {
  project: Project;
  scheme: DesignScheme;
  types: Map<string, LuminaireType>;
  env: LightEnv;
  baked: Map<string, BakedWall>;
  groupOrder: string[];
  playing: boolean;
  checkMode: boolean;
  windowCompliance: Map<string, number>;
  selectedWall: string | null;
  selectedFixtureId: string | null;
  view: CameraView;
  onFrame?: (fps: number, time: number) => void;
  /** externally forced time (scrubbing); null = run freely */
  scrubTime?: number | null;
  /** selection + aim editing driven from the viewport */
  onPickFixture?: (id: string | null) => void;
  onPickWall?: (key: string | null) => void;
  editableFixture?: { id: string; position: [number, number, number]; aim: [number, number, number] } | null;
  onAimChange?: (id: string, aim: [number, number, number]) => void;
}

/**
 * The render loop lives here, not in React state: the per-frame work reads props
 * through a ref so re-renders never tear down the loop, and the timeline is
 * evaluated in plain JS each frame (a few dozen lerps) rather than by re-rendering.
 */
export function Viewport(props: ViewportProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<FacadeRenderer | null>(null);
  const [ready, setReady] = useState(false);
  const [fps, setFps] = useState(0);
  const propsRef = useRef(props);
  propsRef.current = props;

  const clock = useRef(0);
  const dragAim = useRef<{ id: string; pos: [number, number, number] } | null>(null);
  const downAt = useRef<{ x: number; y: number; t: number } | null>(null);
  const lastT = useRef(performance.now());
  const acc = useRef(0);
  const count = useRef(0);
  const reportAt = useRef(0);

  useEffect(() => {
    if (!canvasRef.current || !hostRef.current) return;
    let r: FacadeRenderer;
    try {
      r = new FacadeRenderer(canvasRef.current, propsRef.current.project, propsRef.current.types);
    } catch (err) {
      console.error('renderer init failed', err);
      return;
    }
    rendererRef.current = r;
    (window as any).__vp = r;
    setReady(true);
    const ro = new ResizeObserver(() => r.resize());
    ro.observe(hostRef.current);
    return () => {
      ro.disconnect();
      r.dispose();
      rendererRef.current = null;
    };
  }, []);

  useEffect(() => {
    const r = rendererRef.current;
    if (!r || !ready) return;
    r.setCamera(props.view);
  }, [props.view, ready]);

  useEffect(() => {
    const r = rendererRef.current;
    if (!r || !ready) return;
    r.buildFixtures(
      props.scheme.fixtures.map((f) => ({
        id: f.id,
        typeId: f.typeId,
        position: f.position,
        aim: f.aim,
        dim: f.dim,
      })),
    );
  }, [props.scheme.fixtures, ready]);

  useEffect(() => {
    const r = rendererRef.current;
    if (!r || !ready) return;
    r.applyBake(props.baked, props.groupOrder, props.env);
  }, [props.baked, props.groupOrder, props.env, ready]);

  useEffect(() => {
    let raf = 0;
    lastT.current = performance.now();
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const r = rendererRef.current;
      if (!r) return;
      const p = propsRef.current;
      const now = performance.now();
      const dt = Math.min(0.1, (now - lastT.current) / 1000);
      lastT.current = now;

      if (typeof p.scrubTime === 'number') clock.current = p.scrubTime;
      else if (p.playing) clock.current += dt;

      // timeline -> shader slots (cheap; a handful of lerps)
      const ts = buildTimelineState(p.scheme, p.groupOrder, clock.current);
      r.renderFrame({
        time: clock.current,
        groupColors: ts.slots.map((s) =>
          s
            ? {
                rgb: [s.color.r, s.color.g, s.color.b] as [number, number, number],
                level: s.level,
                rgbB: [s.colorB.r, s.colorB.g, s.colorB.b] as [number, number, number],
                fxAmount: s.fxAmount,
                fxType: s.fxType,
                fxSpeed: s.fxSpeed,
                wavelength: s.wavelength,
              }
            : { rgb: [0, 0, 0] as [number, number, number], level: 0, rgbB: [0, 0, 0] as [number, number, number], fxAmount: 0, fxType: 0, fxSpeed: 0, wavelength: 1 },
        ),
        checkMode: p.checkMode,
        windowCompliance: p.windowCompliance,
        selectedWall: p.selectedWall,
        selectedFixtures: new Set(p.selectedFixtureId ? [p.selectedFixtureId] : []),
        showFixtures: true,
        showAim: true,
      });
      r.scene.render();

      acc.current += dt;
      count.current++;
      if (now - reportAt.current > 500) {
        const f = count.current / Math.max(1e-6, acc.current);
        setFps(f);
        p.onFrame?.(f, clock.current);
        acc.current = 0;
        count.current = 0;
        reportAt.current = now;
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [ready]);

  return (
    <div ref={hostRef} style={{ position: 'relative', width: '100%', height: '100%', background: '#05070b', overflow: 'hidden' }}>
      <canvas
        ref={canvasRef}
        style={{ width: '100%', height: '100%', display: 'block', outline: 'none', touchAction: 'none', cursor: dragAim.current ? 'crosshair' : 'default' }}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const r = canvasRef.current?.getBoundingClientRect();
          if (!r) return;
          const x = e.clientX - r.left;
          const y = e.clientY - r.top;
          downAt.current = { x, y, t: performance.now() };
          const hit = rendererRef.current?.pick(x, y);
          const editable = propsRef.current.editableFixture;
          // drag any luminaire you put the pointer on, not only the already-selected
          // one: requiring a prior click makes the gesture feel broken
          if (hit?.kind === 'fixture') {
            const target = editable && hit.fixtureId === editable.id
              ? editable
              : findFixture(rendererRef.current, hit.fixtureId!);
            if (target) {
              if (hit.fixtureId !== editable?.id) propsRef.current.onPickFixture?.(hit.fixtureId!);
              dragAim.current = { id: hit.fixtureId!, pos: target.position };
              rendererRef.current?.scene.getEngine().getRenderingCanvas()?.setPointerCapture(e.pointerId);
              e.preventDefault();
            }
          }
        }}
        onPointerMove={(e) => {
          const r = canvasRef.current?.getBoundingClientRect();
          if (!r) return;
          const x = e.clientX - r.left;
          const y = e.clientY - r.top;
          if (dragAim.current) {
            const aim = rendererRef.current?.aimAtCursor(dragAim.current.pos, x, y);
            if (aim) {
              rendererRef.current?.setAimPreview(dragAim.current.pos, aim);
              propsRef.current.onAimChange?.(dragAim.current.id, aim);
            }
          }
        }}
        onPointerUp={(e) => {
          if (dragAim.current) {
            dragAim.current = null;
            rendererRef.current?.hideAimPreview();
            return;
          }
          const r = canvasRef.current?.getBoundingClientRect();
          const d = downAt.current;
          downAt.current = null;
          if (!r || !d) return;
          // a click (not an orbit drag) selects
          if (Math.hypot(e.clientX - r.left - d.x, e.clientY - r.top - d.y) > 4) return;
          const hit = rendererRef.current?.pick(e.clientX - r.left, e.clientY - r.top);
          if (hit?.kind === 'fixture') propsRef.current.onPickFixture?.(hit.fixtureId!);
          else if (hit?.kind === 'wall') propsRef.current.onPickWall?.(hit.wallKey!);
          else {
            propsRef.current.onPickFixture?.(null);
            propsRef.current.onPickWall?.(null);
          }
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: 12,
          top: 9,
          display: 'flex',
          gap: 7,
          alignItems: 'center',
          pointerEvents: 'none',
          fontFamily: 'var(--mono)',
          fontSize: 11,
          color: 'var(--fg-3)',
          letterSpacing: '0.03em',
          background: 'rgba(5,7,11,0.55)',
          padding: '3px 8px',
          borderRadius: 4,
          backdropFilter: 'blur(4px)',
        }}
      >
        <span style={{ color: fps >= 40 ? 'var(--green)' : fps >= 25 ? 'var(--amber)' : 'var(--red)', fontWeight: 700 }}>
          {fps.toFixed(0)}
        </span>
        <span>FPS</span>
        <span style={{ opacity: 0.4 }}>|</span>
        <span>{props.view.name}</span>
      </div>
    </div>
  );
}

/** Look up a fixture's current transform from the live scheme in the renderer. */
function findFixture(r: any, id: string): { id: string; position: [number, number, number] } | null {
  const mesh = r?.scene?.meshes?.find((m: any) => m.metadata?.fixtureId === id);
  if (!mesh) return null;
  const p = mesh.getAbsolutePosition();
  return { id, position: [p.x, p.y, p.z] };
}
