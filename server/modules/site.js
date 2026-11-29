// Site screens: broadcast site notes with per-person acknowledgement, the site photo log,
// and the quick-capture queue of bill photos waiting to become expenses.
import express from 'express';
import { db, audit, actor, nextRef } from '../db.js';
import { bad, pid, isAdmin, saveDataUrl, removeUpload } from './util.js';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS site_note_acks(
  note_id INTEGER NOT NULL REFERENCES site_notes(id) ON DELETE CASCADE, user_id INTEGER NOT NULL,
  username TEXT, at TEXT DEFAULT (datetime('now','localtime')), PRIMARY KEY(note_id, user_id));

CREATE TABLE IF NOT EXISTS site_note_files(
  id INTEGER PRIMARY KEY, note_id INTEGER NOT NULL REFERENCES site_notes(id) ON DELETE CASCADE,
  kind TEXT DEFAULT 'file', path TEXT, name TEXT, mime TEXT, size INTEGER,
  created_by TEXT, created_at TEXT DEFAULT (datetime('now','localtime')));

CREATE TABLE IF NOT EXISTS site_photos(
  id INTEGER PRIMARY KEY, project_id INTEGER REFERENCES projects(id), path TEXT, name TEXT, mime TEXT, size INTEGER,
  caption TEXT, lat REAL, lng REAL, accuracy REAL, from_capture TEXT,
  created_by TEXT, created_at TEXT DEFAULT (datetime('now','localtime')));
CREATE INDEX IF NOT EXISTS site_photos_at ON site_photos(created_at);

-- status: queued, processed (became an expense), moved (not a bill, now in photos), discarded
CREATE TABLE IF NOT EXISTS captures(
  id INTEGER PRIMARY KEY, ref TEXT UNIQUE, project_id INTEGER REFERENCES projects(id), note TEXT,
  status TEXT DEFAULT 'queued', expense_id INTEGER, expense_ref TEXT, done_by TEXT, done_at TEXT,
  created_by TEXT, created_at TEXT DEFAULT (datetime('now','localtime')));

CREATE TABLE IF NOT EXISTS capture_files(
  id INTEGER PRIMARY KEY, capture_id INTEGER NOT NULL REFERENCES captures(id) ON DELETE CASCADE,
  kind TEXT DEFAULT 'file', path TEXT, name TEXT, mime TEXT, size INTEGER,
  created_by TEXT, created_at TEXT DEFAULT (datetime('now','localtime')));
`;

// notes posted before refs existed (or through the older /api/notes route) get one in id order
function fillNoteRefs() {
  const missing = db.prepare('SELECT id, created_at FROM site_notes WHERE ref IS NULL ORDER BY id').all();
  const set = db.prepare('UPDATE site_notes SET ref = ? WHERE id = ?');
  for (const n of missing) {
    const year = Number(String(n.created_at || '').slice(0, 4)) || new Date().getFullYear();
    set.run(nextRef('site_notes', 'ref', 'SN', year), n.id);
  }
}

export function upgrade(database) {
  const cols = new Set(database.prepare('PRAGMA table_info(site_notes)').all().map((c) => c.name));
  if (!cols.has('ref')) database.exec('ALTER TABLE site_notes ADD COLUMN ref TEXT');
  fillNoteRefs();
}

export const router = express.Router();

const IMAGE = /^image\/(jpeg|png|webp)$/;
const MAX_FILES = 12;

/** Project id from a request body: null for general, or an error message. */
function projectOf(v) {
  if (v === undefined || v === null || v === '') return { id: null };
  const id = Number(v);
  if (!db.prepare('SELECT 1 FROM projects WHERE id = ?').get(id)) return { error: 'That project does not exist. Pick it again.' };
  return { id };
}

// MediaRecorder labels audio "audio/webm;codecs=opus"; the upload helper wants the bare type
const tidyDataUrl = (d) => String(d || '').replace(/^data:([\w.+/-]+);[^,]*?;base64,/, 'data:$1;base64,');

/** Saves every file in the list, or none: a failure part-way removes what was already written. */
function saveAll(list, folder) {
  const saved = [];
  try {
    for (const f of list) {
      const s = saveDataUrl(tidyDataUrl(f.data), f.name, folder);
      saved.push({ ...s, kind: f.kind || 'file' });
    }
  } catch (e) {
    for (const s of saved) removeUpload(s.path);
    throw e;
  }
  return saved;
}

/** Collects attached files and an optional voice note from a request body. */
function filesFrom(b) {
  const files = (Array.isArray(b.files) ? b.files : []).filter((f) => f && f.data).map((f) => ({ name: f.name, data: f.data, kind: 'file' }));
  if (b.voice?.data) files.push({ name: b.voice.name || 'Voice note', data: b.voice.data, kind: 'voice' });
  return files;
}

const sendError = (res, e) => bad(res, e.message, e.status || 500);

// ---------------------------------------------------------------- site notes
// prepared on use: this file is imported before its tables are created
const NOTE_FILES = { all: (id) => db.prepare('SELECT id, kind, path, name, mime, size FROM site_note_files WHERE note_id = ? ORDER BY id').all(id) };
const NOTE_ACKS = { all: (id) => db.prepare(`SELECT a.user_id, a.username, a.at, COALESCE(u.name, a.username) name
  FROM site_note_acks a LEFT JOIN users u ON u.id = a.user_id WHERE a.note_id = ? ORDER BY a.at`).all(id) };

router.get('/site-notes', (req, res) => {
  fillNoteRefs();
  const p = pid(req);
  const notes = db.prepare(`SELECT n.id, n.ref, n.project_id, n.body, n.created_by, n.created_at, n.acknowledged_at,
      p.code, p.name project_name, COALESCE(u.name, n.created_by) author
    FROM site_notes n LEFT JOIN projects p ON p.id = n.project_id LEFT JOIN users u ON u.username = n.created_by
    WHERE (? IS NULL OR n.project_id = ? OR n.project_id IS NULL) ORDER BY n.created_at DESC, n.id DESC`).all(p, p);
  for (const n of notes) {
    n.files = NOTE_FILES.all(n.id);
    n.acks = NOTE_ACKS.all(n.id);
    n.acked_by_me = n.acks.some((a) => a.user_id === req.user.id);
  }
  const people = db.prepare("SELECT id, name, username FROM users WHERE active = 1 AND COALESCE(status, 'active') = 'active' ORDER BY name").all();
  res.json({ notes, people, me: req.user.id });
});

router.post('/site-notes', (req, res) => {
  const b = req.body || {};
  const body = String(b.body || '').trim();
  const files = filesFrom(b);
  if (!body && !files.length) return bad(res, 'Write the note, or attach a photo or voice note.', 400, 'body');
  if (body.length > 5000) return bad(res, 'Keep the note under 5,000 characters.', 400, 'body');
  if (files.length > MAX_FILES) return bad(res, `Attach at most ${MAX_FILES} files to one note.`);
  const proj = projectOf(b.project_id);
  if (proj.error) return bad(res, proj.error, 400, 'project_id');
  let saved;
  try { saved = saveAll(files, 'notes'); } catch (e) { return sendError(res, e); }
  const ref = nextRef('site_notes', 'ref', 'SN');
  const who = actor();
  const addFile = db.prepare('INSERT INTO site_note_files(note_id, kind, path, name, mime, size, created_by) VALUES (?,?,?,?,?,?,?)');
  const id = db.transaction(() => {
    const r = db.prepare('INSERT INTO site_notes(ref, project_id, body, created_by) VALUES (?,?,?,?)').run(ref, proj.id, body, who);
    for (const f of saved) addFile.run(r.lastInsertRowid, f.kind, f.path, f.name, f.mime, f.size, who);
    return r.lastInsertRowid;
  })();
  audit('posted', 'site note', ref, `${saved.length} attachments`);
  res.json({ id, ref });
});

router.post('/site-notes/:id/ack', (req, res) => {
  const n = db.prepare('SELECT id, ref FROM site_notes WHERE id = ?').get(req.params.id);
  if (!n) return bad(res, 'That note no longer exists.', 404);
  const r = db.prepare('INSERT OR IGNORE INTO site_note_acks(note_id, user_id, username) VALUES (?,?,?)').run(n.id, req.user.id, actor());
  // the older single "seen" stamp still drives the sidebar count, so the first acknowledgement sets it
  db.prepare("UPDATE site_notes SET acknowledged_at = datetime('now','localtime') WHERE id = ? AND acknowledged_at IS NULL").run(n.id);
  if (r.changes) audit('acknowledged', 'site note', n.ref);
  res.json({ ok: true, acks: db.prepare('SELECT COUNT(*) c FROM site_note_acks WHERE note_id = ?').get(n.id).c });
});

// ---------------------------------------------------------------- photos
router.get('/photos', (req, res) => {
  const p = pid(req);
  const photos = db.prepare(`SELECT ph.id, ph.project_id, ph.path, ph.name, ph.mime, ph.caption, ph.lat, ph.lng, ph.accuracy,
      ph.from_capture, ph.created_by, ph.created_at, p.code, COALESCE(u.name, ph.created_by) uploader
    FROM site_photos ph LEFT JOIN projects p ON p.id = ph.project_id LEFT JOIN users u ON u.username = ph.created_by
    WHERE (? IS NULL OR ph.project_id = ?) ORDER BY ph.created_at DESC, ph.id DESC`).all(p, p);
  res.json({ photos, can_delete_all: isAdmin(req), me: req.user.username });
});

router.post('/photos', (req, res) => {
  const b = req.body || {};
  const files = (Array.isArray(b.files) ? b.files : []).filter((f) => f && f.data);
  if (!files.length) return bad(res, 'Choose at least one photo.', 400, 'files');
  if (files.length > MAX_FILES) return bad(res, `Upload at most ${MAX_FILES} photos at a time.`);
  for (const f of files) {
    if (!/^data:image\/(jpeg|png|webp)[;,]/.test(String(f.data))) return bad(res, `${f.name || 'One file'} is not a JPG, PNG or WEBP photo.`, 400, 'files');
  }
  const proj = projectOf(b.project_id);
  if (proj.error) return bad(res, proj.error, 400, 'project_id');
  const lat = b.lat == null || b.lat === '' ? null : Number(b.lat);
  const lng = b.lng == null || b.lng === '' ? null : Number(b.lng);
  const hasLoc = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const caption = String(b.caption || '').trim().slice(0, 500);
  let saved;
  try { saved = saveAll(files, 'photos'); } catch (e) { return sendError(res, e); }
  const who = actor();
  const add = db.prepare('INSERT INTO site_photos(project_id, path, name, mime, size, caption, lat, lng, accuracy, created_by) VALUES (?,?,?,?,?,?,?,?,?,?)');
  db.transaction(() => {
    for (const f of saved) add.run(proj.id, f.path, f.name, f.mime, f.size, caption, hasLoc ? lat : null, hasLoc ? lng : null, hasLoc ? Number(b.accuracy) || null : null, who);
  })();
  audit('uploaded', 'photo', '', `${saved.length} photos${hasLoc ? ', with location' : ''}`);
  res.json({ added: saved.length });
});

// a photo that turns out to be a bill goes to the quick-capture queue, file and all
router.post('/photos/:id/bill', (req, res) => {
  const ph = db.prepare('SELECT * FROM site_photos WHERE id = ?').get(req.params.id);
  if (!ph) return bad(res, 'That photo no longer exists.', 404);
  const ref = nextRef('captures', 'ref', 'CAP');
  const who = actor();
  db.transaction(() => {
    const r = db.prepare('INSERT INTO captures(ref, project_id, note, created_by) VALUES (?,?,?,?)').run(ref, ph.project_id, ph.caption || '', who);
    db.prepare('INSERT INTO capture_files(capture_id, kind, path, name, mime, size, created_by) VALUES (?,?,?,?,?,?,?)')
      .run(r.lastInsertRowid, 'file', ph.path, ph.name, ph.mime, ph.size, who);
    db.prepare('DELETE FROM site_photos WHERE id = ?').run(ph.id);
  })();
  audit('moved to capture', 'photo', ref, `photo ${ph.id}`);
  res.json({ ref });
});

router.delete('/photos/:id', (req, res) => {
  const ph = db.prepare('SELECT * FROM site_photos WHERE id = ?').get(req.params.id);
  if (!ph) return bad(res, 'That photo no longer exists.', 404);
  if (!isAdmin(req) && ph.created_by !== req.user.username) return bad(res, 'Only the person who uploaded a photo, or an admin, can delete it.', 403);
  db.prepare('DELETE FROM site_photos WHERE id = ?').run(ph.id);
  removeUpload(ph.path);
  audit('deleted', 'photo', String(ph.id), ph.caption || ph.name || '');
  res.json({ ok: true });
});

// ---------------------------------------------------------------- quick capture
const CAPTURE_FILES = { all: (id) => db.prepare('SELECT id, kind, path, name, mime, size FROM capture_files WHERE capture_id = ? ORDER BY id').all(id) };

router.get('/captures', (req, res) => {
  const p = pid(req);
  const rows = db.prepare(`SELECT c.*, p.code, COALESCE(u.name, c.created_by) who
    FROM captures c LEFT JOIN projects p ON p.id = c.project_id LEFT JOIN users u ON u.username = c.created_by
    WHERE (? IS NULL OR c.project_id = ? OR c.project_id IS NULL) ORDER BY c.created_at DESC, c.id DESC`).all(p, p);
  for (const c of rows) c.files = CAPTURE_FILES.all(c.id);
  res.json({ queue: rows.filter((c) => c.status === 'queued'), history: rows.filter((c) => c.status !== 'queued').slice(0, 200) });
});

router.post('/captures', (req, res) => {
  const b = req.body || {};
  const files = filesFrom(b);
  const note = String(b.note || '').trim().slice(0, 2000);
  if (!files.some((f) => f.kind === 'file')) return bad(res, 'Add a photo or PDF of the bill.', 400, 'files');
  if (files.length > MAX_FILES) return bad(res, `Add at most ${MAX_FILES} files to one capture.`);
  const proj = projectOf(b.project_id);
  if (proj.error) return bad(res, proj.error, 400, 'project_id');
  let saved;
  try { saved = saveAll(files, 'captures'); } catch (e) { return sendError(res, e); }
  const ref = nextRef('captures', 'ref', 'CAP');
  const who = actor();
  const addFile = db.prepare('INSERT INTO capture_files(capture_id, kind, path, name, mime, size, created_by) VALUES (?,?,?,?,?,?,?)');
  db.transaction(() => {
    const r = db.prepare('INSERT INTO captures(ref, project_id, note, created_by) VALUES (?,?,?,?)').run(ref, proj.id, note, who);
    for (const f of saved) addFile.run(r.lastInsertRowid, f.kind, f.path, f.name, f.mime, f.size, who);
  })();
  audit('captured', 'bill capture', ref, `${saved.length} files`);
  res.json({ ref });
});

const queued = (id) => db.prepare("SELECT * FROM captures WHERE id = ? AND status = 'queued'").get(id);

// the expense itself is entered through /api/expenses; this links it and takes the capture off the queue
router.post('/captures/:id/processed', (req, res) => {
  const c = queued(req.params.id);
  if (!c) return bad(res, 'That capture is no longer in the queue.', 404);
  const e = db.prepare('SELECT id, entry_id FROM expenses WHERE entry_id = ?').get(String(req.body?.entry_id || ''));
  if (!e) return bad(res, 'That expense entry was not found.', 400, 'entry_id');
  db.prepare("UPDATE captures SET status = 'processed', expense_id = ?, expense_ref = ?, done_by = ?, done_at = datetime('now','localtime') WHERE id = ?")
    .run(e.id, e.entry_id, actor(), c.id);
  audit('converted to expense', 'bill capture', c.ref, e.entry_id);
  res.json({ ok: true });
});

router.post('/captures/:id/photos', (req, res) => {
  const c = queued(req.params.id);
  if (!c) return bad(res, 'That capture is no longer in the queue.', 404);
  const images = CAPTURE_FILES.all(c.id).filter((f) => IMAGE.test(f.mime || ''));
  if (!images.length) return bad(res, 'This capture has no photos to move. Discard it instead.');
  const who = actor();
  db.transaction(() => {
    const add = db.prepare('INSERT INTO site_photos(project_id, path, name, mime, size, caption, from_capture, created_by) VALUES (?,?,?,?,?,?,?,?)');
    for (const f of images) {
      add.run(c.project_id, f.path, f.name, f.mime, f.size, c.note || '', c.ref, c.created_by || who);
      db.prepare('DELETE FROM capture_files WHERE id = ?').run(f.id);
    }
    db.prepare("UPDATE captures SET status = 'moved', done_by = ?, done_at = datetime('now','localtime') WHERE id = ?").run(who, c.id);
  })();
  audit('moved to photos', 'bill capture', c.ref, `${images.length} photos`);
  res.json({ moved: images.length });
});

router.post('/captures/:id/discard', (req, res) => {
  const c = queued(req.params.id);
  if (!c) return bad(res, 'That capture is no longer in the queue.', 404);
  const files = CAPTURE_FILES.all(c.id);
  db.transaction(() => {
    db.prepare('DELETE FROM capture_files WHERE capture_id = ?').run(c.id);
    db.prepare("UPDATE captures SET status = 'discarded', done_by = ?, done_at = datetime('now','localtime') WHERE id = ?").run(actor(), c.id);
  })();
  for (const f of files) removeUpload(f.path);
  audit('discarded', 'bill capture', c.ref, `${files.length} files removed`);
  res.json({ ok: true });
});
