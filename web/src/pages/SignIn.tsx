import { FormEvent, useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Mail, Smartphone, AtSign, LogIn, ShieldCheck } from 'lucide-react';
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

export default function SignIn({ setup, office, onSignedIn }: { setup: boolean; office: string; onSignedIn: (u: User) => void }) {
  const [v, setV] = useState({ identifier: '', password: '', remember: true, name: '', email: '', phone: '' });
  const [error, setError] = useState<{ msg: string; field?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { first.current?.focus(); }, [setup]);

  const set = (k: keyof typeof v) => (x: any) => setV((s) => ({ ...s, [k]: x?.target ? (x.target.type === 'checkbox' ? x.target.checked : x.target.value) : x }));
  const kind = kindOf(v.identifier);
  const asPhone = kind === 'phone' ? spaced(v.identifier) : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const r = setup
        ? await api<{ user: User }>('auth/setup', { body: { name: v.name, email: v.email, phone: v.phone, password: v.password } })
        : await api<{ user: User }>('auth/login', { body: { identifier: v.identifier, password: v.password, remember: v.remember } });
      onSignedIn(r.user);
    } catch (err: any) {
      setError({ msg: err.message, field: err.field });
      setBusy(false);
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
          <p>Sign in with the email or mobile number your admin registered for you.</p>
        </div>
        <dl className="auth-titleblock">
          <div><dt>Office</dt><dd>{office || 'Rachisu Constructions'}</dd></div>
          <div><dt>Access</dt><dd>Invited users only</dd></div>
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

          <button className="btn primary auth-go" disabled={busy}>
            <LogIn aria-hidden />{busy ? (setup ? 'Creating the account…' : 'Signing in…') : setup ? 'Create account and sign in' : 'Sign in'}
          </button>
          {!setup && <p className="auth-foot">Forgot your password? Ask an admin to set a new one under Masters and settings, Users.</p>}
        </form>
      </main>
    </div>
  );
}
