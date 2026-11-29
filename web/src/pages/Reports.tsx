import { Fragment, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { api, useApi, useScope } from '../api';
import { downloadCsv, Empty, Field, Load, Page, Panel, TabPanel, Tabs, useTab } from '../components/ui';
import { date, month, num } from '../lib/format';
import { useTable } from '../components/table';

function cell(col: string, v: any) {
  if (v == null) return '';
  if (typeof v === 'number') return num(v, /₹/.test(col) ? 2 : 1);
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return date(v);
  if (/^\d{4}-\d{2}$/.test(v)) return month(v);
  return v;
}

function Result({ r }: { r: { title: string; columns: string[]; rows: any[][] } }) {
  const numeric = r.columns.map((_, i) => r.rows.length > 0 && r.rows.every((row) => row[i] == null || typeof row[i] === 'number'));
  // a report is printed and downloaded whole, so it sorts but never pages
  const t = useTable(r.rows, { sort: Object.fromEntries(r.columns.map((_, i) => [String(i), (row: any[]) => row[i]])), pageSize: 100000 });
  const totals = r.columns.map((c, i) => (numeric[i] && /₹|Bills|Man-days|Payments|Quantity|hours/.test(c) ? r.rows.reduce((a, row) => a + (row[i] || 0), 0) : null));
  return (
    <Panel title={r.title} note={`${r.rows.length} row${r.rows.length === 1 ? '' : 's'}`} actions={<>
      <button className="btn sm" onClick={() => window.print()}><Printer aria-hidden />Print</button>
      <button className="btn sm" disabled={!r.rows.length} onClick={() => downloadCsv(r.title, r.columns, r.rows)}><Download aria-hidden />Download CSV</button>
    </>}>
      {r.rows.length ? (
        <div className="tbl-wrap"><table className="tbl">
          <thead><tr>{r.columns.map((c, i) => <Fragment key={c}>{t.th(String(i), c, { num: numeric[i] })}</Fragment>)}</tr></thead>
          <tbody>{t.rows.map((row, k) => <tr key={k}>{row.map((v, i) => <td key={i} className={numeric[i] ? 'num' : ''}>{cell(r.columns[i], v)}</td>)}</tr>)}</tbody>
          {r.rows.length > 1 && totals.some((t) => t != null) && (
            <tfoot><tr>{totals.map((t, i) => <td key={i} className={numeric[i] ? 'num' : ''}>{i === 0 && t == null ? 'Total' : t != null ? cell(r.columns[i], t) : ''}</td>)}</tr></tfoot>
          )}
        </table></div>
      ) : <Empty title="This report has no rows for the current scope" />}
    </Panel>
  );
}

function Builder() {
  const { project } = useScope();
  const s = useApi('report-builder');
  const [source, setSource] = useState('bills');
  const [fields, setFields] = useState<string[]>(['vendor']);
  const [measures, setMeasures] = useState<string[]>(['count', 'total']);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const flip = (list: string[], set: (l: string[]) => void, k: string) => set(list.includes(k) ? list.filter((x) => x !== k) : [...list, k]);
  const run = async () => {
    setError(null);
    try { setResult(await api('report-builder', { body: { source, fields, measures, from, to, project } })); } catch (e: any) { setError(e.message); }
  };
  return (
    <Load s={s}>
      {(sources) => {
        const src = sources.find((x: any) => x.key === source);
        return (
          <>
            <Panel title="Build a report" pad>
              {error && <div className="err">{error}</div>}
              <div className="form">
                <Field label="Report on"><select value={source} onChange={(e) => { setSource(e.target.value); setFields([]); setMeasures([]); setResult(null); }}>{sources.map((x: any) => <option key={x.key} value={x.key}>{x.label}</option>)}</select></Field>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <Field label="From"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
                  <Field label="To"><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
                </div>
                <div className="field full">Break down by
                  <div className="chips">{src.fields.map((x: any) => <button key={x.key} className="chip" aria-pressed={fields.includes(x.key)} onClick={() => flip(fields, setFields, x.key)}>{x.label}</button>)}</div>
                </div>
                <div className="field full">Add up
                  <div className="chips">{src.measures.map((x: any) => <button key={x.key} className="chip" aria-pressed={measures.includes(x.key)} onClick={() => flip(measures, setMeasures, x.key)}>{x.label}</button>)}</div>
                  <span className="hint">With nothing to add up, every matching row is listed.</span>
                </div>
              </div>
              <button className="btn primary" style={{ marginTop: 14 }} onClick={run} disabled={!fields.length && !measures.length}>Run report</button>
            </Panel>
            {result && <Result r={result} />}
          </>
        );
      }}
    </Load>
  );
}

export default function Reports() {
  const { q } = useScope();
  const [tab, setTab] = useTab(['ready', 'build']);
  const list = useApi('reports');
  const [key, setKey] = useState('outstanding-by-vendor');
  const r = useApi(tab === 'ready' ? q(`reports/${key}`) : null);
  return (
    <Page title="Reports" sub="Ready-made reports for the questions asked most, and a builder for the rest. Every report follows the project chosen in the top bar.">
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'ready', label: 'Ready-made' }, { key: 'build', label: 'Build your own' }]} />
<TabPanel k={tab}>
      {tab === 'ready' && (
        <>
          <Load s={list}>{(items) => (
            <div className="chips" style={{ marginBottom: 16 }}>
              {items.map((i: any) => <button key={i.key} className="chip" aria-pressed={key === i.key} onClick={() => setKey(i.key)}>{i.title}</button>)}
            </div>
          )}</Load>
          <Load s={r}>{(d) => <Result r={d} />}</Load>
        </>
      )}
      {tab === 'build' && <Builder />}
</TabPanel>
    </Page>
  );
}
