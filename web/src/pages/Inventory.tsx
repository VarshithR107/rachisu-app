import { useState } from 'react';
import { api, useApi, useScope } from '../api';
import { Empty, Field, Load, Modal, Page, Panel, Strip, useForm } from '../components/ui';
import { date, inr, num, short, todayIso } from '../lib/format';

export default function Inventory() {
  const { q, project, meta, toast } = useScope();
  const s = useApi(q('inventory'));
  const [issuing, setIssuing] = useState<any | null>(null);
  const f = useForm({ qty: '', issued_to: '', issue_date: todayIso(), note: '' });
  const pid = project || (meta.projects.length === 1 ? meta.projects[0].id : null);

  const issue = () => f.run(async () => {
    await api('inventory/issue', { body: { ...f.v, hsn: issuing.hsn, project_id: pid } });
    toast(`${f.v.qty} ${issuing.unit} of ${issuing.description} issued`); setIssuing(null); f.setV({ qty: '', issued_to: '', issue_date: todayIso(), note: '' }); s.reload();
  });
  const giveBack = async (i: any) => {
    const left = i.qty - i.returned_qty;
    const ans = window.prompt(`How much of ${i.description} came back from ${i.issued_to}? At most ${left}.`, String(left));
    if (!ans) return;
    try { await api('inventory/return', { body: { issue_id: i.id, qty: Number(ans) } }); toast('Return recorded'); s.reload(); } catch (e: any) { toast(e.message, 'bad'); }
  };

  return (
    <Page title="Inventory" sub="Stock is what approved material bills brought in, less what has been issued to the work.">
      <Load s={s}>
        {(d) => (
          <>
            <Strip items={[
              { k: 'Materials', v: d.totals.groups },
              { k: 'Receipts', v: num(d.totals.receipts) },
              { k: 'Bought so far', v: short(d.totals.value) },
              { k: 'Value in stock now', v: short(d.totals.available) },
            ]} />
            <Panel title="Stock by material">
              {d.rows.length ? (
                <div className="tbl-wrap"><table className="tbl">
                  <thead><tr><th>Material</th><th>HSN</th><th className="num">Received</th><th className="num">Issued</th><th className="num">In stock</th><th className="num">Average rate</th><th className="num">Stock value</th><th>Last receipt</th><th /></tr></thead>
                  <tbody>{d.rows.map((r: any) => (
                    <tr key={r.hsn}><td>{r.description}<div className="sub">{r.receipts} receipts</div></td><td>{r.hsn}</td><td className="num">{num(r.received, 2)} {r.unit}</td><td className="num">{num(r.issued - r.returned, 2)}</td>
                      <td className={`num ${r.available <= 0 ? 'due' : ''}`}><strong>{num(r.available, 2)}</strong> {r.unit}</td><td className="num">{inr(r.rate, true)}</td><td className="num">{inr(r.available_value)}</td><td className="nowrap">{date(r.last_receipt)}</td>
                      <td><button className="btn sm" disabled={r.available <= 0 || !pid} title={pid ? undefined : 'Choose a project in the top bar first'} onClick={() => setIssuing(r)}>Issue</button></td></tr>
                  ))}</tbody>
                </table></div>
              ) : <Empty title="No material has been received yet">Stock appears once a material bill is approved.</Empty>}
            </Panel>
            <Panel title="Recent issues" note="Latest 40">
              {d.issues.length ? (
                <div className="tbl-wrap"><table className="tbl">
                  <thead><tr><th>Date</th><th>Material</th><th className="num">Quantity</th><th>Issued to</th><th className="num">Returned</th><th /></tr></thead>
                  <tbody>{d.issues.map((i: any) => (
                    <tr key={i.id}><td className="nowrap">{date(i.issue_date)}</td><td>{i.description}{i.note && <div className="sub">{i.note}</div>}</td><td className="num">{num(i.qty, 2)}</td><td>{i.issued_to}</td><td className="num">{i.returned_qty ? num(i.returned_qty, 2) : ''}</td>
                      <td>{i.qty - i.returned_qty > 0 && <button className="btn quiet sm" onClick={() => giveBack(i)}>Record a return</button>}</td></tr>
                  ))}</tbody>
                </table></div>
              ) : <Empty title="Nothing issued yet" />}
            </Panel>
          </>
        )}
      </Load>
      {issuing && (
        <Modal title={`Issue ${issuing.description}`} onClose={() => setIssuing(null)} footer={<><button className="btn" onClick={() => setIssuing(null)}>Cancel</button><button className="btn primary" disabled={f.busy} onClick={issue}>Issue material</button></>}>
          {f.error && <div className="err">{f.error}</div>}
          <div className="form">
            <Field label={`Quantity (${issuing.unit})`} hint={`${num(issuing.available, 2)} ${issuing.unit} in stock`}><input inputMode="decimal" value={f.v.qty} onChange={f.set('qty')} /></Field>
            <Field label="Issued to" hint="Team or person taking it"><input list="teams" value={f.v.issued_to} onChange={f.set('issued_to')} /><datalist id="teams">{meta.vendors.filter((v: any) => v.kind === 'contractor').map((v: any) => <option key={v.id} value={v.name} />)}</datalist></Field>
            <Field label="Date"><input type="date" max={todayIso()} value={f.v.issue_date} onChange={f.set('issue_date')} /></Field>
            <Field label="Used for"><input value={f.v.note} onChange={f.set('note')} placeholder="Third floor slab" /></Field>
          </div>
        </Modal>
      )}
    </Page>
  );
}
