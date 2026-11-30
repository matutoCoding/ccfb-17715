import React, { useId } from 'react';

export function Panel({ title, right, children, pad = 12 }: { title?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; pad?: number }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      {title && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 12px', borderBottom: '1px solid var(--line)', flexShrink: 0 }}>
          <div style={{ fontSize: 11, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--fg-2)', fontWeight: 600 }}>{title}</div>
          {right}
        </div>
      )}
      <div style={{ padding: pad, overflow: 'auto', flex: 1, minHeight: 0 }}>{children}</div>
    </div>
  );
}

export function Field({ label, hint, children, inline }: { label: string; hint?: string; children: React.ReactNode; inline?: boolean }) {
  const id = useId();
  return (
    <div style={{ marginBottom: 9 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 3 }}>
        <label htmlFor={id} style={{ fontSize: 11, color: 'var(--fg-2)' }}>{label}</label>
        {hint && <span className="mono" style={{ fontSize: 10.5, color: 'var(--fg-3)' }}>{hint}</span>}
      </div>
      {children}
    </div>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  onChange,
  format,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (v: number) => void;
  format?: (v: number) => string;
}) {
  return (
    <div style={{ marginBottom: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 1 }}>
        <span style={{ fontSize: 11, color: 'var(--fg-2)' }}>{label}</span>
        <span className="mono" style={{ fontSize: 11, color: 'var(--amber-2)' }}>
          {format ? format(value) : value.toFixed(step < 1 ? 2 : 0)}
          {unit && <span style={{ color: 'var(--fg-3)' }}> {unit}</span>}
        </span>
      </div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} style={{ width: '100%' }} />
    </div>
  );
}

export function NumField({ label, value, onChange, step = 1, min, max, unit }: { label: string; value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; unit?: string }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
      <span style={{ fontSize: 11, color: 'var(--fg-2)' }}>{label}</span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 4, width: 92 }}>
        <input
          type="number"
          className="mono"
          value={Number.isFinite(value) ? value : 0}
          step={step}
          min={min}
          max={max}
          onChange={(e) => onChange(Number(e.target.value))}
          style={{ textAlign: 'right', padding: '3px 6px' }}
        />
        {unit && <span className="small dim" style={{ width: 26 }}>{unit}</span>}
      </span>
    </label>
  );
}

export function Toggle({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginBottom: 8, userSelect: 'none' }}>
      <span
        onClick={() => onChange(!checked)}
        style={{
          width: 30,
          height: 17,
          borderRadius: 9,
          background: checked ? 'var(--amber)' : 'var(--bg-4)',
          position: 'relative',
          transition: 'background 0.15s',
          flexShrink: 0,
          border: '1px solid ' + (checked ? 'var(--amber)' : 'var(--line-2)'),
        }}
      >
        <span
          style={{
            position: 'absolute',
            top: 1.5,
            left: checked ? 14 : 2,
            width: 12,
            height: 12,
            borderRadius: '50%',
            background: checked ? '#1a1206' : 'var(--fg-3)',
            transition: 'left 0.15s',
          }}
        />
      </span>
      <span style={{ fontSize: 12, color: checked ? 'var(--fg)' : 'var(--fg-2)' }}>{label}</span>
      {hint && <span className="small dim">{hint}</span>}
    </label>
  );
}

export function Chip({ children, tone = 'neutral' }: { children: React.ReactNode; tone?: 'ok' | 'warn' | 'bad' | 'neutral' | 'info' }) {
  const map = {
    ok: ['#12301f', 'var(--green)'],
    warn: ['#33260c', 'var(--amber)'],
    bad: ['#33140f', 'var(--red)'],
    info: ['#0f2730', 'var(--cyan)'],
    neutral: ['var(--bg-3)', 'var(--fg-2)'],
  }[tone];
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        background: map[0],
        color: map[1],
        border: `1px solid ${map[1]}33`,
        borderRadius: 4,
        padding: '1px 6px',
        fontSize: 10.5,
        fontWeight: 600,
        fontFamily: 'var(--mono)',
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </span>
  );
}

export function Stat({ label, value, unit, tone, sub }: { label: string; value: React.ReactNode; unit?: string; tone?: 'ok' | 'warn' | 'bad'; sub?: string }) {
  const color = tone === 'bad' ? 'var(--red)' : tone === 'warn' ? 'var(--amber)' : tone === 'ok' ? 'var(--green)' : 'var(--fg)';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      <span style={{ fontSize: 10.5, color: 'var(--fg-3)', letterSpacing: '0.02em' }}>{label}</span>
      <span className="mono" style={{ fontSize: 19, fontWeight: 600, color, lineHeight: 1.15 }}>
        {value}
        {unit && <span style={{ fontSize: 11, color: 'var(--fg-3)', marginLeft: 3, fontWeight: 400 }}>{unit}</span>}
      </span>
      {sub && <span className="small dim">{sub}</span>}
    </div>
  );
}

export function Section({ title, children, defaultOpen = true }: { title: string; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <div style={{ borderBottom: '1px solid var(--line)' }}>
      <div
        onClick={() => setOpen(!open)}
        style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 12px', cursor: 'pointer', userSelect: 'none' }}
      >
        <span style={{ fontSize: 9, color: 'var(--fg-3)', transform: open ? 'rotate(90deg)' : 'none', transition: 'transform 0.12s', display: 'inline-block', width: 8 }}>▶</span>
        <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.06em', color: 'var(--fg-1)', textTransform: 'uppercase' }}>{title}</span>
      </div>
      {open && <div style={{ padding: '2px 12px 12px' }}>{children}</div>}
    </div>
  );
}
