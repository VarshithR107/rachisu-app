import { useState } from 'react';
import { Wand2 } from 'lucide-react';
import { api, useApi, useScope } from '../api';
import { Empty, Load, Page, Panel, Pill, Strip, TabPanel, Tabs, useTab } from '../components/ui';
import { acct, date, inr, short } from '../lib/format';

export default function Accounts() {
  const { meta, toast } = useScope();
  const [from, setFrom] = useState(`${meta.today.slice(0, 7)}-01`);
  const [to, setTo] = useState(meta.today);
  const [account, setAccount] = useState('');
  const [tab, setTab] = useTab(['open', 'all', 'missing']);
  const s = useApi(`accounts?from=${from}&to=${to}${account ? `&account=${account}` : ''}`);
  const [busy, setBusy] = useState(false);

  const automatch = async () => {
    setBusy(true);
    try {
      const r = await api('accounts/automatch', { method: 'POST' });
      toast(r.by_utr + r.by_amount ? `Matched ${r.by_utr} by UTR and ${r.by_amount} by amount and date. ${r.left} still need a look.` : `No new matches. ${r.left} lines still need a look.`);
      s.reload();
    } catch (e: any) { toast(e.message, 'bad'); } finally { setBusy(false); }
  };
  const unmatch = async (l: any) => {
    try { await api('accounts/unmatch', { body: { line_id: l.id } }); s.reload(); toast('Match removed'); } catch (e: any) { toast(e.message, 'bad'); }
  };

  return (
    <Page title="Bank accounts" sub="Statement lines set against the payments recorded here. Whatever does not match is either a payment nobody entered or an entry the bank never saw."
      actions={<button className="btn primary" disabled={busy} onClick={automatch}><Wand2 aria-hidden />Match automatically</button>}>
      <div className="filters">
        <label>From <input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
        <label>To <input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
        <select value={account} onChange={(e) => setAccount(e.target.value)} aria-label="Bank account"><option value="">All bank accounts</option>{meta.bank_accounts.map((b: any) => <option key={b.id} value={b.id}>{b.bank}, {acct(b.account_no)}</option>)}</select>
      </div>
      <Load s={s}>
        {(d) => {
          const m = d.summary;
          const rows = tab === 'open' ? d.lines.filter((l: any) => l.debit > 0 && !l.payment_id) : d.lines;
          return (
            <>
              <Strip items={[
                { k: 'Money out on statement', v: short(m.outflow), n: `${m.outflow_lines} lines` },
                { k: 'Matched to a payment', v: short(m.reconciled), tone: 'ok', n: `${m.reconciled_lines} lines` },
                { k: 'Not matched', v: short(m.unreconciled), tone: m.unreconciled > 0 ? 'due' : 'ok', n: `${m.unreconciled_lines} lines` },
                { k: 'Money in', v: short(m.inflow), n: `${m.inflow_lines} lines` },
              ]} />
              <Tabs value={tab} onChange={setTab} tabs={[
                { key: 'open', label: 'Statement lines not matched', n: m.unreconciled_lines }, { key: 'all', label: 'Whole statement', n: d.lines.length },
                { key: 'missing', label: 'Payments missing from the statement', n: d.missing.length },
              ]} />
<TabPanel k={tab}>
              {tab !== 'missing' ? (
                <Panel>{rows.length ? (
                  <div className="tbl-wrap"><table className="tbl">
                    <thead><tr><th>Date</th><th>Account</th><th>Statement narration</th><th>Reference</th><th className="num">Out</th><th className="num">In</th><th>Matched to</th></tr></thead>
                    <tbody>{rows.map((l: any) => (
                      <tr key={l.id}><td className="nowrap">{date(l.txn_date)}</td><td className="nowrap">{l.bank}<div className="sub">{acct(l.account_no)}</div></td><td>{l.description}</td><td className="sub">{l.reference}</td>
                        <td className="num">{l.debit ? inr(l.debit, true) : ''}</td><td className="num ok">{l.credit ? inr(l.credit, true) : ''}</td>
                        <td>{l.payment_id ? <><span className="ref">{l.payment_id}</span> <span className="sub">{l.party}</span> <button className="btn quiet sm" onClick={() => unmatch(l)}>Undo</button></> : l.debit ? <Pill s="pending" label="Not matched" /> : ''}</td></tr>
                    ))}</tbody>
                  </table></div>
                ) : <Empty title={tab === 'open' ? 'Every line in this period is matched' : 'No statement lines in this period'} />}</Panel>
              ) : (
                <Panel title="Recorded here, not seen on any statement" note="Check the UTR, or whether the transfer actually went through">{d.missing.length ? (
                  <div className="tbl-wrap"><table className="tbl">
                    <thead><tr><th>Payment</th><th>Date</th><th>Paid to</th><th>Mode</th><th>From</th><th>UTR or cheque</th><th className="num">Amount</th></tr></thead>
                    <tbody>{d.missing.map((p: any) => (
                      <tr key={p.id}><td className="ref">{p.payment_id}</td><td className="nowrap">{date(p.pay_date)}</td><td>{p.party}</td><td>{p.mode}</td><td className="nowrap">{p.bank ? `${p.bank}, ${acct(p.account_no)}` : ''}</td><td className="sub">{p.utr || 'None recorded'}</td><td className="num">{inr(p.amount, true)}</td></tr>
                    ))}</tbody>
                  </table></div>
                ) : <Empty title="Every bank payment in this period appears on a statement" />}</Panel>
              )}
</TabPanel>
            </>
          );
        }}
      </Load>
    </Page>
  );
}
