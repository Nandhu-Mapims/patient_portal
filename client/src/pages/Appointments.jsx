import { Link } from 'react-router-dom';
import { useApi } from '../useApi.js';
import { DateBlock, PageHeader, Section } from '../components/ui.jsx';
import { BookLink } from '../components/Layout.jsx';
import { Icon } from '../components/icons.jsx';
import { HOSPITAL } from '../config.js';
import { useLang } from '../i18n.jsx';

// Appointments are booked on the hospital website; the HIS keeps no booking records
// (Doc_Appointment has one row), so upcoming bookings cannot be shown yet. Past consultations
// are the patient's OP visits.
function PastConsultations() {
  const q = useApi('/me/visits');
  const { t } = useLang();
  return (
    <section className="card">
      <div className="card-head">
        <h2>{t('Past consultations')}</h2>
        <Link to="/visits" className="card-link">
          {t('All visits')}
          <Icon name="chevronRight" size={16} />
        </Link>
      </div>
      <Section q={q} isEmpty={(v) => !v.some((x) => x.type === 'OP')} empty="No outpatient consultations found." emptyIcon="calendar">
        {(visits) => (
          <ul className="list list-flat">
            {visits.filter((v) => v.type === 'OP').slice(0, 6).map((v) => (
              <li key={v.id} className="item">
                <DateBlock value={v.date} />
                <div className="item-main">
                  <strong>{v.department || 'Consultation'}</strong>
                  <span className="muted block">{v.doctor ? `Dr. ${v.doctor}` : '—'}</span>
                  <span className="muted small block">
                    {[v.visitKind, v.emergency ? 'Emergency' : null, v.visitNo && `Visit ${v.visitNo}`].filter(Boolean).join(' · ')}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </section>
  );
}

export default function Appointments() {
  const { t } = useLang();
  return (
    <>
      <PageHeader title="Appointments" subtitle="Book a consultation and see your past visits to the doctor" />
      <div className="grid-2">
        <section className="card book-card">
          <div className="card-head"><h2>{t('Book an appointment')}</h2></div>
          <p className="muted">
            Choose a department and doctor on the hospital website, or call the help desk to book by phone.
          </p>
          <div className="book-actions">
            <BookLink className="btn btn-primary">
              <Icon name="calendarPlus" size={18} />
              Book on the hospital website
            </BookLink>
            <a href={`tel:${HOSPITAL.tollFree.tel}`} className="btn btn-secondary">
              <Icon name="phone" size={18} />
              Call {HOSPITAL.tollFree.label}
            </a>
          </div>
          <p className="hint">
            <Icon name="info" size={16} />
            Bookings made on the website are not shown in the portal yet. Your visit appears here after you
            see the doctor.
          </p>
        </section>
        <PastConsultations />
      </div>
    </>
  );
}
