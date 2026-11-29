import { useState } from 'react';
import { Eye, EyeOff, KeyRound } from 'lucide-react';
import { api, useScope } from '../api';
import { Page, Panel } from '../components/ui';

type Key = 'current' | 'next' | 'confirm';
const LABELS: Record<Key, string> = { current: 'Current password', next: 'New password', confirm: 'Confirm new password' };
const AUTO: Record<Key, string> = { current: 'current-password', next: 'new-password', confirm: 'new-password' };

/** What the new password still needs, matching the server's own rule in auth.js. */
function strength(pw: string) {
  if (!pw) return { ok: false, text: 'Use at least 8 characters, with both letters and numbers.' };
  const missing = [pw.length < 8 && `${8 - pw.length} more ${8 - pw.length === 1 ? 'character' : 'characters'}`, !/[A-Za-z]/.test(pw) && 'a letter', !/\d/.test(pw) && 'a number'].filter(Boolean);
  if (missing.length) return { ok: false, text: `Still needs ${missing.join(', ')}.` };
  return { ok: true, text: pw.length >= 12 ? 'Good, a strong password.' : 'Good enough. Longer is stronger.' };
}

export default function Security() {
  const { toast, user } = useScope();
  const [v, setV] = useState<Record<Key, string>>({ current: '', next: '', confirm: '' });
  const [show, setShow] = useState<Record<Key, boolean>>({ current: false, next: false, confirm: false });
  const [err, setErr] = useState<{ msg: string; field?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const hint = strength(v.next);

  const save = async () => {
    setErr(null); setDone(false);
    if (!v.current) return setErr({ msg: 'Enter your current password.', field: 'current' });
    if (!hint.ok) return setErr({ msg: hint.text.replace('Still needs', 'The new password needs'), field: 'next' });
    if (v.next !== v.confirm) return setErr({ msg: 'The two new passwords do not match. Type it again.', field: 'confirm' });
    if (v.next === v.current) return setErr({ msg: 'Choose a password different from the current one.', field: 'next' });
    setBusy(true);
    try {
      await api('auth/password', { body: { current: v.current, next: v.next } });
      setV({ current: '', next: '', confirm: '' });
      setDone(true);
      toast('Password changed. Other devices are signed out.');
    } catch (e: any) { setErr({ msg: e.message, field: e.field }); }
    setBusy(false);
  };

  const input = (k: Key, extraHint?: { id: string; text: string; ok?: boolean }) => {
    const invalid = err?.field === k;
    const described = [extraHint?.id, invalid && 'pw-err'].filter(Boolean).join(' ') || undefined;
    return (
      <div className="field">
        <label htmlFor={`pw-${k}`}>{LABELS[k]}</label>
        <span className="affix">
          <input id={`pw-${k}`} type={show[k] ? 'text' : 'password'} value={v[k]} autoComplete={AUTO[k]} spellCheck={false}
            aria-invalid={invalid || undefined} aria-describedby={described}
            onChange={(e) => setV((s) => ({ ...s, [k]: e.target.value }))} />
          <button type="button" className="icon-btn" aria-label={show[k] ? `Hide ${LABELS[k].toLowerCase()}` : `Show ${LABELS[k].toLowerCase()}`} aria-pressed={show[k]}
            style={{ position: 'absolute', right: 3, top: 3, bottom: 3, width: 38, height: 'auto', border: 0 }}
            onClick={() => setShow((s) => ({ ...s, [k]: !s[k] }))}>
            {show[k] ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
          </button>
        </span>
        {extraHint && <span className={`hint ${extraHint.ok ? 'ok' : ''}`} id={extraHint.id} aria-live="polite">{extraHint.text}</span>}
      </div>
    );
  };

  return (
    <Page title="Security" sub="Keep your account safe — change your password any time.">
      <Panel title="Change your password" note="Changing it signs you out on every other device" pad>
        {err && <div className="err" id="pw-err" role="alert">{err.msg}</div>}
        {done && <p className="ok" role="status" style={{ marginTop: 0 }}>Your password has been changed. Use the new one next time you sign in.</p>}
        <form className="form" onSubmit={(e) => { e.preventDefault(); save(); }} style={{ maxWidth: 640 }}>
          <input type="text" autoComplete="username" value={user.email || user.phone || user.username} hidden readOnly />
          {input('current')}
          {input('next', { id: 'pw-strength', text: hint.text, ok: hint.ok })}
          {input('confirm', v.confirm ? { id: 'pw-match', text: v.confirm === v.next ? 'Matches.' : 'Does not match yet.', ok: v.confirm === v.next } : undefined)}
          <div className="full"><button className="btn primary" disabled={busy}><KeyRound aria-hidden />Update password</button></div>
        </form>
      </Panel>
    </Page>
  );
}
