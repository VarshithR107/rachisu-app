import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, Download } from 'lucide-react';
import { api, useApi, useScope } from '../api';
import { downloadCsv, Empty, Field, Load, Modal, Page, Panel, Pill, Strip, useForm } from '../components/ui';
import { countBy, Facets, useTable } from '../components/table';
import { date, inr, num, short, todayIso } from '../lib/format';

const TYPES = ['MATERIAL', 'SERVICE', 'NON-BILLABLE'];
const typeLabel = (t: string) => ({ MATERIAL: 'Material', SERVICE: 'Service', 'NON-BILLABLE': 'Non-billable' } as any)[t] || t;

function NewBill({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { meta, project, toast } = useScope();
  const f = useForm({ project_id: project || meta.projects[0]?.id || '', vendor_id: '', bill_date: todayIso(), type: 'MATERIAL', invoice_no: '', hsn: '', description: '', qty: '', unit: '', rate: '', gst_pct: '18' });
  const pickHsn = (code: string) => {
    const h = meta.hsn.find((x: any) => x.code === code);
    f.setV((s) => ({ ...s, hsn: code, description: h ? h.description : s.description, unit: h ? h.unit : s.unit, gst_pct: h ? String(h.gst_pct) : s.gst_pct }));
  };
  const taxable = (Number(f.v.qty) || 0) * (Number(f.v.rate) || 0);
  const gst = taxable * (Number(f.v.gst_pct) || 0) / 100;
  const save = () => f.run(async () => {
    const r = await api('expenses', { body: f.v });
    toast(`Bill entered as ${r.entry_id}. It now waits for approval.`);
    onSaved();
  });
  return (
    <Modal title="Enter a bill" onClose={onClose} footer={<>
      <span className="muted" style={{ marginRight: 'auto' }}>Taxable {inr(taxable)}, GST {inr(gst)}, total <strong>{inr(taxable + gst)}</strong></span>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" onClick={save} disabled={f.busy}>Enter bill</button>
    </>}>
      {f.error && <div className="err">{f.error}</div>}
      <div className="form">
        <Field label="Project"><select value={f.v.project_id} onChange={f.set('project_id')}>{meta.projects.map((p: any) => <option key={p.id} value={p.id}>{p.code}</option>)}</select></Field>
        <Field label="Vendor"><select value={f.v.vendor_id} onChange={f.set('vendor_id')}><option value="">Choose a vendor</option>{meta.vendors.filter((v: any) => v.kind !== 'contractor' && v.status === 'approved').map((v: any) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></Field>
        <Field label="Bill date"><input type="date" max={todayIso()} value={f.v.bill_date} onChange={f.set('bill_date')} /></Field>
        <Field label="Invoice number" hint="As printed on the bill"><input value={f.v.invoice_no} onChange={f.set('invoice_no')} /></Field>
        <Field label="Type"><select value={f.v.type} onChange={f.set('type')}>{TYPES.map((t) => <option key={t} value={t}>{typeLabel(t)}</option>)}</select></Field>
        <Field label="Material or service"><select value={f.v.hsn} onChange={(e) => pickHsn(e.target.value)}><option value="">Choose from the HSN list</option>{meta.hsn.map((h: any) => <option key={h.code} value={h.code}>{h.description} ({h.code})</option>)}</select></Field>
        <Field label="Description" full><input value={f.v.description} onChange={f.set('description')} /></Field>
        <Field label="Quantity"><input inputMode="decimal" value={f.v.qty} onChange={f.set('qty')} /></Field>
        <Field label="Unit" hint="Bag, cum, kg, nos"><input value={f.v.unit} onChange={f.set('unit')} /></Field>
        <Field label="Rate before GST" suffix="₹"><input inputMode="decimal" value={f.v.rate} onChange={f.set('rate')} /></Field>
        <Field label="GST" suffix="%"><select value={f.v.gst_pct} onChange={f.set('gst_pct')}>{['0', '5', '12', '18', '28'].map((g) => <option key={g}>{g}</option>)}</select></Field>
      </div>
    </Modal>
  );
}

export default function Expenses() {
  const { q, meta } = useScope();
  const [sp, setSp] = useSearchParams();
  const [filt, setFilt] = useState({ q: '', vendor: '', type: 'all', pay: 'all', from: '', to: '' });
  // status is filtered here rather than on the server, so each chip can show how many bills it holds
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState(false);
  const adding = sp.get('new') === '1';
  useEffect(() => { const t = setTimeout(() => setFilt((f) => ({ ...f, q: search })), 250); return () => clearTimeout(t); }, [search]);
  const qs = new URLSearchParams(Object.entries(filt).filter(([, v]) => v && v !== 'all') as any).toString();
  const s = useApi(q(`expenses${qs ? `?${qs}` : ''}`));
  const set = (k: string) => (e: any) => setFilt((f) => ({ ...f, [k]: e.target.value }));
  const close = () => { sp.delete('new'); setSp(sp, { replace: true }); };

  const rows = useMemo(() => (s.data?.rows || []).filter((e: any) => status === 'all' || e.status === status), [s.data, status]);
  const counts = countBy(s.data?.rows, (e: any) => e.status);
  const t = useTable(rows, {
    sort: { entry: (e: any) => e.id, date: (e: any) => e.bill_date, vendor: (e: any) => e.vendor, taxable: (e: any) => e.taxable, total: (e: any) => e.total, balance: (e: any) => (e.status === 'approved' ? e.balance : null) },
    initial: { key: 'date', dir: 'desc' },
  });
  const totals = useMemo(() => ({
    bills: rows.length,
    amount: rows.reduce((a: number, e: any) => a + (e.status !== 'rejected' ? e.total : 0), 0),
    outstanding: rows.reduce((a: number, e: any) => a + (e.status === 'approved' ? Math.max(0, e.balance) : 0), 0),
    pending: rows.filter((e: any) => e.status === 'pending').length,
  }), [rows]);

  const groups = useMemo(() => {
    if (!group) return null;
    const m: Record<string, any> = {};
    for (const e of t.all) {
      const g = (m[e.vendor] ||= { vendor: e.vendor, rows: [], total: 0, balance: 0 });
      g.rows.push(e); if (e.status !== 'rejected') g.total += e.total; g.balance += e.balance;
    }
    return Object.values(m).sort((a: any, b: any) => b.total - a.total);
  }, [t.all, group]);

  const Row = (e: any) => (
    <tr key={e.id}>
      <td className="ref">{e.entry_id}</td>
      <td className="nowrap">{date(e.bill_date)}</td>
      {!group && <td>{e.vendor}</td>}
      <td className="desc">{e.description}<div className="sub">Invoice {e.invoice_no}, {typeLabel(e.type).toLowerCase()}</div></td>
      <td className="num">{num(e.qty, 2)} {e.unit}</td>
      <td className="num">{inr(e.taxable)}</td>
      <td className="num">{inr(e.gst_amount)} <span className="sub">{e.gst_pct}%</span></td>
      <td className="num">{inr(e.total)}</td>
      <td className={`num ${e.balance > 0.5 ? 'due' : ''}`}>{e.status === 'approved' ? (e.balance > 0.5 ? inr(e.balance) : 'Paid') : ''}</td>
      <td><Pill s={e.status} /></td>
    </tr>
  );

  return (
    <Page title="Expenses" sub="Every vendor bill. A bill counts towards cost and becomes payable once it is approved."
      actions={<>
        <button className="btn" disabled={!rows.length} onClick={() => downloadCsv('expenses', ['Entry', 'Date', 'Vendor', 'Invoice', 'Description', 'Qty', 'Unit', 'Taxable', 'GST', 'Total', 'Balance', 'Status'],
          t.all.map((e: any) => [e.entry_id, e.bill_date, e.vendor, e.invoice_no, e.description, e.qty, e.unit, e.taxable, e.gst_amount, e.total, e.balance, e.status]))}><Download aria-hidden />Download CSV</button>
        <button className="btn primary" onClick={() => setSp({ new: '1' })}><Plus aria-hidden />Enter a bill</button>
      </>}>
      {s.data && (
        <Strip items={[
          { k: 'Bills shown', v: num(totals.bills) },
          { k: 'Value, excluding rejected', v: short(totals.amount) },
          { k: 'Still to pay', v: short(totals.outstanding), tone: totals.outstanding > 0 ? 'due' : 'ok' },
          { k: 'Waiting for approval', v: totals.pending, tone: totals.pending ? 'wait' : undefined },
        ]} />
      )}
      <div className="filters">
        <input className="grow" type="search" placeholder="Search vendor, entry, invoice or material" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search bills" />
        <select value={filt.vendor} onChange={set('vendor')} aria-label="Vendor"><option value="">All vendors</option>{meta.vendors.filter((v: any) => v.kind !== 'contractor').map((v: any) => <option key={v.id} value={v.id}>{v.name}</option>)}</select>
        <select value={filt.type} onChange={set('type')} aria-label="Type"><option value="all">All types</option>{TYPES.map((t) => <option key={t} value={t}>{typeLabel(t)}</option>)}</select>
        <select value={filt.pay} onChange={set('pay')} aria-label="Payment"><option value="all">Paid and unpaid</option><option value="unpaid">Unpaid only</option><option value="paid">Paid only</option></select>
        <label>From <input type="date" value={filt.from} onChange={set('from')} /></label>
        <label>To <input type="date" value={filt.to} onChange={set('to')} /></label>
        <label><input type="checkbox" checked={group} onChange={(e) => setGroup(e.target.checked)} /> Group by vendor</label>
      </div>
      <Facets label="Bill status" value={status} onChange={setStatus} options={[
        { key: 'all', label: 'All bills', n: s.data?.rows.length ?? null },
        { key: 'pending', label: 'Waiting', n: s.data ? counts.pending || 0 : null },
        { key: 'approved', label: 'Approved', n: s.data ? counts.approved || 0 : null },
        { key: 'rejected', label: 'Rejected', n: s.data ? counts.rejected || 0 : null },
      ]} />
      <Panel>
        <Load s={s}>
          {() => rows.length ? (
            <>
            <div className="tbl-wrap">
              <table className="tbl">
                <thead><tr>{t.th('entry', 'Entry')}{t.th('date', 'Bill date')}{!group && t.th('vendor', 'Vendor')}<th>Description</th><th className="num">Quantity</th>{t.th('taxable', 'Taxable', { num: true })}<th className="num">GST</th>{t.th('total', 'Total', { num: true })}{t.th('balance', 'Balance', { num: true })}<th>Status</th></tr></thead>
                <tbody>
                  {groups ? groups.map((g: any) => [
                    <tr className="grp" key={g.vendor}><td colSpan={6}>{g.vendor} <span className="sub">{g.rows.length} bills</span></td><td className="num">{inr(g.total)}</td><td className="num due">{g.balance > 0.5 ? inr(g.balance) : ''}</td><td /></tr>,
                    ...g.rows.map(Row),
                  ]) : t.rows.map(Row)}
                </tbody>
              </table>
            </div>
            {!group && t.pager}
            </>
          ) : <Empty title="No bills match these filters">Clear a filter, or enter a new bill.</Empty>}
        </Load>
      </Panel>
      {adding && <NewBill onClose={close} onSaved={() => { close(); s.reload(); }} />}
    </Page>
  );
}
