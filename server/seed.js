// Builds a fresh rachisu.db with demonstration books for project CUPK-001.
//
// The project record, its NIT facts and its milestone table are real: they are
// read from the CPWD tender-intelligence database (tender 130260). Everything
// transactional (bills, payments, attendance, 2B lines, bank lines) is
// GENERATED so every screen has something to show. Replace it with real books
// before relying on any figure.
//
//   node server/seed.js          refuses to overwrite an existing database
//   node server/seed.js --force  rebuilds it
import fs from 'node:fs';
import { db, DB_PATH, migrate, r2, allocatePayment, docsDb } from './db.js';

const force = process.argv.includes('--force');
const has = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='projects'").get();
if (has && db.prepare('SELECT COUNT(*) c FROM projects').get().c > 0 && !force) {
  console.log(`${DB_PATH} already has data. Re-run with --force to rebuild it.`);
  process.exit(0);
}
if (has) {
  db.pragma('foreign_keys = OFF');
  for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()) {
    db.exec(`DROP TABLE IF EXISTS "${t.name}"`);
  }
  db.pragma('foreign_keys = ON');
}
migrate();

// ---- deterministic randomness: the same seed always builds the same books --
let _s = 20251208;
const rnd = () => {
  _s |= 0; _s = (_s + 0x6d2b79f5) | 0;
  let t = Math.imul(_s ^ (_s >>> 15), 1 | _s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const between = (a, b) => a + rnd() * (b - a);
const int = (a, b) => Math.floor(between(a, b + 1));
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

const TODAY = new Date(); TODAY.setHours(12, 0, 0, 0);
const START = new Date(2025, 11, 8, 12);          // work order date, 8 Dec 2025

const tx = db.transaction(() => {
  // ---- organisation ------------------------------------------------------
  db.prepare('INSERT INTO company(id, legal_name, trade_name, address) VALUES (1,?,?,?)')
    .run('RACHISU CONSTRUCTIONS', 'Rachisu Constructions', '32, 3rd B Cross, 4th Main Road, Mathikere, Bangalore 560054');
  const gst = db.prepare('INSERT INTO gstins(state_code, state, gstin, legal_name, trade_name, billing_address, principal_place, is_default) VALUES (?,?,?,?,?,?,?,?)');
  gst.run('29', 'Karnataka', '29AAXFR1223R1ZA', 'RACHISU CONSTRUCTIONS', 'Rachisu Constructions', '32, 3rd B Cross, 4th Main Road, Mathikere, Bangalore 560054', '', 1);
  const keralaGstin = gst.run('32', 'Kerala', '32AAXFR1223R1ZN', 'RACHISU CONSTRUCTIONS', 'Rachisu Constructions', '', '', 0).lastInsertRowid;

  const bank = db.prepare('INSERT INTO bank_accounts(bank, account_no, ifsc, label, opening_balance) VALUES (?,?,?,?,?)');
  const idfc = bank.run('IDFC FIRST', '10094184941', 'IDFB0080151', 'Operations', 4500000).lastInsertRowid;
  const boi = bank.run('Bank of India', '84012010000048', 'BKID0008401', 'Project receipts', 12000000).lastInsertRowid;
  bank.run('Federal Bank', '13450200010032', 'FDRL0001345', 'Kasaragod site', 800000);

  const user = db.prepare('INSERT INTO users(name, username, role) VALUES (?,?,?)');
  user.run('Owner', 'owner', 'Admin');
  user.run('Accounts', 'accounts', 'Accountant');
  user.run('Site engineer', 'site.kasaragod', 'Site engineer');
  user.run('Store keeper', 'stores.kasaragod', 'Stores');

  // ---- the project, from the tender database -----------------------------
  const nit = {};
  if (docsDb) {
    for (const f of docsDb.prepare('SELECT field, value FROM tender_fields WHERE tender_id = ?').all('130260')) nit[f.field] = f.value;
  }
  const tenderValue = Number(nit.estimated_cost_num) || 407344586;
  const quoted = 301760869;                      // 25.92% below estimate
  const projectId = db.prepare(`INSERT INTO projects(code, name, client, executing_agency, location, state, status,
      tender_value, quoted_value, start_date, end_date, tender_id, nit_no, emd, period_months, funding,
      bid_submission, bid_opening, bid_validity_days, notes)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    'CUPK-001',
    'C/o 4 Storied Independent Academic Building with 500 Seater Seminar Hall, PMJVK Scheme',
    'Central University of Kerala', 'CPWD Kasaragod',
    'Tejaswini Hills, Periye P.O., Kasaragod', 'Kerala', 'active',
    tenderValue, quoted, iso(START), '2027-03-07', '130260',
    nit.nit_no || '06/SE/EE-CUPK/2025-26', Number(nit.earnest_money_num) || 5073446, 15,
    'Central Government, PMJVK (Pradhan Mantri Jan Vikas Karyakram)',
    '2025-11-03 11:00', '2025-11-03 11:30', 30,
    'Quoted 25.92% below the estimate. Composite work: civil plus electrical and mechanical, twelve sub-heads. Schedule of rates: DSR 2023 (civil), 2025 (E&M). Defect liability 24 months.',
  ).lastInsertRowid;

  // Milestones as printed on page 21 of the NIT: time allowed from the date
  // of start, 1.0% of tendered amount withheld on each.
  const ms = db.prepare('INSERT INTO milestones(project_id, seq, title, due_date, done_date, value_pct) VALUES (?,?,?,?,?,?)');
  const due = (months) => { const d = new Date(START); d.setMonth(d.getMonth() + months); return iso(d); };
  ms.run(projectId, 1, 'Design drawings approved; foundation and plinth complete up to ground floor level', due(3), due(3) <= iso(TODAY) ? iso(addDays(new Date(due(3)), -6)) : null, 1);
  ms.run(projectId, 2, 'RCC up to second floor level with brickwork up to ground floor; internal electrical works up to first floor', due(5), due(5) <= iso(TODAY) ? iso(addDays(new Date(due(5)), 9)) : null, 1);
  ms.run(projectId, 3, 'Roof slab and brickwork up to third floor; supply of DG set, fire alarm and fire fighting equipment, air conditioning, transformer', due(9), null, 1);
  ms.run(projectId, 4, 'All remaining masonry, plastering, flooring, waterproofing, doors and windows; testing and commissioning of electrical items', due(15), null, 1);

  // ---- BOQ sub-heads (generated split of the quoted value) ----------------
  const boq = db.prepare('INSERT INTO boq_items(project_id, sub_head, item_no, description, unit, qty, rate, amount) VALUES (?,?,?,?,?,?,?,?)');
  const SUBHEADS = [
    ['SH-I Earthwork', 0.021, [['Excavation in all kinds of soil', 'cum', 9800], ['Filling with excavated earth in layers', 'cum', 4200]]],
    ['SH-II Concrete work', 0.062, [['PCC 1:4:8 in foundation', 'cum', 620], ['PCC 1:2:4 in flooring base', 'cum', 880]]],
    ['SH-III Reinforced cement concrete', 0.268, [['RMC M-30 in footings, columns, beams and slabs', 'cum', 6400], ['TMT bars Fe-500D, cut, bent and placed', 'kg', 742000], ['Centering and shuttering', 'sqm', 38500]]],
    ['SH-IV Masonry', 0.071, [['Laterite stone masonry in superstructure', 'cum', 3900], ['Half-brick partition walls', 'sqm', 2600]]],
    ['SH-V Flooring', 0.064, [['Vitrified tile flooring 600 x 600', 'sqm', 8200], ['Granite flooring in lobbies and stairs', 'sqm', 1450]]],
    ['SH-VI Woodwork and joinery', 0.043, [['Factory-made flush door shutters', 'sqm', 610], ['Aluminium glazed windows', 'sqm', 1380]]],
    ['SH-VII Steel work', 0.052, [['Structural steel in seminar hall roof truss', 'kg', 86000], ['MS railing to stairs and balconies', 'kg', 14200]]],
    ['SH-VIII Finishing', 0.049, [['Cement plaster 12 mm, 1:6', 'sqm', 41000], ['Acrylic emulsion paint, two coats', 'sqm', 39500]]],
    ['SH-IX Waterproofing', 0.018, [['APP membrane waterproofing on roof', 'sqm', 2850]]],
    ['SH-X Water supply and sanitary', 0.036, [['CPVC pipes and fittings', 'm', 3900], ['Sanitary fixtures with fittings', 'each', 212]]],
    ['SH-XI Internal electrical installation', 0.196, [['Wiring in FRLS copper conductor', 'point', 2940], ['LED light fittings and fans', 'each', 1820], ['LT panels and distribution boards', 'each', 46]]],
    ['SH-XII Fire fighting, HVAC, lifts and DG set', 0.120, [['Fire alarm and wet riser system', 'job', 1], ['VRF air conditioning for seminar hall', 'TR', 120], ['Passenger lifts, 13 passenger', 'each', 2], ['DG set 250 kVA', 'each', 1]]],
  ];
  for (const [sh, share, items] of SUBHEADS) {
    const shAmount = quoted * share;
    items.forEach(([desc, unit, qty], i) => {
      const amt = r2(shAmount / items.length);
      boq.run(projectId, sh, `${sh.split(' ')[0].replace('SH-', '')}.${i + 1}`, desc, unit, qty, r2(amt / qty), amt);
    });
  }

  // ---- HSN codes ----------------------------------------------------------
  const HSN = [
    ['38245010', 'Ready mix concrete', 18, 'cum'], ['2523', 'Portland cement', 28, 'bag'],
    ['7214', 'TMT bars Fe-500D', 18, 'MT'], ['2516', 'Laterite stone', 5, 'nos'],
    ['2517', 'M-sand and aggregate', 5, 'cum'], ['4412', 'Shuttering plywood', 18, 'sheet'],
    ['8544', 'Wires and cables', 18, 'coil'], ['7317', 'Binding wire and nails', 18, 'kg'],
    ['8467', 'Power tools', 18, 'nos'], ['3917', 'CPVC pipes and fittings', 18, 'm'],
    ['6907', 'Vitrified tiles', 18, 'sqm'], ['3208', 'Paints and primers', 18, 'ltr'],
    ['9973', 'Equipment hire', 18, 'hr'], ['2710', 'High speed diesel', 0, 'ltr'],
    ['9967', 'Water tanker supply', 18, 'trip'],
  ];
  const hsnIns = db.prepare('INSERT INTO hsn_codes(code, description, gst_pct, unit) VALUES (?,?,?,?)');
  HSN.forEach((h) => hsnIns.run(...h));
  const hsnOf = Object.fromEntries(HSN.map((h) => [h[0], h]));

  // ---- vendors ------------------------------------------------------------
  const fakeGstin = (n) => `32${'ABCDEFGHJK'[n % 10]}${'AKPMRSTNVB'[(n * 3) % 10]}${'CFHLP'[n % 5]}${'PFCH'[n % 4]}${'RSMKN'[n % 5]}${1000 + n * 137}${'ACFKLQ'[n % 6]}1Z${'5N8QW3'[n % 6]}`;
  //            name, kind, items [hsn, rate lo, rate hi, qty lo, qty hi], bills/week, tds
  const VENDORS = [
    ['AVON RMC', 'supplier', [['38245010', 6850, 7300, 4, 9]], 3.4, 0],
    ['STEEL SUPPLIERS', 'supplier', [['7214', 54800, 58600, 3, 11]], 0.7, 0],
    ['PERIYA CEMENT AGENCIES', 'supplier', [['2523', 372, 398, 100, 360]], 0.8, 0],
    ['K S GROUP', 'supplier', [['2516', 40, 44, 800, 2400]], 0.9, 0],
    ['Malabar Sand and Aggregates', 'supplier', [['2517', 1750, 2150, 12, 36]], 1.3, 0],
    ['Kasaragod Timber and Ply', 'supplier', [['4412', 1480, 1720, 20, 80]], 0.35, 0],
    ['Chandragiri Electricals', 'supplier', [['8544', 2350, 9800, 4, 22], ['3917', 86, 240, 60, 400]], 0.4, 0],
    ['Nileshwar Hardware', 'supplier', [['7317', 74, 92, 40, 220], ['3208', 310, 460, 20, 80]], 0.6, 0],
    ['Power Tools And Tackles', 'supplier', [['8467', 4200, 13500, 1, 3]], 0.12, 0],
    ['Bekal Earthmovers', 'service', [['9973', 1150, 1400, 14, 62]], 0.55, 2],
    ['Payaswini Water Tankers', 'service', [['9967', 850, 950, 6, 24]], 0.5, 2],
    ['Kanhangad Fuels', 'supplier', [['2710', 94.2, 97.6, 150, 600]], 0.6, 0],
  ];
  const vIns = db.prepare('INSERT INTO vendors(name, kind, gstin, state, phone, pan, tds_pct, status) VALUES (?,?,?,?,?,?,?,?)');
  const vendorIds = {};
  VENDORS.forEach(([name, kind, , , tds], i) => {
    const g = fakeGstin(i + 3);
    vendorIds[name] = vIns.run(name, kind, g, 'Kerala', `94470${10000 + i * 4391}`, g.slice(2, 12), tds, 'approved').lastInsertRowid;
  });
  // labour teams whose attendance is taken on site
  const TEAMS = [['Rachisu Constructions (own labour)', 22], ['Raju Ansari', 9], ['Jangaiah', 24]];
  for (const [name] of TEAMS) vendorIds[name] = vIns.run(name, 'contractor', '', 'Kerala', '', '', 1, 'approved').lastInsertRowid;
  vIns.run('Uduma Scaffolding Works', 'service', fakeGstin(41), 'Kerala', '9447055120', '', 2, 'pending');

  // ---- bills --------------------------------------------------------------
  const eIns = db.prepare(`INSERT INTO expenses(entry_id, project_id, vendor_id, bill_date, type, invoice_no, description,
      hsn, qty, unit, rate, taxable, gst_pct, gst_amount, total, tds, net_payable, status, created_by, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const invSeq = {};
  const seqByYear = {};
  const bills = [];
  for (let d = new Date(START); d <= TODAY; d = addDays(d, 1)) {
    if (d.getDay() === 0) continue;
    for (const [name, kind, items, perWeek, tds] of VENDORS) {
      if (rnd() > perWeek / 6) continue;
      const [code, lo, hi, qlo, qhi] = pick(items);
      const [, desc, gstPct, unit] = hsnOf[code];
      const qty = code === '7214' ? r2(between(qlo, qhi)) : int(qlo, qhi);
      const rate = r2(between(lo, hi));
      const taxable = r2(qty * rate);
      const gstAmt = r2(taxable * gstPct / 100);
      const total = r2(taxable + gstAmt);
      const tdsAmt = r2(taxable * tds / 100);
      bills.push({ date: iso(d), name, kind, code, desc, gstPct, unit, qty, rate, taxable, gstAmt, total, tdsAmt });
    }
  }
  const cutoffPending = iso(addDays(TODAY, -9));
  bills.forEach((b) => {
    const y = b.date.slice(0, 4);
    seqByYear[y] = (seqByYear[y] || 0) + 1;
    invSeq[b.name] = (invSeq[b.name] || int(20, 400)) + int(1, 6);
    let status = 'approved';
    if (b.date > cutoffPending && rnd() < 0.55) status = 'pending';
    else if (rnd() < 0.008) status = 'rejected';
    b.status = status;
    b.invoice = String(invSeq[b.name]);
    b.id = eIns.run(`EXP-${y}-${String(seqByYear[y]).padStart(4, '0')}`, projectId, vendorIds[b.name], b.date,
      b.kind === 'service' ? (b.code === '9973' ? 'EQUIPMENT' : 'SERVICE') : 'MATERIAL', b.invoice, b.desc,
      b.code, b.qty, b.unit, b.rate, b.taxable, b.gstPct, b.gstAmt, b.total, b.tdsAmt, r2(b.total - b.tdsAmt),
      status, pick(['site.kasaragod', 'stores.kasaragod', 'accounts']), `${b.date} 18:${String(int(10, 59))}:00`).lastInsertRowid;
  });

  // ---- vendor payments, allocated oldest bill first -----------------------
  const pIns = db.prepare(`INSERT INTO payments(payment_id, vendor_id, project_id, pay_date, amount, mode, transfer_type,
      bank_account_id, utr, paid_by, received_by, kind, note, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const paySeq = {};
  const nextPay = (date) => { const y = date.slice(0, 4); paySeq[y] = (paySeq[y] || 0) + 1; return `PMT-${y}-${String(paySeq[y]).padStart(4, '0')}`; };
  const utr = () => `${pick(['IDFBR5', 'BKIDR5', 'FDRLN5'])}${int(2025, 2026)}${String(int(1e11, 9e11))}`;
  const pending = [];                             // collected then inserted in date order
  for (const [name] of VENDORS) {
    const gap = name === 'AVON RMC' ? 12 : int(16, 26);
    for (let d = addDays(START, gap); d <= addDays(TODAY, -4); d = addDays(d, gap + int(-2, 3))) {
      pending.push({ date: iso(d), name });
    }
  }
  pending.sort((a, b) => a.date.localeCompare(b.date));
  const dueStmt = db.prepare(`SELECT COALESCE(SUM(e.net_payable),0) - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
      JOIN expenses x ON x.id = a.expense_id WHERE x.vendor_id = ? AND x.bill_date <= ?),0) AS due
      FROM expenses e WHERE e.vendor_id = ? AND e.status = 'approved' AND e.bill_date <= ?`);
  for (const p of pending) {
    const vid = vendorIds[p.name];
    const billedTo = iso(addDays(new Date(p.date), -5));    // bills are paid a few days after they land
    const due = dueStmt.get(vid, p.date, vid, billedTo).due;
    if (due < 20000) continue;
    const amount = rnd() < 0.3 ? r2(due) : Math.floor((due * between(0.62, 0.95)) / 5000) * 5000;
    if (amount <= 0) continue;
    const mode = p.name === 'Kanhangad Fuels' ? 'Credit Card' : (amount < 40000 && rnd() < 0.3 ? 'Cash' : 'Bank Transfer');
    const rid = pIns.run(nextPay(p.date), vid, projectId, p.date, amount, mode,
      mode === 'Bank Transfer' ? (amount >= 200000 ? 'RTGS' : pick(['NEFT', 'IMPS'])) : null,
      mode === 'Cash' ? null : idfc, mode === 'Bank Transfer' ? utr() : null,
      'Rachisu Constructions', '', 'vendor', '', `${p.date} 16:30:00`).lastInsertRowid;
    allocatePayment(rid, vid, amount, projectId);
    p.rid = rid; p.amount = amount; p.mode = mode;
  }

  // ---- workers and attendance ---------------------------------------------
  const TRADES = [['Mason', 1050], ['Helper', 700], ['Bar bender', 950], ['Carpenter', 1000], ['Helper', 700], ['Mason', 1050], ['Electrician', 1100], ['Helper', 725]];
  const FIRST = ['Ramesh', 'Suresh', 'Biju', 'Anil', 'Manoj', 'Shaji', 'Rafiq', 'Imran', 'Sanjay', 'Dinesh', 'Prakash', 'Vinod', 'Babu', 'Hari', 'Santosh', 'Mahesh', 'Ravi', 'Kumar', 'Salim', 'Jose', 'Mohan', 'Gopal', 'Naveen', 'Ashok', 'Pradeep'];
  const LAST = ['K', 'P', 'M', 'Das', 'Kumar', 'Nair', 'Sheikh', 'Yadav', 'Mondal', 'Reddy', 'T', 'V'];
  const wIns = db.prepare('INSERT INTO workers(code, name, trade, vendor_id, daily_rate, pf_no, esi_no, phone, active) VALUES (?,?,?,?,?,?,?,?,1)');
  const teamWorkers = {};
  let wn = 0;
  for (const [team, size] of TEAMS) {
    teamWorkers[team] = [];
    for (let i = 0; i < size; i++) {
      wn += 1;
      const [trade, rate] = TRADES[(wn + i) % TRADES.length];
      const own = team.startsWith('Rachisu');
      const id = wIns.run(`W-${String(wn).padStart(3, '0')}`, `${FIRST[(wn * 7) % FIRST.length]} ${LAST[(wn * 5) % LAST.length]}`, trade,
        vendorIds[team], rate, own && wn % 5 ? `KR/KSD/${52000 + wn * 13}` : '', own && wn % 4 ? `47${10000000 + wn * 9173}` : '',
        `98950${10000 + wn * 1733}`).lastInsertRowid;
      teamWorkers[team].push({ id, rate });
    }
  }
  const bIns = db.prepare('INSERT INTO attendance_batches(batch_id, project_id, vendor_id, work_date, status, submitted_by, created_at) VALUES (?,?,?,?,?,?,?)');
  const aIns = db.prepare('INSERT INTO attendance_entries(batch_id, worker_id, shift, ot_hours, amount) VALUES (?,?,?,?,?)');
  const batchSeq = {};
  const pendingFrom = iso(addDays(TODAY, -16));
  const batches = [];
  for (let d = addDays(START, 3); d <= addDays(TODAY, -1); d = addDays(d, 1)) {
    if (d.getDay() === 0) continue;
    for (const [team] of TEAMS) {
      if (rnd() < 0.08) continue;                // team not on site that day
      const date = iso(d);
      const y = date.slice(0, 4);
      batchSeq[y] = (batchSeq[y] || 0) + 1;
      const status = date >= pendingFrom ? 'pending' : (rnd() < 0.01 ? 'rejected' : 'approved');
      const bid = bIns.run(`ATB-${y}-${String(batchSeq[y]).padStart(4, '0')}`, projectId, vendorIds[team], date, status,
        'site.kasaragod', `${date} 18:05:00`).lastInsertRowid;
      let amount = 0;
      for (const w of teamWorkers[team]) {
        if (rnd() < 0.14) continue;              // absent
        const shift = rnd() < 0.06 ? 0.5 : 1;
        const ot = rnd() < 0.12 ? int(1, 3) : 0;
        const amt = r2(w.rate * shift + (w.rate / 8) * ot);
        aIns.run(bid, w.id, shift, ot, amt);
        amount += amt;
      }
      batches.push({ bid, team, date, status, amount: r2(amount) });
    }
  }
  // weekly labour payments: Saturday to Friday, paid the following Monday
  const setPaid = db.prepare('UPDATE attendance_batches SET payment_id = ? WHERE id = ?');
  const paidUntil = iso(addDays(TODAY, -24));
  const weeks = {};
  for (const b of batches) {
    if (b.status !== 'approved' || b.date > paidUntil) continue;
    const d = new Date(`${b.date}T12:00:00`);
    const sat = addDays(d, -((d.getDay() + 1) % 7));
    (weeks[`${iso(sat)}|${b.team}`] ||= []).push(b);
  }
  const labourPays = [];
  for (const key of Object.keys(weeks).sort()) {
    const [sat, team] = key.split('|');
    const payDate = iso(addDays(new Date(`${sat}T12:00:00`), 9));
    const amount = r2(weeks[key].reduce((s, b) => s + b.amount, 0));
    labourPays.push({ payDate, team, amount, rows: weeks[key], sat });
  }
  labourPays.sort((a, b) => a.payDate.localeCompare(b.payDate));
  for (const lp of labourPays) {
    const rid = pIns.run(nextPay(lp.payDate), vendorIds[lp.team], projectId, lp.payDate, lp.amount, 'Bank Transfer',
      lp.amount >= 200000 ? 'RTGS' : 'IMPS', idfc, utr(), 'Rachisu Constructions', lp.team, 'labour',
      `Weekly labour, week starting ${lp.sat}`, `${lp.payDate} 11:00:00`).lastInsertRowid;
    lp.rows.forEach((b) => setPaid.run(rid, b.bid));
    lp.rid = rid;
  }

  // ---- RA bills received from the client ----------------------------------
  const ra = db.prepare('INSERT INTO ra_bills(project_id, ra_no, bill_date, gross, deductions, net, received_date) VALUES (?,?,?,?,?,?,?)');
  const raRows = [];
  [[3, 0.085], [5, 0.11], [7, 0.12], [9, 0.105], [11, 0.1]].forEach(([m, share], i) => {
    const d = new Date(START); d.setMonth(d.getMonth() + m);
    if (d > TODAY) return;
    const gross = r2(quoted * share);
    const ded = r2(gross * 0.062);                 // security deposit, TDS, labour cess
    const recv = addDays(d, int(18, 34));
    const row = { ra: `RA-${String(i + 1).padStart(2, '0')}`, date: iso(d), gross, ded, net: r2(gross - ded), recv: recv <= TODAY ? iso(recv) : null };
    ra.run(projectId, row.ra, row.date, row.gross, row.ded, row.net, row.recv);
    raRows.push(row);
  });

  // ---- bank statement lines -----------------------------------------------
  const lIns = db.prepare('INSERT INTO bank_lines(bank_account_id, txn_date, description, reference, debit, credit, payment_id) VALUES (?,?,?,?,?,?,?)');
  const recentFrom = iso(addDays(TODAY, -21));
  const bankPays = db.prepare("SELECT p.id, p.pay_date, p.amount, p.utr, p.transfer_type, v.name FROM payments p JOIN vendors v ON v.id = p.vendor_id WHERE p.mode = 'Bank Transfer' ORDER BY p.pay_date").all();
  for (const p of bankPays) {
    // older lines are already matched; the last three weeks are left for the
    // reconcile screen to match
    lIns.run(idfc, p.pay_date, `${p.transfer_type}/${p.name.toUpperCase().slice(0, 22)}`, p.utr, p.amount, 0, p.pay_date < recentFrom ? p.id : null);
  }
  for (const r of raRows) if (r.recv) lIns.run(boi, r.recv, `NEFT/PAO CPWD KOZHIKODE/${r.ra}`, `PFMS${int(1e9, 9e9)}`, 0, r.net, null);
  for (let d = addDays(START, 20); d <= TODAY; d = addDays(d, 31)) {
    lIns.run(idfc, iso(d), 'SMS ALERT CHARGES', '', 29.5, 0, null);
  }
  for (let d = addDays(START, 40); d <= TODAY; d = addDays(d, 55)) {
    const amt = int(6, 14) * 500000;
    const ref = `BKIDR${int(1e12, 9e12)}`;
    lIns.run(boi, iso(d), 'RTGS/OWN ACCOUNT/IDFC FIRST', ref, amt, 0, null);
    lIns.run(idfc, iso(d), 'RTGS/OWN ACCOUNT/BANK OF INDIA', ref, 0, amt, null);
  }

  // ---- GSTR-2B ------------------------------------------------------------
  // Loaded up to two months back. About one bill in twelve is missing from the
  // supplier's filing, and a few supplier invoices never reached our books.
  const perIns = db.prepare('INSERT INTO gstr2b_periods(period, gstin_id, loaded_at, source) VALUES (?,?,?,?)');
  const lineIns = db.prepare('INSERT INTO gstr2b_lines(period, gstin_id, supplier_gstin, supplier_name, invoice_no, invoice_date, taxable, tax) VALUES (?,?,?,?,?,?,?,?)');
  const lastLoaded = new Date(TODAY.getFullYear(), TODAY.getMonth() - 2, 1);
  const loaded = new Set();
  for (let d = new Date(2025, 11, 1); d <= lastLoaded; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    const period = iso(d).slice(0, 7);
    loaded.add(period);
    perIns.run(period, keralaGstin, `${iso(new Date(d.getFullYear(), d.getMonth() + 1, 15))} 10:00:00`, 'seed');
  }
  const gstOf = Object.fromEntries(db.prepare('SELECT name, gstin FROM vendors').all().map((v) => [v.name, v.gstin]));
  for (const b of bills) {
    const period = b.date.slice(0, 7);
    if (!loaded.has(period) || b.gstAmt <= 0 || b.status !== 'approved') continue;
    if (rnd() < 0.085) continue;
    lineIns.run(period, keralaGstin, gstOf[b.name], b.name, b.invoice, b.date, b.taxable, b.gstAmt);
  }
  for (const period of loaded) {
    if (rnd() < 0.6) {
      const name = pick(['Nileshwar Hardware', 'Chandragiri Electricals', 'Malabar Sand and Aggregates']);
      const taxable = r2(between(1800, 14500));
      lineIns.run(period, keralaGstin, gstOf[name], name, `X${int(100, 999)}`, `${period}-${String(int(3, 26)).padStart(2, '0')}`, taxable, r2(taxable * 0.18));
    }
  }

  // ---- procurement, stores, notes -----------------------------------------
  const poIns = db.prepare('INSERT INTO purchase_orders(po_id, project_id, vendor_id, po_date, subject, status, terms, created_by) VALUES (?,?,?,?,?,?,?,?)');
  const piIns = db.prepare('INSERT INTO po_items(po_id, description, hsn, qty, unit, rate, gst_pct) VALUES (?,?,?,?,?,?,?)');
  const TERMS = 'Delivery to site at Periye within 7 days of order. Payment within 30 days of receipt against invoice and weighbridge slip. Material to conform to the relevant IS code and CPWD Specifications 2019.';
  const y = TODAY.getFullYear();
  const po1 = poIns.run(`PO-${y}-0001`, projectId, vendorIds['STEEL SUPPLIERS'], iso(addDays(TODAY, -34)), 'TMT bars for third floor slab', 'approved', TERMS, 'owner').lastInsertRowid;
  const po1a = piIns.run(po1, 'TMT bars Fe-500D, 16 mm', '7214', 18, 'MT', 56400, 18).lastInsertRowid;
  const po1b = piIns.run(po1, 'TMT bars Fe-500D, 10 mm', '7214', 12, 'MT', 57100, 18).lastInsertRowid;
  const po2 = poIns.run(`PO-${y}-0002`, projectId, vendorIds['Kasaragod Timber and Ply'], iso(addDays(TODAY, -12)), 'Shuttering ply for roof slab', 'approved', TERMS, 'owner').lastInsertRowid;
  piIns.run(po2, 'Shuttering plywood 12 mm, 8 x 4', '4412', 140, 'sheet', 1560, 18);
  const po3 = poIns.run(`PO-${y}-0003`, projectId, vendorIds['Chandragiri Electricals'], iso(addDays(TODAY, -3)), 'FRLS wire, first and second floor', 'pending', TERMS, 'site.kasaragod').lastInsertRowid;
  piIns.run(po3, 'FRLS copper wire 2.5 sq mm, 90 m coil', '8544', 60, 'coil', 2480, 18);
  piIns.run(po3, 'FRLS copper wire 4 sq mm, 90 m coil', '8544', 24, 'coil', 3910, 18);
  const g1 = db.prepare('INSERT INTO grns(grn_id, po_id, received_date, received_by, vehicle_no, status, note) VALUES (?,?,?,?,?,?,?)')
    .run(`GRN-${y}-0001`, po1, iso(addDays(TODAY, -27)), 'stores.kasaragod', 'KL 14 P 4471', 'approved', 'Weighbridge slip attached').lastInsertRowid;
  db.prepare('INSERT INTO grn_items(grn_id, po_item_id, qty) VALUES (?,?,?)').run(g1, po1a, 18);
  db.prepare('INSERT INTO grn_items(grn_id, po_item_id, qty) VALUES (?,?,?)').run(g1, po1b, 7.5);
  const ind = db.prepare('INSERT INTO indents(indent_id, project_id, requested_by, raised_on, needed_by, status, note) VALUES (?,?,?,?,?,?,?)');
  const ii = db.prepare('INSERT INTO indent_items(indent_id, description, qty, unit) VALUES (?,?,?,?)');
  const i1 = ind.run(`IND-${y}-0001`, projectId, 'site.kasaragod', iso(addDays(TODAY, -5)), iso(addDays(TODAY, 6)), 'open', 'For seminar hall blockwork').lastInsertRowid;
  ii.run(i1, 'Laterite stone, first quality', 6000, 'nos'); ii.run(i1, 'Portland cement, 53 grade', 220, 'bag');
  const i2 = ind.run(`IND-${y}-0002`, projectId, 'site.kasaragod', iso(addDays(TODAY, -14)), iso(addDays(TODAY, -4)), 'ordered', 'Raised as PO for roof slab shuttering').lastInsertRowid;
  ii.run(i2, 'Shuttering plywood 12 mm', 140, 'sheet');

  const iss = db.prepare('INSERT INTO inventory_issues(project_id, hsn, description, qty, returned_qty, issued_to, issue_date, note) VALUES (?,?,?,?,?,?,?,?)');
  const received = db.prepare("SELECT hsn, description, SUM(qty) q FROM expenses WHERE status='approved' AND type='MATERIAL' GROUP BY hsn").all();
  for (const m of received) {
    const consumedShare = ['38245010', '2710'].includes(m.hsn) ? 1 : between(0.78, 0.93);
    let left = Math.floor(m.q * consumedShare);
    const lots = int(6, 14);
    for (let i = 0; i < lots && left > 0; i++) {
      const q = i === lots - 1 ? left : Math.max(1, Math.floor(left / (lots - i) * between(0.7, 1.3)));
      const when = addDays(START, Math.floor(((i + 1) / (lots + 1)) * ((TODAY - START) / 864e5)));
      iss.run(projectId, m.hsn, m.description, Math.min(q, left), 0, pick(['Jangaiah', 'Raju Ansari', 'Rachisu Constructions (own labour)']), iso(when), '');
      left -= Math.min(q, left);
    }
  }

  db.prepare('INSERT INTO site_notes(project_id, body, created_by, created_at) VALUES (?,?,?,?)')
    .run(projectId, 'Third floor slab pour is planned for Thursday. AVON RMC to confirm 62 cum by Wednesday noon; pump booked from 7 am.', 'site.kasaragod', `${iso(addDays(TODAY, -1))} 17:40:00`);

  const au = db.prepare('INSERT INTO audit_log(at, actor, action, entity, entity_ref, detail) VALUES (?,?,?,?,?,?)');
  au.run(`${iso(START)} 10:00:00`, 'owner', 'created', 'project', 'CUPK-001', 'Project opened from tender 130260');
  for (const lp of labourPays.slice(-6)) au.run(`${lp.payDate} 11:00:00`, 'accounts', 'paid', 'labour', lp.team, `Weekly labour for week starting ${lp.sat}`);
  for (const p of pending.filter((x) => x.rid).slice(-8)) au.run(`${p.date} 16:30:00`, 'accounts', 'paid', 'vendor', p.name, `${p.mode}, ${p.amount}`);

  db.prepare('INSERT INTO settings(key, value) VALUES (?,?)').run('seeded_at', new Date().toISOString());
  db.prepare('INSERT INTO settings(key, value) VALUES (?,?)').run('data_kind', 'demonstration');
  db.prepare('INSERT INTO settings(key, value) VALUES (?,?)').run('po_terms', TERMS);
});
tx();

const count = (t) => db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c;
console.log(`seeded ${DB_PATH}`);
for (const t of ['projects', 'vendors', 'expenses', 'payments', 'payment_allocations', 'workers', 'attendance_batches', 'attendance_entries', 'gstr2b_lines', 'bank_lines', 'inventory_issues']) {
  console.log(`  ${t.padEnd(22)} ${count(t)}`);
}
const money = db.prepare("SELECT ROUND(SUM(total)) billed FROM expenses WHERE status='approved'").get();
const paid = db.prepare("SELECT ROUND(SUM(amount)) paid FROM payments WHERE kind='vendor'").get();
console.log(`  approved bills ${money.billed}, vendor payments ${paid.paid}`);
if (fs.existsSync(DB_PATH)) console.log('done');
