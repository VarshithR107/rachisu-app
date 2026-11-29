import { KeyboardEvent as ReactKeyboardEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { X, ArrowUpRight, ArrowDownRight, Minus } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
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

export type Stat = {
  k: string; v: ReactNode; n?: ReactNode; tone?: 'due' | 'ok' | 'wait';
  /** a change against a previous period; `good` says whether this direction is welcome */
  trend?: { dir: 'up' | 'down' | 'flat'; text: string; good?: boolean };
};

/** The figures that open a screen, each on its own card with a tone rule and an optional trend. */
export function Strip({ items }: { items: Stat[] }) {
  return (
    <div className="stats">
      {items.map((i) => {
        const T = i.trend?.dir === 'up' ? ArrowUpRight : i.trend?.dir === 'down' ? ArrowDownRight : Minus;
        return (
          <div key={i.k} className={`stat ${i.tone || ''}`}>
            <div className="k">{i.k}</div>
            <div className="v">{typeof i.v === 'string' || typeof i.v === 'number' ? <Ticker value={i.v} /> : i.v}</div>
            {(i.n || i.trend) && (
              <div className="n">
                {i.trend && (
                  <span className={`trend ${i.trend.good == null ? '' : i.trend.good ? 'good' : 'bad'}`}>
                    <T aria-hidden />
                    {i.trend.text}
                  </span>
                )}
                {i.n}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Counts a figure up from zero the first time it shows, keeping the text around it ("₹40.73 Cr").
 * Under reduced motion, or for anything that is not a plain figure, it simply prints the value.
 */
export function Ticker({ value }: { value: string | number }) {
  const text = String(value);
  const m = text.match(/^(\D*?)(\d[\d,]*)(\.\d+)?(\D*)$/);
  const reduce = useReducedMotion();
  const [f, setF] = useState(reduce || !m ? 1 : 0);
  useEffect(() => {
    if (reduce || !m) { setF(1); return; }
    let raf = 0;
    const t0 = performance.now();
    const step = (t: number) => {
      const x = Math.min(1, (t - t0) / 700);
      setF(1 - Math.pow(1 - x, 3));
      if (x < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, reduce]);
  if (!m || f >= 1) return <>{text}</>;
  const [, pre, int, dec = '', post] = m;
  const whole = Number(int.replace(/,/g, '') + dec);
  const [a, b] = (whole * f).toFixed(dec ? dec.length - 1 : 0).split('.');
  const grouped = int.includes(',') ? Number(a).toLocaleString('en-IN') : a;
  return (
    <>
      <span className="sr-only">{text}</span>
      <span aria-hidden>{pre}{grouped}{b != null ? '.' + b : ''}{post}</span>
    </>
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
let tabsSeq = 0;
export function Tabs({ tabs, value, onChange }: { tabs: { key: string; label: string; n?: number | null }[]; value: string; onChange: (k: string) => void }) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  // each tab row slides its own marker, so two rows on one page never share one
  const [id] = useState(() => `tabs-${++tabsSeq}`);
  // arrow keys move between tabs, as the tab pattern expects
  const onKey = (e: ReactKeyboardEvent) => {
    const i = tabs.findIndex((t) => t.key === value);
    const j = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i - 1 + tabs.length) % tabs.length : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1;
    if (j < 0) return;
    e.preventDefault();
    onChange(tabs[j].key);
    ref.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[j]?.focus();
  };
  return (
    <div className="tabs" role="tablist" ref={ref} onKeyDown={onKey}>
      {tabs.map((t) => {
        const on = value === t.key;
        return (
          <button key={t.key} type="button" role="tab" aria-selected={on} tabIndex={on ? 0 : -1} onClick={() => onChange(t.key)}>
            {on && (reduce ? <span className="tab-ind" /> : <motion.span layoutId={id} className="tab-ind" transition={{ type: 'spring', bounce: 0.15, duration: 0.35 }} />)}
            <span className="tab-l">{t.label}</span>
            {t.n ? <span className="n">{t.n}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

/** The content under a set of tabs: the outgoing view fades away as the new one comes in. */
export function TabPanel({ k, children }: { k: string; children: ReactNode }) {
  const reduce = useReducedMotion();
  if (reduce) return <div role="tabpanel">{children}</div>;
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div key={k} role="tabpanel" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.16, ease: [0.2, 0.7, 0.2, 1] }}>
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

/** Dated groups down a line; groups marked done fill the line, so it reads as progress up to today. */
export function Timeline({ groups }: { groups: { key: string; label: ReactNode; sub?: ReactNode; done?: boolean; items: ReactNode }[] }) {
  return (
    <ol className="tl">
      {groups.map((g) => (
        <li key={g.key} className={`tl-g ${g.done ? 'done' : ''}`}>
          <div className="tl-when"><b>{g.label}</b>{g.sub && <span>{g.sub}</span>}</div>
          <div className="tl-body">{g.items}</div>
        </li>
      ))}
    </ol>
  );
}

/** A short feed of recent events; entries settle in one after another. */
export function ActivityList({ items }: { items: { key: string; icon: ReactNode; tone?: string; title: ReactNode; meta: ReactNode }[] }) {
  const reduce = useReducedMotion();
  return (
    <ul className="feed">
      {items.map((it, i) => (
        <motion.li key={it.key} initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: reduce ? 0 : i * 0.05, duration: 0.25 }}>
          <span className={`feed-ic ${it.tone || ''}`} aria-hidden>{it.icon}</span>
          <div className="feed-t">{it.title}</div>
          <div className="feed-m">{it.meta}</div>
        </motion.li>
      ))}
    </ul>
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

export function Field({ label, hint, full, suffix, children }: { label: string; hint?: string; full?: boolean; suffix?: string; children: ReactNode }) {
  return (
    <label className={`field ${full ? 'full' : ''}`}>
      {label}
      {suffix ? <span className="affix">{children}<span className="affix-s" aria-hidden>{suffix}</span></span> : children}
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
