import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft, Check, FileDown, PenLine, Printer, Send, Trash2, X } from 'lucide-react';
import { api, useApi, useScope } from '../api';
import { Empty, Field, Load, Modal, Page, Panel, Pill, useForm } from '../components/ui';
import { date, todayIso } from '../lib/format';

type Letter = Record<string, any>;
type Data = { letters: Letter[]; company: any; gstin: any; projects: any[]; next_ref: string };

/** Starting points; words in [square brackets] must be filled in before the letter can go for approval. */
const TEMPLATES: { key: string; label: string; to?: Partial<Letter>; subject: string; reference: string; body: string }[] = [
  {
    key: 'payment-reminder', label: 'Payment reminder to a vendor',
    subject: 'Reminder for settlement of outstanding amount of ₹[amount]',
    reference: 'Our invoice no. [invoice no.] dated [date]',
    body: 'Dear Sir/Madam,\n\nThis is to remind you that a sum of ₹[amount] against the invoice referred above, for [work or material] supplied for {work}, remains outstanding as on date.\n\nWe request you to arrange the payment at the earliest, and in any case within [number] days of this letter. If the payment has already been made, please share the transaction details so that we can update our records.\n\nThank you for your co-operation.',
  },
  {
    key: 'eot', label: 'Extension of time request to client or CPWD', to: { to_name: 'The Executive Engineer', to_office: 'Central Public Works Department' },
    subject: 'Request for extension of time for {work}',
    reference: 'Agreement no. {agreement}\nStipulated date of completion: [date]',
    body: 'Sir,\n\nWith reference to the above, we submit that the work could not be completed by the stipulated date for the following reasons, which were beyond our control:\n\n1. [Reason, for example delay in handing over of site or drawings]\n2. [Reason, for example unprecedented rainfall from date to date]\n3. [Reason]\n\nThese hindrances have been recorded in the hindrance register maintained at site. In view of the above, we request you to kindly grant an extension of time of [number] months, up to [date], without levy of compensation under the relevant clause of the agreement.\n\nWe assure you of our best efforts to complete the work within the extended period.',
  },
  {
    key: 'hindrance', label: 'Hindrance register submission', to: { to_name: 'The Assistant Engineer', to_office: 'Central Public Works Department' },
    subject: 'Submission of hindrance register for {work}',
    reference: 'Agreement no. {agreement}',
    body: 'Sir,\n\nWe are submitting herewith a copy of the hindrance register for the period from [date] to [date] for your kind perusal and signature.\n\nThe major hindrances recorded during this period are:\n\n1. [Hindrance, with dates]\n2. [Hindrance, with dates]\n\nThe overall hindrance works out to [number] days. Kindly verify and sign the register so that it can be considered at the time of extension of time.',
  },
  {
    key: 'release-payment', label: 'Request for release of payment', to: { to_name: 'The Executive Engineer', to_office: 'Central Public Works Department' },
    subject: 'Request for release of payment against [running account bill no.] for {work}',
    reference: 'Agreement no. {agreement}\nBill submitted on [date]',
    body: 'Sir,\n\nWe have submitted the [running account bill no.] amounting to ₹[amount] on [date] for the work done up to [date]. The measurements have been recorded and checked at site.\n\nAs the work is progressing as per schedule and we have to meet our commitments to suppliers and labour, we request you to kindly release the payment at the earliest.',
  },
  {
    key: 'material-approval', label: 'Material approval request', to: { to_name: 'The Assistant Engineer', to_office: 'Central Public Works Department' },
    subject: 'Request for approval of [material] for {work}',
    reference: 'Agreement no. {agreement}',
    body: 'Sir,\n\nWe propose to use the following material in the above work:\n\nMaterial: [material and specification]\nMake or source: [manufacturer or supplier]\nQuantity: [quantity]\n\nTest certificates and samples are enclosed for your inspection. The material conforms to the specifications laid down in the agreement. We request you to kindly approve the same so that the work can proceed without delay.',
  },
  { key: 'blank', label: 'Blank letter', subject: '', reference: '', body: '' },
];

const blankLetter = (sign: string): Letter => ({
  letter_date: todayIso(), project_id: '', template: 'blank', to_name: '', to_designation: '', to_office: '', to_address: '',
  subject: '', reference: '', body: '', sign_name: sign, sign_designation: '',
});

const esc = (x: any) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const lines = (x: any) => esc(x).replace(/\n/g, '<br>');

/** The letter on the company letterhead, as one self-contained HTML page (for preview, print and Word). */
function letterHtml(l: Letter, d: Data, ref: string, opts: { print?: boolean; word?: boolean } = {}) {
  const co = d.company || {};
  const name = co.legal_name || co.trade_name || 'Company name';
  const gstin = d.gstin?.gstin;
  const contact = [co.phone && `Phone ${esc(co.phone)}`, co.email && `Email ${esc(co.email)}`, gstin && `GSTIN ${esc(gstin)}`].filter(Boolean).join(' &nbsp;|&nbsp; ');
  const to = [l.to_name, l.to_designation, l.to_office, l.to_address].filter(Boolean).map(lines).join('<br>');
  const paras = String(l.body || '').split(/\n{2,}/).map((p) => `<p>${lines(p)}</p>`).join('');
  const head = opts.word
    ? `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>${esc(ref)}</title><!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]-->`
    : `<!doctype html><html><head><meta charset="utf-8"><title>${esc(ref)}</title>`;
  return `${head}<style>
    @page { size: A4; margin: 18mm 18mm 20mm; }
    body { font: 12pt/1.5 'Times New Roman', Times, serif; color: #111; margin: ${opts.print || opts.word ? '0' : '28px 32px'}; background: #fff; }
    .lh { text-align: center; border-bottom: 2px solid #1C4F92; padding-bottom: 8px; margin-bottom: 14px; }
    .lh h1 { font: bold 20pt/1.2 Arial, Helvetica, sans-serif; letter-spacing: .04em; color: #1C4F92; margin: 0; }
    .lh .a { font-size: 10pt; margin-top: 3px; } .lh .c { font-size: 9.5pt; color: #333; margin-top: 2px; }
    table.rd { width: 100%; border-collapse: collapse; margin-bottom: 14px; } table.rd td { padding: 0; font-size: 11.5pt; }
    .to { margin-bottom: 12px; } .sub { margin: 12px 0 6px; } .sub b { text-decoration: underline; }
    .ref { margin-bottom: 10px; font-size: 11.5pt; } p { margin: 0 0 10px; text-align: justify; }
    .sign { margin-top: 26px; } .sign .gap { height: 46px; }
  </style></head><body>
    <div class="lh"><h1>${esc(name)}</h1>${co.address ? `<div class="a">${esc(co.address)}</div>` : ''}${contact ? `<div class="c">${contact}</div>` : ''}</div>
    <table class="rd"><tr><td>Ref: ${esc(ref)}</td><td style="text-align:right">Date: ${esc(date(l.letter_date))}</td></tr></table>
    ${to ? `<div class="to">To,<br>${to}</div>` : ''}
    ${l.subject ? `<div class="sub">Sub: <b>${esc(l.subject)}</b></div>` : ''}
    ${l.reference ? `<div class="ref">Ref: ${lines(l.reference)}</div>` : ''}
    ${paras}
    <div class="sign">Yours faithfully,<br>For ${esc(name)}<div class="gap"></div>${l.sign_name ? `<b>${esc(l.sign_name)}</b><br>` : ''}${esc(l.sign_designation || '')}</div>
    ${opts.print ? '<script>window.onload=function(){window.print()}</script>' : ''}
  </body></html>`;
}

function fillTokens(text: string, p: any) {
  return text.replace(/\{work\}/g, p?.name || '[name of work]').replace(/\{agreement\}/g, p?.nit_no || '[agreement no.]');
}

function Editor({ d, letter, onBack, onSaved }: { d: Data; letter: Letter | null; onBack: () => void; onSaved: (id: number) => void }) {
  const { user, toast } = useScope();
  const mine = !letter || letter.created_by === user.username;
  const editable = mine && (!letter || ['draft', 'rejected'].includes(letter.status));
  const f = useForm<Letter>(letter ? Object.fromEntries(Object.keys(blankLetter('')).map((k) => [k, letter[k] == null ? '' : String(letter[k])])) : blankLetter(user.name));
  const ref = letter?.ref_no || `${d.next_ref} (given when saved)`;
  const html = useMemo(() => letterHtml(f.v, d, ref), [f.v, d, ref]);
  const project = d.projects.find((p) => String(p.id) === String(f.v.project_id));

  const applyTemplate = (key: string) => {
    const t = TEMPLATES.find((x) => x.key === key);
    if (!t) return;
    if ((f.v.body || f.v.subject) && !window.confirm('Replace the subject, reference and body with this template?')) return;
    f.setV((s) => ({
      ...s, template: key, subject: fillTokens(t.subject, project), reference: fillTokens(t.reference, project), body: fillTokens(t.body, project),
      ...(t.to && !s.to_name && !s.to_office ? { ...t.to, to_address: project?.executing_agency || s.to_address } : {}),
    }));
  };
  const save = (submit: boolean) => f.run(async () => {
    const body = { ...f.v, submit };
    const r = letter ? await api(`letters/${letter.id}`, { method: 'PUT', body }) : await api('letters', { body });
    toast(submit ? `${r.ref_no} sent for approval` : `${r.ref_no} saved as a draft`);
    onSaved(r.id);
  });
  const print = () => {
    const w = window.open('', '_blank');
    if (!w) { toast('The browser blocked the print window. Allow pop-ups for this site and try again.', 'bad'); return; }
    w.document.write(letterHtml(f.v, d, letter?.ref_no || 'Draft', { print: true }));
    w.document.close();
  };
  const word = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿', letterHtml(f.v, d, letter?.ref_no || 'Draft', { word: true })], { type: 'application/msword' }));
    a.download = `${(letter?.ref_no || 'letter-draft').replace(/[\\/]+/g, '-')}.doc`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <Page title={letter ? letter.ref_no : 'Write a letter'}
      sub={letter ? <>{letter.subject || 'No subject yet'} <Pill s={STATUS[letter.status]?.s || letter.status} label={STATUS[letter.status]?.label} /></> : 'Pick a template, fill in the parts in square brackets, and send it for approval.'}
      actions={<>
        <button className="btn quiet" onClick={onBack}><ArrowLeft aria-hidden />All letters</button>
        <button className="btn" onClick={print}><Printer aria-hidden />Save PDF</button>
        <button className="btn" onClick={word}><FileDown aria-hidden />Download Word</button>
      </>}>
      {letter?.status === 'rejected' && letter.remark && <div className="err" role="alert">Rejected by {letter.decided_by}: {letter.remark}. Change the letter and send it again.</div>}
      {letter?.status === 'approved' && <p className="muted">Approved by {letter.decided_by} on {date(String(letter.decided_at || '').slice(0, 10))}{letter.remark ? `: ${letter.remark}` : ''}. It is filed in the document store under Letter.</p>}
      <div className="grid2">
        {editable ? (
          <Panel title="Letter" pad>
            {f.error && <div className="err" role="alert">{f.error}</div>}
            <div className="form">
              <Field label="Template" full>
                <select value={f.v.template} onChange={(e) => applyTemplate(e.target.value)}>{TEMPLATES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select>
              </Field>
              <Field label="Reference number"><input value={ref} readOnly aria-readonly /></Field>
              <Field label="Date"><input type="date" value={f.v.letter_date} onChange={f.set('letter_date')} /></Field>
              <Field label="Project" hint="Optional; fills the name of work in templates" full>
                <select value={f.v.project_id} onChange={f.set('project_id')}><option value="">No project</option>{d.projects.map((p) => <option key={p.id} value={p.id}>{p.code}, {String(p.name).slice(0, 60)}</option>)}</select>
              </Field>
              <Field label="To, name"><input value={f.v.to_name} onChange={f.set('to_name')} placeholder="The Executive Engineer" /></Field>
              <Field label="Designation"><input value={f.v.to_designation} onChange={f.set('to_designation')} /></Field>
              <Field label="Office" full><input value={f.v.to_office} onChange={f.set('to_office')} placeholder="Central Public Works Department" /></Field>
              <Field label="Address" full><textarea value={f.v.to_address} onChange={f.set('to_address')} style={{ minHeight: 56 }} /></Field>
              <Field label="Subject" full><input value={f.v.subject} onChange={f.set('subject')} /></Field>
              <Field label="Reference" hint="One per line, for example agreement number or an earlier letter" full><textarea value={f.v.reference} onChange={f.set('reference')} style={{ minHeight: 56 }} /></Field>
              <Field label="Body" hint="Leave a blank line between paragraphs" full><textarea value={f.v.body} onChange={f.set('body')} style={{ minHeight: 260 }} /></Field>
              <Field label="Signed by"><input value={f.v.sign_name} onChange={f.set('sign_name')} /></Field>
              <Field label="Signatory designation"><input value={f.v.sign_designation} onChange={f.set('sign_designation')} placeholder="Managing Partner" /></Field>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
              <button className="btn" disabled={f.busy} onClick={() => save(false)}>Save draft</button>
              <button className="btn primary" disabled={f.busy} onClick={() => save(true)}><Send aria-hidden />Submit for approval</button>
            </div>
          </Panel>
        ) : (
          <Panel title="Details" pad>
            <dl className="kv">
              <dt>Written by</dt><dd>{letter?.created_by}</dd>
              <dt>Project</dt><dd>{letter?.project_code || 'None'}</dd>
              <dt>Sent for approval</dt><dd>{date(String(letter?.submitted_at || '').slice(0, 10)) || 'Not yet'}</dd>
              <dt>Status</dt><dd><Pill s={STATUS[letter?.status]?.s || ''} label={STATUS[letter?.status]?.label} /></dd>
            </dl>
            {!mine && letter?.status !== 'approved' && <p className="muted">Only {letter?.created_by} can change this letter.</p>}
          </Panel>
        )}
        <Panel title="Preview" note="On the letterhead, as it prints">
          <iframe title="Letter preview" srcDoc={html} style={{ width: '100%', height: 760, border: 0, display: 'block', borderRadius: '0 0 var(--r) var(--r)' }} />
        </Panel>
      </div>
    </Page>
  );
}

const STATUS: Record<string, { s: string; label: string }> = {
  draft: { s: 'open', label: 'Draft' }, submitted: { s: 'pending', label: 'Waiting for approval' },
  approved: { s: 'approved', label: 'Approved' }, rejected: { s: 'rejected', label: 'Rejected' },
};

function Decide({ letter, onClose, onDone }: { letter: Letter; onClose: () => void; onDone: () => void }) {
  const { toast } = useScope();
  const f = useForm({ remark: '' });
  const go = (decision: 'approve' | 'reject') => f.run(async () => {
    await api(`letters/${letter.id}/decide`, { body: { decision, remark: f.v.remark } });
    toast(decision === 'approve' ? `${letter.ref_no} approved and filed in the document store` : `${letter.ref_no} sent back to ${letter.created_by}`);
    onDone();
  });
  return (
    <Modal title={`Decide on ${letter.ref_no}`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn danger" disabled={f.busy} onClick={() => go('reject')}><X aria-hidden />Reject</button>
      <button className="btn primary" disabled={f.busy} onClick={() => go('approve')}><Check aria-hidden />Approve</button>
    </>}>
      {f.error && <div className="err" role="alert">{f.error}</div>}
      <p style={{ marginTop: 0 }}><strong>{letter.subject}</strong><br /><span className="muted">To {[letter.to_name, letter.to_office].filter(Boolean).join(', ')}, written by {letter.created_by}</span></p>
      <Field label="Remark" hint="Needed when rejecting, so the writer knows what to change" full>
        <textarea value={f.v.remark} onChange={f.set('remark')} />
      </Field>
    </Modal>
  );
}

function Table({ rows, onOpen, onDecide, onDelete, admin, me }: {
  rows: Letter[]; onOpen: (l: Letter) => void; onDecide?: (l: Letter) => void; onDelete: (l: Letter) => void; admin: boolean; me: string;
}) {
  return (
    <div className="tbl-wrap"><table className="tbl">
      <thead><tr><th scope="col">Reference</th><th scope="col">Date</th><th scope="col">Subject</th><th scope="col">To</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
      <tbody>{rows.map((l) => (
        <tr key={l.id}>
          <td className="ref"><button className="btn quiet sm" onClick={() => onOpen(l)}>{l.ref_no}</button>{l.project_code && <div className="sub">{l.project_code}</div>}</td>
          <td className="nowrap">{date(l.letter_date)}<div className="sub">{l.created_by}</div></td>
          <td style={{ minWidth: 220 }}>{l.subject || <span className="muted">No subject yet</span>}{l.status === 'rejected' && l.remark && <div className="sub">Rejected: {l.remark}</div>}</td>
          <td>{[l.to_name, l.to_office].filter(Boolean).join(', ')}</td>
          <td><Pill s={STATUS[l.status]?.s || l.status} label={STATUS[l.status]?.label} /></td>
          <td className="nowrap">
            {onDecide && admin && l.status === 'submitted' && <button className="btn sm" onClick={() => onDecide(l)}>Approve or reject</button>}
            {l.status !== 'approved' && (l.created_by === me || admin) && <button className="icon-btn" onClick={() => onDelete(l)} aria-label={`Delete ${l.ref_no}`}><Trash2 /></button>}
          </td>
        </tr>
      ))}</tbody>
    </table></div>
  );
}

export default function Letters() {
  const { user, toast } = useScope();
  const s = useApi<Data>('letters');
  const [sp, setSp] = useSearchParams();
  const open = sp.get('letter');
  const setOpen = (v: string | null) => { const n = new URLSearchParams(sp); if (v) n.set('letter', v); else n.delete('letter'); setSp(n); };
  const [decide, setDecide] = useState<Letter | null>(null);
  const admin = user.role === 'Admin';

  const del = async (l: Letter) => {
    if (!window.confirm(`Delete ${l.ref_no}? This cannot be undone.`)) return;
    try { await api(`letters/${l.id}`, { method: 'DELETE' }); toast(`${l.ref_no} deleted`); s.reload(); } catch (e: any) { toast(e.message, 'bad'); }
  };

  if (open && s.data) {
    const letter = open === 'new' ? null : s.data.letters.find((l) => String(l.id) === open);
    if (open !== 'new' && !letter) {
      return <Page title="Letters"><Panel><Empty title="That letter is not here">It may have been deleted, or it is someone else's draft. <button className="btn" onClick={() => setOpen(null)}>Back to letters</button></Empty></Panel></Page>;
    }
    return <Editor key={open} d={s.data} letter={letter || null} onBack={() => setOpen(null)} onSaved={(id) => { s.reload(); setOpen(String(id)); }} />;
  }

  return (
    <Page title="Letters" sub="Letters on the company letterhead. Write from a template, send for approval, then print or save as Word."
      actions={<button className="btn primary" onClick={() => setOpen('new')}><PenLine aria-hidden />Write a letter</button>}>
      <Load s={s}>{(d: Data) => {
        const waiting = d.letters.filter((l) => l.status === 'submitted');
        const drafts = d.letters.filter((l) => l.created_by === user.username && ['draft', 'rejected'].includes(l.status));
        const rest = d.letters.filter((l) => l.status !== 'draft');
        if (!d.letters.length) return <Panel><Empty title="No letters yet">Write a letter for an extension of time, a payment release or a material approval.</Empty></Panel>;
        return (<>
          {waiting.length > 0 && (
            <Panel title="Waiting for approval" note={admin ? 'Read each one, then approve or reject with a remark' : 'An admin approves these'}>
              <Table rows={waiting} onOpen={(l) => setOpen(String(l.id))} onDecide={setDecide} onDelete={del} admin={admin} me={user.username} />
            </Panel>
          )}
          {drafts.length > 0 && (
            <Panel title="Your drafts" note="Only you can see these until you send them">
              <Table rows={drafts} onOpen={(l) => setOpen(String(l.id))} onDelete={del} admin={admin} me={user.username} />
            </Panel>
          )}
          <Panel title="All letters sent for approval">
            {rest.length ? <Table rows={rest} onOpen={(l) => setOpen(String(l.id))} onDecide={setDecide} onDelete={del} admin={admin} me={user.username} />
              : <Empty title="Nothing sent for approval yet">Open a draft and submit it for approval.</Empty>}
          </Panel>
        </>);
      }}</Load>
      {decide && <Decide letter={decide} onClose={() => setDecide(null)} onDone={() => { setDecide(null); s.reload(); }} />}
    </Page>
  );
}
