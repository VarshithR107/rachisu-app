import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronRight, ExternalLink, FileText, Image as ImageIcon, PenLine, Search, Trash2, Upload } from 'lucide-react';
import { api, useApi, useScope } from '../api';
import { Empty, Field, Load, Modal, Page, Panel, useForm } from '../components/ui';
import { countBy, Facets } from '../components/table';
import { date, num, todayIso } from '../lib/format';

const OWNERS: { key: string; label: string }[] = [
  { key: 'company', label: 'Company' }, { key: 'project', label: 'Project' }, { key: 'vendor', label: 'Vendor' },
  { key: 'worker', label: 'Worker' }, { key: 'invoice', label: 'Invoice' },
];
const CATEGORIES = ['GST certificate', 'Agreement', 'PAN card', 'Invoice', 'Bill', 'Receipt', 'Drawing', 'Letter',
  'Proforma invoice', 'Work order', 'E-way bill', 'Other'];
const TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const MAX = 20 * 1024 * 1024;

type Doc = Record<string, any> & { id: number; title: string; owner_type: string; category: string; history: Doc[] };

const ownerLabel = (k: string) => OWNERS.find((o) => o.key === k)?.label || k;
/** Who a document belongs to, in words. */
function belongsTo(d: Doc) {
  if (d.owner_type === 'project') return d.project_code ? `${d.project_code}` : 'Project';
  if (d.owner_type === 'vendor') return d.vendor_name || 'Vendor';
  if (d.owner_type === 'worker') return d.worker_name ? `${d.worker_name}${d.worker_code ? `, ${d.worker_code}` : ''}` : 'Worker';
  if (d.owner_type === 'invoice') return [`Invoice ${d.invoice_no}`, d.vendor_name, d.project_code].filter(Boolean).join(', ');
  return 'Company';
}
const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const sameOwner = (d: Doc, v: Record<string, any>) => {
  if (d.owner_type !== v.owner_type) return false;
  if (v.owner_type === 'project') return String(d.project_id) === String(v.project_id);
  if (v.owner_type === 'vendor') return String(d.vendor_id) === String(v.vendor_id);
  if (v.owner_type === 'worker') return String(d.worker_id) === String(v.worker_id);
  if (v.owner_type === 'invoice') return String(d.invoice_no || '').toLowerCase() === String(v.invoice_no || '').trim().toLowerCase()
    && String(d.vendor_id || '') === String(v.vendor_id || '') && String(d.project_id || '') === String(v.project_id || '');
  return true;
};
const readAsDataUrl = (f: File) => new Promise<string>((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result));
  r.onerror = () => no(new Error('The file could not be read. Pick it again.'));
  r.readAsDataURL(f);
});
/** Turns "Scan_GST-cert_2024.pdf" into "Scan GST cert 2024" as a starting title. */
const titleFrom = (name: string) => name.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').trim();

function fileProblem(f: File | null) {
  if (!f) return 'Choose a file to upload.';
  if (!TYPES.includes(f.type)) return 'Only PDF, JPG, PNG or WEBP files can be stored here.';
  if (f.size > MAX) return 'That file is over 20 MB.';
  return null;
}

function UploadForm({ initialFile, docs, workers, onClose, onSaved }: {
  initialFile: File | null; docs: Doc[]; workers: any[]; onClose: () => void; onSaved: () => void;
}) {
  const { meta, project, toast } = useScope();
  const [file, setFile] = useState<File | null>(initialFile);
  const [over, setOver] = useState(false);
  const pick = useRef<HTMLInputElement>(null);
  const f = useForm({
    title: initialFile ? titleFrom(initialFile.name) : '', owner_type: project ? 'project' : 'company', project_id: project ? String(project) : '',
    vendor_id: '', worker_id: '', invoice_no: '', category: 'Other', doc_date: '', ref_no: '', notes: '',
  });
  const [clash, setClash] = useState<Doc | { title: string; revision?: number } | null>(null);
  const choose = (x: File | null) => {
    if (!x) return;
    setFile(x);
    if (!f.v.title) f.setV((s) => ({ ...s, title: titleFrom(x.name) }));
  };
  const send = (replace: boolean) => f.run(async () => {
    const p = fileProblem(file);
    if (p) throw new Error(p);
    if (!f.v.title.trim()) throw new Error('Give the document a title.');
    if (!replace) {
      const twin = docs.find((d) => d.title.trim().toLowerCase() === f.v.title.trim().toLowerCase() && sameOwner(d, f.v));
      if (twin) { setClash(twin); return; }
    }
    try {
      const r = await api('documents', { body: { ...f.v, replace, file: { name: file!.name, data_url: await readAsDataUrl(file!) } } });
      toast(r.revision > 1 ? `Stored as revision ${r.revision}. The earlier file is kept.` : 'Document stored');
      onSaved();
    } catch (e: any) {
      // someone else stored the same title meanwhile: ask, as for a clash found here
      if (/already stored/.test(e.message)) { setClash({ title: f.v.title }); return; }
      throw e;
    }
  });
  const o = f.v.owner_type;
  return (
    <Modal wide title="Upload a document" onClose={onClose} footer={clash ? (<>
      <span style={{ marginRight: 'auto' }} role="alert">
        <strong>{clash.title}</strong> is already stored for this owner{clash.revision ? ` (revision ${clash.revision})` : ''}. Replace it? The old file is kept as a previous revision.
      </span>
      <button className="btn" onClick={() => setClash(null)}>No</button>
      <button className="btn primary" disabled={f.busy} onClick={() => { setClash(null); send(true); }}>Yes, replace</button>
    </>) : (<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={f.busy} onClick={() => send(false)}><Upload aria-hidden />{f.busy ? 'Uploading' : 'Upload document'}</button>
    </>)}>
      {f.error && <div className="err" role="alert">{f.error}</div>}
      <div className="form">
        <div className="full">
          <input ref={pick} type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp" hidden
            onChange={(e) => choose(e.target.files?.[0] || null)} />
          <button type="button" onClick={() => pick.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); choose(e.dataTransfer.files?.[0] || null); }}
            style={{
              width: '100%', minHeight: 92, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12, padding: 16, cursor: 'pointer',
              border: `1.5px dashed ${over ? 'var(--blue)' : 'var(--rule-strong)'}`, borderRadius: 'var(--r)',
              background: over ? 'var(--blue-soft)' : 'var(--surface-2)', color: 'var(--ink-2)', textAlign: 'left',
            }}>
            {file ? (file.type.startsWith('image/') ? <ImageIcon aria-hidden /> : <FileText aria-hidden />) : <Upload aria-hidden />}
            {file
              ? <span><strong style={{ color: 'var(--ink)' }}>{file.name}</strong><br /><span className="muted">{size(file.size)}. Click to pick a different file.</span></span>
              : <span><strong style={{ color: 'var(--ink)' }}>Drop a file here or click to choose</strong><br /><span className="muted">PDF, JPG, PNG or WEBP, up to 20 MB</span></span>}
          </button>
          {file && fileProblem(file) && <div className="err" role="alert" style={{ marginTop: 8 }}>{fileProblem(file)}</div>}
        </div>
        <Field label="Title" full><input value={f.v.title} onChange={f.set('title')} placeholder="For example, GST certificate Kerala" /></Field>
        <Field label="Belongs to">
          <select value={o} onChange={f.set('owner_type')}>{OWNERS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select>
        </Field>
        {o === 'project' && <Field label="Project"><select value={f.v.project_id} onChange={f.set('project_id')}><option value="">Choose a project</option>{meta.projects.map((p: any) => <option key={p.id} value={p.id}>{p.code}, {p.name.slice(0, 48)}</option>)}</select></Field>}
        {o === 'vendor' && <Field label="Vendor"><select value={f.v.vendor_id} onChange={f.set('vendor_id')}><option value="">Choose a vendor</option>{meta.vendors.map((v: any) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></Field>}
        {o === 'worker' && <Field label="Worker"><select value={f.v.worker_id} onChange={f.set('worker_id')}><option value="">Choose a worker</option>{workers.map((w: any) => <option key={w.id} value={w.id}>{w.name}{w.team ? `, ${w.team}` : ''}</option>)}</select></Field>}
        {o === 'invoice' && <>
          <Field label="Invoice number"><input value={f.v.invoice_no} onChange={f.set('invoice_no')} /></Field>
          <Field label="Vendor" hint="Optional"><select value={f.v.vendor_id} onChange={f.set('vendor_id')}><option value="">Not linked</option>{meta.vendors.map((v: any) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></Field>
          <Field label="Project" hint="Optional"><select value={f.v.project_id} onChange={f.set('project_id')}><option value="">Not linked</option>{meta.projects.map((p: any) => <option key={p.id} value={p.id}>{p.code}</option>)}</select></Field>
        </>}
        <Field label="Category"><select value={f.v.category} onChange={f.set('category')}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Document date" hint="The date printed on it"><input type="date" max={todayIso()} value={f.v.doc_date} onChange={f.set('doc_date')} /></Field>
        <Field label="Reference number" hint="GSTIN, PAN, work order or agreement number, so search finds it"><input value={f.v.ref_no} onChange={f.set('ref_no')} /></Field>
        <Field label="Notes" full><textarea value={f.v.notes} onChange={f.set('notes')} style={{ minHeight: 64 }} /></Field>
      </div>
    </Modal>
  );
}

function DocRow({ d, admin, onDelete }: { d: Doc; admin: boolean; onDelete: (d: Doc) => void }) {
  const [open, setOpen] = useState(false);
  const cell = (x: Doc, old = false) => (
    <tr key={x.id} style={old ? { background: 'var(--surface-2)' } : undefined}>
      <td style={{ minWidth: 180 }}>
        {old ? <span className="muted">Revision {x.revision}</span> : <strong>{x.title}</strong>}
        <div className="sub">{x.letter_id ? 'Approved letter' : `${x.file_name || ''}${x.size ? `, ${size(x.size)}` : ''}`}{!old && x.revision > 1 ? `, revision ${x.revision}` : ''}</div>
      </td>
      <td>{belongsTo(x)}{x.owner_type !== 'company' && <div className="sub">{ownerLabel(x.owner_type)}</div>}</td>
      <td className="nowrap">{date(x.doc_date) || <span className="muted">No date</span>}</td>
      <td>{x.ref_no || x.vendor_gstin || ''}{x.notes && <div className="sub">{x.notes}</div>}</td>
      <td className="nowrap">{date(String(x.uploaded_at || '').slice(0, 10))}<div className="sub">{x.uploaded_by}</div></td>
      <td className="nowrap">
        {x.letter_id
          ? <Link className="btn quiet sm" to={`/documents/letters?letter=${x.letter_id}`}><PenLine aria-hidden />Open letter</Link>
          : <a className="btn quiet sm" href={`/files/${x.file_path}`} target="_blank" rel="noreferrer"><ExternalLink aria-hidden />View</a>}
        {admin && <button className="icon-btn" onClick={() => onDelete(x)} aria-label={`Delete ${x.title}${old ? `, revision ${x.revision}` : ''}`}><Trash2 /></button>}
      </td>
    </tr>
  );
  return (
    <>
      {cell(d)}
      {d.history.length > 0 && (
        <tr><td colSpan={6} style={{ paddingTop: 0 }}>
          <button className="btn quiet sm" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}{open ? 'Hide' : 'Show'} previous revisions ({d.history.length})
          </button>
        </td></tr>
      )}
      {open && d.history.map((h) => cell(h, true))}
    </>
  );
}

export default function Documents() {
  const { user, toast } = useScope();
  const docs = useApi<{ documents: Doc[] }>('documents');
  const workers = useApi<any[]>('workers');
  const [sp, setSp] = useSearchParams();
  const owner = sp.get('owner') || 'all', cat = sp.get('cat') || 'all', proj = sp.get('project') || '', text = sp.get('q') || '';
  const setParam = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v && v !== 'all') n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const [upload, setUpload] = useState<{ file: File | null } | null>(null);
  const [dragging, setDragging] = useState(false);
  const admin = user.role === 'Admin';

  // a file dropped anywhere on the screen opens the upload form with it
  useEffect(() => {
    let depth = 0;
    const hasFile = (e: DragEvent) => Array.from(e.dataTransfer?.types || []).includes('Files');
    const enter = (e: DragEvent) => { if (!hasFile(e)) return; depth++; setDragging(true); };
    const leave = (e: DragEvent) => { if (!hasFile(e)) return; depth = Math.max(0, depth - 1); if (!depth) setDragging(false); };
    const overFn = (e: DragEvent) => { if (hasFile(e)) e.preventDefault(); };
    const drop = (e: DragEvent) => {
      if (!hasFile(e)) return;
      e.preventDefault(); depth = 0; setDragging(false);
      const fl = e.dataTransfer?.files?.[0];
      if (fl) setUpload((u) => u || { file: fl });
    };
    window.addEventListener('dragenter', enter); window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', overFn); window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter); window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', overFn); window.removeEventListener('drop', drop);
    };
  }, []);

  const all = useMemo(() => docs.data?.documents || [], [docs.data]);
  // each facet row counts what the other filters leave, so its numbers match what a click would show
  const matchText = (d: Doc) => {
    if (!text.trim()) return true;
    const hay = [d.title, d.file_name, d.ref_no, d.notes, d.invoice_no, d.project_code, d.project_name, d.vendor_name, d.vendor_gstin,
      d.worker_name, d.letter_ref, d.category, ...d.history.map((h) => `${h.ref_no || ''} ${h.file_name || ''}`)].join(' ').toLowerCase();
    return text.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
  };
  const matchProj = (d: Doc) => !proj || String(d.project_id) === proj;
  const base = useMemo(() => all.filter((d) => matchText(d) && matchProj(d)), [all, text, proj]); // eslint-disable-line react-hooks/exhaustive-deps
  const ownerCount = countBy(base.filter((d) => cat === 'all' || d.category === cat), (d) => d.owner_type);
  const catCount = countBy(base.filter((d) => owner === 'all' || d.owner_type === owner), (d) => d.category);
  const shown = base.filter((d) => (owner === 'all' || d.owner_type === owner) && (cat === 'all' || d.category === cat));
  const filtered = owner !== 'all' || cat !== 'all' || proj || text.trim();
  const recent = useMemo(() => [...all].sort((a, b) => String(b.uploaded_at).localeCompare(String(a.uploaded_at)) || b.id - a.id).slice(0, 8), [all]);

  const del = async (d: Doc) => {
    const what = d.is_current ? (d.history.length ? `${d.title}? The previous revision becomes the current one.` : `${d.title}? This cannot be undone.`) : `revision ${d.revision} of ${d.title}?`;
    if (!window.confirm(`Delete ${what}`)) return;
    try { await api(`documents/${d.id}`, { method: 'DELETE' }); toast('Document deleted'); docs.reload(); } catch (e: any) { toast(e.message, 'bad'); }
  };
  const { meta } = useScope();
  return (
    <Page title="Document store" sub={docs.data ? `${num(all.length)} document${all.length === 1 ? '' : 's'} stored. Drop a file anywhere on this screen to upload it.` : 'Certificates, agreements, bills and drawings in one place.'}
      actions={<button className="btn primary" onClick={() => setUpload({ file: null })}><Upload aria-hidden />Upload a document</button>}>
      <Load s={docs}>{() => (<>
        <Facets label="Belongs to" value={owner} onChange={(v) => setParam('owner', v)} options={[
          { key: 'all', label: 'Everything', n: base.filter((d) => cat === 'all' || d.category === cat).length },
          ...OWNERS.map((o) => ({ key: o.key, label: o.label, n: ownerCount[o.key] || 0 })),
        ]} />
        <Facets label="Category" value={cat} onChange={(v) => setParam('cat', v)} options={[
          { key: 'all', label: 'All categories', n: base.filter((d) => owner === 'all' || d.owner_type === owner).length },
          ...CATEGORIES.map((c) => ({ key: c, label: c, n: catCount[c] || 0 })),
        ]} />
        <div className="filters">
          <label>Project
            <select value={proj} onChange={(e) => setParam('project', e.target.value)}>
              <option value="">All projects</option>
              {meta.projects.map((p: any) => <option key={p.id} value={p.id}>{p.code}</option>)}
            </select>
          </label>
          <label className="grow">Search
            <span style={{ position: 'relative', display: 'block', flex: 1, minWidth: 0 }}>
              <Search aria-hidden style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', width: 16, height: 16, color: 'var(--ink-3)' }} />
              <input type="search" value={text} onChange={(e) => setParam('q', e.target.value)} placeholder="Name, GSTIN, project, vendor or work order" style={{ paddingLeft: 32, width: '100%' }} />
            </span>
          </label>
        </div>

        {!all.length ? (
          <Panel><Empty title="No documents stored yet">Upload a GST certificate, an agreement or a drawing. You can also drop a file anywhere on this screen.</Empty></Panel>
        ) : (<>
          {!filtered && (
            <Panel title="Recently uploaded" note="Last 8">
              <ul style={{ listStyle: 'none', margin: 0, padding: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 8 }}>
                {recent.map((d) => {
                  const Icon = d.letter_id ? PenLine : String(d.mime || '').startsWith('image/') ? ImageIcon : FileText;
                  const inner = (<>
                    <Icon aria-hidden style={{ flex: 'none', width: 20, height: 20, color: 'var(--blue)' }} />
                    <span style={{ minWidth: 0 }}>
                      <strong style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--ink)' }}>{d.title}</strong>
                      <span className="muted small">{d.category}, {belongsTo(d)}, {date(String(d.uploaded_at).slice(0, 10))}</span>
                    </span>
                  </>);
                  const style = { display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 12px', border: '1px solid var(--rule)', borderRadius: 'var(--r-sm)', textDecoration: 'none', minHeight: 40 } as const;
                  return (
                    <li key={d.id}>
                      {d.letter_id
                        ? <Link to={`/documents/letters?letter=${d.letter_id}`} style={style}>{inner}</Link>
                        : <a href={`/files/${d.file_path}`} target="_blank" rel="noreferrer" style={style}>{inner}</a>}
                    </li>
                  );
                })}
              </ul>
            </Panel>
          )}
          {!shown.length && <Panel><Empty title="Nothing matches these filters">Clear the search or pick another chip above.</Empty></Panel>}
          {CATEGORIES.filter((c) => shown.some((d) => d.category === c)).map((c) => {
            const rows = shown.filter((d) => d.category === c);
            return (
              <Panel key={c} title={c} note={`${rows.length} document${rows.length === 1 ? '' : 's'}`}>
                <div className="tbl-wrap"><table className="tbl">
                  <thead><tr><th scope="col">Title</th><th scope="col">Belongs to</th><th scope="col">Dated</th><th scope="col">Reference</th><th scope="col">Uploaded</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                  <tbody>{rows.map((d) => <DocRow key={d.id} d={d} admin={admin} onDelete={del} />)}</tbody>
                </table></div>
              </Panel>
            );
          })}
        </>)}
      </>)}</Load>

      {dragging && !upload && (
        <div aria-hidden style={{
          position: 'fixed', inset: 12, zIndex: 60, pointerEvents: 'none', display: 'grid', placeItems: 'center',
          border: '2px dashed var(--blue)', borderRadius: 'var(--r-lg)', background: 'color-mix(in srgb, var(--blue-soft) 82%, transparent)',
        }}>
          <strong style={{ fontSize: 20, color: 'var(--blue)', display: 'flex', alignItems: 'center', gap: 10 }}><Upload />Drop to upload</strong>
        </div>
      )}
      {upload && <UploadForm initialFile={upload.file} docs={all} workers={workers.data || []} onClose={() => setUpload(null)} onSaved={() => { setUpload(null); docs.reload(); }} />}
    </Page>
  );
}
