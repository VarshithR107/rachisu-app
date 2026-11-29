import { useEffect, useMemo, useState } from 'react';
import { List, Rows3 } from 'lucide-react';
import { useApi, useScope } from '../api';
import { Empty, Load, Page, Panel, TabPanel, Timeline, useTab } from '../components/ui';
import { countBy, Facets } from '../components/table';
import { activityIcon, activityTone, entityWord } from '../components/activity';
import { date, daysBetween } from '../lib/format';

const KINDS: { key: string; label: string }[] = [
  { key: 'all', label: 'Everything' }, { key: 'wait', label: 'Entered and raised' }, { key: 'good', label: 'Approved and paid' },
  { key: 'bad', label: 'Turned down' }, { key: 'info', label: 'Other changes' },
];

export default function Audit() {
  const { meta } = useScope();
  const [text, setText] = useState('');
  const [find, setFind] = useState('');
  const [kind, setKind] = useState('all');
  const [view, setView] = useTab(['timeline', 'table'], 'view');
  useEffect(() => { const t = setTimeout(() => setFind(text.trim()), 250); return () => clearTimeout(t); }, [text]);
  const s = useApi(`audit${find ? `?q=${encodeURIComponent(find)}` : ''}`);
  const rows = useMemo(() => (s.data || []).filter((a: any) => kind === 'all' || activityTone(a.action) === kind), [s.data, kind]);
  const counts = countBy(s.data, (a: any) => activityTone(a.action));
  // one group per day, newest first, as the server sends them
  const days = useMemo(() => {
    const m = new Map<string, any[]>();
    for (const a of rows) { const d = String(a.at).slice(0, 10); if (!m.has(d)) m.set(d, []); m.get(d)!.push(a); }
    return [...m.entries()];
  }, [rows]);
  const ago = (d: string) => { const n = daysBetween(d, meta.today); return n === 0 ? 'Today' : n === 1 ? 'Yesterday' : `${n} days ago`; };

  return (
    <Page title="Audit trail" sub="Who entered, approved, paid or changed what, newest first. Entries here cannot be edited." actions={
      <div className="seg view-seg" role="group" aria-label="Show the trail as">
        <button aria-pressed={view === 'timeline'} onClick={() => setView('timeline')}><Rows3 aria-hidden />Timeline</button>
        <button aria-pressed={view === 'table'} onClick={() => setView('table')}><List aria-hidden />Table</button>
      </div>}>
      <div className="filters"><input className="grow" type="search" placeholder="Search by person, action or reference" value={text} onChange={(e) => setText(e.target.value)} aria-label="Search the audit trail" /></div>
      <Facets label="Kind of entry" value={kind} onChange={setKind} options={KINDS.map((k) => ({ ...k, n: s.data ? (k.key === 'all' ? s.data.length : counts[k.key] || 0) : null }))} />
      <Panel>
        <Load s={s}>{() => rows.length ? (
          <TabPanel k={view}>
            {view === 'timeline' ? (
              <Timeline groups={days.map(([d, list]) => ({
                key: d, label: date(d), sub: `${ago(d)}, ${list.length} ${list.length === 1 ? 'entry' : 'entries'}`, done: true,
                items: list.map((a: any) => {
                  const I = activityIcon(a.entity);
                  return (
                    <div className="tl-item tl-act" key={a.id}>
                      <span className={`feed-ic ${activityTone(a.action)}`} aria-hidden><I /></span>
                      <div>
                        <div><b>{a.actor}</b> {a.action} {entityWord(a.entity)} <strong>{a.entity_ref}</strong></div>
                        {a.detail && <div className="sub">{a.detail}</div>}
                      </div>
                      <time className="sub nowrap" dateTime={a.at}>{String(a.at).slice(11, 16)}</time>
                    </div>
                  );
                }),
              }))} />
            ) : (
              <div className="tbl-wrap"><table className="tbl">
                <thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">Did</th><th scope="col">To</th><th scope="col">Detail</th></tr></thead>
                <tbody>{rows.map((a: any) => (
                  <tr key={a.id}><td className="nowrap">{date(a.at)} <span className="sub">{String(a.at).slice(11, 16)}</span></td><td>{a.actor}</td><td>{a.action}</td><td>{entityWord(a.entity)} <strong>{a.entity_ref}</strong></td><td>{a.detail}</td></tr>
                ))}</tbody>
              </table></div>
            )}
          </TabPanel>
        ) : <Empty title="Nothing in the trail matches that">Clear the search, or pick another kind above.</Empty>}</Load>
      </Panel>
      {s.data?.length === 300 && <p className="muted small">Showing the latest 300 entries. Search to reach older ones.</p>}
    </Page>
  );
}
