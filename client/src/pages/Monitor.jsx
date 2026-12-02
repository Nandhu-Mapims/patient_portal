import { useCallback, useEffect, useRef, useState } from 'react';

// /monitor: for IT, not patients. How current the portal's copy of HIS is, and the HIS switch.
// Its own password (MONITOR_PASSWORD on the server); no patient data is ever shown here.

const REFRESH_MS = 15000;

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

const IST = { timeZone: 'Asia/Kolkata' };
function when(d) {
  if (!d) return '—';
  return new Date(d).toLocaleString('en-IN', { ...IST, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
}
function ago(d, now) {
  if (!d) return 'never';
  const s = Math.max(0, Math.round((now - new Date(d).getTime()) / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min ago`;
  return `${Math.floor(s / 86400)} days ago`;
}
const num = (n) => (n == null ? '—' : Number(n).toLocaleString('en-IN'));
const gb = (b) => (b == null ? '—' : `${(b / 1024 ** 3).toFixed(2)} GB`);
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const LABELS = {
  patients: 'Patients', visits: 'Visits', labTests: 'Lab tests', labResults: 'Lab results', bloodGroups: 'Blood groups',
  scanOrders: 'Scan orders', prescriptions: 'Prescriptions', freeMedicines: 'Free medicines', pharmacyBills: 'Pharmacy bills',
  bills: 'Bills', billLines: 'Bill lines', receipts: 'Receipts', insurance: 'Insurance', surgeries: 'Surgeries',
  physio: 'Physiotherapy', stayDetails: 'Stay details', dischargeSummaries: 'Discharge summaries', photos: 'Photos',
  insightRecords: 'AI Insights records',
};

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
    <main className="monitor monitor-login">
      <form className="card" onSubmit={submit}>
        <h1>Portal monitor</h1>
        <p className="muted">For IT staff. Patients sign in at the portal's home page.</p>
        <label htmlFor="mon-pw">Monitor password</label>
        <input id="mon-pw" type="password" autoComplete="current-password" value={password}
          onChange={(e) => setPassword(e.target.value)} required autoFocus />
        {error && <p className="monitor-error" role="alert">{error}</p>}
        <button type="submit" className="btn btn-primary btn-block" disabled={busy || !password}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </main>
  );
}

function Row({ label, children, hint }) {
  return (
    <div className="monitor-row">
      <dt>{label}</dt>
      <dd>{children}{hint && <span className="muted"> · {hint}</span>}</dd>
    </div>
  );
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
      setTest(await call('/his/test', { method: 'POST', body: {} }));
    } catch (err) {
      setTest({ ok: false, message: err.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`card monitor-his ${on ? 'is-on' : 'is-off'}`}>
      <div className="card-head">
        <h2>HIS connection</h2>
        <span className={`badge ${on ? 'badge-ok' : 'badge-danger'}`}>{on ? 'Connected' : 'Disconnected'}</span>
      </div>
      <p className="monitor-his-text">
        {on
          ? 'The portal reads its copy and asks HIS for anything not in it. The sync worker keeps the copy current.'
          : 'No part of the portal queries HIS. Pages show only the copy, and the copy is not being updated.'}
      </p>
      {s.his.changedAt && (
        <p className="muted monitor-small">{on ? 'Connected' : 'Disconnected'} {ago(s.his.changedAt, now)} ({when(s.his.changedAt)})</p>
      )}
      <div className="monitor-actions">
        <button type="button" className={`btn ${on ? 'btn-danger' : 'btn-primary'}`} onClick={toggle} disabled={busy}>
          {on ? 'Disconnect HIS' : 'Connect HIS'}
        </button>
        <button type="button" className="btn btn-secondary" onClick={runTest} disabled={busy || !on}>
          Test HIS
        </button>
      </div>
      {test && (
        <p className={test.ok ? 'monitor-ok' : 'monitor-error'} role="status">
          {test.ok ? `HIS answered in ${test.ms} ms.` : `HIS did not answer${test.ms ? ` (${test.ms} ms)` : ''}: ${test.message}`}
        </p>
      )}
      {error && <p className="monitor-error" role="alert">{error}</p>}
    </section>
  );
}

function SyncCard({ s, now }) {
  const w = s.worker;
  const scanAge = w?.lastScanOkAt ? now - new Date(w.lastScanOkAt).getTime() : Infinity;
  return (
    <section className="card">
      <div className="card-head">
        <h2>Sync with HIS</h2>
        {w?.paused ? <span className="badge badge-wait">Paused</span>
          : s.ok ? <span className="badge badge-ok">Current</span> : <span className="badge badge-danger">Problem</span>}
      </div>
      <dl className="monitor-list">
        <Row label="Last sync with HIS" hint={when(w?.lastScanOkAt)}>
          <strong className={scanAge > 25 * 60000 ? 'monitor-bad' : ''}>{ago(w?.lastScanOkAt, now)}</strong>
        </Row>
        <Row label="Scan took">{w?.lastScanMs != null ? `${(w.lastScanMs / 1000).toFixed(1)} s` : '—'}</Row>
        <Row label="Patients waiting to be re-copied" hint={s.queue.signin ? `${s.queue.signin} from sign-in` : null}>{num(s.queue.waiting)}</Row>
        <Row label="Last re-copy" hint={w?.lastCopyAt ? `${w.lastCopyCount} patients` : null}>{ago(w?.lastCopyAt, now)}</Row>
        <Row label="Failed scans in a row">
          <span className={w?.scanFailures ? 'monitor-bad' : ''}>{w ? w.scanFailures : '—'}</span>
        </Row>
        {w?.lastError && <Row label="Last error"><span className="monitor-mono">{w.lastError}</span></Row>}
        <Row label="Worker last reported" hint={w?.startedAt ? `running since ${when(w.startedAt)}` : null}>{ago(w?.at, now)}</Row>
        <Row label="Weekly full refresh">
          {DAYS[s.refresh.day]} {s.refresh.start}–{s.refresh.end}
          {w?.refreshing && <span className="badge badge-info monitor-inline">Running now</span>}
        </Row>
        <Row label="Last weekly refresh" hint={s.refresh.cycle ? `${s.refresh.done}/${s.refresh.of} modules` : null}>
          {s.refresh.finishedAt ? when(s.refresh.finishedAt) : s.refresh.cycle ? 'in progress' : 'not yet'}
        </Row>
      </dl>
      {s.problems.length > 0 && (
        <ul className="monitor-problems">
          {s.problems.map((p) => <li key={p.code}><strong>{p.code}</strong> {p.text}</li>)}
        </ul>
      )}
    </section>
  );
}

function CopyCard({ s }) {
  const ds = s.dataSource;
  const overrides = Object.entries(ds).filter(([k, v]) => k !== 'default' && v);
  const pending = s.backfills.filter((b) => !b.done);
  return (
    <section className="card">
      <div className="card-head">
        <h2>Portal's copy</h2>
        <span className="badge badge-muted">{gb(s.storage.storageBytes + s.storage.indexBytes)} on disk</span>
      </div>
      <dl className="monitor-list">
        <Row label="Pages read from" hint={overrides.map(([k, v]) => `${k}: ${v}`).join(', ') || null}>
          {{ live: 'HIS only (copy not used)', store: 'Copy only', 'store+live': 'Copy, HIS for anything missing' }[ds.default] || ds.default}
        </Row>
        <Row label="Full copy" hint={pending.length ? `not done: ${pending.map((b) => b.module).join(', ')}` : null}>
          {s.backfills.length === 0 ? 'not started' : pending.length ? `${s.backfills.length - pending.length} of ${s.backfills.length} modules` : `all ${s.backfills.length} modules done`}
        </Row>
        <Row label="Portal started">{when(s.api.startedAt)}</Row>
      </dl>
      <table className="monitor-table">
        <thead><tr><th>Records</th><th>Count</th></tr></thead>
        <tbody>
          {Object.entries(s.collections).map(([k, n]) => (
            <tr key={k}><td>{LABELS[k] || k}</td><td>{num(n)}</td></tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export default function Monitor() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const [needLogin, setNeedLogin] = useState(false);
  const [now, setNow] = useState(Date.now());
  const timer = useRef(null);

  const load = useCallback(async () => {
    try {
      const s = await call('/status');
      setStatus(s);
      setError(null);
      setNeedLogin(false);
      setNow(Date.now());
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
    timer.current = setInterval(tick, REFRESH_MS);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(timer.current); clearInterval(clock); document.removeEventListener('visibilitychange', tick); };
  }, [load]);

  if (needLogin) return <Login onDone={load} />;

  async function signOut() {
    await call('/logout', { method: 'POST' }).catch(() => {});
    setStatus(null);
    setNeedLogin(true);
  }

  return (
    <main className="monitor">
      <header className="monitor-head">
        <div>
          <h1>Portal monitor</h1>
          <p className="muted">Updates every {REFRESH_MS / 1000} s{status ? ` · last update ${ago(status.now, now)}` : ''}</p>
        </div>
        <div className="monitor-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={load}>Refresh</button>
          {status && <button type="button" className="btn btn-secondary btn-sm" onClick={signOut}>Sign out</button>}
        </div>
      </header>
      {error && <p className="monitor-error card" role="alert">{error.message}</p>}
      {!status && !error && <p className="muted">Loading…</p>}
      {status && (
        <>
          <div className={`monitor-banner ${!status.his.connected || status.worker?.paused ? 'is-wait' : status.ok ? 'is-ok' : 'is-bad'}`} role="status">
            {!status.his.connected ? 'HIS is disconnected: the portal is running on its copy alone.'
              : status.ok ? `The copy is current. Last sync with HIS ${ago(status.worker?.lastScanOkAt, now)}.`
                : `Attention: ${status.problems.map((p) => p.text).join(' ')}`}
          </div>
          <div className="monitor-grid">
            <HisCard s={status} now={now} reload={load} />
            <SyncCard s={status} now={now} />
            <CopyCard s={status} />
          </div>
        </>
      )}
    </main>
  );
}
