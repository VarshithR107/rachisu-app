// Rachisu site-office system: API + static front end on one port.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db, migrate, r2, audit, actor, nextRef, allocatePayment, APP_ROOT, CPWD_OUT, docsDb, liveDb } from './db.js';
import { router as tenders, tenderDetail } from './tenders.js';
import { migrateModules, mountModules } from './modules/index.js';
import { UPLOAD_DIR } from './modules/util.js';
import { router as auth, requireUser, requireUserPage, requireAdmin, sweepSessions, cleanContact, makeUsername, hashPassword, passwordProblem } from './auth.js';

// SMS and email settings for sign-in codes live in .env (never committed); see .env.example
try { process.loadEnvFile(path.join(APP_ROOT, '.env')); } catch { /* no .env: codes print in this window */ }

migrate();
migrateModules();
sweepSessions();
const app = express();
const PORT = Number(process.env.PORT) || 4100;
app.use(express.json({ limit: '25mb' }));
app.set('trust proxy', 'loopback');

// sign-in routes are open; every other API route and the tender dossiers need a signed-in user
app.use('/api/auth', auth);
app.use('/api', requireUser);

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const shiftDays = (isoDate, n) => { const d = new Date(`${isoDate}T12:00:00`); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const pid = (req) => { const v = parseInt(req.query.project, 10); return Number.isFinite(v) ? v : null; };
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
// The Saturday that starts the labour week containing a date (weeks run Sat to Fri).
const weekStart = (isoDate) => { const d = new Date(`${isoDate}T12:00:00`); return shiftDays(isoDate, -((d.getDay() + 1) % 7)); };

const PAID = '(SELECT COALESCE(SUM(a.amount),0) FROM payment_allocations a WHERE a.expense_id = e.id)';
const BATCH_AMT = '(SELECT COALESCE(SUM(x.amount),0) FROM attendance_entries x WHERE x.batch_id = b.id)';
const BATCH_N = '(SELECT COUNT(*) FROM attendance_entries x WHERE x.batch_id = b.id)';

// ---------------------------------------------------------------- meta
function pendingCounts(project = null) {
  const p = [project, project];
  const one = (sql, args = p) => db.prepare(sql).get(...args).c;
  const c = {
    expense: one("SELECT COUNT(*) c FROM expenses WHERE status='pending' AND (? IS NULL OR project_id = ?)"),
    attendance: one("SELECT COUNT(*) c FROM attendance_batches WHERE status='pending' AND (? IS NULL OR project_id = ?)"),
    po: one("SELECT COUNT(*) c FROM purchase_orders WHERE status='pending' AND (? IS NULL OR project_id = ?)"),
    grn: one("SELECT COUNT(*) c FROM grns g JOIN purchase_orders o ON o.id = g.po_id WHERE g.status='pending' AND (? IS NULL OR o.project_id = ?)"),
    vendor: one("SELECT COUNT(*) c FROM vendors WHERE status='pending'", []),
  };
  c.all = c.expense + c.attendance + c.po + c.grn + c.vendor;
  return c;
}

app.get('/api/meta', (req, res) => {
  res.json({
    company: db.prepare('SELECT * FROM company WHERE id = 1').get() || {},
    projects: db.prepare('SELECT id, code, name, status, state, client, location, start_date, end_date FROM projects ORDER BY status = \'active\' DESC, code').all(),
    vendors: db.prepare('SELECT id, name, kind, status, tds_pct FROM vendors ORDER BY name').all(),
    bank_accounts: db.prepare('SELECT id, bank, account_no, label FROM bank_accounts ORDER BY id').all(),
    hsn: db.prepare('SELECT * FROM hsn_codes ORDER BY description').all(),
    pending: pendingCounts(pid(req)),
    access_requests: req.user.role === 'Admin' ? db.prepare("SELECT COUNT(*) c FROM users WHERE status = 'pending'").get().c : 0,
    notes: db.prepare('SELECT n.*, p.code FROM site_notes n LEFT JOIN projects p ON p.id = n.project_id WHERE acknowledged_at IS NULL ORDER BY n.id DESC').all(),
    unacked_notes: db.prepare('SELECT COUNT(*) c FROM site_notes WHERE acknowledged_at IS NULL').get().c,
    data_kind: db.prepare("SELECT value FROM settings WHERE key = 'data_kind'").get()?.value || 'live',
    tenders_available: Boolean(docsDb),
    live_available: Boolean(liveDb),
    today: today(),
  });
});

app.post('/api/notes', (req, res) => {
  const body = String(req.body?.body || '').trim();
  if (!body) return bad(res, 'Write the note first.');
  db.prepare('INSERT INTO site_notes(project_id, body, created_by) VALUES (?,?,?)').run(req.body.project_id || null, body, actor());
  res.json({ ok: true });
});
app.post('/api/notes/:id/acknowledge', (req, res) => {
  db.prepare("UPDATE site_notes SET acknowledged_at = datetime('now','localtime') WHERE id = ?").run(req.params.id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- dashboard
app.get('/api/dashboard', (req, res) => {
  const p = pid(req);
  const t = today();
  const month = t.slice(0, 7);
  const prev = shiftDays(`${month}-01`, -1).slice(0, 7);
  const bills = db.prepare(`SELECT substr(bill_date,1,7) m, SUM(total) v FROM expenses
    WHERE status='approved' AND (? IS NULL OR project_id = ?) GROUP BY m`).all(p, p);
  const labour = db.prepare(`SELECT substr(b.work_date,1,7) m, SUM(x.amount) v FROM attendance_batches b
    JOIN attendance_entries x ON x.batch_id = b.id
    WHERE b.status='approved' AND (? IS NULL OR b.project_id = ?) GROUP BY m`).all(p, p);
  const bm = Object.fromEntries(bills.map((r) => [r.m, r.v]));
  const lm = Object.fromEntries(labour.map((r) => [r.m, r.v]));
  const series = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    series.push({ month: key, bills: r2(bm[key]), labour: r2(lm[key]) });
  }
  const spend = (m) => r2((bm[m] || 0) + (lm[m] || 0));

  const payable = db.prepare(`SELECT COALESCE(SUM(e.net_payable - ${PAID}),0) v FROM expenses e
    WHERE e.status='approved' AND (? IS NULL OR e.project_id = ?)`).get(p, p).v;
  const labourDue = db.prepare(`SELECT COALESCE(SUM(${BATCH_AMT}),0) v FROM attendance_batches b
    WHERE b.status='approved' AND b.payment_id IS NULL AND (? IS NULL OR b.project_id = ?)`).get(p, p).v;
  const topDue = db.prepare(`SELECT v.id, v.name, SUM(e.net_payable - ${PAID}) due, MIN(e.bill_date) oldest
    FROM expenses e JOIN vendors v ON v.id = e.vendor_id
    WHERE e.status='approved' AND (? IS NULL OR e.project_id = ?) AND e.net_payable - ${PAID} > 0.5
    GROUP BY v.id ORDER BY due DESC LIMIT 6`).all(p, p);

  const weekAgo = shiftDays(t, -7);
  const headcount = db.prepare(`SELECT COUNT(DISTINCT x.worker_id) c FROM attendance_batches b JOIN attendance_entries x ON x.batch_id = b.id
    WHERE b.work_date > ? AND b.status != 'rejected' AND (? IS NULL OR b.project_id = ?)`).get(weekAgo, p, p).c;
  const lastDay = db.prepare(`SELECT b.work_date d, COUNT(x.worker_id) c FROM attendance_batches b JOIN attendance_entries x ON x.batch_id = b.id
    WHERE b.status != 'rejected' AND (? IS NULL OR b.project_id = ?) GROUP BY b.work_date ORDER BY b.work_date DESC LIMIT 14`).all(p, p).reverse();

  const projectCounts = Object.fromEntries(db.prepare('SELECT status, COUNT(*) c FROM projects GROUP BY status').all().map((r) => [r.status, r.c]));
  const scope = p ? db.prepare('SELECT * FROM projects WHERE id = ?').get(p) : null;
  const contract = db.prepare(`SELECT COALESCE(SUM(quoted_value),0) quoted, COALESCE(SUM(tender_value),0) tender FROM projects
    WHERE status != 'archived' AND (? IS NULL OR id = ?)`).get(p, p);
  const ra = db.prepare(`SELECT COALESCE(SUM(gross),0) gross, COALESCE(SUM(CASE WHEN received_date IS NOT NULL THEN net END),0) received
    FROM ra_bills WHERE (? IS NULL OR project_id = ?)`).get(p, p);
  const cost = r2(Object.values(bm).reduce((s, v) => s + v, 0) + Object.values(lm).reduce((s, v) => s + v, 0));
  const paidOut = db.prepare(`SELECT COALESCE(SUM(amount),0) v FROM payments WHERE kind != 'internal' AND (? IS NULL OR project_id = ?)`).get(p, p).v;

  const pendingValue = r2(
    db.prepare("SELECT COALESCE(SUM(total),0) v FROM expenses WHERE status='pending' AND (? IS NULL OR project_id = ?)").get(p, p).v +
    db.prepare(`SELECT COALESCE(SUM(${BATCH_AMT}),0) v FROM attendance_batches b WHERE b.status='pending' AND (? IS NULL OR b.project_id = ?)`).get(p, p).v);
  const oldestPending = db.prepare(`SELECT MIN(d) d FROM (
      SELECT MIN(bill_date) d FROM expenses WHERE status='pending' AND (@p IS NULL OR project_id = @p)
      UNION ALL SELECT MIN(work_date) FROM attendance_batches WHERE status='pending' AND (@p IS NULL OR project_id = @p))`).get({ p }).d;

  res.json({
    scope, month, this_month: spend(month), last_month: spend(prev),
    this_month_bills: r2(bm[month]), this_month_labour: r2(lm[month]), series,
    payable: r2(payable), labour_due: r2(labourDue), top_due: topDue,
    headcount, attendance_days: lastDay, project_counts: projectCounts,
    contract: { quoted: contract.quoted, tender: contract.tender, certified: ra.gross, received: ra.received, cost, paid_out: r2(paidOut) },
    pending: pendingCounts(p), pending_value: pendingValue, oldest_pending: oldestPending,
    milestones: db.prepare(`SELECT m.*, p.code FROM milestones m JOIN projects p ON p.id = m.project_id
      WHERE (? IS NULL OR m.project_id = ?) ORDER BY m.due_date`).all(p, p),
    activity: db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 8').all(),
  });
});

// ---------------------------------------------------------------- projects
const projectStats = `
  (SELECT COALESCE(SUM(total),0) FROM expenses e WHERE e.project_id = p.id AND e.status='approved') AS billed,
  (SELECT COALESCE(SUM(x.amount),0) FROM attendance_batches b JOIN attendance_entries x ON x.batch_id = b.id WHERE b.project_id = p.id AND b.status='approved') AS labour,
  (SELECT COALESCE(SUM(gross),0) FROM ra_bills r WHERE r.project_id = p.id) AS certified`;

app.get('/api/projects', (req, res) => {
  res.json(db.prepare(`SELECT p.*, ${projectStats} FROM projects p ORDER BY p.status = 'active' DESC, p.code`).all());
});

const PROJECT_COLS = ['code', 'name', 'client', 'executing_agency', 'location', 'state', 'status', 'tender_value', 'quoted_value',
  'start_date', 'end_date', 'nit_no', 'emd', 'period_months', 'funding', 'notes'];

app.post('/api/projects', (req, res) => {
  const b = req.body || {};
  const code = String(b.code || '').trim().toUpperCase();
  if (!/^[A-Z0-9-]{3,16}$/.test(code)) return bad(res, 'Give the project a short code, for example CUPK-002.');
  if (!String(b.name || '').trim()) return bad(res, 'Name the work.');
  if (db.prepare('SELECT 1 FROM projects WHERE code = ?').get(code)) return bad(res, `Code ${code} is already used.`, 409);
  const vals = PROJECT_COLS.map((c) => (c === 'code' ? code : c === 'status' ? (b.status || 'active') : b[c] ?? null));
  const info = db.prepare(`INSERT INTO projects(${PROJECT_COLS.join(',')}) VALUES (${PROJECT_COLS.map(() => '?').join(',')})`).run(...vals);
  audit('created', 'project', code, b.name);
  res.json({ id: info.lastInsertRowid, code });
});

app.patch('/api/projects/:id', (req, res) => {
  const cur = db.prepare('SELECT * FROM projects WHERE id = ?').get(req.params.id);
  if (!cur) return bad(res, 'Project not found.', 404);
  const sets = PROJECT_COLS.filter((c) => c !== 'code' && req.body[c] !== undefined);
  if (!sets.length) return bad(res, 'Nothing to change.');
  db.prepare(`UPDATE projects SET ${sets.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...sets.map((c) => req.body[c]), cur.id);
  audit('updated', 'project', cur.code, sets.join(', '));
  res.json({ ok: true });
});

app.get('/api/projects/:id/master', (req, res) => {
  const project = db.prepare(`SELECT p.*, ${projectStats} FROM projects p WHERE p.id = ?`).get(req.params.id);
  if (!project) return bad(res, 'Project not found.', 404);
  res.json({
    project,
    tender: project.tender_id ? tenderDetail(project.tender_id) : null,
    boq: db.prepare('SELECT * FROM boq_items WHERE project_id = ? ORDER BY id').all(project.id),
    milestones: db.prepare('SELECT * FROM milestones WHERE project_id = ? ORDER BY seq').all(project.id),
    ra_bills: db.prepare('SELECT * FROM ra_bills WHERE project_id = ? ORDER BY bill_date').all(project.id),
    // what has actually been bought against the job, by material
    bom: db.prepare(`SELECT hsn, description, unit, SUM(qty) qty, SUM(taxable) taxable, COUNT(*) bills
      FROM expenses WHERE project_id = ? AND status='approved' AND type='MATERIAL' GROUP BY hsn ORDER BY taxable DESC`).all(project.id),
  });
});

app.post('/api/milestones/:id', (req, res) => {
  const d = req.body?.done_date;
  if (d && !isDate(d)) return bad(res, 'Give the date as YYYY-MM-DD.');
  db.prepare('UPDATE milestones SET done_date = ? WHERE id = ?').run(d || null, req.params.id);
  audit(d ? 'completed' : 'reopened', 'milestone', req.params.id, d || '');
  res.json({ ok: true });
});

// ---------------------------------------------------------------- expenses
app.get('/api/expenses', (req, res) => {
  const p = pid(req);
  const q = req.query;
  const where = ['(@p IS NULL OR e.project_id = @p)'];
  const args = { p };
  if (q.vendor) { where.push('e.vendor_id = @vendor'); args.vendor = Number(q.vendor); }
  if (q.type && q.type !== 'all') { where.push('e.type = @type'); args.type = q.type; }
  if (q.status && q.status !== 'all') { where.push('e.status = @status'); args.status = q.status; }
  if (isDate(q.from)) { where.push('e.bill_date >= @from'); args.from = q.from; }
  if (isDate(q.to)) { where.push('e.bill_date <= @to'); args.to = q.to; }
  if (q.q) { where.push('(v.name LIKE @q OR e.entry_id LIKE @q OR e.invoice_no LIKE @q OR e.description LIKE @q)'); args.q = `%${q.q}%`; }
  let rows = db.prepare(`SELECT e.*, v.name vendor, pr.code project, ${PAID} paid
    FROM expenses e JOIN vendors v ON v.id = e.vendor_id JOIN projects pr ON pr.id = e.project_id
    WHERE ${where.join(' AND ')} ORDER BY e.bill_date DESC, e.id DESC`).all(args);
  const t = today();
  rows = rows.map((e) => {
    const balance = e.status === 'approved' ? r2(e.net_payable - e.paid) : 0;
    return { ...e, paid: r2(e.paid), balance, age: Math.round((new Date(t) - new Date(e.bill_date)) / 864e5) };
  });
  if (q.pay === 'unpaid') rows = rows.filter((e) => e.balance > 0.5);
  if (q.pay === 'paid') rows = rows.filter((e) => e.status === 'approved' && e.balance <= 0.5);
  const live = rows.filter((e) => e.status !== 'rejected');
  res.json({
    rows,
    totals: {
      bills: rows.length,
      amount: r2(live.reduce((s, e) => s + e.total, 0)),
      outstanding: r2(rows.reduce((s, e) => s + e.balance, 0)),
      pending: rows.filter((e) => e.status === 'pending').length,
    },
  });
});

app.post('/api/expenses', (req, res) => {
  const b = req.body || {};
  const vendor = db.prepare('SELECT * FROM vendors WHERE id = ?').get(b.vendor_id);
  if (!vendor) return bad(res, 'Choose the vendor.');
  if (!db.prepare('SELECT 1 FROM projects WHERE id = ?').get(b.project_id)) return bad(res, 'Choose the project.');
  if (!isDate(b.bill_date)) return bad(res, 'Give the bill date.');
  if (b.bill_date > today()) return bad(res, 'The bill date is in the future.');
  const qty = Number(b.qty), rate = Number(b.rate);
  if (!(qty > 0) || !(rate > 0)) return bad(res, 'Quantity and rate must both be more than zero.');
  const invoice = String(b.invoice_no || '').trim();
  if (!invoice) return bad(res, 'Enter the invoice number printed on the bill.');
  const dup = db.prepare("SELECT entry_id FROM expenses WHERE vendor_id = ? AND invoice_no = ? AND status != 'rejected'").get(vendor.id, invoice);
  if (dup) return bad(res, `Invoice ${invoice} from ${vendor.name} is already entered as ${dup.entry_id}.`, 409);
  const gstPct = Number(b.gst_pct) || 0;
  const taxable = r2(qty * rate);
  const gstAmt = r2(taxable * gstPct / 100);
  const total = r2(taxable + gstAmt);
  const tds = r2(taxable * (Number(vendor.tds_pct) || 0) / 100);
  const entry = nextRef('expenses', 'entry_id', 'EXP', Number(b.bill_date.slice(0, 4)));
  db.prepare(`INSERT INTO expenses(entry_id, project_id, vendor_id, bill_date, type, invoice_no, description, hsn, qty, unit, rate,
      taxable, gst_pct, gst_amount, total, tds, net_payable, status, created_by)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',?)`).run(entry, b.project_id, vendor.id, b.bill_date, b.type || 'MATERIAL',
    invoice, String(b.description || '').trim(), b.hsn || null, qty, b.unit || '', rate, taxable, gstPct, gstAmt, total, tds, r2(total - tds), actor());
  audit('entered', 'expense', entry, `${vendor.name}, invoice ${invoice}, ${total}`);
  res.json({ entry_id: entry, total });
});

// ---------------------------------------------------------------- approvals
app.get('/api/approvals', (req, res) => {
  const p = pid(req);
  const items = [];
  for (const e of db.prepare(`SELECT e.id, e.entry_id, e.bill_date, e.total, e.description, e.invoice_no, e.created_by, v.name vendor, pr.code
      FROM expenses e JOIN vendors v ON v.id = e.vendor_id JOIN projects pr ON pr.id = e.project_id
      WHERE e.status='pending' AND (? IS NULL OR e.project_id = ?)`).all(p, p)) {
    items.push({ kind: 'expense', id: e.id, ref: e.entry_id, title: e.vendor, sub: `${e.description}, invoice ${e.invoice_no}`, project: e.code, amount: e.total, date: e.bill_date, by: e.created_by });
  }
  for (const b of db.prepare(`SELECT b.id, b.batch_id, b.work_date, b.submitted_by, v.name vendor, pr.code, ${BATCH_AMT} amount, ${BATCH_N} n
      FROM attendance_batches b JOIN vendors v ON v.id = b.vendor_id JOIN projects pr ON pr.id = b.project_id
      WHERE b.status='pending' AND (? IS NULL OR b.project_id = ?)`).all(p, p)) {
    items.push({ kind: 'attendance', id: b.id, ref: b.batch_id, title: b.vendor, sub: `${b.n} workers`, project: b.code, amount: r2(b.amount), date: b.work_date, by: b.submitted_by });
  }
  for (const o of db.prepare(`SELECT o.id, o.po_id, o.po_date, o.subject, o.created_by, v.name vendor, pr.code,
      (SELECT SUM(qty * rate * (1 + gst_pct / 100.0)) FROM po_items i WHERE i.po_id = o.id) amount
      FROM purchase_orders o JOIN vendors v ON v.id = o.vendor_id JOIN projects pr ON pr.id = o.project_id
      WHERE o.status='pending' AND (? IS NULL OR o.project_id = ?)`).all(p, p)) {
    items.push({ kind: 'po', id: o.id, ref: o.po_id, title: o.vendor, sub: o.subject, project: o.code, amount: r2(o.amount), date: o.po_date, by: o.created_by });
  }
  for (const g of db.prepare(`SELECT g.id, g.grn_id, g.received_date, g.received_by, g.note, o.po_id, v.name vendor, pr.code
      FROM grns g JOIN purchase_orders o ON o.id = g.po_id JOIN vendors v ON v.id = o.vendor_id JOIN projects pr ON pr.id = o.project_id
      WHERE g.status='pending' AND (? IS NULL OR o.project_id = ?)`).all(p, p)) {
    items.push({ kind: 'grn', id: g.id, ref: g.grn_id, title: g.vendor, sub: `Receipt against ${g.po_id}`, project: g.code, amount: null, date: g.received_date, by: g.received_by });
  }
  for (const v of db.prepare("SELECT id, name, kind, gstin FROM vendors WHERE status='pending'").all()) {
    items.push({ kind: 'vendor', id: v.id, ref: `V-${v.id}`, title: v.name, sub: `New ${v.kind}${v.gstin ? `, GSTIN ${v.gstin}` : ', no GSTIN given'}`, project: null, amount: null, date: null, by: 'accounts' });
  }
  items.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
  res.json({ items, counts: pendingCounts(p) });
});

const DECIDE = {
  expense: ['expenses', 'entry_id'], attendance: ['attendance_batches', 'batch_id'], po: ['purchase_orders', 'po_id'],
  grn: ['grns', 'grn_id'], vendor: ['vendors', 'name'],
};
app.post('/api/approvals/decide', (req, res) => {
  const { items, decision, reason } = req.body || {};
  if (!['approved', 'rejected'].includes(decision)) return bad(res, 'Decision must be approved or rejected.');
  if (!Array.isArray(items) || !items.length) return bad(res, 'Select at least one item.');
  let done = 0;
  db.transaction(() => {
    for (const it of items) {
      const map = DECIDE[it.kind];
      if (!map) continue;
      const row = db.prepare(`SELECT ${map[1]} ref, status FROM ${map[0]} WHERE id = ?`).get(it.id);
      if (!row || row.status !== 'pending') continue;   // already decided elsewhere
      db.prepare(`UPDATE ${map[0]} SET status = ? WHERE id = ?`).run(decision, it.id);
      audit(decision, it.kind, row.ref, reason || '');
      done += 1;
    }
  })();
  res.json({ done, skipped: items.length - done });
});

// ---------------------------------------------------------------- procurement
const PO_VALUE = '(SELECT COALESCE(SUM(qty * rate * (1 + gst_pct / 100.0)),0) FROM po_items i WHERE i.po_id = o.id)';
app.get('/api/pos', (req, res) => {
  const p = pid(req);
  const rows = db.prepare(`SELECT o.*, v.name vendor, pr.code project, ${PO_VALUE} value FROM purchase_orders o
    JOIN vendors v ON v.id = o.vendor_id JOIN projects pr ON pr.id = o.project_id
    WHERE (? IS NULL OR o.project_id = ?) ORDER BY o.po_date DESC, o.id DESC`).all(p, p);
  const items = db.prepare(`SELECT i.*, (SELECT COALESCE(SUM(g.qty),0) FROM grn_items g JOIN grns r ON r.id = g.grn_id
      WHERE g.po_item_id = i.id AND r.status != 'rejected') received FROM po_items i WHERE i.po_id = ?`);
  res.json(rows.map((o) => ({ ...o, value: r2(o.value), items: items.all(o.id) })));
});

app.post('/api/pos', (req, res) => {
  const b = req.body || {};
  if (!db.prepare('SELECT 1 FROM vendors WHERE id = ?').get(b.vendor_id)) return bad(res, 'Choose the vendor.');
  if (!db.prepare('SELECT 1 FROM projects WHERE id = ?').get(b.project_id)) return bad(res, 'Choose the project.');
  const items = (b.items || []).filter((i) => String(i.description || '').trim() && Number(i.qty) > 0 && Number(i.rate) > 0);
  if (!items.length) return bad(res, 'Add at least one line with a description, quantity and rate.');
  const poId = nextRef('purchase_orders', 'po_id', 'PO');
  const terms = b.terms ?? db.prepare("SELECT value FROM settings WHERE key='po_terms'").get()?.value ?? '';
  db.transaction(() => {
    const id = db.prepare(`INSERT INTO purchase_orders(po_id, project_id, vendor_id, po_date, subject, status, terms, created_by)
      VALUES (?,?,?,?,?,'pending',?,?)`).run(poId, b.project_id, b.vendor_id, isDate(b.po_date) ? b.po_date : today(), String(b.subject || '').trim() || items[0].description, terms, actor()).lastInsertRowid;
    const ins = db.prepare('INSERT INTO po_items(po_id, description, hsn, qty, unit, rate, gst_pct) VALUES (?,?,?,?,?,?,?)');
    for (const i of items) ins.run(id, i.description.trim(), i.hsn || null, Number(i.qty), i.unit || '', Number(i.rate), Number(i.gst_pct) || 0);
  })();
  audit('raised', 'po', poId, b.subject || '');
  res.json({ po_id: poId });
});

app.get('/api/grns', (req, res) => {
  const p = pid(req);
  const rows = db.prepare(`SELECT g.*, o.po_id po_ref, o.subject, v.name vendor, pr.code project FROM grns g
    JOIN purchase_orders o ON o.id = g.po_id JOIN vendors v ON v.id = o.vendor_id JOIN projects pr ON pr.id = o.project_id
    WHERE (? IS NULL OR o.project_id = ?) ORDER BY g.received_date DESC, g.id DESC`).all(p, p);
  const items = db.prepare('SELECT g.qty, i.description, i.unit, i.qty ordered FROM grn_items g JOIN po_items i ON i.id = g.po_item_id WHERE g.grn_id = ?');
  res.json(rows.map((g) => ({ ...g, items: items.all(g.id) })));
});

app.post('/api/grns', (req, res) => {
  const b = req.body || {};
  const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(b.po_id);
  if (!po) return bad(res, 'Choose the purchase order this delivery is against.');
  if (po.status !== 'approved') return bad(res, `${po.po_id} is ${po.status}. Goods can be received only against an approved order.`);
  const lines = (b.items || []).filter((i) => Number(i.qty) > 0);
  if (!lines.length) return bad(res, 'Enter the quantity received on at least one line.');
  const check = db.prepare(`SELECT i.qty, i.description, (SELECT COALESCE(SUM(g.qty),0) FROM grn_items g JOIN grns r ON r.id = g.grn_id
      WHERE g.po_item_id = i.id AND r.status != 'rejected') received FROM po_items i WHERE i.id = ? AND i.po_id = ?`);
  for (const l of lines) {
    const it = check.get(l.po_item_id, po.id);
    if (!it) return bad(res, 'One of the lines does not belong to this order.');
    if (Number(l.qty) > r2(it.qty - it.received) + 1e-6) return bad(res, `${it.description}: only ${r2(it.qty - it.received)} is still due on this order.`);
  }
  const grnId = nextRef('grns', 'grn_id', 'GRN');
  db.transaction(() => {
    const id = db.prepare(`INSERT INTO grns(grn_id, po_id, received_date, received_by, vehicle_no, status, note) VALUES (?,?,?,?,?,'pending',?)`)
      .run(grnId, po.id, isDate(b.received_date) ? b.received_date : today(), actor(), String(b.vehicle_no || ''), String(b.note || '')).lastInsertRowid;
    const ins = db.prepare('INSERT INTO grn_items(grn_id, po_item_id, qty) VALUES (?,?,?)');
    for (const l of lines) ins.run(id, l.po_item_id, Number(l.qty));
  })();
  audit('received', 'grn', grnId, `Against ${po.po_id}`);
  res.json({ grn_id: grnId });
});

app.get('/api/indents', (req, res) => {
  const p = pid(req);
  const rows = db.prepare(`SELECT n.*, pr.code project FROM indents n JOIN projects pr ON pr.id = n.project_id
    WHERE (? IS NULL OR n.project_id = ?) ORDER BY n.raised_on DESC, n.id DESC`).all(p, p);
  const items = db.prepare('SELECT description, qty, unit FROM indent_items WHERE indent_id = ?');
  res.json(rows.map((n) => ({ ...n, items: items.all(n.id) })));
});

app.post('/api/indents', (req, res) => {
  const b = req.body || {};
  if (!db.prepare('SELECT 1 FROM projects WHERE id = ?').get(b.project_id)) return bad(res, 'Choose the project.');
  const items = (b.items || []).filter((i) => String(i.description || '').trim() && Number(i.qty) > 0);
  if (!items.length) return bad(res, 'Add at least one material with a quantity.');
  const ref = nextRef('indents', 'indent_id', 'IND');
  db.transaction(() => {
    const id = db.prepare(`INSERT INTO indents(indent_id, project_id, requested_by, raised_on, needed_by, status, note) VALUES (?,?,?,?,?,'open',?)`)
      .run(ref, b.project_id, actor(), today(), isDate(b.needed_by) ? b.needed_by : null, String(b.note || '')).lastInsertRowid;
    const ins = db.prepare('INSERT INTO indent_items(indent_id, description, qty, unit) VALUES (?,?,?,?)');
    for (const i of items) ins.run(id, i.description.trim(), Number(i.qty), i.unit || '');
  })();
  audit('raised', 'indent', ref, b.note || '');
  res.json({ indent_id: ref });
});

app.post('/api/indents/:id/status', (req, res) => {
  if (!['open', 'ordered', 'closed'].includes(req.body?.status)) return bad(res, 'Unknown status.');
  db.prepare('UPDATE indents SET status = ? WHERE id = ?').run(req.body.status, req.params.id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- attendance
app.get('/api/workers', (req, res) => {
  res.json(db.prepare(`SELECT w.*, v.name team,
      (SELECT MAX(b.work_date) FROM attendance_entries x JOIN attendance_batches b ON b.id = x.batch_id WHERE x.worker_id = w.id) last_seen
    FROM workers w JOIN vendors v ON v.id = w.vendor_id ORDER BY v.name, w.name`).all());
});

app.post('/api/workers', (req, res) => {
  const b = req.body || {};
  if (!String(b.name || '').trim()) return bad(res, 'Enter the worker\'s name.');
  if (!db.prepare("SELECT 1 FROM vendors WHERE id = ? AND kind = 'contractor'").get(b.vendor_id)) return bad(res, 'Choose the labour team.');
  if (!(Number(b.daily_rate) > 0)) return bad(res, 'Enter the daily rate.');
  const last = db.prepare("SELECT code FROM workers ORDER BY id DESC LIMIT 1").get();
  const code = `W-${String((last ? parseInt(last.code.slice(2), 10) : 0) + 1).padStart(3, '0')}`;
  db.prepare('INSERT INTO workers(code, name, trade, vendor_id, daily_rate, pf_no, esi_no, phone) VALUES (?,?,?,?,?,?,?,?)')
    .run(code, b.name.trim(), b.trade || 'Helper', b.vendor_id, Number(b.daily_rate), b.pf_no || '', b.esi_no || '', b.phone || '');
  audit('added', 'worker', code, b.name.trim());
  res.json({ code });
});

app.patch('/api/workers/:id', (req, res) => {
  const cols = ['name', 'trade', 'daily_rate', 'pf_no', 'esi_no', 'phone', 'active'].filter((c) => req.body[c] !== undefined);
  if (!cols.length) return bad(res, 'Nothing to change.');
  db.prepare(`UPDATE workers SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => req.body[c]), req.params.id);
  audit('updated', 'worker', req.params.id, cols.join(', '));
  res.json({ ok: true });
});

app.get('/api/attendance/day', (req, res) => {
  const p = pid(req);
  const date = isDate(req.query.date) ? req.query.date : today();
  if (!p) return bad(res, 'Choose a project.');
  const teams = db.prepare("SELECT id, name FROM vendors WHERE kind = 'contractor' AND status = 'approved' ORDER BY name").all();
  const out = teams.map((t) => {
    const batch = db.prepare('SELECT * FROM attendance_batches WHERE project_id = ? AND vendor_id = ? AND work_date = ?').get(p, t.id, date) || null;
    const marks = batch ? Object.fromEntries(db.prepare('SELECT * FROM attendance_entries WHERE batch_id = ?').all(batch.id).map((e) => [e.worker_id, e])) : {};
    const workers = db.prepare('SELECT id, code, name, trade, daily_rate FROM workers WHERE vendor_id = ? AND active = 1 ORDER BY name').all(t.id)
      .map((w) => ({ ...w, shift: marks[w.id]?.shift ?? 0, ot_hours: marks[w.id]?.ot_hours ?? 0 }));
    return { team: t, batch, workers };
  });
  res.json({ date, teams: out });
});

app.post('/api/attendance/day', (req, res) => {
  const b = req.body || {};
  if (!isDate(b.date)) return bad(res, 'Give the date.');
  if (b.date > today()) return bad(res, 'Attendance cannot be marked for a future date.');
  if (!db.prepare('SELECT 1 FROM projects WHERE id = ?').get(b.project_id)) return bad(res, 'Choose a project.');
  const present = (b.entries || []).filter((e) => Number(e.shift) > 0);
  if (!present.length) return bad(res, 'Mark at least one worker present.');
  const existing = db.prepare('SELECT * FROM attendance_batches WHERE project_id = ? AND vendor_id = ? AND work_date = ?').get(b.project_id, b.vendor_id, b.date);
  if (existing && existing.status === 'approved') return bad(res, `${existing.batch_id} is already approved and cannot be changed.`, 409);
  const rate = db.prepare('SELECT daily_rate FROM workers WHERE id = ? AND vendor_id = ?');
  let ref;
  db.transaction(() => {
    let id;
    if (existing) {
      id = existing.id; ref = existing.batch_id;
      db.prepare("UPDATE attendance_batches SET status = 'pending' WHERE id = ?").run(id);
      db.prepare('DELETE FROM attendance_entries WHERE batch_id = ?').run(id);
    } else {
      ref = nextRef('attendance_batches', 'batch_id', 'ATB', Number(b.date.slice(0, 4)));
      id = db.prepare("INSERT INTO attendance_batches(batch_id, project_id, vendor_id, work_date, status, submitted_by) VALUES (?,?,?,?,'pending',?)")
        .run(ref, b.project_id, b.vendor_id, b.date, actor()).lastInsertRowid;
    }
    const ins = db.prepare('INSERT INTO attendance_entries(batch_id, worker_id, shift, ot_hours, amount) VALUES (?,?,?,?,?)');
    for (const e of present) {
      const w = rate.get(e.worker_id, b.vendor_id);
      if (!w) continue;
      const shift = Number(e.shift) >= 1 ? 1 : 0.5;
      const ot = Math.max(0, Math.min(8, Number(e.ot_hours) || 0));
      ins.run(id, e.worker_id, shift, ot, r2(w.daily_rate * shift + (w.daily_rate / 8) * ot));
    }
  })();
  audit('submitted', 'attendance', ref, `${present.length} workers on ${b.date}`);
  res.json({ batch_id: ref });
});

app.get('/api/attendance/batches', (req, res) => {
  const p = pid(req);
  res.json(db.prepare(`SELECT b.id, b.batch_id, b.work_date, b.status, b.submitted_by, v.name team, ${BATCH_AMT} amount, ${BATCH_N} workers,
      pay.payment_id paid_ref
    FROM attendance_batches b JOIN vendors v ON v.id = b.vendor_id LEFT JOIN payments pay ON pay.id = b.payment_id
    WHERE (? IS NULL OR b.project_id = ?) ORDER BY b.work_date DESC, b.id DESC LIMIT 120`).all(p, p));
});

// approved, unpaid attendance grouped into Saturday-to-Friday weeks per team
app.get('/api/attendance/weekly', (req, res) => {
  const p = pid(req);
  const batches = db.prepare(`SELECT b.id, b.work_date, b.vendor_id, b.project_id, v.name team, ${BATCH_AMT} amount, ${BATCH_N} workers
    FROM attendance_batches b JOIN vendors v ON v.id = b.vendor_id
    WHERE b.status='approved' AND b.payment_id IS NULL AND (? IS NULL OR b.project_id = ?) ORDER BY b.work_date`).all(p, p);
  const groups = {};
  for (const b of batches) {
    const ws = weekStart(b.work_date);
    const key = `${ws}|${b.vendor_id}|${b.project_id}`;
    const g = (groups[key] ||= { week_start: ws, week_end: shiftDays(ws, 6), vendor_id: b.vendor_id, project_id: b.project_id, team: b.team, days: 0, man_days: 0, amount: 0 });
    g.days += 1; g.man_days += b.workers; g.amount = r2(g.amount + b.amount);
  }
  const waiting = db.prepare(`SELECT COUNT(*) c FROM attendance_batches WHERE status='pending' AND (? IS NULL OR project_id = ?)`).get(p, p).c;
  res.json({ weeks: Object.values(groups).sort((a, b) => a.week_start.localeCompare(b.week_start) || a.team.localeCompare(b.team)), waiting_approval: waiting });
});

app.get('/api/attendance/weekly/split', (req, res) => {
  const { vendor, week_start: ws } = req.query;
  const p = pid(req);
  if (!isDate(ws)) return bad(res, 'Give the week start.');
  res.json(db.prepare(`SELECT w.code, w.name, w.trade, w.daily_rate, SUM(x.shift) days, SUM(x.ot_hours) ot, SUM(x.amount) amount
    FROM attendance_batches b JOIN attendance_entries x ON x.batch_id = b.id JOIN workers w ON w.id = x.worker_id
    WHERE b.status='approved' AND b.payment_id IS NULL AND b.vendor_id = ? AND b.project_id = ? AND b.work_date BETWEEN ? AND ?
    GROUP BY w.id ORDER BY w.name`).all(vendor, p, ws, shiftDays(ws, 6)));
});

app.post('/api/attendance/weekly/pay', (req, res) => {
  const b = req.body || {};
  if (!isDate(b.week_start)) return bad(res, 'Give the week start.');
  const rows = db.prepare(`SELECT b.id, ${BATCH_AMT} amount FROM attendance_batches b
    WHERE b.status='approved' AND b.payment_id IS NULL AND b.vendor_id = ? AND b.project_id = ? AND b.work_date BETWEEN ? AND ?`)
    .all(b.vendor_id, b.project_id, b.week_start, shiftDays(b.week_start, 6));
  if (!rows.length) return bad(res, 'That week has nothing left to pay. It may have been paid already.', 409);
  const mode = b.mode || 'Bank Transfer';
  if (mode !== 'Cash' && !db.prepare('SELECT 1 FROM bank_accounts WHERE id = ?').get(b.bank_account_id)) return bad(res, 'Choose the bank account the money leaves from.');
  const amount = r2(rows.reduce((s, r) => s + r.amount, 0));
  const team = db.prepare('SELECT name FROM vendors WHERE id = ?').get(b.vendor_id)?.name;
  const date = isDate(b.pay_date) ? b.pay_date : today();
  const ref = nextRef('payments', 'payment_id', 'PMT', Number(date.slice(0, 4)));
  db.transaction(() => {
    const id = db.prepare(`INSERT INTO payments(payment_id, vendor_id, project_id, pay_date, amount, mode, transfer_type, bank_account_id, utr, paid_by, received_by, kind, note)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,'labour',?)`).run(ref, b.vendor_id, b.project_id, date, amount, mode, mode === 'Bank Transfer' ? (b.transfer_type || 'IMPS') : null,
      mode === 'Cash' ? null : b.bank_account_id, String(b.utr || '').trim() || null, 'Rachisu Constructions', team, `Weekly labour, week starting ${b.week_start}`).lastInsertRowid;
    const set = db.prepare('UPDATE attendance_batches SET payment_id = ? WHERE id = ?');
    rows.forEach((r) => set.run(id, r.id));
  })();
  audit('paid', 'labour', team, `${ref}, week starting ${b.week_start}, ${amount}`);
  res.json({ payment_id: ref, amount });
});

app.get('/api/attendance/payroll', (req, res) => {
  const p = pid(req);
  const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : today().slice(0, 7);
  res.json({
    month,
    rows: db.prepare(`SELECT w.code, w.name, w.trade, v.name team, w.daily_rate, w.pf_no, w.esi_no,
        SUM(x.shift) days, SUM(x.ot_hours) ot, SUM(x.amount) earned,
        SUM(CASE WHEN b.payment_id IS NOT NULL THEN x.amount ELSE 0 END) paid
      FROM attendance_entries x JOIN attendance_batches b ON b.id = x.batch_id JOIN workers w ON w.id = x.worker_id JOIN vendors v ON v.id = w.vendor_id
      WHERE b.status='approved' AND substr(b.work_date,1,7) = ? AND (? IS NULL OR b.project_id = ?)
      GROUP BY w.id ORDER BY v.name, w.name`).all(month, p, p),
  });
});

// ---------------------------------------------------------------- payments
app.get('/api/payments', (req, res) => {
  const p = pid(req);
  const rows = db.prepare(`SELECT pay.*, v.name vendor, ba.bank, ba.account_no,
      (SELECT COALESCE(SUM(a.amount),0) FROM payment_allocations a WHERE a.payment_id = pay.id) allocated,
      (SELECT COUNT(*) FROM payment_allocations a WHERE a.payment_id = pay.id) bills
    FROM payments pay JOIN vendors v ON v.id = pay.vendor_id LEFT JOIN bank_accounts ba ON ba.id = pay.bank_account_id
    WHERE (? IS NULL OR pay.project_id = ?) AND (? = 'all' OR pay.kind = ?)
    ORDER BY pay.pay_date DESC, pay.id DESC`).all(p, p, req.query.kind || 'all', req.query.kind || 'all');
  const t = today();
  res.json({
    rows: rows.map((r) => ({ ...r, advance: r.kind === 'vendor' ? r2(r.amount - r.allocated) : 0 })),
    totals: {
      count: rows.length, amount: r2(rows.reduce((s, r) => s + r.amount, 0)),
      this_month: r2(rows.filter((r) => r.pay_date.slice(0, 7) === t.slice(0, 7)).reduce((s, r) => s + r.amount, 0)),
    },
  });
});

app.get('/api/vendors/:id/open-bills', (req, res) => {
  const p = pid(req);
  const rows = db.prepare(`SELECT e.id, e.entry_id, e.bill_date, e.invoice_no, e.description, e.net_payable, ${PAID} paid
    FROM expenses e WHERE e.vendor_id = ? AND e.status='approved' AND (? IS NULL OR e.project_id = ?)
    ORDER BY e.bill_date, e.id`).all(req.params.id, p, p)
    .map((e) => ({ ...e, balance: r2(e.net_payable - e.paid) })).filter((e) => e.balance > 0.5);
  const advance = db.prepare(`SELECT COALESCE(SUM(pay.amount - (SELECT COALESCE(SUM(a.amount),0) FROM payment_allocations a WHERE a.payment_id = pay.id)),0) v
    FROM payments pay WHERE pay.vendor_id = ? AND pay.kind='vendor'`).get(req.params.id).v;
  res.json({ rows, outstanding: r2(rows.reduce((s, e) => s + e.balance, 0)), advance: r2(advance) });
});

app.post('/api/payments', (req, res) => {
  const b = req.body || {};
  const vendor = db.prepare('SELECT * FROM vendors WHERE id = ?').get(b.vendor_id);
  if (!vendor) return bad(res, 'Choose the vendor.');
  const amount = r2(b.amount);
  if (!(amount > 0)) return bad(res, 'Enter an amount more than zero.');
  if (!isDate(b.pay_date)) return bad(res, 'Give the payment date.');
  if (b.pay_date > today()) return bad(res, 'The payment date is in the future.');
  const mode = b.mode || 'Bank Transfer';
  if (mode !== 'Cash' && !db.prepare('SELECT 1 FROM bank_accounts WHERE id = ?').get(b.bank_account_id)) return bad(res, 'Choose the bank account the money leaves from.');
  const utr = String(b.utr || '').trim() || null;
  if (utr && db.prepare('SELECT payment_id FROM payments WHERE utr = ?').get(utr)) return bad(res, `UTR ${utr} is already recorded against another payment.`, 409);
  const projectId = b.project_id || null;
  const ref = nextRef('payments', 'payment_id', 'PMT', Number(b.pay_date.slice(0, 4)));
  let result;
  db.transaction(() => {
    const id = db.prepare(`INSERT INTO payments(payment_id, vendor_id, project_id, pay_date, amount, mode, transfer_type, bank_account_id, utr, paid_by, received_by, kind, note)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,'vendor',?)`).run(ref, vendor.id, projectId, b.pay_date, amount, mode, mode === 'Bank Transfer' ? (b.transfer_type || null) : null,
      mode === 'Cash' ? null : b.bank_account_id, utr, b.paid_by || 'Rachisu Constructions', b.received_by || '', b.note || '').lastInsertRowid;
    result = allocatePayment(id, vendor.id, amount, projectId);
  })();
  audit('paid', 'vendor', vendor.name, `${ref}, ${mode}, ${amount}`);
  res.json({ payment_id: ref, ...result });
});

// ---------------------------------------------------------------- inventory
function stock(p) {
  const recv = db.prepare(`SELECT hsn, MAX(description) description, MAX(unit) unit, SUM(qty) received, SUM(taxable) value, COUNT(*) receipts, MAX(bill_date) last_receipt
    FROM expenses WHERE status='approved' AND type='MATERIAL' AND (? IS NULL OR project_id = ?) GROUP BY hsn`).all(p, p);
  const out = Object.fromEntries(db.prepare(`SELECT hsn, SUM(qty) issued, SUM(returned_qty) returned FROM inventory_issues
    WHERE (? IS NULL OR project_id = ?) GROUP BY hsn`).all(p, p).map((r) => [r.hsn, r]));
  return recv.map((m) => {
    const issued = out[m.hsn]?.issued || 0, returned = out[m.hsn]?.returned || 0;
    const avail = r2(m.received - issued + returned);
    const rate = m.received ? m.value / m.received : 0;
    return { ...m, received: r2(m.received), issued: r2(issued), returned: r2(returned), available: avail, rate: r2(rate), value: r2(m.value), available_value: r2(avail * rate) };
  }).sort((a, b) => b.value - a.value);
}

app.get('/api/inventory', (req, res) => {
  const p = pid(req);
  const rows = stock(p);
  res.json({
    rows,
    totals: { groups: rows.length, receipts: rows.reduce((s, r) => s + r.receipts, 0), value: r2(rows.reduce((s, r) => s + r.value, 0)), available: r2(rows.reduce((s, r) => s + r.available_value, 0)) },
    issues: db.prepare(`SELECT * FROM inventory_issues WHERE (? IS NULL OR project_id = ?) ORDER BY issue_date DESC, id DESC LIMIT 40`).all(p, p),
  });
});

app.post('/api/inventory/issue', (req, res) => {
  const b = req.body || {};
  const qty = Number(b.qty);
  if (!(qty > 0)) return bad(res, 'Enter the quantity to issue.');
  if (!String(b.issued_to || '').trim()) return bad(res, 'Say who is taking the material.');
  const item = stock(b.project_id || null).find((s) => s.hsn === b.hsn);
  if (!item) return bad(res, 'That material has no receipts yet.');
  if (qty > item.available + 1e-6) return bad(res, `Only ${item.available} ${item.unit} of ${item.description} is in stock.`);
  db.prepare('INSERT INTO inventory_issues(project_id, hsn, description, qty, issued_to, issue_date, note) VALUES (?,?,?,?,?,?,?)')
    .run(b.project_id, b.hsn, item.description, qty, b.issued_to.trim(), isDate(b.issue_date) ? b.issue_date : today(), b.note || '');
  audit('issued', 'stock', item.description, `${qty} ${item.unit} to ${b.issued_to.trim()}`);
  res.json({ ok: true });
});

app.post('/api/inventory/return', (req, res) => {
  const row = db.prepare('SELECT * FROM inventory_issues WHERE id = ?').get(req.body?.issue_id);
  const qty = Number(req.body?.qty);
  if (!row) return bad(res, 'Issue not found.');
  if (!(qty > 0) || qty > row.qty - row.returned_qty + 1e-6) return bad(res, `At most ${r2(row.qty - row.returned_qty)} can come back against this issue.`);
  db.prepare('UPDATE inventory_issues SET returned_qty = returned_qty + ? WHERE id = ?').run(qty, row.id);
  audit('returned', 'stock', row.description, `${qty} from ${row.issued_to}`);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- ledger
app.get('/api/ledger', (req, res) => {
  const p = pid(req);
  const vendors = db.prepare(`SELECT v.id, v.name, v.kind,
      (SELECT COALESCE(SUM(e.net_payable),0) FROM expenses e WHERE e.vendor_id = v.id AND e.status='approved' AND (@p IS NULL OR e.project_id = @p)) billed,
      (SELECT COUNT(*) FROM expenses e WHERE e.vendor_id = v.id AND e.status='approved' AND (@p IS NULL OR e.project_id = @p)) bills,
      (SELECT COALESCE(SUM(pay.amount),0) FROM payments pay WHERE pay.vendor_id = v.id AND pay.kind='vendor' AND (@p IS NULL OR pay.project_id = @p)) paid
    FROM vendors v WHERE v.kind != 'contractor' ORDER BY v.name`).all({ p })
    .filter((v) => v.bills > 0 || v.paid > 0)
    .map((v) => ({ ...v, billed: r2(v.billed), paid: r2(v.paid), balance: r2(v.billed - v.paid) }));
  const budget = db.prepare(`SELECT COALESCE(SUM(quoted_value),0) v FROM projects WHERE status != 'archived' AND (? IS NULL OR id = ?)`).get(p, p).v;
  const bills = db.prepare(`SELECT COALESCE(SUM(total),0) v FROM expenses WHERE status='approved' AND (? IS NULL OR project_id = ?)`).get(p, p).v;
  const labour = db.prepare(`SELECT COALESCE(SUM(x.amount),0) v FROM attendance_batches b JOIN attendance_entries x ON x.batch_id = b.id
    WHERE b.status='approved' AND (? IS NULL OR b.project_id = ?)`).get(p, p).v;
  res.json({ vendors, budget, bills: r2(bills), labour: r2(labour) });
});

app.get('/api/ledger/:vendor', (req, res) => {
  const p = pid(req);
  const v = db.prepare('SELECT * FROM vendors WHERE id = ?').get(req.params.vendor);
  if (!v) return bad(res, 'Vendor not found.', 404);
  const bills = db.prepare(`SELECT bill_date date, entry_id ref, 'Bill ' || invoice_no || ', ' || description AS detail, net_payable billed, 0 paid
    FROM expenses WHERE vendor_id = ? AND status='approved' AND (? IS NULL OR project_id = ?)`).all(v.id, p, p);
  const pays = db.prepare(`SELECT pay_date date, payment_id ref, mode || COALESCE(' ' || transfer_type, '') || COALESCE(', UTR ' || utr, '') AS detail, 0 billed, amount paid
    FROM payments WHERE vendor_id = ? AND kind='vendor' AND (? IS NULL OR project_id = ?)`).all(v.id, p, p);
  let bal = 0;
  const lines = [...bills, ...pays].sort((a, b) => a.date.localeCompare(b.date) || (a.billed ? -1 : 1)).map((l) => {
    bal = r2(bal + l.billed - l.paid);
    return { ...l, balance: bal };
  });
  res.json({ vendor: v, lines, billed: r2(bills.reduce((s, b) => s + b.billed, 0)), paid: r2(pays.reduce((s, b) => s + b.paid, 0)), balance: bal });
});

// ---------------------------------------------------------------- reports
const REPORTS = {
  'outstanding-by-vendor': { title: 'Outstanding payments by vendor', sql: `SELECT v.name AS "Vendor", COUNT(*) AS "Unpaid bills", MIN(e.bill_date) AS "Oldest bill",
      ROUND(SUM(e.net_payable - ${PAID}), 2) AS "Outstanding (₹)" FROM expenses e JOIN vendors v ON v.id = e.vendor_id
      WHERE e.status='approved' AND (@p IS NULL OR e.project_id = @p) AND e.net_payable - ${PAID} > 0.5 GROUP BY v.id ORDER BY 4 DESC` },
  'expense-by-type': { title: 'Bills by type this month', sql: `SELECT type AS "Type", COUNT(*) AS "Bills", ROUND(SUM(taxable),2) AS "Taxable (₹)", ROUND(SUM(gst_amount),2) AS "GST (₹)", ROUND(SUM(total),2) AS "Total (₹)"
      FROM expenses e WHERE status='approved' AND substr(bill_date,1,7) = strftime('%Y-%m','now','localtime') AND (@p IS NULL OR project_id = @p) GROUP BY type ORDER BY 5 DESC` },
  'top-vendors': { title: 'Top 10 vendors by billing', sql: `SELECT v.name AS "Vendor", COUNT(*) AS "Bills", ROUND(SUM(e.total),2) AS "Billed (₹)" FROM expenses e JOIN vendors v ON v.id = e.vendor_id
      WHERE e.status='approved' AND (@p IS NULL OR e.project_id = @p) GROUP BY v.id ORDER BY 3 DESC LIMIT 10` },
  'monthly-trend': { title: 'Monthly bills and labour', sql: `SELECT m AS "Month", ROUND(SUM(bills),2) AS "Bills (₹)", ROUND(SUM(labour),2) AS "Labour (₹)", ROUND(SUM(bills + labour),2) AS "Total (₹)" FROM (
        SELECT substr(bill_date,1,7) m, total bills, 0 labour FROM expenses WHERE status='approved' AND (@p IS NULL OR project_id = @p)
        UNION ALL SELECT substr(b.work_date,1,7), 0, x.amount FROM attendance_batches b JOIN attendance_entries x ON x.batch_id = b.id WHERE b.status='approved' AND (@p IS NULL OR b.project_id = @p))
      GROUP BY m ORDER BY m` },
  'headcount': { title: 'Worker headcount by team, last 7 days', sql: `SELECT v.name AS "Team", COUNT(DISTINCT x.worker_id) AS "Workers seen", ROUND(SUM(x.shift),1) AS "Man-days", ROUND(SUM(x.amount),2) AS "Wages (₹)"
      FROM attendance_batches b JOIN attendance_entries x ON x.batch_id = b.id JOIN vendors v ON v.id = b.vendor_id
      WHERE b.status != 'rejected' AND b.work_date > date('now','localtime','-7 day') AND (@p IS NULL OR b.project_id = @p) GROUP BY v.id ORDER BY 3 DESC` },
  'attendance-by-worker': { title: 'Attendance by worker this month', sql: `SELECT w.code AS "Code", w.name AS "Worker", w.trade AS "Trade", v.name AS "Team", ROUND(SUM(x.shift),1) AS "Days", SUM(x.ot_hours) AS "OT hours", ROUND(SUM(x.amount),2) AS "Earned (₹)"
      FROM attendance_entries x JOIN attendance_batches b ON b.id = x.batch_id JOIN workers w ON w.id = x.worker_id JOIN vendors v ON v.id = w.vendor_id
      WHERE b.status='approved' AND substr(b.work_date,1,7) = strftime('%Y-%m','now','localtime') AND (@p IS NULL OR b.project_id = @p) GROUP BY w.id ORDER BY 7 DESC` },
  'weekly-attendance': { title: 'Weekly attendance by team, last 8 weeks', sql: `SELECT date(b.work_date, '-' || ((CAST(strftime('%w', b.work_date) AS INTEGER) + 1) % 7) || ' day') AS "Week starting (Sat)",
      v.name AS "Team", COUNT(DISTINCT b.work_date) AS "Days worked", ROUND(SUM(x.shift),1) AS "Man-days", ROUND(SUM(x.amount),2) AS "Wages (₹)"
      FROM attendance_batches b JOIN attendance_entries x ON x.batch_id = b.id JOIN vendors v ON v.id = b.vendor_id
      WHERE b.status='approved' AND b.work_date > date('now','localtime','-56 day') AND (@p IS NULL OR b.project_id = @p) GROUP BY 1, v.id ORDER BY 1 DESC, 2` },
  'no-pf-esi': { title: 'Workers without a PF or ESI number', sql: `SELECT w.code AS "Code", w.name AS "Worker", w.trade AS "Trade", v.name AS "Team",
      CASE WHEN w.pf_no = '' THEN 'missing' ELSE w.pf_no END AS "PF number", CASE WHEN w.esi_no = '' THEN 'missing' ELSE w.esi_no END AS "ESI number"
      FROM workers w JOIN vendors v ON v.id = w.vendor_id WHERE w.active = 1 AND (w.pf_no = '' OR w.esi_no = '') AND @p IS @p ORDER BY v.name, w.name` },
  'pos-pending': { title: 'Purchase orders awaiting approval', sql: `SELECT o.po_id AS "PO", o.po_date AS "Date", v.name AS "Vendor", o.subject AS "Subject", ROUND(${PO_VALUE},2) AS "Value (₹)"
      FROM purchase_orders o JOIN vendors v ON v.id = o.vendor_id WHERE o.status='pending' AND (@p IS NULL OR o.project_id = @p) ORDER BY o.po_date` },
  'grn-vs-po': { title: 'Ordered against received', sql: `SELECT o.po_id AS "PO", v.name AS "Vendor", i.description AS "Material", i.unit AS "Unit", i.qty AS "Ordered",
      (SELECT COALESCE(SUM(g.qty),0) FROM grn_items g JOIN grns r ON r.id = g.grn_id WHERE g.po_item_id = i.id AND r.status != 'rejected') AS "Received",
      i.qty - (SELECT COALESCE(SUM(g.qty),0) FROM grn_items g JOIN grns r ON r.id = g.grn_id WHERE g.po_item_id = i.id AND r.status != 'rejected') AS "Still due"
      FROM po_items i JOIN purchase_orders o ON o.id = i.po_id JOIN vendors v ON v.id = o.vendor_id
      WHERE o.status IN ('approved','closed') AND (@p IS NULL OR o.project_id = @p) ORDER BY o.po_date DESC` },
  'advances': { title: 'Advance balances with vendors', sql: `SELECT v.name AS "Vendor", pay.payment_id AS "Payment", pay.pay_date AS "Date", pay.amount AS "Paid (₹)",
      ROUND(pay.amount - (SELECT COALESCE(SUM(a.amount),0) FROM payment_allocations a WHERE a.payment_id = pay.id),2) AS "Not yet set against a bill (₹)"
      FROM payments pay JOIN vendors v ON v.id = pay.vendor_id
      WHERE pay.kind='vendor' AND (@p IS NULL OR pay.project_id = @p)
        AND pay.amount - (SELECT COALESCE(SUM(a.amount),0) FROM payment_allocations a WHERE a.payment_id = pay.id) > 0.5 ORDER BY pay.pay_date DESC` },
  'unpaid-approved': { title: 'Unpaid approved bills, oldest first', sql: `SELECT e.entry_id AS "Entry", e.bill_date AS "Bill date", v.name AS "Vendor", e.invoice_no AS "Invoice",
      e.net_payable AS "Net payable (₹)", ROUND(e.net_payable - ${PAID},2) AS "Balance (₹)", CAST(julianday('now','localtime') - julianday(e.bill_date) AS INTEGER) AS "Age (days)"
      FROM expenses e JOIN vendors v ON v.id = e.vendor_id WHERE e.status='approved' AND (@p IS NULL OR e.project_id = @p) AND e.net_payable - ${PAID} > 0.5 ORDER BY e.bill_date` },
};

app.get('/api/reports', (req, res) => {
  res.json(Object.entries(REPORTS).map(([key, r]) => ({ key, title: r.title })));
});

function runReport(sql, args, res, title) {
  const stmt = db.prepare(sql);
  const columns = stmt.columns().map((c) => c.name);
  const rows = stmt.raw().all(args);
  res.json({ title, columns, rows });
}
app.get('/api/reports/:key', (req, res) => {
  const r = REPORTS[req.params.key];
  if (!r) return bad(res, 'No such report.', 404);
  runReport(r.sql, { p: pid(req) }, res, r.title);
});

// Report builder: the caller picks from a fixed list of sources and fields.
// Field names never reach SQL from the request; only keys into this table do.
const SOURCES = {
  bills: {
    label: 'Bills', from: 'expenses e JOIN vendors v ON v.id = e.vendor_id JOIN projects pr ON pr.id = e.project_id', date: 'e.bill_date', project: 'e.project_id',
    fields: { entry: ['Entry', 'e.entry_id'], date: ['Bill date', 'e.bill_date'], month: ['Month', "substr(e.bill_date,1,7)"], vendor: ['Vendor', 'v.name'], project: ['Project', 'pr.code'],
      type: ['Type', 'e.type'], material: ['Material', 'e.description'], invoice: ['Invoice', 'e.invoice_no'], status: ['Status', 'e.status'] },
    measures: { count: ['Bills', 'COUNT(*)'], qty: ['Quantity', 'ROUND(SUM(e.qty),2)'], taxable: ['Taxable (₹)', 'ROUND(SUM(e.taxable),2)'], gst: ['GST (₹)', 'ROUND(SUM(e.gst_amount),2)'], total: ['Total (₹)', 'ROUND(SUM(e.total),2)'] },
  },
  payments: {
    label: 'Payments', from: 'payments e JOIN vendors v ON v.id = e.vendor_id', date: 'e.pay_date', project: 'e.project_id',
    fields: { ref: ['Payment', 'e.payment_id'], date: ['Date', 'e.pay_date'], month: ['Month', "substr(e.pay_date,1,7)"], vendor: ['Paid to', 'v.name'], mode: ['Mode', 'e.mode'], kind: ['Kind', 'e.kind'], utr: ['UTR', 'e.utr'] },
    measures: { count: ['Payments', 'COUNT(*)'], amount: ['Amount (₹)', 'ROUND(SUM(e.amount),2)'] },
  },
  attendance: {
    label: 'Attendance', from: 'attendance_entries x JOIN attendance_batches e ON e.id = x.batch_id JOIN workers w ON w.id = x.worker_id JOIN vendors v ON v.id = e.vendor_id', date: 'e.work_date', project: 'e.project_id',
    fields: { date: ['Date', 'e.work_date'], month: ['Month', "substr(e.work_date,1,7)"], team: ['Team', 'v.name'], worker: ['Worker', 'w.name'], trade: ['Trade', 'w.trade'], status: ['Status', 'e.status'] },
    measures: { days: ['Man-days', 'ROUND(SUM(x.shift),1)'], ot: ['OT hours', 'SUM(x.ot_hours)'], wages: ['Wages (₹)', 'ROUND(SUM(x.amount),2)'] },
  },
};
app.get('/api/report-builder', (req, res) => {
  res.json(Object.entries(SOURCES).map(([key, s]) => ({
    key, label: s.label,
    fields: Object.entries(s.fields).map(([k, [label]]) => ({ key: k, label })),
    measures: Object.entries(s.measures).map(([k, [label]]) => ({ key: k, label })),
  })));
});
app.post('/api/report-builder', (req, res) => {
  const b = req.body || {};
  const s = SOURCES[b.source];
  if (!s) return bad(res, 'Choose what to report on.');
  const fields = (b.fields || []).filter((k) => s.fields[k]);
  const measures = (b.measures || []).filter((k) => s.measures[k]);
  if (!fields.length && !measures.length) return bad(res, 'Pick at least one column.');
  const cols = [...fields.map((k) => `${s.fields[k][1]} AS "${s.fields[k][0]}"`), ...measures.map((k) => `${s.measures[k][1]} AS "${s.measures[k][0]}"`)];
  const where = ['(@p IS NULL OR ' + s.project + ' = @p)'];
  const args = { p: b.project || null };
  if (isDate(b.from)) { where.push(`${s.date} >= @from`); args.from = b.from; }
  if (isDate(b.to)) { where.push(`${s.date} <= @to`); args.to = b.to; }
  const group = measures.length && fields.length ? `GROUP BY ${fields.map((_, i) => i + 1).join(', ')}` : '';
  const order = fields.length ? `ORDER BY ${fields.map((_, i) => i + 1).join(', ')}` : '';
  runReport(`SELECT ${cols.join(', ')} FROM ${s.from} WHERE ${where.join(' AND ')} ${group} ${order} LIMIT 2000`, args, res, `${s.label} report`);
});

// ---------------------------------------------------------------- GST
function gstState(p) {
  const bills = db.prepare(`SELECT e.id, e.entry_id, e.bill_date, e.invoice_no, e.taxable, e.gst_amount tax, e.total, v.name supplier, v.gstin supplier_gstin,
      ${PAID} paid, e.net_payable
    FROM expenses e JOIN vendors v ON v.id = e.vendor_id
    WHERE e.status='approved' AND e.gst_amount > 0 AND (? IS NULL OR e.project_id = ?) ORDER BY e.bill_date`).all(p, p);
  const loaded = new Set(db.prepare('SELECT DISTINCT period FROM gstr2b_periods').all().map((r) => r.period));
  const lines = db.prepare('SELECT * FROM gstr2b_lines').all();
  const key = (g, inv) => `${g}|${String(inv).trim().toUpperCase()}`;
  const inBooks = new Set(bills.map((b) => key(b.supplier_gstin, b.invoice_no)));
  const in2b = new Set(lines.map((l) => key(l.supplier_gstin, l.invoice_no)));
  for (const b of bills) {
    b.period = b.bill_date.slice(0, 7);
    b.match = in2b.has(key(b.supplier_gstin, b.invoice_no)) ? 'matched' : loaded.has(b.period) ? 'chase' : 'load';
    b.balance = r2(b.net_payable - b.paid);
  }
  // With a project scope we cannot tell which project an unbooked supplier
  // invoice belongs to, so it is reported in every scope.
  const extra = lines.filter((l) => !inBooks.has(key(l.supplier_gstin, l.invoice_no)));
  return { bills, extra, loaded };
}

app.get('/api/gst', (req, res) => {
  const { bills, extra, loaded } = gstState(pid(req));
  const bucket = (name) => {
    const rows = bills.filter((b) => b.match === name);
    const by = {};
    for (const b of rows) { const g = (by[b.supplier] ||= { supplier: b.supplier, bills: 0, tax: 0, rows: [] }); g.bills += 1; g.tax = r2(g.tax + b.tax); g.rows.push(b); }
    return { count: rows.length, tax: r2(rows.reduce((s, b) => s + b.tax, 0)), suppliers: Object.values(by).sort((a, b) => b.tax - a.tax) };
  };
  const extraBy = {};
  for (const l of extra) { const g = (extraBy[l.supplier_name] ||= { supplier: l.supplier_name, bills: 0, tax: 0, rows: [] }); g.bills += 1; g.tax = r2(g.tax + l.tax); g.rows.push(l); }
  const months = {};
  for (const b of bills) {
    const m = (months[b.period] ||= { period: b.period, bills: 0, taxable: 0, tax: 0, matched: 0, loaded: loaded.has(b.period) });
    m.bills += 1; m.taxable = r2(m.taxable + b.taxable); m.tax = r2(m.tax + b.tax);
    if (b.match === 'matched') m.matched = r2(m.matched + b.tax);
  }
  res.json({
    load: bucket('load'), chase: bucket('chase'), matched: bucket('matched'),
    add: { count: extra.length, tax: r2(extra.reduce((s, l) => s + l.tax, 0)), suppliers: Object.values(extraBy).sort((a, b) => b.tax - a.tax) },
    bills, months: Object.values(months).sort((a, b) => b.period.localeCompare(a.period)),
    periods: db.prepare('SELECT p.period, p.loaded_at, p.source, g.gstin, (SELECT COUNT(*) FROM gstr2b_lines l WHERE l.period = p.period AND l.gstin_id = p.gstin_id) lines FROM gstr2b_periods p JOIN gstins g ON g.id = p.gstin_id ORDER BY p.period DESC').all(),
    gstins: db.prepare('SELECT id, gstin, state FROM gstins').all(),
  });
});

// Accepts the GSTR-2B JSON as downloaded from the GST portal
// (data.docdata.b2b[].inv[]), or a plain list of lines.
app.post('/api/gst/2b', (req, res) => {
  const b = req.body || {};
  const gstin = db.prepare('SELECT * FROM gstins WHERE id = ?').get(b.gstin_id);
  if (!gstin) return bad(res, 'Choose which of your GSTINs this 2B is for.');
  let period = b.period;
  let lines = [];
  const doc = b.json?.data || b.json;
  if (doc?.docdata?.b2b) {
    if (/^\d{6}$/.test(doc.rtnprd || '')) period = `${doc.rtnprd.slice(2)}-${doc.rtnprd.slice(0, 2)}`;
    if (doc.gstin && doc.gstin !== gstin.gstin) return bad(res, `This file is for GSTIN ${doc.gstin}, not ${gstin.gstin}.`);
    for (const s of doc.docdata.b2b) {
      for (const inv of s.inv || []) {
        const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(inv.dt || '');
        lines.push({ supplier_gstin: s.ctin, supplier_name: s.trdnm || s.ctin, invoice_no: inv.inum, invoice_date: m ? `${m[3]}-${m[2]}-${m[1]}` : null,
          taxable: Number(inv.txval) || 0, tax: r2((Number(inv.igst) || 0) + (Number(inv.cgst) || 0) + (Number(inv.sgst) || 0) + (Number(inv.cess) || 0)) });
      }
    }
  } else if (Array.isArray(b.lines)) {
    lines = b.lines.filter((l) => l.supplier_gstin && l.invoice_no);
  } else {
    return bad(res, 'That file is not a GSTR-2B JSON from the GST portal. Download it from Returns, GSTR-2B, Download JSON.');
  }
  if (!/^\d{4}-\d{2}$/.test(period || '')) return bad(res, 'Could not tell which month this 2B covers. Choose the month.');
  db.transaction(() => {
    db.prepare('DELETE FROM gstr2b_lines WHERE period = ? AND gstin_id = ?').run(period, gstin.id);
    db.prepare(`INSERT INTO gstr2b_periods(period, gstin_id, loaded_at, source) VALUES (?,?,datetime('now','localtime'),'upload')
      ON CONFLICT(period, gstin_id) DO UPDATE SET loaded_at = excluded.loaded_at, source = 'upload'`).run(period, gstin.id);
    const ins = db.prepare('INSERT INTO gstr2b_lines(period, gstin_id, supplier_gstin, supplier_name, invoice_no, invoice_date, taxable, tax) VALUES (?,?,?,?,?,?,?,?)');
    for (const l of lines) ins.run(period, gstin.id, l.supplier_gstin, l.supplier_name || '', String(l.invoice_no), l.invoice_date || null, Number(l.taxable) || 0, Number(l.tax) || 0);
  })();
  audit('loaded', 'gstr-2b', period, `${lines.length} supplier invoices for ${gstin.gstin}`);
  res.json({ period, lines: lines.length });
});

// ---------------------------------------------------------------- accounts
app.get('/api/accounts', (req, res) => {
  const t = today();
  const from = isDate(req.query.from) ? req.query.from : `${t.slice(0, 7)}-01`;
  const to = isDate(req.query.to) ? req.query.to : t;
  const acct = parseInt(req.query.account, 10) || null;
  const lines = db.prepare(`SELECT l.*, ba.bank, ba.account_no, pay.payment_id, pay.kind, v.name party
    FROM bank_lines l JOIN bank_accounts ba ON ba.id = l.bank_account_id
    LEFT JOIN payments pay ON pay.id = l.payment_id LEFT JOIN vendors v ON v.id = pay.vendor_id
    WHERE l.txn_date BETWEEN ? AND ? AND (? IS NULL OR l.bank_account_id = ?) ORDER BY l.txn_date DESC, l.id DESC`).all(from, to, acct, acct);
  // money the books say left a bank account that no statement line accounts for
  const missing = db.prepare(`SELECT pay.id, pay.payment_id, pay.pay_date, pay.amount, pay.mode, pay.utr, v.name party, ba.bank, ba.account_no
    FROM payments pay JOIN vendors v ON v.id = pay.vendor_id LEFT JOIN bank_accounts ba ON ba.id = pay.bank_account_id
    WHERE pay.mode IN ('Bank Transfer','Cheque') AND pay.pay_date BETWEEN ? AND ? AND (? IS NULL OR pay.bank_account_id = ?)
      AND NOT EXISTS (SELECT 1 FROM bank_lines l WHERE l.payment_id = pay.id) ORDER BY pay.pay_date DESC`).all(from, to, acct, acct);
  const debits = lines.filter((l) => l.debit > 0);
  const matched = debits.filter((l) => l.payment_id);
  res.json({
    from, to, lines, missing,
    summary: {
      outflow: r2(debits.reduce((s, l) => s + l.debit, 0)), outflow_lines: debits.length,
      reconciled: r2(matched.reduce((s, l) => s + l.debit, 0)), reconciled_lines: matched.length,
      unreconciled: r2(debits.filter((l) => !l.payment_id).reduce((s, l) => s + l.debit, 0)), unreconciled_lines: debits.length - matched.length,
      inflow: r2(lines.reduce((s, l) => s + l.credit, 0)), inflow_lines: lines.filter((l) => l.credit > 0).length,
    },
  });
});

// Match statement debits to recorded payments: by UTR first, then by exact
// amount within two days. A payment is never matched to two lines.
app.post('/api/accounts/automatch', (req, res) => {
  const open = db.prepare('SELECT * FROM bank_lines WHERE payment_id IS NULL AND debit > 0 ORDER BY txn_date').all();
  const byUtr = db.prepare(`SELECT id FROM payments pay WHERE utr = ? AND NOT EXISTS (SELECT 1 FROM bank_lines l WHERE l.payment_id = pay.id)`);
  const byAmt = db.prepare(`SELECT id FROM payments pay WHERE ABS(amount - ?) < 0.005 AND bank_account_id = ? AND ABS(julianday(pay_date) - julianday(?)) <= 2
    AND NOT EXISTS (SELECT 1 FROM bank_lines l WHERE l.payment_id = pay.id) ORDER BY ABS(julianday(pay_date) - julianday(?)) LIMIT 2`);
  const set = db.prepare('UPDATE bank_lines SET payment_id = ? WHERE id = ?');
  let utr = 0, amount = 0;
  db.transaction(() => {
    for (const l of open) {
      let hit = l.reference ? byUtr.get(l.reference) : null;
      if (hit) { set.run(hit.id, l.id); utr += 1; continue; }
      const cands = byAmt.all(l.debit, l.bank_account_id, l.txn_date, l.txn_date);
      if (cands.length === 1) { set.run(cands[0].id, l.id); amount += 1; }   // two candidates is a guess, so leave it
    }
  })();
  if (utr + amount) audit('reconciled', 'bank', 'statement', `${utr} by UTR, ${amount} by amount and date`);
  res.json({ by_utr: utr, by_amount: amount, left: open.length - utr - amount });
});

app.post('/api/accounts/unmatch', (req, res) => {
  db.prepare('UPDATE bank_lines SET payment_id = NULL WHERE id = ?').run(req.body?.line_id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- audit
app.get('/api/audit', (req, res) => {
  const q = String(req.query.q || '').trim();
  const rows = q
    ? db.prepare(`SELECT * FROM audit_log WHERE action LIKE @q OR entity LIKE @q OR entity_ref LIKE @q OR detail LIKE @q OR actor LIKE @q ORDER BY id DESC LIMIT 300`).all({ q: `%${q}%` })
    : db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 300').all();
  res.json(rows);
});

// ---------------------------------------------------------------- masters
app.get('/api/masters', (req, res) => {
  res.json({
    company: db.prepare('SELECT * FROM company WHERE id = 1').get() || {},
    gstins: db.prepare('SELECT * FROM gstins ORDER BY is_default DESC, state').all(),
    bank_accounts: db.prepare('SELECT * FROM bank_accounts ORDER BY id').all(),
    users: db.prepare("SELECT id, name, username, role, email, phone, active, last_login_at, (password_hash IS NOT NULL AND password_hash <> '') can_sign_in FROM users WHERE COALESCE(status, 'active') = 'active' ORDER BY active DESC, id").all(),
    requests: req.user.role === 'Admin'
      ? db.prepare("SELECT id, name, email, phone, requested_at, request_note FROM users WHERE status = 'pending' ORDER BY requested_at").all() : [],
    hsn: db.prepare('SELECT * FROM hsn_codes ORDER BY description').all(),
    vendors: db.prepare(`SELECT v.*, (SELECT COUNT(*) FROM expenses e WHERE e.vendor_id = v.id) bills FROM vendors v ORDER BY v.name`).all(),
    po_terms: db.prepare("SELECT value FROM settings WHERE key='po_terms'").get()?.value || '',
  });
});

app.put('/api/masters/company', (req, res) => {
  const b = req.body || {};
  if (!String(b.legal_name || '').trim()) return bad(res, 'Enter the legal name.');
  db.prepare(`INSERT INTO company(id, legal_name, trade_name, pan, email, phone, address) VALUES (1,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET legal_name=excluded.legal_name, trade_name=excluded.trade_name, pan=excluded.pan, email=excluded.email, phone=excluded.phone, address=excluded.address`)
    .run(b.legal_name.trim(), b.trade_name || '', b.pan || '', b.email || '', b.phone || '', b.address || '');
  audit('updated', 'company', 'details', '');
  res.json({ ok: true });
});

const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/;
app.post('/api/masters/gstins', (req, res) => {
  const b = req.body || {};
  const g = String(b.gstin || '').trim().toUpperCase();
  if (!GSTIN_RE.test(g)) return bad(res, 'A GSTIN has 15 characters, for example 32AAXFR1223R1ZN.');
  if (!String(b.state || '').trim()) return bad(res, 'Enter the state.');
  if (b.id) {
    db.prepare('UPDATE gstins SET gstin=?, state=?, state_code=?, legal_name=?, trade_name=?, billing_address=?, principal_place=? WHERE id=?')
      .run(g, b.state, g.slice(0, 2), b.legal_name || '', b.trade_name || '', b.billing_address || '', b.principal_place || '', b.id);
  } else {
    if (db.prepare('SELECT 1 FROM gstins WHERE gstin = ?').get(g)) return bad(res, 'That GSTIN is already registered here.', 409);
    db.prepare('INSERT INTO gstins(state_code, state, gstin, legal_name, trade_name, billing_address, principal_place) VALUES (?,?,?,?,?,?,?)')
      .run(g.slice(0, 2), b.state, g, b.legal_name || '', b.trade_name || '', b.billing_address || '', b.principal_place || '');
  }
  audit(b.id ? 'updated' : 'added', 'gstin', g, b.state);
  res.json({ ok: true });
});

app.post('/api/masters/vendors', (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (!name) return bad(res, 'Enter the vendor name.');
  const g = String(b.gstin || '').trim().toUpperCase();
  if (g && !GSTIN_RE.test(g)) return bad(res, 'That GSTIN is not 15 valid characters. Leave it blank for an unregistered vendor.');
  if (b.id) {
    db.prepare('UPDATE vendors SET name=?, kind=?, gstin=?, state=?, phone=?, pan=?, tds_pct=? WHERE id=?')
      .run(name, b.kind || 'supplier', g, b.state || '', b.phone || '', b.pan || '', Number(b.tds_pct) || 0, b.id);
  } else {
    if (db.prepare('SELECT 1 FROM vendors WHERE name = ? COLLATE NOCASE').get(name)) return bad(res, `${name} already exists.`, 409);
    db.prepare("INSERT INTO vendors(name, kind, gstin, state, phone, pan, tds_pct, status) VALUES (?,?,?,?,?,?,?,'pending')")
      .run(name, b.kind || 'supplier', g, b.state || '', b.phone || '', b.pan || '', Number(b.tds_pct) || 0);
  }
  audit(b.id ? 'updated' : 'added', 'vendor', name, b.id ? '' : 'Waiting for approval');
  res.json({ ok: true });
});

app.post('/api/masters/bank-accounts', (req, res) => {
  const b = req.body || {};
  if (!String(b.bank || '').trim() || !/^\d{6,18}$/.test(String(b.account_no || ''))) return bad(res, 'Enter the bank name and the full account number (digits only).');
  db.prepare('INSERT INTO bank_accounts(bank, account_no, ifsc, label, opening_balance) VALUES (?,?,?,?,?)')
    .run(b.bank.trim(), String(b.account_no), String(b.ifsc || '').toUpperCase(), b.label || '', Number(b.opening_balance) || 0);
  audit('added', 'bank account', b.bank.trim(), `ending ${String(b.account_no).slice(-4)}`);
  res.json({ ok: true });
});

app.post('/api/masters/hsn', (req, res) => {
  const b = req.body || {};
  if (!/^\d{4,8}$/.test(String(b.code || ''))) return bad(res, 'An HSN or SAC code is 4 to 8 digits.');
  if (!String(b.description || '').trim()) return bad(res, 'Describe the material or service.');
  db.prepare(`INSERT INTO hsn_codes(code, description, gst_pct, unit) VALUES (?,?,?,?)
    ON CONFLICT(code) DO UPDATE SET description=excluded.description, gst_pct=excluded.gst_pct, unit=excluded.unit`)
    .run(String(b.code), b.description.trim(), Number(b.gst_pct) || 0, b.unit || '');
  res.json({ ok: true });
});

const ROLES = ['Admin', 'Accountant', 'Site engineer', 'Stores'];
const activeAdmins = (exceptId = 0) => db.prepare("SELECT COUNT(*) c FROM users WHERE role = 'Admin' AND active = 1 AND password_hash IS NOT NULL AND id <> ?").get(exceptId).c;

// Adds a user, or edits one when an id is sent. Only admins manage who can sign in.
app.post('/api/masters/users', requireAdmin, (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (!name) return bad(res, 'Enter the person\'s name.');
  const role = ROLES.includes(b.role) ? b.role : 'Site engineer';
  const id = Number(b.id) || 0;
  const c = cleanContact(b, id);
  if (c.error) return bad(res, c.error);
  const pw = String(b.password || '');
  if (!id || pw) { const p = passwordProblem(pw); if (p) return bad(res, id ? p : `${p} The person can change it after signing in.`); }
  if (id) {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!u) return bad(res, 'That user no longer exists.', 404);
    const active = b.active === undefined ? u.active : (b.active ? 1 : 0);
    // the office must always keep one admin who can sign in
    if (u.role === 'Admin' && (role !== 'Admin' || !active) && activeAdmins(id) === 0) return bad(res, 'Keep at least one active admin. Make someone else an admin first.');
    if (u.id === req.user.id && !active) return bad(res, 'You cannot switch off your own sign-in.');
    db.prepare('UPDATE users SET name=?, role=?, email=?, phone=?, active=? WHERE id=?').run(name, role, c.email, c.phone, active, id);
    if (pw) db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(pw), id);
    // a reset password or a switched-off account signs that person out everywhere
    if (pw || !active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    audit('updated', 'user', u.username, [pw && 'password reset', !active && 'sign-in switched off', u.role !== role && `role ${role}`].filter(Boolean).join(', '));
  } else {
    const username = makeUsername(name, c.email);
    db.prepare('INSERT INTO users(name, username, role, email, phone, password_hash) VALUES (?,?,?,?,?,?)').run(name, username, role, c.email, c.phone, hashPassword(pw));
    audit('added', 'user', username, role);
  }
  res.json({ ok: true });
});

// A request to join: the admin approves it with a role, or turns it down. Turning one down
// deletes the row, so the person can ask again with the right details.
app.post('/api/masters/users/:id/approve', requireAdmin, (req, res) => {
  const u = db.prepare("SELECT * FROM users WHERE id = ? AND status = 'pending'").get(req.params.id);
  if (!u) return bad(res, 'That request was already handled.', 404);
  const role = ROLES.includes(req.body?.role) ? req.body.role : null;
  if (!role) return bad(res, 'Pick the role this person gets.');
  db.prepare("UPDATE users SET status = 'active', active = 1, role = ?, reviewed_by = ? WHERE id = ?").run(role, actor(), u.id);
  audit('approved', 'user', u.username, `joined as ${role}`);
  res.json({ ok: true });
});
app.post('/api/masters/users/:id/reject', requireAdmin, (req, res) => {
  const u = db.prepare("SELECT * FROM users WHERE id = ? AND status = 'pending'").get(req.params.id);
  if (!u) return bad(res, 'That request was already handled.', 404);
  db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
  audit('turned down', 'user', u.username, String(req.body?.reason || '').trim().slice(0, 200) || 'request to join');
  res.json({ ok: true });
});

app.put('/api/masters/po-terms', (req, res) => {
  db.prepare("INSERT INTO settings(key, value) VALUES ('po_terms', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(req.body?.value || ''));
  res.json({ ok: true });
});

// ---------------------------------------------------------------- tenders + static
app.use('/api/tenders', tenders);
mountModules(app);
app.use('/api', (req, res) => bad(res, 'No such endpoint.', 404));

const dossiers = path.join(CPWD_OUT, 'dossiers');
if (fs.existsSync(dossiers)) app.use('/dossiers', requireUserPage, express.static(dossiers, { maxAge: '1h' }));

// uploaded files (documents, photos, captures) are private to signed-in users
app.use('/files', requireUserPage, express.static(UPLOAD_DIR, { maxAge: '1h', fallthrough: false }));

const dist = path.join(APP_ROOT, 'web', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')));
} else {
  app.get('/', (req, res) => res.type('text').send('The front end is not built yet. Run: npm run build'));
}

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: `Something failed on the server: ${err.message}` });
});

app.listen(PORT, '127.0.0.1', () => console.log(`Rachisu site office on http://localhost:${PORT}`));
