import { KeyboardEvent as KeyEv, ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  type LucideIcon, Search, Plus, Receipt, Banknote, ShoppingCart, ClipboardList, PackageCheck, Users, Building2, Store, FileSearch, CornerDownLeft,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useScope } from '../api';

type Icon = LucideIcon;
export type Dest = { to: string; label: string; group: string; icon: Icon };
type Item = { id: string; label: string; hint?: string; group: string; icon: Icon; run: () => void };

/** The things the "New" menu and the palette can start, each opening its form on the page that owns it. */
export const CREATE: { to: string; label: string; icon: Icon }[] = [
  { to: '/expenses?new=1', label: 'Enter a bill', icon: Receipt },
  { to: '/payments?new=1', label: 'Make a payment', icon: Banknote },
  { to: '/procurement?tab=pos&new=po', label: 'Raise a purchase order', icon: ShoppingCart },
  { to: '/procurement?tab=indents&new=indent', label: 'Raise an indent', icon: ClipboardList },
  { to: '/procurement?tab=grns&new=grn', label: 'Record goods received', icon: PackageCheck },
  { to: '/attendance?tab=daily', label: 'Mark attendance', icon: Users },
];

/** Plain-word match: every word typed must start a word in the text, in any order. */
function match(text: string, q: string) {
  const words = text.toLowerCase().split(/[^a-z0-9₹]+/);
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => words.some((x) => x.startsWith(w)) || text.toLowerCase().includes(w));
}

/** Ctrl+K (or the search button) opens one box to go anywhere, start any form, or open a project or vendor. */
export function CommandPalette({ open, onClose, pages }: { open: boolean; onClose: () => void; pages: Dest[] }) {
  const { meta, setProject } = useScope();
  const nav = useNavigate();
  const reduce = useReducedMotion();
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!open) return;
    setQ(''); setAt(0);
    const prev = document.activeElement as HTMLElement | null;
    requestAnimationFrame(() => input.current?.focus());
    return () => prev?.focus();
  }, [open]);

  const items = useMemo(() => {
    const go = (to: string) => () => { onClose(); nav(to); };
    const all: Item[] = [
      ...CREATE.map((c) => ({ id: `new:${c.to}`, label: c.label, group: 'Start', icon: c.icon, run: go(c.to) })),
      ...pages.map((p) => ({ id: `go:${p.to}`, label: p.label, hint: p.group, group: 'Go to', icon: p.icon, run: go(p.to) })),
      ...meta.projects.map((p: any) => ({
        id: `p:${p.id}`, label: `${p.code}`, hint: p.name, group: 'Projects', icon: Building2,
        run: () => { onClose(); setProject(p.id); nav(`/projects/${p.id}`); },
      })),
      ...meta.vendors.map((v: any) => ({ id: `v:${v.id}`, label: v.name, hint: `Ledger, ${v.kind}`, group: 'Vendors', icon: Store, run: go(`/ledger?vendor=${v.id}`) })),
    ];
    const t = q.trim();
    if (!t) return all.filter((i) => i.group === 'Start' || i.group === 'Go to').slice(0, 14);
    const hits = all.filter((i) => match(`${i.label} ${i.hint || ''}`, t)).slice(0, 12);
    if (meta.tenders_available) {
      hits.push({ id: 'search', label: `Search tender documents for “${t}”`, group: 'Tenders', icon: FileSearch, run: go(`/tenders/search?q=${encodeURIComponent(t)}`) });
    }
    return hits;
  }, [q, meta, pages, nav, onClose, setProject]);

  useEffect(() => { setAt(0); }, [q]);
  useEffect(() => { list.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: 'nearest' }); }, [at]);

  const onKey = (e: KeyEv) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setAt((a) => Math.min(items.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); items[at]?.run(); }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'Tab') e.preventDefault(); // the box holds focus while it is open
  };

  let lastGroup = '';
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="cmd-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
          initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={reduce ? undefined : { opacity: 0 }} transition={{ duration: 0.14 }}>
          <motion.div className="cmd" role="dialog" aria-modal="true" aria-label="Go to or start something" onKeyDown={onKey}
            initial={reduce ? false : { opacity: 0, y: -8, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={reduce ? undefined : { opacity: 0, y: -6 }} transition={{ duration: 0.16, ease: [0.2, 0.8, 0.2, 1] }}>
            <div className="cmd-in">
              <Search aria-hidden />
              <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Go to a page, start a form, find a project or vendor"
                role="combobox" aria-expanded="true" aria-controls="cmd-list" aria-activedescendant={items[at] ? `cmd-${at}` : undefined} aria-label="Search" />
              <kbd>Esc</kbd>
            </div>
            <ul className="cmd-list" id="cmd-list" role="listbox" ref={list}>
              {items.length === 0 && <li className="cmd-none">Nothing matches “{q}”. Try a page name, a project code or a vendor.</li>}
              {items.map((it, i) => {
                const head = it.group !== lastGroup ? it.group : null;
                lastGroup = it.group;
                const I = it.icon;
                return (
                  <Frag key={it.id}>
                    {head && <li className="cmd-g" role="presentation">{head}</li>}
                    <li id={`cmd-${i}`} data-i={i} role="option" aria-selected={i === at} className="cmd-i" onMouseMove={() => setAt(i)} onClick={it.run}>
                      <I aria-hidden />
                      <span className="cmd-l">{it.label}</span>
                      {it.hint && <span className="cmd-h">{it.hint}</span>}
                      {i === at && <CornerDownLeft aria-hidden className="cmd-enter" />}
                    </li>
                  </Frag>
                );
              })}
            </ul>
            <div className="cmd-foot" aria-hidden><span><kbd>↑</kbd><kbd>↓</kbd> to move</span><span><kbd>Enter</kbd> to open</span></div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
const Frag = ({ children }: { children: ReactNode }) => <>{children}</>;

/** The one quick-create button in the top bar: opens the form for the common entries from any screen. */
export function NewMenu() {
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const reduce = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); box.current?.querySelector<HTMLButtonElement>('button')?.focus(); } };
    document.addEventListener('mousedown', off);
    document.addEventListener('keydown', esc);
    requestAnimationFrame(() => box.current?.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus());
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc); };
  }, [open]);
  const onKey = (e: KeyEv) => {
    const items = Array.from(box.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]') || []);
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
    if (e.key === 'Tab') setOpen(false);
  };
  return (
    <div className="newmenu" ref={box}>
      <button type="button" className="btn new-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Plus aria-hidden /><span>New</span>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div className="newmenu-pop" role="menu" aria-label="Start a new entry" onKeyDown={onKey}
            initial={reduce ? false : { opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={reduce ? undefined : { opacity: 0, y: -4 }} transition={{ duration: 0.14 }}>
            {CREATE.map((c) => {
              const I = c.icon;
              return (
                <button key={c.to} type="button" role="menuitem" onClick={() => { setOpen(false); nav(c.to); }}>
                  <I aria-hidden />{c.label}
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
