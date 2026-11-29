import { Link } from 'react-router-dom';
import { SiteDraft } from '../components/Drawings';
import { api, useApi, useScope } from '../api';
import { ActivityList, Columns, DimensionBar, Load, Panel, Strip, Tabs, useTab } from '../components/ui';
import { activityIcon, activityTone, entityWord } from '../components/activity';
import { date, dayMonth, daysBetween, inr, month, pct, short } from '../lib/format';

export default function Dashboard() {
  const { q, meta, reloadMeta, toast } = useScope();
  const s = useApi(q('dashboard'));
  const [range, setRange] = useTab(['6', '12'], 'months');

  const acknowledge = async (id: number) => {
    try { await api(`notes/${id}/acknowledge`, { method: 'POST' }); reloadMeta(); toast('Note acknowledged'); } catch (e: any) { toast(e.message, 'bad'); }
  };

  return (
    <Load s={s}>
      {(d) => {
        const change = d.last_month ? Math.round(((d.this_month - d.last_month) / d.last_month) * 100) : null;
        const next = d.milestones.find((m: any) => !m.done_date);
        const nextIn = next ? daysBetween(meta.today, next.due_date) : null;
        return (
          <div className="page">
            <TitleBlock d={d} meta={meta} />
            {meta.notes.map((n: any) => (
              <div className="callout" key={n.id}>
                <p>{n.body}<span className="who">Site note from {n.created_by}{n.code ? `, ${n.code}` : ''}, {date(n.created_at)}</span></p>
                <button className="btn sm" onClick={() => acknowledge(n.id)}>Acknowledge</button>
              </div>
            ))}

            <Strip items={[
              { k: `Spent in ${month(d.month)}`, v: short(d.this_month),
                trend: change == null ? undefined : { dir: change > 0 ? 'up' : change < 0 ? 'down' : 'flat', text: `${Math.abs(change)}%` },
                n: change == null ? 'No spend last month' : 'on last month so far' },
              { k: 'Owed to vendors', v: short(d.payable), tone: d.payable > 0 ? 'due' : 'ok', n: <Link to="/payments?new=1">Pay a vendor</Link> },
              { k: 'Labour approved, not paid', v: short(d.labour_due), tone: d.labour_due > 0 ? 'due' : 'ok', n: <Link to="/attendance?tab=weekly">Weekly payment</Link> },
              { k: 'Waiting for your approval', v: d.pending.all, tone: d.pending.all ? 'wait' : undefined, n: d.pending.all ? <Link to="/approvals">{short(d.pending_value)}, oldest from {dayMonth(d.oldest_pending)}</Link> : 'Nothing waiting' },
              { k: 'Workers on site, last 7 days', v: d.headcount, n: <Link to="/attendance">Mark attendance</Link> },
            ]} />

            <div className="grid2 wide-left">
              <Panel title="Contract position" note={d.scope ? `${d.scope.period_months} months, ends ${date(d.scope.end_date)}` : undefined}>
                <DimensionBar c={d.contract} />
              </Panel>
              <Panel title="Milestones" note={next ? (nextIn! >= 0 ? `Next due in ${nextIn} days` : `Next is ${-nextIn!} days late`) : 'All complete'}>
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
                              Due {date(m.due_date)}
                              {m.done_date ? `, done ${date(m.done_date)}${m.done_date > m.due_date ? ` (${daysBetween(m.due_date, m.done_date)} days late)` : ''}` : ''}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                ) : <div className="empty">No milestones recorded for this scope.</div>}
              </Panel>
            </div>

            <div className="grid2 wide-left">
              <Panel title="Spend by month" note="Approved bills and labour"
                actions={<Tabs value={range} onChange={setRange} tabs={[{ key: '6', label: '6 months' }, { key: '12', label: '12 months' }]} />}>
                <Columns
                  data={d.series.slice(-Number(range)).map((m: any) => ({ key: m.month, values: [m.bills, m.labour] }))}
                  series={[{ name: 'Bills', color: 'var(--s1)' }, { name: 'Labour', color: 'var(--s2)' }]}
                />
              </Panel>
              <Panel title="Who is owed most" actions={<Link className="btn quiet sm" to="/ledger">Open ledger</Link>}>
                {d.top_due.length ? (
                  <div className="tbl-wrap free">
                    <table className="tbl">
                      <thead><tr><th>Vendor</th><th>Oldest bill</th><th className="num">Owed</th></tr></thead>
                      <tbody>
                        {d.top_due.map((v: any) => (
                          <tr key={v.id}>
                            <td><Link to={`/ledger?vendor=${v.id}`}>{v.name}</Link></td>
                            <td className="nowrap">{dayMonth(v.oldest)} <span className="sub">{daysBetween(v.oldest, meta.today)} days</span></td>
                            <td className="num due">{inr(v.due)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <div className="empty">Every approved bill is paid.</div>}
              </Panel>
            </div>

            <div className="grid2">
              <Panel title="Workers present" note="Last 14 working days">
                <Columns data={d.attendance_days.map((a: any) => ({ key: a.d, values: [a.c] }))} series={[{ name: 'Workers', color: 'var(--s1)' }]} labelOf={(k) => String(Number(k.slice(8)))} />
              </Panel>
              <Panel title="Latest activity" actions={<Link className="btn quiet sm" to="/audit">Audit trail</Link>}>
                {d.activity.length ? (
                  <ActivityList items={d.activity.map((a: any) => {
                    const I = activityIcon(a.entity);
                    return {
                      key: String(a.id), icon: <I />, tone: activityTone(a.action),
                      title: <>{a.actor} {a.action} {entityWord(a.entity)} <strong>{a.entity_ref}</strong>{a.detail ? <span className="muted">, {a.detail}</span> : null}</>,
                      meta: <time dateTime={a.at}>{dayMonth(a.at)}, {String(a.at).slice(11, 16)}</time>,
                    };
                  })} />
                ) : <div className="empty">Nothing recorded yet.</div>}
              </Panel>
            </div>
          </div>
        );
      }}
    </Load>
  );
}

/** The dashboard's title block: the job named large on the print, with its pace of work against its pace of time. */
function TitleBlock({ d, meta }: { d: any; meta: any }) {
  const active = meta.projects.filter((p: any) => p.status === 'active');
  // with no project picked and only one running, that one is the whole picture
  const job = d.scope || (active.length === 1 ? active[0] : null);
  const c = d.contract;
  const whole = c.quoted || c.tender || 0;
  const certPct = pct(c.certified, whole);
  const start = job?.start_date, end = job?.end_date;
  const span = start && end ? daysBetween(start, end) : 0;
  const gone = span ? Math.max(0, Math.min(span, daysBetween(start, meta.today))) : 0;
  const timePct = span ? Math.round((gone / span) * 1000) / 10 : null;
  const left = end ? daysBetween(meta.today, end) : null;
  const behind = timePct != null ? Math.round(timePct - certPct) : 0;
  const value = short(whole);
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div>
        <span className="code"><i aria-hidden />{d.scope ? d.scope.code : job ? `All projects, ${job.code} running` : `${active.length} projects running`}</span>
        <h1 id="hero-title">{job ? job.name : 'All projects'}</h1>
        {job && <p className="where">{[job.client, job.location].filter(Boolean).join(', ')}{end ? `. Completion due ${date(end)}.` : ''}</p>}
        <div className="actions">
          <Link className="btn" to="/expenses?new=1">Enter a bill</Link>
          <Link className="btn primary" to="/payments?new=1">Make a payment</Link>
        </div>
      </div>
      <div className="hero-draw" aria-hidden>
        <SiteDraft progress={Math.min(100, certPct) / 100} level={`${Math.round(certPct)}% certified`} floors={4} scale={7} step={14} />
      </div>
      <div>
        <div className="figs">
          <div><b>{value.replace(/ (Cr|L)$/, '')}<small>{/ (Cr|L)$/.exec(value)?.[1] || ''}</small></b><span>Contract value</span></div>
          <div><b>{certPct}<small>%</small></b><span>Certified in running bills</span></div>
          <div>{left != null
            ? <><b>{Math.abs(left)}</b><span>{left >= 0 ? 'Days to completion' : 'Days past completion'}</span></>
            : <><b>{d.milestones.filter((m: any) => m.done_date).length}<small>/{d.milestones.length}</small></b><span>Milestones done</span></>}
          </div>
        </div>
        {timePct != null && (
          <div className="pace">
            <div className="pace-row"><span>Time used</span><div className="pace-track"><i style={{ width: `${timePct}%` }} /></div><b>{Math.round(timePct)}%</b></div>
            <div className="pace-row"><span>Work certified</span><div className={`pace-track work ${behind > 10 ? 'late' : ''}`}><i style={{ width: `${Math.min(100, certPct)}%` }} /></div><b>{Math.round(certPct)}%</b></div>
            <p className="pace-note">{behind > 10
              ? <>Billing runs <b>{behind} points behind</b> the calendar.</>
              : behind < -5 ? 'Billing is ahead of the calendar.' : 'Billing is keeping pace with the calendar.'}</p>
          </div>
        )}
      </div>
    </section>
  );
}
