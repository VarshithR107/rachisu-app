import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { api, useApi, useScope } from '../api';
import { Field, Load, Modal, Page, Panel, Pill, Tabs, useForm, useTab } from '../components/ui';
import { acct, inr } from '../lib/format';
import { Workers } from './Attendance';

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

export default function Masters() {
  const s = useApi('masters');
  const [tab, setTab] = useTab(['company', 'vendors', 'workers', 'users', 'banks', 'hsn', 'terms']);
  const [modal, setModal] = useState<any | null>(null);
  const done = () => { setModal(null); s.reload(); };
  return (
    <Page title="Masters and settings" sub="The lists everything else picks from. Change them here once.">
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'company', label: 'Company and GST' }, { key: 'vendors', label: 'Vendors', n: s.data?.vendors.length }, { key: 'workers', label: 'Workers' }, { key: 'users', label: 'Users', n: s.data?.users.length },
        { key: 'banks', label: 'Bank accounts', n: s.data?.bank_accounts.length }, { key: 'hsn', label: 'HSN codes', n: s.data?.hsn.length }, { key: 'terms', label: 'Order terms' },
      ]} />
      {tab === 'workers' ? <Workers /> : (
        <Load s={s}>
          {(d) => (
            <>
              {tab === 'company' && <Company d={d} reload={s.reload} />}
              {tab === 'vendors' && (
                <Panel title="Vendors and labour teams" note="A new vendor can be billed against once approved" actions={<button className="btn primary sm" onClick={() => setModal({ kind: 'vendor', row: { name: '', kind: 'supplier', gstin: '', state: '', phone: '', pan: '', tds_pct: '0' } })}><Plus aria-hidden />Add a vendor</button>}>
                  <div className="tbl-wrap"><table className="tbl">
                    <thead><tr><th>Name</th><th>Kind</th><th>GSTIN</th><th>State</th><th>Phone</th><th className="num">TDS</th><th className="num">Bills</th><th>Status</th><th /></tr></thead>
                    <tbody>{d.vendors.map((v: any) => (
                      <tr key={v.id}><td>{v.name}</td><td>{v.kind === 'contractor' ? 'labour team' : v.kind}</td><td className="ref">{v.gstin || <span className="muted">Unregistered</span>}</td><td>{v.state}</td><td className="nowrap">{v.phone}</td><td className="num">{v.tds_pct ? `${v.tds_pct}%` : ''}</td><td className="num">{v.bills || ''}</td><td><Pill s={v.status} /></td>
                        <td><button className="btn quiet sm" onClick={() => setModal({ kind: 'vendor', row: { ...v, tds_pct: String(v.tds_pct ?? 0) } })}>Edit</button></td></tr>
                    ))}</tbody>
                  </table></div>
                </Panel>
              )}
              {tab === 'users' && (
                <Panel title="Users" note="Names used in the audit trail. This build has no sign-in." actions={<button className="btn primary sm" onClick={() => setModal({ kind: 'user' })}><Plus aria-hidden />Add a user</button>}>
                  <div className="tbl-wrap free"><table className="tbl">
                    <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Email</th></tr></thead>
                    <tbody>{d.users.map((u: any) => <tr key={u.id}><td>{u.name}</td><td className="ref">{u.username}</td><td>{u.role}</td><td>{u.email || <span className="muted">Not entered</span>}</td></tr>)}</tbody>
                  </table></div>
                </Panel>
              )}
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
      {modal?.kind === 'vendor' && <AddForm title={modal.row.id ? `Edit ${modal.row.name}` : 'Add a vendor'} path="masters/vendors" initial={modal.row} onClose={() => setModal(null)} onDone={done} verb={modal.row.id ? 'Save changes' : 'Add vendor'} fields={[
        { k: 'name', label: 'Name', full: true }, { k: 'kind', label: 'Kind', options: ['supplier', 'service', 'contractor'], hint: 'Contractor means a labour team' }, { k: 'gstin', label: 'GSTIN', hint: 'Leave blank if unregistered' },
        { k: 'state', label: 'State' }, { k: 'phone', label: 'Phone' }, { k: 'pan', label: 'PAN' }, { k: 'tds_pct', label: 'TDS to deduct (%)' },
      ]} />}
      {modal?.kind === 'user' && <AddForm title="Add a user" path="masters/users" initial={{ name: '', username: '', role: 'Site engineer', email: '' }} onClose={() => setModal(null)} onDone={done} verb="Add user" fields={[
        { k: 'name', label: 'Name' }, { k: 'username', label: 'Username' }, { k: 'role', label: 'Role', options: ['Admin', 'Accountant', 'Site engineer', 'Stores'] }, { k: 'email', label: 'Email' },
      ]} />}
      {modal?.kind === 'bank' && <AddForm title="Add a bank account" path="masters/bank-accounts" initial={{ bank: '', account_no: '', ifsc: '', label: '', opening_balance: '' }} onClose={() => setModal(null)} onDone={done} verb="Add account" fields={[
        { k: 'bank', label: 'Bank' }, { k: 'account_no', label: 'Account number', hint: 'Digits only' }, { k: 'ifsc', label: 'IFSC' }, { k: 'label', label: 'Used for' }, { k: 'opening_balance', label: 'Opening balance (₹)' },
      ]} />}
      {modal?.kind === 'hsn' && <AddForm title="Add an HSN or SAC code" path="masters/hsn" initial={{ code: '', description: '', unit: '', gst_pct: '18' }} onClose={() => setModal(null)} onDone={done} verb="Add code" fields={[
        { k: 'code', label: 'Code', hint: '4 to 8 digits' }, { k: 'gst_pct', label: 'GST %', options: ['0', '5', '12', '18', '28'] }, { k: 'description', label: 'Material or service', full: true }, { k: 'unit', label: 'Unit' },
      ]} />}
    </Page>
  );
}
