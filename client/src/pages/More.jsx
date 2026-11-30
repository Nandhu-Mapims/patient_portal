import { Link } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { PageHeader } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { HOSPITAL } from '../config.js';
import { LangToggle, useLang } from '../i18n.jsx';
import { TextSizeControl } from '../textSize.jsx';

// "More": everything outside the four main sections, mainly for phones where there is no side menu.
const LINKS = [
  { to: '/appointments', icon: 'calendarPlus', title: 'Appointments', text: 'Book a consultation and see your past visits to the doctor' },
  { to: '/insurance', icon: 'shield', title: 'Insurance', text: 'Insurance and government schemes used for your treatment' },
  { to: '/profile', icon: 'user', title: 'My details', text: 'Your registration details at the hospital' },
  { to: '/health-checkup', icon: 'heart', title: 'Health checkup', text: 'AI health assessment and checkup packages' },
  { to: '/feedback', icon: 'message', title: 'Give feedback', text: 'Tell us about your visit or stay' },
  { to: '/privacy', icon: 'shield', title: 'Privacy', text: 'How the portal handles your information' },
];

export default function More() {
  const { logout } = useAuth();
  const { t } = useLang();
  return (
    <>
      <PageHeader title="More" />
      <section className="card more-card">
        <ul className="plain more-list">
          {LINKS.map((l) => (
            <li key={l.to}>
              <Link to={l.to} className="more-link">
                <Icon name={l.icon} />
                <span>
                  <strong>{t(l.title)}</strong>
                  <span className="muted small block">{l.text}</span>
                </span>
                <Icon name="chevronRight" size={16} className="side-external-arrow" />
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section className="card more-card">
        <div className="card-head"><h2>{t('Need help?')}</h2></div>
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
            Medical emergency? Call <strong>{HOSPITAL.emergency.label}</strong> or go to the Emergency department
            immediately.
          </span>
        </a>
      </section>

      <section className="card more-card more-row">
        <span>
          <strong>{t('Language')}</strong>
          <span className="muted small block">Headings in English or Tamil</span>
        </span>
        <LangToggle />
      </section>

      <section className="card more-card more-row">
        <span>
          <strong>{t('Text size')}</strong>
          <span className="muted small block">Make the writing larger and easier to read</span>
        </span>
        <TextSizeControl />
      </section>

      <button type="button" className="btn btn-secondary btn-block more-signout" onClick={logout}>
        <Icon name="logout" size={18} />
        {t('Sign out')}
      </button>
    </>
  );
}
