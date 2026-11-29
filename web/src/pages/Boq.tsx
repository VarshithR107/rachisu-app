import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, Download, Upload, AlertTriangle } from 'lucide-react';
import { api, useApi, useScope } from '../api';
import { downloadCsv, Empty, Field, Load, Modal, Page, Panel, Strip, TabPanel, Tabs, useForm, useTab } from '../components/ui';
import { useTable } from '../components/table';
import { inr, num, pct, short } from '../lib/format';

const COLS = ['sub_head', 'item_no', 'description', 'unit', 'qty', 'rate'];
const toNum = (v: any) => (v === '' || v == null || Number.isNaN(Number(v)) ? 0 : Number(v));
const value = (b: any) => toNum(b.amount);
// executed value at the item's own tendered rate, so a rounded stored amount still adds up
const done = (b: any) => (toNum(b.qty) > 0 ? (Math.min(toNum(b.executed_qty), toNum(b.qty)) / toNum(b.qty)) * value(b) : 0);
const progress = (b: any) => (toNum(b.qty) > 0 ? pct(toNum(b.executed_qty), toNum(b.qty)) : 0);

/** Splits CSV text into rows, honouring quoted cells with commas, quotes and line breaks. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

function problemOf(r: any): string {
  if (!r.sub_head) return 'No sub-head';
  if (!r.item_no) return 'No item number';
  if (!r.description) return 'No description';
  if (r.qty === '' || Number.isNaN(Number(r.qty)) || Number(r.qty) < 0) return 'Quantity is not a number';
  if (r.rate === '' || Number.isNaN(Number(r.rate)) || Number(r.rate) < 0) return 'Rate is not a number';
  return '';
}

function toRows(text: string) {
  const grid = parseCsv(text);
  if (!grid.length) return [];
  const head = grid[0].map((h) => h.trim().toLowerCase().replace(/[\s.-]+/g, '_'));
  const hasHead = head.includes('description') || head.includes('sub_head');
  const at = COLS.map((c, i) => (hasHead ? head.indexOf(c) : i));
  return (hasHead ? grid.slice(1) : grid).map((g) => {
    const r: any = {};
    COLS.forEach((c, i) => { r[c] = at[i] >= 0 ? String(g[at[i]] ?? '').trim() : ''; });
    // figures pasted from Excel often carry Indian grouping commas
    r.qty = r.qty.replace(/,/g, '');
    r.rate = r.rate.replace(/,/g, '').replace(/^₹/, '');
    r.problem = problemOf(r);
    return r;
  });
}

function ImportCsv({ projectId, code, hasItems, onClose, onSaved }: { projectId: number; code: string; hasItems: boolean; onClose: () => void; onSaved: () => void }) {
  const { toast } = useScope();
  const [text, setText] = useState('');
  const [replace, setReplace] = useState(false);
  const f = useForm({});
  const rows = useMemo(() => toRows(text), [text]);
  const bad = rows.filter((r) => r.problem).length;
  const total = rows.reduce((a, r) => a + toNum(r.qty) * toNum(r.rate), 0);
  const pick = (e: any) => {
    const file: File | undefined = e.target.files?.[0];
    if (!file) return;
    const rd = new FileReader();
    rd.onload = () => setText(String(rd.result || ''));
    rd.onerror = () => toast('That file could not be read. Pick it again.', 'bad');
    rd.readAsText(file);
  };
  const save = () => f.run(async () => {
    if (replace && !window.confirm(`Replace every BOQ item of ${code} with these ${rows.length}? Executed quantities on the old items will be lost.`)) return;
    const r = await api('boq/import', { body: { project_id: projectId, replace, rows: rows.map(({ problem: _p, ...x }) => x) } });
    toast(`${num(r.imported)} items imported into ${code}`);
    onSaved();
  });
  return (
    <Modal wide title={`Import BOQ items into ${code}`} onClose={onClose} footer={<>
      <span className="muted" style={{ marginRight: 'auto' }} aria-live="polite">
        {rows.length ? `${num(rows.length)} rows, ${inr(total)}${bad ? `, ${bad} need fixing` : ''}` : 'Nothing read yet'}
      </span>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" onClick={save} disabled={f.busy || !rows.length || bad > 0}>Import {rows.length ? num(rows.length) : ''} items</button>
    </>}>
      {f.error && <div className="err" role="alert">{f.error}</div>}
      <p className="small" style={{ marginBottom: 12 }}>Columns in this order, or with these headings: <code>{COLS.join(',')}</code>. Check the preview before you import.</p>
      <div className="form">
        <Field label="Upload a CSV file" full><input type="file" accept=".csv,text/csv,text/plain" onChange={pick} /></Field>
        <Field label="Or paste the rows" full hint="Copy straight from Excel works too, if you save it as CSV first"><textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="SH-I Earthwork,I.1,Excavation in all kinds of soil,cum,9800,323.32" /></Field>
        {hasItems && <label className="full"><input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> Replace the current BOQ of {code} instead of adding to it</label>}
      </div>
      {rows.length > 0 && (
        <div className="tbl-wrap" style={{ marginTop: 14, maxHeight: 320, overflow: 'auto' }}>
          <table className="tbl">
            <thead><tr><th scope="col">Row</th><th scope="col">Sub-head</th><th scope="col">Item</th><th scope="col">Description</th><th scope="col">Unit</th><th scope="col" className="num">Quantity</th><th scope="col" className="num">Rate</th><th scope="col" className="num">Amount</th><th scope="col">Check</th></tr></thead>
            <tbody>
              {rows.slice(0, 200).map((r, i) => (
                <tr key={i}>
                  <td className="num">{i + 1}</td><td>{r.sub_head}</td><td className="ref">{r.item_no}</td><td>{r.description}</td><td>{r.unit}</td>
                  <td className="num">{r.qty}</td><td className="num">{r.rate}</td><td className="num">{r.problem ? '' : inr(toNum(r.qty) * toNum(r.rate))}</td>
                  <td className={r.problem ? 'due' : 'ok'}>{r.problem || 'Fine'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > 200 && <p className="muted small" style={{ padding: 8 }}>Showing the first 200 of {num(rows.length)} rows.</p>}
        </div>
      )}
    </Modal>
  );
}

function ItemForm({ item, projectId, heads, onClose, onSaved }: { item: any | null; projectId: number; heads: string[]; onClose: () => void; onSaved: () => void }) {
  const { toast } = useScope();
  const f = useForm(item
    ? { sub_head: item.sub_head || '', item_no: item.item_no || '', description: item.description || '', unit: item.unit || '', qty: String(item.qty ?? ''), rate: String(item.rate ?? ''), executed_qty: String(item.executed_qty ?? 0) }
    : { sub_head: heads[0] || '', item_no: '', description: '', unit: '', qty: '', rate: '', executed_qty: '0' });
  const amount = toNum(f.v.qty) * toNum(f.v.rate);
  const save = () => f.run(async () => {
    if (item) await api(`boq/${item.id}`, { method: 'PUT', body: f.v });
    else await api('boq', { body: { ...f.v, project_id: projectId } });
    toast(item ? `Item ${f.v.item_no} saved` : `Item ${f.v.item_no} added`);
    onSaved();
  });
  const remove = () => f.run(async () => {
    if (!window.confirm(`Remove item ${item.item_no} from the BOQ?`)) return;
    await api(`boq/${item.id}`, { method: 'DELETE' });
    toast(`Item ${item.item_no} removed`);
    onSaved();
  });
  return (
    <Modal title={item ? `BOQ item ${item.item_no}` : 'Add a BOQ item'} onClose={onClose} footer={<>
      <span className="muted" style={{ marginRight: 'auto' }}>Amount <strong>{inr(amount)}</strong></span>
      {item && <button className="btn" onClick={remove} disabled={f.busy}>Remove item</button>}
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" onClick={save} disabled={f.busy}>{item ? 'Save item' : 'Add item'}</button>
    </>}>
      {f.error && <div className="err" role="alert">{f.error}</div>}
      <div className="form">
        <Field label="Sub-head" full><input list="boq-heads" value={f.v.sub_head} onChange={f.set('sub_head')} /></Field>
        <datalist id="boq-heads">{heads.map((h) => <option key={h} value={h} />)}</datalist>
        <Field label="Item number"><input value={f.v.item_no} onChange={f.set('item_no')} /></Field>
        <Field label="Unit" hint="cum, sqm, kg, nos"><input value={f.v.unit} onChange={f.set('unit')} /></Field>
        <Field label="Description" full><textarea rows={3} value={f.v.description} onChange={f.set('description')} /></Field>
        <Field label="Quantity"><input inputMode="decimal" value={f.v.qty} onChange={f.set('qty')} /></Field>
        <Field label="Rate" suffix="₹"><input inputMode="decimal" value={f.v.rate} onChange={f.set('rate')} /></Field>
        <Field label="Executed or billed quantity" hint={toNum(f.v.qty) ? `${pct(toNum(f.v.executed_qty), toNum(f.v.qty))}% of the BOQ quantity` : undefined}>
          <input inputMode="decimal" value={f.v.executed_qty} onChange={f.set('executed_qty')} />
        </Field>
      </div>
    </Modal>
  );
}

function Bar({ value: v, label }: { value: number; label: string }) {
  return <div className="gauge-bar" role="img" aria-label={label}><i className="g-cert" style={{ width: `${Math.max(0, Math.min(100, v))}%` }} /></div>;
}

function Intelligence({ rows, total }: { rows: any[]; total: number }) {
  const top = useMemo(() => [...rows].sort((a, b) => value(b) - value(a)).slice(0, 10), [rows]);
  const heads = useMemo(() => {
    const m: Record<string, { head: string; n: number; amount: number; done: number }> = {};
    for (const b of rows) { const h = (m[b.sub_head] ||= { head: b.sub_head, n: 0, amount: 0, done: 0 }); h.n++; h.amount += value(b); h.done += done(b); }
    return Object.values(m).sort((a, b) => b.amount - a.amount);
  }, [rows]);
  const flags = useMemo(() => rows.flatMap((b) => {
    const out: string[] = [];
    if (!toNum(b.rate)) out.push('Rate is zero');
    if (!toNum(b.qty)) out.push('Quantity is zero');
    if (toNum(b.qty) && toNum(b.executed_qty) > toNum(b.qty)) out.push(`Executed ${num(b.executed_qty, 2)} is more than the BOQ quantity`);
    // tendered amounts carry rounding of a few rupees; only a gap over 1% is worth a look
    if (Math.abs(toNum(b.qty) * toNum(b.rate) - value(b)) > Math.max(1, value(b) * 0.01)) out.push(`Amount differs from quantity times rate by ${inr(Math.abs(toNum(b.qty) * toNum(b.rate) - value(b)))}`);
    return out.map((why) => ({ b, why }));
  }), [rows]);
  const t = useTable(flags, { sort: { item: (x) => x.b.item_no, why: (x) => x.why, amount: (x) => value(x.b) }, pageSize: 25 });
  const top10 = top.reduce((a, b) => a + value(b), 0);
  return (
    <>
      <div className="grid2">
        <Panel title="Top 10 items by value" note={`${pct(top10, total)}% of the BOQ`}>
          <div className="tbl-wrap" style={{ position: 'relative' }}>
            <table className="tbl">
              <thead><tr><th scope="col">Item</th><th scope="col">Description</th><th scope="col" className="num">Amount</th><th scope="col" className="num">Share</th></tr></thead>
              <tbody>
                {top.map((b) => (
                  <tr key={b.id}>
                    <td className="ref">{b.item_no}</td><td>{b.description}<div className="sub">{b.sub_head}</div></td>
                    <td className="num">{short(value(b))}</td>
                    <td className="num" style={{ minWidth: 110 }}><Bar value={pct(value(b), total)} label={`${pct(value(b), total)} percent of the BOQ`} /><span className="sub">{pct(value(b), total)}%</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
        <Panel title="Share of value by sub-head">
          <div className="tbl-wrap" style={{ position: 'relative' }}>
            <table className="tbl">
              <thead><tr><th scope="col">Sub-head</th><th scope="col" className="num">Items</th><th scope="col" className="num">Amount</th><th scope="col" className="num">Share</th><th scope="col" className="num">Done</th></tr></thead>
              <tbody>
                {heads.map((h) => (
                  <tr key={h.head}>
                    <td>{h.head}</td><td className="num">{h.n}</td><td className="num">{short(h.amount)}</td>
                    <td className="num" style={{ minWidth: 110 }}><Bar value={pct(h.amount, total)} label={`${pct(h.amount, total)} percent of the BOQ`} /><span className="sub">{pct(h.amount, total)}%</span></td>
                    <td className="num">{pct(h.done, h.amount)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
      <Panel title="Items to check" note={flags.length ? `${flags.length} flagged` : undefined}>
        {flags.length ? (
          <>
            <div className="tbl-wrap" style={{ position: 'relative' }}>
              <table className="tbl">
                <thead><tr>{t.th('item', 'Item')}<th scope="col">Description</th>{t.th('why', 'What looks wrong')}{t.th('amount', 'Amount', { num: true })}</tr></thead>
                <tbody>
                  {t.rows.map((x, i) => (
                    <tr key={`${x.b.id}-${i}`}>
                      <td className="ref">{x.b.item_no}</td><td>{x.b.description}<div className="sub">{x.b.sub_head}</div></td>
                      <td className="due"><AlertTriangle aria-hidden size={14} /> {x.why}</td><td className="num">{inr(value(x.b))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {t.pager}
          </>
        ) : <Empty title="Nothing looks wrong">Every item has a rate and a quantity, and each amount is within 1% of quantity times rate.</Empty>}
      </Panel>
    </>
  );
}

export default function Boq() {
  const { meta, project } = useScope();
  const [sp, setSp] = useSearchParams();
  const [tab, setTab] = useTab(['items', 'intelligence']);
  const pick = Number(sp.get('p')) || null;
  const projectId: number | null = pick || project || meta.projects[0]?.id || null;
  const s = useApi(projectId ? `boq?project=${projectId}` : null);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<any | null>(null);
  const [importing, setImporting] = useState(false);
  const setPick = (v: string) => { const n = new URLSearchParams(sp); n.set('p', v); setSp(n, { replace: true }); };

  const all: any[] = useMemo(() => s.data?.rows || [], [s.data]);
  const shown = useMemo(() => {
    const w = search.trim().toLowerCase();
    return w ? all.filter((b) => `${b.item_no} ${b.description} ${b.sub_head} ${b.unit}`.toLowerCase().includes(w)) : all;
  }, [all, search]);
  const t = useTable(shown, {
    sort: { item: (b) => b.item_no, desc: (b) => b.description, qty: (b) => toNum(b.qty), rate: (b) => toNum(b.rate), amount: value, progress },
    pageSize: 100000,
  });
  // sub-heads keep the order they first appear in the BOQ; sorting works inside each one
  const groups = useMemo(() => {
    const order: string[] = [];
    const m: Record<string, any[]> = {};
    for (const b of all) if (!m[b.sub_head]) { m[b.sub_head] = []; order.push(b.sub_head); }
    for (const b of t.all) m[b.sub_head].push(b);
    return order.filter((h) => m[h].length).map((h) => ({ head: h, items: m[h], amount: m[h].reduce((a, b) => a + value(b), 0), done: m[h].reduce((a, b) => a + done(b), 0) }));
  }, [all, t.all]);
  const heads = useMemo(() => Array.from(new Set(all.map((b) => b.sub_head))), [all]);

  if (!meta.projects.length) {
    return <Page title="BOQ and estimates"><Panel><Empty title="No projects yet">Add a project first, then load its bill of quantities here.</Empty></Panel></Page>;
  }
  const canEdit = Boolean(s.data?.can_edit);

  return (
    <Page title="BOQ and estimates" sub="The bill of quantities for each project, with how much of each item has been executed and billed."
      actions={<>
        <label className="sr-only" htmlFor="boq-project">Project</label>
        <select id="boq-project" value={projectId ?? ''} onChange={(e) => setPick(e.target.value)}>
          {meta.projects.map((p: any) => <option key={p.id} value={p.id}>{p.code}</option>)}
        </select>
        <button className="btn" disabled={!all.length} onClick={() => downloadCsv(`boq-${s.data.project.code}`, [...COLS, 'amount', 'executed_qty'],
          all.map((b) => [b.sub_head, b.item_no, b.description, b.unit, b.qty, b.rate, b.amount, b.executed_qty || 0]))}><Download aria-hidden />Download CSV</button>
        {canEdit && <button className="btn" onClick={() => setImporting(true)}><Upload aria-hidden />Import from CSV</button>}
        {canEdit && <button className="btn primary" onClick={() => setEditing({})}><Plus aria-hidden />Add an item</button>}
      </>}>
      <Load s={s}>
        {(d) => {
          const total = all.reduce((a, b) => a + value(b), 0);
          const executed = all.reduce((a, b) => a + done(b), 0);
          const tender = toNum(d.project.tender_value);
          const quoted = toNum(d.project.quoted_value);
          const zero = all.filter((b) => !toNum(b.rate) || !toNum(b.qty)).length;
          return (
            <>
              <Strip items={[
                { k: 'BOQ value', v: short(total), n: `${num(all.length)} items in ${heads.length} sub-heads` },
                { k: 'Against the estimate', v: tender ? `${pct(total, tender)}%` : 'Not recorded', n: tender ? `Estimate ${short(tender)}${quoted ? `, quoted ${short(quoted)}` : ''}` : undefined },
                { k: 'Executed so far', v: `${pct(executed, total)}%`, n: `${short(executed)} of work at BOQ rates`, tone: total && executed >= total ? 'ok' : undefined },
                { k: 'Items with zero rate or quantity', v: num(zero), tone: zero ? 'wait' : 'ok' },
              ]} />
              <Tabs value={tab} onChange={setTab} tabs={[{ key: 'items', label: 'Items', n: all.length }, { key: 'intelligence', label: 'BOQ intelligence' }]} />
              <TabPanel k={tab}>
                {/* zero width with a full min-width keeps a wide table scrolling inside its panel on phones, not the page */}
                <div style={{ width: 0, minWidth: '100%' }}>
                {tab === 'items' && (
                  <>
                    <div className="filters">
                      <input className="grow" type="search" placeholder="Search item number, description or sub-head" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search BOQ items" />
                    </div>
                    <Panel>
                      {!all.length ? (
                        <Empty title={`No BOQ loaded for ${d.project.code}`}>{canEdit ? 'Import the BOQ from a CSV file, or add the items one by one.' : 'Ask the site engineer or accountant to load it.'}</Empty>
                      ) : !shown.length ? (
                        <Empty title="No items match that search">Try a shorter word, or clear the search.</Empty>
                      ) : (
                        <div className="tbl-wrap" style={{ position: 'relative' }}>
                          <table className="tbl">
                            <thead><tr>
                              {t.th('item', 'Item')}{t.th('desc', 'Description')}{t.th('qty', 'Quantity', { num: true })}<th scope="col">Unit</th>
                              {t.th('rate', 'Rate', { num: true })}{t.th('amount', 'Amount', { num: true })}<th scope="col" className="num">Executed</th>{t.th('progress', 'Progress', { num: true })}
                              {canEdit && <th scope="col"><span className="sr-only">Edit</span></th>}
                            </tr></thead>
                            <tbody>
                              {groups.map((g) => [
                                <tr className="grp" key={`h-${g.head}`}>
                                  <td colSpan={5}>{g.head} <span className="sub">{g.items.length} items</span></td>
                                  <td className="num">{inr(g.amount)}</td><td /><td className="num">{pct(g.done, g.amount)}%</td>{canEdit && <td />}
                                </tr>,
                                ...g.items.map((b: any) => {
                                  const pr = progress(b);
                                  const zeroRow = !toNum(b.rate) || !toNum(b.qty);
                                  return (
                                    <tr key={b.id}>
                                      <td className="ref nowrap">{b.item_no}</td>
                                      <td className="desc">{b.description}</td>
                                      <td className={`num ${!toNum(b.qty) ? 'due' : ''}`}>{num(b.qty, 2)}</td>
                                      <td>{b.unit}</td>
                                      <td className={`num ${!toNum(b.rate) ? 'due' : ''}`}>{inr(b.rate, true)}</td>
                                      <td className="num">{inr(b.amount)}{zeroRow && <div className="sub due">Zero rate or quantity</div>}</td>
                                      <td className="num">{toNum(b.executed_qty) ? num(b.executed_qty, 2) : ''}</td>
                                      <td className="num" style={{ minWidth: 96 }}>
                                        <Bar value={pr} label={`${pr} percent executed`} /><span className={`sub ${pr > 100 ? 'due' : ''}`}>{pr}%</span>
                                      </td>
                                      {canEdit && <td><button className="btn sm" onClick={() => setEditing(b)} aria-label={`Edit item ${b.item_no}`}>Edit</button></td>}
                                    </tr>
                                  );
                                }),
                              ])}
                            </tbody>
                            <tfoot>
                              <tr><td colSpan={5}>Total{search ? ' of the whole BOQ' : ''}</td><td className="num">{inr(total)}</td><td /><td className="num">{pct(executed, total)}%</td>{canEdit && <td />}</tr>
                              {tender > 0 && <tr><td colSpan={5}>Estimated cost in the tender</td><td className="num">{inr(tender)}</td><td colSpan={canEdit ? 3 : 2} className="sub">BOQ is {pct(total, tender)}% of it</td></tr>}
                            </tfoot>
                          </table>
                        </div>
                      )}
                    </Panel>
                  </>
                )}
                {tab === 'intelligence' && (all.length
                  ? <Intelligence rows={all} total={total} />
                  : <Panel><Empty title={`No BOQ loaded for ${d.project.code}`}>Load the BOQ first; the breakdown appears here.</Empty></Panel>)}
              </div>
              </TabPanel>
            </>
          );
        }}
      </Load>
      {editing && projectId && (
        <ItemForm item={editing.id ? editing : null} projectId={projectId} heads={heads} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); s.reload(); }} />
      )}
      {importing && projectId && s.data && (
        <ImportCsv projectId={projectId} code={s.data.project.code} hasItems={all.length > 0} onClose={() => setImporting(false)} onSaved={() => { setImporting(false); s.reload(); }} />
      )}
    </Page>
  );
}
