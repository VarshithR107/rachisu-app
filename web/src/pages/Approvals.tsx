import { useState } from 'react';
import { Check, Columns3, List, X } from 'lucide-react';
import { api, useApi, useScope } from '../api';
import { Empty, Field, Load, Modal, Page, Panel, Tabs, useTab } from '../components/ui';
import { date, daysBetween, inr } from '../lib/format';

const KINDS = [['all', 'All'], ['expense', 'Bills'], ['attendance', 'Attendance'], ['po', 'Purchase orders'], ['grn', 'Goods received'], ['vendor', 'New vendors']];
const kindLabel: Record<string, string> = { expense: 'Bill', attendance: 'Attendance', po: 'Purchase order', grn: 'Goods received', vendor: 'New vendor' };

export default function Approvals() {
  const { q, meta, reloadMeta, toast } = useScope();
  const s = useApi(q('approvals'));
  const [tab, setTab] = useTab(KINDS.map((k) => k[0]));
  const [view, setView] = useTab(['list', 'board'], 'view');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [rejecting, setRejecting] = useState<any[] | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const key = (i: any) => `${i.kind}:${i.id}`;

  const decide = async (items: any[], decision: 'approved' | 'rejected', why = '') => {
    setBusy(true);
    try {
      const r = await api('approvals/decide', { body: { items: items.map((i) => ({ kind: i.kind, id: i.id })), decision, reason: why } });
      toast(`${r.done} ${decision}${r.skipped ? `. ${r.skipped} had already been decided.` : ''}`);
      setPicked(new Set()); setRejecting(null); setReason('');
      s.reload(); reloadMeta();
    } catch (e: any) { toast(e.message, 'bad'); } finally { setBusy(false); }
  };

  return (
    <Page title="Approvals" sub="Nothing here counts towards cost, stock or wages until you approve it." actions={
      <div className="seg view-seg" role="group" aria-label="Show approvals as">
        <button aria-pressed={view === 'list'} onClick={() => setView('list')}><List aria-hidden />List</button>
        <button aria-pressed={view === 'board'} onClick={() => setView('board')}><Columns3 aria-hidden />Board</button>
      </div>}>
      <Load s={s}>
        {(d) => {
          const items = d.items.filter((i: any) => tab === 'all' || i.kind === tab);
          const chosen = items.filter((i: any) => picked.has(key(i)));
          const all = items.length > 0 && chosen.length === items.length;
          const toggle = (i: any) => setPicked((p) => { const n = new Set(p); n.has(key(i)) ? n.delete(key(i)) : n.add(key(i)); return n; });
          if (view === 'board') return <Board items={d.items} today={meta.today} busy={busy} onApprove={(i) => decide([i], 'approved')} onReject={(i) => setRejecting([i])} />;
          return (
            <>
              <Tabs value={tab} onChange={(t) => { setTab(t); setPicked(new Set()); }} tabs={KINDS.map(([k, label]) => ({ key: k, label, n: d.counts[k] }))} />
              <Panel
                title={chosen.length ? `${chosen.length} selected, ${inr(chosen.reduce((a: number, i: any) => a + (i.amount || 0), 0))}` : `${items.length} waiting`}
                actions={<>
                  <button className="btn danger sm" disabled={!chosen.length || busy} onClick={() => setRejecting(chosen)}><X aria-hidden />Reject selected</button>
                  <button className="btn primary sm" disabled={!chosen.length || busy} onClick={() => decide(chosen, 'approved')}><Check aria-hidden />Approve selected</button>
                </>}
              >
                {items.length ? (
                  <div className="tbl-wrap">
                    <table className="tbl">
                      <thead><tr>
                        <th><input type="checkbox" aria-label="Select all" checked={all} onChange={() => setPicked(all ? new Set() : new Set(items.map(key)))} /></th>
                        <th>Reference</th><th>From</th><th>What</th><th>Date</th><th>Entered by</th><th className="num">Amount</th><th />
                      </tr></thead>
                      <tbody>
                        {items.map((i: any) => (
                          <tr key={key(i)}>
                            <td><input type="checkbox" aria-label={`Select ${i.ref}`} checked={picked.has(key(i))} onChange={() => toggle(i)} /></td>
                            <td className="ref">{i.ref}<div className="sub">{kindLabel[i.kind]}</div></td>
                            <td>{i.title}{i.project && <div className="sub">{i.project}</div>}</td>
                            <td>{i.sub}</td>
                            <td className="nowrap">{i.date ? <>{date(i.date)}<div className="sub">{daysBetween(i.date, meta.today)} days ago</div></> : ''}</td>
                            <td>{i.by}</td>
                            <td className="num">{i.amount != null ? inr(i.amount) : ''}</td>
                            <td className="nowrap">
                              <button className="btn quiet sm" disabled={busy} onClick={() => decide([i], 'approved')}>Approve</button>
                              <button className="btn quiet sm" disabled={busy} onClick={() => setRejecting([i])}>Reject</button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <Empty title="Nothing is waiting here">New bills, attendance and orders appear as the site enters them.</Empty>}
              </Panel>
            </>
          );
        }}
      </Load>
      {rejecting && (
        <Modal title={`Reject ${rejecting.length === 1 ? rejecting[0].ref : `${rejecting.length} items`}`} onClose={() => setRejecting(null)} footer={<>
          <button className="btn" onClick={() => setRejecting(null)}>Cancel</button>
          <button className="btn danger" disabled={busy || !reason.trim()} onClick={() => decide(rejecting, 'rejected', reason.trim())}>Reject</button>
        </>}>
          <Field label="Reason" hint="The person who entered it will see this in the audit trail."><textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </Modal>
      )}
    </Page>
  );
}

/** Everything waiting, one column per kind, oldest first: the queue read left to right like a pipeline. */
function Board({ items, today, busy, onApprove, onReject }: { items: any[]; today: string; busy: boolean; onApprove: (i: any) => void; onReject: (i: any) => void }) {
  const cols = KINDS.filter(([k]) => k !== 'all').map(([k, label]) => {
    const list = items.filter((i) => i.kind === k).sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    return { k, label, list, total: list.reduce((a, i) => a + (i.amount || 0), 0) };
  });
  return (
    <div className="board">
      {cols.map((c) => (
        <section key={c.k} className={`board-col k-${c.k}`} aria-label={`${c.label}, ${c.list.length} waiting`}>
          <header>
            <h2>{c.label}</h2><span className="n">{c.list.length}</span>
            {c.total > 0 && <span className="sum">{inr(c.total)}</span>}
          </header>
          <div className="board-cards">
            {c.list.length ? c.list.map((i) => {
              const age = i.date ? daysBetween(i.date, today) : null;
              return (
                <article key={`${i.kind}:${i.id}`} className="bcard">
                  <div className="bcard-top"><span className="ref">{i.ref}</span>{i.project && <span className="proj">{i.project}</span>}</div>
                  <h3>{i.title}</h3>
                  {i.sub && <p>{i.sub}</p>}
                  <dl>
                    {i.amount != null && <div><dt>Amount</dt><dd className="amt">{inr(i.amount)}</dd></div>}
                    {age != null && <div><dt>Waiting</dt><dd className={age > 7 ? 'late' : ''}>{age === 0 ? 'Today' : `${age} day${age === 1 ? '' : 's'}`}</dd></div>}
                    {i.by && <div><dt>By</dt><dd title={i.by}>{i.by}</dd></div>}
                  </dl>
                  <div className="bcard-act">
                    <button className="btn quiet sm" disabled={busy} onClick={() => onReject(i)}>Reject</button>
                    <button className="btn primary sm" disabled={busy} onClick={() => onApprove(i)}><Check aria-hidden />Approve</button>
                  </div>
                </article>
              );
            }) : <p className="board-none">Nothing waiting</p>}
          </div>
        </section>
      ))}
    </div>
  );
}
