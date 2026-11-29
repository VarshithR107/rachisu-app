import { useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { api, useApi, useScope } from '../api';
import { Empty, Field, Load, Modal, Page, Panel, Pill, Strip, TabPanel, Tabs, useTab } from '../components/ui';
import { date, inr, month, pct, short } from '../lib/format';

const BUCKETS: Record<string, { label: string; what: string; pill: string }> = {
  chase: { label: 'Chase the supplier', what: 'You hold the bill and the month\'s 2B is loaded, but the supplier has not filed it. The credit cannot be claimed until they do.', pill: 'rejected' },
  load: { label: 'Load the 2B', what: 'Bills in months whose GSTR-2B has not been loaded yet, so there is nothing to compare against.', pill: 'pending' },
  add: { label: 'Add to the books', what: 'Suppliers filed these against your GSTIN, but no such bill has been entered here.', pill: 'ordered' },
  matched: { label: 'Matched', what: 'In your books and in the 2B. Credit is available.', pill: 'approved' },
};

function Bucket({ name, b }: { name: string; b: any }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!b.count) return <Panel><Empty title={name === 'matched' ? 'Nothing matched yet' : 'Nothing here. Good.'} /></Panel>;
  return (
    <Panel title={`${b.count} invoice${b.count === 1 ? '' : 's'}, ${inr(b.tax)} of tax`} note={BUCKETS[name].what}>
      <div className="tbl-wrap"><table className="tbl">
        <thead><tr><th>Supplier</th><th className="num">Invoices</th><th className="num">Tax</th></tr></thead>
        <tbody>{b.suppliers.map((s: any) => [
          <tr key={s.supplier} className="pick" onClick={() => setOpen(open === s.supplier ? null : s.supplier)}>
            <td><button className="btn quiet sm" aria-expanded={open === s.supplier}>{s.supplier}</button></td><td className="num">{s.bills}</td><td className="num">{inr(s.tax)}</td>
          </tr>,
          open === s.supplier && (
            <tr key={`${s.supplier}-d`}><td colSpan={3} style={{ background: 'var(--surface-2)' }}>
              <table className="tbl">
                <thead><tr><th>Invoice</th><th>Date</th><th>{name === 'add' ? 'Supplier GSTIN' : 'Entry'}</th><th className="num">Taxable</th><th className="num">Tax</th></tr></thead>
                <tbody>{s.rows.map((r: any) => (
                  <tr key={r.id}><td className="ref">{r.invoice_no}</td><td className="nowrap">{date(r.bill_date || r.invoice_date)}</td><td>{r.entry_id || r.supplier_gstin}</td><td className="num">{inr(r.taxable)}</td><td className="num">{inr(r.tax)}</td></tr>
                ))}</tbody>
              </table>
            </td></tr>
          ),
        ])}</tbody>
      </table></div>
    </Panel>
  );
}

function Load2b({ gstins, onClose, onDone }: { gstins: any[]; onClose: () => void; onDone: () => void }) {
  const { toast } = useScope();
  const file = useRef<HTMLInputElement>(null);
  const [gstin, setGstin] = useState(String(gstins[0]?.id || ''));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    const f = file.current?.files?.[0];
    if (!f) { setError('Choose the JSON file you downloaded from the GST portal.'); return; }
    setBusy(true); setError(null);
    try {
      let json: any;
      try { json = JSON.parse(await f.text()); } catch { throw new Error('That file is not JSON. Download GSTR-2B from the portal as JSON, not Excel.'); }
      const r = await api('gst/2b', { body: { gstin_id: Number(gstin), json } });
      toast(`2B for ${month(r.period)} loaded, ${r.lines} supplier invoices`); onDone();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal title="Load a GSTR-2B" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={go}>Load and reconcile</button></>}>
      {error && <div className="err">{error}</div>}
      <div className="form">
        <Field label="For which GSTIN" full><select value={gstin} onChange={(e) => setGstin(e.target.value)}>{gstins.map((g) => <option key={g.id} value={g.id}>{g.gstin}, {g.state}</option>)}</select></Field>
        <Field label="GSTR-2B file" full hint="On the GST portal: Returns, GSTR-2B, choose the month, Download JSON. Loading a month again replaces it."><input ref={file} type="file" accept=".json,application/json" /></Field>
      </div>
    </Modal>
  );
}

export default function Gst() {
  const { q } = useScope();
  const s = useApi(q('gst'));
  const [tab, setTab] = useTab(['chase', 'load', 'add', 'matched', 'months']);
  const [loading2b, setLoading2b] = useState(false);
  return (
    <Page title="GST" sub="Input credit you can claim is only what your suppliers have actually filed. This compares your approved bills with the GSTR-2B and says what to do about each gap."
      actions={<button className="btn primary" onClick={() => setLoading2b(true)}><Upload aria-hidden />Load a GSTR-2B</button>}>
      <Load s={s}>
        {(d) => {
          const total = d.bills.reduce((a: number, b: any) => a + b.tax, 0);
          return (
            <>
              <Strip items={[
                { k: 'GST on approved bills', v: short(total), n: `${d.bills.length} bills` },
                { k: 'Matched with 2B', v: short(d.matched.tax), tone: 'ok', n: `${pct(d.matched.tax, total)}% of the tax` },
                { k: 'Credit at risk', v: short(d.chase.tax), tone: d.chase.tax > 0 ? 'due' : 'ok', n: `${d.chase.count} invoices not filed by suppliers` },
                { k: 'Not yet compared', v: short(d.load.tax), n: `${d.load.count} invoices, 2B not loaded` },
                { k: 'In 2B, not in books', v: short(d.add.tax), n: `${d.add.count} invoices` },
              ]} />
              <Tabs value={tab} onChange={setTab} tabs={[
                ...['chase', 'load', 'add', 'matched'].map((k) => ({ key: k, label: BUCKETS[k].label, n: d[k].count })),
                { key: 'months', label: 'By month' },
              ]} />
<TabPanel k={tab}>
              {tab !== 'months' ? <Bucket key={tab} name={tab} b={d[tab]} /> : (
                <Panel title="Month by month" note="A month can be reconciled only after its 2B is loaded">
                  <div className="tbl-wrap"><table className="tbl">
                    <thead><tr><th>Month</th><th className="num">Bills</th><th className="num">Taxable</th><th className="num">GST</th><th className="num">Matched</th><th>GSTR-2B</th></tr></thead>
                    <tbody>{d.months.map((m: any) => {
                      const p = d.periods.find((x: any) => x.period === m.period);
                      return (
                        <tr key={m.period}><td className="nowrap">{month(m.period)}</td><td className="num">{m.bills}</td><td className="num">{inr(m.taxable)}</td><td className="num">{inr(m.tax)}</td>
                          <td className="num">{m.loaded ? `${pct(m.matched, m.tax)}%` : ''}</td>
                          <td>{m.loaded ? <Pill s="approved" label={p ? `Loaded ${date(p.loaded_at)}, ${p.lines} lines` : 'Loaded'} /> : <Pill s="pending" label="Not loaded" />}</td></tr>
                      );
                    })}</tbody>
                  </table></div>
                </Panel>
              )}
</TabPanel>
              {loading2b && <Load2b gstins={d.gstins} onClose={() => setLoading2b(false)} onDone={() => { setLoading2b(false); s.reload(); }} />}
            </>
          );
        }}
      </Load>
    </Page>
  );
}
