import { ReactNode, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronsUpDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { num } from '../lib/format';

type Getter<T> = (row: T) => string | number | null | undefined;
type Sort = { key: string; dir: 'asc' | 'desc' };

/**
 * Sorting and paging for a list the page already holds. The page keeps its own markup:
 * it renders `t.rows`, swaps its header cells for `t.th(...)`, and puts `t.pager` under the table.
 */
export function useTable<T>(all: T[] | null | undefined, opts: { sort: Record<string, Getter<T>>; initial?: Sort; pageSize?: number }) {
  const size = opts.pageSize ?? 50;
  const [sort, setSort] = useState<Sort | null>(opts.initial ?? null);
  const [page, setPage] = useState(0);
  const list = all ?? [];

  const sorted = useMemo(() => {
    if (!sort || !opts.sort[sort.key]) return list;
    const get = opts.sort[sort.key];
    const m = sort.dir === 'asc' ? 1 : -1;
    // blanks always go last, whichever way the column runs
    return [...list].sort((a, b) => {
      const x = get(a), y = get(b);
      const xe = x == null || x === '', ye = y == null || y === '';
      if (xe || ye) return xe === ye ? 0 : xe ? 1 : -1;
      if (typeof x === 'number' && typeof y === 'number') return (x - y) * m;
      return String(x).localeCompare(String(y), 'en-IN', { numeric: true, sensitivity: 'base' }) * m;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, sort]);

  const pages = Math.max(1, Math.ceil(sorted.length / size));
  // a new filter or sort can leave the page past the end
  useEffect(() => { if (page >= pages) setPage(0); }, [page, pages]);
  const at = Math.min(page, pages - 1);
  const rows = sorted.slice(at * size, at * size + size);

  const th = (key: string, label: ReactNode, o: { num?: boolean; className?: string } = {}) => {
    const can = Boolean(opts.sort[key]);
    const on = sort?.key === key ? sort.dir : null;
    const cls = [o.num ? 'num' : '', o.className || ''].filter(Boolean).join(' ') || undefined;
    if (!can) return <th className={cls}>{label}</th>;
    // numbers and dates read best biggest or newest first; words read A to Z
    const first: Sort['dir'] = o.num || /date|when|closed|raised|received|week/i.test(key) ? 'desc' : 'asc';
    const next = () => { setSort(on ? { key, dir: on === 'asc' ? 'desc' : 'asc' } : { key, dir: first }); setPage(0); };
    const Icon = on === 'asc' ? ArrowUp : on === 'desc' ? ArrowDown : ChevronsUpDown;
    return (
      <th className={cls} aria-sort={on === 'asc' ? 'ascending' : on === 'desc' ? 'descending' : 'none'}>
        <button type="button" className={`th-sort ${on ? 'on' : ''}`} onClick={next}>
          {label}
          <Icon aria-hidden />
        </button>
      </th>
    );
  };

  const pager = sorted.length > size ? (
    <div className="pager">
      <span>
        {num(at * size + 1)} to {num(at * size + rows.length)} of {num(sorted.length)}
      </span>
      <button type="button" className="icon-btn" disabled={at === 0} onClick={() => setPage(at - 1)} aria-label="Previous page"><ChevronLeft /></button>
      <span className="pager-n" aria-live="polite">Page {at + 1} of {pages}</span>
      <button type="button" className="icon-btn" disabled={at >= pages - 1} onClick={() => setPage(at + 1)} aria-label="Next page"><ChevronRight /></button>
    </div>
  ) : null;

  return { rows, all: sorted, th, pager, count: sorted.length };
}

/** A row of filter chips, each with how many it would show. The first option is the unfiltered view. */
export function Facets({ label, value, onChange, options }: {
  label: string; value: string; onChange: (v: string) => void; options: { key: string; label: string; n?: number | null }[];
}) {
  return (
    <div className="facets" role="group" aria-label={label}>
      {options.map((o) => (
        <button type="button" key={o.key} className="facet" aria-pressed={value === o.key} onClick={() => onChange(o.key)} disabled={o.n === 0 && value !== o.key}>
          {o.label}
          {o.n != null && <span className="facet-n">{num(o.n)}</span>}
        </button>
      ))}
    </div>
  );
}

/** Counts rows by a field, for the numbers on a set of facets. */
export function countBy<T>(rows: T[] | null | undefined, get: (r: T) => string): Record<string, number> {
  const m: Record<string, number> = {};
  for (const r of rows || []) { const k = get(r); m[k] = (m[k] || 0) + 1; }
  return m;
}
