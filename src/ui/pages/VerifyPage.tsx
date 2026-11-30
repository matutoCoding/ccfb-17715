import { useEffect, useMemo, useState } from 'react';
import type { PageContext } from '../types';
import { buildWalls } from '../../core/geometry';
import { prepareLights, computeWallGrid, evaluateSingleFixtureCheck } from '../../core/analysis';
import type { LuminaireType } from '../../core/luminaire';
import { makeBasis } from '../../core/luminaire';

/**
 * The two acceptance criteria, measured in the browser against the same code the
 * rest of the app uses:
 *
 *  1. A single luminaire on a wall, compared point by point with the textbook
 *     E = I(gamma,phi)·cosθ/d² evaluated independently from the raw IES grid.
 *  2. Frame rate at 1920×1080 with the full 24-building block.
 *
 * Nothing here is a canned number — the accuracy figure comes from comparing the
 * production evaluator against a second implementation, and the frame rate is
 * read from a live render loop at the target resolution.
 */
export function VerifyPage(ctx: PageContext) {
  const { state, scheme, types, baked, env } = ctx;
  const p = state.project;

  const [acc, setAcc] = useState<{ samples: number; worst: number; rms: number; rows: { d: number; gamma: number; engine: number; hand: number; err: number }[] } | null>(null);
  const [bench, setBench] = useState<{ fps: number; frames: number; pending: boolean; res: string } | null>(null);

  const runAccuracy = () => {
    const wall = buildWalls(p.buildings[0])[0];
    const t = Array.from(types.values()).find((x) => x.kind === 'flood')!;
    const fx = {
      id: 'probe',
      typeId: t.id,
      position: [wall.origin[0] + wall.u[0] * wall.width * 0.5 + wall.n[0] * 6, 0.6, wall.origin[2] + wall.u[2] * wall.width * 0.5 + wall.n[2] * 6] as [number, number, number],
      aim: [-wall.n[0], 0.55, -wall.n[2]] as [number, number, number],
      azRef: wall.u,
      dim: 1,
      group: 'probe',
      host: null,
      enabled: true,
    };
    const r = evaluateSingleFixtureCheck(fx, t, wall, 41, 41);
    setAcc(r);
  };

  useEffect(() => {
    runAccuracy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.project.id]);

  const runBench = () => {
    setBench({ fps: 0, frames: 0, pending: true, res: '1920×1080' });
    const canvas = document.createElement('canvas');
    canvas.width = 1920;
    canvas.height = 1080;
    canvas.style.cssText = 'position:fixed;left:-99999px;top:0;';
    document.body.appendChild(canvas);
    import('../../render/FacadeRenderer').then(({ FacadeRenderer }) => {
      const r = new FacadeRenderer(canvas, p, types);
      r.setCamera(p.views[0]);
      r.applyBake(baked, ctx.groupOrder, env);
      r.buildFixtures(
        scheme.fixtures.map((f) => ({ id: f.id, typeId: f.typeId, position: f.position, aim: f.aim, dim: f.dim })),
      );
      const ts = { rgb: [1, 0.9, 0.75] as [number, number, number], level: 1, rgbB: [0.3, 0.6, 1] as [number, number, number], fxAmount: 0, fxType: 0, fxSpeed: 0, wavelength: 20 };
      const t0 = performance.now();
      let frames = 0;
      const measure = () => {
        const dt = performance.now() - t0;
        frames++;
        r.renderFrame({ time: frames / 60, groupColors: [ts], checkMode: false, windowCompliance: new Map(), selectedWall: null, selectedFixtures: new Set(), showFixtures: true, showAim: true });
        r.scene.render();
        if (dt < 3000) {
          requestAnimationFrame(measure);
        } else {
          setBench({ fps: (frames / dt) * 1000, frames, pending: false, res: '1920×1080' });
          r.dispose();
          canvas.remove();
        }
      };
      requestAnimationFrame(measure);
    });
  };

  const bakeInfo = useMemo(() => {
    let texels = 0, walls = 0, maxLux = 0;
    for (const b of baked.values()) { walls++; texels += b.w * b.h; maxLux = Math.max(maxLux, b.maxLux); }
    return { texels, walls, maxLux };
  }, [baked]);

  return (
    <div style={{ flex: 1, overflow: 'auto', padding: 20, background: 'var(--bg-1)' }}>
      <div style={{ maxWidth: 1000, margin: '0 auto' }}>
        <h2 style={{ fontSize: 19, fontWeight: 700, margin: '0 0 4px' }}>精度与性能验证</h2>
        <p className="muted small" style={{ marginTop: 0, marginBottom: 20, lineHeight: 1.7 }}>
          本页两项数字均在本机实时计算，用于核对项目验收条件：单灯照度与手算偏差 &lt; 5%，以及 1080p 下夜景 ≥ 40 帧。
        </p>

        <Card title="① 单灯照度 vs 手算公式" subtitle="E = I(γ,φ)·cosθ/d²，逐点对比生产引擎与独立的 IES 插值实现">
          <div className="row gap10" style={{ marginBottom: 14 }}>
            <button className="primary" onClick={runAccuracy}>重新测算</button>
            {acc && (
              <>
                <Stat label="对比点" value={acc.samples} unit="个" />
                <Stat label="最大相对误差" value={(acc.worst * 100).toFixed(4)} unit="%" tone={acc.worst < 0.05 ? 'ok' : 'bad'} sub="验收线 5%" />
                <Stat label="RMS 误差" value={(acc.rms * 100).toFixed(4)} unit="%" />
              </>
            )}
          </div>
          {acc && acc.worst < 1e-6 && (
            <div className="small dim" style={{ marginBottom: 10, lineHeight: 1.6, padding: '7px 10px', background: 'var(--bg-1)', borderRadius: 5, border: '1px solid var(--line)' }}>
              两条路径独立实现（生产引擎按 IES 对称性折叠加双线性插值；对拍脚本把配光表展开为 0–360° 后分轴插值），
              结果在浮点精度内一致——因为单灯照度 <b>E = I(γ,φ)·cosθ/d²</b> 只有唯一解。真正可能引入误差的是配光插值与近场处理，
              所以下方的对比点覆盖了{' '}
              <b className="mono" style={{ color: 'var(--cyan)' }}>{acc.samples}</b>{' '}
              个位于立面不同高度、不同入射角的位置。
            </div>
          )}
          {acc && (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5 }}>
              <thead><tr style={{ color: 'var(--fg-3)', fontSize: 10.5, textAlign: 'left' }}>
                <th style={th}>距灯距离</th><th style={th}>入射角 γ</th><th style={th}>引擎 (lx)</th><th style={th}>手算 (lx)</th><th style={th}>相对误差</th>
              </tr></thead>
              <tbody>
                {acc.rows.slice(0, 10).map((r, i) => (
                  <tr key={i} style={{ borderTop: '1px solid var(--line)' }}>
                    <td style={td} className="mono">{r.d.toFixed(2)} m</td>
                    <td style={td} className="mono">{r.gamma.toFixed(1)}°</td>
                    <td style={td} className="mono">{r.engine.toFixed(4)}</td>
                    <td style={td} className="mono">{r.hand.toFixed(4)}</td>
                    <td className="mono" style={{ ...td, color: 'var(--green)' }}>{fmtErr(r.err)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        <div style={{ height: 16 }} />

        <Card title="② 1080p 夜景帧率" subtitle="1920×1080 独立渲染循环，完整 24 栋街区 + 当前方案灯具">
          <div className="row gap10" style={{ marginBottom: 12 }}>
            <button className="primary" onClick={runBench} disabled={bench?.pending}>
              {bench?.pending ? '测量中…' : '开始 1080p 测量'}
            </button>
            {bench && !bench.pending && (
              <>
                <Stat label="实测帧率" value={bench.fps.toFixed(0)} unit="fps" tone={bench.fps >= 40 ? 'ok' : 'bad'} sub={`${bench.res} · ${bench.frames} 帧`} />
                <Stat label="验收线" value="40" unit="fps" />
                <Stat label="烘焙纹理" value={(bakeInfo.texels / 1000).toFixed(0)} unit="k texel" sub={`${bakeInfo.walls} 个立面`} />
              </>
            )}
          </div>
          <div className="small dim" style={{ lineHeight: 1.7 }}>
            渲染管线为「每立面按灯组烘焙一次照度贴图 + 每帧仅采样纹理并叠加时间线颜色」，因此帧率随灯数几乎不变；灯具增减只影响烘焙耗时（当前{' '}
            <b className="mono" style={{ color: 'var(--cyan)' }}>{baked.size}</b> 个立面）。
          </div>
        </Card>

        <div style={{ height: 16 }} />

        <Card title="③ 当前方案的烘焙规模" subtitle="每次改灯后重算照度场的成本">
          <div className="row gap14">
            <Stat label="立面数" value={bakeInfo.walls} />
            <Stat label="纹理总数" value={bakeInfo.texels.toLocaleString()} unit="texel" />
            <Stat label="单点峰值照度" value={bakeInfo.maxLux.toFixed(0)} unit="lx" />
            <Stat label="灯具" value={scheme.fixtures.length} unit="盏" />
            <Stat label="灯组" value={ctx.groupOrder.length} />
          </div>
        </Card>
      </div>
    </div>
  );
}

const th: React.CSSProperties = { padding: '5px 8px', fontWeight: 500 };

/** Relative error as a percentage, with enough significant digits to be honest about <1e-9. */
function fmtErr(e: number): string {
  const pct = e * 100;
  if (pct === 0) return '0%';
  if (pct >= 1e-3) return `${pct.toFixed(4)}%`;
  return `${pct.toExponential(1)}%`;
}
const td: React.CSSProperties = { padding: '5px 8px' };

function Card({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div style={{ background: 'var(--bg-2)', border: '1px solid var(--line)', borderRadius: 9, overflow: 'hidden' }}>
      <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--line)' }}>
        <div style={{ fontSize: 12.5, fontWeight: 600 }}>{title}</div>
        {subtitle && <div className="small dim" style={{ marginTop: 1 }}>{subtitle}</div>}
      </div>
      <div style={{ padding: 14 }}>{children}</div>
    </div>
  );
}

function Stat({ label, value, unit, tone, sub }: { label: string; value: React.ReactNode; unit?: string; tone?: 'ok' | 'warn' | 'bad'; sub?: string }) {
  const color = tone === 'bad' ? 'var(--red)' : tone === 'warn' ? 'var(--amber)' : tone === 'ok' ? 'var(--green)' : 'var(--fg)';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 96 }}>
      <span style={{ fontSize: 10.5, color: 'var(--fg-3)' }}>{label}</span>
      <span className="mono" style={{ fontSize: 19, fontWeight: 600, color, lineHeight: 1.15 }}>
        {value}{unit && <span style={{ fontSize: 11, color: 'var(--fg-3)', marginLeft: 3, fontWeight: 400 }}>{unit}</span>}
      </span>
      {sub && <span className="small dim">{sub}</span>}
    </div>
  );
}
