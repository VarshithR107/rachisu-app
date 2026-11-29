import { useCallback, useEffect, useMemo, useState } from 'react';
import { NavLink, Route, Routes, useLocation } from 'react-router-dom';
import {
  LayoutDashboard, CheckSquare, Building2, FileText, Receipt, Banknote, BookOpen, Percent, Landmark, ShoppingCart, Boxes, Users,
  Gavel, FileSearch, Radio, BarChart3, History, Settings, MessageSquare, Camera, Image, FileStack, ListChecks, FolderOpen, Truck, PenLine, KeyRound, Sun, Moon, Menu, Search, ChevronRight, Info, LogOut, PanelLeftClose, PanelLeftOpen,
} from 'lucide-react';
import { api, ScopeContext, useApi, User } from './api';
import { CommandPalette, Dest, NewMenu } from './components/Command';
import SignIn from './pages/SignIn';
import Dashboard from './pages/Dashboard';
import Projects from './pages/Projects';
import ProjectMaster from './pages/ProjectMaster';
import Expenses from './pages/Expenses';
import Approvals from './pages/Approvals';
import Procurement from './pages/Procurement';
import Attendance from './pages/Attendance';
import Payments from './pages/Payments';
import Inventory from './pages/Inventory';
import Ledger from './pages/Ledger';
import Reports from './pages/Reports';
import Gst from './pages/Gst';
import Accounts from './pages/Accounts';
import Audit from './pages/Audit';
import Masters from './pages/Masters';
import SiteNotes from './pages/SiteNotes';
import Photos from './pages/Photos';
import Capture from './pages/Capture';
import RaBills from './pages/RaBills';
import Boq from './pages/Boq';
import Documents from './pages/Documents';
import EwayBills from './pages/EwayBills';
import Letters from './pages/Letters';
import Security from './pages/Security';
import { TenderBand, TenderDetail, TenderSearch, TenderLive } from './pages/Tenders';

type Auth = { user: User | null; needs_setup: boolean; office: string };

/** Asks the server who is signed in, and shows the sign-in screen until someone is. */
export default function App() {
  const [auth, setAuth] = useState<Auth | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const check = useCallback(() => {
    api<Auth>('auth/status').then((a) => { setAuth(a); setFailed(null); }).catch((e) => setFailed(e.message));
  }, []);
  useEffect(check, [check]);
  // any API call that finds the session gone sends everyone back to sign in
  useEffect(() => {
    const out = () => setAuth((a) => (a?.user ? { ...a, user: null, needs_setup: false } : a));
    window.addEventListener('rachisu:signed-out', out);
    return () => window.removeEventListener('rachisu:signed-out', out);
  }, []);
  const signOut = useCallback(async () => {
    try { await api('auth/logout', { method: 'POST' }); } catch { /* the cookie is cleared either way on next check */ }
    check();
  }, [check]);

  if (failed && !auth) return <div className="page"><div className="err">{failed}</div></div>;
  if (!auth) return <div className="boot"><span className="mark" /><span>Opening the site office…</span></div>;
  if (!auth.user) return <SignIn setup={auth.needs_setup} office={auth.office} onSignedIn={(user) => setAuth({ ...auth, user, needs_setup: false })} />;
  return <Office key={auth.user.id} user={auth.user} signOut={signOut} />;
}

function Office({ user, signOut }: { user: User; signOut: () => void }) {
  const [project, setProjectState] = useState<number | null>(() => {
    try { const v = localStorage.getItem('rachisu-project'); return v ? Number(v) : null; } catch { return null; }
  });
  const metaPath = `meta${project ? `?project=${project}` : ''}`;
  const { data: meta, error, reload: reloadMeta } = useApi(metaPath);
  const [toastMsg, setToast] = useState<{ msg: string; kind: string } | null>(null);
  const [railOpen, setRailOpen] = useState(false);
  const [theme, setTheme] = useState<string>(() => document.documentElement.dataset.theme
    || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  const loc = useLocation();
  const [cmd, setCmd] = useState(false);
  const closeCmd = useCallback(() => setCmd(false), []);
  // the menu folds to icons on request, and starts folded on narrower laptops
  const [slim, setSlim] = useState<boolean>(() => {
    try { const v = localStorage.getItem('rachisu-rail'); if (v) return v === 'slim'; } catch { /* private window */ }
    return window.matchMedia('(max-width: 1100px) and (min-width: 861px)').matches;
  });
  const toggleSlim = () => setSlim((s) => {
    try { localStorage.setItem('rachisu-rail', s ? 'wide' : 'slim'); } catch { /* private window */ }
    return !s;
  });

  // a folded menu names each icon beside it on hover or focus; the label sits outside the rail so its scroll box cannot clip it
  const [tip, setTip] = useState<{ label: string; top: number } | null>(null);
  const tipFor = (label: string) => {
    if (!slim || !label) return {};
    const show = (e: { currentTarget: HTMLElement }) => { const r = e.currentTarget.getBoundingClientRect(); setTip({ label, top: r.top + r.height / 2 }); };
    return { onMouseEnter: show, onFocus: show, onMouseLeave: () => setTip(null), onBlur: () => setTip(null) };
  };

  useEffect(() => { setRailOpen(false); setTip(null); window.scrollTo(0, 0); }, [loc.pathname]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setCmd((o) => !o); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToast(null), toastMsg.kind === 'bad' ? 6000 : 3500);
    return () => clearTimeout(t);
  }, [toastMsg]);

  // a remembered project that no longer exists falls back to all projects
  useEffect(() => {
    if (meta && project && !meta.projects.some((p: any) => p.id === project)) setProject(null);
  }, [meta]);

  const setProject = useCallback((id: number | null) => {
    setProjectState(id);
    try { id ? localStorage.setItem('rachisu-project', String(id)) : localStorage.removeItem('rachisu-project'); } catch { /* private window */ }
  }, []);
  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('rachisu-theme', next); } catch { /* private window */ }
    setTheme(next);
  };

  const scope = useMemo(() => ({
    meta, project, setProject, reloadMeta, user, signOut,
    q: (path: string) => (project ? `${path}${path.includes('?') ? '&' : '?'}project=${project}` : path),
    toast: (msg: string, kind: 'ok' | 'bad' = 'ok') => setToast({ msg, kind }),
  }), [meta, project, reloadMeta, setProject, user, signOut]);

  if (error && !meta) return <div className="page"><div className="err">{error}</div></div>;
  if (!meta) return <div className="boot"><span className="mark" /><span>Opening the site office…</span></div>;

  const masterId = project || meta.projects[0]?.id;
  const crumb = crumbFor(loc.pathname);
  const groups = railGroups(meta, masterId);
  const pages: Dest[] = groups.flatMap((g) => g.links.map((l) => ({ to: l.to, label: l.label, group: g.title || 'Overview', icon: l.icon })));
  const isActive = (to: string, end?: boolean) => {
    const path = to.split('?')[0];
    if (path === '/tenders' && /^\/tenders\/\d+/.test(loc.pathname)) return true;
    return end ? loc.pathname === path : loc.pathname === path || loc.pathname.startsWith(path + '/');
  };

  return (
    <ScopeContext.Provider value={scope}>
      <a className="skip" href="#content">Skip to content</a>
      <div className={`shell ${slim ? 'slim' : ''}`}>
        {railOpen && <div className="rail-scrim" onClick={() => setRailOpen(false)} />}
        <aside className={`rail ${railOpen ? 'open' : ''}`}>
          <div className="rail-brand">
            <span className="mark" aria-hidden>
              <svg viewBox="0 0 32 32" fill="none"><path d="M5 25h22M7 25V12l9-6 9 6v13" stroke="#241B00" strokeWidth="2.4" strokeLinejoin="round" /><path d="M12 25v-7h8v7" stroke="#241B00" strokeWidth="2.4" strokeLinejoin="round" /></svg>
            </span>
            <div className="rail-name"><strong>RACHISU</strong><span>Site office</span></div>
          </div>
          <nav aria-label="Main">
            {groups.map((g, gi) => (
              <div className="rail-group" key={gi}>
                {g.title && <p>{g.title}</p>}
                {g.links.map((l) => {
                  const on = isActive(l.to, l.end);
                  const I = l.icon;
                  return (
                    <NavLink key={l.label} to={l.to} end={l.end} className={on ? 'active' : ''} aria-current={on ? 'page' : undefined} {...tipFor(l.label)}>
                      <I aria-hidden />
                      <span className="rail-l">{l.label}</span>
                      {l.count ? <span className="count" aria-label={`${l.count} waiting`}>{l.count}</span> : null}
                    </NavLink>
                  );
                })}
              </div>
            ))}
          </nav>
          <button type="button" className="rail-fold" onClick={toggleSlim} aria-pressed={slim} aria-label={slim ? 'Show menu labels' : 'Fold menu to icons'} {...tipFor(slim ? 'Show menu labels' : '')}>
            {slim ? <PanelLeftOpen aria-hidden /> : <PanelLeftClose aria-hidden />}
            <span className="rail-l">Fold menu</span>
          </button>
        </aside>
        {slim && tip && <div className="rail-tip" style={{ top: tip.top }} aria-hidden>{tip.label}</div>}
        <div className="main">
          <header className="top">
            <button className="icon-btn menu-btn" onClick={() => setRailOpen(true)} aria-label="Open menu"><Menu /></button>
            <div className="scope">
              <label htmlFor="scope">Showing</label>
              <select id="scope" value={project ?? ''} onChange={(e) => setProject(e.target.value ? Number(e.target.value) : null)}>
                <option value="">All projects</option>
                {meta.projects.map((p: any) => <option key={p.id} value={p.id}>{p.code}</option>)}
              </select>
            </div>
            {crumb && <nav className="crumb" aria-label="You are here"><span>{crumb[0]}</span><ChevronRight aria-hidden /><b>{crumb[1]}</b></nav>}
            <div className="spacer" />
            <button type="button" className="find" onClick={() => setCmd(true)} aria-label="Search and jump to (Ctrl K)" aria-keyshortcuts="Control+K">
              <Search aria-hidden />
              <span className="find-t">Search or jump to</span>
              <kbd>Ctrl K</kbd>
            </button>
            <NewMenu />
            <button className="icon-btn" onClick={toggleTheme} aria-label={theme === 'dark' ? 'Use light theme' : 'Use dark theme'}>
              {theme === 'dark' ? <Sun /> : <Moon />}
            </button>
            <div className="who">
              <span className="avatar" aria-hidden>{initials(user.name)}</span>
              <span className="who-name"><b>{user.name}</b><small>{user.role}</small></span>
              <button className="icon-btn" onClick={signOut} aria-label={`Sign out ${user.name}`} title="Sign out"><LogOut /></button>
            </div>
          </header>
          {meta.data_kind === 'demonstration' && (
            <div className="demo"><Info aria-hidden />Bills, payments, attendance and bank lines here are sample entries. The project record, NIT facts and milestones are real.</div>
          )}
          <main id="content" tabIndex={-1}>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/approvals" element={<Approvals />} />
            <Route path="/projects" element={<Projects />} />
            <Route path="/projects/:id" element={<ProjectMaster />} />
            <Route path="/expenses" element={<Expenses />} />
            <Route path="/procurement" element={<Procurement />} />
            <Route path="/attendance" element={<Attendance />} />
            <Route path="/payments" element={<Payments />} />
            <Route path="/inventory" element={<Inventory />} />
            <Route path="/ledger" element={<Ledger />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/gst" element={<Gst />} />
            <Route path="/accounts" element={<Accounts />} />
            <Route path="/audit" element={<Audit />} />
            <Route path="/settings" element={<Masters />} />
            <Route path="/site-notes" element={<SiteNotes />} />
            <Route path="/photos" element={<Photos />} />
            <Route path="/capture" element={<Capture />} />
            <Route path="/ra-bills" element={<RaBills />} />
            <Route path="/boq" element={<Boq />} />
            <Route path="/documents" element={<Documents />} />
            <Route path="/documents/eway-bills" element={<EwayBills />} />
            <Route path="/documents/letters" element={<Letters />} />
            <Route path="/account/security" element={<Security />} />
            <Route path="/tenders" element={<TenderBand />} />
            <Route path="/tenders/search" element={<TenderSearch />} />
            <Route path="/tenders/live" element={<TenderLive />} />
            <Route path="/tenders/:id" element={<TenderDetail />} />
            <Route path="*" element={<div className="page"><div className="nf"><b aria-hidden>404</b><h1>That page does not exist</h1><p>The link may be old, or the page was moved. Everything is still reachable from the menu.</p><NavLink className="btn primary" to="/">Go to the dashboard</NavLink></div></div>} />
          </Routes>
          </main>
        </div>
      </div>
      <CommandPalette open={cmd} onClose={closeCmd} pages={pages} />
      {toastMsg && <div className={`toast ${toastMsg.kind}`} role="status">{toastMsg.msg}</div>}
    </ScopeContext.Provider>
  );
}

type RailLink = { to: string; label: string; icon: any; end?: boolean; count?: number };
/** The menu, kept as one list so the rail and the command palette always agree. */
function railGroups(meta: any, masterId: number | undefined): { title?: string; links: RailLink[] }[] {
  return [
    { links: [
      { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
      { to: '/approvals', label: 'Approvals', icon: CheckSquare, count: meta.pending.all },
    ] },
    { title: 'Projects', links: [
      { to: '/projects', label: 'All projects', icon: Building2, end: true },
      ...(masterId ? [{ to: `/projects/${masterId}`, label: 'Project master', icon: FileText }] : []),
    ] },
    { title: 'Site', links: [
      { to: '/procurement', label: 'Procurement', icon: ShoppingCart },
      { to: '/inventory', label: 'Inventory', icon: Boxes },
      { to: '/attendance', label: 'Attendance', icon: Users },
      { to: '/site-notes', label: 'Site notes', icon: MessageSquare, count: meta.unacked_notes },
      { to: '/capture', label: 'Quick capture', icon: Camera },
      { to: '/photos', label: 'Photos', icon: Image },
    ] },
    { title: 'Billing', links: [
      { to: '/ra-bills', label: 'Running bills', icon: FileStack },
      { to: '/boq', label: 'BOQ and estimates', icon: ListChecks },
    ] },
    { title: 'Documents', links: [
      { to: '/documents', label: 'Document store', icon: FolderOpen, end: true },
      { to: '/documents/eway-bills', label: 'E-way bills', icon: Truck },
      { to: '/documents/letters', label: 'Letters', icon: PenLine },
    ] },
    { title: 'Money', links: [
      { to: '/expenses', label: 'Expenses', icon: Receipt },
      { to: '/payments', label: 'Payments', icon: Banknote },
      { to: '/ledger', label: 'Ledger', icon: BookOpen },
      { to: '/gst', label: 'GST', icon: Percent },
      { to: '/accounts', label: 'Bank accounts', icon: Landmark },
    ] },
    ...(meta.tenders_available ? [{ title: 'Tenders', links: [
      { to: '/tenders', label: '15 to 50 crore band', icon: Gavel, end: true },
      { to: '/tenders/search', label: 'Search documents', icon: FileSearch },
      ...(meta.live_available ? [{ to: '/tenders/live', label: 'Portal list', icon: Radio }] : []),
    ] }] : []),
    { title: 'Records', links: [
      { to: '/reports', label: 'Reports', icon: BarChart3 },
      { to: '/audit', label: 'Audit trail', icon: History },
      { to: meta.access_requests ? '/settings?tab=users' : '/settings', label: 'Masters and settings', icon: Settings, count: meta.access_requests },
      { to: '/account/security', label: 'My password', icon: KeyRound },
    ] },
  ];
}

const CRUMBS: [RegExp, string, string][] = [
  [/^\/$/, 'Overview', 'Dashboard'], [/^\/approvals/, 'Overview', 'Approvals'],
  [/^\/projects\/\d+/, 'Projects', 'Project master'], [/^\/projects/, 'Projects', 'All projects'],
  [/^\/procurement/, 'Site', 'Procurement'], [/^\/inventory/, 'Site', 'Inventory'], [/^\/attendance/, 'Site', 'Attendance'],
  [/^\/expenses/, 'Money', 'Expenses'], [/^\/payments/, 'Money', 'Payments'], [/^\/ledger/, 'Money', 'Ledger'],
  [/^\/gst/, 'Money', 'GST'], [/^\/accounts/, 'Money', 'Bank accounts'],
  [/^\/tenders\/search/, 'Tenders', 'Search documents'], [/^\/tenders\/live/, 'Tenders', 'Portal list'],
  [/^\/tenders\/\d+/, 'Tenders', 'Tender'], [/^\/tenders/, 'Tenders', '15 to 50 crore band'],
  [/^\/site-notes/, 'Site', 'Site notes'], [/^\/capture/, 'Site', 'Quick capture'], [/^\/photos/, 'Site', 'Photos'],
  [/^\/ra-bills/, 'Billing', 'Running bills'], [/^\/boq/, 'Billing', 'BOQ and estimates'],
  [/^\/documents\/eway-bills/, 'Documents', 'E-way bills'], [/^\/documents\/letters/, 'Documents', 'Letters'], [/^\/documents/, 'Documents', 'Document store'],
  [/^\/account\/security/, 'Records', 'My password'],
  [/^\/reports/, 'Records', 'Reports'], [/^\/audit/, 'Records', 'Audit trail'], [/^\/settings/, 'Records', 'Masters and settings'],
];
function crumbFor(path: string): [string, string] | null {
  const hit = CRUMBS.find(([re]) => re.test(path));
  return hit ? [hit[1], hit[2]] : null;
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
