// Document store, e-way bills and letters. Everything stays on this machine: e-way bills are
// built here as the NIC bulk-upload JSON and uploaded on ewaybillgst.gov.in by hand, and letters
// are printed or saved as Word from the browser.
import express from 'express';
import { db, audit, actor, r2, nextRef } from '../db.js';
import { bad, isDate, today, isAdmin, saveDataUrl, removeUpload } from './util.js';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS documents(
  id INTEGER PRIMARY KEY, title TEXT NOT NULL,
  owner_type TEXT NOT NULL,                 -- company | project | vendor | worker | invoice
  project_id INTEGER REFERENCES projects(id), vendor_id INTEGER REFERENCES vendors(id),
  worker_id INTEGER REFERENCES workers(id), invoice_no TEXT,
  category TEXT NOT NULL, doc_date TEXT, ref_no TEXT, notes TEXT,
  file_path TEXT, file_name TEXT, mime TEXT, size INTEGER,
  root_id INTEGER, revision INTEGER DEFAULT 1, is_current INTEGER DEFAULT 1,
  letter_id INTEGER,                        -- an approved letter filed here, with no file of its own
  uploaded_by TEXT, uploaded_at TEXT DEFAULT (datetime('now','localtime')));
CREATE INDEX IF NOT EXISTS ix_doc_root ON documents(root_id, revision);
CREATE INDEX IF NOT EXISTS ix_doc_cat ON documents(is_current, category);

CREATE TABLE IF NOT EXISTS eway_bills(
  id INTEGER PRIMARY KEY, ref TEXT UNIQUE,
  status TEXT DEFAULT 'draft',              -- draft | json | recorded
  supply_type TEXT, sub_supply_type TEXT, sub_supply_desc TEXT,
  doc_type TEXT, doc_no TEXT, doc_date TEXT,
  from_gstin TEXT, from_name TEXT, from_addr1 TEXT, from_addr2 TEXT, from_place TEXT, from_pincode TEXT, from_state TEXT, act_from_state TEXT,
  to_gstin TEXT, to_name TEXT, to_addr1 TEXT, to_addr2 TEXT, to_place TEXT, to_pincode TEXT, to_state TEXT, act_to_state TEXT,
  project_id INTEGER REFERENCES projects(id), vendor_id INTEGER REFERENCES vendors(id),
  trans_mode TEXT, trans_distance INTEGER, transporter_id TEXT, transporter_name TEXT,
  trans_doc_no TEXT, trans_doc_date TEXT, vehicle_no TEXT, vehicle_type TEXT,
  total_value REAL, cgst REAL, sgst REAL, igst REAL, cess REAL, tot_inv_value REAL,
  ewb_no TEXT, ewb_date TEXT, valid_until TEXT,
  created_by TEXT, created_at TEXT DEFAULT (datetime('now','localtime')), updated_at TEXT);
CREATE TABLE IF NOT EXISTS eway_items(
  id INTEGER PRIMARY KEY, bill_id INTEGER REFERENCES eway_bills(id) ON DELETE CASCADE,
  product_name TEXT, hsn TEXT, qty REAL, unit TEXT, taxable REAL,
  gst_rate REAL, cgst_rate REAL, sgst_rate REAL, igst_rate REAL);
CREATE TABLE IF NOT EXISTS vendor_ewbs(
  id INTEGER PRIMARY KEY, ewb_no TEXT, ewb_date TEXT, vendor_id INTEGER REFERENCES vendors(id),
  project_id INTEGER REFERENCES projects(id), doc_no TEXT, value REAL, vehicle_no TEXT, valid_until TEXT, note TEXT,
  created_by TEXT, created_at TEXT DEFAULT (datetime('now','localtime')));

CREATE TABLE IF NOT EXISTS letters(
  id INTEGER PRIMARY KEY, ref_no TEXT UNIQUE, letter_date TEXT, project_id INTEGER REFERENCES projects(id),
  template TEXT, to_name TEXT, to_designation TEXT, to_office TEXT, to_address TEXT,
  subject TEXT, reference TEXT, body TEXT, sign_name TEXT, sign_designation TEXT,
  status TEXT DEFAULT 'draft',              -- draft | submitted | approved | rejected
  remark TEXT, created_by TEXT, created_at TEXT DEFAULT (datetime('now','localtime')), updated_at TEXT,
  submitted_at TEXT, decided_by TEXT, decided_at TEXT);
`;

export const router = express.Router();

const s = (v, max = 300) => String(v ?? '').trim().slice(0, max);
const idOrNull = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 ? n : null; };
const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/;
const PIN_RE = /^[1-9]\d{5}$/;
const fail = (res, e) => bad(res, e.message || 'That did not work.', e.status || 500);

// ================================================================ documents
export const OWNER_TYPES = ['company', 'project', 'vendor', 'worker', 'invoice'];
export const CATEGORIES = ['GST certificate', 'Agreement', 'PAN card', 'Invoice', 'Bill', 'Receipt', 'Drawing', 'Letter',
  'Proforma invoice', 'Work order', 'E-way bill', 'Other'];
const DOC_MIME = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

const DOC_SELECT = `SELECT d.*, p.code project_code, p.name project_name, v.name vendor_name, v.gstin vendor_gstin,
    w.name worker_name, w.code worker_code, l.ref_no letter_ref, l.subject letter_subject
  FROM documents d LEFT JOIN projects p ON p.id = d.project_id LEFT JOIN vendors v ON v.id = d.vendor_id
  LEFT JOIN workers w ON w.id = d.worker_id LEFT JOIN letters l ON l.id = d.letter_id`;

router.get('/documents', (req, res) => {
  const rows = db.prepare(`${DOC_SELECT} ORDER BY d.uploaded_at DESC, d.id DESC`).all();
  const older = new Map();
  for (const r of rows) if (!r.is_current) { const list = older.get(r.root_id) || []; list.push(r); older.set(r.root_id, list); }
  const current = rows.filter((r) => r.is_current).map((r) => ({
    ...r, history: (older.get(r.root_id) || []).sort((a, b) => b.revision - a.revision),
  }));
  res.json({ documents: current, categories: CATEGORIES });
});

/** Reads and checks the owner fields; returns the values to store, or an error message. */
function ownerOf(b) {
  const type = s(b.owner_type).toLowerCase();
  if (!OWNER_TYPES.includes(type)) return { error: 'Choose who the document belongs to.', field: 'owner_type' };
  const o = { owner_type: type, project_id: null, vendor_id: null, worker_id: null, invoice_no: null };
  if (type === 'project') {
    o.project_id = idOrNull(b.project_id);
    if (!o.project_id || !db.prepare('SELECT 1 FROM projects WHERE id = ?').get(o.project_id)) return { error: 'Choose the project.', field: 'project_id' };
  } else if (type === 'vendor') {
    o.vendor_id = idOrNull(b.vendor_id);
    if (!o.vendor_id || !db.prepare('SELECT 1 FROM vendors WHERE id = ?').get(o.vendor_id)) return { error: 'Choose the vendor.', field: 'vendor_id' };
  } else if (type === 'worker') {
    o.worker_id = idOrNull(b.worker_id);
    if (!o.worker_id || !db.prepare('SELECT 1 FROM workers WHERE id = ?').get(o.worker_id)) return { error: 'Choose the worker.', field: 'worker_id' };
  } else if (type === 'invoice') {
    o.invoice_no = s(b.invoice_no, 60);
    if (!o.invoice_no) return { error: 'Enter the invoice number.', field: 'invoice_no' };
    // an invoice can also say whose it is and which job it was for
    o.vendor_id = idOrNull(b.vendor_id);
    o.project_id = idOrNull(b.project_id);
  }
  return o;
}

router.post('/documents', (req, res) => {
  const b = req.body || {};
  const title = s(b.title, 200);
  if (!title) return bad(res, 'Give the document a title.', 400, 'title');
  const o = ownerOf(b);
  if (o.error) return bad(res, o.error, 400, o.field);
  const category = CATEGORIES.includes(b.category) ? b.category : null;
  if (!category) return bad(res, 'Choose a category.', 400, 'category');
  if (b.doc_date && !isDate(b.doc_date)) return bad(res, 'Enter the document date as a full date.', 400, 'doc_date');
  const mime = /^data:([\w.+/-]+);base64,/.exec(String(b.file?.data_url || ''))?.[1];
  if (!mime) return bad(res, 'Choose a file to upload.', 400, 'file');
  if (!DOC_MIME.includes(mime)) return bad(res, 'Only PDF, JPG, PNG or WEBP files can be stored here.', 400, 'file');

  // the same title for the same owner is a new revision of that document
  const same = db.prepare(`SELECT id, root_id, revision FROM documents WHERE is_current = 1 AND lower(title) = lower(?) AND owner_type = ?
      AND COALESCE(project_id,0) = COALESCE(?,0) AND COALESCE(vendor_id,0) = COALESCE(?,0) AND COALESCE(worker_id,0) = COALESCE(?,0)
      AND COALESCE(lower(invoice_no),'') = COALESCE(lower(?),'')`)
    .get(title, o.owner_type, o.project_id, o.vendor_id, o.worker_id, o.invoice_no);
  if (same && !b.replace) {
    return res.status(409).json({ error: `"${title}" is already stored for this owner. Replace it with this file? The old one is kept as a previous revision.`, conflict: { id: same.id, revision: same.revision } });
  }

  let file;
  try { file = saveDataUrl(b.file.data_url, b.file.name, 'documents'); } catch (e) { return fail(res, e); }
  const id = db.transaction(() => {
    if (same) db.prepare('UPDATE documents SET is_current = 0 WHERE id = ?').run(same.id);
    const newId = db.prepare(`INSERT INTO documents(title, owner_type, project_id, vendor_id, worker_id, invoice_no, category, doc_date, ref_no, notes,
        file_path, file_name, mime, size, root_id, revision, is_current, uploaded_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)`)
      .run(title, o.owner_type, o.project_id, o.vendor_id, o.worker_id, o.invoice_no, category, b.doc_date || null, s(b.ref_no, 80), s(b.notes, 1000),
        file.path, file.name, file.mime, file.size, same ? same.root_id : null, same ? same.revision + 1 : 1, actor()).lastInsertRowid;
    if (!same) db.prepare('UPDATE documents SET root_id = ? WHERE id = ?').run(newId, newId);
    return newId;
  })();
  audit(same ? 'replaced' : 'uploaded', 'document', id, `${title} (${category}${same ? `, revision ${same.revision + 1}` : ''})`);
  res.json({ ok: true, id, revision: same ? same.revision + 1 : 1 });
});

router.delete('/documents/:id', (req, res) => {
  if (!isAdmin(req)) return bad(res, 'Only an admin can delete documents.', 403);
  const d = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
  if (!d) return bad(res, 'That document is not here any more.', 404);
  db.transaction(() => {
    db.prepare('DELETE FROM documents WHERE id = ?').run(d.id);
    // deleting the latest revision brings the one before it back
    if (d.is_current) {
      const prev = db.prepare('SELECT id FROM documents WHERE root_id = ? ORDER BY revision DESC LIMIT 1').get(d.root_id);
      if (prev) db.prepare('UPDATE documents SET is_current = 1 WHERE id = ?').run(prev.id);
    }
  })();
  if (d.file_path) removeUpload(d.file_path);
  audit('deleted', 'document', d.id, `${d.title}${d.revision > 1 ? `, revision ${d.revision}` : ''}`);
  res.json({ ok: true });
});

// ================================================================ e-way bills
export const STATES = [
  ['01', 'Jammu and Kashmir'], ['02', 'Himachal Pradesh'], ['03', 'Punjab'], ['04', 'Chandigarh'], ['05', 'Uttarakhand'],
  ['06', 'Haryana'], ['07', 'Delhi'], ['08', 'Rajasthan'], ['09', 'Uttar Pradesh'], ['10', 'Bihar'], ['11', 'Sikkim'],
  ['12', 'Arunachal Pradesh'], ['13', 'Nagaland'], ['14', 'Manipur'], ['15', 'Mizoram'], ['16', 'Tripura'], ['17', 'Meghalaya'],
  ['18', 'Assam'], ['19', 'West Bengal'], ['20', 'Jharkhand'], ['21', 'Odisha'], ['22', 'Chhattisgarh'], ['23', 'Madhya Pradesh'],
  ['24', 'Gujarat'], ['26', 'Dadra and Nagar Haveli and Daman and Diu'], ['27', 'Maharashtra'], ['29', 'Karnataka'], ['30', 'Goa'],
  ['31', 'Lakshadweep'], ['32', 'Kerala'], ['33', 'Tamil Nadu'], ['34', 'Puducherry'], ['35', 'Andaman and Nicobar Islands'],
  ['36', 'Telangana'], ['37', 'Andhra Pradesh'], ['38', 'Ladakh'], ['97', 'Other territory'],
];
const STATE_CODES = new Set(STATES.map((x) => x[0]));
// NIC codes; 5 "for own use" covers moving material from one of our sites to another
const SUB_TYPES = { 1: 'Supply', 4: 'Job work', 5: 'For own use', 8: 'Others' };
const DOC_TYPES = ['INV', 'CHL', 'BIL'];
const UNITS = ['BAG', 'BDL', 'BOX', 'CBM', 'KGS', 'LTR', 'MTR', 'MTS', 'NOS', 'PCS', 'QTL', 'ROL', 'SET', 'SQF', 'SQM', 'TON', 'UNT', 'OTH'];

function billWithItems(id) {
  const b = db.prepare(`SELECT e.*, p.code project_code, v.name vendor_name FROM eway_bills e
    LEFT JOIN projects p ON p.id = e.project_id LEFT JOIN vendors v ON v.id = e.vendor_id WHERE e.id = ?`).get(id);
  if (b) b.items = db.prepare('SELECT * FROM eway_items WHERE bill_id = ? ORDER BY id').all(id);
  return b;
}

router.get('/eway-bills', (req, res) => {
  const ids = db.prepare('SELECT id FROM eway_bills ORDER BY created_at DESC, id DESC').all();
  res.json({
    bills: ids.map((r) => billWithItems(r.id)),
    vendor_ewbs: db.prepare(`SELECT x.*, v.name vendor_name, p.code project_code FROM vendor_ewbs x
      LEFT JOIN vendors v ON v.id = x.vendor_id LEFT JOIN projects p ON p.id = x.project_id ORDER BY x.ewb_date DESC, x.id DESC`).all(),
    gstins: db.prepare('SELECT * FROM gstins ORDER BY is_default DESC, state').all(),
    company: db.prepare('SELECT * FROM company WHERE id = 1').get() || {},
    projects: db.prepare('SELECT id, code, name, location, state FROM projects ORDER BY code').all(),
    vendors: db.prepare("SELECT id, name, gstin, state FROM vendors WHERE status = 'approved' ORDER BY name").all(),
    states: STATES.map(([code, name]) => ({ code, name })),
    units: UNITS,
    next_ref: nextRef('eway_bills', 'ref', 'EWB'),
  });
});

/** Checks a bill sent from the form and returns the row to store, or { error, field }. */
function cleanBill(b) {
  const e = (error, field) => ({ error, field });
  const supply = b.supply_type === 'I' ? 'I' : b.supply_type === 'O' ? 'O' : null;
  if (!supply) return e('Choose outward or inward supply.', 'supply_type');
  const sub = String(b.sub_supply_type || '');
  if (!SUB_TYPES[sub]) return e('Choose the sub-type of supply.', 'sub_supply_type');
  const subDesc = s(b.sub_supply_desc, 20);
  if (sub === '8' && !subDesc) return e('Say what kind of movement this is when the sub-type is Others.', 'sub_supply_desc');
  if (!DOC_TYPES.includes(b.doc_type)) return e('Choose the document type.', 'doc_type');
  const docNo = s(b.doc_no, 16).toUpperCase();
  if (!/^[A-Z0-9/-]{1,16}$/.test(docNo)) return e('The document number can have up to 16 letters, digits, / or -.', 'doc_no');
  if (!isDate(b.doc_date)) return e('Enter the document date.', 'doc_date');
  if (b.doc_date > today()) return e('The document date cannot be in the future.', 'doc_date');

  const side = (k, label, allowUrp) => {
    const g = s(b[`${k}_gstin`], 15).toUpperCase();
    if (!(allowUrp && g === 'URP') && !GSTIN_RE.test(g)) {
      return e(`The ${label} GSTIN should have 15 characters, for example 32AAXFR1223R1ZN${allowUrp ? ', or URP for an unregistered party' : ''}.`, `${k}_gstin`);
    }
    if (!s(b[`${k}_name`])) return e(`Enter the ${label} name.`, `${k}_name`);
    if (!s(b[`${k}_addr1`])) return e(`Enter the ${label} address.`, `${k}_addr1`);
    if (!s(b[`${k}_place`])) return e(`Enter the ${label} place.`, `${k}_place`);
    const pin = s(b[`${k}_pincode`], 6);
    if (!PIN_RE.test(pin)) return e(`The ${label} pincode should be 6 digits and not start with 0.`, `${k}_pincode`);
    const act = String(b[`act_${k}_state`] || '');
    if (!STATE_CODES.has(act)) return e(`Choose the ${label} state.`, `act_${k}_state`);
    // the registered state is the one in the GSTIN; an unregistered party is taken at its address
    const state = g === 'URP' ? act : g.slice(0, 2);
    if (!STATE_CODES.has(state)) return e(`The ${label} GSTIN does not start with a known state code.`, `${k}_gstin`);
    return {
      [`${k}_gstin`]: g, [`${k}_name`]: s(b[`${k}_name`], 100), [`${k}_addr1`]: s(b[`${k}_addr1`], 120), [`${k}_addr2`]: s(b[`${k}_addr2`], 120),
      [`${k}_place`]: s(b[`${k}_place`], 50), [`${k}_pincode`]: pin, [`${k}_state`]: state, [`act_${k}_state`]: act,
    };
  };
  // our side is "from" on outward supply and "to" on inward
  const from = side('from', 'from', supply === 'I');
  if (from.error) return from;
  const to = side('to', 'to', supply === 'O');
  if (to.error) return to;

  const mode = String(b.trans_mode || '');
  if (!['1', '2', '3', '4'].includes(mode)) return e('Choose how the goods travel.', 'trans_mode');
  const dist = Number(b.trans_distance);
  if (!Number.isInteger(dist) || dist < 0 || dist > 4000) return e('Enter the distance in whole kilometres, up to 4000.', 'trans_distance');
  const tid = s(b.transporter_id, 15).toUpperCase();
  if (tid && !GSTIN_RE.test(tid) && !/^\d{2}[A-Z0-9]{13}$/.test(tid)) return e('The transporter ID is a 15 character GSTIN or TRANSIN.', 'transporter_id');
  const vehicle = s(b.vehicle_no, 20).toUpperCase().replace(/[\s-]/g, '');
  if (vehicle && !/^[A-Z]{2}[0-9A-Z]{2,7}\d{4}$/.test(vehicle) && !/^TM[A-Z0-9]{6,12}$/.test(vehicle)) {
    return e('Enter the vehicle number like KL14AB1234.', 'vehicle_no');
  }
  if (mode === '1' && !vehicle && !tid) return e('Give a vehicle number or a transporter ID for road transport.', 'vehicle_no');
  const tdoc = s(b.trans_doc_no, 15);
  if (mode !== '1' && !tdoc) return e('Enter the railway receipt, airway bill or bill of lading number.', 'trans_doc_no');
  if (b.trans_doc_date && !isDate(b.trans_doc_date)) return e('Enter the transport document date as a full date.', 'trans_doc_date');

  const lines = Array.isArray(b.items) ? b.items.filter((i) => s(i.product_name) || Number(i.taxable)) : [];
  if (!lines.length) return e('Add at least one item.', 'items');
  if (lines.length > 250) return e('An e-way bill can carry at most 250 items.', 'items');
  const intra = from.from_state === to.to_state;
  const items = [];
  for (const [n, i] of lines.entries()) {
    const at = `Item ${n + 1}: `;
    if (!s(i.product_name)) return e(`${at}enter the product name.`, 'items');
    const hsn = s(i.hsn, 8);
    if (!/^\d{4,8}$/.test(hsn)) return e(`${at}the HSN code should be 4 to 8 digits.`, 'items');
    const qty = Number(i.qty), taxable = Number(i.taxable), rate = Number(i.gst_rate ?? 0);
    if (!(qty > 0)) return e(`${at}enter the quantity.`, 'items');
    if (!UNITS.includes(i.unit)) return e(`${at}choose the unit.`, 'items');
    if (!(taxable > 0)) return e(`${at}enter the taxable value.`, 'items');
    if (![0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40].includes(rate)) return e(`${at}choose a GST rate.`, 'items');
    items.push({ product_name: s(i.product_name, 100), hsn, qty, unit: i.unit, taxable: r2(taxable), gst_rate: rate,
      cgst_rate: intra ? rate / 2 : 0, sgst_rate: intra ? rate / 2 : 0, igst_rate: intra ? 0 : rate });
  }
  const total = r2(items.reduce((a, i) => a + i.taxable, 0));
  const cgst = r2(items.reduce((a, i) => a + (i.taxable * i.cgst_rate) / 100, 0));
  const igst = r2(items.reduce((a, i) => a + (i.taxable * i.igst_rate) / 100, 0));
  return {
    row: {
      supply_type: supply, sub_supply_type: sub, sub_supply_desc: sub === '8' ? subDesc : '', doc_type: b.doc_type, doc_no: docNo, doc_date: b.doc_date,
      ...from, ...to, project_id: idOrNull(b.project_id), vendor_id: idOrNull(b.vendor_id),
      trans_mode: mode, trans_distance: dist, transporter_id: tid, transporter_name: s(b.transporter_name, 100),
      trans_doc_no: tdoc, trans_doc_date: b.trans_doc_date || '', vehicle_no: vehicle, vehicle_type: b.vehicle_type === 'O' ? 'O' : 'R',
      total_value: total, cgst, sgst: cgst, igst, cess: 0, tot_inv_value: r2(total + cgst * 2 + igst),
    },
    items,
  };
}

const BILL_COLS = ['supply_type', 'sub_supply_type', 'sub_supply_desc', 'doc_type', 'doc_no', 'doc_date',
  'from_gstin', 'from_name', 'from_addr1', 'from_addr2', 'from_place', 'from_pincode', 'from_state', 'act_from_state',
  'to_gstin', 'to_name', 'to_addr1', 'to_addr2', 'to_place', 'to_pincode', 'to_state', 'act_to_state', 'project_id', 'vendor_id',
  'trans_mode', 'trans_distance', 'transporter_id', 'transporter_name', 'trans_doc_no', 'trans_doc_date', 'vehicle_no', 'vehicle_type',
  'total_value', 'cgst', 'sgst', 'igst', 'cess', 'tot_inv_value'];
const insertItem = () => db.prepare(`INSERT INTO eway_items(bill_id, product_name, hsn, qty, unit, taxable, gst_rate, cgst_rate, sgst_rate, igst_rate)
  VALUES (@bill_id, @product_name, @hsn, @qty, @unit, @taxable, @gst_rate, @cgst_rate, @sgst_rate, @igst_rate)`);

router.post('/eway-bills', (req, res) => {
  const c = cleanBill(req.body || {});
  if (c.error) return bad(res, c.error, 400, c.field);
  const ref = nextRef('eway_bills', 'ref', 'EWB');
  const id = db.transaction(() => {
    const newId = db.prepare(`INSERT INTO eway_bills(ref, status, ${BILL_COLS.join(', ')}, created_by, updated_at)
      VALUES (@ref, 'draft', ${BILL_COLS.map((k) => '@' + k).join(', ')}, @created_by, datetime('now','localtime'))`)
      .run({ ...c.row, ref, created_by: actor() }).lastInsertRowid;
    const ins = insertItem();
    for (const i of c.items) ins.run({ ...i, bill_id: newId });
    return newId;
  })();
  audit('drafted', 'e-way bill', ref, `${c.row.doc_type} ${c.row.doc_no}, ${c.row.tot_inv_value}`);
  res.json({ ok: true, id, ref });
});

router.put('/eway-bills/:id', (req, res) => {
  const old = db.prepare('SELECT * FROM eway_bills WHERE id = ?').get(req.params.id);
  if (!old) return bad(res, 'That e-way bill is not here any more.', 404);
  if (old.status === 'recorded') return bad(res, 'This bill already has an EWB number, so it cannot be changed here.', 409);
  const c = cleanBill(req.body || {});
  if (c.error) return bad(res, c.error, 400, c.field);
  db.transaction(() => {
    // a changed bill needs a fresh JSON, so it goes back to draft
    db.prepare(`UPDATE eway_bills SET status = 'draft', ${BILL_COLS.map((k) => `${k} = @${k}`).join(', ')}, updated_at = datetime('now','localtime') WHERE id = @id`)
      .run({ ...c.row, id: old.id });
    db.prepare('DELETE FROM eway_items WHERE bill_id = ?').run(old.id);
    const ins = insertItem();
    for (const i of c.items) ins.run({ ...i, bill_id: old.id });
  })();
  audit('edited', 'e-way bill', old.ref, `${c.row.doc_type} ${c.row.doc_no}`);
  res.json({ ok: true });
});

const ddmmyyyy = (iso) => (isDate(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');

/** One bill in the NIC bulk-upload layout. */
function nicBill(b) {
  const ours = b.supply_type === 'O' ? b.from_gstin : b.to_gstin;
  return {
    userGstin: ours,
    supplyType: b.supply_type,
    subSupplyType: String(b.sub_supply_type),
    subSupplyDesc: b.sub_supply_desc || '',
    docType: b.doc_type,
    docNo: b.doc_no,
    docDate: ddmmyyyy(b.doc_date),
    fromGstin: b.from_gstin,
    fromTrdName: b.from_name,
    fromAddr1: b.from_addr1,
    fromAddr2: b.from_addr2 || '',
    fromPlace: b.from_place,
    fromPincode: Number(b.from_pincode),
    fromStateCode: Number(b.from_state),
    actFromStateCode: Number(b.act_from_state),
    toGstin: b.to_gstin,
    toTrdName: b.to_name,
    toAddr1: b.to_addr1,
    toAddr2: b.to_addr2 || '',
    toPlace: b.to_place,
    toPincode: Number(b.to_pincode),
    toStateCode: Number(b.to_state),
    actToStateCode: Number(b.act_to_state),
    transactionType: 1,
    otherValue: 0,
    totalValue: b.total_value,
    cgstValue: b.cgst,
    sgstValue: b.sgst,
    igstValue: b.igst,
    cessValue: b.cess || 0,
    cessNonAdvolValue: 0,
    totInvValue: b.tot_inv_value,
    transMode: b.trans_mode,
    transDistance: String(b.trans_distance),
    transporterId: b.transporter_id || '',
    transporterName: b.transporter_name || '',
    transDocNo: b.trans_doc_no || '',
    transDocDate: ddmmyyyy(b.trans_doc_date),
    vehicleNo: b.vehicle_no || '',
    vehicleType: b.vehicle_type || 'R',
    itemList: b.items.map((i, n) => ({
      itemNo: n + 1,
      productName: i.product_name,
      productDesc: i.product_name,
      hsnCode: Number(i.hsn),
      quantity: i.qty,
      qtyUnit: i.unit,
      taxableAmount: i.taxable,
      cgstRate: i.cgst_rate,
      sgstRate: i.sgst_rate,
      igstRate: i.igst_rate,
      cessRate: 0,
      cessNonAdvol: 0,
    })),
  };
}

router.post('/eway-bills/:id/json', (req, res) => {
  const b = billWithItems(req.params.id);
  if (!b) return bad(res, 'That e-way bill is not here any more.', 404);
  if (b.status === 'draft') {
    db.prepare("UPDATE eway_bills SET status = 'json', updated_at = datetime('now','localtime') WHERE id = ?").run(b.id);
    audit('generated JSON', 'e-way bill', b.ref, '');
  }
  res.json({ filename: `${b.ref}.json`, json: { version: '1.0.0621', billLists: [nicBill(b)] } });
});

router.post('/eway-bills/:id/record', (req, res) => {
  const b = db.prepare('SELECT * FROM eway_bills WHERE id = ?').get(req.params.id);
  if (!b) return bad(res, 'That e-way bill is not here any more.', 404);
  const no = String(req.body?.ewb_no || '').replace(/\s/g, '');
  if (!/^\d{12}$/.test(no)) return bad(res, 'An EWB number has 12 digits.', 400, 'ewb_no');
  const on = req.body?.ewb_date || today();
  if (!isDate(on)) return bad(res, 'Enter the date the EWB was generated.', 400, 'ewb_date');
  const until = req.body?.valid_until;
  if (!isDate(until)) return bad(res, 'Enter the valid-until date shown on the portal.', 400, 'valid_until');
  if (until < on) return bad(res, 'Valid until cannot be before the generation date.', 400, 'valid_until');
  db.prepare("UPDATE eway_bills SET status = 'recorded', ewb_no = ?, ewb_date = ?, valid_until = ?, updated_at = datetime('now','localtime') WHERE id = ?")
    .run(no, on, until, b.id);
  audit('recorded EWB number', 'e-way bill', b.ref, `${no}, valid until ${until}`);
  res.json({ ok: true });
});

router.delete('/eway-bills/:id', (req, res) => {
  const b = db.prepare('SELECT * FROM eway_bills WHERE id = ?').get(req.params.id);
  if (!b) return bad(res, 'That e-way bill is not here any more.', 404);
  if (b.status === 'recorded') return bad(res, 'This bill has an EWB number; cancel it on the portal instead.', 409);
  if (b.created_by !== actor() && !isAdmin(req)) return bad(res, 'Only the person who made this bill or an admin can delete it.', 403);
  db.prepare('DELETE FROM eway_bills WHERE id = ?').run(b.id);
  audit('deleted', 'e-way bill', b.ref, '');
  res.json({ ok: true });
});

router.post('/vendor-ewbs', (req, res) => {
  const b = req.body || {};
  const no = String(b.ewb_no || '').replace(/\s/g, '');
  if (!/^\d{12}$/.test(no)) return bad(res, 'An EWB number has 12 digits.', 400, 'ewb_no');
  if (!isDate(b.ewb_date)) return bad(res, 'Enter the EWB date.', 400, 'ewb_date');
  const vendor = idOrNull(b.vendor_id);
  if (!vendor || !db.prepare('SELECT 1 FROM vendors WHERE id = ?').get(vendor)) return bad(res, 'Choose the vendor.', 400, 'vendor_id');
  const value = Number(b.value);
  if (!(value > 0)) return bad(res, 'Enter the value of goods.', 400, 'value');
  if (b.valid_until && !isDate(b.valid_until)) return bad(res, 'Enter valid until as a full date.', 400, 'valid_until');
  if (db.prepare('SELECT 1 FROM vendor_ewbs WHERE ewb_no = ?').get(no)) return bad(res, 'That EWB number is already recorded.', 409, 'ewb_no');
  const id = db.prepare(`INSERT INTO vendor_ewbs(ewb_no, ewb_date, vendor_id, project_id, doc_no, value, vehicle_no, valid_until, note, created_by)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(no, b.ewb_date, vendor, idOrNull(b.project_id), s(b.doc_no, 30), r2(value),
    s(b.vehicle_no, 20).toUpperCase().replace(/\s/g, ''), b.valid_until || '', s(b.note, 300), actor()).lastInsertRowid;
  audit('recorded', 'vendor e-way bill', no, `${r2(value)}`);
  res.json({ ok: true, id });
});

router.delete('/vendor-ewbs/:id', (req, res) => {
  if (!isAdmin(req)) return bad(res, 'Only an admin can delete a recorded vendor e-way bill.', 403);
  const x = db.prepare('SELECT * FROM vendor_ewbs WHERE id = ?').get(req.params.id);
  if (!x) return bad(res, 'That entry is not here any more.', 404);
  db.prepare('DELETE FROM vendor_ewbs WHERE id = ?').run(x.id);
  audit('deleted', 'vendor e-way bill', x.ewb_no, '');
  res.json({ ok: true });
});

// ================================================================ letters
/** Financial year of a date, as 2026-27 (the year starts in April). */
function fy(iso) {
  const y = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7));
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}
function nextLetterRef(iso) {
  const prefix = `RC/LTR/${fy(iso)}/`;
  const row = db.prepare('SELECT ref_no FROM letters WHERE ref_no LIKE ? ORDER BY length(ref_no) DESC, ref_no DESC LIMIT 1').get(`${prefix}%`);
  const n = row ? parseInt(row.ref_no.slice(prefix.length), 10) + 1 : 1;
  return `${prefix}${String(n).padStart(3, '0')}`;
}

const LETTER_SELECT = `SELECT l.*, p.code project_code, p.name project_name FROM letters l LEFT JOIN projects p ON p.id = l.project_id`;

router.get('/letters', (req, res) => {
  res.json({
    // your own drafts, and every letter that has been sent for approval
    letters: db.prepare(`${LETTER_SELECT} WHERE l.status <> 'draft' OR l.created_by = ? ORDER BY COALESCE(l.updated_at, l.created_at) DESC, l.id DESC`).all(actor()),
    company: db.prepare('SELECT * FROM company WHERE id = 1').get() || {},
    gstin: db.prepare('SELECT * FROM gstins ORDER BY is_default DESC, id LIMIT 1').get() || null,
    projects: db.prepare('SELECT id, code, name, client, executing_agency, location, nit_no FROM projects ORDER BY code').all(),
    next_ref: nextLetterRef(today()),
  });
});

function cleanLetter(b) {
  const date = b.letter_date || today();
  if (!isDate(date)) return { error: 'Enter the letter date.', field: 'letter_date' };
  const pid = idOrNull(b.project_id);
  if (pid && !db.prepare('SELECT 1 FROM projects WHERE id = ?').get(pid)) return { error: 'That project is not here any more.', field: 'project_id' };
  return {
    letter_date: date, project_id: pid, template: s(b.template, 40), to_name: s(b.to_name, 120), to_designation: s(b.to_designation, 120),
    to_office: s(b.to_office, 200), to_address: s(b.to_address, 400), subject: s(b.subject, 400), reference: s(b.reference, 1000),
    body: s(b.body, 20000), sign_name: s(b.sign_name, 120), sign_designation: s(b.sign_designation, 120),
  };
}
const LETTER_COLS = ['letter_date', 'project_id', 'template', 'to_name', 'to_designation', 'to_office', 'to_address', 'subject', 'reference', 'body', 'sign_name', 'sign_designation'];

function readyToSubmit(l) {
  if (!l.to_name && !l.to_office) return { error: 'Say who the letter is to.', field: 'to_name' };
  if (!l.subject) return { error: 'Write the subject.', field: 'subject' };
  if (!l.body) return { error: 'Write the body of the letter.', field: 'body' };
  if (/\[[^\]\n]{1,60}\]/.test(`${l.subject}\n${l.body}\n${l.reference}`)) return { error: 'Fill in the parts in square brackets before sending it for approval.', field: 'body' };
  if (!l.sign_name) return { error: 'Enter who signs the letter.', field: 'sign_name' };
  return null;
}

router.post('/letters', (req, res) => {
  const l = cleanLetter(req.body || {});
  if (l.error) return bad(res, l.error, 400, l.field);
  if (!l.subject && !l.body) return bad(res, 'Write a subject or some of the letter before saving.', 400, 'subject');
  const submit = Boolean(req.body?.submit);
  if (submit) { const p = readyToSubmit(l); if (p) return bad(res, p.error, 400, p.field); }
  const ref = nextLetterRef(l.letter_date);
  const id = db.prepare(`INSERT INTO letters(ref_no, ${LETTER_COLS.join(', ')}, status, created_by, updated_at, submitted_at)
    VALUES (@ref_no, ${LETTER_COLS.map((k) => '@' + k).join(', ')}, @status, @created_by, datetime('now','localtime'), ${submit ? "datetime('now','localtime')" : 'NULL'})`)
    .run({ ...l, ref_no: ref, status: submit ? 'submitted' : 'draft', created_by: actor() }).lastInsertRowid;
  audit(submit ? 'sent for approval' : 'drafted', 'letter', ref, l.subject);
  res.json({ ok: true, id, ref_no: ref });
});

router.put('/letters/:id', (req, res) => {
  const old = db.prepare('SELECT * FROM letters WHERE id = ?').get(req.params.id);
  if (!old) return bad(res, 'That letter is not here any more.', 404);
  if (old.created_by !== actor()) return bad(res, 'Only the person who wrote this letter can change it.', 403);
  if (!['draft', 'rejected'].includes(old.status)) return bad(res, 'This letter has been sent for approval, so it cannot be changed now.', 409);
  const l = cleanLetter(req.body || {});
  if (l.error) return bad(res, l.error, 400, l.field);
  const submit = Boolean(req.body?.submit);
  if (submit) { const p = readyToSubmit(l); if (p) return bad(res, p.error, 400, p.field); }
  db.prepare(`UPDATE letters SET ${LETTER_COLS.map((k) => `${k} = @${k}`).join(', ')}, status = @status, updated_at = datetime('now','localtime'),
      submitted_at = ${submit ? "datetime('now','localtime')" : 'submitted_at'} WHERE id = @id`)
    .run({ ...l, id: old.id, status: submit ? 'submitted' : 'draft' });
  audit(submit ? 'sent for approval' : 'edited', 'letter', old.ref_no, l.subject);
  res.json({ ok: true, id: old.id, ref_no: old.ref_no });
});

router.post('/letters/:id/decide', (req, res) => {
  if (!isAdmin(req)) return bad(res, 'Only an admin can approve or reject letters.', 403);
  const l = db.prepare('SELECT * FROM letters WHERE id = ?').get(req.params.id);
  if (!l) return bad(res, 'That letter is not here any more.', 404);
  if (l.status !== 'submitted') return bad(res, 'Only a letter waiting for approval can be decided.', 409);
  const decision = req.body?.decision;
  if (!['approve', 'reject'].includes(decision)) return bad(res, 'Choose approve or reject.', 400);
  const remark = s(req.body?.remark, 500);
  if (decision === 'reject' && !remark) return bad(res, 'Say why the letter is rejected, so the writer can fix it.', 400, 'remark');
  db.transaction(() => {
    db.prepare("UPDATE letters SET status = ?, remark = ?, decided_by = ?, decided_at = datetime('now','localtime') WHERE id = ?")
      .run(decision === 'approve' ? 'approved' : 'rejected', remark, actor(), l.id);
    // an approved letter is filed in the document store; the row points back at the letter, which is the file
    if (decision === 'approve' && !db.prepare('SELECT 1 FROM documents WHERE letter_id = ?').get(l.id)) {
      const docId = db.prepare(`INSERT INTO documents(title, owner_type, project_id, category, doc_date, ref_no, notes, letter_id, revision, is_current, uploaded_by)
        VALUES (?,?,?,?,?,?,?,?,1,1,?)`).run(`${l.ref_no} ${l.subject}`.slice(0, 200), l.project_id ? 'project' : 'company', l.project_id, 'Letter',
        l.letter_date, l.ref_no, [l.to_name, l.to_office].filter(Boolean).join(', '), l.id, actor()).lastInsertRowid;
      db.prepare('UPDATE documents SET root_id = ? WHERE id = ?').run(docId, docId);
    }
  })();
  audit(decision === 'approve' ? 'approved' : 'rejected', 'letter', l.ref_no, remark);
  res.json({ ok: true });
});

router.delete('/letters/:id', (req, res) => {
  const l = db.prepare('SELECT * FROM letters WHERE id = ?').get(req.params.id);
  if (!l) return bad(res, 'That letter is not here any more.', 404);
  if (l.status === 'approved') return bad(res, 'An approved letter is filed in the document store and cannot be deleted here.', 409);
  if (l.created_by !== actor() && !isAdmin(req)) return bad(res, 'Only the person who wrote this letter or an admin can delete it.', 403);
  db.prepare('DELETE FROM letters WHERE id = ?').run(l.id);
  audit('deleted', 'letter', l.ref_no, l.subject);
  res.json({ ok: true });
});
