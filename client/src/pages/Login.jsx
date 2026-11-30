import { useState } from 'react';
import { useAuth } from '../auth.jsx';
import { Icon } from '../components/icons.jsx';
import { HOSPITAL } from '../config.js';

const FEATURES = [
  { icon: 'flask', text: 'Lab and scan reports as soon as they are approved' },
  { icon: 'calendar', text: 'Every outpatient visit and hospital stay' },
  { icon: 'pill', text: 'Medicines prescribed by your doctors' },
  { icon: 'receipt', text: 'Bills and payments' },
];

export default function Login() {
  const { login } = useAuth();
  const [uhid, setUhid] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    const value = uhid.trim();
    if (!/^\d{1,12}$/.test(value)) {
      setError('Enter your UHID using numbers only. It is printed on your hospital card and bills.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await login(value);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <aside className="login-panel">
        <div className="login-panel-inner">
          <span className="login-panel-tag">Patient Portal</span>
          <h2>Your health records, in one place.</h2>
          <ul className="plain login-features">
            {FEATURES.map((f) => (
              <li key={f.icon}>
                <span className="login-feature-icon"><Icon name={f.icon} size={18} /></span>
                {f.text}
              </li>
            ))}
          </ul>
          <p className="login-panel-foot">
            <Icon name="shield" size={16} />
            View-only access to your hospital records.
          </p>
        </div>
      </aside>

      <main className="login-main">
        <div className="login-card">
          <img className="login-logo" src="/aph-logo.png" alt="Adhiparasakthi Hospitals" width="200" height="74" />
          <h1>Sign in</h1>
          <p className="muted">View your visits, reports, medicines and bills.</p>
          <form onSubmit={submit} noValidate>
            <label htmlFor="uhid">UHID (registration number)</label>
            <input
              id="uhid"
              className="input"
              inputMode="numeric"
              autoComplete="off"
              placeholder="e.g. 1234567"
              value={uhid}
              onChange={(e) => setUhid(e.target.value.replace(/\D/g, ''))}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'login-error' : 'uhid-hint'}
              maxLength={12}
              autoFocus
            />
            {error ? (
              <p id="login-error" className="form-error" role="alert">
                {error}
              </p>
            ) : (
              <p id="uhid-hint" className="form-hint">Printed on your hospital card and bills.</p>
            )}
            <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
          <p className="dev-note">
            <Icon name="info" size={16} />
            Development sign-in: UHID only. A secure sign-in will be added before launch.
          </p>
          <p className="emergency">
            <Icon name="alert" size={16} />
            <span>
              In an emergency, do not use this portal. Call{' '}
              <a href={`tel:${HOSPITAL.emergency.tel}`}>{HOSPITAL.emergency.label}</a> or go to the Emergency department.
            </span>
          </p>
          <p className="login-contact">
            Help: <a href={`tel:${HOSPITAL.tollFree.tel}`}>{HOSPITAL.tollFree.label}</a> (toll free) ·{' '}
            <a href={`mailto:${HOSPITAL.email}`}>{HOSPITAL.email}</a>
          </p>
        </div>
      </main>
    </div>
  );
}
