import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { api, useApi, useScope } from '../api';
import { Empty, Field, Load, Modal, Page, Panel, Strip, useForm } from '../components/ui';
import { countBy, Facets, useTable } from '../components/table';
import { acct, date, inr, short, todayIso } from '../lib/format';

function MakePayment({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { meta, project, q, toast } = useScope();
  const f = useForm({ vendor_id: '', amount: '', pay_date: todayIso(), mode: 'Bank Transfer', transfer_type: 'NEFT', bank_account_id: meta.bank_accounts[0]?.id || '', utr: '', received_by: '', note: '' });
  const open = useApi(f.v.vendor_id ? q(`vendors/${f.v.vendor_id}/open-bills`) : null);
  const amount = Number(f.v.amount) || 0;
  // preview of oldest-first allocation, the same rule the server applies
  const plan = useMemo(() => {
    let left = amount;
    return (open.data?.rows || []).map((b: any) => { const take = Math.min(left, b.balance); left = Math.round((left - take) * 100) / 100; return { ...b, take }; });
  }, [open.data, amount]);
  const advance = open.data ? Math.max(0, Math.round((amount - open.data.outstanding) * 100) / 100) : 0;
  const save = () => f.run(async () => {
    const r = await api('payments', { body: { ...f.v, amount, project_id: project } });
    toast(`${r.payment_id} recorded`);
    onSaved();
  });
  return (
    <Modal wide title="Make a payment" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" onClick={save} disabled={f.busy}>Record payment{amount ? ` of ${inr(amount)}` : ''}</button>
    </>}>
      {f.error && <div className="err">{f.error}</div>}
      <div className="form">
        <Field label="Vendor"><select value={f.v.vendor_id} onChange={f.set('vendor_id')}><option value="">Choose a vendor</option>{meta.vendors.filter((v: any) => v.kind !== 'contractor').map((v: any) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></Field>
        <Field label="Amount" suffix="₹" hint={open.data ? `${inr(open.data.outstanding)} is owed on approved bills` : undefined}><input inputMode="decimal" value={f.v.amount} onChange={f.set('amount')} /></Field>
        <Field label="Payment date"><input type="date" max={todayIso()} value={f.v.pay_date} onChange={f.set('pay_date')} /></Field>
        <Field label="Mode"><select value={f.v.mode} onChange={f.set('mode')}>{['Bank Transfer', 'Cheque', 'UPI', 'Credit Card', 'Cash'].map((m) => <option key={m}>{m}</option>)}</select></Field>
        {f.v.mode !== 'Cash' && <Field label="Paid from"><select value={f.v.bank_account_id} onChange={f.set('bank_account_id')}>{meta.bank_accounts.map((b: any) => <option key={b.id} value={b.id}>{b.bank}, {acct(b.account_no)}</option>)}</select></Field>}
        {f.v.mode === 'Bank Transfer' && <Field label="Transfer type"><select value={f.v.transfer_type} onChange={f.set('transfer_type')}>{['NEFT', 'RTGS', 'IMPS'].map((m) => <option key={m}>{m}</option>)}</select></Field>}
        {f.v.mode !== 'Cash' && <Field label="UTR or cheque number" hint="Used to match this payment to the bank statement"><input value={f.v.utr} onChange={f.set('utr')} /></Field>}
        <Field label="Received by"><input value={f.v.received_by} onChange={f.set('received_by')} /></Field>
        <Field label="Note" full><input value={f.v.note} onChange={f.set('note')} /></Field>
      </div>
      {f.v.vendor_id && open.data && (
        <div style={{ marginTop: 16 }}>
          <h3>How this payment will be set against bills</h3>
          <p className="muted small" style={{ marginBottom: 8 }}>Oldest bill first.{advance > 0 ? ` ${inr(advance)} is more than is owed and will be held as an advance.` : ''}</p>
          {plan.length ? (
            <div className="tbl-wrap" style={{ maxHeight: 220, border: '1px solid var(--rule)', borderRadius: 5 }}>
              <table className="tbl">
                <thead><tr><th>Bill</th><th>Date</th><th className="num">Owed</th><th className="num">This payment</th><th className="num">Left after</th></tr></thead>
                <tbody>{plan.map((b: any) => (
                  <tr key={b.id}><td className="ref">{b.entry_id}<div className="sub">Invoice {b.invoice_no}</div></td><td className="nowrap">{date(b.bill_date)}</td><td className="num">{inr(b.balance)}</td>
                    <td className={`num ${b.take > 0 ? 'ok' : ''}`}>{b.take > 0 ? inr(b.take) : ''}</td><td className="num">{inr(b.balance - b.take)}</td></tr>
                ))}</tbody>
              </table>
            </div>
          ) : <p className="muted">This vendor has no unpaid approved bills. The whole amount will be held as an advance.</p>}
        </div>
      )}
    </Modal>
  );
}

export default function Payments() {
  const { q } = useScope();
  const [sp, setSp] = useSearchParams();
  const [kind, setKind] = useState('all');
  const [find, setFind] = useState('');
  // kind is filtered here, not on the server, so each chip can show its count
  const s = useApi(q('payments?kind=all'));
  const adding = sp.get('new') === '1';
  const close = () => { sp.delete('new'); setSp(sp, { replace: true }); };
  const rows = useMemo(() => (s.data?.rows || []).filter((r: any) =>
    (kind === 'all' || r.kind === kind) && (!find || `${r.vendor} ${r.payment_id} ${r.utr || ''}`.toLowerCase().includes(find.toLowerCase()))), [s.data, kind, find]);
  const counts = countBy(s.data?.rows, (r: any) => r.kind);
  const t = useTable(rows, {
    sort: { payment: (r: any) => r.id, date: (r: any) => r.pay_date, payee: (r: any) => r.vendor, mode: (r: any) => r.mode, amount: (r: any) => r.amount },
    initial: { key: 'date', dir: 'desc' },
  });
  return (
    <Page title="Payments" sub="Money paid to vendors and labour teams. A vendor payment is set against that vendor's oldest unpaid bills first."
      actions={<button className="btn primary" onClick={() => setSp({ new: '1' })}><Plus aria-hidden />Make a payment</button>}>
      <Load s={s}>
        {(d) => (
          <>
            <Strip items={[
              { k: 'Payments', v: d.totals.count },
              { k: 'Total paid', v: short(d.totals.amount) },
              { k: 'Paid this month', v: short(d.totals.this_month) },
            ]} />
            <div className="filters">
              <input className="grow" type="search" placeholder="Search payee, payment number or UTR" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Search payments" />
            </div>
            <Facets label="Paid to" value={kind} onChange={setKind} options={[
              { key: 'all', label: 'All payments', n: d.rows.length },
              { key: 'vendor', label: 'Vendors', n: counts.vendor || 0 },
              { key: 'labour', label: 'Labour teams', n: counts.labour || 0 },
            ]} />
            <Panel>
              {rows.length ? (
                <>
                  <div className="tbl-wrap">
                    <table className="tbl">
                      <thead><tr>{t.th('payment', 'Payment')}{t.th('date', 'Date')}{t.th('payee', 'Paid to')}{t.th('mode', 'Mode')}<th>Paid from</th><th>UTR or cheque</th>{t.th('amount', 'Amount', { num: true })}<th>Set against</th></tr></thead>
                      <tbody>{t.rows.map((r: any) => (
                        <tr key={r.id}>
                          <td className="ref">{r.payment_id}</td>
                          <td className="nowrap">{date(r.pay_date)}</td>
                          <td>{r.vendor}{r.note && <div className="sub">{r.note}</div>}</td>
                          <td className="nowrap">{r.mode}{r.transfer_type ? `, ${r.transfer_type}` : ''}</td>
                          <td className="nowrap">{r.bank ? `${r.bank}, ${acct(r.account_no)}` : 'Cash'}</td>
                          <td className="sub">{r.utr || ''}</td>
                          <td className="num">{inr(r.amount)}</td>
                          <td className="nowrap">{r.kind === 'labour' ? 'Weekly labour' : `${r.bills} bill${r.bills === 1 ? '' : 's'}`}{r.advance > 0.5 && <div className="sub">{inr(r.advance)} held as advance</div>}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                  {t.pager}
                </>
              ) : <Empty title="No payments match">Clear the search, or pick another chip above.</Empty>}
            </Panel>
          </>
        )}
      </Load>
      {adding && <MakePayment onClose={close} onSaved={() => { close(); s.reload(); }} />}
    </Page>
  );
}
