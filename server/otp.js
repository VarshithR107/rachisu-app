// One-time sign-in codes, sent by SMS and email after the password is right.
//
// Codes live in memory only (a restart just means asking for a new one). Only a hash of each
// code is kept. Delivery needs no extra packages: SMS goes over HTTPS with fetch, email over
// SMTP with node:tls. Settings come from the environment (see .env.example). When neither
// channel is set up, the code is printed in the server window so the owner is never locked out.
import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import os from 'node:os';

const LIFE_MS = 5 * 60 * 1000;
const MAX_TRIES = 5;
const RESEND_GAP_MS = 30 * 1000;
const MAX_RESENDS = 3;

const env = (k) => String(process.env[k] || '').trim();
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

// ---------------------------------------------------------------- challenges
const challenges = new Map(); // id -> { userId, remember, kind, salt, hash, expires, tries, sentAt, resends }

function sweep() {
  const now = Date.now();
  for (const [id, c] of challenges) if (c.expires < now) challenges.delete(id);
}
function freshCode(c) {
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  c.salt = crypto.randomBytes(16).toString('hex');
  c.hash = sha(`${c.salt}:${code}`);
  c.expires = Date.now() + LIFE_MS;
  c.tries = 0;
  c.sentAt = Date.now();
  return code;
}

export function createChallenge(user, extra) {
  sweep();
  // one live code per person: asking again cancels the older one
  for (const [id, c] of challenges) if (c.userId === user.id) challenges.delete(id);
  const id = crypto.randomBytes(24).toString('base64url');
  const c = { userId: user.id, resends: 0, ...extra };
  const code = freshCode(c);
  challenges.set(id, c);
  return { id, code };
}

/** Returns { ok, challenge } or { error, status, field, gone }. */
export function checkCode(id, code) {
  const c = challenges.get(String(id || ''));
  if (!c || c.expires < Date.now()) {
    challenges.delete(String(id || ''));
    return { status: 410, gone: true, error: 'That code has expired. Sign in again to get a new one.' };
  }
  const typed = String(code || '').replace(/\D/g, '');
  if (typed.length !== 6) return { status: 400, field: 'code', error: 'Enter the 6-digit code.' };
  const want = Buffer.from(c.hash, 'hex');
  const got = Buffer.from(sha(`${c.salt}:${typed}`), 'hex');
  if (!crypto.timingSafeEqual(want, got)) {
    c.tries += 1;
    if (c.tries >= MAX_TRIES) {
      challenges.delete(id);
      return { status: 429, gone: true, field: 'code', userId: c.userId, error: 'Too many wrong codes. Sign in again to get a new one.' };
    }
    const left = MAX_TRIES - c.tries;
    return { status: 400, field: 'code', userId: c.userId, error: `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.` };
  }
  challenges.delete(id);
  return { ok: true, challenge: c };
}

/** A new code for the same challenge. Returns { code, challenge } or { error, status, gone }. */
export function renewCode(id) {
  const c = challenges.get(String(id || ''));
  if (!c || c.expires < Date.now()) return { status: 410, gone: true, error: 'That sign-in has expired. Sign in again.' };
  const wait = c.sentAt + RESEND_GAP_MS - Date.now();
  if (wait > 0) return { status: 429, error: `Wait ${Math.ceil(wait / 1000)} seconds before asking for another code.` };
  if (c.resends >= MAX_RESENDS) return { status: 429, error: 'That is enough new codes for now. Sign in again in a few minutes.' };
  c.resends += 1;
  return { code: freshCode(c), challenge: c };
}

export const RESEND_SECONDS = RESEND_GAP_MS / 1000;
export const LIFE_SECONDS = LIFE_MS / 1000;

// ---------------------------------------------------------------- masking for the screen
export const maskPhone = (p) => (p ? `+91 ${p.slice(0, 2)}••• ••${p.slice(7)}` : '');
export function maskEmail(e) {
  if (!e) return '';
  const [name, domain] = e.split('@');
  return `${name.slice(0, Math.min(2, name.length - 1) || 1)}${'•'.repeat(Math.max(3, name.length - 2))}@${domain}`;
}

// ---------------------------------------------------------------- SMS
export const smsReady = () => {
  const p = env('SMS_PROVIDER').toLowerCase();
  if (p === 'fast2sms') return Boolean(env('FAST2SMS_API_KEY'));
  if (p === 'msg91') return Boolean(env('MSG91_AUTH_KEY') && env('MSG91_TEMPLATE_ID'));
  if (p === 'twilio') return Boolean(env('TWILIO_ACCOUNT_SID') && env('TWILIO_AUTH_TOKEN') && env('TWILIO_FROM'));
  return false;
};

async function sendSms(phone, code, office) {
  const p = env('SMS_PROVIDER').toLowerCase();
  const signal = AbortSignal.timeout(15000);
  let r;
  if (p === 'fast2sms') {
    // the "otp" route sends a fixed DLT-approved message: "Your OTP is 123456"
    r = await fetch('https://www.fast2sms.com/dev/bulkV2', {
      method: 'POST', signal,
      headers: { authorization: env('FAST2SMS_API_KEY'), 'content-type': 'application/json' },
      body: JSON.stringify({ route: 'otp', variables_values: code, numbers: phone }),
    });
  } else if (p === 'msg91') {
    const q = new URLSearchParams({ template_id: env('MSG91_TEMPLATE_ID'), mobile: `91${phone}`, otp: code });
    r = await fetch(`https://control.msg91.com/api/v5/otp?${q}`, { method: 'POST', signal, headers: { authkey: env('MSG91_AUTH_KEY') } });
  } else if (p === 'twilio') {
    const sid = env('TWILIO_ACCOUNT_SID');
    r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST', signal,
      headers: { authorization: `Basic ${Buffer.from(`${sid}:${env('TWILIO_AUTH_TOKEN')}`).toString('base64')}` },
      body: new URLSearchParams({ To: `+91${phone}`, From: env('TWILIO_FROM'), Body: `${code} is your ${office} sign-in code. It works for 5 minutes. Do not share it.` }),
    });
  } else throw new Error('no SMS provider set');
  const text = await r.text();
  // Fast2SMS and MSG91 can answer 200 with a failure inside the body
  if (!r.ok || /"return"\s*:\s*false|"type"\s*:\s*"error"/i.test(text)) throw new Error(`${p} said ${r.status}: ${text.slice(0, 200)}`);
}

// ---------------------------------------------------------------- email (minimal SMTP client)
export const emailReady = () => Boolean(env('SMTP_HOST') && env('SMTP_USER') && env('SMTP_PASS'));

function smtpSession(sock) {
  let buf = '';
  let waiting = null;
  const lines = [];
  const pump = () => {
    if (!waiting) return;
    // a reply ends at the line whose 4th character is a space ("250 OK"), not a dash ("250-SIZE")
    const end = lines.findIndex((l) => /^\d{3}(?: |$)/.test(l));
    if (end < 0) return;
    const reply = lines.splice(0, end + 1);
    const w = waiting; waiting = null;
    w.resolve({ code: Number(reply[end].slice(0, 3)), text: reply.join('\n') });
  };
  const onData = (d) => {
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\r\n')) >= 0) { lines.push(buf.slice(0, i)); buf = buf.slice(i + 2); }
    pump();
  };
  const onError = (e) => { if (waiting) { const w = waiting; waiting = null; w.reject(e); } };
  const attach = (s) => { s.on('data', onData); s.on('error', onError); s.on('close', () => onError(new Error('mail server closed the connection'))); };
  attach(sock);
  const read = () => new Promise((resolve, reject) => { waiting = { resolve, reject }; pump(); });
  return {
    read,
    async cmd(line, want) {
      sock.write(`${line}\r\n`);
      const r = await read();
      if (want && !want.includes(r.code)) throw new Error(`mail server: ${line.split(' ')[0]} got ${r.text.slice(0, 200)}`);
      return r;
    },
    swap(next) { sock.removeAllListeners('data'); sock.removeAllListeners('error'); sock.removeAllListeners('close'); sock = next; attach(next); },
    get sock() { return sock; },
  };
}

const connect = (host, port, secure) => new Promise((resolve, reject) => {
  const s = secure ? tls.connect({ host, port, servername: host }, () => resolve(s)) : net.connect({ host, port }, () => resolve(s));
  s.setTimeout(20000, () => s.destroy(new Error('mail server timed out')));
  s.once('error', reject);
});

async function sendMail(to, subject, text) {
  const host = env('SMTP_HOST'), port = Number(env('SMTP_PORT')) || 465;
  const secure = port === 465 || env('SMTP_SECURE') === 'true';
  const from = env('SMTP_FROM') || env('SMTP_USER');
  const fromAddr = from.match(/<([^>]+)>/)?.[1] || from;
  const s = smtpSession(await connect(host, port, secure));
  try {
    if ((await s.read()).code !== 220) throw new Error('mail server did not greet');
    const me = os.hostname().replace(/[^A-Za-z0-9.-]/g, '') || 'localhost';
    let hello = await s.cmd(`EHLO ${me}`, [250]);
    if (!secure) {
      if (!/STARTTLS/i.test(hello.text)) throw new Error('mail server does not offer STARTTLS; refusing to send the password in the clear');
      await s.cmd('STARTTLS', [220]);
      const plain = s.sock;
      const secured = await new Promise((resolve, reject) => {
        const t = tls.connect({ socket: plain, servername: host }, () => resolve(t));
        t.once('error', reject);
      });
      s.swap(secured);
      hello = await s.cmd(`EHLO ${me}`, [250]);
    }
    await s.cmd(`AUTH PLAIN ${Buffer.from(`\0${env('SMTP_USER')}\0${env('SMTP_PASS')}`).toString('base64')}`, [235]);
    await s.cmd(`MAIL FROM:<${fromAddr}>`, [250]);
    await s.cmd(`RCPT TO:<${to}>`, [250, 251]);
    await s.cmd('DATA', [354]);
    const msg = [
      `From: ${from}`, `To: <${to}>`, `Subject: ${subject}`, `Date: ${new Date().toUTCString()}`,
      `Message-ID: <${crypto.randomUUID()}@${fromAddr.split('@')[1] || 'localhost'}>`,
      'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: 8bit', '',
      ...text.split('\n').map((l) => (l.startsWith('.') ? `.${l}` : l)),
    ].join('\r\n');
    await s.cmd(`${msg}\r\n.`, [250]);
    await s.cmd('QUIT').catch(() => {});
  } finally {
    s.sock.destroy();
  }
}

// ---------------------------------------------------------------- send to every channel the person has
/**
 * Sends the code to the person's mobile and email. Returns the masked places it went,
 * and whether it fell back to the server window because nothing is set up.
 */
export async function deliver(user, code, office) {
  const sent = [], failed = [];
  const jobs = [];
  if (user.phone && smsReady()) {
    jobs.push(sendSms(user.phone, code, office).then(() => sent.push(maskPhone(user.phone)), (e) => { failed.push('mobile'); console.error(`[otp] SMS to ${maskPhone(user.phone)} failed: ${e.message || e.code || e.errors?.[0]?.code || e}`); }));
  }
  if (user.email && emailReady()) {
    const body = `Your sign-in code for ${office} is\n\n    ${code}\n\nIt works for 5 minutes. If you did not just try to sign in, someone may know your password: change it under My password and tell the office.\n`;
    jobs.push(sendMail(user.email, `${code} is your ${office} sign-in code`, body).then(() => sent.push(maskEmail(user.email)), (e) => { failed.push('email'); console.error(`[otp] email to ${maskEmail(user.email)} failed: ${e.message || e.code || e.errors?.[0]?.code || e}`); }));
  }
  await Promise.all(jobs);
  // nothing went out (no channel set up, or every send failed): the owner reads the code off the server window
  const fallback = sent.length === 0;
  if (fallback) {
    const why = !smsReady() && !emailReady() ? 'No SMS or email is set up (see .env.example).' : 'No message could be sent.';
    console.warn(`[otp] ${why} Sign-in code for ${user.username}: ${code}`);
  }
  return { sent, failed, console: fallback };
}
