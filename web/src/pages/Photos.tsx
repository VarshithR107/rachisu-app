import { useMemo, useState } from 'react';
import { ExternalLink, MapPin, Receipt, Trash2, Upload } from 'lucide-react';
import { api, useApi, useScope } from '../api';
import { Empty, Field, Load, Modal, Page, Panel, useForm } from '../components/ui';
import { Facets } from '../components/table';
import { date, daysBetween, num, todayIso } from '../lib/format';
import { FilePicker, stamp, toUploads } from './Capture';

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** "Today · Sun, 29 Nov 2026" */
function dayLabel(day: string) {
  const wd = WEEKDAY[new Date(`${day}T12:00:00`).getDay()];
  const d = daysBetween(day, todayIso());
  const lead = d === 0 ? 'Today · ' : d === 1 ? 'Yesterday · ' : '';
  return `${lead}${wd}, ${date(day)}`;
}
const place = (p: any) => (p.lat != null && p.lng != null ? `${Number(p.lat).toFixed(5)}, ${Number(p.lng).toFixed(5)}` : '');

function UploadPhotos({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { meta, project, toast } = useScope();
  const f = useForm({ project_id: project ? String(project) : '', caption: '' });
  const [files, setFiles] = useState<File[]>([]);
  const [loc, setLoc] = useState<{ lat: number; lng: number; accuracy: number } | null>(null);
  const [locNote, setLocNote] = useState('');
  const [progress, setProgress] = useState('');
  const askLocation = (on: boolean) => {
    if (!on) { setLoc(null); setLocNote(''); return; }
    if (!navigator.geolocation) { setLocNote('This browser cannot share a location.'); return; }
    setLocNote('Finding your location');
    navigator.geolocation.getCurrentPosition(
      (p) => { setLoc({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }); setLocNote(`Location added, within about ${Math.round(p.coords.accuracy)} m.`); },
      () => { setLoc(null); setLocNote('Location was not shared. The photos will be saved without it.'); },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };
  // one photo per request keeps each one well under the upload limit
  const save = () => f.run(async () => {
    if (!files.length) throw new Error('Choose at least one photo.');
    const ups = await toUploads(files, true);
    for (let i = 0; i < ups.length; i++) {
      setProgress(`Uploading ${i + 1} of ${ups.length}`);
      await api('photos', { body: { ...f.v, ...(loc || {}), files: [ups[i]] } });
    }
    setProgress('');
    toast(`${ups.length} ${ups.length === 1 ? 'photo' : 'photos'} added to the log.`);
    onDone();
  });
  return (
    <Modal title="Upload photos" onClose={onClose} footer={<>
      {progress && <span className="muted" style={{ marginRight: 'auto' }} aria-live="polite">{progress}</span>}
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" onClick={save} disabled={f.busy}>Upload photos</button>
    </>}>
      {f.error && <div className="err" role="alert">{f.error}</div>}
      <div className="form">
        <FilePicker files={files} onChange={setFiles} imagesOnly label="Add site photos" />
        <Field label="Project"><select value={f.v.project_id} onChange={f.set('project_id')}><option value="">General, no project</option>{meta.projects.map((p: any) => <option key={p.id} value={p.id}>{p.code}</option>)}</select></Field>
        <Field label="Caption" hint="Optional, applies to every photo in this upload"><input value={f.v.caption} onChange={f.set('caption')} maxLength={500} /></Field>
        <div className="full">
          <label className="inline-flex items-center gap-2"><input type="checkbox" checked={!!loc || locNote === 'Finding your location'} onChange={(e) => askLocation(e.target.checked)} /> Add my current location</label>
          {locNote && <p className="muted m-0 mt-1" aria-live="polite">{locNote}</p>}
        </div>
      </div>
    </Modal>
  );
}

function Viewer({ p, canDelete, onClose, onBill, onDelete }: { p: any; canDelete: boolean; onClose: () => void; onBill: () => void; onDelete: () => void }) {
  const src = `/files/${p.path}`;
  return (
    <Modal wide title={p.caption || `Photo ${p.id}`} onClose={onClose} footer={<>
      {canDelete && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={onDelete}><Trash2 aria-hidden />Delete photo</button>}
      <a className="btn" href={src} target="_blank" rel="noreferrer"><ExternalLink aria-hidden />Open full size</a>
      <button className="btn" onClick={onBill}><Receipt aria-hidden />It's a bill</button>
    </>}>
      <img src={src} alt={p.caption || `Site photo ${p.id}`} className="block w-full rounded-md border border-rule bg-surface-2 object-contain" style={{ maxHeight: '68vh' }} />
      <p className="mt-3 mb-0">
        <strong>{p.uploader}</strong>, {stamp(p.created_at)}. Photo {p.id}{p.code ? `, ${p.code}` : ', general'}.
        {' '}{place(p) ? <>Taken at {place(p)}{p.accuracy ? `, within about ${Math.round(p.accuracy)} m` : ''}.</> : 'No location.'}
        {p.from_capture && <> Moved from {p.from_capture}.</>}
      </p>
    </Modal>
  );
}

export default function Photos() {
  const { q, toast } = useScope();
  const s = useApi(q('photos'));
  const [who, setWho] = useState('all');
  const [adding, setAdding] = useState(false);
  const [viewing, setViewing] = useState<any | null>(null);
  const [daysShown, setDaysShown] = useState(10);

  const all: any[] = useMemo(() => s.data?.photos || [], [s.data]);
  const people = useMemo(() => {
    const m = new Map<string, { key: string; label: string; n: number }>();
    for (const p of all) { const e = m.get(p.created_by) || { key: p.created_by, label: p.uploader, n: 0 }; e.n++; m.set(p.created_by, e); }
    return [...m.values()].sort((a, b) => b.n - a.n);
  }, [all]);
  const shown = who === 'all' ? all : all.filter((p) => p.created_by === who);
  const days = useMemo(() => {
    const m = new Map<string, any[]>();
    for (const p of shown) { const d = String(p.created_at).slice(0, 10); if (!m.has(d)) m.set(d, []); m.get(d)!.push(p); }
    return [...m.entries()];
  }, [shown]);
  const located = shown.filter((p) => p.lat != null).length;

  const toBill = async (p: any) => {
    try { const r = await api(`photos/${p.id}/bill`, { method: 'POST' }); toast(`Moved to the quick capture queue as ${r.ref}.`); setViewing(null); s.reload(); } catch (e: any) { toast(e.message, 'bad'); }
  };
  const remove = async (p: any) => {
    if (!window.confirm('Delete this photo? It cannot be brought back.')) return;
    try { await api(`photos/${p.id}`, { method: 'DELETE' }); toast('Photo deleted.'); setViewing(null); s.reload(); } catch (e: any) { toast(e.message, 'bad'); }
  };
  const canDelete = (p: any) => s.data?.can_delete_all || p.created_by === s.data?.me;

  return (
    <Page title="Photos"
      sub={s.data ? `${num(shown.length)} across ${num(days.length)} ${days.length === 1 ? 'day' : 'days'}, ${num(located)} with location.` : 'The site photo log.'}
      actions={<button className="btn primary" onClick={() => setAdding(true)}><Upload aria-hidden />Upload photos</button>}>
      {people.length > 1 && (
        <Facets label="Uploaded by" value={who} onChange={(v) => { setWho(v); setDaysShown(10); }}
          options={[{ key: 'all', label: 'Everyone', n: all.length }, ...people]} />
      )}
      <Load s={s}>
        {() => days.length ? (
          <>
            {days.slice(0, daysShown).map(([day, list]) => (
              <Panel key={day} title={dayLabel(day)} note={`${list.length} ${list.length === 1 ? 'photo' : 'photos'}`}>
                <ul className="m-0 grid list-none gap-3 p-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))' }}>
                  {list.map((p) => (
                    <li key={p.id} className="flex min-w-0 flex-col gap-1">
                      <button type="button" className="block cursor-pointer overflow-hidden rounded-md border border-rule bg-surface-2 p-0" onClick={() => setViewing(p)} aria-label={`View photo ${p.id}${p.caption ? `, ${p.caption}` : ''}`}>
                        <img src={`/files/${p.path}`} alt="" loading="lazy" className="block w-full object-cover" style={{ aspectRatio: '4 / 3' }} />
                      </button>
                      <div className="text-sm">
                        <span className="text-ink">{p.uploader}</span> <span className="muted">{String(p.created_at).slice(11, 16)} · #{p.id}{p.code ? ` · ${p.code}` : ''}</span>
                      </div>
                      {p.caption && <div className="truncate text-sm text-ink-2" title={p.caption}>{p.caption}</div>}
                      <div className="muted inline-flex items-center gap-1 text-xs">{place(p) ? <><MapPin aria-hidden size={12} />{place(p)}</> : 'No location'}</div>
                      <div className="flex flex-wrap gap-1">
                        <button className="btn quiet sm" onClick={() => setViewing(p)}>View</button>
                        <button className="btn quiet sm" onClick={() => toBill(p)}><Receipt aria-hidden />It's a bill</button>
                      </div>
                    </li>
                  ))}
                </ul>
              </Panel>
            ))}
            {days.length > daysShown && (
              <div className="flex justify-center"><button className="btn" onClick={() => setDaysShown((n) => n + 10)}>Show 10 more days</button></div>
            )}
          </>
        ) : (
          <Panel><Empty title="No photos yet">Upload site photos to start the log. Each one keeps who took it, when, and where if you allow location.</Empty></Panel>
        )}
      </Load>
      {adding && <UploadPhotos onClose={() => setAdding(false)} onDone={() => { setAdding(false); s.reload(); }} />}
      {viewing && <Viewer p={viewing} canDelete={!!canDelete(viewing)} onClose={() => setViewing(null)} onBill={() => toBill(viewing)} onDelete={() => remove(viewing)} />}
    </Page>
  );
}
