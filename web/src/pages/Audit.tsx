import { useEffect, useState } from 'react';
import { useApi } from '../api';
import { Empty, Load, Page, Panel } from '../components/ui';
import { date } from '../lib/format';

export default function Audit() {
  const [text, setText] = useState('');
  const [find, setFind] = useState('');
  useEffect(() => { const t = setTimeout(() => setFind(text.trim()), 250); return () => clearTimeout(t); }, [text]);
  const s = useApi(`audit${find ? `?q=${encodeURIComponent(find)}` : ''}`);
  return (
    <Page title="Audit trail" sub="Who entered, approved, paid or changed what, newest first. Entries here cannot be edited.">
      <div className="filters"><input className="grow" type="search" placeholder="Search by person, action or reference" value={text} onChange={(e) => setText(e.target.value)} aria-label="Search the audit trail" /></div>
      <Panel>
        <Load s={s}>{(rows) => rows.length ? (
          <div className="tbl-wrap"><table className="tbl">
            <thead><tr><th>When</th><th>Who</th><th>Did</th><th>To</th><th>Detail</th></tr></thead>
            <tbody>{rows.map((a: any) => (
              <tr key={a.id}><td className="nowrap">{date(a.at)} <span className="sub">{String(a.at).slice(11, 16)}</span></td><td>{a.actor}</td><td>{a.action}</td><td>{a.entity} <strong>{a.entity_ref}</strong></td><td>{a.detail}</td></tr>
            ))}</tbody>
          </table></div>
        ) : <Empty title="Nothing in the trail matches that" />}</Load>
      </Panel>
    </Page>
  );
}
