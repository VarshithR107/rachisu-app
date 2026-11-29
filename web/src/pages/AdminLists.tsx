// Settings tabs for Masters and settings: chart of accounts, dropdown lists, roles and permissions,
// feature flags, email notifications and the error log. Anyone can look; only an admin can change them.
import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, CheckCheck, ListPlus, Plus, RefreshCw } from 'lucide-react';
import { api, useApi, useScope } from '../api';
import { Empty, Field, Load, Modal, Page, Panel, Pill, useForm, useTab } from '../components/ui';
import { date } from '../lib/format';

const useIsAdmin = () => useScope().user.role === 'Admin';
const viewOnly = 'Only an admin can change this';

/** Runs a save and remembers which field the server blamed, so that input can be marked. */
function useFieldErr() {
  const [field, setField] = useState<string | undefined>();
  const wrap = (fn: () => Promise<void>) => async () => {
    setField(undefined);
    try { await fn(); } catch (e: any) { setField(e.field); throw e; }
  };
  return { field, wrap, bad: (k: string) => (field === k ? { 'aria-invalid': true as const, 'aria-describedby': 'form-err' } : {}) };
}

// ---------------------------------------------------------------- chart of accounts
export function ChartOfAccounts() {
  const s = useApi('account-heads');
  const admin = useIsAdmin();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('all');
  const [status, setStatus] = useState('active');
  const [edit, setEdit] = useState<any | null>(null);
  const { toast } = useScope();
  const flip = async (h: any) => {
    try {
      await api(`account-heads/${h.id}/status`, { body: { active: !h.active } });
      toast(h.active ? `${h.name} deactivated` : `${h.name} is active again`); s.reload();
    } catch (e: any) { toast(e.message, 'bad'); }
  };
  return (
    <Load s={s}>{(d) => {
      const needle = q.trim().toLowerCase();
      const rows = d.heads.filter((h: any) => (cat === 'all' || h.category === cat)
        && (status === 'all' || (status === 'active' ? h.active : !h.active))
        && (!needle || `${h.name} ${h.description} ${h.category}`.toLowerCase().includes(needle)));
      return (
        <>
          <div className="filters">
            <input className="grow" type="search" placeholder="Search account heads" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search account heads" />
            <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category">
              <option value="all">All categories</option>{d.categories.map((c: string) => <option key={c}>{c}</option>)}
            </select>
            <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
              <option value="active">Active</option><option value="inactive">Inactive</option><option value="all">Active and inactive</option>
            </select>
          </div>
          <Panel title="Chart of accounts" note={admin ? 'The heads every cost and income is booked under' : viewOnly}
            actions={admin && <button className="btn primary sm" onClick={() => setEdit({ name: '', category: d.categories[0], description: '' })}><Plus aria-hidden />Add an account head</button>}>
            {rows.length ? (
              <div className="tbl-wrap"><table className="tbl">
                <thead><tr><th scope="col">Account head</th><th scope="col">Category</th><th scope="col">Description</th><th scope="col">Status</th>{admin && <th scope="col"><span className="sr-only">Actions</span></th>}</tr></thead>
                <tbody>{rows.map((h: any) => (
                  <tr key={h.id} className={h.active ? '' : 'off'}>
                    <td>{h.name}</td><td>{h.category}</td><td>{h.description || <span className="muted">None</span>}</td>
                    <td>{h.active ? <Pill s="active" /> : <Pill s="" label="Inactive" />}</td>
                    {admin && <td className="nowrap">
                      <button className="btn quiet sm" onClick={() => setEdit({ ...h, description: h.description || '' })}>Edit</button>
                      <button className="btn quiet sm" onClick={() => flip(h)}>{h.active ? 'Deactivate' : 'Reactivate'}</button>
                    </td>}
                  </tr>
                ))}</tbody>
              </table></div>
            ) : (
              <Empty title={d.heads.length ? 'No account heads match' : 'No account heads yet'}>
                <p>{d.heads.length ? 'Clear the search or pick another category.' : admin ? 'Add the heads you book costs under, such as Cement or Labour charges.' : 'Ask an admin to add them.'}</p>
              </Empty>
            )}
          </Panel>
          {edit && <HeadForm row={edit} categories={d.categories} onClose={() => setEdit(null)} onDone={() => { setEdit(null); s.reload(); }} />}
        </>
      );
    }}</Load>
  );
}

function HeadForm({ row, categories, onClose, onDone }: { row: any; categories: string[]; onClose: () => void; onDone: () => void }) {
  const { toast } = useScope();
  const f = useForm(row);
  const fe = useFieldErr();
  const save = () => f.run(fe.wrap(async () => { await api('account-heads', { body: f.v }); toast(`${f.v.name} saved`); onDone(); }));
  return (
    <Modal title={row.id ? `Edit ${row.name}` : 'Add an account head'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={f.busy} onClick={save}>{row.id ? 'Save changes' : 'Add account head'}</button></>}>
      {f.error && <div className="err" id="form-err" role="alert">{f.error}</div>}
      <div className="form">
        <Field label="Name"><input value={f.v.name} onChange={f.set('name')} {...fe.bad('name')} /></Field>
        <Field label="Category"><select value={f.v.category} onChange={f.set('category')} {...fe.bad('category')}>{categories.map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Description" full hint="Optional. What gets booked here."><input value={f.v.description} onChange={f.set('description')} /></Field>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- dropdown lists
export function Dropdowns() {
  const s = useApi<any[]>('lists');
  return <Load s={s}>{(lists: any[]) => <ListsView lists={lists} reload={s.reload} />}</Load>;
}

function ListsView({ lists, reload }: { lists: any[]; reload: () => void }) {
  const admin = useIsAdmin();
  const { toast } = useScope();
  const [key, setKey] = useTab(lists.map((l) => l.key), 'list');
  const [adding, setAdding] = useState(false);
  const [value, setValue] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = lists.find((l) => l.key === key);
  useEffect(() => { setValue(''); setErr(null); }, [key]);
  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); reload(); } catch (e: any) { toast(e.message, 'bad'); } setBusy(false); };
  const add = async () => {
    setErr(null); setBusy(true);
    try { await api(`lists/${list.key}/values`, { body: { value } }); toast(`${value.trim()} added to ${list.name}`); setValue(''); reload(); } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  const group = (kind: string) => lists.filter((l) => l.kind === kind);
  const chips = (ls: any[]) => (
    <div className="chips">{ls.map((l) => (
      <button key={l.key} type="button" className="chip" aria-pressed={l.key === key} onClick={() => setKey(l.key)}>{l.name} <span className="muted">{l.values.filter((v: any) => v.active).length}</span></button>
    ))}</div>
  );
  return (
    <>
      <Panel title="Dropdown lists" note="The choices other screens offer in their dropdowns" pad
        actions={admin && <button className="btn sm" onClick={() => setAdding(true)}><ListPlus aria-hidden />New list</button>}>
        <h3 className="small muted" style={{ margin: '0 0 8px' }}>System lists</h3>
        {chips(group('system'))}
        <h3 className="small muted" style={{ margin: '16px 0 8px' }}>Custom lists</h3>
        {group('custom').length ? chips(group('custom')) : <p className="muted small">None yet. {admin ? 'Use New list to start one, for example GST rate.' : ''}</p>}
      </Panel>
      {list && (
        <Panel title={list.name} note={admin ? `${list.kind === 'system' ? 'System list' : 'Custom list'}. Inactive values stay on old entries but are not offered.` : viewOnly}>
          {admin && (
            <form className="filters" style={{ padding: '12px 16px 0' }} onSubmit={(e) => { e.preventDefault(); add(); }}>
              <input className="grow" value={value} onChange={(e) => setValue(e.target.value)} placeholder={`Add a value to ${list.name}`} aria-label={`New value for ${list.name}`}
                aria-invalid={err ? true : undefined} aria-describedby={err ? 'value-err' : undefined} />
              <button className="btn primary sm" disabled={busy || !value.trim()}><Plus aria-hidden />Add value</button>
            </form>
          )}
          {err && <div className="err" id="value-err" role="alert" style={{ margin: '10px 16px 0' }}>{err}</div>}
          {list.values.length ? (
            <div className="tbl-wrap free"><table className="tbl">
              <thead><tr><th scope="col" className="num">Order</th><th scope="col">Value</th><th scope="col">Type</th><th scope="col">Status</th>{admin && <th scope="col"><span className="sr-only">Actions</span></th>}</tr></thead>
              <tbody>{list.values.map((v: any, i: number) => (
                <tr key={v.id} className={v.active ? '' : 'off'}>
                  <td className="num">{i + 1}</td><td>{v.value}</td>
                  <td><Pill s="" label={v.kind === 'system' ? 'System' : 'Custom'} /></td>
                  <td>{v.active ? <Pill s="active" /> : <Pill s="" label="Inactive" />}</td>
                  {admin && <td className="nowrap">
                    <button className="icon-btn" style={{ display: 'inline-grid', width: 34, height: 34 }} disabled={busy || i === 0} aria-label={`Move ${v.value} up`} onClick={() => run(() => api(`lists/values/${v.id}/move`, { body: { dir: 'up' } }))}><ArrowUp aria-hidden /></button>{' '}
                    <button className="icon-btn" style={{ display: 'inline-grid', width: 34, height: 34 }} disabled={busy || i === list.values.length - 1} aria-label={`Move ${v.value} down`} onClick={() => run(() => api(`lists/values/${v.id}/move`, { body: { dir: 'down' } }))}><ArrowDown aria-hidden /></button>{' '}
                    <button className="btn quiet sm" disabled={busy} onClick={() => run(async () => { await api(`lists/values/${v.id}/status`, { body: { active: !v.active } }); toast(v.active ? `${v.value} deactivated` : `${v.value} is active again`); })}>{v.active ? 'Deactivate' : 'Reactivate'}</button>
                  </td>}
                </tr>
              ))}</tbody>
            </table></div>
          ) : <Empty title="This list is empty"><p>{admin ? 'Add the first value above.' : 'Ask an admin to add values.'}</p></Empty>}
        </Panel>
      )}
      {adding && <NewList onClose={() => setAdding(false)} onDone={(k) => { setAdding(false); reload(); setKey(k); }} />}
    </>
  );
}

function NewList({ onClose, onDone }: { onClose: () => void; onDone: (key: string) => void }) {
  const { toast } = useScope();
  const f = useForm({ name: '' });
  const fe = useFieldErr();
  const save = () => f.run(fe.wrap(async () => { const r = await api('lists', { body: f.v }); toast(`${f.v.name.trim()} list started. Add its values next.`); onDone(r.key); }));
  return (
    <Modal title="New list" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={f.busy} onClick={save}>Create list</button></>}>
      {f.error && <div className="err" id="form-err" role="alert">{f.error}</div>}
      <form className="form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="List name" full hint="For example GST rate or Site shifts"><input value={f.v.name} onChange={f.set('name')} {...fe.bad('name')} /></Field>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- roles and permissions
export function RolesPermissions() {
  const s = useApi('permissions');
  return <Load s={s}>{(d) => <Matrix d={d} reload={s.reload} />}</Load>;
}

function Matrix({ d, reload }: { d: any; reload: () => void }) {
  const admin = useIsAdmin();
  const { toast } = useScope();
  const [grants, setGrants] = useState<Record<string, string[]>>(d.grants);
  const [busy, setBusy] = useState(false);
  useEffect(() => setGrants(d.grants), [d]);
  const dirty = JSON.stringify(grants) !== JSON.stringify(d.grants);
  const toggle = (role: string, p: string) => setGrants((g) => ({ ...g, [role]: g[role].includes(p) ? g[role].filter((x) => x !== p) : [...g[role], p] }));
  const save = async () => {
    setBusy(true);
    try { await api('permissions', { method: 'PUT', body: { grants } }); toast('Permissions saved'); reload(); } catch (e: any) { toast(e.message, 'bad'); }
    setBusy(false);
  };
  return (
    <Panel title="Roles and permissions" note={admin ? 'Tick what each role may do' : viewOnly}
      actions={admin && <button className="btn primary sm" disabled={!dirty || busy} onClick={save}>Save changes</button>}>
      <div className="tbl-wrap free"><table className="tbl">
        <thead><tr><th scope="col">Permission</th>{d.roles.map((r: string) => <th scope="col" key={r} style={{ textAlign: 'center' }}>{r}</th>)}</tr></thead>
        <tbody>{d.permissions.map((p: any) => (
          <tr key={p.key}>
            <th scope="row" style={{ fontWeight: 500 }}>{p.label}</th>
            {d.roles.map((r: string) => {
              const locked = r === 'Admin';
              return (
                <td key={r} style={{ textAlign: 'center' }}>
                  <input type="checkbox" aria-label={`${r}: ${p.label}`} checked={locked || (grants[r] || []).includes(p.key)} disabled={locked || !admin}
                    onChange={() => toggle(r, p.key)} />
                </td>
              );
            })}
          </tr>
        ))}</tbody>
      </table></div>
      <p className="muted small" style={{ padding: '10px 16px 14px', margin: 0 }}>Admin always has full access and cannot be restricted.</p>
    </Panel>
  );
}

// ---------------------------------------------------------------- feature flags
export function FeatureFlags() {
  const s = useApi<any[]>('feature-flags');
  return <Load s={s}>{(rows: any[]) => <Flags rows={rows} reload={s.reload} />}</Load>;
}

function Flags({ rows, reload }: { rows: any[]; reload: () => void }) {
  const admin = useIsAdmin();
  const { toast } = useScope();
  const start = useMemo(() => Object.fromEntries(rows.map((r) => [r.key, Boolean(r.enabled)])), [rows]);
  const [on, setOn] = useState<Record<string, boolean>>(start);
  const [busy, setBusy] = useState(false);
  useEffect(() => setOn(start), [start]);
  const dirty = rows.some((r) => on[r.key] !== start[r.key]);
  const save = async () => {
    setBusy(true);
    try { await api('feature-flags', { method: 'PUT', body: { flags: on } }); toast('Feature flags saved'); reload(); } catch (e: any) { toast(e.message, 'bad'); }
    setBusy(false);
  };
  return (
    <Panel title="Feature flags" note="Gate rollout of new modules. Admin-only. All flags default off."
      actions={admin && <button className="btn primary sm" disabled={!dirty || busy} onClick={save}>Save</button>}>
      <div className="tbl-wrap free"><table className="tbl">
        <thead><tr><th scope="col">Key</th><th scope="col">Description</th><th scope="col">On</th><th scope="col">Last changed</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.key}>
            <td className="ref">{r.key}</td><td>{r.description}</td>
            <td><label className="nowrap" style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
              <input type="checkbox" role="switch" checked={on[r.key]} disabled={!admin} aria-label={`${r.key} on`} onChange={(e) => setOn((s) => ({ ...s, [r.key]: e.target.checked }))} />
              {on[r.key] ? 'On' : 'Off'}
            </label></td>
            <td className="nowrap muted">{r.updated_at ? `${date(String(r.updated_at).slice(0, 10))}, ${r.updated_by}` : ''}</td>
          </tr>
        ))}</tbody>
      </table></div>
      {!admin && <p className="muted small" style={{ padding: '10px 16px 14px', margin: 0 }}>{viewOnly}.</p>}
    </Panel>
  );
}

// ---------------------------------------------------------------- notifications
export function Notifications() {
  const s = useApi('notification-settings');
  return <Load s={s}>{(d) => <NotifyForm d={d} reload={s.reload} />}</Load>;
}

function NotifyForm({ d, reload }: { d: any; reload: () => void }) {
  const admin = useIsAdmin();
  const { toast } = useScope();
  const initial = useMemo(() => ({ email: d.email as boolean, events: Object.fromEntries(d.groups.flatMap((g: any) => g.events.map((e: any) => [e.key, e.enabled]))) as Record<string, boolean> }), [d]);
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  useEffect(() => setV(initial), [initial]);
  const dirty = JSON.stringify(v) !== JSON.stringify(initial);
  const save = async () => {
    setBusy(true);
    try { await api('notification-settings', { method: 'PUT', body: v }); toast('Notification settings saved'); reload(); } catch (e: any) { toast(e.message, 'bad'); }
    setBusy(false);
  };
  return (
    <Panel title="Email notifications" note={admin ? 'Who hears about what, by email' : viewOnly}
      actions={admin && <button className="btn primary sm" disabled={!dirty || busy} onClick={save}>Save changes</button>}>
      <div className="panel-body">
        <label className="field check-row"><span>
          <input type="checkbox" role="switch" checked={v.email} disabled={!admin} onChange={(e) => setV((s) => ({ ...s, email: e.target.checked }))} />
          Send email notifications
        </span><span className="hint">Emails are not sent from this office copy yet, as there is no mail server. Your choices are saved for when one is set up.</span></label>
      </div>
      <div className="tbl-wrap free"><table className="tbl">
        <thead><tr><th scope="col">Module</th><th scope="col">Email when</th></tr></thead>
        <tbody>{d.groups.map((g: any) => (
          <tr key={g.module} className={v.email ? '' : 'off'}>
            <th scope="row" style={{ fontWeight: 500 }}>{g.module}</th>
            <td><div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 20px' }}>{g.events.map((e: any) => (
              <label key={e.key} style={{ display: 'inline-flex', gap: 8, alignItems: 'center', minHeight: 32 }}>
                <input type="checkbox" checked={Boolean(v.events[e.key])} disabled={!admin || !v.email}
                  onChange={(ev) => setV((s) => ({ ...s, events: { ...s.events, [e.key]: ev.target.checked } }))} />
                {e.label}
              </label>
            ))}</div></td>
          </tr>
        ))}</tbody>
      </table></div>
    </Panel>
  );
}

// ---------------------------------------------------------------- error log
export function ErrorLog() {
  const [filter, setFilter] = useTab(['open', 'resolved', 'all'], 'errors');
  const s = useApi(`errors?status=${filter}`);
  const { toast } = useScope();
  const [busy, setBusy] = useState<number | null>(null);
  const resolve = async (id: number) => {
    setBusy(id);
    try { await api(`errors/${id}/resolve`, { body: {} }); toast('Marked resolved'); s.reload(); } catch (e: any) { toast(e.message, 'bad'); }
    setBusy(null);
  };
  const opts: [string, string][] = [['open', 'Open'], ['resolved', 'Resolved'], ['all', 'All']];
  return (
    <Panel title="Error log" note="Errors the app ran into on people's screens"
      actions={<div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <div className="seg" role="group" aria-label="Show errors">{opts.map(([k, l]) => (
          <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}{s.data && k !== 'all' ? ` ${s.data.counts[k]}` : ''}</button>
        ))}</div>
        <button className="btn sm" onClick={s.reload} disabled={s.loading}><RefreshCw aria-hidden />Refresh</button>
      </div>}>
      <Load s={s}>{(d) => d.rows.length ? (
        <div className="tbl-wrap"><table className="tbl">
          <thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">Where</th><th scope="col">Message</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{d.rows.map((e: any) => (
            <tr key={e.id}>
              <td className="nowrap">{date(String(e.at).slice(0, 10))} <span className="sub">{String(e.at).slice(11, 16)}</span></td>
              <td>{e.user}</td>
              <td className="ref">{e.path || <span className="muted">Not sent</span>}</td>
              <td style={{ maxWidth: 420 }}>
                {e.message}
                {e.stack && <details><summary className="muted small">Technical detail</summary><pre className="small" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: '6px 0 0' }}>{e.stack}</pre></details>}
              </td>
              <td>{e.status === 'open' ? <Pill s="open" /> : <Pill s="done" label="Resolved" />}</td>
              <td>{e.status === 'open' && <button className="btn quiet sm" disabled={busy === e.id} onClick={() => resolve(e.id)}><CheckCheck aria-hidden />Mark resolved</button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      ) : <Empty title={filter === 'open' ? 'No open errors' : 'Nothing in the log'}><p>{filter === 'open' ? 'Nothing needs looking at. Errors reported by the app show here.' : 'Errors reported by the app show here.'}</p></Empty>}</Load>
    </Panel>
  );
}

/** Not routed on its own; the tabs above live inside Masters and settings. */
export default function AdminLists() {
  return <Page title="Settings lists"><ChartOfAccounts /></Page>;
}
