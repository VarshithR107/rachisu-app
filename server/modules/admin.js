// Settings carried over from the hosted version: chart of accounts, dropdown lists, role permissions,
// feature flags, email notification preferences and the error log. Reads are open to anyone signed in
// (other screens pick from these lists); every change is admin-only.
import express from 'express';
import { db, audit, actor } from '../db.js';
import { bad, isAdmin } from './util.js';

export const router = express.Router();

export const ROLES = ['Admin', 'Accountant', 'Site engineer', 'Stores'];
export const CATEGORIES = ['Material', 'Labour', 'Plant & machinery', 'Overheads', 'Site expenses', 'Statutory', 'Income', 'Other'];
export const PERMISSIONS = [
  ['create', 'Create'], ['view', 'View'], ['edit_own', 'Edit own'], ['edit_all', 'Edit all'], ['delete_own', 'Delete own'],
  ['delete_all', 'Delete all'], ['approve', 'Approve'], ['reject', 'Reject'], ['manage_masters', 'Manage masters'],
  ['view_reports', 'View reports'], ['export_data', 'Export data'],
];
const PERM_KEYS = PERMISSIONS.map(([k]) => k);

export const EVENTS = [
  ['Expenses', [['expense.submitted', 'Submitted'], ['expense.approved', 'Approved'], ['expense.rejected', 'Rejected']]],
  ['Purchase orders', [['po.submitted', 'Submitted'], ['po.approved', 'Approved'], ['po.rejected', 'Rejected']]],
  ['GRN', [['grn.submitted', 'Submitted'], ['grn.approved', 'Approved']]],
  ['Attendance', [['attendance.submitted', 'Batch submitted'], ['attendance.approved', 'Approved']]],
  ['Payments', [['payment.recorded', 'Recorded']]],
  ['Site notes', [['site_note.new', 'New note']]],
  ['Letters', [['letter.submitted', 'Submitted'], ['letter.approved', 'Approved']]],
];
const EVENT_KEYS = EVENTS.flatMap(([, list]) => list.map(([k]) => k));

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS account_heads(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, category TEXT NOT NULL, description TEXT DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1, created_by TEXT, created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_by TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS dropdown_lists(
  id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL UNIQUE COLLATE NOCASE, kind TEXT NOT NULL DEFAULT 'custom',
  created_by TEXT, created_at TEXT DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS dropdown_values(
  id INTEGER PRIMARY KEY, list_id INTEGER NOT NULL REFERENCES dropdown_lists(id), value TEXT NOT NULL COLLATE NOCASE,
  sort INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL DEFAULT 'custom', active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT, created_at TEXT DEFAULT (datetime('now','localtime')), UNIQUE(list_id, value));
CREATE TABLE IF NOT EXISTS role_permissions(
  role TEXT NOT NULL, permission TEXT NOT NULL, allowed INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT, updated_at TEXT DEFAULT (datetime('now','localtime')), PRIMARY KEY(role, permission));
CREATE TABLE IF NOT EXISTS feature_flags(
  key TEXT PRIMARY KEY, description TEXT DEFAULT '', enabled INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT, updated_at TEXT DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS notification_prefs(
  key TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT, updated_at TEXT DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS app_errors(
  id INTEGER PRIMARY KEY, at TEXT DEFAULT (datetime('now','localtime')), user TEXT, path TEXT, message TEXT NOT NULL,
  stack TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'open', resolved_by TEXT, resolved_at TEXT);
CREATE INDEX IF NOT EXISTS app_errors_status ON app_errors(status, id);
`;

const SYSTEM_LISTS = [
  ['payment_modes', 'Payment modes', ['Bank Transfer', 'Cheque', 'Cash', 'Credit Card']],
  ['tds_sections', 'TDS sections', ['194C 1% (individual or HUF)', '194C 2% (others)', '194J 10%', '194I 2% (plant and machinery)', '194I 10% (land and building)', '194Q 0.1%']],
  ['units', 'Units of measurement', ['Nos', 'Kg', 'MT', 'Cum', 'Sqm', 'Rmt', 'Bag', 'Ltr', 'Set', 'LS']],
  ['vendor_types', 'Vendor types', ['Supplier', 'Contractor', 'Service provider', 'Labour contractor', 'Sub-contractor']],
];
const FLAGS = [
  ['SITE_NOTES', 'Site notes: short notes from site, by project', 1],
  ['QUICK_CAPTURE', 'Quick capture: snap a bill or voice note to file later', 1],
  ['PHOTOS', 'Site photos with project and date', 1],
  ['RA_BILLS', 'Running account bills to the client', 1],
  ['BOQ', 'Bill of quantities per project', 1],
  ['DOCUMENTS', 'Document store for drawings, agreements and certificates', 1],
  ['EWAY_BILLS', 'E-way bill register', 1],
  ['LETTERS', 'Letters and correspondence with approval', 1],
  ['WHATSAPP_DIGEST', 'Daily WhatsApp summary to the owner (not connected in this office copy)', 0],
];
// a starting point the admin can change; Admin itself is never stored as restricted
const DEFAULT_GRANTS = {
  Accountant: ['create', 'view', 'edit_own', 'edit_all', 'approve', 'reject', 'view_reports', 'export_data'],
  'Site engineer': ['create', 'view', 'edit_own', 'delete_own', 'view_reports'],
  Stores: ['create', 'view', 'edit_own', 'delete_own'],
};

export function upgrade(d) {
  // seeds run once: INSERT OR IGNORE keeps whatever an admin has changed since
  const addList = d.prepare("INSERT OR IGNORE INTO dropdown_lists(key, name, kind, created_by) VALUES (?,?,'system','system')");
  const addVal = d.prepare("INSERT OR IGNORE INTO dropdown_values(list_id, value, sort, kind, created_by) VALUES (?,?,?,'system','system')");
  const flag = d.prepare("INSERT OR IGNORE INTO feature_flags(key, description, enabled, updated_by) VALUES (?,?,?,'system')");
  const grant = d.prepare("INSERT OR IGNORE INTO role_permissions(role, permission, allowed, updated_by) VALUES (?,?,?,'system')");
  const pref = d.prepare("INSERT OR IGNORE INTO notification_prefs(key, enabled, updated_by) VALUES (?,?,'system')");
  d.transaction(() => {
    for (const [key, name, values] of SYSTEM_LISTS) {
      const fresh = addList.run(key, name).changes;
      if (!fresh) continue; // values only on the list's first run, so deactivated or reordered ones stay that way
      const id = d.prepare('SELECT id FROM dropdown_lists WHERE key = ?').get(key).id;
      values.forEach((v, i) => addVal.run(id, v, i + 1));
    }
    for (const [k, desc, on] of FLAGS) flag.run(k, desc, on);
    for (const role of ROLES.filter((r) => r !== 'Admin')) for (const p of PERM_KEYS) grant.run(role, p, DEFAULT_GRANTS[role]?.includes(p) ? 1 : 0);
    pref.run('email', 0);
    for (const k of EVENT_KEYS) pref.run(k, 1);
  })();
}

const onlyAdmin = (req, res, next) => (isAdmin(req) ? next() : bad(res, 'Only an admin can change settings.', 403));
const clean = (s, max = 200) => String(s ?? '').trim().slice(0, max);

// ---------------------------------------------------------------- chart of accounts
router.get('/account-heads', (req, res) => {
  res.json({ categories: CATEGORIES, heads: db.prepare('SELECT * FROM account_heads ORDER BY active DESC, category, name').all() });
});

router.post('/account-heads', onlyAdmin, (req, res) => {
  const b = req.body || {};
  const name = clean(b.name, 120);
  if (!name) return bad(res, 'Enter a name for the account head.', 400, 'name');
  if (!CATEGORIES.includes(b.category)) return bad(res, 'Choose a category.', 400, 'category');
  const description = clean(b.description, 500);
  const clash = db.prepare('SELECT id FROM account_heads WHERE name = ? AND id <> ?').get(name, Number(b.id) || 0);
  if (clash) return bad(res, 'An account head with that name already exists.', 400, 'name');
  if (b.id) {
    const cur = db.prepare('SELECT * FROM account_heads WHERE id = ?').get(b.id);
    if (!cur) return bad(res, 'That account head is not in the list any more.', 404);
    db.prepare("UPDATE account_heads SET name = ?, category = ?, description = ?, updated_by = ?, updated_at = datetime('now','localtime') WHERE id = ?")
      .run(name, b.category, description, actor(), cur.id);
    audit('updated', 'account head', name, b.category);
    return res.json({ id: cur.id });
  }
  const id = db.prepare('INSERT INTO account_heads(name, category, description, created_by) VALUES (?,?,?,?)').run(name, b.category, description, actor()).lastInsertRowid;
  audit('added', 'account head', name, b.category);
  res.json({ id });
});

router.post('/account-heads/:id/status', onlyAdmin, (req, res) => {
  const cur = db.prepare('SELECT * FROM account_heads WHERE id = ?').get(req.params.id);
  if (!cur) return bad(res, 'That account head is not in the list any more.', 404);
  const active = req.body?.active ? 1 : 0;
  db.prepare("UPDATE account_heads SET active = ?, updated_by = ?, updated_at = datetime('now','localtime') WHERE id = ?").run(active, actor(), cur.id);
  audit(active ? 'reactivated' : 'deactivated', 'account head', cur.name, '');
  res.json({ ok: true });
});

// ---------------------------------------------------------------- dropdown lists
// prepared on first use: this module loads before its tables are created at start-up
const listValues = { all: (id) => db.prepare('SELECT id, value, sort, kind, active FROM dropdown_values WHERE list_id = ? ORDER BY sort, id').all(id) };

router.get('/lists', (req, res) => {
  const lists = db.prepare("SELECT id, key, name, kind FROM dropdown_lists ORDER BY kind = 'custom', id").all();
  res.json(lists.map((l) => ({ ...l, values: listValues.all(l.id) })));
});

/** For other screens: the active values of one list, in order. */
router.get('/lists/:key', (req, res) => {
  const l = db.prepare('SELECT id, key, name, kind FROM dropdown_lists WHERE key = ?').get(req.params.key);
  if (!l) return bad(res, 'There is no list by that name.', 404);
  res.json({ ...l, values: listValues.all(l.id).filter((v) => v.active).map((v) => v.value) });
});

router.post('/lists', onlyAdmin, (req, res) => {
  const name = clean(req.body?.name, 80);
  if (!name) return bad(res, 'Enter a name for the list.', 400, 'name');
  const key = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60);
  if (!key) return bad(res, 'Use letters or numbers in the list name.', 400, 'name');
  if (db.prepare('SELECT 1 FROM dropdown_lists WHERE key = ? OR name = ?').get(key, name)) return bad(res, 'A list with that name already exists.', 400, 'name');
  const id = db.prepare("INSERT INTO dropdown_lists(key, name, kind, created_by) VALUES (?,?,'custom',?)").run(key, name, actor()).lastInsertRowid;
  audit('added', 'dropdown list', name, '');
  res.json({ id, key });
});

router.post('/lists/:key/values', onlyAdmin, (req, res) => {
  const l = db.prepare('SELECT * FROM dropdown_lists WHERE key = ?').get(req.params.key);
  if (!l) return bad(res, 'There is no list by that name.', 404);
  const value = clean(req.body?.value, 120);
  if (!value) return bad(res, 'Enter the value to add.', 400, 'value');
  if (db.prepare('SELECT 1 FROM dropdown_values WHERE list_id = ? AND value = ?').get(l.id, value)) return bad(res, `${value} is already in ${l.name}.`, 400, 'value');
  const sort = (db.prepare('SELECT MAX(sort) m FROM dropdown_values WHERE list_id = ?').get(l.id).m || 0) + 1;
  const id = db.prepare("INSERT INTO dropdown_values(list_id, value, sort, kind, created_by) VALUES (?,?,?,'custom',?)").run(l.id, value, sort, actor()).lastInsertRowid;
  audit('added', 'dropdown value', l.name, value);
  res.json({ id });
});

router.post('/lists/values/:id/move', onlyAdmin, (req, res) => {
  const v = db.prepare('SELECT * FROM dropdown_values WHERE id = ?').get(req.params.id);
  if (!v) return bad(res, 'That value is not in the list any more.', 404);
  const up = req.body?.dir === 'up';
  if (!up && req.body?.dir !== 'down') return bad(res, 'Say whether to move it up or down.');
  const all = listValues.all(v.list_id);
  const i = all.findIndex((x) => x.id === v.id);
  const j = up ? i - 1 : i + 1;
  if (j < 0 || j >= all.length) return res.json({ ok: true });
  [all[i], all[j]] = [all[j], all[i]];
  const setSort = db.prepare('UPDATE dropdown_values SET sort = ? WHERE id = ?');
  // renumber the whole list so ties from older data cannot make a move do nothing
  db.transaction(() => all.forEach((x, n) => setSort.run(n + 1, x.id)))();
  audit('reordered', 'dropdown value', v.value, up ? 'moved up' : 'moved down');
  res.json({ ok: true });
});

router.post('/lists/values/:id/status', onlyAdmin, (req, res) => {
  const v = db.prepare('SELECT * FROM dropdown_values WHERE id = ?').get(req.params.id);
  if (!v) return bad(res, 'That value is not in the list any more.', 404);
  const active = req.body?.active ? 1 : 0;
  db.prepare('UPDATE dropdown_values SET active = ? WHERE id = ?').run(active, v.id);
  audit(active ? 'reactivated' : 'deactivated', 'dropdown value', v.value, '');
  res.json({ ok: true });
});

// ---------------------------------------------------------------- roles and permissions
function grantsFor(role) {
  if (role === 'Admin') return [...PERM_KEYS];
  return db.prepare('SELECT permission FROM role_permissions WHERE role = ? AND allowed = 1').all(role).map((r) => r.permission).filter((p) => PERM_KEYS.includes(p));
}

router.get('/permissions', (req, res) => {
  res.json({
    roles: ROLES,
    permissions: PERMISSIONS.map(([key, label]) => ({ key, label })),
    grants: Object.fromEntries(ROLES.map((r) => [r, grantsFor(r)])),
  });
});

router.get('/permissions/me', (req, res) => {
  res.json({ role: req.user.role, permissions: grantsFor(req.user.role) });
});

router.put('/permissions', onlyAdmin, (req, res) => {
  const g = req.body?.grants;
  if (!g || typeof g !== 'object') return bad(res, 'Nothing to save. Tick or untick a box first.');
  const set = db.prepare(`INSERT INTO role_permissions(role, permission, allowed, updated_by, updated_at) VALUES (?,?,?,?,datetime('now','localtime'))
    ON CONFLICT(role, permission) DO UPDATE SET allowed = excluded.allowed, updated_by = excluded.updated_by, updated_at = excluded.updated_at`);
  const changed = [];
  db.transaction(() => {
    for (const role of ROLES.filter((r) => r !== 'Admin')) {
      if (!Array.isArray(g[role])) continue;
      const before = grantsFor(role);
      for (const p of PERM_KEYS) set.run(role, p, g[role].includes(p) ? 1 : 0, actor());
      const after = grantsFor(role);
      if (before.join() !== after.join()) changed.push(role);
    }
  })();
  if (changed.length) audit('updated', 'permissions', changed.join(', '), '');
  res.json({ ok: true, changed });
});

// ---------------------------------------------------------------- feature flags
const allFlags = () => db.prepare('SELECT key, description, enabled, updated_by, updated_at FROM feature_flags ORDER BY key').all();

router.get('/feature-flags', (req, res) => res.json(allFlags()));

router.put('/feature-flags', onlyAdmin, (req, res) => {
  const f = req.body?.flags;
  if (!f || typeof f !== 'object') return bad(res, 'Nothing to save. Switch a flag first.');
  const cur = Object.fromEntries(allFlags().map((x) => [x.key, x.enabled]));
  const unknown = Object.keys(f).find((k) => !(k in cur));
  if (unknown) return bad(res, `There is no flag called ${unknown}.`);
  const set = db.prepare("UPDATE feature_flags SET enabled = ?, updated_by = ?, updated_at = datetime('now','localtime') WHERE key = ?");
  const changed = [];
  db.transaction(() => {
    for (const [k, on] of Object.entries(f)) {
      const v = on ? 1 : 0;
      if (cur[k] === v) continue;
      set.run(v, actor(), k);
      changed.push(`${k} ${v ? 'on' : 'off'}`);
    }
  })();
  if (changed.length) audit('updated', 'feature flags', changed.length === 1 ? changed[0].split(' ')[0] : `${changed.length} flags`, changed.join(', '));
  res.json({ ok: true, changed });
});

// ---------------------------------------------------------------- notifications
function prefs() {
  const m = Object.fromEntries(db.prepare('SELECT key, enabled FROM notification_prefs').all().map((r) => [r.key, Boolean(r.enabled)]));
  return {
    email: Boolean(m.email),
    groups: EVENTS.map(([module, list]) => ({ module, events: list.map(([key, label]) => ({ key, label, enabled: m[key] ?? true })) })),
  };
}

router.get('/notification-settings', (req, res) => res.json(prefs()));

router.put('/notification-settings', onlyAdmin, (req, res) => {
  const b = req.body || {};
  if (typeof b.email !== 'boolean' || !b.events || typeof b.events !== 'object') return bad(res, 'Send the email switch and the event list together.');
  const set = db.prepare(`INSERT INTO notification_prefs(key, enabled, updated_by, updated_at) VALUES (?,?,?,datetime('now','localtime'))
    ON CONFLICT(key) DO UPDATE SET enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = excluded.updated_at`);
  db.transaction(() => {
    set.run('email', b.email ? 1 : 0, actor());
    for (const k of EVENT_KEYS) if (k in b.events) set.run(k, b.events[k] ? 1 : 0, actor());
  })();
  audit('updated', 'notifications', 'email', b.email ? 'switched on' : 'switched off');
  res.json(prefs());
});

// ---------------------------------------------------------------- error log
router.post('/errors', (req, res) => {
  const b = req.body || {};
  const message = clean(b.message, 1000);
  if (!message) return bad(res, 'Send the error message.', 400, 'message');
  // the same error firing in a loop should leave one row, not thousands
  const recent = db.prepare("SELECT id FROM app_errors WHERE message = ? AND at >= datetime('now','localtime','-60 seconds') LIMIT 1").get(message);
  if (recent) return res.json({ id: recent.id, repeated: true });
  const id = db.prepare('INSERT INTO app_errors(user, path, message, stack) VALUES (?,?,?,?)')
    .run(actor(), clean(b.path, 300), message, clean(b.stack, 8000)).lastInsertRowid;
  res.json({ id });
});

router.get('/errors', (req, res) => {
  if (!isAdmin(req)) return bad(res, 'Only an admin can see the error log.', 403);
  const st = ['open', 'resolved'].includes(req.query.status) ? req.query.status : null;
  const rows = st
    ? db.prepare('SELECT * FROM app_errors WHERE status = ? ORDER BY id DESC LIMIT 500').all(st)
    : db.prepare('SELECT * FROM app_errors ORDER BY id DESC LIMIT 500').all();
  const counts = Object.fromEntries(db.prepare('SELECT status, COUNT(*) n FROM app_errors GROUP BY status').all().map((r) => [r.status, r.n]));
  res.json({ rows, counts: { open: counts.open || 0, resolved: counts.resolved || 0 } });
});

router.post('/errors/:id/resolve', onlyAdmin, (req, res) => {
  const e = db.prepare('SELECT * FROM app_errors WHERE id = ?').get(req.params.id);
  if (!e) return bad(res, 'That error is not in the log any more.', 404);
  if (e.status === 'resolved') return res.json({ ok: true });
  db.prepare("UPDATE app_errors SET status = 'resolved', resolved_by = ?, resolved_at = datetime('now','localtime') WHERE id = ?").run(actor(), e.id);
  audit('resolved', 'error', e.id, e.message.slice(0, 120));
  res.json({ ok: true });
});
