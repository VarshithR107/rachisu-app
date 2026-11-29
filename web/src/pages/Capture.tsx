import { DragEvent, useEffect, useRef, useState } from 'react';
import { Camera, FileText, ImagePlus, Mic, Square, Trash2, Upload, X } from 'lucide-react';
import { api, useApi, useScope } from '../api';
import { Empty, Field, Load, Modal, Page, Panel, Pill, TabPanel, Tabs, useForm, useTab } from '../components/ui';
import { date, daysBetween, inr, todayIso } from '../lib/format';

// ---------------------------------------------------------------- shared by Site notes, Photos and Quick capture

export type Sendable = { name: string; data: string };
type Stored = { id: number; kind: string; path: string; name: string; mime: string; size: number };

const fileUrl = (path: string) => `/files/${path}`;
const isImage = (mime: string) => /^image\//.test(mime || '');

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('That file could not be read. Pick it again.'));
    r.readAsDataURL(blob);
  });
}

// phone photos run to several megabytes; a 2000px JPEG is plenty to read a bill or see the work
async function shrink(file: File): Promise<Sendable> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 1_200_000) return { name: file.name, data: await readAsDataUrl(file) };
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    return { name: file.name.replace(/\.\w+$/, '') + '.jpg', data: c.toDataURL('image/jpeg', 0.85) };
  } catch {
    return { name: file.name, data: await readAsDataUrl(file) };
  }
}

/** Reads picked files into uploads, refusing anything the server would turn down anyway. */
export async function toUploads(files: File[], imagesOnly = false): Promise<Sendable[]> {
  const ok = imagesOnly ? /^image\/(jpeg|png|webp)$/ : /^(image\/(jpeg|png|webp)|application\/pdf)$/;
  const badOne = files.find((f) => !ok.test(f.type));
  if (badOne) throw new Error(`${badOne.name} is not ${imagesOnly ? 'a JPG, PNG or WEBP photo' : 'a photo or PDF'}.`);
  const out = await Promise.all(files.map(shrink));
  const total = out.reduce((s, u) => s + u.data.length, 0);
  if (total > 22_000_000) throw new Error('These files are too large to send together. Send fewer at a time.');
  return out;
}

/** "just now", "40 min ago", "3 days ago": how old a timestamp is, next to its date. */
export function ago(ts: string): string {
  const t = new Date(String(ts).replace(' ', 'T')).getTime();
  if (!Number.isFinite(t)) return '';
  const min = Math.round((Date.now() - t) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${Math.round(min / 60)} h ago`;
  const d = daysBetween(String(ts).slice(0, 10), todayIso());
  if (d <= 1) return 'yesterday';
  if (d < 60) return `${d} days ago`;
  return `${Math.round(d / 30)} months ago`;
}
/** 24 Nov 2026, 17:40 */
export const stamp = (ts: string) => `${date(ts)}, ${String(ts || '').slice(11, 16)}`;

/** A drop zone and file picker. Keeps the picked files until the form is sent. */
export function FilePicker({ files, onChange, imagesOnly, label }: { files: File[]; onChange: (f: File[]) => void; imagesOnly?: boolean; label: string }) {
  const [over, setOver] = useState(false);
  const accept = imagesOnly ? 'image/jpeg,image/png,image/webp' : 'image/jpeg,image/png,image/webp,application/pdf';
  const add = (list: FileList | null) => { if (list?.length) onChange([...files, ...Array.from(list)]); };
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); };
  return (
    <div className="full">
      <label
        className={`flex flex-col items-center justify-center gap-1 rounded-md border-2 border-dashed p-5 text-center cursor-pointer focus-within:border-blue ${over ? 'border-blue bg-surface-2' : 'border-rule'}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}>
        <ImagePlus aria-hidden className="text-ink-3" />
        <span className="text-ink">{label}</span>
        <span className="muted">Drop files here, or tap to pick or take a photo. {imagesOnly ? 'JPG, PNG or WEBP.' : 'Photos or PDFs.'}</span>
        <input className="sr-only" type="file" multiple accept={accept} onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      </label>
      {files.length > 0 && (
        <ul className="m-0 mt-2 flex list-none flex-wrap gap-2 p-0" aria-label="Picked files">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="chip inline-flex items-center gap-1">
              {f.type === 'application/pdf' ? <FileText aria-hidden size={14} /> : <Camera aria-hidden size={14} />}
              <span className="max-w-[22ch] truncate">{f.name}</span>
              <button type="button" className="btn quiet sm" aria-label={`Remove ${f.name}`} onClick={() => onChange(files.filter((_, j) => j !== i))}><X aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Records a short voice note in the browser. Nothing leaves the machine until the form is sent. */
export function VoiceNote({ value, onChange }: { value: Sendable | null; onChange: (u: Sendable | null) => void }) {
  const [rec, setRec] = useState<MediaRecorder | null>(null);
  const [secs, setSecs] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const timer = useRef<number>();
  const supported = typeof window !== 'undefined' && 'MediaRecorder' in window && !!navigator.mediaDevices?.getUserMedia;
  useEffect(() => () => { window.clearInterval(timer.current); rec?.stream.getTracks().forEach((t) => t.stop()); }, [rec]);

  const start = async () => {
    setErr(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ['audio/webm', 'audio/ogg'].find((t) => MediaRecorder.isTypeSupported(t));
      const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      r.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        window.clearInterval(timer.current);
        const bare = (r.mimeType || type || 'audio/webm').split(';')[0];
        if (!/^audio\/(webm|ogg)$/.test(bare)) { setErr('This browser records in a format the office cannot store. Try Chrome or Firefox.'); return; }
        onChange({ name: `Voice note ${new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`, data: await readAsDataUrl(new Blob(chunks, { type: bare })) });
      };
      r.start();
      setSecs(0);
      timer.current = window.setInterval(() => setSecs((s) => s + 1), 1000);
      setRec(r);
    } catch {
      setErr('The microphone is blocked. Allow it in the browser, then try again.');
    }
  };
  const stop = () => { rec?.stop(); setRec(null); };

  if (!supported) return <p className="muted full">Voice notes need a browser that can record audio.</p>;
  return (
    <div className="full flex flex-wrap items-center gap-2">
      {rec ? (
        <button type="button" className="btn danger" onClick={stop}><Square aria-hidden />Stop recording <span aria-live="polite">{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, '0')}</span></button>
      ) : value ? (
        <>
          <audio controls src={value.data} className="max-w-full" aria-label="Recorded voice note" />
          <button type="button" className="btn quiet sm" onClick={() => onChange(null)}><Trash2 aria-hidden />Remove voice note</button>
        </>
      ) : (
        <button type="button" className="btn" onClick={start}><Mic aria-hidden />Record a voice note</button>
      )}
      {err && <span className="err m-0" role="alert">{err}</span>}
    </div>
  );
}

/** Saved attachments: photos as thumbnails, PDFs as links, voice notes as players. */
export function Attachments({ files, size = 88 }: { files: Stored[]; size?: number }) {
  if (!files?.length) return null;
  return (
    <div className="mt-2 flex flex-wrap items-start gap-2">
      {files.map((f) =>
        f.kind === 'voice' || /^audio\//.test(f.mime) ? (
          <audio key={f.id} controls preload="none" src={fileUrl(f.path)} className="max-w-full" aria-label={f.name} />
        ) : isImage(f.mime) ? (
          <a key={f.id} href={fileUrl(f.path)} target="_blank" rel="noreferrer" title={f.name}>
            <img src={fileUrl(f.path)} alt={f.name} loading="lazy" width={size} height={size} className="block rounded-sm border border-rule object-cover" style={{ width: size, height: size }} />
          </a>
        ) : (
          <a key={f.id} href={fileUrl(f.path)} target="_blank" rel="noreferrer" className="btn sm"><FileText aria-hidden />{f.name}</a>
        ),
      )}
    </div>
  );
}

// ---------------------------------------------------------------- quick capture

const TYPES = ['MATERIAL', 'SERVICE', 'NON-BILLABLE'];
const typeLabel = (t: string) => ({ MATERIAL: 'Material', SERVICE: 'Service', 'NON-BILLABLE': 'Non-billable' } as any)[t] || t;

function NewCapture({ onSaved }: { onSaved: () => void }) {
  const { meta, project, toast } = useScope();
  const f = useForm({ project_id: project ? String(project) : '', note: '' });
  const [files, setFiles] = useState<File[]>([]);
  const [voice, setVoice] = useState<Sendable | null>(null);
  const save = () => f.run(async () => {
    if (!files.length) throw new Error('Add a photo or PDF of the bill.');
    const r = await api('captures', { body: { ...f.v, files: await toUploads(files), voice } });
    toast(`Saved to the queue as ${r.ref}.`);
    setFiles([]); setVoice(null); f.setV((s) => ({ ...s, note: '' }));
    onSaved();
  });
  return (
    <Panel title="Capture a bill" pad>
      {f.error && <div className="err" role="alert">{f.error}</div>}
      <div className="form">
        <FilePicker files={files} onChange={setFiles} label="Add photos or PDFs of the bill" />
        <Field label="Project" hint="Leave it for later if you are not sure">
          <select value={f.v.project_id} onChange={f.set('project_id')}>
            <option value="">Not decided yet</option>
            {meta.projects.map((p: any) => <option key={p.id} value={p.id}>{p.code}</option>)}
          </select>
        </Field>
        <Field label="Quick note" hint="Vendor, what it was for, anything to remember">
          <input value={f.v.note} onChange={f.set('note')} maxLength={2000} />
        </Field>
        <VoiceNote value={voice} onChange={setVoice} />
      </div>
      <button className="btn primary mt-4" onClick={save} disabled={f.busy}><Upload aria-hidden />{f.busy ? 'Saving' : 'Save to queue'}</button>
    </Panel>
  );
}

function Convert({ c, onClose, onDone }: { c: any; onClose: () => void; onDone: () => void }) {
  const { meta, project, toast, reloadMeta } = useScope();
  const f = useForm({
    project_id: String(c.project_id || project || meta.projects[0]?.id || ''), vendor_id: '', bill_date: todayIso(), invoice_no: '', type: 'MATERIAL',
    description: c.note || '', hsn: '', unit: 'lot', amount: '', gst_pct: '18',
  });
  const total = Number(f.v.amount) || 0;
  const gstPct = Number(f.v.gst_pct) || 0;
  // the bill shows the total with GST; the expense form wants the rate before GST
  const rate = total / (1 + gstPct / 100);
  const pickHsn = (code: string) => {
    const h = meta.hsn.find((x: any) => x.code === code);
    f.setV((s) => ({ ...s, hsn: code, description: s.description || (h ? h.description : ''), unit: h ? h.unit : s.unit, gst_pct: h ? String(h.gst_pct) : s.gst_pct }));
  };
  const save = () => f.run(async () => {
    if (!(total > 0)) throw new Error('Enter the bill total, with GST.');
    const r = await api('expenses', { body: { project_id: f.v.project_id, vendor_id: f.v.vendor_id, bill_date: f.v.bill_date, invoice_no: f.v.invoice_no, type: f.v.type,
      description: f.v.description, hsn: f.v.hsn || null, qty: 1, unit: f.v.unit || 'lot', rate: Math.round(rate * 1e6) / 1e6, gst_pct: gstPct } });
    try {
      await api(`captures/${c.id}/processed`, { body: { entry_id: r.entry_id } });
    } catch (e: any) {
      throw Object.assign(new Error(`The bill was entered as ${r.entry_id}, but ${c.ref} could not be taken off the queue: ${e.message}`), { cause: e });
    }
    toast(`Bill entered as ${r.entry_id}. It now waits for approval.`);
    reloadMeta();
    onDone();
  });
  const img = c.files.find((x: Stored) => isImage(x.mime));
  const pdf = c.files.find((x: Stored) => x.mime === 'application/pdf');
  return (
    <Modal wide title={`Convert ${c.ref} to an expense`} onClose={onClose} footer={<>
      <span className="muted" style={{ marginRight: 'auto' }}>Before GST {inr(rate, true)}, GST {inr(total - rate, true)}</span>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" onClick={save} disabled={f.busy}>Enter bill</button>
    </>}>
      {f.error && <div className="err" role="alert">{f.error}</div>}
      <div className="grid2">
        <div>
          {img ? (
            <a href={fileUrl(img.path)} target="_blank" rel="noreferrer"><img src={fileUrl(img.path)} alt={`Bill photo for ${c.ref}`} className="block w-full rounded-md border border-rule object-contain" style={{ maxHeight: '45vh' }} /></a>
          ) : pdf ? (
            <a className="btn" href={fileUrl(pdf.path)} target="_blank" rel="noreferrer"><FileText aria-hidden />Open the bill PDF</a>
          ) : <p className="muted">No photo on this capture.</p>}
          {c.note && <p className="mt-2">{c.note}</p>}
          <Attachments files={c.files.filter((x: Stored) => x !== img)} size={64} />
        </div>
        <div className="form">
          <Field label="Project"><select value={f.v.project_id} onChange={f.set('project_id')}>{meta.projects.map((p: any) => <option key={p.id} value={p.id}>{p.code}</option>)}</select></Field>
          <Field label="Vendor"><select value={f.v.vendor_id} onChange={f.set('vendor_id')}><option value="">Choose a vendor</option>{meta.vendors.filter((v: any) => v.kind !== 'contractor' && v.status === 'approved').map((v: any) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></Field>
          <Field label="Bill date"><input type="date" max={todayIso()} value={f.v.bill_date} onChange={f.set('bill_date')} /></Field>
          <Field label="Invoice number" hint="As printed on the bill"><input value={f.v.invoice_no} onChange={f.set('invoice_no')} /></Field>
          <Field label="Bill total, with GST" suffix="₹"><input inputMode="decimal" value={f.v.amount} onChange={f.set('amount')} /></Field>
          <Field label="GST" suffix="%"><select value={f.v.gst_pct} onChange={f.set('gst_pct')}>{['0', '5', '12', '18', '28'].map((g) => <option key={g}>{g}</option>)}</select></Field>
          <Field label="Type"><select value={f.v.type} onChange={f.set('type')}>{TYPES.map((t) => <option key={t} value={t}>{typeLabel(t)}</option>)}</select></Field>
          <Field label="Material or service"><select value={f.v.hsn} onChange={(e) => pickHsn(e.target.value)}><option value="">Optional, from the HSN list</option>{meta.hsn.map((h: any) => <option key={h.code} value={h.code}>{h.description} ({h.code})</option>)}</select></Field>
          <Field label="Description" full><input value={f.v.description} onChange={f.set('description')} /></Field>
        </div>
      </div>
    </Modal>
  );
}

const Thumb = ({ c }: { c: any }) => {
  const img = c.files.find((x: Stored) => isImage(x.mime));
  if (img) return <a href={fileUrl(img.path)} target="_blank" rel="noreferrer"><img src={fileUrl(img.path)} alt={`Bill photo for ${c.ref}`} loading="lazy" className="block rounded-sm border border-rule object-cover" style={{ width: 56, height: 56 }} /></a>;
  const pdf = c.files.find((x: Stored) => x.mime === 'application/pdf');
  if (pdf) return <a href={fileUrl(pdf.path)} target="_blank" rel="noreferrer" className="icon-btn" aria-label={`Open the PDF for ${c.ref}`}><FileText /></a>;
  return <span className="muted">None</span>;
};

const OUTCOME: Record<string, { s: string; label: string }> = {
  processed: { s: 'done', label: 'Expense entered' }, moved: { s: 'opened', label: 'Moved to photos' }, discarded: { s: 'cancelled', label: 'Discarded' },
};

export default function Capture() {
  const { q, toast } = useScope();
  const s = useApi(q('captures'));
  const [tab, setTab] = useTab(['queue', 'history']);
  const [converting, setConverting] = useState<any | null>(null);
  const act = async (c: any, path: string, done: string, ask?: string) => {
    if (ask && !window.confirm(ask)) return;
    try { await api(`captures/${c.id}/${path}`, { method: 'POST' }); toast(done); s.reload(); } catch (e: any) { toast(e.message, 'bad'); }
  };
  return (
    <Page title="Quick capture" sub="Snap bills on the go. Upload photos now, then turn them into expenses when you are ready.">
      <NewCapture onSaved={s.reload} />
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'queue', label: 'Active queue', n: s.data?.queue.length ?? null },
        { key: 'history', label: 'History', n: s.data?.history.length ?? null },
      ]} />
      <TabPanel k={tab}>
        <Panel>
          <Load s={s}>
            {(d) => tab === 'queue' ? (d.queue.length ? (
              <div className="tbl-wrap free"><table className="tbl">
                <thead><tr><th scope="col">Capture</th><th scope="col">Bill</th><th scope="col">Note</th><th scope="col">Saved by</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>{d.queue.map((c: any) => (
                  <tr key={c.id}>
                    <td className="ref">{c.ref}<div className="sub">{c.code || 'No project yet'}</div></td>
                    <td><Thumb c={c} /></td>
                    <td className="desc">{c.note || <span className="muted">No note</span>}<Attachments files={c.files.filter((x: Stored) => x.kind === 'voice')} /></td>
                    <td className="nowrap">{c.who}<div className="sub">{stamp(c.created_at)}, {ago(c.created_at)}</div></td>
                    <td>
                      <div className="flex flex-wrap justify-end gap-2">
                        <button className="btn sm" onClick={() => setConverting(c)}>Convert to expense</button>
                        <button className="btn quiet sm" onClick={() => act(c, 'photos', `${c.ref} moved to photos.`)}>Not a bill, move to photos</button>
                        <button className="btn danger sm" onClick={() => act(c, 'discard', `${c.ref} discarded.`, `Discard ${c.ref}? Its files will be deleted.`)}>Discard</button>
                      </div>
                    </td>
                  </tr>
                ))}</tbody>
              </table></div>
            ) : <Empty title="The queue is empty">Snap a bill above and save it to the queue. You can turn it into an expense later.</Empty>) : (d.history.length ? (
              <div className="tbl-wrap free"><table className="tbl">
                <thead><tr><th scope="col">Capture</th><th scope="col">Bill</th><th scope="col">Note</th><th scope="col">Outcome</th><th scope="col">Done by</th></tr></thead>
                <tbody>{d.history.map((c: any) => (
                  <tr key={c.id}>
                    <td className="ref">{c.ref}<div className="sub">{c.code || 'No project'}</div></td>
                    <td><Thumb c={c} /></td>
                    <td className="desc">{c.note || <span className="muted">No note</span>}<div className="sub">Saved by {c.who}, {date(c.created_at)}</div></td>
                    <td><Pill s={OUTCOME[c.status]?.s || c.status} label={OUTCOME[c.status]?.label} />{c.expense_ref && <div className="sub">{c.expense_ref}</div>}</td>
                    <td className="nowrap">{c.done_by}<div className="sub">{c.done_at ? stamp(c.done_at) : ''}</div></td>
                  </tr>
                ))}</tbody>
              </table></div>
            ) : <Empty title="Nothing processed yet">Captures you convert, move to photos or discard are listed here.</Empty>)}
          </Load>
        </Panel>
      </TabPanel>
      {converting && <Convert c={converting} onClose={() => setConverting(null)} onDone={() => { setConverting(null); s.reload(); }} />}
    </Page>
  );
}
