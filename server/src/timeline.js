// Health timeline: every record type the portal shows, merged into one list, newest first.
// Built only from the lists the other screens already load (no new HIS queries). A source that fails is
// left out and named in `unavailable`, so one slow system never empties the whole timeline.
//
// Event: { id, kind, date, title, detail[], by?, status?, ready?, to }
//   by:   the doctor, kept apart from detail so it always shows
//   kind: op | stay | lab | scan | medicine | surgery | physio
//   date: local date-time as stored ("YYYY-MM-DDTHH:mm:ss"), never converted
//   to:   the portal page that shows the full record

const clean = (v) => String(v ?? '').trim();
const titleCase = (s) => clean(s).toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const doctor = (name) => (clean(name) ? `Dr. ${clean(name).replace(/^dr\.?\s*/i, '')}` : null);
const localDate = (d, t) => (d ? `${clean(d).slice(0, 10)}T${clean(t || '00:00').slice(0, 5)}:00` : null);

const MODALITY = { CT: 'CT scan', MR: 'MRI scan', US: 'Ultrasound', DX: 'X-ray', CR: 'X-ray', XA: 'Angiography', MG: 'Mammogram', NM: 'Nuclear scan' };

function visits(list) {
  return list.map((v) =>
    v.type === 'IP'
      ? {
          id: `stay-${v.id}`, kind: 'stay', date: v.date,
          title: titleCase(v.department) || 'Hospital stay',
          detail: [
            `Admitted${v.visitNo ? ` · ${v.visitNo}` : ''}`,
            v.dischargeDate ? `Discharged ${clean(v.dischargeDate).slice(0, 10)}` : 'Not discharged yet',
          ],
          by: doctor(v.doctor),
          to: '/visits',
        }
      : {
          id: `op-${v.id}`, kind: 'op', date: v.date,
          title: titleCase(v.department) || 'Outpatient visit',
          detail: [v.emergency ? 'Emergency' : clean(v.visitKind) || null].filter(Boolean),
          by: doctor(v.doctor),
          to: '/visits',
        },
  );
}

// One event per lab order (the tests taken together), cancelled tests left out.
function lab(list) {
  const orders = new Map();
  for (const t of list) {
    if (t.status === 'Cancelled') continue;
    const key = t.orderId ?? `${clean(t.orderDate).slice(0, 10)}-${t.labNo}`;
    if (!orders.has(key)) orders.set(key, { date: t.orderDate, doctor: t.doctor, tests: [] });
    orders.get(key).tests.push(t);
  }
  return [...orders.entries()].map(([key, o]) => {
    const ready = o.tests.filter((t) => t.final).length;
    return {
      id: `lab-${key}`, kind: 'lab', date: o.date,
      title: o.tests.length === 1 ? clean(o.tests[0].testName) : `${o.tests.length} lab tests`,
      detail: o.tests.length > 1 ? o.tests.map((t) => clean(t.testName)) : [],
      by: doctor(o.doctor),
      status: ready === o.tests.length ? 'Report ready' : ready ? `${ready} of ${o.tests.length} ready` : 'In progress',
      ready: ready === o.tests.length,
      to: '/reports?tab=lab',
    };
  });
}

function scans(list) {
  return list.map((s) => ({
    id: `scan-${s.studyUid}`, kind: 'scan', date: localDate(s.studyDate, s.studyTime),
    title: clean(s.description) || MODALITY[s.modality] || 'Scan',
    detail: [s.description && MODALITY[s.modality], s.reportedBy && `Reported by ${s.reportedBy}`].filter(Boolean),
    status: s.status, ready: s.final === true,
    to: '/reports?tab=scans',
  }));
}

function medicines(list) {
  return list
    .filter((p) => (p.medicines || []).length)
    .map((p) => ({
      id: `rx-${p.presId}`, kind: 'medicine', date: p.date,
      title: p.dischargeMeds ? 'Medicines at discharge' : `${p.medicines.length} medicine${p.medicines.length === 1 ? '' : 's'} prescribed`,
      detail: p.medicines.map((m) => clean(m.medicine)).filter(Boolean),
      by: doctor(p.doctor),
      to: '/medicines',
    }));
}

function surgeries(list) {
  return list.map((s) => ({
    id: `ot-${s.id}`, kind: 'surgery', date: s.date,
    title: (s.procedures || []).map(clean).filter(Boolean).join(', ') || 'Surgery',
    detail: [s.urgency === 'Emergency' && 'Emergency', s.category, clean(s.anaesthesia)].filter(Boolean),
    by: (s.surgeons || []).map((n) => doctor(n.replace(/,.*$/, ''))).filter(Boolean).join(', ') || null,
    status: s.status,
    to: '/visits?tab=surgeries',
  }));
}

function physio(list) {
  return list.map((p) => ({
    id: `physio-${p.id}`, kind: 'physio', date: p.date,
    title: titleCase(p.physioType) || 'Physiotherapy',
    detail: (p.services || []).map(clean).filter(Boolean),
    by: doctor(p.doctor),
    status: p.status,
    to: '/reports?tab=physio',
  }));
}

const BUILD = { visits, lab, scans, medicines, surgeries, physio };

// `sources`: { name: () => Promise<list> } for the names in BUILD.
export async function buildTimeline(sources) {
  const names = Object.keys(BUILD);
  const results = await Promise.allSettled(names.map((n) => sources[n]()));
  const events = [];
  const unavailable = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') events.push(...BUILD[names[i]](Array.isArray(r.value) ? r.value : []));
    else unavailable.push(names[i]);
  });
  const dated = events.filter((e) => e.date);
  dated.sort((a, b) => String(b.date).localeCompare(String(a.date)) || a.id.localeCompare(b.id));
  return { events: dated, unavailable };
}
