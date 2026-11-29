import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { api, useApi, useScope } from '../api';
import { Empty, Field, Load, Modal, Page, Panel, Pill, Strip, TabPanel, Tabs, useForm, useTab } from '../components/ui';
import { acct, date, dayMonth, inr, month, num, short, todayIso } from '../lib/format';
import { countBy, Facets, useTable } from '../components/table';

function Daily({ projectId }: { projectId: number }) {
  const { toast, reloadMeta } = useScope();
  const [day, setDay] = useState(todayIso());
  const s = useApi(`attendance/day?project=${projectId}&date=${day}`);
  const [marks, setMarks] = useState<Record<number, { shift: number; ot: number }>>({});
  const [busy, setBusy] = useState<number | null>(null);
  useEffect(() => {
    if (!s.data) return;
    const m: any = {};
    s.data.teams.forEach((t: any) => t.workers.forEach((w: any) => { m[w.id] = { shift: w.shift, ot: w.ot_hours }; }));
    setMarks(m);
  }, [s.data]);
  const set = (id: number, patch: any) => setMarks((m) => ({ ...m, [id]: { ...m[id], ...patch } }));
  const submit = async (t: any) => {
    setBusy(t.team.id);
    try {
      const r = await api('attendance/day', { body: { date: day, project_id: projectId, vendor_id: t.team.id, entries: t.workers.map((w: any) => ({ worker_id: w.id, shift: marks[w.id]?.shift || 0, ot_hours: marks[w.id]?.ot || 0 })) } });
      toast(`${r.batch_id} submitted for approval`); s.reload(); reloadMeta();
    } catch (e: any) { toast(e.message, 'bad'); } finally { setBusy(null); }
  };
  return (
    <>
      <div className="filters"><label>Day <input type="date" max={todayIso()} value={day} onChange={(e) => e.target.value && setDay(e.target.value)} /></label></div>
      <Load s={s}>
        {(d) => d.teams.map((t: any) => {
          const locked = t.batch?.status === 'approved';
          const present = t.workers.filter((w: any) => (marks[w.id]?.shift || 0) > 0);
          const wages = present.reduce((a: number, w: any) => a + w.daily_rate * marks[w.id].shift + (w.daily_rate / 8) * (marks[w.id].ot || 0), 0);
          return (
            <Panel key={t.team.id} title={t.team.name}
              note={`${present.length} of ${t.workers.length} present, ${inr(wages)}`}
              actions={<>
                {t.batch && <Pill s={t.batch.status} label={`${t.batch.batch_id}, ${t.batch.status === 'pending' ? 'waiting' : t.batch.status}`} />}
                {!locked && <button className="btn sm" onClick={() => t.workers.forEach((w: any) => set(w.id, { shift: 1 }))}>Mark all present</button>}
                {!locked && <button className="btn primary sm" disabled={busy === t.team.id || !present.length} onClick={() => submit(t)}>{t.batch ? 'Submit again' : 'Submit for approval'}</button>}
              </>}>
              {t.workers.length ? (
                <div className="tbl-wrap free">
                  <table className="tbl">
                    <thead><tr><th>Worker</th><th>Trade</th><th className="num">Daily rate</th><th>Shift</th><th>Overtime hours</th></tr></thead>
                    <tbody>{t.workers.map((w: any) => {
                      const m = marks[w.id] || { shift: 0, ot: 0 };
                      return (
                        <tr key={w.id}>
                          <td>{w.name} <span className="sub">{w.code}</span></td><td>{w.trade}</td><td className="num">{inr(w.daily_rate)}</td>
                          <td><div className="seg" role="group" aria-label={`Shift for ${w.name}`}>
                            {[[0, 'Absent'], [0.5, 'Half'], [1, 'Full']].map(([v, label]) => (
                              <button key={label} disabled={locked} aria-pressed={m.shift === v} onClick={() => set(w.id, { shift: v, ot: v ? m.ot : 0 })}>{label}</button>
                            ))}
                          </div></td>
                          <td><input style={{ width: 70 }} type="number" min={0} max={8} step={0.5} disabled={locked || !m.shift} value={m.ot || ''} onChange={(e) => set(w.id, { ot: Number(e.target.value) })} aria-label={`Overtime hours for ${w.name}`} /></td>
                        </tr>
                      );
                    })}</tbody>
                  </table>
                </div>
              ) : <Empty title="No active workers in this team">Add workers under the Workers tab.</Empty>}
            </Panel>
          );
        })}
      </Load>
    </>
  );
}

function Weekly() {
  const { q, meta, toast } = useScope();
  const s = useApi(q('attendance/weekly'));
  const [paying, setPaying] = useState<any | null>(null);
  const split = useApi(paying ? `attendance/weekly/split?project=${paying.project_id}&vendor=${paying.vendor_id}&week_start=${paying.week_start}` : null);
  const f = useForm({ mode: 'Bank Transfer', transfer_type: 'IMPS', bank_account_id: meta.bank_accounts[0]?.id || '', utr: '', pay_date: todayIso() });
  const pay = () => f.run(async () => {
    const r = await api('attendance/weekly/pay', { body: { ...f.v, vendor_id: paying.vendor_id, project_id: paying.project_id, week_start: paying.week_start } });
    toast(`${r.payment_id} recorded, ${inr(r.amount)}`); setPaying(null); s.reload();
  });
  return (
    <Load s={s}>
      {(d) => (
        <>
          <Strip items={[
            { k: 'Approved and unpaid', v: short(d.weeks.reduce((a: number, w: any) => a + w.amount, 0)), tone: d.weeks.length ? 'due' : 'ok' },
            { k: 'Team-weeks to pay', v: d.weeks.length },
            { k: 'Days still waiting for approval', v: d.waiting_approval, n: d.waiting_approval ? 'These join a week once approved' : undefined },
          ]} />
          <Panel title="Weeks to pay" note="A labour week runs Saturday to Friday">
            {d.weeks.length ? (
              <div className="tbl-wrap"><table className="tbl">
                <thead><tr><th>Week</th><th>Team</th><th className="num">Days worked</th><th className="num">Man-days</th><th className="num">Wages</th><th /></tr></thead>
                <tbody>{d.weeks.map((w: any) => (
                  <tr key={`${w.week_start}-${w.vendor_id}-${w.project_id}`}><td className="nowrap">{dayMonth(w.week_start)} to {date(w.week_end)}</td><td>{w.team}</td><td className="num">{w.days}</td><td className="num">{w.man_days}</td><td className="num">{inr(w.amount)}</td>
                    <td className="num"><button className="btn primary sm" onClick={() => setPaying(w)}>Pay this week</button></td></tr>
                ))}</tbody>
              </table></div>
            ) : <Empty title="No approved attendance is waiting for payment" />}
          </Panel>
          {paying && (
            <Modal wide title={`Pay ${paying.team}, week of ${dayMonth(paying.week_start)}`} onClose={() => setPaying(null)} footer={<>
              <button className="btn" onClick={() => setPaying(null)}>Cancel</button><button className="btn primary" disabled={f.busy} onClick={pay}>Record payment of {inr(paying.amount)}</button>
            </>}>
              {f.error && <div className="err">{f.error}</div>}
              <div className="form">
                <Field label="Mode"><select value={f.v.mode} onChange={f.set('mode')}>{['Bank Transfer', 'UPI', 'Cash'].map((m) => <option key={m}>{m}</option>)}</select></Field>
                <Field label="Payment date"><input type="date" max={todayIso()} value={f.v.pay_date} onChange={f.set('pay_date')} /></Field>
                {f.v.mode !== 'Cash' && <Field label="Paid from"><select value={f.v.bank_account_id} onChange={f.set('bank_account_id')}>{meta.bank_accounts.map((b: any) => <option key={b.id} value={b.id}>{b.bank}, {acct(b.account_no)}</option>)}</select></Field>}
                {f.v.mode !== 'Cash' && <Field label="UTR"><input value={f.v.utr} onChange={f.set('utr')} /></Field>}
              </div>
              <h3 style={{ margin: '16px 0 8px' }}>Split by worker</h3>
              <Load s={split}>{(rows) => (
                <div className="tbl-wrap" style={{ maxHeight: 260, border: '1px solid var(--rule)', borderRadius: 5 }}><table className="tbl">
                  <thead><tr><th>Worker</th><th>Trade</th><th className="num">Days</th><th className="num">Overtime</th><th className="num">Wages</th></tr></thead>
                  <tbody>{rows.map((r: any) => <tr key={r.code}><td>{r.name} <span className="sub">{r.code}</span></td><td>{r.trade}</td><td className="num">{r.days}</td><td className="num">{r.ot ? `${r.ot} h` : ''}</td><td className="num">{inr(r.amount)}</td></tr>)}</tbody>
                </table></div>
              )}</Load>
            </Modal>
          )}
        </>
      )}
    </Load>
  );
}

function History() {
  const { q } = useScope();
  const s = useApi(q('attendance/batches'));
  return (
    <Panel title="Daily submissions" note="Latest 120"><Load s={s}>{(rows) => rows.length ? (
      <div className="tbl-wrap"><table className="tbl">
        <thead><tr><th>Batch</th><th>Work date</th><th>Team</th><th className="num">Workers</th><th className="num">Wages</th><th>Submitted by</th><th>Status</th><th>Paid in</th></tr></thead>
        <tbody>{rows.map((b: any) => (
          <tr key={b.id}><td className="ref">{b.batch_id}</td><td className="nowrap">{date(b.work_date)}</td><td>{b.team}</td><td className="num">{b.workers}</td><td className="num">{inr(b.amount)}</td><td>{b.submitted_by}</td><td><Pill s={b.status} /></td><td className="ref">{b.paid_ref || ''}</td></tr>
        ))}</tbody>
      </table></div>
    ) : <Empty title="No attendance submitted yet" />}</Load></Panel>
  );
}

function Payroll() {
  const { q, meta } = useScope();
  const [m, setM] = useState(meta.today.slice(0, 7));
  const s = useApi(q(`attendance/payroll?month=${m}`));
  return (
    <>
      <div className="filters"><label>Month <input type="month" value={m} max={meta.today.slice(0, 7)} onChange={(e) => e.target.value && setM(e.target.value)} /></label></div>
      <Load s={s}>{(d) => {
        const earned = d.rows.reduce((a: number, r: any) => a + r.earned, 0), paid = d.rows.reduce((a: number, r: any) => a + r.paid, 0);
        return (
          <Panel title={`Payroll for ${month(d.month)}`} note="Approved attendance only">
            {d.rows.length ? (
              <div className="tbl-wrap"><table className="tbl">
                <thead><tr><th>Worker</th><th>Team</th><th>Trade</th><th className="num">Rate</th><th className="num">Days</th><th className="num">Overtime</th><th className="num">Earned</th><th className="num">Paid</th><th className="num">Due</th></tr></thead>
                <tbody>{d.rows.map((r: any) => (
                  <tr key={r.code}><td>{r.name} <span className="sub">{r.code}</span></td><td>{r.team}</td><td>{r.trade}</td><td className="num">{inr(r.daily_rate)}</td><td className="num">{r.days}</td><td className="num">{r.ot ? `${r.ot} h` : ''}</td>
                    <td className="num">{inr(r.earned)}</td><td className="num">{inr(r.paid)}</td><td className={`num ${r.earned - r.paid > 0.5 ? 'due' : ''}`}>{r.earned - r.paid > 0.5 ? inr(r.earned - r.paid) : ''}</td></tr>
                ))}</tbody>
                <tfoot><tr><td colSpan={6}>Total, {d.rows.length} workers</td><td className="num">{inr(earned)}</td><td className="num">{inr(paid)}</td><td className="num">{inr(earned - paid)}</td></tr></tfoot>
              </table></div>
            ) : <Empty title={`No approved attendance in ${month(d.month)}`} />}
          </Panel>
        );
      }}</Load>
    </>
  );
}

export function Workers() {
  const { meta, toast } = useScope();
  const s = useApi('workers');
  const [adding, setAdding] = useState(false);
  const [show, setShow] = useState('active');
  const on = (w: any) => (w.active ? 'active' : 'inactive');
  const counts = countBy(s.data, on);
  const wt = useTable((s.data || []).filter((w: any) => show === 'all' || on(w) === show), {
    sort: { worker: (w: any) => w.name, team: (w: any) => w.team, trade: (w: any) => w.trade, rate: (w: any) => w.daily_rate, seen: (w: any) => w.last_seen },
    initial: { key: 'worker', dir: 'asc' },
  });
  const teams = meta.vendors.filter((v: any) => v.kind === 'contractor');
  const f = useForm({ name: '', trade: 'Helper', vendor_id: teams[0]?.id || '', daily_rate: '', phone: '', pf_no: '', esi_no: '' });
  const save = () => f.run(async () => { const r = await api('workers', { body: f.v }); toast(`${r.code} added`); setAdding(false); s.reload(); });
  const toggle = async (w: any) => {
    try { await api(`workers/${w.id}`, { method: 'PATCH', body: { active: w.active ? 0 : 1 } }); s.reload(); } catch (e: any) { toast(e.message, 'bad'); }
  };
  return (
    <Panel title="Workers" actions={<button className="btn primary sm" onClick={() => setAdding(true)}><Plus aria-hidden />Add a worker</button>}>
      <Load s={s}>{(rows) => (<>
        <Facets label="Which workers" value={show} onChange={setShow} options={[
          { key: 'active', label: 'On the rolls', n: counts.active || 0 }, { key: 'inactive', label: 'Deactivated', n: counts.inactive || 0 }, { key: 'all', label: 'Everyone', n: rows.length },
        ]} />
        <div className="tbl-wrap"><table className="tbl">
          <thead><tr>{wt.th('worker', 'Worker')}{wt.th('team', 'Team')}{wt.th('trade', 'Trade')}{wt.th('rate', 'Daily rate', { num: true })}<th>PF number</th><th>ESI number</th>{wt.th('seen', 'Last on site', { className: 'nowrap' })}<th><span className="sr-only">Change</span></th></tr></thead>
          <tbody>{wt.rows.map((w: any) => (
            <tr key={w.id} style={w.active ? undefined : { opacity: 0.55 }}><td>{w.name} <span className="sub">{w.code}</span></td><td>{w.team}</td><td>{w.trade}</td><td className="num">{inr(w.daily_rate)}</td>
              <td>{w.pf_no || <span className="due">Missing</span>}</td><td>{w.esi_no || <span className="due">Missing</span>}</td><td className="nowrap">{date(w.last_seen) || 'Never'}</td>
              <td><button className="btn quiet sm" onClick={() => toggle(w)}>{w.active ? 'Deactivate' : 'Reactivate'}</button></td></tr>
          ))}</tbody>
        </table></div>
        {wt.pager}
      </>)}</Load>
      {adding && (
        <Modal title="Add a worker" onClose={() => setAdding(false)} footer={<><button className="btn" onClick={() => setAdding(false)}>Cancel</button><button className="btn primary" disabled={f.busy} onClick={save}>Add worker</button></>}>
          {f.error && <div className="err">{f.error}</div>}
          <div className="form">
            <Field label="Name"><input value={f.v.name} onChange={f.set('name')} /></Field>
            <Field label="Labour team"><select value={f.v.vendor_id} onChange={f.set('vendor_id')}>{teams.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
            <Field label="Trade"><select value={f.v.trade} onChange={f.set('trade')}>{['Helper', 'Mason', 'Bar bender', 'Carpenter', 'Electrician', 'Plumber', 'Painter', 'Operator', 'Supervisor'].map((t) => <option key={t}>{t}</option>)}</select></Field>
            <Field label="Daily rate" suffix="₹"><input inputMode="numeric" value={f.v.daily_rate} onChange={f.set('daily_rate')} /></Field>
            <Field label="Phone"><input inputMode="tel" value={f.v.phone} onChange={f.set('phone')} /></Field>
            <Field label="PF number"><input value={f.v.pf_no} onChange={f.set('pf_no')} /></Field>
            <Field label="ESI number"><input value={f.v.esi_no} onChange={f.set('esi_no')} /></Field>
          </div>
        </Modal>
      )}
    </Panel>
  );
}

export default function Attendance() {
  const { project, meta } = useScope();
  const [tab, setTab] = useTab(['daily', 'weekly', 'history', 'payroll', 'workers']);
  const pid = project || (meta.projects.length === 1 ? meta.projects[0].id : null);
  return (
    <Page title="Attendance" sub="Mark who worked each day, approve it, then pay each team by the week.">
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'daily', label: 'Daily' }, { key: 'weekly', label: 'Weekly payment' }, { key: 'history', label: 'Submissions' }, { key: 'payroll', label: 'Payroll' }, { key: 'workers', label: 'Workers' },
      ]} />
<TabPanel k={tab}>
      {tab === 'daily' && (pid ? <Daily projectId={pid} /> : <Panel><Empty title="Choose a project first">Attendance is marked for one project at a time. Pick it in the bar at the top.</Empty></Panel>)}
      {tab === 'weekly' && <Weekly />}
      {tab === 'history' && <History />}
      {tab === 'payroll' && <Payroll />}
      {tab === 'workers' && <Workers />}
</TabPanel>
    </Page>
  );
}
