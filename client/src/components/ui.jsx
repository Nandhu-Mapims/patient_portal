import { useState } from 'react';
import { Icon } from './icons.jsx';
import { fmtDate } from '../format.js';
import { useLang } from '../i18n.jsx';

export function PageHeader({ title, subtitle, children }) {
  const { t } = useLang();
  return (
    <header className="page-header">
      <div>
        <h1>{t(title)}</h1>
        {subtitle && <p>{t(subtitle)}</p>}
      </div>
      {children && <div className="page-header-actions">{children}</div>}
    </header>
  );
}

export function Loading({ label = 'Loading…' }) {
  return (
    <div className="state" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

// Errors are shown as errors, never as "no records".
export function ErrorState({ error, onRetry }) {
  return (
    <div className="state state-error" role="alert">
      <span className="state-icon"><Icon name="alert" size={22} /></span>
      <strong>Could not load this section</strong>
      <span>{error?.message || 'Something went wrong.'}</span>
      {onRetry && (
        <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
          <Icon name="refresh" size={16} />
          Try again
        </button>
      )}
    </div>
  );
}

export function Empty({ children, icon = 'inbox' }) {
  return (
    <div className="state state-empty">
      <span className="state-icon"><Icon name={icon} size={22} /></span>
      <span>{children}</span>
    </div>
  );
}

// Wraps the three states of an API-backed section.
export function Section({ q, empty, emptyIcon, isEmpty, children }) {
  if (q.loading) return <Loading />;
  if (q.error) return <ErrorState error={q.error} onRetry={q.reload} />;
  const emptyNow = isEmpty ? isEmpty(q.data) : Array.isArray(q.data) && q.data.length === 0;
  if (emptyNow) return <Empty icon={emptyIcon}>{empty}</Empty>;
  return children(q.data);
}

const TONES = {
  'Report ready': 'ok',
  'Partly ready': 'info',
  'Provisional report': 'info',
  'Awaiting approval': 'wait',
  'In process': 'wait',
  'Sample pending': 'wait',
  Scheduled: 'wait',
  Pending: 'wait',
  Cancelled: 'muted',
  'In progress': 'wait',
  'Report viewing unavailable': 'muted',
  'Paid by scheme': 'ok',
  'Partly paid by scheme': 'info',
  'Awaiting scheme payment': 'wait',
  Completed: 'ok',
};

// Status always has a text label, never colour alone.
export function StatusBadge({ status }) {
  return <span className={`badge badge-${TONES[status] || 'muted'}`}>{status}</span>;
}

// OP / IP marker.
export function VisitType({ type }) {
  const ip = type === 'IP';
  return (
    <span className={`type type-${ip ? 'ip' : 'op'}`} title={ip ? 'Inpatient' : 'Outpatient'}>
      <Icon name={ip ? 'bed' : 'stethoscope'} size={18} />
      <span>{type}</span>
    </span>
  );
}

// The first tab shown can be picked with ?tab=<id> in the address (links from the health timeline).
export function Tabs({ tabs, initial }) {
  const { t: tr } = useLang();
  const [active, setActive] = useState(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('tab');
    return tabs.some((t) => t.id === fromUrl) ? fromUrl : initial || tabs[0].id;
  });
  const current = tabs.find((t) => t.id === active) || tabs[0];
  return (
    <div>
      <div className="tabs" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={t.id === active}
            className={`tab ${t.id === active ? 'tab-active' : ''}`}
            onClick={() => setActive(t.id)}
          >
            {t.icon && <Icon name={t.icon} size={17} />}
            {tr(t.label)}
          </button>
        ))}
      </div>
      <div role="tabpanel">{current.render()}</div>
    </div>
  );
}

export function Field({ label, value }) {
  return (
    <div className="field">
      <dt>{label}</dt>
      <dd>{value || '—'}</dd>
    </div>
  );
}

// Calendar-style date: day over month and year.
export function DateBlock({ value }) {
  const text = fmtDate(value);
  if (text === '—') return <span className="date-block date-block-empty">—</span>;
  const [day, mon, year] = text.split(' ');
  return (
    <span className="date-block" aria-label={text}>
      <span className="date-day">{day}</span>
      <span className="date-mon">{mon}</span>
      <span className="date-year">{year}</span>
    </span>
  );
}

// "New" marker for anything dated after the patient's previous sign-in (user.since, IST, no zone).
export function isNewSince(date, since) {
  if (!since || !date) return false;
  return String(date).replace(' ', 'T').slice(0, 19) > since;
}

export function NewBadge({ date, since }) {
  return isNewSince(date, since) ? <span className="badge badge-new">New</span> : null;
}
