// Sign-in: email or mobile number plus a password.
//
// Passwords are hashed with scrypt (node:crypto, no extra package). A sign-in
// creates a random session token; only its SHA-256 is stored, in the sessions
// table, and the token itself travels in an httpOnly, SameSite=Lax cookie.
import crypto from 'node:crypto';
import express from 'express';
import { db, audit, requestContext } from './db.js';
import { createChallenge, checkCode, renewCode, deliver, LIFE_SECONDS, RESEND_SECONDS } from './otp.js';

const COOKIE = 'rs_session';
const DAY = 24 * 60 * 60 * 1000;
const REMEMBER_DAYS = 30;
const SHORT_HOURS = 12;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;

// ---------------------------------------------------------------- identifiers
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Indian mobile numbers in any common spelling (+91 98450 12345, 098450-12345) become 10 digits. */
export function normalPhone(s) {
  let d = String(s || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}
export const normalEmail = (s) => {
  const e = String(s || '').trim().toLowerCase();
  return EMAIL_RE.test(e) ? e : null;
};
/** Reads what someone typed in the sign-in box as an email or a mobile number. */
function parseIdentifier(raw) {
  const s = String(raw || '').trim();
  if (s.includes('@')) return { kind: 'email', value: normalEmail(s) };
  return { kind: 'phone', value: normalPhone(s) };
}

// ---------------------------------------------------------------- passwords
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(pw), salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${salt.toString('base64')}$${key.toString('base64')}`;
}
function checkPassword(pw, stored) {
  const [alg, n, salt, key] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !salt || !key) return false;
  const want = Buffer.from(key, 'base64');
  const got = crypto.scryptSync(String(pw), Buffer.from(salt, 'base64'), want.length, { ...SCRYPT, N: Number(n) });
  return crypto.timingSafeEqual(got, want);
}
// compared against when the account does not exist, so a wrong address takes as long as a wrong password
const DUMMY_HASH = hashPassword(crypto.randomBytes(12).toString('hex'));

export function passwordProblem(pw) {
  const s = String(pw || '');
  if (s.length < 8) return 'Use at least 8 characters for the password.';
  if (s.length > 200) return 'That password is too long.';
  if (!/[A-Za-z]/.test(s) || !/\d/.test(s)) return 'Use both letters and numbers in the password.';
  return null;
}

// ---------------------------------------------------------------- sessions
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

function readCookie(req) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
function setCookie(res, req, token, maxAgeMs) {
  const bits = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (maxAgeMs != null) bits.push(`Max-Age=${Math.floor(maxAgeMs / 1000)}`);
  if (req.secure) bits.push('Secure');
  res.setHeader('Set-Cookie', bits.join('; '));
}

function startSession(req, res, user, remember) {
  const token = crypto.randomBytes(32).toString('base64url');
  const life = remember ? REMEMBER_DAYS * DAY : SHORT_HOURS * 60 * 60 * 1000;
  const expires = new Date(Date.now() + life).toISOString();
  db.prepare('INSERT INTO sessions(token_hash, user_id, expires_at, user_agent, ip) VALUES (?,?,?,?,?)')
    .run(sha(token), user.id, expires, String(req.headers['user-agent'] || '').slice(0, 200), req.ip || '');
  db.prepare("UPDATE users SET last_login_at = datetime('now','localtime') WHERE id = ?").run(user.id);
  // a remembered sign-in survives closing the browser; otherwise the cookie dies with it
  setCookie(res, req, token, remember ? life : null);
}

function sessionUser(req) {
  const token = readCookie(req);
  if (!token) return null;
  const row = db.prepare(`SELECT s.id sid, s.expires_at, u.id, u.name, u.username, u.role, u.email, u.phone, u.active
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`).get(sha(token));
  if (!row) return null;
  if (!row.active || row.expires_at < new Date().toISOString()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(row.sid);
    return null;
  }
  return row;
}

export const publicUser = (u) => u && ({ id: u.id, name: u.name, username: u.username, role: u.role, email: u.email || '', phone: u.phone || '' });

// ---------------------------------------------------------------- throttling
const fails = new Map(); // key -> { n, until }
function lockedFor(key) {
  const f = fails.get(key);
  if (!f) return 0;
  if (f.until && f.until > Date.now()) return f.until - Date.now();
  if (f.until) fails.delete(key);
  return 0;
}
function noteFail(key) {
  const f = fails.get(key) || { n: 0, until: 0 };
  f.n += 1;
  if (f.n >= MAX_FAILS) { f.until = Date.now() + LOCK_MS; f.n = 0; }
  fails.set(key, f);
}

// ---------------------------------------------------------------- helpers for other routes
const needsSetup = () => !db.prepare("SELECT 1 FROM users WHERE password_hash IS NOT NULL AND password_hash <> '' AND active = 1 LIMIT 1").get();

/** A username for the audit trail, made from the person's name and kept unique. */
export function makeUsername(name, email) {
  const base = (String(email || '').split('@')[0] || String(name || ''))
    .toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '').slice(0, 24) || 'user';
  let u = base, i = 2;
  while (db.prepare('SELECT 1 FROM users WHERE username = ?').get(u)) u = `${base}${i++}`;
  return u;
}

/** Checks the contact details of a new or edited user. Returns an error message or the cleaned values. */
export function cleanContact(b, exceptId = 0) {
  const emailIn = String(b.email || '').trim(), phoneIn = String(b.phone || '').trim();
  const email = emailIn ? normalEmail(emailIn) : '';
  const phone = phoneIn ? normalPhone(phoneIn) : '';
  if (emailIn && !email) return { error: 'That email address does not look complete.' };
  if (phoneIn && !phone) return { error: 'Enter a 10-digit Indian mobile number, for example 98450 12345.' };
  if (!email && !phone) return { error: 'Enter an email address or a mobile number. The person signs in with it.' };
  if (email && db.prepare('SELECT 1 FROM users WHERE email = ? AND id <> ?').get(email, exceptId)) return { error: 'Another user already signs in with that email.' };
  if (phone && db.prepare('SELECT 1 FROM users WHERE phone = ? AND id <> ?').get(phone, exceptId)) return { error: 'Another user already signs in with that mobile number.' };
  return { email, phone };
}

// ---------------------------------------------------------------- routes
export const router = express.Router();

router.get('/status', (req, res) => {
  const u = sessionUser(req);
  const co = db.prepare('SELECT trade_name, legal_name FROM company WHERE id = 1').get();
  res.json({ user: publicUser(u), needs_setup: !u && needsSetup(), office: co?.trade_name || co?.legal_name || '' });
});

router.post('/login', async (req, res) => {
  const b = req.body || {};
  const id = parseIdentifier(b.identifier);
  if (!String(b.identifier || '').trim()) return res.status(400).json({ error: 'Enter your email or mobile number.', field: 'identifier' });
  if (!id.value) {
    return res.status(400).json({
      field: 'identifier',
      error: id.kind === 'email' ? 'That email address does not look complete.' : 'Enter a 10-digit mobile number, or your email address.',
    });
  }
  if (!b.password) return res.status(400).json({ error: 'Enter your password.', field: 'password' });

  const key = `${req.ip}|${id.value}`;
  const wait = lockedFor(key);
  if (wait) return res.status(429).json({ error: `Too many wrong tries. Wait ${Math.ceil(wait / 60000)} minutes and try again.` });

  const user = db.prepare(`SELECT * FROM users WHERE ${id.kind} = ?`).get(id.value);
  const match = checkPassword(b.password, user?.password_hash || DUMMY_HASH) && user;
  // only someone who knows the password learns that their request is still waiting
  if (match && user.status === 'pending') {
    return res.status(403).json({ error: 'Your request to join is waiting for an admin to approve it. Ask them to look under Masters and settings, Users.' });
  }
  const ok = match && user.active;
  if (!ok) {
    noteFail(key);
    return res.status(401).json({ error: `That ${id.kind === 'email' ? 'email' : 'mobile number'} and password do not match an account.` });
  }
  fails.delete(key);
  const codeWait = lockedFor(`otp|${user.id}`);
  if (codeWait) return res.status(429).json({ error: `Too many wrong codes. Wait ${Math.ceil(codeWait / 60000)} minutes and try again.` });
  // the password is right; the session starts only after the one-time code comes back
  const { id: challenge, code } = createChallenge(user, { remember: Boolean(b.remember), kind: id.kind, ip: req.ip });
  const where = await deliver(user, code, officeName());
  requestContext.run({ username: user.username }, () => audit('sign-in code sent', 'user', user.username, where.sent.join(', ') || 'server window'));
  res.json({ otp_required: true, challenge, ...where, expires_in: LIFE_SECONDS, resend_in: RESEND_SECONDS });
});

const officeName = () => {
  const co = db.prepare('SELECT trade_name, legal_name FROM company WHERE id = 1').get();
  return co?.trade_name || co?.legal_name || 'Rachisu site office';
};

router.post('/verify-otp', (req, res) => {
  const b = req.body || {};
  const r = checkCode(b.challenge, b.code);
  // wrong codes count across fresh sign-ins too, so a known password cannot buy endless guesses
  if (!r.ok && r.field === 'code' && r.userId) noteFail(`otp|${r.userId}`);
  if (r.ok) fails.delete(`otp|${r.challenge.userId}`);
  if (!r.ok) return res.status(r.status).json({ error: r.error, field: r.field, expired: r.gone || undefined });
  const c = r.challenge;
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(c.userId);
  // switched off by an admin while the code was on its way
  if (!user || !user.active || user.status === 'pending') return res.status(401).json({ error: 'This account can no longer sign in. Ask an admin.', expired: true });
  startSession(req, res, user, c.remember);
  requestContext.run({ username: user.username }, () => audit('signed in', 'user', user.username, `${c.kind === 'email' ? 'with email' : 'with mobile number'} and a one-time code`));
  res.json({ user: publicUser(user) });
});

router.post('/resend-otp', async (req, res) => {
  const r = renewCode((req.body || {}).challenge);
  if (r.error) return res.status(r.status).json({ error: r.error, expired: r.gone || undefined });
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(r.challenge.userId);
  if (!user || !user.active) return res.status(401).json({ error: 'This account can no longer sign in. Ask an admin.', expired: true });
  const where = await deliver(user, r.code, officeName());
  res.json({ ok: true, ...where, expires_in: LIFE_SECONDS, resend_in: RESEND_SECONDS });
});

router.post('/logout', (req, res) => {
  const token = readCookie(req);
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
  setCookie(res, req, '', 0);
  res.json({ ok: true });
});

// The first visit to a fresh install creates the owner's sign-in. It is refused once any account has a password.
router.post('/setup', (req, res) => {
  if (!needsSetup()) return res.status(409).json({ error: 'This office already has an owner account. Sign in instead.' });
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Enter your name.', field: 'name' });
  const owner = db.prepare("SELECT * FROM users WHERE role = 'Admin' ORDER BY id LIMIT 1").get();
  const c = cleanContact(b, owner?.id || 0);
  if (c.error) return res.status(400).json({ error: c.error, field: 'email' });
  const problem = passwordProblem(b.password);
  if (problem) return res.status(400).json({ error: problem, field: 'password' });
  const hash = hashPassword(b.password);
  let id;
  if (owner) {
    // keep the seeded owner's username so the existing audit trail still points at them
    db.prepare('UPDATE users SET name=?, email=?, phone=?, password_hash=?, active=1 WHERE id=?').run(name, c.email, c.phone, hash, owner.id);
    id = owner.id;
  } else {
    id = db.prepare("INSERT INTO users(name, username, role, email, phone, password_hash) VALUES (?,?,'Admin',?,?,?)")
      .run(name, makeUsername(name, c.email), c.email, c.phone, hash).lastInsertRowid;
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  startSession(req, res, user, true);
  requestContext.run({ username: user.username }, () => audit('set up', 'user', user.username, 'Owner account created'));
  res.json({ user: publicUser(user) });
});

// ---------------------------------------------------------------- asking to join
// Anyone can ask for an account, but it starts switched off. It signs in only after an admin
// checks that the person really works here and approves it with a role. Bots are slowed by a
// hidden field, a minimum fill time, a per-address limit and a cap on waiting requests.
const REQUESTS_PER_HOUR = 3;
const MAX_WAITING = 25;
const asked = new Map(); // ip -> [timestamps]
const THROWAWAY = new Set(['mailinator.com', 'guerrillamail.com', 'tempmail.com', '10minutemail.com', 'yopmail.com', 'trashmail.com', 'sharklasers.com', 'getnada.com', 'dispostable.com', 'temp-mail.org']);

router.post('/register', (req, res) => {
  const b = req.body || {};
  if (needsSetup()) return res.status(409).json({ error: 'This office has no owner account yet. Set that up first.' });
  const now = Date.now();
  const recent = (asked.get(req.ip) || []).filter((t) => now - t < 60 * 60 * 1000);
  if (recent.length >= REQUESTS_PER_HOUR) return res.status(429).json({ error: 'Too many requests from this network. Try again in an hour, or ask an admin to add you.' });

  const name = String(b.name || '').trim().replace(/\s+/g, ' ');
  if (name.length < 3 || !/^[\p{L}][\p{L} .'-]*$/u.test(name)) return res.status(400).json({ error: 'Enter your full name, in letters.', field: 'name' });
  const c = cleanContact(b);
  if (c.error) {
    const taken = /already/.test(c.error);
    return res.status(400).json({ error: taken ? 'That email or mobile number already has an account or a request. Sign in, or ask an admin.' : c.error, field: /mobile/.test(c.error) ? 'phone' : 'email' });
  }
  if (c.email && THROWAWAY.has(c.email.split('@')[1])) return res.status(400).json({ error: 'Use your work or personal email, not a throwaway address.', field: 'email' });
  const note = String(b.note || '').trim();
  if (note.length < 10) return res.status(400).json({ error: 'Say which site or team you work with, and who can vouch for you, so the admin can check.', field: 'note' });
  const problem = passwordProblem(b.password);
  if (problem) return res.status(400).json({ error: problem, field: 'password' });
  if (db.prepare("SELECT COUNT(*) c FROM users WHERE status = 'pending'").get().c >= MAX_WAITING) {
    return res.status(503).json({ error: 'There are already many requests waiting. Ask an admin to add you directly.' });
  }
  // Checked last, so a person who sends too early still sees what to fix. The hidden "website" box
  // is empty for people, and nobody types a whole valid form in under 2.5 seconds: that is a script.
  // It is told the request went, so it learns nothing, and nothing is stored.
  if (String(b.website || '').trim() || !(Number(b.elapsed) >= 2500)) return res.json({ ok: true });

  const username = makeUsername(name, c.email);
  db.prepare(`INSERT INTO users(name, username, role, email, phone, password_hash, active, status, requested_at, request_note)
    VALUES (?,?,?,?,?,?,0,'pending',datetime('now','localtime'),?)`)
    .run(name, username, 'Site engineer', c.email, c.phone, hashPassword(b.password), note.slice(0, 300));
  recent.push(now); asked.set(req.ip, recent);
  requestContext.run({ username }, () => audit('asked to join', 'user', username, c.email || c.phone));
  res.json({ ok: true });
});

/** Everything under /api past this point needs a signed-in user; the user is remembered for the audit trail. */
export function requireUser(req, res, next) {
  const u = sessionUser(req);
  if (!u) return res.status(401).json({ error: 'Sign in to continue.', signed_out: true });
  req.user = u;
  requestContext.run({ username: u.username, id: u.id, role: u.role }, next);
}
/** For pages rather than API calls: a signed-out visitor is sent to the sign-in screen. */
export function requireUserPage(req, res, next) {
  if (!sessionUser(req)) return res.redirect(302, '/');
  next();
}
export function requireAdmin(req, res, next) {
  if (req.user?.role !== 'Admin') return res.status(403).json({ error: 'Only an admin can do that.' });
  next();
}

router.post('/password', requireUser, (req, res) => {
  const b = req.body || {};
  const me = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!checkPassword(b.current, me.password_hash)) return res.status(400).json({ error: 'Your current password is not right.', field: 'current' });
  const problem = passwordProblem(b.next);
  if (problem) return res.status(400).json({ error: problem, field: 'next' });
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(b.next), me.id);
  // sign out every other device; keep this one
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(me.id, sha(readCookie(req) || ''));
  audit('changed password', 'user', me.username, '');
  res.json({ ok: true });
});

/** Clears expired sessions; called once at start-up. */
export function sweepSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date().toISOString());
}
