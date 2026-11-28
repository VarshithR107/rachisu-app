import { ReactNode, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { X } from 'lucide-react';
import { short, pct, monthShort } from '../lib/format';
import { EmptyArt } from './Drawings';

export function Page({ title, sub, actions, children }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{title}</h1>
          {sub && <p className="sub">{sub}</p>}
        </div>
        {actions && <div className="actions">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

export function Panel({ title, note, actions, children, pad }: { title?: ReactNode; note?: ReactNode; actions?: ReactNode; children: ReactNode; pad?: boolean }) {
  return (
    <section className="panel">
      {title && (
        <div className="panel-head">
          <h2>{title}</h2>
          {note && <span className="muted">{note}</span>}
          {actions}
        </div>
      )}
      {pad ? <div className="panel-body">{children}</div> : children}
    </section>
  );
}

/** Loading and error states for a fetch, then the content. */
export function Load({ s, children }: { s: { data: any; error: string | null; loading: boolean }; children: (data: any) => ReactNode }) {
  if (s.error) return <div className="err">{s.error}</div>;
  if (!s.data) return <Skeleton />;
  return <>{children(s.data)}</>;
}

/** Placeholder shapes in the layout's own proportions while a fetch is out. */
export function Skeleton() {
  return (
    <div className="skel" role="status" aria-label="Loading">
      <i className="skel-strip" />
      <div className="skel-row"><i /><i /></div>
      <i className="skel-block" />
    </div>
  );
}

export function Strip({ items }: { items: { k: string; v: ReactNode; n?: ReactNode; tone?: 'due' | 'ok' }[] }) {
  return (
    <div className="strip">
      {items.map((i) => (
        <div key={i.k}>
          <div className="k">{i.k}</div>
          <div className={`v ${i.tone || ''}`}>{i.v}</div>
          {i.n && <div className="n">{i.n}</div>}
        </div>
      ))}
    </div>
  );
}

const TONE: Record<string, string> = {
  approved: 'good', paid: 'good', matched: 'good', active: 'good', closed: 'good', done: 'good', received: 'good', awarded: 'good', high: 'good',
  pending: 'wait', open: 'wait', partial: 'wait', evaluation: 'wait', medium: 'wait', ordered: 'info', ongoing: 'info', opened: 'info',
  rejected: 'bad', unpaid: 'bad', cancelled: 'bad', overdue: 'bad', low: 'bad', late: 'bad',
};
const LABEL: Record<string, string> = { pending: 'Waiting', evaluation: 'Under evaluation', awarded: 'Awarded', cancelled: 'Cancelled' };
export function Pill({ s, label }: { s: string; label?: string }) {
  const key = String(s || '').toLowerCase();
  const text = label || LABEL[key] || (key ? key.charAt(0).toUpperCase() + key.slice(1) : '');
  return <span className={`pill ${TONE[key] || ''}`}>{text}</span>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <EmptyArt />
      <strong>{title}</strong>
      {children}
    </div>
  );
}

/** Tabs kept in the URL so a refresh or a shared link lands on the same tab. */
export function useTab(tabs: string[], param = 'tab'): [string, (t: string) => void] {
  const [sp, setSp] = useSearchParams();
  const cur = sp.get(param);
  const tab = cur && tabs.includes(cur) ? cur : tabs[0];
  return [tab, (t) => { const n = new URLSearchParams(sp); n.set(param, t); setSp(n, { replace: true }); }];
}
export function Tabs({ tabs, value, onChange }: { tabs: { key: string; label: string; n?: number | null }[]; value: string; onChange: (k: string) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.key} role="tab" aria-selected={value === t.key} onClick={() => onChange(t.key)}>
          {t.label}
          {t.n ? <span className="n">{t.n}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('input, select, textarea, button.primary');
    first?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); prev?.focus(); };
  }, []);
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header>
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><X /></button>
        </header>
        <div className="body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

export function Field({ label, hint, full, children }: { label: string; hint?: string; full?: boolean; children: ReactNode }) {
  return (
    <label className={`field ${full ? 'full' : ''}`}>
      {label}
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  );
}

/** Form state with a submit that surfaces the server's own message. */
export function useForm<T extends Record<string, any>>(initial: T) {
  const [v, setV] = useState<T>(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof T) => (e: any) => setV((s) => ({ ...s, [k]: e?.target ? e.target.value : e }));
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await fn(); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return { v, setV, set, error, busy, run };
}

/** Contract value drawn as a dimensioned bar: the page's one signature element. */
export function DimensionBar({ c }: { c: { quoted: number; tender: number; certified: number; received: number; cost: number; paid_out?: number } }) {
  const whole = c.quoted || c.tender || 1;
  const w = (n: number) => `${Math.max(0, Math.min(100, (n / whole) * 100))}%`;
  const Row = ({ label, value, note }: { label: string; value: number; note?: string }) => (
    <div className="dim-row">
      <div className="lab">
        <span>{label}</span><b>{short(value)}</b><i>{note || `${pct(value, whole)}% of contract`}</i>
      </div>
      <div className="dim-line" style={{ width: w(value) }}><span /><span /></div>
    </div>
  );
  return (
    <>
      <div className="dim">
        <Row label="Contract value" value={whole} note={c.tender && c.quoted && c.tender !== c.quoted ? `estimate ${short(c.tender)}` : ' '} />
        <div className="dim-bar" role="img" aria-label={`Certified ${pct(c.certified, whole)} percent of contract, received ${pct(c.received, whole)} percent`}>
          <div className="rec" style={{ width: w(c.received) }} />
          <div className="cert" style={{ width: w(Math.max(0, c.certified - c.received)) }} />
        </div>
        <Row label="Certified in running bills" value={c.certified} />
        <Row label="Received from the client" value={c.received} />
        <Row label="Cost booked, bills and labour" value={c.cost} />
        {c.paid_out != null && <Row label="Paid out" value={c.paid_out} />}
      </div>
      <div className="dim-key">
        <span className="rec">Received</span>
        <span className="cert">Certified, not yet received</span>
        <span className="left">Work still to bill</span>
      </div>
    </>
  );
}

/** Stacked column chart. One axis, a legend for two series, hover and focus read-out. */
export function Columns({ data, series, labelOf }: {
  data: { key: string; values: number[] }[]; series: { name: string; color: string }[]; labelOf?: (key: string) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const totals = data.map((d) => d.values.reduce((s, x) => s + x, 0));
  const peak = Math.max(1, ...totals);
  // round the axis up to a tidy figure
  const unit = Math.pow(10, Math.floor(Math.log10(peak)));
  const top = Math.ceil(peak / unit) * unit;
  const lab = labelOf || monthShort;
  const money = series[0].name !== 'Workers';
  const fmt = (n: number) => (money ? short(n) : String(n));
  const h = hover != null ? data[hover] : null;
  return (
    <div className="chart">
      {series.length > 1 && (
        <div className="chart-legend">
          {series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}
        </div>
      )}
      {h && (
        <div className="chart-tip">
          <b>{lab(h.key)}{series.length > 1 ? `: ${fmt(totals[hover!])}` : ''}</b>
          {series.map((s, i) => <span key={s.name}>{s.name} {fmt(h.values[i])}<br /></span>)}
        </div>
      )}
      <div className="chart-plot" onMouseLeave={() => setHover(null)}>
        {[1, 0.5].map((f) => (
          <div key={f} className="chart-grid" style={{ bottom: `${f * 100}%` }}><span>{fmt(top * f).replace('₹', '').replace('.00', '')}</span></div>
        ))}
        {data.map((d, i) => (
          <div key={d.key} className="chart-col" tabIndex={0} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
            aria-label={`${lab(d.key)}: ${series.map((s, j) => `${s.name} ${fmt(d.values[j])}`).join(', ')}`}>
            {series.map((s, j) => ({ s, j })).reverse().map(({ s, j }) => (
              d.values[j] > 0 ? <div key={s.name} style={{ height: `${(d.values[j] / top) * 100}%`, background: s.color }} /> : null
            ))}
          </div>
        ))}
      </div>
      <div className="chart-x">{data.map((d) => <span key={d.key}>{lab(d.key)}</span>)}</div>
    </div>
  );
}

/** Downloads rows as a CSV file that opens cleanly in Excel. */
export function downloadCsv(name: string, columns: string[], rows: any[][]) {
  const cell = (x: any) => { const s = x == null ? '' : String(x); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const text = '﻿' + [columns, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  a.download = `${name}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}
