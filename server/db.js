// SQLite layer. One writable database for the site-office books, plus
// read-only handles onto the existing CPWD tender-intelligence databases so
// that pipeline stays the single owner of its own data.
import Database from 'better-sqlite3';
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const APP_ROOT = path.resolve(HERE, '..');
export const TRACK_ROOT = path.resolve(APP_ROOT, '..');
export const CPWD_OUT = path.join(TRACK_ROOT, 'cpwd_output');
const DATA_DIR = path.join(APP_ROOT, 'data');
export const DB_PATH = process.env.RACHISU_DB || path.join(DATA_DIR, 'rachisu.db');

fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new Database(DB_PATH);

// Who is making the current request; set by the sign-in middleware, read by audit() and inserts.
export const requestContext = new AsyncLocalStorage();
export const actor = () => requestContext.getStore()?.username || 'owner';
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

function openReadOnly(file) {
  if (!fs.existsSync(file)) return null;
  try {
    const h = new Database(file, { readonly: true, fileMustExist: true });
    h.pragma('query_only = ON');
    return h;
  } catch (e) {
    console.warn(`could not open ${file}: ${e.message}`);
    return null;
  }
}

// Any of these may be null on a machine that has not run the pipeline; the
// tender routes report that instead of failing.
export const docsDb = openReadOnly(path.join(CPWD_OUT, 'cpwd_documents.db'));
export const tendersDb = openReadOnly(path.join(CPWD_OUT, 'cpwd_tenders.db'));
export const liveDb = openReadOnly(path.join(TRACK_ROOT, 'cpwd-tender-tracker', 'data', 'tenders.db'));

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS company(
  id INTEGER PRIMARY KEY CHECK (id = 1),
  legal_name TEXT, trade_name TEXT, pan TEXT, email TEXT, phone TEXT, address TEXT);

CREATE TABLE IF NOT EXISTS gstins(
  id INTEGER PRIMARY KEY, state_code TEXT, state TEXT, gstin TEXT UNIQUE,
  legal_name TEXT, trade_name TEXT, billing_address TEXT, principal_place TEXT,
  is_default INTEGER DEFAULT 0);

CREATE TABLE IF NOT EXISTS bank_accounts(
  id INTEGER PRIMARY KEY, bank TEXT, account_no TEXT, ifsc TEXT, label TEXT,
  opening_balance REAL DEFAULT 0);

CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, name TEXT, username TEXT UNIQUE, role TEXT, email TEXT,
  active INTEGER DEFAULT 1, phone TEXT, password_hash TEXT, last_login_at TEXT);

-- one row per signed-in browser; only a hash of the cookie token is kept
CREATE TABLE IF NOT EXISTS sessions(
  id INTEGER PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT DEFAULT (datetime('now','localtime')), expires_at TEXT NOT NULL,
  user_agent TEXT, ip TEXT);

CREATE TABLE IF NOT EXISTS projects(
  id INTEGER PRIMARY KEY, code TEXT UNIQUE, name TEXT, client TEXT,
  executing_agency TEXT, location TEXT, state TEXT,
  status TEXT DEFAULT 'active',            -- active | on_hold | completed | archived
  tender_value REAL, quoted_value REAL, start_date TEXT, end_date TEXT,
  tender_id TEXT,                          -- key into the CPWD tender databases
  nit_no TEXT, emd REAL, period_months INTEGER, funding TEXT,
  bid_submission TEXT, bid_opening TEXT, bid_validity_days INTEGER, notes TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime')));

CREATE TABLE IF NOT EXISTS vendors(
  id INTEGER PRIMARY KEY, name TEXT UNIQUE, kind TEXT,   -- supplier | contractor | service
  gstin TEXT, state TEXT, phone TEXT, pan TEXT, tds_pct REAL DEFAULT 0,
  status TEXT DEFAULT 'approved');          -- approved | pending | rejected

CREATE TABLE IF NOT EXISTS hsn_codes(
  code TEXT PRIMARY KEY, description TEXT, gst_pct REAL, unit TEXT);

CREATE TABLE IF NOT EXISTS expenses(
  id INTEGER PRIMARY KEY, entry_id TEXT UNIQUE, project_id INTEGER REFERENCES projects(id),
  vendor_id INTEGER REFERENCES vendors(id), bill_date TEXT,
  type TEXT,                                -- MATERIAL | SERVICE | EQUIPMENT | PETTY
  invoice_no TEXT, description TEXT, hsn TEXT, qty REAL, unit TEXT, rate REAL,
  taxable REAL, gst_pct REAL DEFAULT 0, gst_amount REAL DEFAULT 0, total REAL,
  tds REAL DEFAULT 0, net_payable REAL,
  status TEXT DEFAULT 'pending',            -- pending | approved | rejected
  created_by TEXT, created_at TEXT DEFAULT (datetime('now','localtime')));
CREATE INDEX IF NOT EXISTS ix_exp_vendor ON expenses(vendor_id, bill_date);
CREATE INDEX IF NOT EXISTS ix_exp_project ON expenses(project_id, bill_date);

CREATE TABLE IF NOT EXISTS payments(
  id INTEGER PRIMARY KEY, payment_id TEXT UNIQUE, vendor_id INTEGER REFERENCES vendors(id),
  project_id INTEGER REFERENCES projects(id), pay_date TEXT, amount REAL,
  mode TEXT,                                -- Bank Transfer | Credit Card | Cash | Cheque
  transfer_type TEXT, bank_account_id INTEGER REFERENCES bank_accounts(id), utr TEXT,
  paid_by TEXT, received_by TEXT,
  kind TEXT DEFAULT 'vendor',               -- vendor | labour | internal
  note TEXT, created_at TEXT DEFAULT (datetime('now','localtime')));
CREATE INDEX IF NOT EXISTS ix_pay_vendor ON payments(vendor_id, pay_date);

CREATE TABLE IF NOT EXISTS payment_allocations(
  payment_id INTEGER REFERENCES payments(id) ON DELETE CASCADE,
  expense_id INTEGER REFERENCES expenses(id), amount REAL,
  PRIMARY KEY(payment_id, expense_id));
CREATE INDEX IF NOT EXISTS ix_alloc_exp ON payment_allocations(expense_id);

CREATE TABLE IF NOT EXISTS workers(
  id INTEGER PRIMARY KEY, code TEXT UNIQUE, name TEXT, trade TEXT,
  vendor_id INTEGER REFERENCES vendors(id), daily_rate REAL,
  pf_no TEXT, esi_no TEXT, phone TEXT, active INTEGER DEFAULT 1);

CREATE TABLE IF NOT EXISTS attendance_batches(
  id INTEGER PRIMARY KEY, batch_id TEXT UNIQUE, project_id INTEGER REFERENCES projects(id),
  vendor_id INTEGER REFERENCES vendors(id), work_date TEXT,
  status TEXT DEFAULT 'pending',            -- pending | approved | rejected
  submitted_by TEXT, payment_id INTEGER REFERENCES payments(id),
  created_at TEXT DEFAULT (datetime('now','localtime')),
  UNIQUE(project_id, vendor_id, work_date));
CREATE INDEX IF NOT EXISTS ix_batch_date ON attendance_batches(work_date);

CREATE TABLE IF NOT EXISTS attendance_entries(
  batch_id INTEGER REFERENCES attendance_batches(id) ON DELETE CASCADE,
  worker_id INTEGER REFERENCES workers(id), shift REAL DEFAULT 1,   -- 1 | 0.5
  ot_hours REAL DEFAULT 0, amount REAL,
  PRIMARY KEY(batch_id, worker_id));

CREATE TABLE IF NOT EXISTS purchase_orders(
  id INTEGER PRIMARY KEY, po_id TEXT UNIQUE, project_id INTEGER REFERENCES projects(id),
  vendor_id INTEGER REFERENCES vendors(id), po_date TEXT, subject TEXT,
  status TEXT DEFAULT 'pending',            -- pending | approved | rejected | closed
  terms TEXT, created_by TEXT);
CREATE TABLE IF NOT EXISTS po_items(
  id INTEGER PRIMARY KEY, po_id INTEGER REFERENCES purchase_orders(id) ON DELETE CASCADE,
  description TEXT, hsn TEXT, qty REAL, unit TEXT, rate REAL, gst_pct REAL);

CREATE TABLE IF NOT EXISTS grns(
  id INTEGER PRIMARY KEY, grn_id TEXT UNIQUE, po_id INTEGER REFERENCES purchase_orders(id),
  received_date TEXT, received_by TEXT, vehicle_no TEXT,
  status TEXT DEFAULT 'pending', note TEXT);
CREATE TABLE IF NOT EXISTS grn_items(
  id INTEGER PRIMARY KEY, grn_id INTEGER REFERENCES grns(id) ON DELETE CASCADE,
  po_item_id INTEGER REFERENCES po_items(id), qty REAL);

CREATE TABLE IF NOT EXISTS indents(
  id INTEGER PRIMARY KEY, indent_id TEXT UNIQUE, project_id INTEGER REFERENCES projects(id),
  requested_by TEXT, raised_on TEXT, needed_by TEXT,
  status TEXT DEFAULT 'open',               -- open | ordered | closed
  note TEXT);
CREATE TABLE IF NOT EXISTS indent_items(
  id INTEGER PRIMARY KEY, indent_id INTEGER REFERENCES indents(id) ON DELETE CASCADE,
  description TEXT, qty REAL, unit TEXT);

CREATE TABLE IF NOT EXISTS inventory_issues(
  id INTEGER PRIMARY KEY, project_id INTEGER REFERENCES projects(id), hsn TEXT,
  description TEXT, qty REAL, returned_qty REAL DEFAULT 0, issued_to TEXT,
  issue_date TEXT, note TEXT);

CREATE TABLE IF NOT EXISTS gstr2b_periods(
  period TEXT, gstin_id INTEGER REFERENCES gstins(id), loaded_at TEXT, source TEXT,
  PRIMARY KEY(period, gstin_id));
CREATE TABLE IF NOT EXISTS gstr2b_lines(
  id INTEGER PRIMARY KEY, period TEXT, gstin_id INTEGER, supplier_gstin TEXT,
  supplier_name TEXT, invoice_no TEXT, invoice_date TEXT, taxable REAL, tax REAL);
CREATE INDEX IF NOT EXISTS ix_2b_key ON gstr2b_lines(supplier_gstin, invoice_no);

CREATE TABLE IF NOT EXISTS ra_bills(
  id INTEGER PRIMARY KEY, project_id INTEGER REFERENCES projects(id), ra_no TEXT,
  bill_date TEXT, gross REAL, deductions REAL, net REAL, received_date TEXT);

CREATE TABLE IF NOT EXISTS bank_lines(
  id INTEGER PRIMARY KEY, bank_account_id INTEGER REFERENCES bank_accounts(id),
  txn_date TEXT, description TEXT, reference TEXT, debit REAL DEFAULT 0,
  credit REAL DEFAULT 0, payment_id INTEGER REFERENCES payments(id));

CREATE TABLE IF NOT EXISTS boq_items(
  id INTEGER PRIMARY KEY, project_id INTEGER REFERENCES projects(id), sub_head TEXT,
  item_no TEXT, description TEXT, unit TEXT, qty REAL, rate REAL, amount REAL);

CREATE TABLE IF NOT EXISTS milestones(
  id INTEGER PRIMARY KEY, project_id INTEGER REFERENCES projects(id), seq INTEGER,
  title TEXT, due_date TEXT, done_date TEXT, value_pct REAL);

CREATE TABLE IF NOT EXISTS site_notes(
  id INTEGER PRIMARY KEY, project_id INTEGER REFERENCES projects(id), body TEXT,
  created_by TEXT, created_at TEXT DEFAULT (datetime('now','localtime')),
  acknowledged_at TEXT);

CREATE TABLE IF NOT EXISTS audit_log(
  id INTEGER PRIMARY KEY, at TEXT DEFAULT (datetime('now','localtime')), actor TEXT,
  action TEXT, entity TEXT, entity_ref TEXT, detail TEXT);

CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
`;

export function migrate() {
  db.exec(SCHEMA);
  // databases made before sign-in existed: add the new user columns in place
  const cols = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
  // status: 'active' for invited users; 'pending' for someone who asked for access and waits for an admin
  for (const [c, t] of [['phone', 'TEXT'], ['password_hash', 'TEXT'], ['last_login_at', 'TEXT'],
    ['status', "TEXT DEFAULT 'active'"], ['requested_at', 'TEXT'], ['request_note', 'TEXT'], ['reviewed_by', 'TEXT']]) {
    if (!cols.has(c)) db.exec(`ALTER TABLE users ADD COLUMN ${c} ${t}`);
  }
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users(email) WHERE email IS NOT NULL AND email <> '';
    CREATE UNIQUE INDEX IF NOT EXISTS users_phone ON users(phone) WHERE phone IS NOT NULL AND phone <> '';`);
}

export const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export function audit(action, entity, ref, detail = '', who = actor()) {
  db.prepare('INSERT INTO audit_log(actor, action, entity, entity_ref, detail) VALUES (?,?,?,?,?)')
    .run(who, action, entity, String(ref ?? ''), detail);
}

// Next id in a "PREFIX-YYYY-NNNN" series, read from the table itself so two
// series can never drift apart from a separate counter.
export function nextRef(table, col, prefix, year = new Date().getFullYear()) {
  const like = `${prefix}-${year}-%`;
  const row = db.prepare(`SELECT ${col} AS v FROM ${table} WHERE ${col} LIKE ? ORDER BY ${col} DESC LIMIT 1`).get(like);
  const n = row ? parseInt(row.v.split('-').pop(), 10) + 1 : 1;
  return `${prefix}-${year}-${String(n).padStart(4, '0')}`;
}

// Oldest-first allocation of a payment across a vendor's unpaid approved bills.
// Shared by the seed and the payments API so both follow one rule.
export function allocatePayment(paymentRowId, vendorId, amount, projectId = null) {
  const open = db.prepare(`
    SELECT e.id, e.net_payable - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a WHERE a.expense_id = e.id), 0) AS balance
    FROM expenses e
    WHERE e.vendor_id = ? AND e.status = 'approved' AND (? IS NULL OR e.project_id = ?)
    ORDER BY e.bill_date, e.id`).all(vendorId, projectId, projectId);
  const ins = db.prepare('INSERT INTO payment_allocations(payment_id, expense_id, amount) VALUES (?,?,?)');
  let left = r2(amount);
  const out = [];
  for (const e of open) {
    if (left <= 0.005) break;
    const bal = r2(e.balance);
    if (bal <= 0.005) continue;
    const take = Math.min(bal, left);
    ins.run(paymentRowId, e.id, r2(take));
    out.push({ expense_id: e.id, amount: r2(take) });
    left = r2(left - take);
  }
  return { allocated: out, unallocated: left };
}
