import { useState } from 'react';
import { SiteDraft } from '../components/Drawings';
import { Link, useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { api, useApi, useScope } from '../api';
import { Empty, Field, Load, Modal, Page, Panel, Pill, Strip, useForm } from '../components/ui';
import { countBy, Facets } from '../components/table';
import { date, pct, short } from '../lib/format';

export default function Projects() {
  const s = useApi('projects');
  const { meta, reloadMeta, toast } = useScope();
  const [adding, setAdding] = useState(false);
  const [status, setStatus] = useState('all');
  const nav = useNavigate();
  const f = useForm({ code: '', name: '', client: '', executing_agency: '', location: '', state: '', quoted_value: '', tender_value: '', start_date: '', end_date: '', nit_no: '' });

  const save = () => f.run(async () => {
    const r = await api('projects', { body: { ...f.v, quoted_value: Number(f.v.quoted_value) || null, tender_value: Number(f.v.tender_value) || null } });
    toast(`Project ${r.code} created`);
    reloadMeta();
    nav(`/projects/${r.id}`);
  });

  return (
    <Page
      title="Projects"
      sub="Each job with its contract value, what has been certified and what it has cost so far."
      actions={<>
        {meta.tenders_available && <Link className="btn" to="/tenders">Open one from a tender</Link>}
        <button className="btn primary" onClick={() => setAdding(true)}><Plus aria-hidden />New project</button>
      </>}
    >
      <Load s={s}>
        {(all) => {
          const rows = all.filter((p: any) => status === 'all' || p.status === status);
          const counts = countBy(all, (p: any) => p.status);
          const sum = (f: (p: any) => number) => all.filter((p: any) => p.status === 'active').reduce((a: number, p: any) => a + (f(p) || 0), 0);
          return (<>
          {all.length > 0 && <Strip items={[
            { k: 'Projects running', v: counts.active || 0, n: `${all.length} on record` },
            { k: 'Contract value running', v: short(sum((p) => p.quoted_value || p.tender_value)) },
            { k: 'Certified on running jobs', v: short(sum((p) => p.certified)) },
            { k: 'Cost booked on running jobs', v: short(sum((p) => p.billed + p.labour)) },
          ]} />}
          {Object.keys(counts).length > 1 && <Facets label="Project status" value={status} onChange={setStatus} options={[
            { key: 'all', label: 'All projects', n: all.length },
            ...Object.keys(counts).sort().map((k) => ({ key: k, label: k[0].toUpperCase() + k.slice(1), n: counts[k] })),
          ]} />}
          {rows.length ? (
          <div className="jobs">
            {rows.map((p: any) => {
              const cost = p.billed + p.labour;
              const whole = p.quoted_value || p.tender_value;
              return (
                <Link key={p.id} to={`/projects/${p.id}`} className="panel job">
                  <div className="job-print">
                    <h2 className="code">{p.code}</h2>
                    <Pill s={p.status} />
                    <SiteDraft className="mini" progress={p.status === 'completed' ? 1 : Math.min(100, pct(p.certified, whole)) / 100} floors={4} bx={3} by={2} scale={5} step={20} />
                  </div>
                  <div className="panel-body">
                    <h3>{p.name}</h3>
                    <p>{[p.client, p.location].filter(Boolean).join(', ')}</p>
                  </div>
                  <div className="gauge" role="img" aria-label={`Certified ${pct(p.certified, whole)} percent, spent ${pct(cost, whole)} percent of contract`}>
                    <div className="gauge-bar">
                      <i className="g-cert" style={{ width: `${Math.min(100, pct(p.certified, whole))}%` }} />
                      <i className="g-cost" style={{ width: `${Math.min(100, pct(cost, whole))}%` }} />
                    </div>
                    <div className="gauge-key"><span><b>{pct(p.certified, whole)}%</b> certified</span><span><b>{pct(cost, whole)}%</b> spent</span></div>
                  </div>
                  <dl className="kv" style={{ borderTop: '1px solid var(--rule)' }}>
                    <dt>Contract</dt><dd>{short(p.quoted_value || p.tender_value)}</dd>
                    <dt>Certified</dt><dd>{short(p.certified)} <span className="muted">{pct(p.certified, p.quoted_value)}%</span></dd>
                    <dt>Cost so far</dt><dd>{short(cost)} <span className="muted">{pct(cost, p.quoted_value)}%</span></dd>
                    <dt>Period</dt><dd>{date(p.start_date)} to {date(p.end_date)}</dd>
                  </dl>
                </Link>
              );
            })}
          </div>
        ) : (
          <Panel><Empty title={all.length ? 'No projects with this status' : 'No projects yet'}>{all.length ? 'Pick another chip above.' : 'Add one with New project, or open one from a tender.'}</Empty></Panel>
        )}
          </>);
        }}
      </Load>

      {adding && (
        <Modal title="New project" onClose={() => setAdding(false)} footer={<>
          <button className="btn" onClick={() => setAdding(false)}>Cancel</button>
          <button className="btn primary" onClick={save} disabled={f.busy}>Create project</button>
        </>}>
          {f.error && <div className="err">{f.error}</div>}
          <div className="form">
            <Field label="Project code" hint="Short and unique, for example CUPK-002"><input value={f.v.code} onChange={f.set('code')} /></Field>
            <Field label="NIT number"><input value={f.v.nit_no} onChange={f.set('nit_no')} /></Field>
            <Field label="Name of work" full><input value={f.v.name} onChange={f.set('name')} /></Field>
            <Field label="Client"><input value={f.v.client} onChange={f.set('client')} /></Field>
            <Field label="Executing agency"><input value={f.v.executing_agency} onChange={f.set('executing_agency')} /></Field>
            <Field label="Location"><input value={f.v.location} onChange={f.set('location')} /></Field>
            <Field label="State"><input value={f.v.state} onChange={f.set('state')} /></Field>
            <Field label="Estimated cost in the tender" suffix="₹"><input inputMode="numeric" value={f.v.tender_value} onChange={f.set('tender_value')} /></Field>
            <Field label="Your quoted value" suffix="₹"><input inputMode="numeric" value={f.v.quoted_value} onChange={f.set('quoted_value')} /></Field>
            <Field label="Start date"><input type="date" value={f.v.start_date} onChange={f.set('start_date')} /></Field>
            <Field label="Completion date"><input type="date" value={f.v.end_date} onChange={f.set('end_date')} /></Field>
          </div>
        </Modal>
      )}
    </Page>
  );
}
