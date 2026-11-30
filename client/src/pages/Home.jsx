import { Link } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { useApi } from '../useApi.js';
import { Section, StatusBadge, VisitType } from '../components/ui.jsx';
import { BookLink } from '../components/Layout.jsx';
import HealthCheckupHero from '../components/HealthCheckup.jsx';
import WhatsNew from '../components/WhatsNew.jsx';
import { AdmissionCard } from '../components/StayInfo.jsx';
import { Icon } from '../components/icons.jsx';
import { useLang } from '../i18n.jsx';
import { HOSPITAL } from '../config.js';
import { displayName, fmtDate, fmtDateTime, fmtMoney, greeting } from '../format.js';

const SECTION_NAMES = { visits: 'visits', lab: 'lab tests', radiology: 'scans', bills: 'bills' };

function Stat({ to, value, label, icon, tone, unavailable, loading }) {
  const { t } = useLang();
  let shown = value ?? 0;
  if (unavailable) shown = '—';
  if (loading) shown = <span className="stat-loading" role="status" aria-label="Loading" />;
  return (
    <Link to={to} className="stat">
      <span className={`stat-icon tone-${tone}`}><Icon name={icon} size={20} /></span>
      <span className="stat-body">
        <span className="stat-value">{shown}</span>
        <span className="stat-label">{t(label)}</span>
      </span>
      <Icon name="chevronRight" size={18} className="stat-arrow" />
    </Link>
  );
}

function CardHead({ title, to, linkLabel }) {
  const { t } = useLang();
  return (
    <div className="card-head">
      <h2>{t(title)}</h2>
      {to && (
        <Link to={to} className="card-link">
          {t(linkLabel)}
          <Icon name="chevronRight" size={16} />
        </Link>
      )}
    </div>
  );
}

// Lab tests and scans from the last 30 days whose report is not final yet. Shown only when there are some.
function AwaitingCard({ scans, lab, labDown }) {
  const { t } = useLang();
  const items = [...(lab.data?.awaiting || []), ...scans]
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  if (lab.loading || (!items.length && !labDown)) return null;
  return (
    <section className="card">
      <CardHead title="Reports awaiting completion" to="/reports" linkLabel="All reports" />
      {items.length ? (
        <>
          <ul className="plain rows">
            {items.slice(0, 6).map((r, i) => (
              <li key={i} className="report-row awaiting-row">
                <span className={`mini-icon tone-${r.kind === 'lab' ? 'wait' : 'info'}`}>
                  <Icon name={r.kind === 'lab' ? 'flask' : 'scan'} size={16} />
                </span>
                <span className="report-name">
                  {r.name}
                  <span className="muted small block">{r.kind === 'lab' ? 'Ordered' : 'Scanned'} {fmtDate(r.date)}</span>
                </span>
                <StatusBadge status={r.status} />
              </li>
            ))}
          </ul>
          {items.length > 6 && <p className="muted small">{items.length - 6} more on the Reports page.</p>}
        </>
      ) : (
        <p className="muted">Lab tests are unavailable right now.</p>
      )}
    </section>
  );
}

export default function Home() {
  const { user } = useAuth();
  const { t } = useLang();
  const q = useApi('/me/dashboard');
  // Loaded separately: a long lab history can take a few seconds the first time.
  const lab = useApi('/me/lab-summary');

  return (
    <>
      {/* Outside the dashboard section so booking still works when the HIS is down. */}
      <section className="hero">
        <div className="hero-text">
          <p className="hero-eyebrow">{t(greeting())}</p>
          <h1>{displayName(user?.name)}</h1>
          <p className="hero-sub">
            <span className="chip">UHID {user?.uhid}</span>
            Your records from Adhiparasakthi Hospitals, in one place.
          </p>
        </div>
        <div className="hero-actions">
          <BookLink className="btn btn-primary">
            <Icon name="calendarPlus" size={18} />
            {t('Book an appointment')}
          </BookLink>
          <Link to="/reports" className="btn btn-secondary">
            <Icon name="file" size={18} />
            {t('View reports')}
          </Link>
        </div>
      </section>

      <AdmissionCard />
      <WhatsNew />
      <HealthCheckupHero compact />
      <Link to="/ai-insights" className="ai-home-card">
        <span className="ai-home-icon"><Icon name="sparkles" size={22} /></span>
        <span className="ai-home-text">
          <strong>{t('AI Health Insights')}</strong>
          <span className="muted small block">{t('Your reports explained in simple words, with a health checkup suggestion')}</span>
        </span>
        <Icon name="chevronRight" size={18} className="stat-arrow" />
      </Link>

      <Section q={q} isEmpty={() => false}>
        {(d) => {
          const down = new Set(d.unavailable);
          if (lab.error) down.add('lab');
          const labLoading = lab.loading;
          const recent = [...d.recentReports, ...(lab.data?.recentReports || [])]
            .sort((a, b) => String(b.date).localeCompare(String(a.date)))
            .slice(0, 4);
          return (
            <>
              {down.size > 0 && (
                <div className="notice notice-info" role="status">
                  <Icon name="info" size={18} />
                  <span>
                    Some information is temporarily unavailable ({[...down].map((s) => SECTION_NAMES[s] || s).join(', ')}).
                    Please try again later.
                  </span>
                </div>
              )}

              <div className="stats">
                <Stat to="/reports" icon="check" tone="ok" value={lab.data?.labReady} label="Lab tests ready" unavailable={down.has('lab')} loading={labLoading} />
                <Stat to="/reports" icon="clock" tone="wait" value={lab.data?.labPending} label="Lab tests in progress" unavailable={down.has('lab')} loading={labLoading} />
                <Stat to="/reports" icon="scan" tone="info" value={d.radiologyReady} label="Scans reported" unavailable={down.has('radiology')} />
                <Stat to="/visits" icon="calendar" tone="brand" value={d.visitCount} label="Hospital visits" unavailable={down.has('visits')} />
              </div>

              <div className="grid-2">
                <section className="card">
                  <CardHead title="Last visit" to="/visits" linkLabel="All visits" />
                  {d.lastVisit ? (
                    <div className="summary-row">
                      <VisitType type={d.lastVisit.type} />
                      <div>
                        <strong>{d.lastVisit.department || 'Visit'}</strong>
                        <span className="muted block">Dr. {d.lastVisit.doctor || '—'}</span>
                        <span className="muted small block">{fmtDateTime(d.lastVisit.date)}</span>
                      </div>
                    </div>
                  ) : (
                    <p className="muted">{down.has('visits') ? 'Unavailable right now.' : 'No visits found.'}</p>
                  )}
                </section>

                <section className="card">
                  <CardHead title="Latest bill" to="/bills" linkLabel="All bills" />
                  {d.lastBill ? (
                    <div className="summary-row">
                      <VisitType type={d.lastBill.type} />
                      <div>
                        <strong className="amount">{fmtMoney(d.lastBill.netAmount ?? d.lastBill.total)}</strong>
                        <span className="muted block">Bill {d.lastBill.billNo}</span>
                        <span className="muted small block">{fmtDate(d.lastBill.date)}</span>
                      </div>
                    </div>
                  ) : (
                    <p className="muted">{down.has('bills') ? 'Unavailable right now.' : 'No bills found.'}</p>
                  )}
                </section>

                <section className="card">
                  <CardHead title="Recent reports" to="/reports" linkLabel="All reports" />
                  {recent.length ? (
                    <ul className="plain rows">
                      {recent.map((r, i) => (
                        <li key={i} className="report-row">
                          <span className={`mini-icon tone-${r.kind === 'lab' ? 'ok' : 'info'}`}>
                            <Icon name={r.kind === 'lab' ? 'flask' : 'scan'} size={16} />
                          </span>
                          <span className="report-name">{r.name}</span>
                          <span className="muted small nowrap">{fmtDate(r.date)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    !labLoading && (
                      <p className="muted">
                        {down.has('lab') && down.has('radiology') ? 'Unavailable right now.' : 'No completed reports yet.'}
                      </p>
                    )
                  )}
                  {labLoading && <p className="muted small loading-line">Loading lab reports…</p>}
                </section>

                <AwaitingCard scans={d.scansAwaiting || []} lab={lab} labDown={down.has('lab')} />

                <section className="card card-help">
                  <CardHead title="Need help?" />
                  <p className="muted">
                    For questions about your reports or bills, please contact the hospital help desk.
                  </p>
                  <div className="help-contacts">
                    <a href={`tel:${HOSPITAL.tollFree.tel}`} className="help-contact">
                      <Icon name="phone" size={18} />
                      <span><span className="muted small block">Toll free</span><strong>{HOSPITAL.tollFree.label}</strong></span>
                    </a>
                    <a href={`mailto:${HOSPITAL.email}`} className="help-contact">
                      <Icon name="mail" size={18} />
                      <span><span className="muted small block">Email</span><strong>{HOSPITAL.email}</strong></span>
                    </a>
                  </div>
                  <a href={`tel:${HOSPITAL.emergency.tel}`} className="emergency-note emergency-call">
                    <Icon name="alert" size={18} />
                    <span>
                      Medical emergency? Call <strong>{HOSPITAL.emergency.label}</strong> or go to the Emergency
                      department immediately.
                    </span>
                  </a>
                  <Link to="/feedback" className="feedback-link">
                    <Icon name="message" size={18} />
                    <span>
                      <strong>Share your feedback</strong>
                      <span className="muted small block">Tell us about your visit or stay</span>
                    </span>
                    <Icon name="chevronRight" size={16} className="side-external-arrow" />
                  </Link>
                </section>
              </div>
            </>
          );
        }}
      </Section>
    </>
  );
}
