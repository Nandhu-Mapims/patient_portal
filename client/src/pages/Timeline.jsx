import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '../useApi.js';
import { useAuth } from '../auth.jsx';
import { useLang } from '../i18n.jsx';
import { NewBadge, PageHeader, Section, StatusBadge } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { fmtDateTime } from '../format.js';
import { FilterBar, NoMatches, ShowMore, useListFilter } from '../components/Filters.jsx';

// Health timeline: visits, hospital stays, lab tests, scans, medicines, surgeries and physiotherapy in one
// list, newest first, grouped by year. Each entry opens the page with the full record.
export const KINDS = {
  op: { label: 'Visit', filter: 'Visits', icon: 'stethoscope', tone: 'brand' },
  stay: { label: 'Hospital stay', filter: 'Hospital stays', icon: 'bed', tone: 'brand' },
  lab: { label: 'Lab tests', filter: 'Lab tests', icon: 'flask', tone: 'ok' },
  scan: { label: 'Scan', filter: 'Scans & X-rays', icon: 'scan', tone: 'info' },
  medicine: { label: 'Medicines', filter: 'Medicines', icon: 'pill', tone: 'ok' },
  surgery: { label: 'Surgery', filter: 'Surgeries', icon: 'scissors', tone: 'wait' },
  physio: { label: 'Physiotherapy', filter: 'Physiotherapy', icon: 'activity', tone: 'info' },
};
const SOURCE_NAMES = { visits: 'visits', lab: 'lab tests', scans: 'scans', medicines: 'medicines', surgeries: 'surgeries', physio: 'physiotherapy' };
const DETAIL_MAX = 4;

const dateOf = (e) => e.date;
const textOf = (e) => [e.title, ...(e.detail || []), e.by, KINDS[e.kind]?.label, e.status];

export default function Timeline() {
  const q = useApi('/me/timeline');
  return (
    <>
      <PageHeader title="Health timeline" subtitle="Everything from your hospital records in one place, newest first" />
      <Section q={q} isEmpty={(d) => !d?.events?.length} empty="No hospital records found yet." emptyIcon="clock">
        {(data) => <TimelineList data={data} />}
      </Section>
    </>
  );
}

function TimelineList({ data }) {
  const { t } = useLang();
  const since = useAuth().user?.since;
  const [kind, setKind] = useState('all');

  const counts = useMemo(() => {
    const c = {};
    for (const e of data.events) c[e.kind] = (c[e.kind] || 0) + 1;
    return c;
  }, [data.events]);
  const ofKind = useMemo(() => (kind === 'all' ? data.events : data.events.filter((e) => e.kind === kind)), [data.events, kind]);
  const f = useListFilter(ofKind, { dateOf, textOf, pageSize: 40 });

  // Group the shown entries by year (the list is already newest first).
  const years = [];
  for (const e of f.filtered.slice(0, f.limit)) {
    const y = String(e.date).slice(0, 4);
    if (years.at(-1)?.year !== y) years.push({ year: y, items: [] });
    years.at(-1).items.push(e);
  }

  return (
    <>
      {data.unavailable?.length > 0 && (
        <p className="hint hint-warn">
          <Icon name="alert" size={16} />
          Some records could not be loaded just now ({data.unavailable.map((s) => SOURCE_NAMES[s] || s).join(', ')}). Please try again later.
        </p>
      )}

      <div className="tl-kinds" role="group" aria-label="Show">
        <button type="button" className="tl-chip" aria-pressed={kind === 'all'} onClick={() => setKind('all')}>
          All <span className="tl-count">{data.events.length}</span>
        </button>
        {Object.entries(KINDS).filter(([k]) => counts[k]).map(([k, v]) => (
          <button key={k} type="button" className="tl-chip" aria-pressed={kind === k} onClick={() => setKind(k)}>
            <Icon name={v.icon} size={15} />
            {t(v.filter)} <span className="tl-count">{counts[k]}</span>
          </button>
        ))}
      </div>

      <FilterBar bar={f.bar} placeholder="Search tests, departments, medicines, doctors" shown={f.filtered.length} total={ofKind.length} unit="entries" />

      {f.filtered.length === 0 ? (
        <NoMatches onClear={() => { f.bar.reset(); setKind('all'); }} />
      ) : (
        <div className="tl">
          {years.map(({ year, items }) => (
            <section key={year} className="tl-year" aria-label={year}>
              <h2 className="tl-year-label">{year}</h2>
              <ol className="tl-list">
                {items.map((e) => <Entry key={e.id} e={e} since={since} />)}
              </ol>
            </section>
          ))}
          <ShowMore shown={f.limit} total={f.filtered.length} onMore={f.showMore} unit="earlier entries" />
        </div>
      )}
    </>
  );
}

export function Entry({ e, since }) {
  const { t } = useLang();
  const k = KINDS[e.kind] || KINDS.op;
  const detail = e.detail || [];
  const more = detail.length - DETAIL_MAX;
  const partly = /^\d+ of \d+ ready$/.test(e.status || '');
  return (
    <li className={`tl-item tl-${e.kind}`}>
      <span className={`tl-dot tone-${k.tone}`} aria-hidden="true"><Icon name={k.icon} size={16} /></span>
      <Link to={e.to} className="tl-card">
        <span className="tl-top">
          <span className="tl-kind">{t(k.label)}</span>
          <time className="tl-when" dateTime={e.date}>{fmtDateTime(e.date)}</time>
        </span>
        <strong className="tl-title">{e.title}</strong>
        {(detail.length > 0 || e.by) && (
          <span className="tl-detail">
            {[...detail.slice(0, DETAIL_MAX), more > 0 && `+${more} more`, e.by].filter(Boolean).join(' · ')}
          </span>
        )}
        {(e.status || e.ready) && (
          <span className="tl-badges">
            {e.status && (partly ? <span className="badge badge-info">{e.status}</span> : <StatusBadge status={e.status} />)}
            {e.ready && <NewBadge date={e.date} since={since} />}
          </span>
        )}
        <Icon name="chevronRight" size={18} className="tl-arrow" />
      </Link>
    </li>
  );
}
