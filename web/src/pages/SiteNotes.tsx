import { useState } from 'react';
import { Check, Plus, Send } from 'lucide-react';
import { api, useApi, useScope } from '../api';
import { Empty, Field, Load, Modal, Page, Panel, TabPanel, Tabs, useForm, useTab } from '../components/ui';
import { Facets } from '../components/table';
import { ago, Attachments, FilePicker, Sendable, stamp, toUploads, VoiceNote } from './Capture';

const GENERAL = 'General / site-wide';

function NewNote({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { meta, toast, reloadMeta } = useScope();
  const f = useForm({ project_id: '', body: '' });
  const [files, setFiles] = useState<File[]>([]);
  const [voice, setVoice] = useState<Sendable | null>(null);
  const save = () => f.run(async () => {
    if (!f.v.body.trim() && !files.length && !voice) throw new Error('Write the note, or attach a photo or voice note.');
    const r = await api('site-notes', { body: { ...f.v, files: await toUploads(files), voice } });
    toast(`Note posted as ${r.ref}.`);
    reloadMeta();
    onDone();
  });
  return (
    <Modal wide title="New site note" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" onClick={save} disabled={f.busy}><Send aria-hidden />{f.busy ? 'Posting' : 'Post note'}</button>
    </>}>
      {f.error && <div className="err" role="alert">{f.error}</div>}
      <div className="form">
        <Field label="Project" hint="Leave it as general for a message to every site">
          <select value={f.v.project_id} onChange={f.set('project_id')}>
            <option value="">{GENERAL}</option>
            {meta.projects.map((p: any) => <option key={p.id} value={p.id}>{p.code}</option>)}
          </select>
        </Field>
        <Field label="Note" full>
          <textarea rows={6} value={f.v.body} onChange={f.set('body')} maxLength={5000} placeholder="What everyone on site needs to know" />
        </Field>
        <FilePicker files={files} onChange={setFiles} label="Attach photos or PDFs" />
        <VoiceNote value={voice} onChange={setVoice} />
      </div>
    </Modal>
  );
}

/** People expected to acknowledge a note: everyone active except whoever posted it. */
const expected = (n: any, people: any[]) => people.filter((u) => u.username !== n.created_by);
/** Notes waiting on me: someone else posted them and I have not acknowledged. */
const waitingOn = (notes: any[], username: string) => notes.filter((n) => !n.acked_by_me && n.created_by !== username);

function Feed({ d, onAck, busy }: { d: any; onAck: (n: any) => void; busy: number | null }) {
  const [show, setShow] = useState('all');
  const mine = waitingOn(d.notes, d.me_username);
  const notes = show === 'mine' ? mine : d.notes;
  if (!d.notes.length) return <Panel><Empty title="No site notes yet">Post a note to tell everyone on site about a pour, a delivery or a safety point.</Empty></Panel>;
  return (
    <>
      <Facets label="Show" value={show} onChange={setShow} options={[
        { key: 'all', label: 'All notes', n: d.notes.length },
        { key: 'mine', label: 'Not acknowledged by me', n: mine.length },
      ]} />
      <Panel>
        {notes.length ? (
          <ul className="m-0 list-none p-0">
            {notes.map((n: any) => (
              <li key={n.id} className="border-b border-rule px-5 py-4 last:border-b-0">
                <article aria-labelledby={`note-${n.id}`}>
                  <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <strong id={`note-${n.id}`} className="text-ink">{n.ref}</strong>
                    <span className="text-ink-2">{n.author}</span>
                    <span className="muted">{n.code || GENERAL}</span>
                    <span className="muted ml-auto text-sm">{stamp(n.created_at)}, {ago(n.created_at)}</span>
                  </header>
                  {n.body && <p className="mt-2 mb-0 whitespace-pre-wrap text-ink" style={{ overflowWrap: 'anywhere' }}>{n.body}</p>}
                  <Attachments files={n.files} />
                  <footer className="mt-3 flex flex-wrap items-center gap-3">
                    {n.acked_by_me ? (
                      <span className="ok inline-flex items-center gap-1 text-sm"><Check aria-hidden size={16} />You acknowledged this</span>
                    ) : (
                      <button className="btn sm" disabled={busy === n.id} onClick={() => onAck(n)}><Check aria-hidden />Acknowledge</button>
                    )}
                    <span className="muted text-sm">
                      {n.acks.length} acked{n.acks.length ? `: ${n.acks.map((a: any) => a.name).join(', ')}` : ''}
                      {!n.acks.length && n.acknowledged_at ? `, marked seen ${stamp(n.acknowledged_at)}` : ''}
                    </span>
                  </footer>
                </article>
              </li>
            ))}
          </ul>
        ) : <Empty title="You are up to date">Every note has your acknowledgement.</Empty>}
      </Panel>
    </>
  );
}

function Tracking({ d }: { d: any }) {
  if (!d.notes.length) return <Panel><Empty title="Nothing to track yet">Once notes are posted, this shows who has acknowledged each one.</Empty></Panel>;
  return (
    <Panel title="Who has acknowledged" note="Everyone active, apart from the person who posted the note">
      <div className="tbl-wrap"><table className="tbl">
        <thead><tr><th scope="col">Note</th><th scope="col">Acknowledged</th><th scope="col">Not yet</th></tr></thead>
        <tbody>{d.notes.map((n: any) => {
          const want = expected(n, d.people);
          const acked = new Set(n.acks.map((a: any) => a.user_id));
          const waiting = want.filter((u: any) => !acked.has(u.id));
          return (
            <tr key={n.id}>
              <td className="desc"><span className="ref">{n.ref}</span> <span className="sub">{n.code || GENERAL}, {stamp(n.created_at)}</span>
                <div className="sub" style={{ maxWidth: '48ch', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.body || 'Attachments only'}</div></td>
              <td>
                <div className={`text-sm ${want.length && n.acks.length >= want.length ? 'ok' : 'muted'}`}>{n.acks.length} of {want.length}</div>
                {n.acks.map((a: any) => <div key={a.user_id}>{a.name} <span className="sub">{stamp(a.at)}</span></div>)}
              </td>
              <td>{waiting.length ? waiting.map((u: any) => <div key={u.id}>{u.name}</div>) : <span className="ok">Everyone has</span>}</td>
            </tr>
          );
        })}</tbody>
      </table></div>
    </Panel>
  );
}

export default function SiteNotes() {
  const { q, toast, reloadMeta, user } = useScope();
  const s = useApi(q('site-notes'));
  const [tab, setTab] = useTab(['notes', 'tracking'], 'view');
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const ack = async (n: any) => {
    setBusy(n.id);
    try { await api(`site-notes/${n.id}/ack`, { method: 'POST' }); toast(`${n.ref} acknowledged.`); s.reload(); reloadMeta(); } catch (e: any) { toast(e.message, 'bad'); } finally { setBusy(null); }
  };
  const waiting = s.data ? waitingOn(s.data.notes, user.username).length : null;
  return (
    <Page title="Site notes" sub="Broadcast messages to everyone on site. Each person acknowledges a note once they have read it."
      actions={<button className="btn primary" onClick={() => setAdding(true)}><Plus aria-hidden />New note</button>}>
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'notes', label: 'Notes', n: waiting },
        { key: 'tracking', label: 'Ack tracking' },
      ]} />
      <TabPanel k={tab}>
        <Load s={s}>
          {(d) => tab === 'notes' ? <Feed d={{ ...d, me_username: user.username }} onAck={ack} busy={busy} /> : <Tracking d={d} />}
        </Load>
      </TabPanel>
      {adding && <NewNote onClose={() => setAdding(false)} onDone={() => { setAdding(false); s.reload(); }} />}
    </Page>
  );
}
