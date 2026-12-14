import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '../components/icons.jsx';
import { C, CountUp, Delta, Ranked, Sparkline, TimeChart, WeekdayChart, hourSpan, num } from './adminCharts.jsx';

// /admin: for hospital administration. Dashboards, patient search, the patient summary and a read-only view
// of a patient's portal. Each staff member signs in with their own account; every search and every patient
// opened is logged under their name (server/src/routes/admin.js).

async function call(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`/api/admin${path}`, {
      method,
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw Object.assign(new Error('Cannot reach the portal.'), { status: 0 });
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(data?.message || `Error ${res.status}`), { status: res.status, code: data?.code });
  return data;
}

// ---- formatting (India time) ----
const IST = 'Asia/Kolkata';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dateTime = (d) => (d ? new Date(d).toLocaleString('en-IN', { timeZone: IST, day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }) : '—');
// HIS dates are India local time without a zone ('2026-11-04T15:20:00'): read the parts as written.
function hisDate(s, withTime = false) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(String(s ?? ''));
  if (!m) return '—';
  const day = `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
  if (!withTime || !m[4]) return day;
  const h = Number(m[4]);
  return `${day}, ${((h + 11) % 12) + 1}:${m[5]} ${h < 12 ? 'am' : 'pm'}`;
}
function span(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
  return `${Math.floor(s / 86400)} days`;
}
const ago = (d) => (d ? `${span(Date.now() - new Date(d).getTime())} ago` : 'never');
const ageSex = (p) => [p.age ? `${p.age.years} y${p.age.fromDob ? '' : '*'}` : null, p.sex].filter(Boolean).join(' · ') || '—';
const RELATION = { 'S/O': 'son of', 'D/O': 'daughter of', 'W/O': 'wife of', 'H/O': 'husband of', 'F/O': 'father of', 'M/O': 'mother of', 'C/O': 'care of' };
const relationText = (p) => (p.relationName ? `${RELATION[String(p.relation ?? '').toUpperCase()] || p.relation || 'relation'} ${p.relationName}` : null);

const ACTIONS = {
  login: 'Patient sign-in',
  'admin.login': 'Admin sign-in',
  'admin.password': 'Changed own password',
  'admin.search': 'Searched patients',
  'admin.patient': 'Opened patient summary',
  'admin.viewAsPatient': 'Opened patient portal (read-only)',
  'admin.userCreate': 'Added staff account',
  'admin.userChange': 'Changed staff account',
  'monitor-login': 'Monitor sign-in',
  'monitor-his-switch': 'HIS switch (monitor)',
  'insights.consent': 'AI consent',
  'insights.analysis': 'AI analysis',
};
const PAGES = {
  'view.dashboard': 'Home', 'view.profile': 'My details', 'view.visits': 'Visits', 'view.lab': 'Lab list', 'view.labResult': 'Lab result',
  'view.labTrend': 'Lab trend', 'view.radiology': 'Scans', 'view.prescriptions': 'Prescriptions', 'view.bills': 'Bills', 'view.receipts': 'Receipts',
  'view.timeline': 'Timeline', 'view.insights': 'AI Insights', 'view.report': 'Report opened', 'view.scanReport': 'Scan report opened',
  'view.whatsNew': "What's new", 'view.insurance': 'Insurance', 'view.surgeries': 'Surgeries', 'view.admission': 'Current admission',
  'view.pharmacyBills': 'Pharmacy bills', 'view.physio': 'Physiotherapy', 'view.freeMedicines': 'Free medicines', 'view.discharge': 'Discharge summaries',
  'view.stayReports': 'Stay reports', 'view.stayDetails': 'Stay details', 'view.labSummary': 'Lab summary', 'view.scanReports': 'Scan reports', 'view.billLines': 'Bill details',
};
const actionLabel = (a) => ACTIONS[a] || (PAGES[a] ? `Viewed ${PAGES[a]}` : a);

// ---- pieces ----
function Card({ icon, title, aside, children, className = '' }) {
  return (
    <section className={`mon-card ${className}`}>
      <header className="mon-card-head">
        <h2><span className="mon-card-icon"><Icon name={icon} size={18} /></span>{title}</h2>
        {aside}
      </header>
      {children}
    </section>
  );
}
function Tile({ icon, label, value, sub, tone = 'neutral' }) {
  return (
    <div className={`mon-tile tone-${tone}`}>
      <div className="mon-tile-label"><Icon name={icon} size={16} />{label}</div>
      <div className="mon-tile-value">{value}</div>
      {sub && <div className="mon-tile-sub">{sub}</div>}
    </div>
  );
}
const Pill = ({ tone, icon, children }) => <span className={`mon-pill tone-${tone}`}>{icon && <Icon name={icon} size={14} />}{children}</span>;
const ErrorLine = ({ error }) => (error ? <p className="mon-msg mon-msg-bad" role="alert"><Icon name="alert" size={16} />{error.message || error}</p> : null);
const Spinner = ({ label = 'Loading…' }) => <div className="state" role="status"><span className="spinner" aria-hidden="true" /><span>{label}</span></div>;

function useLoad(path) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await call(path));
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [path]);
  useEffect(() => { load(); }, [load]);
  return { data, error, loading, reload: load };
}

const PERIOD_CHOICES = [['today', 'Today'], ['yesterday', 'Yesterday'], ['7', '7 days'], ['14', '14 days'], ['30', '30 days'], ['90', '90 days']];

function PeriodPicker({ period, setPeriod }) {
  return (
    <div className="adm-seg" role="group" aria-label="Period">
      {PERIOD_CHOICES.map(([p, label]) => (
        <button key={p} type="button" className={p === period ? 'on' : ''} aria-pressed={p === period} onClick={() => setPeriod(p)}>{label}</button>
      ))}
    </div>
  );
}

// A headline number for the period: counts up, compares with the period it is set against, shows its trend.
function Kpi({ icon, label, value, previous, vs, series, color, sub, hero = false }) {
  return (
    <div className={`adm-kpi ${hero ? 'is-hero' : ''}`} style={{ '--c': color }}>
      <div className="adm-kpi-label"><span className="adm-kpi-icon"><Icon name={icon} size={15} /></span>{label}</div>
      <div className="adm-kpi-main">
        <div className="adm-kpi-value"><CountUp value={value} /></div>
        {series && <Sparkline values={series} color={color} />}
      </div>
      {previous !== undefined && <Delta now={value} before={previous} vs={vs} />}
      {sub && <div className="adm-kpi-sub">{sub}</div>}
    </div>
  );
}

const pct = (part, whole) => (whole ? `${Math.round((part / whole) * 100)}%` : '0%');
const timeOf = (d) => (d ? new Date(d).toLocaleTimeString('en-IN', { timeZone: IST, hour: 'numeric', minute: '2-digit', hour12: true }) : '');
// The hour with the most, as '11 am to 12 pm' (none when everything is 0).
function busiest(values, buckets) {
  const max = Math.max(0, ...values);
  return max > 0 ? hourSpan(buckets[values.indexOf(max)]) : null;
}

function useEvery(ms, fn, active) {
  useEffect(() => {
    if (!active) return undefined;
    const t = setInterval(() => { if (!document.hidden) fn(); }, ms);
    return () => clearInterval(t);
  }, [ms, fn, active]);
}

// ---- Overview: hospital activity and portal usage ----
function Overview() {
  const [period, setPeriod] = useState('today');
  const usage = useLoad(`/dashboard/usage?period=${period}`);
  const act = useLoad(`/dashboard/activity?period=${period}`);
  // Today keeps itself current: counted again every minute while the page is open and in view.
  useEvery(60000, act.reload, period === 'today');
  useEvery(60000, usage.reload, period === 'today');
  const u = usage.data?.period === period ? usage.data : null;
  const a = act.data?.period === period ? act.data : null;
  const hours = a?.by === 'hour';
  const n = a?.buckets?.length ?? 1;
  const perDay = (total) => num(total / n);
  const per = hours ? 'hour' : 'day';
  // Charts are keyed by the period and its first bucket, so they draw in again when it changes.
  const k = `${period}-${a?.buckets?.[0] ?? ''}`;
  const sub = (today, dayText, hourText) => (hours ? hourText : `Today ${num(today)} · ${dayText}`);
  const peak = (key) => { const h = a && busiest(a.series[key], a.buckets); return h ? `busiest ${h}` : 'none yet'; };

  let lead = '';
  if (a) {
    if (period === 'today') lead = `Today so far, compared with the ${a.compare}.`;
    else if (period === 'yesterday') lead = `Yesterday, compared with ${a.compare}.`;
    else lead = `The last ${n} days, compared with the ${a.compare}.`;
  }
  return (
    <>
      <div className="adm-section-head">
        <div>
          <h1>Overview</h1>
          <p className="mon-faint">{lead} India time.{period === 'today' ? ' Updates every minute.' : ''}</p>
        </div>
        <PeriodPicker period={period} setPeriod={setPeriod} />
      </div>

      <div className="adm-h2-row">
        <h2 className="adm-h2">Hospital activity</h2>
        {a && (a.source === 'his'
          ? <span className="adm-source is-live"><span className="adm-live-dot" aria-hidden="true" />Live from HIS · counted at {timeOf(a.at)}</span>
          : <span className="adm-source">From the portal's copy of HIS{a.sourceNote ? ` (${a.sourceNote})` : ''} · counted at {timeOf(a.at)}</span>)}
      </div>
      <ErrorLine error={act.error} />
      {!a && act.loading && <SkeletonTiles />}
      {a && (
        <div className={`adm-stage ${act.loading && act.data?.period !== period ? 'is-stale' : ''}`}>
          <div className="adm-kpis">
            <Kpi hero icon="bed" label="In hospital now" value={a.inHospital} color={C.violet}
              sub={<>Admitted in the last {a.inHospitalDays} days and not yet discharged.{a.oldOpenStays > 0 && <> {num(a.oldOpenStays)} older stays still open in HIS are not counted.</>}</>} />
            <Kpi icon="stethoscope" label="OP visits" value={a.totals.opVisits} previous={a.previous.opVisits} vs={a.compare} series={a.series.opVisits} color={C.blue}
              sub={sub(a.today?.opVisits, `${perDay(a.totals.opVisits)} a day`, `${num(a.totals.opNew)} new · ${peak('opVisits')}`)} />
            <Kpi icon="alert" label="Emergency (OP)" value={a.totals.emergency} previous={a.previous.emergency} vs={a.compare} series={a.series.emergency} color={C.amber}
              sub={sub(a.today?.emergency, `${pct(a.totals.emergency, a.totals.opVisits)} of OP visits`, `${pct(a.totals.emergency, a.totals.opVisits)} of OP visits`)} />
            <Kpi icon="bed" label="Admissions" value={a.totals.admissions} previous={a.previous.admissions} vs={a.compare} series={a.series.admissions} color={C.violet}
              sub={sub(a.today?.admissions, `${perDay(a.totals.admissions)} a day`, peak('admissions'))} />
            <Kpi icon="check" label="Discharges" value={a.totals.discharges} previous={a.previous.discharges} vs={a.compare} series={a.series.discharges} color={C.teal}
              sub={sub(a.today?.discharges, `${perDay(a.totals.discharges)} a day`, peak('discharges'))} />
            <Kpi icon="flask" label="Lab tests" value={a.totals.labTests} previous={a.previous.labTests} vs={a.compare} series={a.series.labTests} color={C.teal}
              sub={sub(a.today?.labTests, 'not counting cancelled', `not counting cancelled · ${peak('labTests')}`)} />
            <Kpi icon="scan" label="Scans" value={a.totals.scans} previous={a.previous.scans} vs={a.compare} series={a.series.scans} color={C.violet}
              sub={sub(a.today?.scans, 'not counting cancelled', `not counting cancelled · ${peak('scans')}`)} />
            <Kpi icon="user" label="New registrations" value={a.totals.registrations} previous={a.previous.registrations} vs={a.compare} series={a.series.registrations} color={C.amber}
              sub={sub(a.today?.registrations, `${perDay(a.totals.registrations)} a day`, peak('registrations'))} />
          </div>

          <div className="adm-charts" key={k}>
            <Card icon="stethoscope" title={`Outpatient visits per ${per}`} className="adm-span-2"
              aside={<span className="mon-faint">{num(a.totals.opNew)} new · {num(a.totals.opReview)} review · {num(a.totals.emergency)} emergency</span>}>
              <TimeChart kind="stack" buckets={a.buckets} by={a.by} height={240}
                series={[{ key: 'review', label: 'Review', color: C.blue, values: a.series.opReview }, { key: 'new', label: 'New', color: C.amber, values: a.series.opNew }]}
                extra={[{ key: 'er', label: 'emergency', values: a.series.emergency }]} />
            </Card>
            <Card icon="bed" title={`Admissions and discharges per ${per}`}>
              <TimeChart buckets={a.buckets} by={a.by}
                series={[{ key: 'adm', label: 'Admissions', color: C.violet, values: a.series.admissions }, { key: 'dis', label: 'Discharges', color: C.teal, values: a.series.discharges }]} />
            </Card>
            {hours ? (
              <Card icon="user" title="New registrations per hour">
                <TimeChart buckets={a.buckets} by={a.by} series={[{ key: 'reg', label: 'New registrations', color: C.amber, values: a.series.registrations }]} />
              </Card>
            ) : (
              <Card icon="calendar" title={n >= 14 ? 'OP visits by day of the week' : 'OP visits by day of the week (choose 14 days or more for averages)'}
                aside={<span className="mon-faint">average a day</span>}>
                <WeekdayChart days={a.buckets} values={a.series.opVisits} color={C.blue} label="OP visits" />
              </Card>
            )}
            <Card icon="flask" title={`Lab tests ordered per ${per}`}>
              <TimeChart buckets={a.buckets} by={a.by} series={[{ key: 'lab', label: 'Lab tests', color: C.teal, values: a.series.labTests }]} height={190} />
            </Card>
            <Card icon="scan" title={`Scans ordered per ${per}`}>
              <TimeChart buckets={a.buckets} by={a.by} series={[{ key: 'scan', label: 'Scans', color: C.violet, values: a.series.scans }]} height={190} />
            </Card>
            <Card icon="clipboard" title="Busiest OP departments" aside={<span className="mon-faint">share of all OP visits</span>}>
              {a.departments.length ? <Ranked rows={a.departments.map((d) => ({ label: d.department, n: d.n }))} total={a.totals.opVisits} color={C.blue} />
                : <p className="mon-faint">No OP visits in this period.</p>}
            </Card>
            <Card icon="bed" title="Admissions by department" aside={<span className="mon-faint">share of all admissions</span>}>
              {a.ipDepartments.length ? <Ranked rows={a.ipDepartments.map((d) => ({ label: d.department, n: d.n }))} total={a.totals.admissions} color={C.violet} />
                : <p className="mon-faint">No admissions in this period.</p>}
            </Card>
            {!hours && (
              <Card icon="user" title="New registrations per day" className="adm-span-2">
                <TimeChart buckets={a.buckets} by={a.by} series={[{ key: 'reg', label: 'New registrations', color: C.amber, values: a.series.registrations }]} height={190} />
              </Card>
            )}
          </div>
        </div>
      )}

      <h2 className="adm-h2">Portal usage</h2>
      <ErrorLine error={usage.error} />
      {!u && usage.loading && <SkeletonTiles n={4} />}
      {u && (
        <div className="adm-stage">
          <div className="adm-kpis adm-kpis-4">
            <Kpi icon="logout" label="Patient sign-ins" value={u.totals.signIns} previous={u.previous.signIns} vs={u.compare} series={u.series.signIns} color={C.blue}
              sub={`${num(u.totals.failed)} failed attempts`} />
            <Kpi icon="user" label="Active patients" value={u.totals.active30} color={C.amber} sub={`Signed in within 30 days · ${num(u.totals.active7)} within 7`} />
            <Kpi icon="heart" label="Ever signed in" value={u.totals.everSignedIn} color={C.violet} sub="Different patients since the portal started" />
            <Kpi icon="file" label="Pages viewed" value={u.totals.pageViews} previous={u.previous.pageViews} vs={u.compare} series={u.series.pageViews} color={C.teal}
              sub={`${num(u.totals.aiAnalyses)} AI analyses`} />
          </div>
          <div className="adm-charts" key={`u${k}`}>
            <Card icon="logout" title={`Sign-ins per ${u.by === 'hour' ? 'hour' : 'day'}`}>
              <TimeChart buckets={u.buckets} by={u.by}
                series={[{ key: 'in', label: 'Sign-ins', color: C.blue, values: u.series.signIns }, { key: 'pat', label: 'Different patients', color: C.amber, values: u.series.patients }]}
                extra={[{ key: 'fail', label: 'failed attempts', values: u.series.failed }]} />
            </Card>
            <Card icon="file" title={`Pages viewed per ${u.by === 'hour' ? 'hour' : 'day'}`}>
              <TimeChart buckets={u.buckets} by={u.by} series={[{ key: 'pv', label: 'Pages viewed', color: C.teal, values: u.series.pageViews }]} />
            </Card>
            <Card icon="file" title="Most viewed pages" className="adm-span-2">
              {u.topPages.length ? <Ranked rows={u.topPages.map((p) => ({ label: PAGES[p.action] || p.action, n: p.n }))} total={u.totals.pageViews} color={C.teal} />
                : <p className="mon-faint">No page views in this period.</p>}
            </Card>
          </div>
        </div>
      )}
    </>
  );
}

function SkeletonTiles({ n = 8 }) {
  return (
    <div className="adm-kpis" aria-busy="true" aria-label="Loading">
      {Array.from({ length: n }, (_, i) => <div key={i} className="adm-kpi adm-skel" />)}
    </div>
  );
}

// ---- Patients: search and the summary ----
const SEARCH_MODES = [
  { by: 'uhid', label: 'UHID', placeholder: 'e.g. 4455497', inputMode: 'numeric' },
  { by: 'mobile', label: 'Mobile', placeholder: '10-digit mobile number', inputMode: 'tel' },
  { by: 'name', label: 'Name', placeholder: 'e.g. raj kumar (start of each part)', inputMode: 'text' },
  { by: 'visit', label: 'OP / IP no.', placeholder: 'OP or IP number as printed', inputMode: 'text' },
];

function Patients() {
  const [by, setBy] = useState('uhid');
  const [q, setQ] = useState('');
  const [result, setResult] = useState(null); // { by, q, results, more, limit }
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(null); // patId
  const input = useRef(null);
  const mode = SEARCH_MODES.find((m) => m.by === by);

  async function search(e) {
    e?.preventDefault();
    if (!q.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const r = await call(`/search?by=${by}&q=${encodeURIComponent(q.trim())}`);
      setResult({ ...r, by, q: q.trim() });
      if (r.results.length === 1 && by === 'uhid') setOpen(r.results[0].patId);
    } catch (err) {
      setError(err);
      setResult(null);
    } finally {
      setBusy(false);
    }
  }

  if (open) return <PatientSummary patId={open} onBack={() => setOpen(null)} />;

  return (
    <>
      <div className="adm-section-head">
        <div><h1>Find a patient</h1><p className="mon-faint">Searches the portal's copy of HIS (updated every 10 minutes). Every search is logged under your name.</p></div>
      </div>
      <form className="mon-card adm-search" onSubmit={search}>
        <div className="adm-seg" role="group" aria-label="Search by">
          {SEARCH_MODES.map((m) => (
            <button key={m.by} type="button" className={m.by === by ? 'on' : ''} aria-pressed={m.by === by}
              onClick={() => { setBy(m.by); setResult(null); setError(null); input.current?.focus(); }}>{m.label}</button>
          ))}
        </div>
        <div className="adm-search-row">
          <label className="sr-only" htmlFor="adm-q">Search by {mode.label}</label>
          <input id="adm-q" ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={mode.placeholder}
            inputMode={mode.inputMode} autoComplete="off" autoFocus maxLength={60} />
          <button type="submit" className="btn btn-primary" disabled={busy || !q.trim()}><Icon name="search" size={18} />{busy ? 'Searching…' : 'Search'}</button>
        </div>
        <ErrorLine error={error} />
      </form>
      {result && <Results r={result} onOpen={setOpen} />}
    </>
  );
}

function Results({ r, onOpen }) {
  const n = r.results.length;
  let heading;
  if (!n) heading = 'No patient found.';
  else if (r.by === 'mobile') heading = n === 1 ? '1 patient uses this mobile number' : `${n} patients use this mobile number${r.more ? ` (first ${r.limit} shown)` : ''}`;
  else heading = `${n}${r.more ? '+' : ''} patient${n === 1 ? '' : 's'} found`;
  return (
    <section className="mon-card adm-results">
      <header className="mon-card-head">
        <h2>{heading}</h2>
        {r.by === 'mobile' && n > 1 && <span className="mon-faint">Often one family: each person has their own UHID. Oldest registration first.</span>}
        {r.more && r.by !== 'mobile' && <span className="mon-faint">Showing the first {n}. Type more of the name to narrow it down.</span>}
      </header>
      {n > 0 && (
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead>
              <tr><th>UHID</th><th>Name</th><th>Age · Sex</th><th>Mobile</th><th>Place</th><th>Registered</th>{r.by === 'visit' && <th>Matched visit</th>}</tr>
            </thead>
            <tbody>
              {r.results.map((p) => (
                <tr key={p.patId} onClick={() => onOpen(p.patId)} className="is-link">
                  <td><button type="button" className="adm-link" onClick={(e) => { e.stopPropagation(); onOpen(p.patId); }}>{p.uhid}</button></td>
                  <td>
                    <strong>{[p.salutation, p.name].filter(Boolean).join(' ')}</strong>
                    {p.dead && <> <Pill tone="bad">Deceased</Pill></>}
                    {relationText(p) && <div className="mon-faint">{relationText(p)}</div>}
                  </td>
                  <td data-label="Age · Sex">{ageSex(p)}</td>
                  <td data-label="Mobile">{p.mobile || '—'}</td>
                  <td data-label="Place">{p.city || '—'}</td>
                  <td data-label="Registered">{hisDate(p.registeredOn)}</td>
                  {r.by === 'visit' && <td data-label="Matched visit">{p.visit ? `${p.visit.type} ${p.visit.visitNo} · ${hisDate(p.visit.date)}` : '—'}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {r.results.some((p) => p.age && !p.age.fromDob) && <p className="mon-faint adm-note">* age recorded at registration (no date of birth on file)</p>}
    </section>
  );
}

const RECORD_LABELS = [
  ['visits', 'Visits'], ['labTests', 'Lab tests'], ['scanOrders', 'Scans'], ['prescriptions', 'Prescriptions'], ['freeMedicines', 'Free medicines'],
  ['pharmacyBills', 'Pharmacy bills'], ['bills', 'Bills'], ['receipts', 'Receipts'], ['surgeries', 'Surgeries'], ['physio', 'Physiotherapy'],
  ['dischargeSummaries', 'Discharge summaries'],
];

function PatientSummary({ patId, onBack }) {
  const { data: s, error, loading } = useLoad(`/patients/${patId}`);
  const [viewError, setViewError] = useState(null);
  const [opening, setOpening] = useState(false);

  async function openPortal() {
    setOpening(true);
    setViewError(null);
    try {
      await call(`/patients/${patId}/view`, { method: 'POST', body: {} });
      // One tab for the patient view: opening another patient replaces it, so two patients are never mixed up.
      window.open('/', 'aph-patient-view');
    } catch (err) {
      setViewError(err);
    } finally {
      setOpening(false);
    }
  }

  const p = s?.profile;
  return (
    <>
      <button type="button" className="btn btn-secondary btn-sm adm-back" onClick={onBack}><Icon name="chevronLeft" size={16} />Back to results</button>
      <ErrorLine error={error} />
      {!s && loading && <Spinner />}
      {s && (
        <>
          <section className="mon-card adm-patient">
            <div className="adm-patient-id">
              {s.hasPhoto
                ? <img className="adm-photo" src={`/api/admin/patients/${patId}/photo`} alt="" width="88" height="88" />
                : <span className="adm-photo adm-photo-none" aria-hidden="true"><Icon name="user" size={36} /></span>}
              <div>
                <h1>{[p.salutation, p.name].filter(Boolean).join(' ')}</h1>
                <p className="adm-patient-line">
                  <span>UHID <strong>{p.uhid}</strong></span>
                  <span>{ageSex(p)}</span>
                  {p.dead && <Pill tone="bad">Deceased</Pill>}
                </p>
                {relationText(p) && <p className="mon-faint">{relationText(p)}</p>}
              </div>
              <div className="adm-patient-actions">
                <button type="button" className="btn btn-primary" onClick={openPortal} disabled={opening}>
                  <Icon name="external" size={18} />{opening ? 'Opening…' : "Open patient's portal (read-only)"}
                </button>
                <span className="mon-faint">Opens in another tab exactly as the patient sees it. Nothing can be changed. Logged under your name.</span>
                <ErrorLine error={viewError} />
              </div>
            </div>
            <dl className="adm-facts">
              <div><dt>Mobile</dt><dd>{p.mobile || '—'}</dd></div>
              <div><dt>WhatsApp</dt><dd>{p.whatsApp || '—'}</dd></div>
              <div><dt>Date of birth</dt><dd>{p.dob ? hisDate(p.dob) : '—'}</dd></div>
              <div><dt>Blood group</dt><dd>{p.bloodGroup || '—'}</dd></div>
              <div><dt>Registered</dt><dd>{hisDate(p.registeredOn)}</dd></div>
              <div><dt>Last visit</dt><dd>{s.visits[0] ? `${hisDate(s.visits[0].date)} (${s.visits[0].type})` : 'none'}</dd></div>
              <div><dt>Last portal sign-in</dt><dd>{s.portal.lastSignInAt ? dateTime(s.portal.lastSignInAt) : 'never signed in'}</dd></div>
              <div><dt>Copy updated</dt><dd>{s.copy.syncedAt ? ago(s.copy.syncedAt) : '—'}</dd></div>
              {p.email && <div><dt>Email</dt><dd>{p.email}</dd></div>}
              {p.abhaId && <div><dt>ABHA</dt><dd>{p.abhaId}</dd></div>}
              <div className="adm-facts-wide"><dt>Address</dt><dd>{p.address || '—'}</dd></div>
            </dl>
          </section>

          <div className="mon-grid">
            <div className="mon-col">
              <Card icon="calendar" title="Latest visits" aside={<span className="mon-total">{num(s.records.visits)} in all</span>}>
                {s.visits.length ? (
                  <div className="adm-table-wrap">
                    <table className="adm-table">
                      <thead><tr><th>Date</th><th>Visit</th><th>Department</th><th>Doctor</th></tr></thead>
                      <tbody>
                        {s.visits.map((v) => (
                          <tr key={`${v.type}${v.visitNo}${v.date}`}>
                            <td>{hisDate(v.date)}{v.type === 'IP' && v.dischargeDate && <div className="mon-faint">to {hisDate(v.dischargeDate)}</div>}</td>
                            <td><span className={`adm-type t-${v.type}`}>{v.type}</span> {v.visitNo}{v.emergency && <div className="mon-faint">Emergency</div>}</td>
                            <td data-label="Department">{v.department || '—'}</td>
                            <td data-label="Doctor">{v.doctor || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <p className="mon-faint">No visits.</p>}
              </Card>
            </div>
            <div className="mon-col">
              <Card icon="clipboard" title="Records in the portal">
                <ul className="adm-counts">
                  {RECORD_LABELS.map(([k, label]) => <li key={k}><span>{label}</span><strong>{num(s.records[k])}</strong></li>)}
                </ul>
              </Card>
              <Card icon="activity" title="Recent portal activity">
                {s.portal.activity.length ? (
                  <ul className="adm-activity">
                    {s.portal.activity.map((a) => (
                      <li key={`${a.at}${a.action}`}>
                        <span>{actionLabel(a.action)}{a.staff && <span className="mon-faint"> · by staff {a.staff}</span>}{a.status >= 400 && <span className="tone-text-bad"> · failed</span>}</span>
                        <span className="mon-faint">{dateTime(a.at)}</span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="mon-faint">No portal activity yet.</p>}
              </Card>
            </div>
          </div>
        </>
      )}
    </>
  );
}

// ---- System health (the same status as /monitor, without the HIS switch) ----
function Health() {
  const { data: s, error, loading, reload } = useLoad('/dashboard/health');
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) reload(); }, 30000);
    return () => clearInterval(t);
  }, [reload]);
  const w = s?.worker;
  const records = s ? Object.values(s.collections).reduce((a, n) => a + n, 0) : 0;
  const scanAge = w?.lastScanOkAt ? Date.now() - new Date(w.lastScanOkAt).getTime() : Infinity;
  return (
    <>
      <div className="adm-section-head">
        <div><h1>System health</h1><p className="mon-faint">Updates every 30 seconds. IT can switch HIS off and on at <a href="/monitor">/monitor</a>.</p></div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={reload}><Icon name="refresh" size={16} />Refresh</button>
      </div>
      <ErrorLine error={error} />
      {!s && loading && <Spinner />}
      {s && (
        <>
          {!s.his.connected ? (
            <div className="mon-banner tone-wait" role="status"><Icon name="alert" size={22} /><div><strong>HIS is disconnected</strong><span>The portal is running on its copy alone; the copy is not being updated.</span></div></div>
          ) : !s.ok ? (
            <div className="mon-banner tone-bad" role="alert"><Icon name="alert" size={22} /><div><strong>Needs attention</strong>{s.problems.map((pr) => <span key={pr.code}>{pr.text}</span>)}</div></div>
          ) : (
            <div className="mon-banner tone-good" role="status"><Icon name="check" size={22} /><div><strong>Everything is working</strong><span>The portal is connected to HIS and its copy is current (last sync {ago(w?.lastScanOkAt)}).</span></div></div>
          )}
          <div className="mon-tiles">
            <Tile icon="zap" label="HIS" value={s.his.connected ? 'Connected' : 'Disconnected'} tone={s.his.connected ? 'good' : 'wait'} sub={s.his.changedAt ? `since ${dateTime(s.his.changedAt)}` : 'never switched off'} />
            <Tile icon="clock" label="Last sync with HIS" value={ago(w?.lastScanOkAt)} tone={w?.paused ? 'wait' : scanAge > 25 * 60000 ? 'bad' : 'good'} sub="a scan every 10 minutes" />
            <Tile icon="inbox" label="Waiting to re-copy" value={num(s.queue.waiting)} sub="patients changed in HIS" tone={s.queue.waiting >= 3000 ? 'wait' : 'neutral'} />
            <Tile icon="folder" label="Records in the copy" value={num(records)} sub={`${num(s.collections.patients)} patients`} />
          </div>
          <Card icon="refresh" title="Sync worker" aside={!w ? <Pill tone="bad">Never ran</Pill> : Date.now() - new Date(w.at).getTime() > 5 * 60000 ? <Pill tone="bad" icon="alert">Stopped</Pill> : w.paused ? <Pill tone="wait">Paused</Pill> : <Pill tone="good" icon="check">Running</Pill>}>
            <dl className="mon-list">
              <div className="mon-item"><dt>Last report</dt><dd>{ago(w?.at)}</dd></div>
              <div className="mon-item"><dt>Running since</dt><dd>{dateTime(w?.startedAt)}</dd></div>
              <div className="mon-item"><dt>Failed scans in a row</dt><dd>{w ? w.scanFailures : '—'}</dd></div>
              <div className="mon-item"><dt>Last re-copy</dt><dd>{w?.lastCopyAt ? `${w.lastCopyCount} patients · ${ago(w.lastCopyAt)}` : 'none yet'}</dd></div>
              <div className="mon-item"><dt>Portal started</dt><dd>{dateTime(s.api.startedAt)}</dd></div>
            </dl>
          </Card>
        </>
      )}
    </>
  );
}

// ---- Audit log (super admin) ----
const KINDS = [['all', 'Everything'], ['admin', 'Staff (admin page)'], ['signin', 'Patient sign-ins'], ['patient', 'Patient page views'], ['monitor', 'Monitor']];

function AuditLog() {
  const [filters, setFilters] = useState({ kind: 'admin', staff: '', uhid: '', day: '' });
  const [rows, setRows] = useState([]);
  const [more, setMore] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (f, before) => {
    setBusy(true);
    try {
      const qs = new URLSearchParams(Object.entries({ ...f, ...(before ? { before } : {}) }).filter(([, v]) => v));
      const r = await call(`/audit?${qs}`);
      setRows((old) => (before ? [...old, ...r.events] : r.events));
      setMore(r.more);
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => { load(filters); }, [load]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));
  return (
    <>
      <div className="adm-section-head">
        <div><h1>Audit log</h1><p className="mon-faint">Who did what, newest first. Staff entries show the staff username.</p></div>
      </div>
      <form className="mon-card adm-filters" onSubmit={(e) => { e.preventDefault(); load(filters); }}>
        <label>Show<select value={filters.kind} onChange={set('kind')}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label>Staff username<input value={filters.staff} onChange={set('staff')} autoComplete="off" /></label>
        <label>Patient UHID<input value={filters.uhid} onChange={set('uhid')} inputMode="numeric" autoComplete="off" /></label>
        <label>Day<input type="date" value={filters.day} onChange={set('day')} /></label>
        <button type="submit" className="btn btn-primary" disabled={busy}><Icon name="search" size={16} />Show</button>
      </form>
      <ErrorLine error={error} />
      <section className="mon-card">
        {rows.length === 0 && !busy ? <p className="mon-faint">Nothing found.</p> : (
          <div className="adm-table-wrap">
            <table className="adm-table adm-audit">
              <thead><tr><th>When</th><th>Who</th><th>What</th><th>Patient UHID</th><th>Result</th><th>Details</th></tr></thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id}>
                    <td className="nowrap">{dateTime(e.at)}</td>
                    <td>{e.staff ? <strong>{e.staff}</strong> : e.action === 'login' || /^(view|insights)\./.test(e.action) ? <span className="mon-faint">patient</span> : '—'}</td>
                    <td data-label="What">{actionLabel(e.action)}</td>
                    <td data-label="Patient UHID">{e.uhid || '—'}</td>
                    <td data-label="Result">{e.status >= 400 ? <span className="tone-text-bad">failed ({e.status})</span> : 'ok'}</td>
                    <td className="adm-path" title={e.path}>{e.path}<div className="mon-faint">{e.ip}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {more && <button type="button" className="btn btn-secondary btn-sm adm-more" disabled={busy} onClick={() => load(filters, rows.at(-1)?.at)}>{busy ? 'Loading…' : 'Show older'}</button>}
      </section>
    </>
  );
}

// ---- Staff accounts (super admin) ----
function OnePassword({ who, password, onClose }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mon-banner tone-good adm-onepw" role="status">
      <Icon name="check" size={22} />
      <div>
        <strong>First password for {who}</strong>
        <span>Give it to them in person. It is shown only now; they choose their own at the first sign-in.</span>
        <code className="adm-pw">{password}</code>
        <div className="adm-onepw-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => navigator.clipboard?.writeText(password).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy'}</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}

function Staff({ me }) {
  const { data: users, error, reload } = useLoad('/users');
  const [form, setForm] = useState({ username: '', name: '', role: 'admin' });
  const [formError, setFormError] = useState(null);
  const [rowError, setRowError] = useState(null);
  const [shown, setShown] = useState(null); // { who, password }
  const [busy, setBusy] = useState(false);

  async function add(e) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const r = await call('/users', { method: 'POST', body: form });
      setShown({ who: `${r.user.name} (${r.user.username})`, password: r.password });
      setForm({ username: '', name: '', role: 'admin' });
      reload();
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  }

  async function change(u, body, confirmText) {
    if (confirmText && !window.confirm(confirmText)) return;
    setRowError(null);
    try {
      const r = await call(`/users/${u.id}`, { method: 'POST', body });
      if (r.password) setShown({ who: `${u.name} (${u.username})`, password: r.password });
      reload();
    } catch (err) {
      setRowError(err);
    }
  }

  return (
    <>
      <div className="adm-section-head">
        <div><h1>Staff accounts</h1><p className="mon-faint">Each person has their own account. Disable an account when someone leaves; their entries stay in the audit log.</p></div>
      </div>
      {shown && <OnePassword {...shown} onClose={() => setShown(null)} />}
      <form className="mon-card adm-filters" onSubmit={add}>
        <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={80} autoComplete="off" /></label>
        <label>Username<input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value.toLowerCase() })} required pattern="[a-z][a-z0-9._\-]{2,31}" title="3-32 small letters, digits, . _ or -, starting with a letter" autoComplete="off" /></label>
        <label>Role
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
            <option value="admin">Admin: dashboards and patients</option>
            <option value="super">Super admin: also staff and audit log</option>
          </select>
        </label>
        <button type="submit" className="btn btn-primary" disabled={busy}><Icon name="user" size={16} />Add account</button>
        <ErrorLine error={formError} />
      </form>
      <ErrorLine error={error || rowError} />
      {users && (
        <section className="mon-card">
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th>Last sign-in</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} className={u.disabled ? 'is-off' : undefined}>
                    <td><strong>{u.name}</strong>{u.username === me.username && <span className="mon-faint"> (you)</span>}</td>
                    <td data-label="Username">{u.username}</td>
                    <td data-label="Role">{u.role === 'super' ? 'Super admin' : 'Admin'}</td>
                    <td>{u.disabled ? <Pill tone="bad">Disabled</Pill> : u.mustChange ? <Pill tone="wait">First password</Pill> : <Pill tone="good">Active</Pill>}</td>
                    <td data-label="Last sign-in">{u.lastLoginAt ? dateTime(u.lastLoginAt) : 'never'}</td>
                    <td>
                      {u.username !== me.username && (
                        <div className="adm-row-actions">
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => change(u, { resetPassword: true }, `Give ${u.name} a new first password? Their current password stops working.`)}>Reset password</button>
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => change(u, { role: u.role === 'super' ? 'admin' : 'super' })}>{u.role === 'super' ? 'Make admin' : 'Make super admin'}</button>
                          <button type="button" className={`btn btn-sm ${u.disabled ? 'btn-secondary' : 'btn-danger'}`} onClick={() => change(u, { disabled: !u.disabled }, u.disabled ? null : `Disable ${u.name}? They are signed out at once.`)}>{u.disabled ? 'Enable' : 'Disable'}</button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

// ---- sign-in and password ----
function Login({ onDone }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(await call('/login', { method: 'POST', body: { username, password } }));
    } catch (err) {
      setError(err);
      setPassword('');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="mon-login">
      <form className="mon-login-card" onSubmit={submit}>
        <span className="mon-login-icon"><Icon name="shield" size={26} /></span>
        <h1>Portal admin</h1>
        <p>For hospital staff. Everything you look at here is logged under your name.</p>
        <label htmlFor="adm-user">Username</label>
        <input id="adm-user" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" required autoFocus />
        <label htmlFor="adm-pw">Password</label>
        <input id="adm-pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        <ErrorLine error={error} />
        <button type="submit" className="btn btn-primary btn-block btn-lg" disabled={busy || !username || !password}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </main>
  );
}

function ChangePassword({ me, onDone, onCancel }) {
  const [f, setF] = useState({ current: '', next: '', again: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    if (f.next !== f.again) { setError(new Error('The two new passwords are not the same.')); return; }
    setBusy(true);
    setError(null);
    try {
      onDone(await call('/password', { method: 'POST', body: { current: f.current, next: f.next } }));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <main className="mon-login">
      <form className="mon-login-card" onSubmit={submit}>
        <span className="mon-login-icon"><Icon name="shield" size={26} /></span>
        <h1>{me.mustChange ? 'Choose your password' : 'Change password'}</h1>
        <p>{me.mustChange ? `Welcome, ${me.name}. Replace the first password you were given with your own.` : 'At least 10 characters. Other sessions of your account are signed out.'}</p>
        <label htmlFor="adm-cur">{me.mustChange ? 'First password' : 'Current password'}</label>
        <input id="adm-cur" type="password" value={f.current} onChange={set('current')} autoComplete="current-password" required autoFocus />
        <label htmlFor="adm-new">New password</label>
        <input id="adm-new" type="password" value={f.next} onChange={set('next')} autoComplete="new-password" minLength={10} required />
        <label htmlFor="adm-again">New password again</label>
        <input id="adm-again" type="password" value={f.again} onChange={set('again')} autoComplete="new-password" minLength={10} required />
        <ErrorLine error={error} />
        <button type="submit" className="btn btn-primary btn-block btn-lg" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
        {onCancel && <button type="button" className="btn btn-secondary btn-block" onClick={onCancel}>Cancel</button>}
      </form>
    </main>
  );
}

// ---- page ----
const TABS = [
  { id: 'overview', label: 'Overview', icon: 'trend' },
  { id: 'patients', label: 'Patients', icon: 'search' },
  { id: 'health', label: 'System health', icon: 'activity' },
  { id: 'audit', label: 'Audit log', icon: 'clipboard', superOnly: true },
  { id: 'staff', label: 'Staff', icon: 'user', superOnly: true },
];

const tabFromHash = () => (TABS.some((t) => `#${t.id}` === window.location.hash) ? window.location.hash.slice(1) : 'overview');

export default function Admin() {
  const [me, setMe] = useState(undefined); // undefined = checking, null = signed out
  const [error, setError] = useState(null);
  const [tab, setTabState] = useState(tabFromHash);
  const [changingPw, setChangingPw] = useState(false);

  const check = useCallback(async () => {
    try {
      setMe(await call('/me'));
      setError(null);
    } catch (err) {
      if (err.status === 401) setMe(null);
      else if (err.code === 'CHANGE_PASSWORD') setMe((m) => ({ ...m, mustChange: true }));
      else setError(err);
    }
  }, []);

  useEffect(() => {
    document.title = 'Portal admin';
    check();
    // Signed out elsewhere (idle time, password reset, account disabled): back to the sign-in.
    const onFocus = () => { if (!document.hidden) check(); };
    document.addEventListener('visibilitychange', onFocus);
    return () => document.removeEventListener('visibilitychange', onFocus);
  }, [check]);

  // Each section has its own address (#patients ...), so the browser's Back button moves between them.
  const setTab = (t) => { if (t !== tab) window.location.hash = t; };
  useEffect(() => {
    const follow = () => setTabState(tabFromHash());
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);

  if (error && me === undefined) return <main className="mon-login"><div className="mon-login-card"><ErrorLine error={error} /><button type="button" className="btn btn-primary" onClick={check}>Try again</button></div></main>;
  if (me === undefined) return <Spinner />;
  if (!me) return <Login onDone={setMe} />;
  if (me.mustChange || changingPw) {
    return <ChangePassword me={me} onDone={(m) => { setMe(m); setChangingPw(false); }} onCancel={me.mustChange ? null : () => setChangingPw(false)} />;
  }

  async function signOut() {
    await call('/logout', { method: 'POST' }).catch(() => {});
    setMe(null);
  }

  const tabs = TABS.filter((t) => !t.superOnly || me.role === 'super');
  const current = tabs.some((t) => t.id === tab) ? tab : 'overview';
  return (
    <div className="mon adm">
      <header className="mon-top">
        <div className="mon-top-inner">
          <div className="mon-brand">
            <span className="mon-brand-mark"><Icon name="shield" size={18} /></span>
            <div><strong>APH Patient Portal</strong><span>Admin</span></div>
          </div>
          <nav className="adm-tabs" aria-label="Admin sections">
            {tabs.map((t) => (
              <button key={t.id} type="button" className={t.id === current ? 'on' : ''} aria-current={t.id === current ? 'page' : undefined} onClick={() => setTab(t.id)}>
                <Icon name={t.icon} size={16} />{t.label}
              </button>
            ))}
          </nav>
          <div className="mon-top-actions">
            <span className="adm-me"><strong>{me.name}</strong><span>{me.role === 'super' ? 'Super admin' : 'Admin'} · {me.username}</span></span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setChangingPw(true)}>Change password</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={signOut}><Icon name="logout" size={16} />Sign out</button>
          </div>
        </div>
      </header>
      <main className="mon-main">
        <div className="adm-view" key={current}>
          {current === 'overview' && <Overview />}
          {current === 'patients' && <Patients />}
          {current === 'health' && <Health />}
          {current === 'audit' && <AuditLog />}
          {current === 'staff' && <Staff me={me} />}
        </div>
        <footer className="mon-foot">Times in India Standard Time · patient details here are for hospital work only · everything is logged</footer>
      </main>
    </div>
  );
}
