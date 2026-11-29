import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useApi, useScope } from '../api';
import { Empty, Load, Page, Panel, Strip } from '../components/ui';
import { countBy, Facets, useTable } from '../components/table';
import { date, inr, pct, short } from '../lib/format';

function VendorLedger({ id, back }: { id: string; back: () => void }) {
  const { q } = useScope();
  const s = useApi(q(`ledger/${id}`));
  return (
    <Load s={s}>
      {(d) => (
        <Page title={d.vendor.name} sub={[d.vendor.gstin && `GSTIN ${d.vendor.gstin}`, d.vendor.state, d.vendor.tds_pct ? `TDS ${d.vendor.tds_pct}%` : null].filter(Boolean).join(', ')}
          actions={<button className="btn" onClick={back}><ArrowLeft aria-hidden />All vendors</button>}>
          <Strip items={[
            { k: 'Billed, net of TDS', v: short(d.billed) },
            { k: 'Paid', v: short(d.paid) },
            d.balance >= 0 ? { k: 'Still owed', v: short(d.balance), tone: d.balance > 0.5 ? 'due' : 'ok' } : { k: 'Advance with vendor', v: short(-d.balance) },
          ]} />
          <Panel title="Statement" note="Bills and payments in date order">
            <div className="tbl-wrap">
              <table className="tbl">
                <thead><tr><th>Date</th><th>Reference</th><th>Detail</th><th className="num">Billed</th><th className="num">Paid</th><th className="num">Balance</th></tr></thead>
                <tbody>{d.lines.map((l: any, i: number) => (
                  <tr key={i}><td className="nowrap">{date(l.date)}</td><td className="ref">{l.ref}</td><td>{l.detail}</td>
                    <td className="num">{l.billed ? inr(l.billed) : ''}</td><td className="num ok">{l.paid ? inr(l.paid) : ''}</td><td className="num">{inr(l.balance)}</td></tr>
                ))}</tbody>
              </table>
            </div>
          </Panel>
        </Page>
      )}
    </Load>
  );
}

export default function Ledger() {
  const { q } = useScope();
  const [sp, setSp] = useSearchParams();
  const vendor = sp.get('vendor');
  const s = useApi(vendor ? null : q('ledger'));
  const [state, setState] = useState('all');
  const stateOf = (v: any) => (v.balance > 0.5 ? 'owed' : v.balance < -0.5 ? 'advance' : 'settled');
  const list = useMemo(() => (s.data?.vendors || []).filter((v: any) => state === 'all' || stateOf(v) === state), [s.data, state]);
  const counts = countBy(s.data?.vendors, stateOf);
  const t = useTable(list, {
    sort: { vendor: (v: any) => v.name, kind: (v: any) => v.kind, bills: (v: any) => v.bills, billed: (v: any) => v.billed, paid: (v: any) => v.paid, balance: (v: any) => v.balance },
    initial: { key: 'balance', dir: 'desc' },
  });
  if (vendor) return <VendorLedger id={vendor} back={() => setSp({})} />;
  return (
    <Page title="Ledger" sub="What each vendor has billed, what has been paid, and what is left. Choose a vendor to see the full statement.">
      <Load s={s}>
        {(d) => {
          const spent = d.bills + d.labour;
          const owed = d.vendors.reduce((a: number, v: any) => a + Math.max(0, v.balance), 0);
          return (
            <>
              <Strip items={[
                { k: 'Contract value', v: short(d.budget) },
                { k: 'Spent, bills and labour', v: short(spent), n: `${pct(spent, d.budget)}% of contract value` },
                { k: 'Vendor bills', v: short(d.bills) },
                { k: 'Labour', v: short(d.labour) },
                { k: 'Owed to vendors', v: short(owed), tone: owed > 0.5 ? 'due' : 'ok' },
              ]} />
              <Facets label="Vendor balance" value={state} onChange={setState} options={[
                { key: 'all', label: 'All vendors', n: d.vendors.length },
                { key: 'owed', label: 'Still owed', n: counts.owed || 0 },
                { key: 'settled', label: 'Settled', n: counts.settled || 0 },
                { key: 'advance', label: 'Holding an advance', n: counts.advance || 0 },
              ]} />
              <Panel>
                {list.length ? (<>
                  <div className="tbl-wrap">
                    <table className="tbl">
                      <thead><tr>{t.th('vendor', 'Vendor')}{t.th('kind', 'Kind')}{t.th('bills', 'Bills', { num: true })}{t.th('billed', 'Billed', { num: true })}{t.th('paid', 'Paid', { num: true })}{t.th('balance', 'Balance', { num: true })}</tr></thead>
                      <tbody>{t.rows.map((v: any) => (
                        <tr key={v.id} className="pick" onClick={() => setSp({ vendor: String(v.id) })}>
                          <td><a href={`/ledger?vendor=${v.id}`} onClick={(e) => { e.preventDefault(); }}>{v.name}</a></td>
                          <td>{v.kind}</td><td className="num">{v.bills}</td><td className="num">{inr(v.billed)}</td><td className="num">{inr(v.paid)}</td>
                          <td className={`num ${v.balance > 0.5 ? 'due' : ''}`}>{v.balance > 0.5 ? inr(v.balance) : v.balance < -0.5 ? `${inr(-v.balance)} advance` : 'Settled'}</td>
                        </tr>
                      ))}</tbody>
                      <tfoot><tr><td colSpan={3}>Total</td><td className="num">{inr(list.reduce((a: number, v: any) => a + v.billed, 0))}</td><td className="num">{inr(list.reduce((a: number, v: any) => a + v.paid, 0))}</td><td className="num">{inr(list.reduce((a: number, v: any) => a + Math.max(0, v.balance), 0))}</td></tr></tfoot>
                    </table>
                  </div>
                  {t.pager}
                </>) : <Empty title={d.vendors.length ? 'No vendor in this group' : 'No vendor has billed yet'}>{d.vendors.length ? 'Pick another chip above.' : 'Vendors appear here once their first bill is entered.'}</Empty>}
              </Panel>
            </>
          );
        }}
      </Load>
    </Page>
  );
}
