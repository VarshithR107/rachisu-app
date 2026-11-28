import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, CheckSquare, Building2, FileText, Receipt, Banknote, BookOpen, Percent, Landmark, ShoppingCart, Boxes, Users,
  Gavel, FileSearch, Radio, BarChart3, History, Settings, Sun, Moon, Menu, Search, ChevronRight, Info, LogOut,
} from 'lucide-react';
import { api, ScopeContext, useApi, User } from './api';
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
  const nav = useNavigate();
  const loc = useLocation();

  useEffect(() => { setRailOpen(false); window.scrollTo(0, 0); }, [loc.pathname]);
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
  const onSearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const q = String(new FormData(e.currentTarget).get('q') || '').trim();
    if (q) nav(`/tenders/search?q=${encodeURIComponent(q)}`);
  };
  const L = ({ to, icon: Icon, children, count, end }: any) => (
    <NavLink to={to} end={end} className={({ isActive }) => (isActive || (to === '/tenders' && /^\/tenders\/\d+/.test(loc.pathname)) ? 'active' : '')}>
      <Icon aria-hidden /> {children} {count ? <span className="count">{count}</span> : null}
    </NavLink>
  );

  return (
    <ScopeContext.Provider value={scope}>
      <a className="skip" href="#content">Skip to content</a>
      <div className="shell">
        {railOpen && <div className="rail-scrim" onClick={() => setRailOpen(false)} />}
        <aside className={`rail ${railOpen ? 'open' : ''}`}>
          <div className="rail-brand">
            <span className="mark" aria-hidden>
              <svg viewBox="0 0 32 32" fill="none"><path d="M5 25h22M7 25V12l9-6 9 6v13" stroke="#241B00" strokeWidth="2.4" strokeLinejoin="round" /><path d="M12 25v-7h8v7" stroke="#241B00" strokeWidth="2.4" strokeLinejoin="round" /></svg>
            </span>
            <div><strong>RACHISU</strong><span>Site office</span></div>
          </div>
          <nav aria-label="Main">
            <div className="rail-group">
              <L to="/" end icon={LayoutDashboard}>Dashboard</L>
              <L to="/approvals" icon={CheckSquare} count={meta.pending.all}>Approvals</L>
            </div>
            <div className="rail-group">
              <p>Projects</p>
              <L to="/projects" end icon={Building2}>All projects</L>
              {masterId && <L to={`/projects/${masterId}`} icon={FileText}>Project master</L>}
            </div>
            <div className="rail-group">
              <p>Site</p>
              <L to="/procurement" icon={ShoppingCart}>Procurement</L>
              <L to="/inventory" icon={Boxes}>Inventory</L>
              <L to="/attendance" icon={Users}>Attendance</L>
            </div>
            <div className="rail-group">
              <p>Money</p>
              <L to="/expenses" icon={Receipt}>Expenses</L>
              <L to="/payments" icon={Banknote}>Payments</L>
              <L to="/ledger" icon={BookOpen}>Ledger</L>
              <L to="/gst" icon={Percent}>GST</L>
              <L to="/accounts" icon={Landmark}>Bank accounts</L>
            </div>
            {meta.tenders_available && (
              <div className="rail-group">
                <p>Tenders</p>
                <L to="/tenders" end icon={Gavel}>15 to 50 crore band</L>
                <L to="/tenders/search" icon={FileSearch}>Search documents</L>
                {meta.live_available && <L to="/tenders/live" icon={Radio}>Portal list</L>}
              </div>
            )}
            <div className="rail-group">
              <p>Records</p>
              <L to="/reports" icon={BarChart3}>Reports</L>
              <L to="/audit" icon={History}>Audit trail</L>
              <L to={meta.access_requests ? "/settings?tab=users" : "/settings"} icon={Settings} count={meta.access_requests}>Masters and settings</L>
            </div>
          </nav>
        </aside>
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
            {meta.tenders_available && (
              <form onSubmit={onSearch} role="search">
                <Search aria-hidden />
                <input name="q" placeholder="Search tender documents" aria-label="Search tender documents" />
              </form>
            )}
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
            <Route path="/tenders" element={<TenderBand />} />
            <Route path="/tenders/search" element={<TenderSearch />} />
            <Route path="/tenders/live" element={<TenderLive />} />
            <Route path="/tenders/:id" element={<TenderDetail />} />
            <Route path="*" element={<div className="page"><div className="nf"><b aria-hidden>404</b><h1>That page does not exist</h1><p>The link may be old, or the page was moved. Everything is still reachable from the menu.</p><NavLink className="btn primary" to="/">Go to the dashboard</NavLink></div></div>} />
          </Routes>
          </main>
        </div>
      </div>
      {toastMsg && <div className={`toast ${toastMsg.kind}`} role="status">{toastMsg.msg}</div>}
    </ScopeContext.Provider>
  );
}

const CRUMBS: [RegExp, string, string][] = [
  [/^\/$/, 'Overview', 'Dashboard'], [/^\/approvals/, 'Overview', 'Approvals'],
  [/^\/projects\/\d+/, 'Projects', 'Project master'], [/^\/projects/, 'Projects', 'All projects'],
  [/^\/procurement/, 'Site', 'Procurement'], [/^\/inventory/, 'Site', 'Inventory'], [/^\/attendance/, 'Site', 'Attendance'],
  [/^\/expenses/, 'Money', 'Expenses'], [/^\/payments/, 'Money', 'Payments'], [/^\/ledger/, 'Money', 'Ledger'],
  [/^\/gst/, 'Money', 'GST'], [/^\/accounts/, 'Money', 'Bank accounts'],
  [/^\/tenders\/search/, 'Tenders', 'Search documents'], [/^\/tenders\/live/, 'Tenders', 'Portal list'],
  [/^\/tenders\/\d+/, 'Tenders', 'Tender'], [/^\/tenders/, 'Tenders', '15 to 50 crore band'],
  [/^\/reports/, 'Records', 'Reports'], [/^\/audit/, 'Records', 'Audit trail'], [/^\/settings/, 'Records', 'Masters and settings'],
];
function crumbFor(path: string): [string, string] | null {
  const hit = CRUMBS.find(([re]) => re.test(path));
  return hit ? [hit[1], hit[2]] : null;
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
