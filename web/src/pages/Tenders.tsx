import { FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowDown, ChevronLeft, ChevronRight, ChevronsUpDown, RefreshCw } from 'lucide-react';
import { api, useApi, useScope } from '../api';
import { Empty, Field, Load, Modal, Page, Panel, Pill, Strip, TabPanel, Tabs, useForm, useTab } from '../components/ui';
import { Facets } from '../components/table';
import { inr, num, short, todayIso } from '../lib/format';
import { Clauses, Facts, Sheets } from './ProjectMaster';

const closing = (s: string) => String(s || '').slice(0, 10).replace(/\//g, '.');

export function TenderBand() {
  const sum = useApi('tenders/summary');
  const [text, setText] = useState('');
  const [f, setF] = useState({ q: '', status: 'all', sort: 'closing', min: '', max: '', drawings: '' });
  const [offset, setOffset] = useState(0);
  useEffect(() => { const t = setTimeout(() => { setF((x) => ({ ...x, q: text.trim() })); setOffset(0); }, 250); return () => clearTimeout(t); }, [text]);
  const qs = new URLSearchParams(Object.entries({ ...f, offset: String(offset), limit: '50', dir: f.sort === 'pages' || f.sort === 'closing' || f.sort === 'cost' ? 'desc' : 'asc' }).filter(([, v]) => v && v !== 'all') as any).toString();
  const s = useApi(`tenders?${qs}`);
  const set = (k: string) => (e: any) => { setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? (e.target.checked ? '1' : '') : e.target.value })); setOffset(0); };
  const nav = useNavigate();
  // the server sorts this list, largest, latest or longest first
  const sortTh = (key: string, label: string, isNum = false) => (
    <th className={isNum ? 'num' : undefined} aria-sort={f.sort === key ? 'descending' : 'none'}>
      <button type="button" className={`th-sort ${f.sort === key ? 'on' : ''}`} onClick={() => { setF((x) => ({ ...x, sort: key })); setOffset(0); }}>
        {label}{f.sort === key ? <ArrowDown aria-hidden /> : <ChevronsUpDown aria-hidden />}
      </button>
    </th>
  );
  return (
    <Page title="Tenders, 15 to 50 crore" sub="Every CPWD tender in the band you bid in, with its documents already read: the facts, the clauses that are out of the ordinary, and the drawings.">
      {sum.data && (
        <Strip items={[
          { k: 'Tenders held', v: num(sum.data.tenders), n: `${short(sum.data.value)} of work` },
          { k: 'Under evaluation', v: num(sum.data.by.evaluation) },
          { k: 'Awarded', v: num(sum.data.by.awarded) },
          { k: 'Cancelled', v: num(sum.data.by.cancelled) },
          { k: 'Pages read', v: num(sum.data.pages), n: `${num(sum.data.documents)} documents, ${num(sum.data.fields)} facts` },
        ]} />
      )}
      <div className="filters">
        <input className="grow" type="search" placeholder="Search by work, office, NIT number or tender ID" value={text} onChange={(e) => setText(e.target.value)} aria-label="Search tenders" />
        <label>From ₹ <input style={{ width: 70 }} inputMode="numeric" placeholder="15" value={f.min} onChange={set('min')} aria-label="Minimum crore" /> Cr</label>
        <label>to <input style={{ width: 70 }} inputMode="numeric" placeholder="50" value={f.max} onChange={set('max')} aria-label="Maximum crore" /> Cr</label>
        <select value={f.sort} onChange={set('sort')} aria-label="Sort"><option value="closing">Latest closing first</option><option value="cost">Largest first</option><option value="pages">Most pages first</option><option value="confidence">Least certain facts first</option></select>
        <label><input type="checkbox" checked={f.drawings === '1'} onChange={set('drawings')} /> With drawings</label>
      </div>
      <Facets label="Tender status" value={f.status} onChange={(v) => { setF((x) => ({ ...x, status: v })); setOffset(0); }} options={[
        { key: 'all', label: 'Any status', n: sum.data ? sum.data.tenders : null },
        { key: 'evaluation', label: 'Under evaluation', n: sum.data ? sum.data.by.evaluation : null },
        { key: 'awarded', label: 'Awarded', n: sum.data ? sum.data.by.awarded : null },
        { key: 'cancelled', label: 'Cancelled', n: sum.data ? sum.data.by.cancelled : null },
      ]} />
      <Panel>
        <Load s={s}>
          {(d) => d.rows.length ? (
            <>
              <div className="tbl-wrap"><table className="tbl">
                <thead><tr><th>Tender</th><th>Name of work</th>{sortTh('cost', 'Estimated cost', true)}{sortTh('closing', 'Closed')}<th>Period</th>{sortTh('pages', 'Pages', true)}<th className="num">Clauses</th><th>Status</th></tr></thead>
                <tbody>{d.rows.map((t: any) => (
                  <tr key={t.tender_id} className="pick" onClick={() => nav(`/tenders/${t.tender_id}`)}>
                    <td className="ref"><Link to={`/tenders/${t.tender_id}`} onClick={(e) => e.stopPropagation()}>{t.tender_id}</Link>{t.project_code && <div className="sub">Your project {t.project_code}</div>}</td>
                    <td className="work">{t.name_of_work}<div className="sub">{t.office}{t.nit ? `, NIT ${t.nit}` : ''}</div></td>
                    <td className="num">{short(t.est_cost)}</td><td className="nowrap">{closing(t.closing)}</td><td className="nowrap">{t.period_of_completion || ''}</td>
                    <td className="num">{num(t.n_pages)}{t.n_sheets ? <div className="sub">{t.n_sheets} sheets</div> : null}</td><td className="num">{t.n_clauses || ''}</td><td><Pill s={t.group} /></td>
                  </tr>
                ))}</tbody>
              </table></div>
              <div className="pager">
                <span>{num(offset + 1)} to {num(offset + d.rows.length)} of {num(d.total)}</span>
                <button type="button" className="icon-btn" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 50))} aria-label="Previous 50"><ChevronLeft /></button>
                <span className="pager-n" aria-live="polite">Page {Math.floor(offset / 50) + 1} of {Math.max(1, Math.ceil(d.total / 50))}</span>
                <button type="button" className="icon-btn" disabled={offset + 50 >= d.total} onClick={() => setOffset(offset + 50)} aria-label="Next 50"><ChevronRight /></button>
              </div>
            </>
          ) : <Empty title="No tender matches these filters">Widen the cost range or clear the search.</Empty>}
        </Load>
      </Panel>
    </Page>
  );
}

function OpenProject({ t, onClose }: { t: any; onClose: () => void }) {
  const { toast, reloadMeta } = useScope();
  const nav = useNavigate();
  const f = useForm({ code: '', quoted_value: String(t.est_cost || ''), start_date: todayIso(), client: '', location: '', state: '' });
  const save = () => f.run(async () => {
    const r = await api(`tenders/${t.tender_id}/project`, { body: { ...f.v, quoted_value: Number(f.v.quoted_value) || null } });
    toast(`Project ${r.code} opened from tender ${t.tender_id}`); reloadMeta(); nav(`/projects/${r.id}`);
  });
  return (
    <Modal title="Open a project from this tender" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={f.busy} onClick={save}>Open project</button></>}>
      {f.error && <div className="err">{f.error}</div>}
      <p className="muted" style={{ marginBottom: 14 }}>The name of work, NIT number, estimate, earnest money and completion period are copied from the tender. Its facts, clauses and drawings then show in the project master.</p>
      <div className="form">
        <Field label="Project code" hint="For example CUPK-002"><input value={f.v.code} onChange={f.set('code')} /></Field>
        <Field label="Your quoted value" suffix="₹" hint={`Estimate is ${inr(t.est_cost)}`}><input inputMode="numeric" value={f.v.quoted_value} onChange={f.set('quoted_value')} /></Field>
        <Field label="Start date"><input type="date" value={f.v.start_date} onChange={f.set('start_date')} /></Field>
        <Field label="Client"><input value={f.v.client} onChange={f.set('client')} /></Field>
        <Field label="Location"><input value={f.v.location} onChange={f.set('location')} /></Field>
        <Field label="State"><input value={f.v.state} onChange={f.set('state')} /></Field>
      </div>
    </Modal>
  );
}

export function TenderDetail() {
  const { id } = useParams();
  const s = useApi(`tenders/${id}`);
  const [tab, setTab] = useTab(['facts', 'clauses', 'drawings', 'documents']);
  const [opening, setOpening] = useState(false);
  return (
    <Load s={s}>
      {(t) => (
        <Page title={`Tender ${t.tender_id}`} sub={t.name_of_work} actions={<>
          <Pill s={t.group} />
          {t.dossier_url && <a className="btn" href={t.dossier_url} target="_blank" rel="noreferrer">Open full dossier</a>}
          {t.project ? <Link className="btn primary" to={`/projects/${t.project.id}`}>Go to project {t.project.code}</Link> : <button className="btn primary" onClick={() => setOpening(true)}>Open a project from this</button>}
        </>}>
          <Strip items={[
            { k: 'Estimated cost', v: short(t.est_cost), n: inr(t.est_cost) },
            { k: 'Earnest money', v: short(t.portal_emd || Number(t.earnest_money_num)) },
            { k: 'Completion period', v: t.period_of_completion || 'Not found' },
            { k: 'Bids closed', v: closing(t.closing), n: t.status },
            { k: 'Documents read', v: `${num(t.n_pages)} pages`, n: `${t.doc_count} file${t.doc_count === 1 ? '' : 's'}, ${t.fields.length} facts` },
          ]} />
          <p className="muted" style={{ margin: '-6px 0 16px' }}>{[t.office, t.nit && `NIT ${t.nit}`, t.bid_type && `${t.bid_type} rate`, t.tender_type && `${String(t.tender_type).toLowerCase()} tender`].filter(Boolean).join(', ')}</p>
          <Tabs value={tab} onChange={setTab} tabs={[
            { key: 'facts', label: 'Facts', n: t.fields.length }, { key: 'clauses', label: 'Clauses', n: t.clauses.length },
            { key: 'drawings', label: 'Drawings', n: t.sheets.length }, { key: 'documents', label: 'Documents', n: t.documents.length },
          ]} />
<TabPanel k={tab}>
          {tab === 'facts' && <Panel title="Facts read from the documents" note="Each with the page it came from">{t.fields.length ? <Facts fields={t.fields} /> : <Empty title="No facts could be read from this tender's documents" />}</Panel>}
          {tab === 'clauses' && <Panel title="Clauses worth reading" note="Picked because few other tenders carry them"><Clauses clauses={t.clauses} /></Panel>}
          {tab === 'drawings' && <Panel title="Drawing sheets" note={t.drawing_pages ? `${t.drawing_pages} drawing pages found` : undefined}><Sheets t={t} /></Panel>}
          {tab === 'documents' && (
            <Panel title="Documents">
              <div className="tbl-wrap free"><table className="tbl">
                <thead><tr><th>File</th><th>Described on the portal as</th><th className="num">Pages</th><th className="num">Pages needing OCR</th><th className="num">Size</th><th>Read</th></tr></thead>
                <tbody>{t.documents.map((d: any) => (
                  <tr key={d.doc_uid}><td>{d.file_name}</td><td>{d.description}</td><td className="num">{num(d.n_pages)}</td><td className="num">{d.n_ocr_pages || ''}</td><td className="num">{d.size_bytes ? `${(d.size_bytes / 1048576).toFixed(1)} MB` : ''}</td>
                    <td><Pill s={d.extract_ok ? 'approved' : 'rejected'} label={d.extract_ok ? 'Read' : 'Could not be read'} /></td></tr>
                ))}</tbody>
              </table></div>
            </Panel>
          )}
</TabPanel>
          {opening && <OpenProject t={t} onClose={() => setOpening(false)} />}
        </Page>
      )}
    </Load>
  );
}

function Snip({ text }: { text: string }) {
  const parts = text.split(/\[\[|\]\]/);
  return <p>{parts.map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : p))}</p>;
}

export function TenderSearch() {
  const [sp, setSp] = useSearchParams();
  const q = sp.get('q') || '';
  const any = sp.get('any') === '1';
  const s = useApi(q.length >= 3 ? `tenders/search?q=${encodeURIComponent(q)}${any ? '&any=1' : ''}` : null);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setSp({ q: String(fd.get('q') || '').trim(), ...(fd.get('any') ? { any: '1' } : {}) });
  };
  return (
    <Page title="Search tender documents" sub="Looks through every page of every tender document held here, about a quarter of a million pages.">
      <form className="filters" onSubmit={submit} key={`${q}|${any}`}>
        <input className="grow" name="q" type="search" defaultValue={q} placeholder="A phrase, for example: liquidated damages, laterite, price variation" aria-label="Search phrase" autoFocus />
        <label><input type="checkbox" name="any" defaultChecked={any} /> Match any word, not the exact phrase</label>
        <button className="btn primary">Search</button>
      </form>
      {q.length > 0 && q.length < 3 && <div className="err">Type at least three letters.</div>}
      {!q && <Panel><Empty title="Type a phrase to search for">Results show the page it was found on and the tender it belongs to.</Empty></Panel>}
      {s.data || s.error || s.loading ? (
        <Load s={s}>
          {(d) => (
            <Panel title={d.rows.length ? `${d.total === 60 ? 'Best 60' : d.total} pages mention "${q}"` : undefined}>
              {d.rows.length ? d.rows.map((r: any, i: number) => (
                <div className="clause" key={i}>
                  <Snip text={r.snip} />
                  <div className="src">
                    <Link to={`/tenders/${r.tender_id}`}>Tender {r.tender_id}</Link>
                    <span>{r.file_name}, page {r.page_no}</span>
                    {r.est_cost ? <span>{short(r.est_cost)}</span> : null}
                    {r.name_of_work && <span>{String(r.name_of_work).slice(0, 110)}{r.name_of_work.length > 110 ? '...' : ''}</span>}
                  </div>
                </div>
              )) : <Empty title={`No page mentions "${q}"`}>Try fewer words, or tick "match any word".</Empty>}
            </Panel>
          )}
        </Load>
      ) : null}
    </Page>
  );
}

export function TenderLive() {
  const { toast } = useScope();
  const [bucket, setBucket] = useTab(['ongoing', 'opened', 'completed', 'all'], 'list');
  const [text, setText] = useState('');
  const [find, setFind] = useState('');
  useEffect(() => { const t = setTimeout(() => setFind(text.trim()), 250); return () => clearTimeout(t); }, [text]);
  const s = useApi(`tenders/live?bucket=${bucket}${find ? `&q=${encodeURIComponent(find)}` : ''}`);
  const running = s.data?.refresh?.running;
  // while the portal is being re-read, check back every few seconds
  useEffect(() => { if (!running) return; const t = setInterval(s.reload, 4000); return () => clearInterval(t); }, [running, s.reload]);
  const refresh = async () => {
    try { await api('tenders/live/refresh', { method: 'POST' }); toast('Reading the portal again. This takes a minute or two.'); s.reload(); } catch (e: any) { toast(e.message, 'bad'); }
  };
  return (
    <Page title="Portal list" sub="All CPWD tenders as listed on the e-tender portal at the last refresh, of any size. The 15 to 50 crore band has the read documents."
      actions={<button className="btn primary" disabled={running} onClick={refresh}><RefreshCw aria-hidden />{running ? 'Reading the portal' : 'Refresh from the portal'}</button>}>
      <Load s={s}>
        {(d) => !d.available ? <Panel><Empty title="The portal tracker has not been run on this machine" /></Panel> : (
          <>
            {d.lastRun && <p className="muted" style={{ marginBottom: 14 }}>Last refreshed {new Date(d.lastRun.finished_at || d.lastRun.started_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}, {num(d.lastRun.fetched)} tenders read.{d.refresh.exitCode ? ' The latest refresh did not finish; the list below is from the run before.' : ''}</p>}
            <Tabs value={bucket} onChange={setBucket} tabs={[
              { key: 'ongoing', label: 'Open for bids', n: d.counts.ongoing }, { key: 'opened', label: 'Bids opened', n: d.counts.opened }, { key: 'completed', label: 'Completed', n: d.counts.completed }, { key: 'all', label: 'All' },
            ]} />
            <div className="filters"><input className="grow" type="search" placeholder="Search by work, office or NIT number" value={text} onChange={(e) => setText(e.target.value)} aria-label="Search the portal list" /></div>
            <Panel>
              {d.rows.length ? (
                <>
                  <div className="tbl-wrap"><table className="tbl">
                    <thead><tr><th>Tender</th><th>Name of work</th><th className="num">Estimated cost</th><th className="num">Earnest money</th><th>Bids close</th><th>Status</th></tr></thead>
                    <tbody>{d.rows.map((t: any) => (
                      <tr key={t.tender_id}><td className="ref">{t.tender_id}</td><td className="work">{t.name_of_work}<div className="sub">{t.office}{t.nit_no ? `, NIT ${t.nit_no}` : ''}</div></td>
                        <td className="num">{short(t.est_cost_num)}</td><td className="num">{short(t.emd_num)}</td><td className="nowrap">{t.bid_close_raw}</td><td>{t.status}</td></tr>
                    ))}</tbody>
                  </table></div>
                  {d.total > d.rows.length && <p className="muted small" style={{ padding: '10px 16px' }}>Showing the {d.rows.length} closing latest, of {num(d.total)}. Search to narrow it down.</p>}
                </>
              ) : <Empty title="No tender matches" />}
            </Panel>
          </>
        )}
      </Load>
    </Page>
  );
}
