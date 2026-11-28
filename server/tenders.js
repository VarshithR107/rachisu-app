// Tender intelligence: a read-only window onto what the CPWD pipeline already
// produced (cpwd_documents.db, cpwd_tenders.db, salient.json, the rendered
// dossiers), plus the older live tracker database. Nothing here writes to
// those files.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { db, docsDb, tendersDb, liveDb, CPWD_OUT, TRACK_ROOT, audit } from './db.js';

export const router = express.Router();

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(path.join(CPWD_OUT, file), 'utf8')); } catch { return fallback; }
};
const salient = readJson('salient.json', {});
const drawings = readJson('drawings_final.json', {});

// rendered drawing sheets on disk, grouped by tender id
const sheetsByTender = {};
try {
  for (const f of fs.readdirSync(path.join(CPWD_OUT, 'dossiers', 'sheets'))) {
    const m = /^(\d+)_(\d+)\.jpg$/.exec(f);
    if (m) (sheetsByTender[m[1]] ||= []).push(m[2]);
  }
  for (const k of Object.keys(sheetsByTender)) sheetsByTender[k].sort();
} catch { /* dossiers not built on this machine */ }

const LIST_FIELDS = ['period_of_completion', 'earnest_money_num', 'rate_type', 'work_category', 'bid_system', 'invited_by_office'];

function loadBand() {
  if (!docsDb) return [];
  const rows = docsDb.prepare(`
    SELECT d.tender_id, d.nit, d.name_of_work, d.est_cost, d.closing, d.bid_type, d.tender_type, d.doc_count,
           c.n_fields, c.mean_score, c.n_low, p.n_pages
    FROM tender_detail d
    LEFT JOIN tender_confidence c ON c.tender_id = d.tender_id
    LEFT JOIN progress p ON p.tender_id = d.tender_id`).all();
  const byId = new Map(rows.map((r) => [r.tender_id, r]));
  const marks = LIST_FIELDS.map(() => '?').join(',');
  for (const f of docsDb.prepare(`SELECT tender_id, field, value FROM tender_fields WHERE field IN (${marks})`).all(...LIST_FIELDS)) {
    const r = byId.get(f.tender_id);
    if (r) r[f.field] = f.value;
  }
  if (tendersDb) {
    // the portal's own row: office and current status. The awarded list
    // carries the later status, so it wins when both exist.
    const q = tendersDb.prepare('SELECT list_type, office, status, emd, opening FROM tenders WHERE tender_id = ?');
    for (const r of rows) {
      const hits = q.all(r.tender_id);
      const best = hits.find((h) => h.list_type === 'awarded') || hits[0];
      if (best) { r.office = best.office; r.status = best.status; r.portal_emd = best.emd; r.opening = best.opening; }
    }
  }
  for (const r of rows) {
    r.n_clauses = (salient[r.tender_id] || []).length;
    r.n_sheets = (sheetsByTender[r.tender_id] || []).length;
    // closing is "dd/mm/yyyy hh:mm" on the portal
    const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(r.closing || '');
    r.closing_iso = m ? `${m[3]}-${m[2]}-${m[1]}` : null;
    r.search = `${r.tender_id} ${r.nit || ''} ${r.name_of_work || ''} ${r.office || ''}`.toLowerCase();
  }
  return rows;
}
const band = loadBand();

function statusGroup(s = '') {
  if (/cancel/i.test(s)) return 'cancelled';
  if (/LOA/i.test(s)) return 'awarded';
  if (/evaluation/i.test(s)) return 'evaluation';
  return 'other';
}

router.get('/summary', (req, res) => {
  const by = { evaluation: 0, awarded: 0, cancelled: 0, other: 0 };
  let value = 0;
  for (const t of band) { by[statusGroup(t.status)] += 1; value += t.est_cost || 0; }
  const docs = docsDb ? docsDb.prepare('SELECT COUNT(*) docs, SUM(n_pages) pages FROM documents').get() : { docs: 0, pages: 0 };
  const fields = docsDb ? docsDb.prepare('SELECT COUNT(*) c FROM tender_fields').get().c : 0;
  res.json({
    available: Boolean(docsDb), tenders: band.length, value, by,
    documents: docs.docs, pages: docs.pages, fields,
    with_drawings: Object.keys(sheetsByTender).length,
    live: liveDb ? liveDb.prepare('SELECT bucket, COUNT(*) c FROM tenders GROUP BY bucket').all() : [],
  });
});

router.get('/', (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const status = String(req.query.status || 'all');
  const minCr = Number(req.query.min || 0);
  const maxCr = Number(req.query.max || 0);
  const sort = String(req.query.sort || 'closing');
  const dir = req.query.dir === 'asc' ? 1 : -1;
  const offset = Math.max(0, parseInt(req.query.offset || '0', 10));
  const limit = Math.min(200, parseInt(req.query.limit || '50', 10));
  const terms = q.split(/\s+/).filter(Boolean);
  let rows = band.filter((t) =>
    terms.every((w) => t.search.includes(w)) &&
    (status === 'all' || statusGroup(t.status) === status) &&
    (!minCr || t.est_cost >= minCr * 1e7) && (!maxCr || t.est_cost <= maxCr * 1e7) &&
    (req.query.drawings !== '1' || t.n_sheets > 0));
  const key = { closing: 'closing_iso', cost: 'est_cost', confidence: 'mean_score', pages: 'n_pages' }[sort] || 'closing_iso';
  rows = rows.slice().sort((a, b) => {
    const x = a[key], y = b[key];
    if (x == null) return 1;
    if (y == null) return -1;
    return (x > y ? 1 : x < y ? -1 : 0) * dir;
  });
  const linked = Object.fromEntries(db.prepare('SELECT tender_id, code FROM projects WHERE tender_id IS NOT NULL').all().map((p) => [p.tender_id, p.code]));
  res.json({
    total: rows.length,
    rows: rows.slice(offset, offset + limit).map(({ search, ...t }) => ({ ...t, group: statusGroup(t.status), project_code: linked[t.tender_id] || null })),
  });
});

// Full-text search over every page of every tender document.
router.get('/search', (req, res) => {
  if (!docsDb) return res.json({ rows: [], total: 0 });
  const raw = String(req.query.q || '').trim();
  if (raw.length < 3) return res.json({ rows: [], total: 0 });
  // Quote each word so punctuation in the query can never be read as FTS syntax.
  const words = raw.replace(/["']/g, ' ').split(/\s+/).filter(Boolean).slice(0, 8);
  const match = req.query.any === '1' ? words.map((w) => `"${w}"`).join(' OR ') : `"${words.join(' ')}"`;
  try {
    const rows = docsDb.prepare(`
      SELECT tender_id, doc_uid, page_no, file_name,
             snippet(page_fts, 0, '[[', ']]', ' … ', 28) AS snip
      FROM page_fts WHERE page_fts MATCH ? ORDER BY rank LIMIT 60`).all(match);
    const names = new Map(band.map((t) => [t.tender_id, t]));
    res.json({
      total: rows.length,
      rows: rows.map((r) => ({ ...r, name_of_work: names.get(r.tender_id)?.name_of_work, est_cost: names.get(r.tender_id)?.est_cost })),
    });
  } catch (e) {
    res.status(400).json({ error: `That search could not be run: ${e.message}` });
  }
});

// ---- the older live tracker (ongoing / opened / completed) ----------------
const refresh = { running: false, startedAt: null, exitCode: null, log: [] };

router.get('/live', (req, res) => {
  if (!liveDb) return res.json({ available: false, rows: [], total: 0, counts: {} });
  const bucket = String(req.query.bucket || 'all');
  const q = String(req.query.q || '').trim();
  const where = [];
  const params = {};
  if (bucket !== 'all') { where.push('bucket = @bucket'); params.bucket = bucket; }
  if (q) { where.push('(name_of_work LIKE @q OR office LIKE @q OR nit_no LIKE @q OR tender_id LIKE @q)'); params.q = `%${q}%`; }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const counts = Object.fromEntries(liveDb.prepare('SELECT bucket, COUNT(*) c FROM tenders GROUP BY bucket').all().map((r) => [r.bucket, r.c]));
  const total = liveDb.prepare(`SELECT COUNT(*) c FROM tenders ${w}`).get(params).c;
  const rows = liveDb.prepare(`SELECT tender_id, nit_no, name_of_work, office, est_cost_num, emd_num, bid_close_raw, bid_close_ts, status, bucket, last_seen
    FROM tenders ${w} ORDER BY bid_close_ts IS NULL, bid_close_ts DESC LIMIT 150`).all(params);
  const lastRun = liveDb.prepare('SELECT * FROM scrape_runs ORDER BY id DESC LIMIT 1').get();
  res.json({ available: true, counts, total, rows, lastRun, refresh: { running: refresh.running, exitCode: refresh.exitCode, tail: refresh.log.slice(-4).join('') } });
});

router.post('/live/refresh', (req, res) => {
  const script = path.join(TRACK_ROOT, 'cpwd-tender-tracker', 'scraper', 'scrape.js');
  if (!fs.existsSync(script)) return res.status(404).json({ error: 'The scraper is not installed next to this app.' });
  if (refresh.running) return res.status(409).json({ error: 'A refresh is already running.' });
  refresh.running = true; refresh.startedAt = new Date().toISOString(); refresh.log = []; refresh.exitCode = null;
  const child = spawn(process.execPath, [script], { cwd: path.dirname(path.dirname(script)), env: process.env });
  const cap = (d) => { refresh.log.push(d.toString()); if (refresh.log.length > 200) refresh.log.shift(); };
  child.stdout.on('data', cap); child.stderr.on('data', cap);
  child.on('error', (e) => { cap(String(e)); refresh.running = false; refresh.exitCode = -1; });
  child.on('close', (code) => { refresh.running = false; refresh.exitCode = code; });
  audit('started', 'tender refresh', 'portal', 'Live list re-scrape started');
  res.json({ started: true });
});

// ---- one tender ------------------------------------------------------------
export function tenderDetail(id) {
  const base = band.find((t) => t.tender_id === id);
  if (!base || !docsDb) return null;
  const { search, ...t } = base;
  const fields = docsDb.prepare(`
    SELECT f.field, f.value, f.page_no, f.source, f.score, f.conf_band, d.file_name
    FROM tender_fields f LEFT JOIN documents d ON d.doc_uid = f.doc_uid
    WHERE f.tender_id = ? ORDER BY f.field`).all(id);
  const documents = docsDb.prepare(`SELECT doc_uid, file_name, description, size_bytes, n_pages, n_chars, n_ocr_pages, extract_ok
    FROM documents WHERE tender_id = ? ORDER BY n_pages DESC`).all(id);
  const sheets = (sheetsByTender[id] || []).map((n) => ({
    full: `/dossiers/sheets/${id}_${n}.jpg`, thumb: `/dossiers/sheets/${id}_${n}_t.jpg`,
  }));
  const drawingPages = (drawings[id] || []).length;
  const project = db.prepare('SELECT id, code, name FROM projects WHERE tender_id = ?').get(id) || null;
  const hasDossier = fs.existsSync(path.join(CPWD_OUT, 'dossiers', `${id}.html`));
  return {
    ...t, group: statusGroup(t.status), fields, documents, clauses: salient[id] || [], sheets, drawing_pages: drawingPages, project,
    dossier_url: hasDossier ? `/dossiers/${id}.html` : null,
  };
}

router.get('/:id', (req, res) => {
  const t = tenderDetail(String(req.params.id));
  if (!t) return res.status(404).json({ error: 'That tender is not in the 15 to 50 crore band this system holds.' });
  res.json(t);
});

// Open a project from a tender: the NIT facts become the project record.
router.post('/:id/project', (req, res) => {
  const t = tenderDetail(String(req.params.id));
  if (!t) return res.status(404).json({ error: 'Tender not found.' });
  if (t.project) return res.status(409).json({ error: `Project ${t.project.code} is already open for this tender.`, project: t.project });
  const f = Object.fromEntries(t.fields.map((x) => [x.field, x.value]));
  const code = String(req.body?.code || '').trim().toUpperCase();
  if (!/^[A-Z0-9-]{3,16}$/.test(code)) return res.status(400).json({ error: 'Give the project a short code, for example CUPK-002 (letters, digits and hyphens).' });
  if (db.prepare('SELECT 1 FROM projects WHERE code = ?').get(code)) return res.status(409).json({ error: `Code ${code} is already used.` });
  const quoted = Number(req.body?.quoted_value) || t.est_cost;
  const months = Math.round((Number(f.completion_days) || 0) / 30) || null;
  const start = req.body?.start_date || new Date().toISOString().slice(0, 10);
  let end = null;
  if (months) { const d = new Date(`${start}T12:00:00`); d.setMonth(d.getMonth() + months); end = d.toISOString().slice(0, 10); }
  const info = db.prepare(`INSERT INTO projects(code, name, client, executing_agency, location, state, status, tender_value, quoted_value,
      start_date, end_date, tender_id, nit_no, emd, period_months, funding, bid_submission, bid_opening, notes)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    code, t.name_of_work, req.body?.client || '', t.office || 'CPWD', req.body?.location || f.invited_by_office || '', req.body?.state || '',
    'active', t.est_cost, quoted, start, end, t.tender_id, t.nit, Number(f.earnest_money_num) || t.portal_emd || null, months,
    '', t.closing || '', t.opening || '', `Opened from tender ${t.tender_id}.`);
  audit('created', 'project', code, `Opened from tender ${t.tender_id}`);
  res.json({ id: info.lastInsertRowid, code });
});
