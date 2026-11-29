import { FormEvent, useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Mail, Smartphone, AtSign, LogIn, ShieldCheck, UserPlus, Clock, ArrowLeft, KeyRound, RotateCw } from 'lucide-react';
import { api, User } from '../api';
import { BuildingDraft } from '../components/Drawings';

/** What the sign-in box holds so far: an email, a mobile number, or not yet clear. */
function kindOf(s: string): 'email' | 'phone' | null {
  const t = s.trim();
  if (!t) return null;
  if (/[a-z@]/i.test(t)) return 'email';
  if (/^[+\d][\d\s-]*$/.test(t)) return 'phone';
  return null;
}
/** 9845012345 → 98450 12345, the way people say a mobile number aloud. */
function spaced(s: string) {
  let d = s.replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d.length === 10 ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : null;
}

function Password({ id, value, onChange, autoComplete, invalid, describedBy }: {
  id: string; value: string; onChange: (v: string) => void; autoComplete: string; invalid?: boolean; describedBy?: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="auth-input">
      <input id={id} type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete}
        aria-invalid={invalid || undefined} aria-describedby={describedBy} spellCheck={false} />
      <button type="button" className="reveal" onClick={() => setShow((x) => !x)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>
        {show ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
      </button>
    </div>
  );
}

/** What the server says after a right password: where the one-time code went. */
type Sent = { challenge: string; sent: string[]; failed: string[]; console: boolean; resend_in: number };

export default function SignIn({ setup, office, onSignedIn }: { setup: boolean; office: string; onSignedIn: (u: User) => void }) {
  const [v, setV] = useState({ identifier: '', password: '', remember: true, name: '', email: '', phone: '', note: '', website: '' });
  const [error, setError] = useState<{ msg: string; field?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // 'request' asks an admin for an account; 'sent' confirms it went
  const [mode, setMode] = useState<'signin' | 'request' | 'sent' | 'code'>('signin');
  const [otp, setOtp] = useState<Sent | null>(null);
  const [code, setCode] = useState('');
  const [note, setNote] = useState('');
  // seconds until another code may be asked for
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);
  const opened = useRef(Date.now());
  const first = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const carry = useRef('');
  useEffect(() => {
    if (mode === 'sent') heading.current?.focus(); else first.current?.focus();
    if (mode === 'request') opened.current = Date.now();
    // a reason to show on the new step (an expired code), carried across the step change
    setError(carry.current ? { msg: carry.current } : null);
    carry.current = '';
  }, [setup, mode]);

  const set = (k: keyof typeof v) => (x: any) => setV((s) => ({ ...s, [k]: x?.target ? (x.target.type === 'checkbox' ? x.target.checked : x.target.value) : x }));
  const kind = kindOf(v.identifier);
  const asPhone = kind === 'phone' ? spaced(v.identifier) : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      if (mode === 'request') {
        await api('auth/register', { body: { name: v.name, email: v.email, phone: v.phone, note: v.note, password: v.password, website: v.website, elapsed: Date.now() - opened.current } });
        setV((s) => ({ ...s, password: '' }));
        setBusy(false); setMode('sent');
        return;
      }
      if (mode === 'code') {
        const r = await api<{ user: User }>('auth/verify-otp', { body: { challenge: otp?.challenge, code } });
        onSignedIn(r.user);
        return;
      }
      if (setup) {
        const r = await api<{ user: User }>('auth/setup', { body: { name: v.name, email: v.email, phone: v.phone, password: v.password } });
        onSignedIn(r.user);
        return;
      }
      const r = await api<Sent & { user?: User }>('auth/login', { body: { identifier: v.identifier, password: v.password, remember: v.remember } });
      if (r.user) { onSignedIn(r.user); return; }
      setOtp(r); setCode(''); setNote(''); setWait(r.resend_in);
      setV((s) => ({ ...s, password: '' }));
      setBusy(false); setMode('code');
    } catch (err: any) {
      if (mode === 'code' && err.expired) {
        // the code is gone for good: start over at the password, keeping the reason on screen
        carry.current = err.message; setMode('signin'); setOtp(null);
      } else setError({ msg: err.message, field: err.field });
      setBusy(false);
    }
  };
  const resend = async () => {
    if (!otp || wait > 0) return;
    setError(null); setNote('');
    try {
      const r = await api<Sent>('auth/resend-otp', { body: { challenge: otp.challenge } });
      setOtp({ ...otp, ...r }); setCode(''); setWait(r.resend_in);
      setNote('A new code is on its way. The old one no longer works.');
      first.current?.focus();
    } catch (err: any) {
      if (err.expired) { carry.current = err.message; setMode('signin'); setOtp(null); }
      else setError({ msg: err.message });
    }
  };
  const bad = (f: string) => error?.field === f;

  return (
    <div className="auth">
      <aside className="auth-print">
        <div className="rail-brand">
          <span className="mark" aria-hidden>
            <svg viewBox="0 0 32 32" fill="none"><path d="M5 25h22M7 25V12l9-6 9 6v13" stroke="#241B00" strokeWidth="2.4" strokeLinejoin="round" /><path d="M12 25v-7h8v7" stroke="#241B00" strokeWidth="2.4" strokeLinejoin="round" /></svg>
          </span>
          <div><strong>RACHISU</strong><span>Site office</span></div>
        </div>
        <div className="auth-draw"><BuildingDraft /></div>
        <div className="auth-pitch">
          <h1>Bills, approvals, payments and labour for every site, in one place.</h1>
          <p>Sign in with the email or mobile number your admin registered for you, or ask for access.</p>
        </div>
        <dl className="auth-titleblock">
          <div><dt>Office</dt><dd>{office || 'Rachisu Constructions'}</dd></div>
          <div><dt>Access</dt><dd>Approved by an admin</dd></div>
        </dl>
      </aside>

      <main className="auth-main">
        <form className="auth-card" onSubmit={submit} noValidate>
          {setup ? (
            <>
              <span className="auth-step"><ShieldCheck aria-hidden />First time on this computer</span>
              <h2>Set up the owner account</h2>
              <p className="auth-lede">You will be the admin. Add the rest of the team afterwards under Masters and settings.</p>
              <div className="auth-fields">
                <label htmlFor="s-name">Your name</label>
                <input ref={first} id="s-name" value={v.name} onChange={set('name')} autoComplete="name" aria-invalid={bad('name') || undefined} />
                <label htmlFor="s-email">Email</label>
                <div className="auth-input lead"><Mail aria-hidden className="lead-icon" />
                  <input id="s-email" type="email" inputMode="email" value={v.email} onChange={set('email')} autoComplete="email" spellCheck={false} aria-invalid={bad('email') || undefined} />
                </div>
                <label htmlFor="s-phone">Mobile number</label>
                <div className="auth-input lead"><Smartphone aria-hidden className="lead-icon" />
                  <input id="s-phone" type="tel" inputMode="tel" value={v.phone} onChange={set('phone')} autoComplete="tel-national" placeholder="98450 12345" aria-describedby="s-phone-hint" />
                </div>
                <p className="auth-hint" id="s-phone-hint">Give at least one of the two. You can sign in with either.</p>
                <label htmlFor="s-pass">Password</label>
                <Password id="s-pass" value={v.password} onChange={set('password')} autoComplete="new-password" invalid={bad('password')} describedBy="s-pass-hint" />
                <p className="auth-hint" id="s-pass-hint">At least 8 characters, with letters and numbers.</p>
              </div>
            </>
          ) : mode === 'code' && otp ? (
            <>
              <span className="auth-step"><KeyRound aria-hidden />Step 2 of 2</span>
              <h2>Enter the code</h2>
              <p className="auth-lede">
                {otp.sent.length > 0
                  ? <>We sent a 6-digit code to {otp.sent.map((x, i) => <span key={x}>{i > 0 && ' and '}<b className="auth-dest">{x}</b></span>)}. It works for 5 minutes.</>
                  : <>No text or email could be sent from this computer. The code is printed in the server window: ask the office for it. It works for 5 minutes.</>}
              </p>
              {otp.sent.length > 0 && otp.failed.length > 0 && (
                <p className="auth-hint">The code could not be sent to your {otp.failed.join(' or ')} this time.</p>
              )}
              <div className="auth-fields">
                <label htmlFor="otp">6-digit code</label>
                <input ref={first} id="otp" className="auth-code" value={code} inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]*"
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} aria-invalid={bad('code') || undefined} aria-describedby="otp-hint" />
                <p className="auth-hint" id="otp-hint" aria-live="polite">{note || 'Check your phone messages or your inbox, including spam.'}</p>
              </div>
            </>
          ) : mode === 'sent' ? (
            <>
              <span className="auth-step"><Clock aria-hidden />Waiting for approval</span>
              <h2 ref={heading} tabIndex={-1}>Request sent</h2>
              <p className="auth-lede">An admin will check that you work with {office || 'the office'} and choose your role. Once they approve it,
                sign in here with <b>{v.email || spaced(v.phone) || v.phone}</b> and the password you just chose.</p>
              <p className="auth-foot">You cannot sign in until then. If it is urgent, ask the office to look under Masters and settings, Users.</p>
            </>
          ) : mode === 'request' ? (
            <>
              <span className="auth-step"><UserPlus aria-hidden />New to the office</span>
              <h2>Ask for access</h2>
              <p className="auth-lede">An admin checks every request before the account can sign in.</p>
              <div className="auth-fields">
                <label htmlFor="r-name">Your full name</label>
                <input ref={first} id="r-name" value={v.name} onChange={set('name')} autoComplete="name" aria-invalid={bad('name') || undefined} />
                <label htmlFor="r-email">Email</label>
                <div className="auth-input lead"><Mail aria-hidden className="lead-icon" />
                  <input id="r-email" type="email" inputMode="email" value={v.email} onChange={set('email')} autoComplete="email" spellCheck={false} autoCapitalize="none" aria-invalid={bad('email') || undefined} />
                </div>
                <label htmlFor="r-phone">Mobile number</label>
                <div className="auth-input lead"><Smartphone aria-hidden className="lead-icon" />
                  <input id="r-phone" type="tel" inputMode="tel" value={v.phone} onChange={set('phone')} autoComplete="tel-national" placeholder="98450 12345" aria-invalid={bad('phone') || undefined} aria-describedby="r-phone-hint" />
                </div>
                <p className="auth-hint" id="r-phone-hint">Give at least one of the two. You will sign in with it.</p>
                <label htmlFor="r-note">Your site or team, and who can vouch for you</label>
                <textarea id="r-note" rows={3} value={v.note} onChange={set('note')} maxLength={300} aria-invalid={bad('note') || undefined} aria-describedby="r-note-hint"
                  placeholder="Site engineer at CUPK-001, reporting to Ravi" />
                <p className="auth-hint" id="r-note-hint">The admin uses this to check that you really work here.</p>
                <label htmlFor="r-pass">Choose a password</label>
                <Password id="r-pass" value={v.password} onChange={set('password')} autoComplete="new-password" invalid={bad('password')} describedBy="r-pass-hint" />
                <p className="auth-hint" id="r-pass-hint">At least 8 characters, with letters and numbers.</p>
                {/* people leave this empty; form-filling scripts fill it */}
                <div className="auth-trap" aria-hidden>
                  <label htmlFor="r-site">Website</label>
                  <input id="r-site" tabIndex={-1} autoComplete="off" value={v.website} onChange={set('website')} />
                </div>
              </div>
            </>
          ) : (
            <>
              <h2>Sign in</h2>
              <p className="auth-lede">Use your email address or mobile number.</p>
              <div className="auth-fields">
                <label htmlFor="identifier">Email or mobile number</label>
                <div className={`auth-input lead ${kind || ''}`}>
                  {kind === 'phone' ? <Smartphone aria-hidden className="lead-icon" /> : kind === 'email' ? <Mail aria-hidden className="lead-icon" /> : <AtSign aria-hidden className="lead-icon" />}
                  <input ref={first} id="identifier" value={v.identifier} onChange={set('identifier')} autoComplete="username" spellCheck={false} autoCapitalize="none"
                    inputMode={kind === 'phone' ? 'tel' : 'email'} aria-invalid={bad('identifier') || undefined} aria-describedby="id-hint" />
                </div>
                <p className="auth-hint" id="id-hint" aria-live="polite">
                  {kind === 'phone' ? (asPhone ? <>Signing in with mobile <b>{asPhone}</b></> : 'Mobile numbers have 10 digits.')
                    : kind === 'email' ? 'Signing in with email.' : 'For example ravi@rachisu.in or 98450 12345.'}
                </p>
                <label htmlFor="password">Password</label>
                <Password id="password" value={v.password} onChange={set('password')} autoComplete="current-password" invalid={bad('password')} />
                <label className="auth-check"><input type="checkbox" checked={v.remember} onChange={set('remember')} />Keep me signed in on this computer for 30 days</label>
              </div>
            </>
          )}

          <div className="auth-error" role="alert" aria-live="assertive">{error?.msg}</div>

          {mode === 'code' && !setup ? (
            <>
              <button className="btn primary auth-go" disabled={busy || code.length !== 6}><ShieldCheck aria-hidden />{busy ? 'Checking…' : 'Check code and sign in'}</button>
              <div className="auth-row">
                <button type="button" className="btn quiet" onClick={() => { setMode('signin'); setOtp(null); }}><ArrowLeft aria-hidden />Start again</button>
                <button type="button" className="btn quiet" onClick={resend} disabled={wait > 0} aria-live="polite">
                  <RotateCw aria-hidden />{wait > 0 ? `Send a new code in ${wait}s` : 'Send a new code'}
                </button>
              </div>
            </>
          ) : mode === 'sent' && !setup ? (
            <button type="button" className="btn primary auth-go" onClick={() => setMode('signin')}><LogIn aria-hidden />Go to sign in</button>
          ) : mode === 'request' && !setup ? (
            <>
              <button className="btn primary auth-go" disabled={busy}><UserPlus aria-hidden />{busy ? 'Sending…' : 'Send request'}</button>
              <button type="button" className="btn quiet auth-back" onClick={() => setMode('signin')}><ArrowLeft aria-hidden />I already have an account</button>
            </>
          ) : (
            <button className="btn primary auth-go" disabled={busy}>
              <LogIn aria-hidden />{busy ? (setup ? 'Creating the account…' : 'Signing in…') : setup ? 'Create account and sign in' : 'Sign in'}
            </button>
          )}
          {!setup && mode === 'signin' && (
            <>
              <p className="auth-foot">Forgot your password? Ask an admin to set a new one under Masters and settings, Users.</p>
              <div className="auth-new"><span>New to the office?</span>
                <button type="button" className="btn auth-switch" onClick={() => { setV((s) => ({ ...s, password: '' })); setMode('request'); }}><UserPlus aria-hidden />Ask for access</button>
              </div>
            </>
          )}
        </form>
      </main>
    </div>
  );
}
