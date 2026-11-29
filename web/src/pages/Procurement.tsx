import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, Trash2 } from 'lucide-react';
import { api, useApi, useScope } from '../api';
import { Empty, Field, Load, Modal, Page, Panel, Pill, TabPanel, Tabs, useForm, useTab } from '../components/ui';
import { countBy, Facets, useTable } from '../components/table';
import { date, inr, num, todayIso } from '../lib/format';

type Line = { description: string; hsn: string; qty: string; unit: string; rate: string; gst_pct: string };
const blank = (): Line => ({ description: '', hsn: '', qty: '', unit: '', rate: '', gst_pct: '18' });

function Lines({ lines, setLines, priced }: { lines: Line[]; setLines: (l: Line[]) => void; priced: boolean }) {
  const { meta } = useScope();
  const set = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const pick = (i: number, code: string) => {
    const h = meta.hsn.find((x: any) => x.code === code);
    set(i, h ? { hsn: code, description: lines[i].description || h.description, unit: h.unit, gst_pct: String(h.gst_pct) } : { hsn: '' });
  };
  return (
    <div className="full">
      <div className="tbl-wrap free" style={{ border: '1px solid var(--rule)', borderRadius: 5 }}>
        <table className="tbl">
          <thead><tr><th>From HSN list</th><th>Description</th><th>Quantity</th><th>Unit</th>{priced && <><th>Rate (₹)</th><th>GST %</th></>}<th /></tr></thead>
          <tbody>{lines.map((l, i) => (
            <tr key={i}>
              <td><select style={{ width: 130 }} value={l.hsn} onChange={(e) => pick(i, e.target.value)} aria-label="HSN"><option value="">Choose</option>{meta.hsn.map((h: any) => <option key={h.code} value={h.code}>{h.description}</option>)}</select></td>
              <td><input style={{ minWidth: 170, width: '100%' }} value={l.description} onChange={(e) => set(i, { description: e.target.value })} aria-label="Description" /></td>
              <td><input style={{ width: 80 }} inputMode="decimal" value={l.qty} onChange={(e) => set(i, { qty: e.target.value })} aria-label="Quantity" /></td>
              <td><input style={{ width: 64 }} value={l.unit} onChange={(e) => set(i, { unit: e.target.value })} aria-label="Unit" /></td>
              {priced && <>
                <td><input style={{ width: 96 }} inputMode="decimal" value={l.rate} onChange={(e) => set(i, { rate: e.target.value })} aria-label="Rate" /></td>
                <td><input style={{ width: 56 }} inputMode="numeric" value={l.gst_pct} onChange={(e) => set(i, { gst_pct: e.target.value })} aria-label="GST percent" /></td>
              </>}
              <td><button className="icon-btn" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="Remove line"><Trash2 /></button></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <button className="btn quiet sm" style={{ marginTop: 6 }} onClick={() => setLines([...lines, blank()])}><Plus aria-hidden />Add a line</button>
    </div>
  );
}

function NewPo({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { meta, project, toast } = useScope();
  const f = useForm({ project_id: project || meta.projects[0]?.id || '', vendor_id: '', po_date: todayIso(), subject: '' });
  const [lines, setLines] = useState<Line[]>([blank()]);
  const value = lines.reduce((a, l) => a + (Number(l.qty) || 0) * (Number(l.rate) || 0) * (1 + (Number(l.gst_pct) || 0) / 100), 0);
  const save = () => f.run(async () => { const r = await api('pos', { body: { ...f.v, items: lines } }); toast(`${r.po_id} raised. It now waits for approval.`); onSaved(); });
  return (
    <Modal wide title="Raise a purchase order" onClose={onClose} footer={<>
      <span className="muted" style={{ marginRight: 'auto' }}>Order value with GST <strong>{inr(value)}</strong></span>
      <button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={f.busy} onClick={save}>Raise order</button>
    </>}>
      {f.error && <div className="err">{f.error}</div>}
      <div className="form">
        <Field label="Project"><select value={f.v.project_id} onChange={f.set('project_id')}>{meta.projects.map((p: any) => <option key={p.id} value={p.id}>{p.code}</option>)}</select></Field>
        <Field label="Vendor"><select value={f.v.vendor_id} onChange={f.set('vendor_id')}><option value="">Choose a vendor</option>{meta.vendors.filter((v: any) => v.kind !== 'contractor' && v.status === 'approved').map((v: any) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></Field>
        <Field label="Order date"><input type="date" value={f.v.po_date} onChange={f.set('po_date')} /></Field>
        <Field label="Subject"><input value={f.v.subject} onChange={f.set('subject')} placeholder="What the order is for" /></Field>
        <Lines lines={lines} setLines={setLines} priced />
      </div>
    </Modal>
  );
}

function NewGrn({ pos, onClose, onSaved }: { pos: any[]; onClose: () => void; onSaved: () => void }) {
  const { toast } = useScope();
  const open = pos.filter((o) => o.status === 'approved' && o.items.some((i: any) => i.qty - i.received > 0));
  const f = useForm({ po_id: open[0]?.id || '', received_date: todayIso(), vehicle_no: '', note: '' });
  const [got, setGot] = useState<Record<number, string>>({});
  const po = open.find((o) => String(o.id) === String(f.v.po_id));
  const save = () => f.run(async () => {
    const r = await api('grns', { body: { ...f.v, items: Object.entries(got).map(([po_item_id, qty]) => ({ po_item_id: Number(po_item_id), qty: Number(qty) })) } });
    toast(`${r.grn_id} recorded. It now waits for approval.`); onSaved();
  });
  return (
    <Modal wide title="Record goods received" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={f.busy || !po} onClick={save}>Record receipt</button></>}>
      {f.error && <div className="err">{f.error}</div>}
      {!open.length ? <Empty title="No approved order has anything left to receive">Raise a purchase order and have it approved first.</Empty> : (
        <div className="form">
          <Field label="Against purchase order" full><select value={f.v.po_id} onChange={(e) => { f.set('po_id')(e); setGot({}); }}>{open.map((o) => <option key={o.id} value={o.id}>{o.po_id}, {o.vendor}, {o.subject}</option>)}</select></Field>
          <Field label="Received on"><input type="date" max={todayIso()} value={f.v.received_date} onChange={f.set('received_date')} /></Field>
          <Field label="Vehicle number"><input value={f.v.vehicle_no} onChange={f.set('vehicle_no')} /></Field>
          <div className="full tbl-wrap free" style={{ border: '1px solid var(--rule)', borderRadius: 5 }}>
            <table className="tbl">
              <thead><tr><th>Material</th><th className="num">Ordered</th><th className="num">Already received</th><th className="num">Still due</th><th>Received now</th></tr></thead>
              <tbody>{po?.items.map((i: any) => (
                <tr key={i.id}><td>{i.description}</td><td className="num">{num(i.qty, 2)} {i.unit}</td><td className="num">{num(i.received, 2)}</td><td className="num">{num(i.qty - i.received, 2)}</td>
                  <td><input style={{ width: 100 }} inputMode="decimal" value={got[i.id] || ''} onChange={(e) => setGot({ ...got, [i.id]: e.target.value })} aria-label={`Received now, ${i.description}`} /></td></tr>
              ))}</tbody>
            </table>
          </div>
          <Field label="Note" full><input value={f.v.note} onChange={f.set('note')} placeholder="Weighbridge slip, shortages, damage" /></Field>
        </div>
      )}
    </Modal>
  );
}

function NewIndent({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { meta, project, toast } = useScope();
  const f = useForm({ project_id: project || meta.projects[0]?.id || '', needed_by: '', note: '' });
  const [lines, setLines] = useState<Line[]>([blank()]);
  const save = () => f.run(async () => { const r = await api('indents', { body: { ...f.v, items: lines } }); toast(`${r.indent_id} raised`); onSaved(); });
  return (
    <Modal wide title="Raise an indent" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={f.busy} onClick={save}>Raise indent</button></>}>
      {f.error && <div className="err">{f.error}</div>}
      <div className="form">
        <Field label="Project"><select value={f.v.project_id} onChange={f.set('project_id')}>{meta.projects.map((p: any) => <option key={p.id} value={p.id}>{p.code}</option>)}</select></Field>
        <Field label="Needed on site by"><input type="date" value={f.v.needed_by} onChange={f.set('needed_by')} /></Field>
        <Field label="What it is for" full><input value={f.v.note} onChange={f.set('note')} /></Field>
        <Lines lines={lines} setLines={setLines} priced={false} />
      </div>
    </Modal>
  );
}

export default function Procurement() {
  const { q, toast } = useScope();
  const [tab, setTab] = useTab(['pos', 'grns', 'indents']);
  const pos = useApi(q('pos'));
  const grns = useApi(q('grns'));
  const indents = useApi(q('indents'));
  // the form open is kept in the URL, so the quick-create menu can link straight to it
  const [sp, setSp] = useSearchParams();
  const modal = sp.get('new');
  const setModal = (m: string | null) => { const n = new URLSearchParams(sp); if (m) n.set('new', m); else n.delete('new'); setSp(n, { replace: true }); };
  const [openPo, setOpenPo] = useState<number | null>(null);
  const [poState, setPoState] = useState('all');
  const [inState, setInState] = useState('all');
  const poRows = useMemo(() => (pos.data || []).filter((o: any) => poState === 'all' || o.status === poState), [pos.data, poState]);
  const inRows = useMemo(() => (indents.data || []).filter((n: any) => inState === 'all' || n.status === inState), [indents.data, inState]);
  const poCount = countBy(pos.data, (o: any) => o.status);
  const inCount = countBy(indents.data, (n: any) => n.status);
  const pt = useTable(poRows, {
    sort: { order: (o: any) => o.id, date: (o: any) => o.po_date, vendor: (o: any) => o.vendor, value: (o: any) => o.value },
    initial: { key: 'date', dir: 'desc' },
  });
  const it = useTable(inRows, {
    sort: { indent: (n: any) => n.id, raised: (n: any) => n.raised_on, needed: (n: any) => n.needed_by },
    initial: { key: 'raised', dir: 'desc' },
  });
  const done = () => { setModal(null); pos.reload(); grns.reload(); indents.reload(); };
  const setStatus = async (n: any, status: string) => {
    try { await api(`indents/${n.id}/status`, { body: { status } }); indents.reload(); toast(`${n.indent_id} marked ${status}`); } catch (e: any) { toast(e.message, 'bad'); }
  };
  const add = { pos: ['Raise a purchase order', 'po'], grns: ['Record goods received', 'grn'], indents: ['Raise an indent', 'indent'] }[tab]!;
  return (
    <Page title="Procurement" sub="Site asks with an indent, the office orders with a purchase order, and stores record what actually arrives."
      actions={<button className="btn primary" onClick={() => setModal(add[1])}><Plus aria-hidden />{add[0]}</button>}>
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'pos', label: 'Purchase orders', n: pos.data?.length }, { key: 'grns', label: 'Goods received', n: grns.data?.length }, { key: 'indents', label: 'Indents', n: indents.data?.length },
      ]} />
      <TabPanel k={tab}>
      {tab === 'pos' && (<>
        <Facets label="Order status" value={poState} onChange={setPoState} options={[
          { key: 'all', label: 'All orders', n: pos.data?.length ?? null },
          ...['pending', 'approved', 'closed', 'rejected'].map((k) => ({ key: k, label: k === 'pending' ? 'Waiting' : k[0].toUpperCase() + k.slice(1), n: pos.data ? poCount[k] || 0 : null })),
        ]} />
        <Panel><Load s={pos}>{() => poRows.length ? (<>
          <div className="tbl-wrap"><table className="tbl">
            <thead><tr>{pt.th('order', 'Order')}{pt.th('date', 'Date')}{pt.th('vendor', 'Vendor')}<th>Subject</th>{pt.th('value', 'Value with GST', { num: true })}<th>Received</th><th>Status</th></tr></thead>
            <tbody>{pt.rows.map((o: any) => {
              const ordered = o.items.reduce((a: number, i: any) => a + i.qty, 0), got = o.items.reduce((a: number, i: any) => a + i.received, 0);
              return [
                <tr key={o.id} className="pick" onClick={() => setOpenPo(openPo === o.id ? null : o.id)}>
                  <td className="ref"><button className="btn quiet sm" aria-expanded={openPo === o.id}>{o.po_id}</button></td><td className="nowrap">{date(o.po_date)}</td><td>{o.vendor}<div className="sub">{o.project}</div></td><td>{o.subject}</td>
                  <td className="num">{inr(o.value)}</td><td className="nowrap">{o.status === 'approved' || o.status === 'closed' ? `${Math.round((got / (ordered || 1)) * 100)}%` : ''}</td><td><Pill s={o.status} /></td>
                </tr>,
                openPo === o.id && (
                  <tr key={`${o.id}-d`}><td colSpan={7} style={{ background: 'var(--surface-2)' }}>
                    <table className="tbl"><thead><tr><th>Material</th><th>HSN</th><th className="num">Ordered</th><th className="num">Rate</th><th className="num">GST</th><th className="num">Received</th></tr></thead>
                      <tbody>{o.items.map((i: any) => <tr key={i.id}><td>{i.description}</td><td>{i.hsn}</td><td className="num">{num(i.qty, 2)} {i.unit}</td><td className="num">{inr(i.rate, true)}</td><td className="num">{i.gst_pct}%</td><td className="num">{num(i.received, 2)}</td></tr>)}</tbody></table>
                    {o.terms && <p className="sub" style={{ padding: '8px 12px', maxWidth: '86ch' }}>Terms: {o.terms}</p>}
                  </td></tr>
                ),
              ];
            })}</tbody>
          </table></div>
          {pt.pager}
        </>) : <Empty title={pos.data?.length ? 'No orders with this status' : 'No purchase orders yet'}>{pos.data?.length ? 'Pick another status above.' : 'Raise one from an indent or straight from a quote.'}</Empty>}</Load></Panel>
      </>)}
      {tab === 'grns' && (
        <Panel><Load s={grns}>{(rows) => rows.length ? (
          <div className="tbl-wrap"><table className="tbl">
            <thead><tr><th>Receipt</th><th>Received</th><th>Against</th><th>Vendor</th><th>What arrived</th><th>Vehicle</th><th>Status</th></tr></thead>
            <tbody>{rows.map((g: any) => (
              <tr key={g.id}><td className="ref">{g.grn_id}</td><td className="nowrap">{date(g.received_date)}<div className="sub">{g.received_by}</div></td><td className="ref">{g.po_ref}</td><td>{g.vendor}</td>
                <td>{g.items.map((i: any, k: number) => <div key={k}>{num(i.qty, 2)} of {num(i.ordered, 2)} {i.unit}, {i.description}</div>)}{g.note && <div className="sub">{g.note}</div>}</td>
                <td className="nowrap">{g.vehicle_no}</td><td><Pill s={g.status} /></td></tr>
            ))}</tbody>
          </table></div>
        ) : <Empty title="Nothing received yet">Record goods received when a delivery reaches site, against its purchase order.</Empty>}</Load></Panel>
      )}
      {tab === 'indents' && (<>
        <Facets label="Indent status" value={inState} onChange={setInState} options={[
          { key: 'all', label: 'All indents', n: indents.data?.length ?? null },
          ...['open', 'ordered', 'closed'].map((k) => ({ key: k, label: k[0].toUpperCase() + k.slice(1), n: indents.data ? inCount[k] || 0 : null })),
        ]} />
        <Panel><Load s={indents}>{() => inRows.length ? (<>
          <div className="tbl-wrap"><table className="tbl">
            <thead><tr>{it.th('indent', 'Indent')}{it.th('raised', 'Raised')}{it.th('needed', 'Needed by')}<th>Materials</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{it.rows.map((n: any) => (
              <tr key={n.id}><td className="ref">{n.indent_id}<div className="sub">{n.project}</div></td><td className="nowrap">{date(n.raised_on)}<div className="sub">{n.requested_by}</div></td><td className="nowrap">{date(n.needed_by) || 'No date given'}</td>
                <td>{n.items.map((i: any, k: number) => <div key={k}>{num(i.qty, 2)} {i.unit}, {i.description}</div>)}{n.note && <div className="sub">{n.note}</div>}</td>
                <td><Pill s={n.status} /></td>
                <td className="nowrap">{n.status === 'open' && <button className="btn quiet sm" onClick={() => setStatus(n, 'ordered')}>Mark ordered</button>}{n.status !== 'closed' && <button className="btn quiet sm" onClick={() => setStatus(n, 'closed')}>Close</button>}</td></tr>
            ))}</tbody>
          </table></div>
          {it.pager}
        </>) : <Empty title={indents.data?.length ? 'No indents with this status' : 'No indents raised'}>{indents.data?.length ? 'Pick another status above.' : 'Site raises an indent when it needs material.'}</Empty>}</Load></Panel>
      </>)}
      </TabPanel>
      {modal === 'po' && <NewPo onClose={() => setModal(null)} onSaved={done} />}
      {modal === 'grn' && <NewGrn pos={pos.data || []} onClose={() => setModal(null)} onSaved={done} />}
      {modal === 'indent' && <NewIndent onClose={() => setModal(null)} onSaved={done} />}
    </Page>
  );
}
