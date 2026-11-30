import { Link } from 'react-router-dom';
import { PageHeader } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { useLang } from '../i18n.jsx';
import { useApi } from '../useApi.js';
import { useAuth } from '../auth.jsx';
import { fmtDate } from '../format.js';
import { Entry } from './Timeline.jsx';

// "My Records" groups the record pages (plan section 3 navigation). Each keeps its own address.
// The patient's own counts come from the health timeline (one request, the lists the pages already load).
export const RECORD_PAGES = [
  {
    to: '/timeline', icon: 'clock', tone: 'wait', title: 'Health timeline',
    text: 'Everything in one list, newest first',
    kinds: ['op', 'stay', 'lab', 'scan', 'medicine', 'surgery', 'physio'],
  },
  {
    to: '/visits', icon: 'calendar', tone: 'brand', title: 'Visits',
    text: 'Outpatient visits, hospital stays and surgeries',
    kinds: ['op', 'stay', 'surgery'],
  },
  {
    to: '/reports', icon: 'file', tone: 'info', title: 'Reports',
    text: 'Lab tests, scans, physiotherapy and discharge documents',
    kinds: ['lab', 'scan', 'physio'],
  },
  {
    to: '/medicines', icon: 'pill', tone: 'ok', title: 'Medicines',
    text: 'Prescriptions and medicines given by the hospital pharmacy',
    kinds: ['medicine'],
  },
];

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// What each kind counts as on a card. A lab event is one order; it counts each test in it.
const COUNTS = {
  op: (n) => plural(n, 'visit'),
  stay: (n) => plural(n, 'hospital stay'),
  surgery: (n) => plural(n, 'surgery', 'surgeries'),
  lab: (n) => plural(n, 'lab test'),
  scan: (n) => plural(n, 'scan'),
  physio: (n) => plural(n, 'physiotherapy session'),
  medicine: (n) => plural(n, 'prescription'),
};
const size = (e) => (e.kind === 'lab' ? Math.max(1, e.detail?.length || 0) : 1);

function summarise(events, kinds) {
  const mine = events.filter((e) => kinds.includes(e.kind));
  const per = {};
  for (const e of mine) per[e.kind] = (per[e.kind] || 0) + size(e);
  return { total: mine.length, last: mine[0]?.date, parts: kinds.filter((k) => per[k]).map((k) => COUNTS[k](per[k])) };
}

export default function Records() {
  const q = useApi('/me/timeline');
  const events = q.data?.events;
  return (
    <>
      <PageHeader title="My Records" subtitle="Your visits, reports and medicines from the hospital" />
      <div className="hub-grid">
        {RECORD_PAGES.map((r) => (
          <HubCard key={r.to} page={r} summary={events && summarise(events, r.kinds)} loading={q.loading} />
        ))}
      </div>
      {events?.length > 0 && <Latest events={events} />}
    </>
  );
}

function HubCard({ page: r, summary, loading }) {
  const { t } = useLang();
  const isTimeline = r.to === '/timeline';
  return (
    <Link to={r.to} className={`card hub-card hub-${r.tone}`}>
      <span className="hub-top">
        <span className={`stat-icon tone-${r.tone}`}><Icon name={r.icon} size={22} /></span>
        <Icon name="chevronRight" size={18} className="stat-arrow" />
      </span>
      <span className="hub-text">
        <strong>{t(r.title)}</strong>
        <span className="muted small">{r.text}</span>
      </span>
      <span className="hub-facts" aria-live="polite">
        {loading && <span className="hub-skeleton" aria-label="Loading" />}
        {summary && summary.total === 0 && <span className="muted small">No records yet</span>}
        {summary && summary.total > 0 && (
          <>
            <span className="hub-count">
              {isTimeline ? plural(summary.total, 'entry', 'entries') : summary.parts.join(' · ')}
            </span>
            {summary.last && <span className="hub-last">Latest {fmtDate(summary.last)}</span>}
          </>
        )}
      </span>
    </Link>
  );
}

function Latest({ events }) {
  const { t } = useLang();
  const since = useAuth().user?.since;
  return (
    <section className="hub-latest" aria-labelledby="hub-latest-title">
      <div className="card-head">
        <h2 id="hub-latest-title">{t('Latest from your records')}</h2>
        <Link to="/timeline" className="card-link">
          {t('Full timeline')}
          <Icon name="chevronRight" size={16} />
        </Link>
      </div>
      <ol className="tl-list">
        {events.slice(0, 5).map((e) => <Entry key={e.id} e={e} since={since} />)}
      </ol>
    </section>
  );
}
