import { useEffect, useState } from 'react';
import { KeyRound, Mail, Plus, Smartphone, UserCheck, UserX } from 'lucide-react';
import { api, useApi, useScope } from '../api';
import { Field, Load, Modal, Page, Panel, Pill, TabPanel, Tabs, useForm, useTab } from '../components/ui';
import { acct, date, inr } from '../lib/format';
import { Workers } from './Attendance';
import { useTable } from '../components/table';
import { ChartOfAccounts, Dropdowns, ErrorLog, FeatureFlags, Notifications, RolesPermissions } from './AdminLists';

/** A modal form that posts to one masters endpoint. */
function AddForm({ title, path, initial, fields, onClose, onDone, verb = 'Save' }: {
  title: string; path: string; initial: Record<string, any>; onClose: () => void; onDone: () => void; verb?: string;
  fields: { k: string; label: string; hint?: string; full?: boolean; options?: string[] }[];
}) {
  const { toast, reloadMeta } = useScope();
  const f = useForm(initial);
  const save = () => f.run(async () => { await api(path, { body: f.v }); toast('Saved'); reloadMeta(); onDone(); });
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={f.busy} onClick={save}>{verb}</button></>}>
      {f.error && <div className="err">{f.error}</div>}
      <div className="form">
        {fields.map((x) => (
          <Field key={x.k} label={x.label} hint={x.hint} full={x.full}>
            {x.options ? <select value={f.v[x.k]} onChange={f.set(x.k)}>{x.options.map((o) => <option key={o}>{o}</option>)}</select> : <input value={f.v[x.k] ?? ''} onChange={f.set(x.k)} />}
          </Field>
        ))}
      </div>
    </Modal>
  );
}

function Company({ d, reload }: { d: any; reload: () => void }) {
  const { toast, reloadMeta } = useScope();
  const f = useForm({ legal_name: '', trade_name: '', pan: '', email: '', phone: '', address: '', ...Object.fromEntries(Object.entries(d.company).map(([k, v]) => [k, v ?? ''])) });
  const [gst, setGst] = useState<any | null>(null);
  const save = () => f.run(async () => { await api('masters/company', { method: 'PUT', body: f.v }); toast('Company details saved'); reload(); reloadMeta(); });
  return (
    <>
      <Panel title="Company" pad>
        {f.error && <div className="err">{f.error}</div>}
        <div className="form">
          <Field label="Legal name"><input value={f.v.legal_name} onChange={f.set('legal_name')} /></Field>
          <Field label="Trade name"><input value={f.v.trade_name} onChange={f.set('trade_name')} /></Field>
          <Field label="PAN"><input value={f.v.pan} onChange={f.set('pan')} /></Field>
          <Field label="Phone"><input value={f.v.phone} onChange={f.set('phone')} /></Field>
          <Field label="Email"><input type="email" value={f.v.email} onChange={f.set('email')} /></Field>
          <Field label="Registered address" full><input value={f.v.address} onChange={f.set('address')} /></Field>
        </div>
        <button className="btn primary" style={{ marginTop: 14 }} disabled={f.busy} onClick={save}>Save company details</button>
      </Panel>
      <Panel title="GST registrations" note="One per state you bill from" actions={<button className="btn primary sm" onClick={() => setGst({ gstin: '', state: '', legal_name: d.company.legal_name || '', trade_name: d.company.trade_name || '', billing_address: '', principal_place: '' })}><Plus aria-hidden />Add a GSTIN</button>}>
        <div className="tbl-wrap free"><table className="tbl">
          <thead><tr><th>State</th><th>GSTIN</th><th>Legal name</th><th>Billing address</th><th /></tr></thead>
          <tbody>{d.gstins.map((g: any) => (
            <tr key={g.id}><td>{g.state} <span className="sub">code {g.state_code}</span></td><td className="ref">{g.gstin} {g.is_default ? <Pill s="active" label="Default" /> : null}</td><td>{g.legal_name}</td><td>{g.billing_address || <span className="muted">Not entered</span>}</td>
              <td><button className="btn quiet sm" onClick={() => setGst(g)}>Edit</button></td></tr>
          ))}</tbody>
        </table></div>
      </Panel>
      {gst && <AddForm title={gst.id ? `Edit ${gst.gstin}` : 'Add a GSTIN'} path="masters/gstins" initial={gst} onClose={() => setGst(null)} onDone={() => { setGst(null); reload(); }} fields={[
        { k: 'gstin', label: 'GSTIN', hint: '15 characters' }, { k: 'state', label: 'State' }, { k: 'legal_name', label: 'Legal name' }, { k: 'trade_name', label: 'Trade name' },
        { k: 'billing_address', label: 'Billing address', full: true }, { k: 'principal_place', label: 'Principal place of business', full: true },
      ]} />}
    </>
  );
}

function PoTerms({ value, reload }: { value: string; reload: () => void }) {
  const { toast } = useScope();
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const save = async () => { try { await api('masters/po-terms', { method: 'PUT', body: { value: text } }); toast('Purchase order terms saved'); reload(); } catch (e: any) { toast(e.message, 'bad'); } };
  return (
    <Panel title="Standard purchase order terms" note="Printed on every new order" pad>
      <textarea value={text} onChange={(e) => setText(e.target.value)} style={{ minHeight: 180 }} aria-label="Purchase order terms" />
      <button className="btn primary" style={{ marginTop: 12 }} disabled={text === value} onClick={save}>Save terms</button>
    </Panel>
  );
}

const ROLES = ['Admin', 'Accountant', 'Site engineer', 'Stores'];
const phoneOut = (p: string) => (p ? `+91 ${p.slice(0, 5)} ${p.slice(5)}` : '');

/** People who asked to join from the sign-in page. An admin checks they are real before letting them in. */
function Requests({ rows, reload }: { rows: any[]; reload: () => void }) {
  const { toast, reloadMeta } = useScope();
  const [role, setRole] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState<number | null>(null);
  const act = async (r: any, verb: 'approve' | 'reject') => {
    if (verb === 'reject' && !window.confirm(`Turn down ${r.name}'s request? They can ask again later.`)) return;
    setBusy(r.id);
    try {
      await api(`masters/users/${r.id}/${verb}`, { body: { role: role[r.id] || 'Site engineer' } });
      toast(verb === 'approve' ? `${r.name} can now sign in as ${role[r.id] || 'Site engineer'}` : `${r.name}'s request turned down`);
      reload(); reloadMeta();
    } catch (e: any) { toast(e.message, 'bad'); }
    setBusy(null);
  };
  return (
    <Panel title="Asking to join" note="Check each person works with you before approving. Call them or ask the person they named.">
      <ul className="requests">{rows.map((r) => (
        <li key={r.id}>
          <div className="req-who">
            <strong>{r.name}</strong>
            <div className="signs-in">
              {r.email && <span><Mail aria-hidden />{r.email}</span>}
              {r.phone && <span><Smartphone aria-hidden />{phoneOut(r.phone)}</span>}
            </div>
            <p className="req-said">{r.request_note}</p>
            <span className="muted req-when">Asked {date(String(r.requested_at || '').slice(0, 10))}</span>
          </div>
          <div className="req-decide">
            <label className="sr-only" htmlFor={`role-${r.id}`}>Role for {r.name}</label>
            <select id={`role-${r.id}`} value={role[r.id] || 'Site engineer'} onChange={(e) => setRole((s) => ({ ...s, [r.id]: e.target.value }))}>
              {ROLES.map((x) => <option key={x}>{x}</option>)}
            </select>
            <button className="btn primary sm" disabled={busy === r.id} onClick={() => act(r, 'approve')}><UserCheck aria-hidden />Approve</button>
            <button className="btn quiet sm" disabled={busy === r.id} onClick={() => act(r, 'reject')}><UserX aria-hidden />Turn down</button>
          </div>
        </li>
      ))}</ul>
    </Panel>
  );
}

/** Who can sign in, with what, and when they last did. Only admins can change it. */
function Users({ d, onEdit, reload }: { d: any; onEdit: (row: any) => void; reload: () => void }) {
  const { user } = useScope();
  const admin = user.role === 'Admin';
  return (
    <>
      {admin && d.requests?.length > 0 && <Requests rows={d.requests} reload={reload} />}
      <Panel title="Users" note={admin ? 'People sign in with the email or mobile number entered here' : 'Only an admin can add users or reset passwords'}
        actions={admin && <button className="btn primary sm" onClick={() => onEdit({ name: '', email: '', phone: '', role: 'Site engineer', password: '' })}><Plus aria-hidden />Add a user</button>}>
        <div className="tbl-wrap free"><table className="tbl">
          <thead><tr><th>Name</th><th>Role</th><th>Signs in with</th><th>Last signed in</th><th>Status</th>{admin && <th />}</tr></thead>
          <tbody>{d.users.map((u: any) => (
            <tr key={u.id} className={u.active ? '' : 'off'}>
              <td>{u.name}{u.id === user.id && <span className="you">You</span>}</td>
              <td>{u.role}</td>
              <td><div className="signs-in">
                {u.email && <span><Mail aria-hidden />{u.email}</span>}
                {u.phone && <span><Smartphone aria-hidden />{phoneOut(u.phone)}</span>}
                {!u.email && !u.phone && <span className="muted">Nothing entered</span>}
              </div></td>
              <td className="nowrap">{u.last_login_at ? date(u.last_login_at.slice(0, 10)) : <span className="muted">Never</span>}</td>
              <td>{!u.active ? <Pill s="rejected" label="Switched off" /> : u.can_sign_in ? <Pill s="active" label="Can sign in" /> : <Pill s="pending" label="No password yet" />}</td>
              {admin && <td><button className="btn quiet sm" onClick={() => onEdit({ ...u, email: u.email || '', phone: u.phone || '', password: '', active: Boolean(u.active) })}>Edit</button></td>}
            </tr>
          ))}</tbody>
        </table></div>
      </Panel>
      <MyPassword />
    </>
  );
}

function UserForm({ row, onClose, onDone }: { row: any; onClose: () => void; onDone: () => void }) {
  const { toast, user } = useScope();
  const f = useForm(row);
  const editing = Boolean(row.id);
  const save = () => f.run(async () => {
    await api('masters/users', { body: f.v });
    toast(editing ? `${f.v.name} saved${f.v.password ? ', with the new password' : ''}` : `${f.v.name} can now sign in`);
    onDone();
  });
  return (
    <Modal title={editing ? `Edit ${row.name}` : 'Add a user'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={f.busy} onClick={save}>{editing ? 'Save changes' : 'Add user'}</button></>}>
      {f.error && <div className="err">{f.error}</div>}
      <div className="form">
        <Field label="Name"><input value={f.v.name} onChange={f.set('name')} autoComplete="off" /></Field>
        <Field label="Role"><select value={f.v.role} onChange={f.set('role')}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select></Field>
        <Field label="Email" hint="Can sign in with this"><input type="email" value={f.v.email} onChange={f.set('email')} autoComplete="off" spellCheck={false} /></Field>
        <Field label="Mobile number" hint="Or with this, 10 digits"><input type="tel" inputMode="tel" value={f.v.phone} onChange={f.set('phone')} autoComplete="off" placeholder="98450 12345" /></Field>
        <Field label={editing ? 'New password' : 'Password'} full hint={editing ? 'Leave blank to keep the current one. Setting one signs them out everywhere.' : 'At least 8 characters with letters and numbers. Tell them in person; they can change it later.'}>
          <input type="text" value={f.v.password} onChange={f.set('password')} autoComplete="new-password" spellCheck={false} />
        </Field>
        {editing && row.id !== user.id && (
          <label className="field full check-row"><span><input type="checkbox" checked={f.v.active} onChange={(e) => f.setV((s: any) => ({ ...s, active: e.target.checked }))} /> Allowed to sign in</span>
            <span className="hint">Switching this off signs them out at once. Their entries stay in the books and the audit trail.</span></label>
        )}
      </div>
    </Modal>
  );
}

function MyPassword() {
  const { toast } = useScope();
  const f = useForm({ current: '', next: '' });
  const save = () => f.run(async () => { await api('auth/password', { body: f.v }); f.setV({ current: '', next: '' }); toast('Password changed. Other devices are signed out.'); });
  return (
    <Panel title="Your password" note="Changing it signs you out on every other device" pad>
      {f.error && <div className="err">{f.error}</div>}
      <form className="form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <input type="text" autoComplete="username" hidden readOnly />
        <Field label="Current password"><input type="password" value={f.v.current} onChange={f.set('current')} autoComplete="current-password" /></Field>
        <Field label="New password" hint="At least 8 characters, letters and numbers"><input type="password" value={f.v.next} onChange={f.set('next')} autoComplete="new-password" /></Field>
        <div className="full"><button className="btn primary" disabled={f.busy || !f.v.current || !f.v.next}><KeyRound aria-hidden />Change password</button></div>
      </form>
    </Panel>
  );
}

// settings tabs that fetch their own data rather than the shared masters bundle
const SETTINGS: Record<string, () => ReturnType<typeof ErrorLog>> = {
  accounts: () => <ChartOfAccounts />, lists: () => <Dropdowns />, roles: () => <RolesPermissions />,
  flags: () => <FeatureFlags />, notify: () => <Notifications />, errors: () => <ErrorLog />,
};

export default function Masters() {
  const s = useApi('masters');
  const { user } = useScope();
  const admin = user.role === 'Admin';
  const [tab, setTab] = useTab(['company', 'vendors', 'workers', 'users', 'banks', 'hsn', 'terms', 'accounts', 'lists', 'roles', 'flags', 'notify', ...(admin ? ['errors'] : [])]);
  const [modal, setModal] = useState<any | null>(null);
  const done = () => { setModal(null); s.reload(); };
  const vt = useTable(s.data?.vendors, {
    sort: { name: (v: any) => v.name, kind: (v: any) => v.kind, state: (v: any) => v.state, bills: (v: any) => v.bills || 0, status: (v: any) => v.status },
    initial: { key: 'name', dir: 'asc' },
  });
  return (
    <Page title="Masters and settings" sub="The lists everything else picks from. Change them here once.">
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'company', label: 'Company and GST' }, { key: 'vendors', label: 'Vendors', n: s.data?.vendors.length }, { key: 'workers', label: 'Workers' }, { key: 'users', label: s.data?.requests?.length ? `Users, ${s.data.requests.length} asking` : 'Users', n: s.data?.users.length },
        { key: 'banks', label: 'Bank accounts', n: s.data?.bank_accounts.length }, { key: 'hsn', label: 'HSN codes', n: s.data?.hsn.length }, { key: 'terms', label: 'Order terms' },
        { key: 'accounts', label: 'Chart of accounts' }, { key: 'lists', label: 'Dropdowns' }, { key: 'roles', label: 'Roles and permissions' },
        { key: 'flags', label: 'Feature flags' }, { key: 'notify', label: 'Notifications' }, ...(admin ? [{ key: 'errors', label: 'Error log' }] : []),
      ]} />
<TabPanel k={tab}>
      {tab === 'workers' ? <Workers /> : SETTINGS[tab] ? SETTINGS[tab]() : (
        <Load s={s}>
          {(d) => (
            <>
              {tab === 'company' && <Company d={d} reload={s.reload} />}
              {tab === 'vendors' && (
                <Panel title="Vendors and labour teams" note="A new vendor can be billed against once approved" actions={<button className="btn primary sm" onClick={() => setModal({ kind: 'vendor', row: { name: '', kind: 'supplier', gstin: '', state: '', phone: '', pan: '', tds_pct: '0' } })}><Plus aria-hidden />Add a vendor</button>}>
                  <div className="tbl-wrap"><table className="tbl">
                    <thead><tr>{vt.th('name', 'Name')}{vt.th('kind', 'Kind')}<th>GSTIN</th>{vt.th('state', 'State')}<th>Phone</th><th className="num">TDS</th>{vt.th('bills', 'Bills', { num: true })}{vt.th('status', 'Status')}<th><span className="sr-only">Edit</span></th></tr></thead>
                    <tbody>{vt.rows.map((v: any) => (
                      <tr key={v.id}><td>{v.name}</td><td>{v.kind === 'contractor' ? 'labour team' : v.kind}</td><td className="ref">{v.gstin || <span className="muted">Unregistered</span>}</td><td>{v.state}</td><td className="nowrap">{v.phone}</td><td className="num">{v.tds_pct ? `${v.tds_pct}%` : ''}</td><td className="num">{v.bills || ''}</td><td><Pill s={v.status} /></td>
                        <td><button className="btn quiet sm" onClick={() => setModal({ kind: 'vendor', row: { ...v, tds_pct: String(v.tds_pct ?? 0) } })}>Edit</button></td></tr>
                    ))}</tbody>
                  </table></div>
                  {vt.pager}
                </Panel>
              )}
              {tab === 'users' && <Users d={d} reload={s.reload} onEdit={(row: any) => setModal({ kind: 'user', row })} />}
              {tab === 'banks' && (
                <Panel title="Bank accounts" actions={<button className="btn primary sm" onClick={() => setModal({ kind: 'bank' })}><Plus aria-hidden />Add an account</button>}>
                  <div className="tbl-wrap free"><table className="tbl">
                    <thead><tr><th>Bank</th><th>Account</th><th>IFSC</th><th>Used for</th><th className="num">Opening balance</th></tr></thead>
                    <tbody>{d.bank_accounts.map((b: any) => <tr key={b.id}><td>{b.bank}</td><td className="ref">{acct(b.account_no)}</td><td>{b.ifsc}</td><td>{b.label}</td><td className="num">{inr(b.opening_balance)}</td></tr>)}</tbody>
                  </table></div>
                </Panel>
              )}
              {tab === 'hsn' && (
                <Panel title="HSN and SAC codes" note="Sets the unit and GST rate when a bill or order line is entered" actions={<button className="btn primary sm" onClick={() => setModal({ kind: 'hsn' })}><Plus aria-hidden />Add a code</button>}>
                  <div className="tbl-wrap"><table className="tbl">
                    <thead><tr><th>Code</th><th>Material or service</th><th>Unit</th><th className="num">GST</th></tr></thead>
                    <tbody>{d.hsn.map((h: any) => <tr key={h.code}><td className="ref">{h.code}</td><td>{h.description}</td><td>{h.unit}</td><td className="num">{h.gst_pct}%</td></tr>)}</tbody>
                  </table></div>
                </Panel>
              )}
              {tab === 'terms' && <PoTerms value={d.po_terms} reload={s.reload} />}
            </>
          )}
        </Load>
      )}
</TabPanel>
      {modal?.kind === 'vendor' && <AddForm title={modal.row.id ? `Edit ${modal.row.name}` : 'Add a vendor'} path="masters/vendors" initial={modal.row} onClose={() => setModal(null)} onDone={done} verb={modal.row.id ? 'Save changes' : 'Add vendor'} fields={[
        { k: 'name', label: 'Name', full: true }, { k: 'kind', label: 'Kind', options: ['supplier', 'service', 'contractor'], hint: 'Contractor means a labour team' }, { k: 'gstin', label: 'GSTIN', hint: 'Leave blank if unregistered' },
        { k: 'state', label: 'State' }, { k: 'phone', label: 'Phone' }, { k: 'pan', label: 'PAN' }, { k: 'tds_pct', label: 'TDS to deduct (%)' },
      ]} />}
      {modal?.kind === 'user' && <UserForm row={modal.row} onClose={() => setModal(null)} onDone={done} />}
      {modal?.kind === 'bank' && <AddForm title="Add a bank account" path="masters/bank-accounts" initial={{ bank: '', account_no: '', ifsc: '', label: '', opening_balance: '' }} onClose={() => setModal(null)} onDone={done} verb="Add account" fields={[
        { k: 'bank', label: 'Bank' }, { k: 'account_no', label: 'Account number', hint: 'Digits only' }, { k: 'ifsc', label: 'IFSC' }, { k: 'label', label: 'Used for' }, { k: 'opening_balance', label: 'Opening balance (₹)' },
      ]} />}
      {modal?.kind === 'hsn' && <AddForm title="Add an HSN or SAC code" path="masters/hsn" initial={{ code: '', description: '', unit: '', gst_pct: '18' }} onClose={() => setModal(null)} onDone={done} verb="Add code" fields={[
        { k: 'code', label: 'Code', hint: '4 to 8 digits' }, { k: 'gst_pct', label: 'GST %', options: ['0', '5', '12', '18', '28'] }, { k: 'description', label: 'Material or service', full: true }, { k: 'unit', label: 'Unit' },
      ]} />}
    </Page>
  );
}
