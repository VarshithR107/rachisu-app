import { useMemo, useState } from 'react';
import { api, useApi, useScope } from '../api';
import { Empty, Field, Load, Modal, Page, Panel, Strip, useForm } from '../components/ui';
import { Facets, useTable } from '../components/table';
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
  const [returning, setReturning] = useState<any | null>(null);
  const back = useForm({ qty: '' });
  const giveBack = () => back.run(async () => {
    await api('inventory/return', { body: { issue_id: returning.id, qty: Number(back.v.qty) } });
    toast(`${back.v.qty} returned from ${returning.issued_to}`); setReturning(null); s.reload();
  });
  const [stock, setStock] = useState('all');
  const rows = useMemo(() => (s.data?.rows || []).filter((r: any) => stock === 'all' || (stock === 'out' ? r.available <= 0 : r.available > 0)), [s.data, stock]);
  const t = useTable(rows, {
    sort: { material: (r: any) => r.description, received: (r: any) => r.received, stock: (r: any) => r.available, value: (r: any) => r.available_value, last: (r: any) => r.last_receipt },
    initial: { key: 'value', dir: 'desc' },
  });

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
            <Facets label="Stock level" value={stock} onChange={setStock} options={[
              { key: 'all', label: 'All materials', n: d.rows.length },
              { key: 'in', label: 'In stock', n: d.rows.filter((r: any) => r.available > 0).length },
              { key: 'out', label: 'Run out', n: d.rows.filter((r: any) => r.available <= 0).length },
            ]} />
            <Panel title="Stock by material">
              {rows.length ? (<>
                <div className="tbl-wrap"><table className="tbl">
                  <thead><tr>{t.th('material', 'Material')}<th>HSN</th>{t.th('received', 'Received', { num: true })}<th className="num">Issued</th>{t.th('stock', 'In stock', { num: true })}<th className="num">Average rate</th>{t.th('value', 'Stock value', { num: true })}{t.th('last', 'Last receipt')}<th><span className="sr-only">Issue</span></th></tr></thead>
                  <tbody>{t.rows.map((r: any) => (
                    <tr key={r.hsn}><td>{r.description}<div className="sub">{r.receipts} receipts</div></td><td>{r.hsn}</td><td className="num">{num(r.received, 2)} {r.unit}</td><td className="num">{num(r.issued - r.returned, 2)}</td>
                      <td className={`num ${r.available <= 0 ? 'due' : ''}`}><strong>{num(r.available, 2)}</strong> {r.unit}</td><td className="num">{inr(r.rate, true)}</td><td className="num">{inr(r.available_value)}</td><td className="nowrap">{date(r.last_receipt)}</td>
                      <td><button className="btn sm" disabled={r.available <= 0 || !pid} title={pid ? undefined : 'Choose a project in the top bar first'} onClick={() => setIssuing(r)}>Issue</button></td></tr>
                  ))}</tbody>
                </table></div>
                {t.pager}
              </>) : <Empty title={d.rows.length ? 'No material in this group' : 'No material has been received yet'}>{d.rows.length ? 'Pick another chip above.' : 'Stock appears once a material bill is approved.'}</Empty>}
            </Panel>
            <Panel title="Recent issues" note="Latest 40">
              {d.issues.length ? (
                <div className="tbl-wrap"><table className="tbl">
                  <thead><tr><th>Date</th><th>Material</th><th className="num">Quantity</th><th>Issued to</th><th className="num">Returned</th><th><span className="sr-only">Return</span></th></tr></thead>
                  <tbody>{d.issues.map((i: any) => (
                    <tr key={i.id}><td className="nowrap">{date(i.issue_date)}</td><td>{i.description}{i.note && <div className="sub">{i.note}</div>}</td><td className="num">{num(i.qty, 2)}</td><td>{i.issued_to}</td><td className="num">{i.returned_qty ? num(i.returned_qty, 2) : ''}</td>
                      <td>{i.qty - i.returned_qty > 0 && <button className="btn quiet sm" onClick={() => { back.setV({ qty: String(i.qty - i.returned_qty) }); setReturning(i); }}>Record a return</button>}</td></tr>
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
            <Field label="Quantity" suffix={issuing.unit} hint={`${num(issuing.available, 2)} ${issuing.unit} in stock`}><input inputMode="decimal" value={f.v.qty} onChange={f.set('qty')} /></Field>
            <Field label="Issued to" hint="Team or person taking it"><input list="teams" value={f.v.issued_to} onChange={f.set('issued_to')} /><datalist id="teams">{meta.vendors.filter((v: any) => v.kind === 'contractor').map((v: any) => <option key={v.id} value={v.name} />)}</datalist></Field>
            <Field label="Date"><input type="date" max={todayIso()} value={f.v.issue_date} onChange={f.set('issue_date')} /></Field>
            <Field label="Used for"><input value={f.v.note} onChange={f.set('note')} placeholder="Third floor slab" /></Field>
          </div>
        </Modal>
      )}
      {returning && (
        <Modal title={`Record a return from ${returning.issued_to}`} onClose={() => setReturning(null)} footer={<><button className="btn" onClick={() => setReturning(null)}>Cancel</button><button className="btn primary" disabled={back.busy || !(Number(back.v.qty) > 0)} onClick={giveBack}>Record return</button></>}>
          {back.error && <div className="err" role="alert">{back.error}</div>}
          <div className="form">
            <Field label="Quantity returned" full suffix={returning.unit || undefined} hint={`${num(returning.qty - returning.returned_qty, 2)} of the ${num(returning.qty, 2)} issued on ${date(returning.issue_date)} is still out. ${returning.description}.`}>
              <input inputMode="decimal" value={back.v.qty} onChange={back.set('qty')} />
            </Field>
          </div>
        </Modal>
      )}
    </Page>
  );
}
