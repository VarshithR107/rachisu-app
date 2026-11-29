import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, Download, Paperclip, Lock, Calculator } from 'lucide-react';
import { api, useApi, useScope } from '../api';
import { downloadCsv, Empty, Field, Load, Modal, Page, Panel, Pill, Strip, TabPanel, Tabs, useForm, useTab } from '../components/ui';
import { useTable } from '../components/table';
import { date, inr, num, pct, short, todayIso } from '../lib/format';

type Ded = { key: string; label: string; pct: number | null; amount?: number };
const DED_KEYS = ['sd', 'it_tds', 'gst_tds', 'labour_cess', 'mob_interest', 'other_ded'];
const STATUS_LABEL: Record<string, string> = { submitted: 'Submitted', certified: 'Certified', paid: 'Paid' };
const raLabel = (r: any) => (/^ra/i.test(r.ra_no) ? r.ra_no : `RA ${r.ra_no}`);
const toNum = (v: any) => (v === '' || v == null || Number.isNaN(Number(v)) ? 0 : Number(v));
const round2 = (n: number) => Math.round(n * 100) / 100;

function readFile(file: File): Promise<string> {
  return new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => no(new Error('That file could not be read. Pick it again.'));
    r.readAsDataURL(file);
  });
}

function BillForm({ bill, types, works, statuses, onClose, onSaved }: {
  bill: any | null; types: Ded[]; works: string[]; statuses: string[]; onClose: () => void; onSaved: () => void;
}) {
  const { meta, project, toast, user } = useScope();
  const init: Record<string, any> = bill
    ? { ...bill, received_date: bill.received_date || '', notes: bill.notes || '' }
    : { project_id: project || meta.projects[0]?.id || '', work: 'Civil', ra_no: '', bill_date: todayIso(), status: 'submitted', gross: '', gst: '', received: '', received_date: '', notes: '' };
  for (const k of DED_KEYS) if (init[k] == null) init[k] = '';
  const f = useForm(init);
  // lines the user typed themselves are left alone; the rest follow the usual rates as the gross changes
  const [manual, setManual] = useState<Set<string>>(() => new Set(bill ? ['gst', ...DED_KEYS] : []));
  const [doc, setDoc] = useState<{ data: string; name: string } | null>(null);
  const [removeDoc, setRemoveDoc] = useState(false);

  const suggest = (gross: number, gst: number, keep: Set<string>, base: Record<string, any>) => {
    const next = { ...base };
    const g = keep.has('gst') ? gst : round2((gross * 18) / 118);
    if (!keep.has('gst')) next.gst = gross ? String(g) : '';
    const before = Math.max(0, gross - g);
    for (const t of types) if (t.pct != null && !keep.has(t.key)) next[t.key] = gross ? String(round2((before * t.pct) / 100)) : '';
    return next;
  };
  const setGross = (e: any) => { const gross = toNum(e.target.value); f.setV((s) => ({ ...suggest(gross, toNum(s.gst), manual, s), gross: e.target.value })); };
  const setLine = (k: string) => (e: any) => {
    const keep = new Set(manual).add(k);
    setManual(keep);
    const value = e.target.value;
    f.setV((s) => (k === 'gst' ? { ...suggest(toNum(s.gross), toNum(value), keep, s), gst: value } : { ...s, [k]: value }));
  };
  const useRates = () => { const keep = new Set<string>(); setManual(keep); f.setV((s) => suggest(toNum(s.gross), toNum(s.gst), keep, s)); };

  const deductions = DED_KEYS.reduce((a, k) => a + toNum(f.v[k]), 0);
  const net = toNum(f.v.gross) - deductions;
  const pick = async (e: any) => {
    const file: File | undefined = e.target.files?.[0];
    if (!file) return;
    try { setDoc({ data: await readFile(file), name: file.name }); setRemoveDoc(false); } catch (err: any) { toast(err.message, 'bad'); }
  };
  const save = () => f.run(async () => {
    const body = { ...f.v, doc, remove_doc: removeDoc };
    if (bill) await api(`ra-bills/${bill.id}`, { method: 'PUT', body });
    else await api('ra-bills', { body });
    toast(bill ? `${raLabel(f.v)} saved` : `${raLabel(f.v)} added`);
    onSaved();
  });
  const remove = () => f.run(async () => {
    if (!window.confirm(`Remove ${raLabel(bill)} for good? This cannot be undone.`)) return;
    await api(`ra-bills/${bill.id}`, { method: 'DELETE' });
    toast(`${raLabel(bill)} removed`);
    onSaved();
  });

  return (
    <Modal wide title={bill ? `Running bill ${raLabel(bill)}` : 'Add a running bill'} onClose={onClose} footer={<>
      <span className="muted" style={{ marginRight: 'auto' }} aria-live="polite">Deductions {inr(deductions)}, net <strong className={net < 0 ? 'due' : ''}>{inr(net)}</strong></span>
      {bill && user.role === 'Admin' && <button className="btn" onClick={remove} disabled={f.busy}>Remove bill</button>}
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" onClick={save} disabled={f.busy}>{bill ? 'Save bill' : 'Add bill'}</button>
    </>}>
      {f.error && <div className="err" role="alert">{f.error}</div>}
      <div className="form">
        <Field label="Project"><select value={f.v.project_id} onChange={f.set('project_id')}>{meta.projects.map((p: any) => <option key={p.id} value={p.id}>{p.code}, {p.name}</option>)}</select></Field>
        <Field label="Work"><select value={f.v.work} onChange={f.set('work')}>{works.map((w) => <option key={w}>{w}</option>)}</select></Field>
        <Field label="Running bill number" hint="As on the bill, for example RA-06"><input value={f.v.ra_no} onChange={f.set('ra_no')} /></Field>
        <Field label="Bill date"><input type="date" value={f.v.bill_date} onChange={f.set('bill_date')} /></Field>
        <Field label="Status"><select value={f.v.status} onChange={f.set('status')}>{statuses.map((s) => <option key={s} value={s}>{STATUS_LABEL[s] || s}</option>)}</select></Field>
        <Field label="Gross, including GST" suffix="₹"><input inputMode="decimal" value={f.v.gross} onChange={setGross} /></Field>
        <Field label="GST in the bill" suffix="₹" hint="Filled at 18% until you type your own"><input inputMode="decimal" value={f.v.gst} onChange={setLine('gst')} /></Field>
      </div>
      <div className="panel-head" style={{ padding: '14px 0 6px' }}>
        <h2>Deductions per the pass order</h2>
        <span className="muted">Rates are worked on the bill value before GST</span>
        <button type="button" className="btn sm" onClick={useRates}><Calculator aria-hidden />Use the usual rates</button>
      </div>
      <div className="form">
        {types.map((t) => (
          <Field key={t.key} label={t.pct != null ? `${t.label}, ${t.pct}%` : t.label} suffix="₹">
            <input inputMode="decimal" value={f.v[t.key]} onChange={setLine(t.key)} />
          </Field>
        ))}
      </div>
      <div className="panel-head" style={{ padding: '14px 0 6px' }}><h2>Money received</h2></div>
      <div className="form">
        <Field label="Amount received" suffix="₹" hint={`Net per the pass order is ${inr(net)}`}><input inputMode="decimal" value={f.v.received} onChange={f.set('received')} /></Field>
        <Field label="Received on"><input type="date" value={f.v.received_date} onChange={f.set('received_date')} /></Field>
        <Field label="Pass order or memorandum of payment" hint="PDF or a photo, up to 20 MB" full>
          <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={pick} />
        </Field>
        {bill?.doc_path && !doc && (
          <p className="small full">
            {removeDoc ? 'The attached document will be removed when you save. ' : <>Attached: <a href={`/files/${bill.doc_path}`} target="_blank" rel="noreferrer">{bill.doc_name || 'document'}</a>. </>}
            <button type="button" className="btn sm" onClick={() => setRemoveDoc(!removeDoc)}>{removeDoc ? 'Keep it' : 'Remove it'}</button>
          </p>
        )}
        <Field label="Notes" full><textarea rows={2} value={f.v.notes} onChange={f.set('notes')} /></Field>
      </div>
    </Modal>
  );
}

function BillTable({ rows, kind, onOpen }: { rows: any[]; kind: 'awaiting' | 'received' | 'all'; onOpen: (r: any) => void }) {
  const t = useTable(rows, {
    sort: {
      project: (r) => r.project_code, ra: (r) => r.ra_no, date: (r) => r.bill_date, gross: (r) => r.gross, net: (r) => r.net,
      received: (r) => r.received, outstanding: (r) => r.net - r.received, received_date: (r) => r.received_date,
    },
    initial: kind === 'received' ? { key: 'received_date', dir: 'desc' } : { key: 'date', dir: 'desc' },
  });
  if (!rows.length) {
    return kind === 'awaiting'
      ? <Empty title="Nothing is waiting to be received">Every bill shown has been received in full.</Empty>
      : <Empty title="No running bills here yet">Add a running bill to start the record.</Empty>;
  }
  return (
    <>
      <div className="tbl-wrap" style={{ position: 'relative' }}>
        <table className="tbl">
          <thead><tr>
            {t.th('project', 'Project')}{t.th('ra', 'Bill')}{t.th('date', 'Bill date')}<th scope="col">Work</th>
            {t.th('gross', 'Gross', { num: true })}{t.th('net', 'Net', { num: true })}{t.th('received', 'Received', { num: true })}
            {kind === 'received' ? t.th('received_date', 'Last credit') : t.th('outstanding', 'Still to come', { num: true })}
            <th scope="col">Status</th><th scope="col"><span className="sr-only">Open</span></th>
          </tr></thead>
          <tbody>
            {t.rows.map((r: any) => {
              const due = round2(r.net - r.received);
              return (
                <tr key={r.id}>
                  <td className="nowrap">{r.project_code}</td>
                  <td className="ref nowrap">{raLabel(r)}{r.doc_path && <a href={`/files/${r.doc_path}`} target="_blank" rel="noreferrer" aria-label={`Open the pass order for ${raLabel(r)}`} style={{ marginLeft: 6 }}><Paperclip aria-hidden size={14} /></a>}</td>
                  <td className="nowrap">{date(r.bill_date)}</td>
                  <td>{r.work}</td>
                  <td className="num">{inr(r.gross)}<div className="sub">GST {inr(r.gst)}</div></td>
                  <td className="num">{inr(r.net)}<div className="sub">less {inr(r.deductions)}</div></td>
                  <td className="num">{r.received ? inr(r.received) : ''}</td>
                  {kind === 'received'
                    ? <td className="nowrap">{date(r.received_date)}</td>
                    : <td className={`num ${due > 0.5 ? 'due' : ''}`}>{due > 0.5 ? inr(due) : 'None'}</td>}
                  <td><Pill s={r.status} label={STATUS_LABEL[r.status]} /></td>
                  <td><button className="btn sm" onClick={() => onOpen(r)}>Open</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {t.pager}
    </>
  );
}

export default function RaBills() {
  const { meta, project, user } = useScope();
  const [sp, setSp] = useSearchParams();
  const [tab, setTab] = useTab(['awaiting', 'received', 'all']);
  const allowed = user.role === 'Admin' || user.role === 'Accountant';
  // the page's own filter wins; without one it follows the project chosen at the top of the app
  const pick = sp.get('p');
  const scoped = pick === 'all' ? null : pick ? Number(pick) : project;
  const s = useApi(allowed ? `ra-bills${scoped ? `?project=${scoped}` : ''}` : null);
  const [editing, setEditing] = useState<any | null>(null);
  const setPick = (v: string) => { const n = new URLSearchParams(sp); n.set('p', v || 'all'); setSp(n, { replace: true }); };

  const lists = useMemo(() => {
    const rows: any[] = s.data?.rows || [];
    return {
      awaiting: rows.filter((r) => r.net - (r.received || 0) > 0.5),
      received: rows.filter((r) => r.received > 0),
      all: rows,
    };
  }, [s.data]);

  if (!allowed) {
    return (
      <Page title="Running bills" sub="Running-account bills and what was received against each.">
        <Panel><Empty title="Running bills are for the accountant and the admin">
          <p><Lock aria-hidden size={14} /> Your role is {user.role.toLowerCase()}. Ask the admin if you need to see the billing figures.</p>
        </Empty></Panel>
      </Page>
    );
  }

  return (
    <Page title="Running bills" sub="Running-account bills and what was received against each. Visible to the accountant and the admin only."
      actions={<>
        <label className="sr-only" htmlFor="ra-project">Project</label>
        <select id="ra-project" value={scoped ?? ''} onChange={(e) => setPick(e.target.value)}>
          <option value="">All projects</option>
          {meta.projects.map((p: any) => <option key={p.id} value={p.id}>{p.code}</option>)}
        </select>
        <button className="btn" disabled={!s.data?.rows.length} onClick={() => downloadCsv('running-bills',
          ['Project', 'Work', 'Bill', 'Bill date', 'Status', 'Gross', 'GST', ...(s.data.deduction_types as Ded[]).map((d) => d.label), 'Deductions', 'Net', 'Received', 'Received on'],
          s.data.rows.map((r: any) => [r.project_code, r.work, r.ra_no, r.bill_date, r.status, r.gross, r.gst, ...DED_KEYS.map((k) => r[k]), r.deductions, r.net, r.received, r.received_date]))}>
          <Download aria-hidden />Download CSV
        </button>
        <button className="btn primary" onClick={() => setEditing({})}><Plus aria-hidden />Add a running bill</button>
      </>}>
      <Load s={s}>
        {(d) => {
          const tt = d.totals;
          const outstanding = round2(tt.net - tt.received);
          return (
            <>
              <Strip items={[
                { k: 'Gross billed, incl. GST', v: short(tt.gross), n: `${num(tt.bills)} bill${tt.bills === 1 ? '' : 's'}` },
                { k: 'GST in bills, 18%', v: short(tt.gst), n: `${pct(tt.gst, tt.gross)}% of gross` },
                { k: 'Total deductions', v: short(tt.deductions), n: `${pct(tt.deductions, tt.gross)}% of gross` },
                { k: 'Net per pass orders', v: short(tt.net) },
                { k: 'Amount received', v: short(tt.received), tone: outstanding > 0.5 ? 'wait' : 'ok', n: outstanding > 0.5 ? `${short(outstanding)} still to come` : 'All received' },
              ]} />
              <div className="grid2">
                <Panel title="Deductions by type" note={inr(tt.deductions)}>
                  <div className="tbl-wrap" style={{ position: 'relative' }}>
                    <table className="tbl">
                      <thead><tr><th scope="col">Deduction</th><th scope="col" className="num">Usual rate</th><th scope="col" className="num">Amount</th><th scope="col" className="num">Share</th></tr></thead>
                      <tbody>
                        {(d.by_type as Ded[]).map((t) => (
                          <tr key={t.key}>
                            <td>{t.label}</td>
                            <td className="num">{t.pct != null ? `${t.pct}%` : ''}</td>
                            <td className="num">{inr(t.amount)}</td>
                            <td className="num" style={{ minWidth: 110 }}>
                              <div className="gauge-bar" role="img" aria-label={`${pct(t.amount || 0, tt.deductions)} percent of deductions`}><i className="g-cert" style={{ width: `${pct(t.amount || 0, tt.deductions)}%` }} /></div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Panel>
                <Panel title="By work">
                  <div className="tbl-wrap" style={{ position: 'relative' }}>
                    <table className="tbl">
                      <thead><tr><th scope="col">Work</th><th scope="col" className="num">Bills</th><th scope="col" className="num">Gross</th><th scope="col" className="num">Deductions</th><th scope="col" className="num">Received</th></tr></thead>
                      <tbody>
                        {d.by_work.map((w: any) => (
                          <tr key={w.work}><td>{w.work}</td><td className="num">{w.bills}</td><td className="num">{inr(w.gross)}</td><td className="num">{inr(w.deductions)}</td><td className="num">{inr(w.received)}</td></tr>
                        ))}
                      </tbody>
                      <tfoot><tr><td>Total</td><td className="num">{tt.bills}</td><td className="num">{inr(tt.gross)}</td><td className="num">{inr(tt.deductions)}</td><td className="num">{inr(tt.received)}</td></tr></tfoot>
                    </table>
                  </div>
                </Panel>
              </div>
              <Tabs value={tab} onChange={setTab} tabs={[
                { key: 'awaiting', label: 'Awaiting money', n: lists.awaiting.length },
                { key: 'received', label: 'Received', n: lists.received.length },
                { key: 'all', label: 'All bills', n: lists.all.length },
              ]} />
              <TabPanel k={tab}>
                {/* zero width with a full min-width keeps a wide table scrolling inside its panel on phones, not the page */}
                <div style={{ width: 0, minWidth: '100%' }}>
                <Panel>
                  <BillTable key={tab} rows={(lists as any)[tab]} kind={tab as any} onOpen={setEditing} />
                </Panel>
              </div>
              </TabPanel>
            </>
          );
        }}
      </Load>
      {editing && s.data && (
        <BillForm bill={editing.id ? editing : null} types={s.data.deduction_types} works={s.data.works} statuses={s.data.statuses}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); s.reload(); }} />
      )}
    </Page>
  );
}
