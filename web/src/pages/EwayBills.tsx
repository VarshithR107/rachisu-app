import { useState } from 'react';
import { Download, FileCheck2, Pencil, Plus, Printer, Trash2 } from 'lucide-react';
import { api, useApi, useScope } from '../api';
import { Empty, Field, Load, Modal, Page, Panel, Pill, TabPanel, Tabs, useForm, useTab } from '../components/ui';
import { date, inr, num, todayIso } from '../lib/format';

const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/;
const PIN_RE = /^[1-9]\d{5}$/;
const SUB_TYPES: [string, string][] = [['1', 'Supply'], ['4', 'Job work'], ['5', 'Own use or site to site'], ['8', 'Others']];
const DOC_TYPES: [string, string][] = [['INV', 'Tax invoice'], ['CHL', 'Delivery challan'], ['BIL', 'Bill of supply']];
const MODES: [string, string][] = [['1', 'Road'], ['2', 'Rail'], ['3', 'Air'], ['4', 'Ship']];
const RATES = [0, 0.25, 3, 5, 12, 18, 28];
const UNIT_NAMES: Record<string, string> = {
  BAG: 'Bags', BDL: 'Bundles', BOX: 'Boxes', CBM: 'Cubic metres', KGS: 'Kilograms', LTR: 'Litres', MTR: 'Metres', MTS: 'Metric tonnes',
  NOS: 'Numbers', PCS: 'Pieces', QTL: 'Quintals', ROL: 'Rolls', SET: 'Sets', SQF: 'Square feet', SQM: 'Square metres', TON: 'Tonnes', UNT: 'Units', OTH: 'Others',
};
const STATUS: Record<string, { s: string; label: string }> = {
  draft: { s: 'open', label: 'Draft' }, json: { s: 'ordered', label: 'JSON generated' }, recorded: { s: 'done', label: 'EWB recorded' },
};

type Item = { product_name: string; hsn: string; qty: string; unit: string; taxable: string; gst_rate: string };
const blankItem = (): Item => ({ product_name: '', hsn: '', qty: '', unit: 'NOS', taxable: '', gst_rate: '18' });
type Data = { bills: any[]; vendor_ewbs: any[]; gstins: any[]; company: any; projects: any[]; vendors: any[]; states: { code: string; name: string }[]; units: string[]; next_ref: string };

const esc = (x: any) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const pinIn = (s: string) => /\b[1-9]\d{5}\b/.exec(s || '')?.[0] || '';
/** "32, 3rd B Cross, Mathikere, Bangalore 560054" gives "Bangalore". */
const placeIn = (s: string) => {
  const parts = String(s || '').split(',').map((x) => x.replace(/\b\d{6}\b/, '').trim()).filter(Boolean);
  return parts[parts.length - 1] || '';
};
const r2 = (n: number) => Math.round(n * 100) / 100;

function totals(items: Item[], fromGstin: string, toGstin: string, fromAct: string, toAct: string) {
  const fs = /^\d{2}/.test(fromGstin) ? fromGstin.slice(0, 2) : fromAct;
  const ts = /^\d{2}/.test(toGstin) ? toGstin.slice(0, 2) : toAct;
  const intra = Boolean(fs) && fs === ts;
  let taxable = 0, tax = 0;
  for (const i of items) { const t = Number(i.taxable) || 0; taxable += t; tax += (t * (Number(i.gst_rate) || 0)) / 100; }
  return { intra, taxable: r2(taxable), cgst: intra ? r2(tax / 2) : 0, sgst: intra ? r2(tax / 2) : 0, igst: intra ? 0 : r2(tax), total: r2(taxable + tax) };
}

function blankBill(d: Data, project: number | null) {
  const g = d.gstins[0] || {};
  const p = d.projects.find((x) => x.id === project);
  const stateOf = (name: string) => d.states.find((s) => s.name.toLowerCase() === String(name || '').toLowerCase())?.code || '';
  return {
    supply_type: 'O', sub_supply_type: '1', sub_supply_desc: '', doc_type: 'INV', doc_no: '', doc_date: todayIso(),
    from_gstin: g.gstin || '', from_name: g.trade_name || g.legal_name || d.company.legal_name || '', from_addr1: g.billing_address || d.company.address || '', from_addr2: '',
    from_place: placeIn(g.billing_address || d.company.address), from_pincode: pinIn(g.billing_address || d.company.address), act_from_state: g.state_code || '',
    to_gstin: '', to_name: '', to_addr1: p?.location || '', to_addr2: '', to_place: placeIn(p?.location), to_pincode: pinIn(p?.location), act_to_state: stateOf(p?.state),
    project_id: project ? String(project) : '', vendor_id: '',
    trans_mode: '1', trans_distance: '', transporter_id: '', transporter_name: '', trans_doc_no: '', trans_doc_date: '', vehicle_no: '', vehicle_type: 'R',
  };
}

function Side({ k, title, d, f, urp }: { k: 'from' | 'to'; title: string; d: Data; f: ReturnType<typeof useForm<any>>; urp: boolean }) {
  const v = f.v;
  const gstin = String(v[`${k}_gstin`] || '').toUpperCase();
  const gBad = gstin !== '' && !(urp && gstin === 'URP') && !GSTIN_RE.test(gstin);
  const pin = String(v[`${k}_pincode`] || '');
  const pBad = pin !== '' && !PIN_RE.test(pin);
  const stateOf = (name: string) => d.states.find((s) => s.name.toLowerCase() === String(name || '').toLowerCase())?.code || '';
  const fill = (key: string) => {
    const [t, id] = key.split(':');
    const set = (o: Record<string, string>) => f.setV((s: any) => ({ ...s, ...Object.fromEntries(Object.entries(o).map(([x, y]) => [`${k}_${x}`, y])) }));
    if (t === 'g') {
      const g = d.gstins.find((x) => String(x.id) === id); if (!g) return;
      set({ gstin: g.gstin, name: g.trade_name || g.legal_name, addr1: g.billing_address || '', place: placeIn(g.billing_address), pincode: pinIn(g.billing_address) });
      f.setV((s: any) => ({ ...s, [`act_${k}_state`]: g.state_code }));
    } else if (t === 'p') {
      const p = d.projects.find((x) => String(x.id) === id); if (!p) return;
      // a site is ours, so it carries our GSTIN for that state when we have one
      const g = d.gstins.find((x) => x.state_code === stateOf(p.state));
      set({ gstin: g?.gstin || '', name: `${d.company.trade_name || d.company.legal_name || ''}, ${p.code} site`.replace(/^, /, ''), addr1: p.location || '', place: placeIn(p.location), pincode: pinIn(p.location) });
      f.setV((s: any) => ({ ...s, [`act_${k}_state`]: stateOf(p.state), project_id: String(p.id) }));
    } else if (t === 'v') {
      const x = d.vendors.find((y) => String(y.id) === id); if (!x) return;
      set({ gstin: x.gstin || (urp ? 'URP' : ''), name: x.name, addr1: '', place: '', pincode: '' });
      f.setV((s: any) => ({ ...s, [`act_${k}_state`]: x.gstin ? x.gstin.slice(0, 2) : stateOf(x.state), vendor_id: String(x.id) }));
    }
  };
  return (
    <fieldset className="full" style={{ border: '1px solid var(--rule)', borderRadius: 'var(--r)', padding: '12px 14px 14px', margin: 0, minWidth: 0 }}>
      <legend style={{ padding: '0 6px', fontWeight: 600 }}>{title}</legend>
      <div className="form">
        <Field label="Fill from" full>
          <select value="" onChange={(e) => fill(e.target.value)}>
            <option value="">Pick a GSTIN, project site or vendor to fill these fields</option>
            <optgroup label="Our GSTINs">{d.gstins.map((g) => <option key={g.id} value={`g:${g.id}`}>{g.gstin}, {g.state}</option>)}</optgroup>
            <optgroup label="Project sites">{d.projects.map((p) => <option key={p.id} value={`p:${p.id}`}>{p.code}, {p.location}</option>)}</optgroup>
            <optgroup label="Vendors">{d.vendors.map((x) => <option key={x.id} value={`v:${x.id}`}>{x.name}</option>)}</optgroup>
          </select>
        </Field>
        <Field label="GSTIN" hint={gBad ? `15 characters, for example 32AAXFR1223R1ZN${urp ? ', or URP if unregistered' : ''}` : urp ? 'URP for an unregistered party' : undefined}>
          <input value={v[`${k}_gstin`]} onChange={(e) => f.setV((s: any) => ({ ...s, [`${k}_gstin`]: e.target.value.toUpperCase() }))} maxLength={15} aria-invalid={gBad || undefined} />
        </Field>
        <Field label="Name"><input value={v[`${k}_name`]} onChange={f.set(`${k}_name`)} /></Field>
        <Field label="Address line 1"><input value={v[`${k}_addr1`]} onChange={f.set(`${k}_addr1`)} /></Field>
        <Field label="Address line 2"><input value={v[`${k}_addr2`]} onChange={f.set(`${k}_addr2`)} /></Field>
        <Field label="Place"><input value={v[`${k}_place`]} onChange={f.set(`${k}_place`)} /></Field>
        <Field label="Pincode" hint={pBad ? '6 digits, not starting with 0' : undefined}>
          <input value={pin} inputMode="numeric" maxLength={6} onChange={f.set(`${k}_pincode`)} aria-invalid={pBad || undefined} />
        </Field>
        <Field label="State">
          <select value={v[`act_${k}_state`]} onChange={f.set(`act_${k}_state`)}>
            <option value="">Choose the state</option>
            {d.states.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
          </select>
        </Field>
      </div>
    </fieldset>
  );
}

function BillForm({ d, bill, onClose, onSaved }: { d: Data; bill: any | null; onClose: () => void; onSaved: () => void }) {
  const { project, toast } = useScope();
  const init = bill ? Object.fromEntries(Object.keys(blankBill(d, null)).map((k) => [k, bill[k] == null ? '' : String(bill[k])])) : blankBill(d, project);
  const f = useForm<any>(init);
  const [items, setItems] = useState<Item[]>(bill ? bill.items.map((i: any) => ({ product_name: i.product_name, hsn: i.hsn, qty: String(i.qty), unit: i.unit, taxable: String(i.taxable), gst_rate: String(i.gst_rate) })) : [blankItem()]);
  const v = f.v;
  const setItem = (i: number, p: Partial<Item>) => setItems(items.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const t = totals(items, v.from_gstin, v.to_gstin, v.act_from_state, v.act_to_state);
  const { meta } = useScope();
  const pickHsn = (i: number, code: string) => {
    const h = (meta.hsn || []).find((x: any) => x.code === code);
    setItem(i, h ? { hsn: String(h.code).replace(/\D/g, '').slice(0, 8), product_name: items[i].product_name || h.description, gst_rate: String(h.gst_pct ?? items[i].gst_rate) } : { hsn: code });
  };
  // swapping direction swaps the two parties, so our GSTIN stays on our side
  const setSupply = (st: string) => {
    if (st === v.supply_type) return;
    f.setV((s: any) => {
      const n: any = { ...s, supply_type: st };
      for (const k of ['gstin', 'name', 'addr1', 'addr2', 'place', 'pincode']) { n[`from_${k}`] = s[`to_${k}`]; n[`to_${k}`] = s[`from_${k}`]; }
      n.act_from_state = s.act_to_state; n.act_to_state = s.act_from_state;
      return n;
    });
  };
  const save = () => f.run(async () => {
    const body = { ...v, items };
    if (bill) { await api(`eway-bills/${bill.id}`, { method: 'PUT', body }); toast(`${bill.ref} saved. Download the JSON again before uploading.`); }
    else { const r = await api('eway-bills', { body }); toast(`${r.ref} saved as a draft`); }
    onSaved();
  });
  return (
    <Modal wide title={bill ? `Edit ${bill.ref}` : `New e-way bill, ${d.next_ref}`} onClose={onClose} footer={<>
      <span style={{ marginRight: 'auto' }}>Invoice value <strong>{inr(t.total, true)}</strong></span>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={f.busy} onClick={save}>{bill ? 'Save changes' : 'Save draft'}</button>
    </>}>
      {f.error && <div className="err" role="alert">{f.error}</div>}
      <div className="form">
        <Field label="Supply type">
          <div className="seg" role="group" aria-label="Supply type" style={{ alignSelf: 'flex-start' }}>
            <button type="button" aria-pressed={v.supply_type === 'O'} onClick={() => setSupply('O')}>Outward</button>
            <button type="button" aria-pressed={v.supply_type === 'I'} onClick={() => setSupply('I')}>Inward</button>
          </div>
        </Field>
        <Field label="Sub-type">
          <select value={v.sub_supply_type} onChange={f.set('sub_supply_type')}>{SUB_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </Field>
        {v.sub_supply_type === '8' && <Field label="Describe the movement" full hint="Up to 20 characters"><input maxLength={20} value={v.sub_supply_desc} onChange={f.set('sub_supply_desc')} /></Field>}
        <Field label="Document type">
          <select value={v.doc_type} onChange={f.set('doc_type')}>{DOC_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </Field>
        <Field label="Document number" hint="Up to 16 letters, digits, / or -">
          <input maxLength={16} value={v.doc_no} onChange={(e) => f.setV((s: any) => ({ ...s, doc_no: e.target.value.toUpperCase() }))} />
        </Field>
        <Field label="Document date"><input type="date" max={todayIso()} value={v.doc_date} onChange={f.set('doc_date')} /></Field>
        <Field label="Project" hint="Optional, for your own records">
          <select value={v.project_id} onChange={f.set('project_id')}><option value="">Not linked</option>{d.projects.map((p) => <option key={p.id} value={p.id}>{p.code}</option>)}</select>
        </Field>

        <Side k="from" title={v.supply_type === 'O' ? 'From, our side' : 'From, the supplier'} d={d} f={f} urp={v.supply_type === 'I'} />
        <Side k="to" title={v.supply_type === 'O' ? 'To, the receiver' : 'To, our side'} d={d} f={f} urp={v.supply_type === 'O'} />

        <div className="full">
          <div className="tbl-wrap free" style={{ border: '1px solid var(--rule)', borderRadius: 'var(--r-sm)' }}>
            <table className="tbl">
              <thead><tr><th scope="col">Product</th><th scope="col">HSN</th><th scope="col">Quantity</th><th scope="col">Unit</th><th scope="col">Taxable value (₹)</th><th scope="col">GST %</th><th scope="col"><span className="sr-only">Remove</span></th></tr></thead>
              <tbody>{items.map((it, i) => (
                <tr key={i}>
                  <td><input style={{ minWidth: 160, width: '100%' }} value={it.product_name} onChange={(e) => setItem(i, { product_name: e.target.value })} aria-label={`Item ${i + 1} product`} /></td>
                  <td><input style={{ width: 96 }} list="ewb-hsn" inputMode="numeric" value={it.hsn} onChange={(e) => pickHsn(i, e.target.value)} aria-label={`Item ${i + 1} HSN`} aria-invalid={(it.hsn !== '' && !/^\d{4,8}$/.test(it.hsn)) || undefined} /></td>
                  <td><input style={{ width: 80 }} inputMode="decimal" value={it.qty} onChange={(e) => setItem(i, { qty: e.target.value })} aria-label={`Item ${i + 1} quantity`} /></td>
                  <td><select style={{ width: 130 }} value={it.unit} onChange={(e) => setItem(i, { unit: e.target.value })} aria-label={`Item ${i + 1} unit`}>{d.units.map((u) => <option key={u} value={u}>{UNIT_NAMES[u] || u}</option>)}</select></td>
                  <td><input style={{ width: 120 }} inputMode="decimal" value={it.taxable} onChange={(e) => setItem(i, { taxable: e.target.value })} aria-label={`Item ${i + 1} taxable value`} /></td>
                  <td><select style={{ width: 76 }} value={it.gst_rate} onChange={(e) => setItem(i, { gst_rate: e.target.value })} aria-label={`Item ${i + 1} GST rate`}>{RATES.map((r) => <option key={r} value={String(r)}>{r}</option>)}</select></td>
                  <td><button className="icon-btn" disabled={items.length === 1} onClick={() => setItems(items.filter((_, j) => j !== i))} aria-label={`Remove item ${i + 1}`}><Trash2 /></button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <datalist id="ewb-hsn">{(meta.hsn || []).map((h: any) => <option key={h.code} value={h.code}>{h.description}</option>)}</datalist>
          <button className="btn quiet sm" style={{ marginTop: 6 }} onClick={() => setItems([...items, blankItem()])}><Plus aria-hidden />Add an item</button>
          <dl className="kv" style={{ marginTop: 10, maxWidth: 420, marginLeft: 'auto' }}>
            <dt>Taxable value</dt><dd className="num">{inr(t.taxable, true)}</dd>
            {t.intra ? <><dt>CGST</dt><dd>{inr(t.cgst, true)}</dd><dt>SGST</dt><dd>{inr(t.sgst, true)}</dd></> : <><dt>IGST</dt><dd>{inr(t.igst, true)}</dd></>}
            <dt>Invoice value</dt><dd><strong>{inr(t.total, true)}</strong></dd>
          </dl>
          <p className="muted small" style={{ textAlign: 'right' }}>{t.intra ? 'Same state on both sides, so CGST and SGST.' : 'Different states, so IGST.'}</p>
        </div>

        <Field label="Transport mode">
          <select value={v.trans_mode} onChange={f.set('trans_mode')}>{MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </Field>
        <Field label="Distance" suffix="km" hint="Approximate road distance, up to 4000"><input inputMode="numeric" value={v.trans_distance} onChange={f.set('trans_distance')} /></Field>
        <Field label="Transporter ID" hint="Transporter's GSTIN or TRANSIN, if a transporter carries it">
          <input maxLength={15} value={v.transporter_id} onChange={(e) => f.setV((s: any) => ({ ...s, transporter_id: e.target.value.toUpperCase() }))} />
        </Field>
        <Field label="Transporter name"><input value={v.transporter_name} onChange={f.set('transporter_name')} /></Field>
        {v.trans_mode === '1' ? <>
          <Field label="Vehicle number" hint="Like KL14AB1234"><input value={v.vehicle_no} onChange={(e) => f.setV((s: any) => ({ ...s, vehicle_no: e.target.value.toUpperCase() }))} /></Field>
          <Field label="Vehicle type">
            <select value={v.vehicle_type} onChange={f.set('vehicle_type')}><option value="R">Regular</option><option value="O">Over dimensional cargo</option></select>
          </Field>
        </> : <>
          <Field label="Transport document number" hint="Railway receipt, airway bill or bill of lading"><input value={v.trans_doc_no} onChange={f.set('trans_doc_no')} /></Field>
          <Field label="Transport document date"><input type="date" value={v.trans_doc_date} onChange={f.set('trans_doc_date')} /></Field>
        </>}
      </div>
    </Modal>
  );
}

function RecordEwb({ bill, onClose, onSaved }: { bill: any; onClose: () => void; onSaved: () => void }) {
  const { toast } = useScope();
  const f = useForm({ ewb_no: '', ewb_date: todayIso(), valid_until: '' });
  const save = () => f.run(async () => { await api(`eway-bills/${bill.id}/record`, { body: f.v }); toast(`EWB number recorded on ${bill.ref}`); onSaved(); });
  return (
    <Modal title={`Record the EWB number for ${bill.ref}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={f.busy} onClick={save}>Record EWB number</button></>}>
      {f.error && <div className="err" role="alert">{f.error}</div>}
      <p className="muted" style={{ marginTop: 0 }}>Copy these from the portal after uploading the JSON.</p>
      <div className="form">
        <Field label="EWB number" hint="12 digits" full><input inputMode="numeric" maxLength={14} value={f.v.ewb_no} onChange={f.set('ewb_no')} /></Field>
        <Field label="Generated on"><input type="date" value={f.v.ewb_date} onChange={f.set('ewb_date')} /></Field>
        <Field label="Valid until"><input type="date" value={f.v.valid_until} onChange={f.set('valid_until')} /></Field>
      </div>
    </Modal>
  );
}

function VendorEwbForm({ d, onClose, onSaved }: { d: Data; onClose: () => void; onSaved: () => void }) {
  const { project, toast } = useScope();
  const f = useForm({ ewb_no: '', ewb_date: todayIso(), vendor_id: '', project_id: project ? String(project) : '', doc_no: '', value: '', vehicle_no: '', valid_until: '', note: '' });
  const save = () => f.run(async () => { await api('vendor-ewbs', { body: f.v }); toast('Vendor e-way bill recorded'); onSaved(); });
  return (
    <Modal title="Record a vendor e-way bill" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={f.busy} onClick={save}>Record e-way bill</button></>}>
      {f.error && <div className="err" role="alert">{f.error}</div>}
      <div className="form">
        <Field label="EWB number" hint="12 digits"><input inputMode="numeric" maxLength={14} value={f.v.ewb_no} onChange={f.set('ewb_no')} /></Field>
        <Field label="EWB date"><input type="date" value={f.v.ewb_date} onChange={f.set('ewb_date')} /></Field>
        <Field label="Vendor"><select value={f.v.vendor_id} onChange={f.set('vendor_id')}><option value="">Choose a vendor</option>{d.vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></Field>
        <Field label="Project"><select value={f.v.project_id} onChange={f.set('project_id')}><option value="">Not linked</option>{d.projects.map((p) => <option key={p.id} value={p.id}>{p.code}</option>)}</select></Field>
        <Field label="Their invoice or challan number"><input value={f.v.doc_no} onChange={f.set('doc_no')} /></Field>
        <Field label="Value of goods" suffix="₹"><input inputMode="decimal" value={f.v.value} onChange={f.set('value')} /></Field>
        <Field label="Vehicle number"><input value={f.v.vehicle_no} onChange={(e) => f.setV((s) => ({ ...s, vehicle_no: e.target.value.toUpperCase() }))} /></Field>
        <Field label="Valid until"><input type="date" value={f.v.valid_until} onChange={f.set('valid_until')} /></Field>
        <Field label="Note" full><input value={f.v.note} onChange={f.set('note')} /></Field>
      </div>
    </Modal>
  );
}

/** A printable copy of the bill, laid out like the portal's own print, for saving as PDF. */
function printBill(b: any, d: Data, onBlocked: () => void) {
  const st = (c: string) => d.states.find((s) => s.code === c)?.name || c;
  const money = (n: any) => inr(n, true);
  const party = (k: string) => `<b>${esc(b[`${k}_name`])}</b><br>GSTIN ${esc(b[`${k}_gstin`])}<br>${esc(b[`${k}_addr1`])}${b[`${k}_addr2`] ? `<br>${esc(b[`${k}_addr2`])}` : ''}<br>${esc(b[`${k}_place`])} ${esc(b[`${k}_pincode`])}<br>${esc(st(b[`act_${k}_state`]))}`;
  const rows = b.items.map((i: any, n: number) => `<tr><td>${n + 1}</td><td>${esc(i.product_name)}</td><td>${esc(i.hsn)}</td><td class="r">${num(i.qty, 3)} ${esc(i.unit)}</td><td class="r">${money(i.taxable)}</td><td class="r">${i.igst_rate ? `IGST ${i.igst_rate}%` : `CGST ${i.cgst_rate}% + SGST ${i.sgst_rate}%`}</td></tr>`).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(b.ref)}${b.ewb_no ? ` EWB ${esc(b.ewb_no)}` : ''}</title><style>
    body{font:12px/1.45 Arial,Helvetica,sans-serif;color:#111;margin:24px} h1{font-size:18px;margin:0 0 2px} .muted{color:#555}
    table{width:100%;border-collapse:collapse;margin-top:10px} td,th{border:1px solid #999;padding:5px 7px;vertical-align:top;text-align:left} th{background:#eee}
    .r{text-align:right} .two td{width:50%} .box{border:1px solid #999;padding:8px 10px;margin-top:10px} @page{size:A4;margin:14mm}
  </style></head><body>
    <h1>e-Way Bill ${b.ewb_no ? `no. ${esc(b.ewb_no)}` : '(not yet generated on the portal)'}</h1>
    <div class="muted">Our reference ${esc(b.ref)}${b.ewb_no ? `, generated ${esc(date(b.ewb_date))}, valid until ${esc(date(b.valid_until))}` : ''}</div>
    <table><tr><th>Supply</th><td>${b.supply_type === 'O' ? 'Outward' : 'Inward'}, ${esc(SUB_TYPES.find((x) => x[0] === b.sub_supply_type)?.[1] || '')}${b.sub_supply_desc ? ` (${esc(b.sub_supply_desc)})` : ''}</td>
      <th>Document</th><td>${esc(DOC_TYPES.find((x) => x[0] === b.doc_type)?.[1] || b.doc_type)} ${esc(b.doc_no)}, ${esc(date(b.doc_date))}</td></tr></table>
    <table class="two"><tr><th>From</th><th>To</th></tr><tr><td>${party('from')}</td><td>${party('to')}</td></tr></table>
    <table><thead><tr><th>#</th><th>Product</th><th>HSN</th><th class="r">Quantity</th><th class="r">Taxable value</th><th class="r">Tax rate</th></tr></thead><tbody>${rows}</tbody></table>
    <table><tr><th>Taxable value</th><td class="r">${money(b.total_value)}</td><th>CGST</th><td class="r">${money(b.cgst)}</td><th>SGST</th><td class="r">${money(b.sgst)}</td><th>IGST</th><td class="r">${money(b.igst)}</td><th>Invoice value</th><td class="r"><b>${money(b.tot_inv_value)}</b></td></tr></table>
    <div class="box"><b>Transport</b>: ${esc(MODES.find((x) => x[0] === b.trans_mode)?.[1] || '')}, ${esc(b.trans_distance)} km${b.transporter_name ? `, ${esc(b.transporter_name)}` : ''}${b.transporter_id ? ` (${esc(b.transporter_id)})` : ''}${b.vehicle_no ? `, vehicle ${esc(b.vehicle_no)}${b.vehicle_type === 'O' ? ' (over dimensional cargo)' : ''}` : ''}${b.trans_doc_no ? `, document ${esc(b.trans_doc_no)} ${esc(date(b.trans_doc_date))}` : ''}</div>
    <script>window.onload=function(){window.print()}</script></body></html>`;
  const w = window.open('', '_blank');
  if (!w) { onBlocked(); return; }
  w.document.write(html);
  w.document.close();
}

export default function EwayBills() {
  const { toast, user } = useScope();
  const s = useApi<Data>('eway-bills');
  const [tab, setTab] = useTab(['authored', 'vendor']);
  const [edit, setEdit] = useState<any | null | undefined>(undefined);
  const [rec, setRec] = useState<any | null>(null);
  const [vend, setVend] = useState(false);
  const today = todayIso();
  const blocked = () => toast('The browser blocked the print window. Allow pop-ups for this site and try again.', 'bad');

  const downloadJson = async (b: any) => {
    try {
      const r = await api(`eway-bills/${b.id}/json`, { method: 'POST' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(r.json, null, 2)], { type: 'application/json' }));
      a.download = r.filename;
      a.click();
      URL.revokeObjectURL(a.href);
      toast(`${r.filename} downloaded. Upload it on ewaybillgst.gov.in under e-Waybill, Generate bulk.`);
      s.reload();
    } catch (e: any) { toast(e.message, 'bad'); }
  };
  const del = async (b: any) => {
    if (!window.confirm(`Delete ${b.ref}? This cannot be undone.`)) return;
    try { await api(`eway-bills/${b.id}`, { method: 'DELETE' }); toast(`${b.ref} deleted`); s.reload(); } catch (e: any) { toast(e.message, 'bad'); }
  };
  const delVendor = async (x: any) => {
    if (!window.confirm(`Delete vendor EWB ${x.ewb_no}?`)) return;
    try { await api(`vendor-ewbs/${x.id}`, { method: 'DELETE' }); toast('Entry deleted'); s.reload(); } catch (e: any) { toast(e.message, 'bad'); }
  };
  const validity = (until: string) => !until ? null : until < today
    ? <div className="sub" style={{ color: 'var(--brick)' }}>Expired {date(until)}</div>
    : <div className="sub">Valid until {date(until)}</div>;

  return (
    <Page title="E-way bills" sub="Build a bill, download the NIC JSON, upload it on ewaybillgst.gov.in, then record the EWB number."
      actions={tab === 'authored'
        ? <button className="btn primary" disabled={!s.data} onClick={() => setEdit(null)}><Plus aria-hidden />New e-way bill</button>
        : <button className="btn primary" disabled={!s.data} onClick={() => setVend(true)}><Plus aria-hidden />Record a vendor EWB</button>}>
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'authored', label: 'Authored', n: s.data?.bills.length }, { key: 'vendor', label: 'Vendor EWBs', n: s.data?.vendor_ewbs.length },
      ]} />
      <TabPanel k={tab}>
        <Load s={s}>{(d: Data) => tab === 'authored' ? (
          <Panel>{d.bills.length ? (
            <div className="tbl-wrap"><table className="tbl">
              <thead><tr><th scope="col">Bill</th><th scope="col">Document</th><th scope="col">Route</th><th scope="col" className="num">Invoice value</th><th scope="col">Vehicle</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>{d.bills.map((b) => (
                <tr key={b.id}>
                  <td className="ref">{b.ref}<div className="sub">{b.supply_type === 'O' ? 'Outward' : 'Inward'}{b.project_code ? `, ${b.project_code}` : ''}</div></td>
                  <td className="nowrap">{DOC_TYPES.find((x) => x[0] === b.doc_type)?.[1]} {b.doc_no}<div className="sub">{date(b.doc_date)}</div></td>
                  <td style={{ minWidth: 150 }}>{b.from_place} to {b.to_place}<div className="sub">{b.supply_type === 'O' ? b.to_name : b.from_name}, {num(b.trans_distance)} km</div></td>
                  <td className="num">{inr(b.tot_inv_value)}</td>
                  <td className="nowrap">{b.vehicle_no || b.trans_doc_no || <span className="muted">Not given</span>}</td>
                  <td><Pill s={STATUS[b.status]?.s || b.status} label={STATUS[b.status]?.label} />{b.ewb_no && <div className="sub ref">{b.ewb_no}</div>}{b.status === 'recorded' && validity(b.valid_until)}</td>
                  <td><div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, minWidth: 230, maxWidth: 360 }}>
                    {b.status !== 'recorded' && <button className="btn quiet sm" onClick={() => setEdit(b)}><Pencil aria-hidden />Edit</button>}
                    <button className="btn quiet sm" onClick={() => downloadJson(b)}><Download aria-hidden />Download JSON</button>
                    <button className="btn quiet sm" onClick={() => printBill(b, d, blocked)}><Printer aria-hidden />Save PDF</button>
                    {b.status !== 'recorded' && <button className="btn quiet sm" onClick={() => setRec(b)}><FileCheck2 aria-hidden />Record EWB number</button>}
                    {b.status !== 'recorded' && (b.created_by === user.username || user.role === 'Admin') && <button className="icon-btn" onClick={() => del(b)} aria-label={`Delete ${b.ref}`}><Trash2 /></button>}
                  </div>
                  </td>
                </tr>
              ))}</tbody>
            </table></div>
          ) : <Empty title="No e-way bills made here yet">Make a new e-way bill for material leaving the yard or moving between sites.</Empty>}</Panel>
        ) : (
          <Panel note="E-way bills that suppliers generated for goods sent to us">{d.vendor_ewbs.length ? (
            <div className="tbl-wrap"><table className="tbl">
              <thead><tr><th scope="col">EWB number</th><th scope="col">Date</th><th scope="col">Vendor</th><th scope="col" className="num">Value</th><th scope="col">Vehicle</th><th scope="col">Validity</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>{d.vendor_ewbs.map((x) => (
                <tr key={x.id}>
                  <td className="ref">{x.ewb_no}{x.doc_no && <div className="sub">Their document {x.doc_no}</div>}</td>
                  <td className="nowrap">{date(x.ewb_date)}</td>
                  <td>{x.vendor_name}{x.project_code && <div className="sub">{x.project_code}</div>}{x.note && <div className="sub">{x.note}</div>}</td>
                  <td className="num">{inr(x.value)}</td>
                  <td className="nowrap">{x.vehicle_no}</td>
                  <td className="nowrap">{validity(x.valid_until) || <span className="muted">Not entered</span>}</td>
                  <td>{user.role === 'Admin' && <button className="icon-btn" onClick={() => delVendor(x)} aria-label={`Delete ${x.ewb_no}`}><Trash2 /></button>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          ) : <Empty title="No vendor e-way bills recorded">Record the EWB number from a supplier's bill when the material reaches site.</Empty>}</Panel>
        )}</Load>
      </TabPanel>
      {edit !== undefined && s.data && <BillForm d={s.data} bill={edit} onClose={() => setEdit(undefined)} onSaved={() => { setEdit(undefined); s.reload(); }} />}
      {rec && <RecordEwb bill={rec} onClose={() => setRec(null)} onSaved={() => { setRec(null); s.reload(); }} />}
      {vend && s.data && <VendorEwbForm d={s.data} onClose={() => setVend(false)} onSaved={() => { setVend(false); s.reload(); }} />}
    </Page>
  );
}
