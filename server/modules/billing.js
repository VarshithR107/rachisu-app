// Running-account bills (what was billed to the client, what each pass order cut, what came in)
// and the bill of quantities with executed quantities against each item.
import express from 'express';
import { db, audit, actor, r2 } from '../db.js';
import { bad, isDate, roleOf, saveDataUrl, removeUpload } from './util.js';

export const router = express.Router();

const WORKS = ['Civil', 'Electrical', 'Advance'];
const STATUSES = ['submitted', 'certified', 'paid'];
// The deduction lines a CPWD pass order carries, with the usual rate on the gross bill.
// Mobilisation advance interest and anything not itemised have no fixed rate.
const DEDUCTIONS = [
  { key: 'sd', label: 'Security deposit', pct: 2.5 },
  { key: 'it_tds', label: 'Income tax TDS', pct: 2 },
  { key: 'gst_tds', label: 'GST TDS', pct: 2 },
  { key: 'labour_cess', label: 'Labour cess', pct: 1 },
  { key: 'mob_interest', label: 'Mobilisation advance interest', pct: null },
  { key: 'other_ded', label: 'Other / not itemised', pct: null },
];

const RA_COLS = [
  ['work', "TEXT DEFAULT 'Civil'"], ['status', "TEXT DEFAULT 'submitted'"], ['gst', 'REAL DEFAULT 0'],
  ...DEDUCTIONS.map((d) => [d.key, 'REAL DEFAULT 0']),
  ['received', 'REAL DEFAULT 0'], ['doc_path', 'TEXT'], ['doc_name', 'TEXT'], ['notes', 'TEXT'],
  ['created_by', 'TEXT'], ['created_at', 'TEXT'], ['updated_by', 'TEXT'], ['updated_at', 'TEXT'],
];
const BOQ_COLS = [['executed_qty', 'REAL DEFAULT 0'], ['created_by', 'TEXT'], ['updated_by', 'TEXT'], ['updated_at', 'TEXT']];

export function upgrade(database) {
  const add = (table, cols) => {
    const have = new Set(database.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
    const added = [];
    for (const [c, t] of cols) if (!have.has(c)) { database.exec(`ALTER TABLE ${table} ADD COLUMN ${c} ${t}`); added.push(c); }
    return added;
  };
  const raAdded = add('ra_bills', RA_COLS);
  add('boq_items', BOQ_COLS);
  // Bills entered before deductions were itemised: keep their total as "not itemised", and treat a bill
  // with a received date as paid in full at its net, which is what the dashboard already assumes.
  if (raAdded.includes('other_ded')) database.exec('UPDATE ra_bills SET other_ded = COALESCE(deductions, 0)');
  if (raAdded.includes('status')) {
    database.exec("UPDATE ra_bills SET status = CASE WHEN received_date IS NOT NULL THEN 'paid' ELSE 'certified' END");
  }
  if (raAdded.includes('received')) database.exec('UPDATE ra_bills SET received = COALESCE(net, 0) WHERE received_date IS NOT NULL');
}

const canSeeBills = (req) => ['Admin', 'Accountant'].includes(roleOf(req));
const canEditBoq = (req) => ['Admin', 'Accountant', 'Site engineer'].includes(roleOf(req));
const billsOnly = (req, res, next) => (canSeeBills(req) ? next()
  : bad(res, 'Running bills are open to the accountant and the admin only. Ask the admin if you need to see them.', 403));
const projectOf = (id) => db.prepare('SELECT id, code, name, tender_value, quoted_value FROM projects WHERE id = ?').get(id);
const numOr = (v) => (v === '' || v == null ? 0 : Number(v));

// ---------------------------------------------------------------- running bills
router.get('/ra-bills', billsOnly, (req, res) => {
  const v = parseInt(req.query.project, 10);
  const p = Number.isFinite(v) ? v : null;
  const rows = db.prepare(`SELECT r.*, p.code project_code, p.name project_name FROM ra_bills r JOIN projects p ON p.id = r.project_id
    WHERE (? IS NULL OR r.project_id = ?) ORDER BY r.bill_date DESC, r.id DESC`).all(p, p);
  const sum = (k, list = rows) => r2(list.reduce((a, r) => a + (Number(r[k]) || 0), 0));
  const totals = { bills: rows.length, gross: sum('gross'), gst: sum('gst'), deductions: sum('deductions'), net: sum('net'), received: sum('received') };
  const by_type = DEDUCTIONS.map((d) => ({ ...d, amount: sum(d.key) }));
  const by_work = WORKS.map((w) => {
    const list = rows.filter((r) => (r.work || 'Civil') === w);
    return { work: w, bills: list.length, gross: sum('gross', list), deductions: sum('deductions', list), received: sum('received', list) };
  });
  res.json({ rows, totals, by_type, by_work, deduction_types: DEDUCTIONS, works: WORKS, statuses: STATUSES });
});

function readBill(b) {
  const project = projectOf(parseInt(b.project_id, 10));
  if (!project) return { error: 'Choose the project this bill is for.', field: 'project_id' };
  const work = WORKS.includes(b.work) ? b.work : null;
  if (!work) return { error: 'Choose the work: civil, electrical or advance.', field: 'work' };
  const ra_no = String(b.ra_no || '').trim().slice(0, 40);
  if (!ra_no) return { error: 'Give the running bill number, for example RA-06.', field: 'ra_no' };
  if (!isDate(b.bill_date)) return { error: 'Give the bill date.', field: 'bill_date' };
  const status = STATUSES.includes(b.status) ? b.status : null;
  if (!status) return { error: 'Choose a status: submitted, certified or paid.', field: 'status' };
  const gross = numOr(b.gross);
  if (!Number.isFinite(gross) || gross <= 0) return { error: 'Enter the gross amount of the bill, including GST.', field: 'gross' };
  const gst = numOr(b.gst);
  if (!Number.isFinite(gst) || gst < 0 || gst > gross) return { error: 'The GST amount must be between zero and the gross amount.', field: 'gst' };
  const out = { project_id: project.id, project_code: project.code, work, ra_no, bill_date: b.bill_date, status, gross: r2(gross), gst: r2(gst) };
  let deductions = 0;
  for (const d of DEDUCTIONS) {
    const x = numOr(b[d.key]);
    if (!Number.isFinite(x) || x < 0) return { error: `${d.label} must be zero or more.`, field: d.key };
    out[d.key] = r2(x);
    deductions += x;
  }
  out.deductions = r2(deductions);
  if (out.deductions > out.gross) return { error: 'The deductions add up to more than the gross amount. Check each line.', field: 'other_ded' };
  out.net = r2(out.gross - out.deductions);
  const received = numOr(b.received);
  if (!Number.isFinite(received) || received < 0) return { error: 'The amount received must be zero or more.', field: 'received' };
  out.received = r2(received);
  const rd = String(b.received_date || '').trim();
  if (rd && !isDate(rd)) return { error: 'Give the received date as a date.', field: 'received_date' };
  if (out.received > 0 && !rd) return { error: 'Give the date the money was received.', field: 'received_date' };
  if (rd && rd < out.bill_date) return { error: 'The received date cannot be before the bill date.', field: 'received_date' };
  out.received_date = rd || null;
  out.notes = String(b.notes || '').trim().slice(0, 1000);
  return { bill: out };
}

const BILL_FIELDS = ['project_id', 'work', 'ra_no', 'bill_date', 'status', 'gross', 'gst', ...DEDUCTIONS.map((d) => d.key),
  'deductions', 'net', 'received', 'received_date', 'notes'];

function attach(b) {
  if (!b.doc?.data) return null;
  return saveDataUrl(b.doc.data, b.doc.name, 'ra-bills');
}

router.post('/ra-bills', billsOnly, (req, res) => {
  const r = readBill(req.body || {});
  if (r.error) return bad(res, r.error, 400, r.field);
  const dup = db.prepare('SELECT id FROM ra_bills WHERE project_id = ? AND work = ? AND ra_no = ? COLLATE NOCASE').get(r.bill.project_id, r.bill.work, r.bill.ra_no);
  if (dup) return bad(res, `${r.bill.project_code} already has ${r.bill.work.toLowerCase()} bill ${r.bill.ra_no}. Open that one to change it.`, 409, 'ra_no');
  let doc;
  try { doc = attach(req.body); } catch (e) { return bad(res, e.message, e.status || 400, 'doc'); }
  const who = actor();
  const info = db.prepare(`INSERT INTO ra_bills(${BILL_FIELDS.join(', ')}, doc_path, doc_name, created_by, created_at)
    VALUES (${BILL_FIELDS.map(() => '?').join(', ')}, ?, ?, ?, datetime('now','localtime'))`)
    .run(...BILL_FIELDS.map((k) => r.bill[k]), doc?.path || null, doc?.name || null, who);
  audit('created', 'ra bill', `${r.bill.project_code} ${r.bill.ra_no}`, `${r.bill.work}, gross ${r.bill.gross}, net ${r.bill.net}`, who);
  res.json({ id: info.lastInsertRowid });
});

router.put('/ra-bills/:id', billsOnly, (req, res) => {
  const cur = db.prepare('SELECT * FROM ra_bills WHERE id = ?').get(req.params.id);
  if (!cur) return bad(res, 'That running bill was not found. It may have been removed.', 404);
  const r = readBill(req.body || {});
  if (r.error) return bad(res, r.error, 400, r.field);
  const dup = db.prepare('SELECT id FROM ra_bills WHERE project_id = ? AND work = ? AND ra_no = ? COLLATE NOCASE AND id != ?')
    .get(r.bill.project_id, r.bill.work, r.bill.ra_no, cur.id);
  if (dup) return bad(res, `${r.bill.project_code} already has ${r.bill.work.toLowerCase()} bill ${r.bill.ra_no}.`, 409, 'ra_no');
  let doc;
  try { doc = attach(req.body); } catch (e) { return bad(res, e.message, e.status || 400, 'doc'); }
  let docPath = cur.doc_path, docName = cur.doc_name;
  if (doc || req.body.remove_doc) { removeUpload(cur.doc_path); docPath = doc?.path || null; docName = doc?.name || null; }
  const who = actor();
  db.prepare(`UPDATE ra_bills SET ${BILL_FIELDS.map((k) => `${k} = ?`).join(', ')}, doc_path = ?, doc_name = ?, updated_by = ?,
    updated_at = datetime('now','localtime') WHERE id = ?`).run(...BILL_FIELDS.map((k) => r.bill[k]), docPath, docName, who, cur.id);
  audit('updated', 'ra bill', `${r.bill.project_code} ${r.bill.ra_no}`, `${r.bill.status}, gross ${r.bill.gross}, net ${r.bill.net}, received ${r.bill.received}`, who);
  res.json({ ok: true });
});

router.delete('/ra-bills/:id', billsOnly, (req, res) => {
  if (roleOf(req) !== 'Admin') return bad(res, 'Only the admin can remove a running bill.', 403);
  const cur = db.prepare('SELECT r.*, p.code FROM ra_bills r JOIN projects p ON p.id = r.project_id WHERE r.id = ?').get(req.params.id);
  if (!cur) return bad(res, 'That running bill was not found.', 404);
  db.prepare('DELETE FROM ra_bills WHERE id = ?').run(cur.id);
  removeUpload(cur.doc_path);
  audit('removed', 'ra bill', `${cur.code} ${cur.ra_no}`, `gross ${cur.gross}`, actor());
  res.json({ ok: true });
});

// ---------------------------------------------------------------- bill of quantities
router.get('/boq', (req, res) => {
  const project = projectOf(parseInt(req.query.project, 10));
  if (!project) return bad(res, 'Choose a project to see its bill of quantities.', 400, 'project');
  const rows = db.prepare('SELECT * FROM boq_items WHERE project_id = ? ORDER BY id').all(project.id);
  res.json({ project, rows, can_edit: canEditBoq(req) });
});

function readItem(b, label = '') {
  const at = label ? `${label}: ` : '';
  const sub_head = String(b.sub_head || '').trim().slice(0, 120);
  if (!sub_head) return { error: `${at}give the sub-head, for example SH-I Earthwork.`, field: 'sub_head' };
  const item_no = String(b.item_no || '').trim().slice(0, 40);
  if (!item_no) return { error: `${at}give the item number.`, field: 'item_no' };
  const description = String(b.description || '').trim().slice(0, 2000);
  if (!description) return { error: `${at}describe the item.`, field: 'description' };
  const unit = String(b.unit || '').trim().slice(0, 20);
  const qty = numOr(b.qty), rate = numOr(b.rate), executed_qty = numOr(b.executed_qty);
  if (!Number.isFinite(qty) || qty < 0) return { error: `${at}the quantity must be a number, zero or more.`, field: 'qty' };
  if (!Number.isFinite(rate) || rate < 0) return { error: `${at}the rate must be a number, zero or more.`, field: 'rate' };
  if (!Number.isFinite(executed_qty) || executed_qty < 0) return { error: `${at}the executed quantity must be a number, zero or more.`, field: 'executed_qty' };
  return { item: { sub_head, item_no, description, unit, qty, rate, amount: r2(qty * rate), executed_qty } };
}
const boqWriter = (req, res, next) => (canEditBoq(req) ? next() : bad(res, 'Stores staff can read the BOQ but not change it. Ask the site engineer or accountant.', 403));

router.post('/boq', boqWriter, (req, res) => {
  const project = projectOf(parseInt(req.body?.project_id, 10));
  if (!project) return bad(res, 'Choose the project this item belongs to.', 400, 'project_id');
  const r = readItem(req.body || {});
  if (r.error) return bad(res, r.error.charAt(0).toUpperCase() + r.error.slice(1), 400, r.field);
  const i = r.item, who = actor();
  const info = db.prepare(`INSERT INTO boq_items(project_id, sub_head, item_no, description, unit, qty, rate, amount, executed_qty, created_by)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(project.id, i.sub_head, i.item_no, i.description, i.unit, i.qty, i.rate, i.amount, i.executed_qty, who);
  audit('created', 'boq item', `${project.code} ${i.item_no}`, `${i.qty} ${i.unit} at ${i.rate}`, who);
  res.json({ id: info.lastInsertRowid });
});

router.put('/boq/:id', boqWriter, (req, res) => {
  const cur = db.prepare('SELECT b.*, p.code FROM boq_items b JOIN projects p ON p.id = b.project_id WHERE b.id = ?').get(req.params.id);
  if (!cur) return bad(res, 'That BOQ item was not found. It may have been removed.', 404);
  const r = readItem(req.body || {});
  if (r.error) return bad(res, r.error.charAt(0).toUpperCase() + r.error.slice(1), 400, r.field);
  const i = r.item, who = actor();
  // An item whose quantity and rate did not change keeps its stored amount: older BOQs were loaded with the
  // tendered amount, which can differ from quantity times rate by rounding.
  const amount = Number(cur.qty) === i.qty && Number(cur.rate) === i.rate ? cur.amount : i.amount;
  db.prepare(`UPDATE boq_items SET sub_head = ?, item_no = ?, description = ?, unit = ?, qty = ?, rate = ?, amount = ?, executed_qty = ?,
    updated_by = ?, updated_at = datetime('now','localtime') WHERE id = ?`)
    .run(i.sub_head, i.item_no, i.description, i.unit, i.qty, i.rate, amount, i.executed_qty, who, cur.id);
  audit('updated', 'boq item', `${cur.code} ${i.item_no}`, `${i.qty} ${i.unit} at ${i.rate}, executed ${i.executed_qty}`, who);
  res.json({ ok: true });
});

router.delete('/boq/:id', boqWriter, (req, res) => {
  const cur = db.prepare('SELECT b.*, p.code FROM boq_items b JOIN projects p ON p.id = b.project_id WHERE b.id = ?').get(req.params.id);
  if (!cur) return bad(res, 'That BOQ item was not found.', 404);
  db.prepare('DELETE FROM boq_items WHERE id = ?').run(cur.id);
  audit('removed', 'boq item', `${cur.code} ${cur.item_no}`, cur.description, actor());
  res.json({ ok: true });
});

router.post('/boq/import', boqWriter, (req, res) => {
  const b = req.body || {};
  const project = projectOf(parseInt(b.project_id, 10));
  if (!project) return bad(res, 'Choose the project to import into.', 400, 'project_id');
  const list = Array.isArray(b.rows) ? b.rows : [];
  if (!list.length) return bad(res, 'There are no rows to import. Paste or upload the CSV first.', 400, 'rows');
  if (list.length > 5000) return bad(res, 'That is more than 5,000 rows. Split the file and import it in parts.', 400, 'rows');
  const items = [];
  for (let n = 0; n < list.length; n++) {
    const r = readItem(list[n] || {}, `Row ${n + 1}`);
    if (r.error) return bad(res, r.error, 400, 'rows');
    items.push(r.item);
  }
  const who = actor();
  const ins = db.prepare(`INSERT INTO boq_items(project_id, sub_head, item_no, description, unit, qty, rate, amount, executed_qty, created_by)
    VALUES (?,?,?,?,?,?,?,?,?,?)`);
  db.transaction(() => {
    if (b.replace) db.prepare('DELETE FROM boq_items WHERE project_id = ?').run(project.id);
    for (const i of items) ins.run(project.id, i.sub_head, i.item_no, i.description, i.unit, i.qty, i.rate, i.amount, i.executed_qty, who);
  })();
  audit('imported', 'boq', project.code, `${items.length} items${b.replace ? ', replacing the old BOQ' : ''}`, who);
  res.json({ imported: items.length });
});
