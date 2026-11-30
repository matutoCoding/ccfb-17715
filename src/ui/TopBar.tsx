import type { Dispatch } from 'react';
import type { AppState } from '../state/store';
import type { DesignScheme } from '../core/design';
import type { SchemeAnalysis } from '../core/analysis';
import { PAGES, type PageId } from './types';
import { ZONES, type Zone } from '../core/compliance';
import { Chip } from './widgets';
import { newScheme } from '../core/design';

export function TopBar({
  state,
  dispatch,
  page,
  onNavigate,
  scheme,
  analysis,
  bakeMs,
}: {
  state: AppState;
  dispatch: Dispatch<any>;
  page: PageId;
  onNavigate: (p: PageId) => void;
  scheme: DesignScheme;
  analysis: SchemeAnalysis;
  bakeMs: number;
}) {
  const s = analysis.summary;
  return (
    <header
      style={{
        display: 'flex',
        alignItems: 'stretch',
        borderBottom: '1px solid var(--line)',
        background: 'linear-gradient(180deg, var(--bg-2), var(--bg-1))',
        flexShrink: 0,
        height: 52,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '0 16px', borderRight: '1px solid var(--line)' }}>
        <div
          style={{
            width: 22,
            height: 22,
            borderRadius: 5,
            background: 'linear-gradient(135deg, var(--amber) 0%, #ff7a2f 100%)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: '0 0 14px rgba(255,180,58,0.35)',
            flexShrink: 0,
          }}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none">
            <path d="M12 2 L12 7 M12 17 L12 22 M2 12 L7 12 M17 12 L22 12 M5 5 L8.5 8.5 M15.5 15.5 L19 19 M19 5 L15.5 8.5 M8.5 15.5 L5 19" stroke="#1a1206" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.15 }}>
          <span style={{ fontSize: 13, fontWeight: 700, letterSpacing: '0.01em' }}>泛光 Facade Studio</span>
          <span style={{ fontSize: 9.5, color: 'var(--fg-3)', letterSpacing: '0.05em' }}>楼体泛光照明设计 · 光污染校核</span>
        </div>
      </div>

      <nav style={{ display: 'flex', alignItems: 'stretch', overflowX: 'auto', flexShrink: 0 }}>
        {PAGES.map((p) => (
          <button
            key={p.id}
            onClick={() => onNavigate(p.id)}
            title={p.hint}
            style={{
              border: 'none',
              borderBottom: page === p.id ? '2px solid var(--amber)' : '2px solid transparent',
              borderRadius: 0,
              background: page === p.id ? 'rgba(255,180,58,0.06)' : 'transparent',
              color: page === p.id ? 'var(--amber-2)' : 'var(--fg-2)',
              padding: '0 13px',
              fontSize: 12,
              fontWeight: page === p.id ? 600 : 400,
            }}
          >
            {p.label}
          </button>
        ))}
      </nav>

      <div style={{ flex: 1 }} />

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0 14px', borderLeft: '1px solid var(--line)' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span className="small dim">当前方案</span>
          <div className="row gap4">
            <select
              value={scheme.id}
              onChange={(e) => dispatch({ type: 'setActiveScheme', id: e.target.value })}
              style={{ width: 152, padding: '2px 4px', fontSize: 11 }}
            >
              {state.project.schemes.map((sc) => (
                <option key={sc.id} value={sc.id}>{sc.name}</option>
              ))}
            </select>
            <button
              className="ghost"
              title="复制当前方案"
              style={{ padding: '2px 6px' }}
              onClick={() => dispatch({ type: 'duplicateScheme', id: scheme.id })}
            >⧉</button>
            <button
              className="ghost"
              title="新建空白方案"
              style={{ padding: '2px 6px' }}
              onClick={() => dispatch({ type: 'addScheme', scheme: newScheme(`方案 ${String.fromCharCode(65 + state.project.schemes.length)}`) })}
            >+</button>
          </div>
        </div>
        <div className="vsep" />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span className="small dim">专区</span>
          <select
            value={state.project.zone}
            onChange={(e) => dispatch({ type: 'setZone', zone: e.target.value as Zone })}
            style={{ width: 92, padding: '2px 4px', fontSize: 11 }}
            title={ZONES[state.project.zone].label}
          >
            {(Object.keys(ZONES) as Zone[]).map((z) => (
              <option key={z} value={z}>{z}</option>
            ))}
          </select>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span className="small dim">运行时段</span>
          <select
            value={state.project.curfew}
            onChange={(e) => dispatch({ type: 'setCurfew', curfew: e.target.value as 'pre' | 'post' })}
            style={{ width: 80, padding: '2px 4px', fontSize: 11 }}
          >
            <option value="pre">熄灯前</option>
            <option value="post">熄灯后</option>
          </select>
        </div>
        <div className="vsep" />
        <Chip tone={s.pass ? 'ok' : 'bad'}>{s.pass ? '✓ 达标' : `✕ ${s.violations.length} 项超限`}</Chip>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', lineHeight: 1.25, minWidth: 108 }}>
          <span className="mono" style={{ fontSize: 11, color: 'var(--fg-1)' }}>{scheme.name}</span>
          <span className="mono" style={{ fontSize: 10, color: 'var(--fg-3)' }}>
            烘焙 {bakeMs.toFixed(0)} ms · {analysis.summary.fixtureCount} 灯
          </span>
        </div>
      </div>
    </header>
  );
}
