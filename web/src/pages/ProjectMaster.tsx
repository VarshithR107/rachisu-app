import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, useApi, useScope } from '../api';
import { DimensionBar, Empty, Load, Page, Panel, Pill, Strip, TabPanel, Tabs, Timeline, useTab } from '../components/ui';
import { date, daysBetween, inr, num, pct, short, words } from '../lib/format';

export function Facts({ fields }: { fields: any[] }) {
  // hide the machine-only duplicates of fields a person reads in words
  const rows = fields.filter((f) => !/_num$|_days$|pct_of_cost/.test(f.field));
  return (
    <div className="tbl-wrap free">
      <table className="tbl">
        <thead><tr><th>Fact</th><th>As written in the documents</th><th>Found on</th><th>Confidence</th></tr></thead>
        <tbody>
          {rows.map((f) => (
            <tr key={f.field}>
              <td className="nowrap">{words(f.field)}</td>
              <td>{f.value}</td>
              <td className="sub nowrap">{f.page_no ? `page ${f.page_no}` : 'portal listing'}{f.file_name ? <><br />{f.file_name}</> : null}</td>
              <td><Pill s={f.conf_band} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Clauses({ clauses }: { clauses: any[] }) {
  const topics = useMemo(() => {
    const m: Record<string, number> = {};
    clauses.forEach((c) => c.topics.forEach((t: string) => { m[t] = (m[t] || 0) + 1; }));
    return Object.entries(m).sort((a, b) => b[1] - a[1]);
  }, [clauses]);
  const [topic, setTopic] = useState<string | null>(null);
  const shown = topic ? clauses.filter((c) => c.topics.includes(topic)) : clauses;
  if (!clauses.length) return <Empty title="No unusual clauses were picked out for this tender" />;
  return (
    <>
      <div className="panel-body" style={{ borderBottom: '1px solid var(--rule)' }}>
        <div className="chips">
          <button className="chip" aria-pressed={!topic} onClick={() => setTopic(null)}>All {clauses.length}</button>
          {topics.map(([t, n]) => <button key={t} className="chip" aria-pressed={topic === t} onClick={() => setTopic(t)}>{t} {n}</button>)}
        </div>
      </div>
      {shown.map((c, i) => (
        <div className="clause" key={i}>
          <p>{c.text}</p>
          <div className="src"><span>{c.file}, page {c.page}</span>{c.topics.map((t: string) => <span key={t} className="pill">{t}</span>)}</div>
        </div>
      ))}
    </>
  );
}

export function Sheets({ t }: { t: any }) {
  if (!t.sheets.length) {
    return <Empty title="No drawing sheets were found in this tender's documents">{t.dossier_url && <a className="btn" href={t.dossier_url} target="_blank" rel="noreferrer">Open the full dossier</a>}</Empty>;
  }
  return (
    <div className="sheets">
      {t.sheets.map((s: any, i: number) => (
        <a key={s.full} href={s.full} target="_blank" rel="noreferrer"><img src={s.thumb} alt={`Drawing sheet ${i + 1}`} loading="lazy" /></a>
      ))}
    </div>
  );
}

export default function ProjectMaster() {
  const { id } = useParams();
  const s = useApi(`projects/${id}/master`);
  const { meta, toast } = useScope();
  const [tab, setTab] = useTab(['overview', 'schedule', 'boq', 'nit', 'clauses', 'drawings', 'bom', 'bills']);

  const setDone = async (m: any, done: string | null) => {
    try { await api(`milestones/${m.id}`, { body: { done_date: done } }); s.reload(); toast(done ? 'Milestone marked complete' : 'Milestone reopened'); } catch (e: any) { toast(e.message, 'bad'); }
  };

  return (
    <Load s={s}>
      {(d) => {
        const p = d.project;
        const t = d.tender;
        const cost = p.billed + p.labour;
        const received = d.ra_bills.filter((r: any) => r.received_date).reduce((a: number, r: any) => a + r.net, 0);
        const elapsed = Math.max(0, daysBetween(p.start_date, meta.today));
        const total = Math.max(1, daysBetween(p.start_date, p.end_date));
        const boqTotal = d.boq.reduce((a: number, b: any) => a + b.amount, 0);
        const heads: Record<string, any[]> = {};
        d.boq.forEach((b: any) => (heads[b.sub_head] ||= []).push(b));
        return (
          <Page title={p.code} sub={p.name} actions={<>
            <Pill s={p.status} />
            {t?.dossier_url && <a className="btn" href={t.dossier_url} target="_blank" rel="noreferrer">Open tender dossier</a>}
          </>}>
            <Tabs value={tab} onChange={setTab} tabs={[
              { key: 'overview', label: 'Overview' }, { key: 'schedule', label: 'Schedule', n: d.milestones.length },
              { key: 'boq', label: 'BOQ', n: d.boq.length }, { key: 'nit', label: 'NIT facts', n: t?.fields.length },
              { key: 'clauses', label: 'Clauses', n: t?.clauses.length }, { key: 'drawings', label: 'Drawings', n: t?.sheets.length },
              { key: 'bom', label: 'Materials bought', n: d.bom.length }, { key: 'bills', label: 'Running bills', n: d.ra_bills.length },
            ]} />
<TabPanel k={tab}>

            {tab === 'overview' && (
              <>
                <Strip items={[
                  { k: 'Time used', v: `${Math.min(100, pct(elapsed, total))}%`, n: `${Math.max(0, total - elapsed)} days left of ${total}` },
                  { k: 'Work certified', v: `${pct(p.certified, p.quoted_value)}%`, n: short(p.certified) },
                  { k: 'Cost against certified', v: p.certified ? `${pct(cost, p.certified)}%` : 'n/a', n: `${short(cost)} booked` },
                  { k: 'Earnest money', v: short(p.emd), n: 'Held by the client' },
                ]} />
                <div className="grid2 wide-left">
                  <Panel title="Contract position"><DimensionBar c={{ quoted: p.quoted_value, tender: p.tender_value, certified: p.certified, received, cost }} /></Panel>
                  <Panel title="Contract details">
                    <dl className="kv">
                      <dt>Client</dt><dd>{p.client}</dd>
                      <dt>Executing agency</dt><dd>{p.executing_agency}</dd>
                      <dt>Location</dt><dd>{[p.location, p.state].filter(Boolean).join(', ')}</dd>
                      <dt>NIT number</dt><dd>{p.nit_no || 'Not recorded'}</dd>
                      <dt>Estimated cost</dt><dd>{inr(p.tender_value)}</dd>
                      <dt>Quoted value</dt><dd>{inr(p.quoted_value)}</dd>
                      <dt>Period</dt><dd>{date(p.start_date)} to {date(p.end_date)}{p.period_months ? `, ${p.period_months} months` : ''}</dd>
                      <dt>Funding</dt><dd>{p.funding || 'Not recorded'}</dd>
                      {p.tender_id && <><dt>Tender</dt><dd><Link to={`/tenders/${p.tender_id}`}>Tender {p.tender_id} in the tender band</Link></dd></>}
                    </dl>
                  </Panel>
                </div>
                {p.notes && <Panel title="Notes" pad><p style={{ maxWidth: '78ch' }}>{p.notes}</p></Panel>}
              </>
            )}

            {tab === 'schedule' && (
              <Panel title="Milestones from the NIT" note="Each carries an amount withheld until it is met">
                {d.milestones.length ? (
                  <ol className="steps">
                    {d.milestones.map((m: any) => {
                      const late = !m.done_date && m.due_date < meta.today;
                      return (
                        <li key={m.id} className={m.done_date ? 'done' : late ? 'late' : ''}>
                          <span className="n">{m.seq}</span>
                          <div>
                            {m.title}
                            <div className="meta">
                              Due {date(m.due_date)}, {m.value_pct}% of the tendered value withheld
                              {m.done_date ? `. Done ${date(m.done_date)}` : late ? `. ${daysBetween(m.due_date, meta.today)} days late` : `. ${daysBetween(meta.today, m.due_date)} days to go`}
                            </div>
                          </div>
                          {m.done_date
                            ? <button className="btn sm" onClick={() => setDone(m, null)}>Reopen</button>
                            : <button className="btn sm primary" onClick={() => setDone(m, meta.today)}>Mark complete today</button>}
                        </li>
                      );
                    })}
                  </ol>
                ) : <Empty title="No milestones recorded" />}
              </Panel>
            )}

            {tab === 'boq' && (
              <Panel title="Bill of quantities" note={`${inr(boqTotal)} across ${Object.keys(heads).length} sub-heads`}>
                {d.boq.length ? (
                  <div className="tbl-wrap">
                    <table className="tbl">
                      <thead><tr><th>Item</th><th>Description</th><th className="num">Quantity</th><th>Unit</th><th className="num">Rate</th><th className="num">Amount</th></tr></thead>
                      <tbody>
                        {Object.entries(heads).map(([h, items]) => [
                          <tr className="grp" key={h}><td colSpan={5}>{h}</td><td className="num">{inr(items.reduce((a, b) => a + b.amount, 0))}</td></tr>,
                          ...items.map((b) => (
                            <tr key={b.id}><td className="ref">{b.item_no}</td><td>{b.description}</td><td className="num">{num(b.qty, 2)}</td><td>{b.unit}</td><td className="num">{inr(b.rate, true)}</td><td className="num">{inr(b.amount)}</td></tr>
                          )),
                        ])}
                      </tbody>
                      <tfoot><tr><td colSpan={5}>Total</td><td className="num">{inr(boqTotal)}</td></tr></tfoot>
                    </table>
                  </div>
                ) : <Empty title="No BOQ loaded for this project" />}
              </Panel>
            )}

            {tab === 'nit' && (t
              ? <Panel title="Facts read from the tender documents" note={`${t.n_pages} pages in ${t.doc_count} document${t.doc_count === 1 ? '' : 's'}`}><Facts fields={t.fields} /></Panel>
              : <Panel><Empty title="This project is not linked to a tender">Open a project from the tender band to bring its NIT facts here.</Empty></Panel>)}
            {tab === 'clauses' && <Panel title="Clauses worth reading before you price or plan" note="Picked because few other tenders carry them">{t ? <Clauses clauses={t.clauses} /> : <Empty title="This project is not linked to a tender" />}</Panel>}
            {tab === 'drawings' && <Panel title="Drawing sheets">{t ? <Sheets t={t} /> : <Empty title="This project is not linked to a tender" />}</Panel>}

            {tab === 'bom' && (
              <Panel title="Materials bought so far" note="From approved material bills">
                <div className="tbl-wrap">
                  <table className="tbl">
                    <thead><tr><th>Material</th><th>HSN</th><th className="num">Quantity</th><th>Unit</th><th className="num">Bills</th><th className="num">Taxable value</th></tr></thead>
                    <tbody>{d.bom.map((b: any) => (
                      <tr key={b.hsn}><td>{b.description}</td><td>{b.hsn}</td><td className="num">{num(b.qty, 2)}</td><td>{b.unit}</td><td className="num">{b.bills}</td><td className="num">{inr(b.taxable)}</td></tr>
                    ))}</tbody>
                  </table>
                </div>
              </Panel>
            )}

            {tab === 'bills' && (
              <Panel title="Running account bills" note={`${short(p.certified)} certified, ${short(received)} received`}>
                {d.ra_bills.length ? (
                  <Timeline groups={[...d.ra_bills].sort((x: any, y: any) => String(x.bill_date).localeCompare(String(y.bill_date))).map((r: any) => ({
                    key: String(r.id), label: `RA ${r.ra_no}`.replace(/^RA RA/i, 'RA'), sub: date(r.bill_date), done: Boolean(r.received_date),
                    items: (
                      <div className="tl-item">
                        <div className="tl-row">
                          <b>Net {inr(r.net)}</b>
                          <span className="sub">Gross {inr(r.gross)}, less {inr(r.deductions)} deductions</span>
                          <span className="num">{r.received_date ? <Pill s="received" label={`Received ${date(r.received_date)}`} /> : <Pill s="pending" label="Not yet received" />}</span>
                        </div>
                      </div>
                    ),
                  }))} />
                ) : <Empty title="No running bills yet">Running account bills appear here once the first one is certified.</Empty>}
              </Panel>
            )}
</TabPanel>
          </Page>
        );
      }}
    </Load>
  );
}
