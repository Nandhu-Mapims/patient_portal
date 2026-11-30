import { Link } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { useApi } from '../useApi.js';
import { Icon } from './icons.jsx';
import { fmtDateTime } from '../format.js';

const ITEMS = [
  { key: 'lab', one: 'lab result', many: 'lab results', to: '/reports', icon: 'flask' },
  { key: 'scans', one: 'scan report', many: 'scan reports', to: '/reports', icon: 'scan' },
  { key: 'visits', one: 'visit', many: 'visits', to: '/visits', icon: 'calendar' },
  { key: 'bills', one: 'bill', many: 'bills', to: '/bills', icon: 'receipt' },
];

// Home-page summary of what arrived since the previous sign-in. Nothing on a first sign-in.
export default function WhatsNew() {
  const { user } = useAuth();
  const q = useApi(user?.since ? '/me/whats-new' : null);
  if (!user?.since || q.loading || q.error || !q.data?.since) return null;
  const found = ITEMS.filter((i) => Number(q.data[i.key]) > 0);
  const when = fmtDateTime(user.since);
  if (found.length === 0) {
    return (
      <p className="whats-new-none">
        <Icon name="check" size={16} />
        Nothing new since you last signed in ({when}).
      </p>
    );
  }
  return (
    <section className="whats-new" aria-label="New since your last visit">
      <div className="whats-new-head">
        <span className="whats-new-dot" aria-hidden="true" />
        <strong>New since your last visit</strong>
        <span className="muted small">{when}</span>
      </div>
      <ul className="plain whats-new-list">
        {found.map((i) => {
          const n = Number(q.data[i.key]);
          return (
            <li key={i.key}>
              <Link to={i.to} className="whats-new-item">
                <Icon name={i.icon} size={16} />
                <span><strong>{n}</strong> new {n === 1 ? i.one : i.many}</span>
                <Icon name="chevronRight" size={14} />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
