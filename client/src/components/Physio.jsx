// Physiotherapy sessions (OP and IP), one card per session. The card shows what the session was for
// (the physiotherapist's assessment) and the treatment given; a completed session opens to the
// physiotherapist's notes, with common medical terms explained in plain language.
import { useApi } from '../useApi.js';
import { useAuth } from '../auth.jsx';
import { Icon } from './icons.jsx';
import { DateBlock, NewBadge, Section, StatusBadge } from './ui.jsx';
import { fmtDate, fmtTime, readable } from '../format.js';
import { useListFilter, FilterBar, ShowMore, NoMatches } from './Filters.jsx';

const sessionDate = (s) => s.date;
const sessionText = (s) => [
  ...s.services, s.physioType, s.requested, s.status, s.doctor && `Dr. ${drName(s.doctor)}`,
  ...s.notes.map((n) => n.value), ...s.treatments, ...s.conditionHelp.map((c) => c.meaning),
];

// Each note gets a patient-facing heading and an icon.
const NOTE = {
  Complaint: { title: 'What you told us', icon: 'message' },
  Findings: { title: 'What the physiotherapist found', icon: 'search' },
  Assessment: { title: 'Assessment', icon: 'stethoscope' },
  Treatment: { title: 'Treatment', icon: 'activity' },
  'Treatment given': { title: 'Treatment given', icon: 'activity' },
};

// Some doctor names in the HIS already start with "Dr".
const drName = (d) => String(d || '').replace(/^dr(\.\s*|\s+)/i, '').trim();

const noteOf = (s, label) => s.notes.find((n) => n.label === label)?.value || '';

function TreatmentChips({ s, raw }) {
  // Spelled-out treatments when known, else the therapist's own words.
  const items = s.treatments.length ? s.treatments : raw ? [readable(raw)] : [];
  if (!items.length) return null;
  return (
    <span className="physio-chips">
      {items.map((t) => <span key={t} className="chip physio-chip">{t}</span>)}
    </span>
  );
}

function Notes({ s }) {
  return (
    <div className="physio-notes">
      <ol className="plain physio-steps">
        {s.notes.map((n) => {
          const meta = NOTE[n.label] || { title: n.label, icon: 'file' };
          const isTreatment = n.label.startsWith('Treatment');
          return (
            <li key={n.label} className="physio-step">
              <span className="physio-step-icon" aria-hidden="true"><Icon name={meta.icon} size={15} /></span>
              <div className="physio-step-main">
                <span className="physio-step-title">{meta.title}</span>
                {isTreatment && s.treatments.length ? (
                  <>
                    <TreatmentChips s={s} />
                    <span className="muted small block">Written as “{n.value}”</span>
                  </>
                ) : (
                  <p className="physio-step-text">{readable(n.value)}</p>
                )}
                {n.label === 'Assessment' && s.conditionHelp.length > 0 && (
                  <div className="physio-explain">
                    <span className="physio-explain-title"><Icon name="info" size={14} /> What this means</span>
                    <ul className="plain">
                      {s.conditionHelp.map((c) => (
                        <li key={c.term}><strong>{c.term}</strong>: {c.meaning}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      <p className="muted small physio-foot">
        {s.completedDate && <>Notes entered by the physiotherapist on {fmtDate(s.completedDate)}. </>}
        Ask your physiotherapist or doctor if anything is unclear.
      </p>
    </div>
  );
}

function Session({ s, since }) {
  const service = s.services.join(', ') || readable(s.physioType) || 'Physiotherapy session';
  const assessment = noteOf(s, 'Assessment');
  const title = assessment ? readable(assessment) : service;
  const ipNo = s.ipNo && (/^IP/i.test(s.ipNo) ? s.ipNo : `IP ${s.ipNo}`);
  const meta = [
    fmtTime(s.date),
    s.type === 'IP' ? (ipNo ? `Hospital stay · ${ipNo}` : 'Hospital stay') : 'Outpatient',
    assessment && service,
    s.type === 'IP' && s.physioType && readable(s.physioType) !== service && readable(s.physioType),
  ].filter(Boolean);
  const rawTreatment = noteOf(s, 'Treatment') || noteOf(s, 'Treatment given') || (s.final ? '' : s.requested);

  return (
    <li className={`item item-stack physio-card ${s.status === 'Cancelled' ? 'physio-cancelled' : ''}`}>
      <div className="item-row">
        <DateBlock value={s.date} />
        <div className="item-main">
          <div className="item-title">
            {title}
            {s.final && <NewBadge date={s.completedDate || s.date} since={since} />}
            <span className="physio-status-inline"><StatusBadge status={s.status} /></span>
          </div>
          {s.doctor && (
            <div className="item-sub physio-doctor">
              <Icon name="stethoscope" size={15} />
              <span>Advised by Dr. {drName(s.doctor)}</span>
            </div>
          )}
          <div className="meta">{meta.map((m) => <span key={m}>{m}</span>)}</div>
          <TreatmentChips s={s} raw={rawTreatment} />
        </div>
        <span className="physio-status-side"><StatusBadge status={s.status} /></span>
      </div>
      {s.notes.length > 0 && (
        <details className="physio-details">
          <summary className="physio-toggle">
            <span className="when-closed">Show physiotherapist's notes</span>
            <span className="when-open">Hide notes</span>
            <Icon name="chevronDown" size={16} />
          </summary>
          <Notes s={s} />
        </details>
      )}
    </li>
  );
}

function SessionList({ list }) {
  const since = useAuth().user?.since;
  const f = useListFilter(list, { dateOf: sessionDate, textOf: sessionText, pageSize: 20 });
  const shown = f.filtered.slice(0, f.limit);
  return (
    <>
      <FilterBar bar={f.bar} placeholder="Search condition, treatment or doctor" shown={f.filtered.length} total={list.length} unit="sessions" />
      {f.filtered.length === 0 ? <NoMatches onClear={f.bar.reset} /> : (
        <ul className="list">
          {shown.map((s) => <Session key={s.id} s={s} since={since} />)}
        </ul>
      )}
      <ShowMore shown={shown.length} total={f.filtered.length} onMore={f.showMore} unit="more sessions" />
    </>
  );
}

export default function Physio() {
  const q = useApi('/me/physio');
  return (
    <div>
      <p className="hint">
        <Icon name="info" size={16} />
        The physiotherapist's notes appear once a session is marked completed. For outpatient sessions this can take
        a few days after your visit.
      </p>
      <Section q={q} empty="No physiotherapy sessions found." emptyIcon="activity">
        {(list) => <SessionList list={list} />}
      </Section>
    </div>
  );
}
