import { useCallback, useEffect, useState } from 'react';
import { Icon } from '../components/icons.jsx';

// /monitor: for IT, not patients. How current the portal's copy of HIS is, and the HIS switch.
// Its own password (MONITOR_PASSWORD on the server); no patient data is ever shown here.

const REFRESH_MS = 15000;
const SCAN_EVERY_MS = 10 * 60 * 1000; // the sync worker's change scan (server/src/sync/worker.js)
const STALE_MS = 25 * 60 * 1000; // the health check's limit for a scan

async function call(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`/api/monitor${path}`, {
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
  if (!res.ok) throw Object.assign(new Error(data?.message || `Error ${res.status}`), { status: res.status });
  return data;
}

// ---- formatting (India time) ----
const IST = 'Asia/Kolkata';
const time = (d) => (d ? new Date(d).toLocaleTimeString('en-IN', { timeZone: IST, hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true }) : '—');
const dateTime = (d) => (d ? new Date(d).toLocaleString('en-IN', { timeZone: IST, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) : '—');
function span(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
  return `${Math.floor(s / 86400)} days`;
}
const ago = (d, now) => (d ? `${span(now - new Date(d).getTime())} ago` : 'never');
const num = (n) => (n == null ? '—' : Number(n).toLocaleString('en-IN'));
function compact(n) {
  if (n == null) return '—';
  if (n >= 1e7) return `${(n / 1e7).toFixed(2)} Cr`;
  if (n >= 1e5) return `${(n / 1e5).toFixed(1)} L`;
  return num(n);
}
const gb = (b) => (b == null ? '—' : b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)} GB` : `${Math.round(b / 1024 ** 2)} MB`);

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// Next start of the weekly refresh window (IST is UTC+5:30 all year).
function nextRefresh(day, start, now) {
  const [h, m] = String(start).split(':').map(Number);
  const offset = 330 * 60000;
  const ist = new Date(now + offset);
  const t = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), h, m));
  t.setUTCDate(t.getUTCDate() + ((day - ist.getUTCDay() + 7) % 7));
  if (t.getTime() <= ist.getTime()) t.setUTCDate(t.getUTCDate() + 7);
  return new Date(t.getTime() - offset);
}

const GROUPS = [
  ['Patients and visits', [['patients', 'Patients'], ['visits', 'Visits'], ['stayDetails', 'Stay details'], ['photos', 'Photos']]],
  ['Lab and scans', [['labTests', 'Lab tests'], ['labResults', 'Lab results'], ['bloodGroups', 'Blood groups'], ['scanOrders', 'Scan orders']]],
  ['Medicines', [['prescriptions', 'Prescriptions'], ['freeMedicines', 'Free medicines'], ['pharmacyBills', 'Pharmacy bills']]],
  ['Billing', [['bills', 'Bills'], ['billLines', 'Bill lines'], ['receipts', 'Receipts'], ['insurance', 'Insurance']]],
  ['Care', [['surgeries', 'Surgeries'], ['physio', 'Physiotherapy'], ['dischargeSummaries', 'Discharge summaries'], ['insightRecords', 'AI Insights']]],
];
const MODULE_LABELS = {
  patients: 'Patients', visits: 'Visits', lab: 'Lab', scans: 'Scans', medicines: 'Medicines', pharmacyBills: 'Pharmacy bills',
  bills: 'Bills', insurance: 'Insurance', surgeries: 'Surgeries', physio: 'Physio', stays: 'Stays', discharge: 'Discharge',
  photos: 'Photos', insights: 'AI Insights',
};
const SOURCE = {
  live: ['HIS only', 'The copy is not used for pages'],
  store: ['Copy only', 'Pages never ask HIS'],
  'store+live': ['Copy first', 'HIS only for what the copy does not hold'],
};

// ---- sign-in ----
function Login({ onDone }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await call('/login', { method: 'POST', body: { password } });
      setPassword('');
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="mon-login">
      <form className="mon-login-card" onSubmit={submit}>
        <span className="mon-login-icon"><Icon name="activity" size={26} /></span>
        <h1>Portal monitor</h1>
        <p>For IT staff only. Patients sign in on the portal's home page.</p>
        <label htmlFor="mon-pw">Monitor password</label>
        <input id="mon-pw" type="password" autoComplete="current-password" value={password}
          onChange={(e) => setPassword(e.target.value)} required autoFocus />
        {error && <p className="mon-msg mon-msg-bad" role="alert"><Icon name="alert" size={16} />{error}</p>}
        <button type="submit" className="btn btn-primary btn-block btn-lg" disabled={busy || !password}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </main>
  );
}

// ---- pieces ----
function Tile({ icon, label, value, sub, tone = 'neutral' }) {
  return (
    <div className={`mon-tile tone-${tone}`}>
      <div className="mon-tile-label"><Icon name={icon} size={16} />{label}</div>
      <div className="mon-tile-value">{value}</div>
      {sub && <div className="mon-tile-sub">{sub}</div>}
    </div>
  );
}

function Item({ label, children, tone }) {
  return (
    <div className="mon-item">
      <dt>{label}</dt>
      <dd className={tone ? `tone-text-${tone}` : undefined}>{children}</dd>
    </div>
  );
}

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

const Pill = ({ tone, icon, children }) => (
  <span className={`mon-pill tone-${tone}`}>{icon && <Icon name={icon} size={14} />}{children}</span>
);

function speed(ms) {
  if (ms < 1000) return ['good', 'Fast'];
  if (ms < 5000) return ['wait', 'Slow'];
  return ['bad', 'Very slow'];
}

function HisCard({ s, now, reload }) {
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState(null);
  const [error, setError] = useState(null);
  const on = s.his.connected;

  async function toggle() {
    const msg = on
      ? 'Disconnect HIS?\n\nNo part of the portal will query HIS until you connect it again:\n' +
        '• pages show only the portal\'s copy\n• the sync worker pauses, so the copy stops updating\n' +
        '• the current admission (ward, bed, running bill) shows as unavailable\n\nScan reports from PACS are not affected.'
      : 'Connect HIS again?\n\nThe sync worker resumes and catches up on everything changed while HIS was disconnected.';
    if (!window.confirm(msg)) return;
    setBusy(true);
    setError(null);
    setTest(null);
    try {
      await call('/his', { method: 'POST', body: { connected: !on } });
      await reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function runTest() {
    setBusy(true);
    setTest(null);
    try {
      setTest({ ...(await call('/his/test', { method: 'POST', body: {} })), at: Date.now() });
    } catch (err) {
      setTest({ ok: false, message: err.message, at: Date.now() });
    } finally {
      setBusy(false);
    }
  }

  const [tone, label] = test?.ok ? speed(test.ms) : ['bad', ''];
  return (
    <Card icon="zap" title="HIS connection" className={on ? '' : 'is-off'}
      aside={<Pill tone={on ? 'good' : 'bad'} icon={on ? 'check' : 'close'}>{on ? 'Connected' : 'Disconnected'}</Pill>}>
      <div className="mon-switch-row">
        <button type="button" role="switch" aria-checked={on} className={`mon-switch ${on ? 'on' : ''}`} onClick={toggle} disabled={busy}
          aria-label={on ? 'HIS connected. Disconnect HIS' : 'HIS disconnected. Connect HIS'}>
          <span className="mon-switch-knob" />
        </button>
        <div>
          <strong>{on ? 'Portal is connected to HIS' : 'Portal is running on its copy alone'}</strong>
          <p>{on
            ? 'Pages read the copy and ask HIS only for what it does not hold. The sync worker keeps the copy current.'
            : 'Nothing queries HIS. The copy is not updated until HIS is connected again.'}</p>
          {s.his.changedAt && <p className="mon-faint">{on ? 'Connected' : 'Disconnected'} {ago(s.his.changedAt, now)} · {dateTime(s.his.changedAt)}</p>}
        </div>
      </div>
      <div className="mon-his-test">
        <button type="button" className="btn btn-secondary btn-sm" onClick={runTest} disabled={busy || !on}>
          <Icon name="activity" size={16} />{busy && !test ? 'Testing…' : 'Test HIS'}
        </button>
        {test && (test.ok
          ? <span className="mon-test-result"><Pill tone={tone}>{label}</Pill> answered in <strong>{num(test.ms)} ms</strong> <span className="mon-faint">· {time(test.at)}</span></span>
          : <span className="mon-test-result tone-text-bad"><Icon name="alert" size={16} />{test.message}</span>)}
        {!test && !on && <span className="mon-faint">Connect HIS to test it.</span>}
      </div>
      {error && <p className="mon-msg mon-msg-bad" role="alert"><Icon name="alert" size={16} />{error}</p>}
    </Card>
  );
}

function SyncCard({ s, now }) {
  const w = s.worker;
  const reportAge = w ? now - new Date(w.at).getTime() : Infinity;
  const next = nextRefresh(s.refresh.day, s.refresh.start, now);
  return (
    <Card icon="refresh" title="Sync worker"
      aside={!w ? <Pill tone="bad">Never ran</Pill> : reportAge > 5 * 60000 ? <Pill tone="bad" icon="alert">Stopped</Pill>
        : w.paused ? <Pill tone="wait">Paused</Pill> : <Pill tone="good" icon="check">Running</Pill>}>
      <dl className="mon-list">
        <Item label="Last report" tone={reportAge > 5 * 60000 ? 'bad' : undefined}>{ago(w?.at, now)}</Item>
        <Item label="Running since">{dateTime(w?.startedAt)}</Item>
        <Item label="Last scan took">{w?.lastScanMs != null ? `${(w.lastScanMs / 1000).toFixed(1)} s` : '—'}</Item>
        <Item label="Failed scans in a row" tone={w?.scanFailures ? (w.scanFailures >= 3 ? 'bad' : 'wait') : undefined}>
          {w ? w.scanFailures : '—'}{w?.scanFailures ? ' (alert at 3)' : ''}
        </Item>
        <Item label="Last re-copy">{w?.lastCopyAt ? `${w.lastCopyCount} patients · ${ago(w.lastCopyAt, now)}` : 'none yet'}</Item>
        <Item label="Weekly full refresh">
          {w?.refreshing ? <Pill tone="info">Running now</Pill> : <>{DAYS[s.refresh.day]} {s.refresh.start}–{s.refresh.end}<span className="mon-faint"> · next {dateTime(next)}</span></>}
        </Item>
        <Item label="Last weekly refresh">
          {s.refresh.finishedAt ? dateTime(s.refresh.finishedAt)
            : !s.refresh.cycle ? 'not yet'
              : s.refresh.done >= s.refresh.of ? `done · week of ${new Date(s.refresh.startedAt).toLocaleDateString('en-IN', { timeZone: IST, day: 'numeric', month: 'short' })}`
                : `in progress (${s.refresh.done} of ${s.refresh.of} modules)`}
        </Item>
      </dl>
      {w?.lastError && (
        <div className="mon-error-box">
          <span>Last error</span>
          <code>{w.lastError}</code>
        </div>
      )}
    </Card>
  );
}

function CopyCard({ s }) {
  const [mode, modeHelp] = SOURCE[s.dataSource.default] || [s.dataSource.default, ''];
  const overrides = Object.entries(s.dataSource).filter(([k, v]) => k !== 'default' && v);
  const done = s.backfills.filter((b) => b.done).length;
  const total = s.backfills.length;
  return (
    <Card icon="folder" title="Portal's copy"
      aside={<Pill tone={total && done === total ? 'good' : 'wait'} icon={total && done === total ? 'check' : 'clock'}>
        {total === 0 ? 'Not started' : done === total ? 'Complete' : `${done} of ${total} done`}</Pill>}>
      <dl className="mon-list">
        <Item label="Pages read from"><strong>{mode}</strong><span className="mon-faint"> · {modeHelp}</span></Item>
        {overrides.length > 0 && <Item label="Exceptions">{overrides.map(([k, v]) => `${k}: ${v}`).join(', ')}</Item>}
        <Item label="On disk">{gb(s.storage.storageBytes + s.storage.indexBytes)}<span className="mon-faint"> · data {gb(s.storage.storageBytes)}, indexes {gb(s.storage.indexBytes)}</span></Item>
      </dl>
      <h3 className="mon-sub">Full copy, by module</h3>
      <ul className="mon-modules">
        {s.backfills.map((b) => (
          <li key={b.module} className={b.done ? 'done' : 'pending'} title={b.done ? `Finished ${dateTime(b.finishedAt)}` : `Next patient id ${b.next} of ${b.to}`}>
            <Icon name={b.done ? 'check' : 'clock'} size={14} />
            {MODULE_LABELS[b.module] || b.module}
            {!b.done && b.to ? <span className="mon-faint"> {Math.floor(((b.next - 1) / b.to) * 100)}%</span> : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function RecordsCard({ s }) {
  const total = Object.values(s.collections).reduce((a, n) => a + n, 0);
  return (
    <Card icon="clipboard" title="Records in the copy" aside={<span className="mon-total">{num(total)} in all</span>} className="mon-records">
      <div className="mon-groups">
        {GROUPS.map(([title, rows]) => (
          <div key={title} className="mon-group">
            <h3 className="mon-sub">{title}</h3>
            <table>
              <tbody>
                {rows.map(([key, label]) => (
                  <tr key={key}><th scope="row">{label}</th><td>{num(s.collections[key])}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </Card>
  );
}

function Banner({ s, now }) {
  const w = s.worker;
  if (!s.his.connected) {
    return (
      <div className="mon-banner tone-wait" role="status">
        <Icon name="alert" size={22} />
        <div><strong>HIS is disconnected</strong><span>The portal is running on its copy alone, and the copy is not being updated. Connect HIS below when you are done.</span></div>
      </div>
    );
  }
  if (!s.ok) {
    return (
      <div className="mon-banner tone-bad" role="alert">
        <Icon name="alert" size={22} />
        <div><strong>Needs attention</strong>{s.problems.map((p) => <span key={p.code}>{p.text}</span>)}</div>
      </div>
    );
  }
  return (
    <div className="mon-banner tone-good" role="status">
      <Icon name="check" size={22} />
      <div><strong>The copy is current</strong><span>Last sync with HIS {ago(w?.lastScanOkAt, now)}. Pages are at most about 10 minutes behind HIS.</span></div>
    </div>
  );
}

// ---- page ----
export default function Monitor() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const [needLogin, setNeedLogin] = useState(false);
  const [loadedAt, setLoadedAt] = useState(0);
  const [now, setNow] = useState(Date.now());

  const load = useCallback(async () => {
    try {
      const s = await call('/status');
      setStatus(s);
      setError(null);
      setNeedLogin(false);
      setLoadedAt(Date.now());
    } catch (err) {
      if (err.status === 401) setNeedLogin(true);
      else if (err.status === 404) setError(new Error('The monitor is not enabled on this server (MONITOR_PASSWORD is not set).'));
      else setError(err);
    }
  }, []);

  useEffect(() => {
    document.title = 'Portal monitor';
    load();
    const tick = () => { if (!document.hidden) load(); };
    const poll = setInterval(tick, REFRESH_MS);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(poll); clearInterval(clock); document.removeEventListener('visibilitychange', tick); };
  }, [load]);

  if (needLogin) return <Login onDone={load} />;

  async function signOut() {
    await call('/logout', { method: 'POST' }).catch(() => {});
    setStatus(null);
    setNeedLogin(true);
  }

  const s = status;
  const w = s?.worker;
  const scanAge = w?.lastScanOkAt ? now - new Date(w.lastScanOkAt).getTime() : Infinity;
  const nextScan = w?.lastScanOkAt ? new Date(w.lastScanOkAt).getTime() + SCAN_EVERY_MS - now : null;
  const stale = loadedAt && now - loadedAt > REFRESH_MS * 3;
  const records = s ? Object.values(s.collections).reduce((a, n) => a + n, 0) : 0;

  return (
    <div className="mon">
      <header className="mon-top">
        <div className="mon-top-inner">
          <div className="mon-brand">
            <span className="mon-brand-mark"><Icon name="activity" size={18} /></span>
            <div><strong>APH Patient Portal</strong><span>Monitor</span></div>
          </div>
          <div className="mon-top-actions">
            {s && (
              <span className={`mon-live ${stale || error ? 'is-stale' : ''}`} title={`Updates every ${REFRESH_MS / 1000} s`}>
                <span className="mon-live-dot" />{stale || error ? 'Not updating' : 'Live'} · {ago(loadedAt, now)}
              </span>
            )}
            <button type="button" className="btn btn-secondary btn-sm" onClick={load}><Icon name="refresh" size={16} />Refresh</button>
            {s && <button type="button" className="btn btn-secondary btn-sm" onClick={signOut}><Icon name="logout" size={16} />Sign out</button>}
          </div>
        </div>
      </header>

      <main className="mon-main">
        {error && <p className="mon-msg mon-msg-bad mon-card" role="alert"><Icon name="alert" size={18} />{error.message}</p>}
        {!s && !error && <div className="state" role="status"><span className="spinner" aria-hidden="true" /><span>Loading…</span></div>}
        {s && (
          <>
            <Banner s={s} now={now} />
            <div className="mon-tiles">
              <Tile icon="clock" label="Last sync with HIS"
                value={ago(w?.lastScanOkAt, now)}
                sub={`${w?.lastScanOkAt ? `at ${time(w.lastScanOkAt)}` : 'no scan yet'}${w?.paused ? ' · paused' : ''}`}
                tone={w?.paused ? 'wait' : scanAge > STALE_MS ? 'bad' : 'good'} />
              <Tile icon="refresh" label="Next scan"
                value={!s.his.connected ? 'Paused' : nextScan == null ? '—' : nextScan > 0 ? `in ${span(nextScan)}` : 'due now'}
                sub="every 10 minutes" />
              <Tile icon="inbox" label="Waiting to re-copy" value={num(s.queue.waiting)}
                sub={s.queue.signin ? `${s.queue.signin} from sign-in first` : 'patients changed in HIS'}
                tone={s.queue.waiting >= 3000 ? 'wait' : 'neutral'} />
              <Tile icon="folder" label="Copy size" value={gb(s.storage.storageBytes + s.storage.indexBytes)}
                sub={`${compact(records)} records`} />
            </div>
            <div className="mon-grid">
              <div className="mon-col">
                <HisCard s={s} now={now} reload={load} />
                <SyncCard s={s} now={now} />
              </div>
              <div className="mon-col">
                <CopyCard s={s} />
                <RecordsCard s={s} />
              </div>
            </div>
            <footer className="mon-foot">Portal started {dateTime(s.api.startedAt)} · times in India Standard Time · no patient data is shown on this page</footer>
          </>
        )}
      </main>
    </div>
  );
}
