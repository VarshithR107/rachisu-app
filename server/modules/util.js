// Small helpers shared by the feature modules.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { APP_ROOT } from '../db.js';

export const UPLOAD_DIR = path.join(APP_ROOT, 'data', 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

export const bad = (res, msg, code = 400, field) => res.status(code).json({ error: msg, ...(field ? { field } : {}) });
export const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
export const pid = (req) => { const v = parseInt(req.query.project, 10); return Number.isFinite(v) ? v : null; };
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const roleOf = (req) => req.user?.role || '';
export const isAdmin = (req) => roleOf(req) === 'Admin';

const MIME = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp',
  'audio/webm': '.webm', 'audio/ogg': '.ogg', 'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'audio/x-m4a': '.m4a', 'text/csv': '.csv', 'application/json': '.json' };
export const MAX_UPLOAD = 20 * 1024 * 1024;

/**
 * Saves a file sent from the browser as a data URL ("data:<mime>;base64,...") under data/uploads/<folder>/.
 * Returns { path, name, mime, size } where path is relative to data/uploads and is served at /files/<path>.
 */
export function saveDataUrl(dataUrl, originalName, folder) {
  const m = /^data:([\w.+/-]+);base64,(.+)$/s.exec(String(dataUrl || ''));
  if (!m) throw Object.assign(new Error('The file did not arrive. Pick it again.'), { status: 400 });
  const mime = m[1];
  const ext = MIME[mime];
  if (!ext) throw Object.assign(new Error('Only PDF, JPG, PNG, WEBP, audio, CSV or JSON files can be uploaded.'), { status: 400 });
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > MAX_UPLOAD) throw Object.assign(new Error('That file is over 20 MB.'), { status: 400 });
  const safeFolder = String(folder || 'misc').replace(/[^a-z0-9_-]/gi, '');
  const dir = path.join(UPLOAD_DIR, safeFolder);
  fs.mkdirSync(dir, { recursive: true });
  const file = `${Date.now()}-${crypto.randomBytes(5).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(dir, file), buf);
  return { path: `${safeFolder}/${file}`, name: String(originalName || file).slice(0, 200), mime, size: buf.length };
}

export function removeUpload(rel) {
  if (!rel) return;
  const full = path.resolve(UPLOAD_DIR, rel);
  if (full.startsWith(UPLOAD_DIR) && fs.existsSync(full)) fs.unlinkSync(full);
}
