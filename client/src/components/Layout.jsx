import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { APPOINTMENT_URL, HEALTH_CHECKUP_URL, HOSPITAL } from '../config.js';
import { displayName, todayLong } from '../format.js';
import { Avatar } from './Avatar.jsx';
import { Icon } from './icons.jsx';
import PrivacyGuard from './PrivacyGuard.jsx';
import RecordsNote from './RecordsNote.jsx';
import { LangToggle, useLang } from '../i18n.jsx';
import { TextSizeControl } from '../textSize.jsx';

// Main sections: Home, Appointments, My Records, AI Health Insights, Payments, More.
// A section stays highlighted on the pages it groups (My Records: visits, reports, medicines).
// The phone bottom bar keeps five: Appointments and Insurance are under More there (booking also has
// the Book button in the top bar).
const NAV = [
  { to: '/', label: 'Home', icon: 'home', match: ['/'] },
  { to: '/appointments', label: 'Appointments', icon: 'calendarPlus', match: ['/appointments'], desktopOnly: true },
  { to: '/records', label: 'My Records', icon: 'folder', match: ['/records', '/timeline', '/visits', '/reports', '/medicines'] },
  { to: '/ai-insights', label: 'AI Health Insights', short: 'AI Insights', icon: 'sparkles', match: ['/ai-insights'] },
  { to: '/bills', label: 'Payments', taKey: 'menu:Payments', icon: 'receipt', match: ['/bills'] },
  { to: '/insurance', label: 'Insurance', icon: 'shield', match: ['/insurance'], desktopOnly: true },
  { to: '/more', label: 'More', icon: 'more', match: ['/more', '/profile', '/health-checkup', '/feedback', '/privacy', '/insurance', '/appointments'], phoneOnly: true },
];
const RECORDS = [
  { to: '/timeline', label: 'Timeline' },
  { to: '/visits', label: 'Visits' },
  { to: '/reports', label: 'Reports' },
  { to: '/medicines', label: 'Medicines' },
];

const isUnder = (path, match) => match.some((m) => (m === '/' ? path === '/' : path === m || path.startsWith(`${m}/`)));
const navClass = ({ isActive }) => (isActive ? 'active' : undefined);

// Hospital sites outside the portal. A new tab keeps the portal open; noreferrer sends them nothing
// about the patient.
export function ExternalLink({ href, className, children }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

export function BookLink(props) {
  return <ExternalLink href={APPOINTMENT_URL} {...props} />;
}

export function CheckupLink(props) {
  return <ExternalLink href={HEALTH_CHECKUP_URL} {...props} />;
}

// Shown when staff opened this portal from the admin page: read-only, and whose view it is.
function AdminViewBanner({ user, onClose }) {
  async function close() {
    await onClose();
    window.close(); // the tab was opened by the admin page; if the browser keeps it open, the sign-in page shows
  }
  return (
    <div className="admin-view-bar" role="status">
      <Icon name="shield" size={18} />
      <span><strong>Admin view, read-only</strong> · {displayName(user.name)} (UHID {user.uhid}) · opened by staff <strong>{user.adminView}</strong> · logged</span>
      <button type="button" className="btn btn-sm" onClick={close}>Close view</button>
    </div>
  );
}

export default function Layout() {
  const { user, logout } = useAuth();
  const { lang, t } = useLang();
  const { pathname } = useLocation();
  const name = displayName(user?.name);

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <img src="/aph-logo.png" alt="Adhiparasakthi Hospitals" width="150" height="56" />
          <span className="portal-tag">{t('Patient Portal')}</span>
        </div>

        <nav className="side-nav" aria-label="Main">
          <span className="side-section">{t('My health')}</span>
          {NAV.filter((n) => !n.phoneOnly).map((n) => (
            <div key={n.to}>
              <NavLink to={n.to} end className={() => (isUnder(pathname, n.match) ? 'active' : undefined)}>
                <Icon name={n.icon} />
                <span>{t(n.label, n.taKey)}</span>
              </NavLink>
              {n.to === '/records' && (
                <div className="side-sub">
                  {RECORDS.map((r) => (
                    <NavLink key={r.to} to={r.to} className={navClass}>{t(r.label)}</NavLink>
                  ))}
                </div>
              )}
            </div>
          ))}

          <span className="side-section">{t('Services')}</span>
          <NavLink to="/health-checkup" className={navClass}>
            <Icon name="heart" />
            <span>{t('Health checkup')}</span>
          </NavLink>
          <NavLink to="/feedback" className={navClass}>
            <Icon name="message" />
            <span>{t('Give feedback')}</span>
          </NavLink>

          <span className="side-section">{t('Account')}</span>
          <NavLink to="/profile" className={navClass}>
            <Icon name="user" />
            <span>{t('My details')}</span>
          </NavLink>
        </nav>

        <div className="sidebar-foot">
          <BookLink className="btn btn-primary btn-block side-book">
            <Icon name="calendarPlus" size={18} />
            {t('Book appointment')}
          </BookLink>
          <a href={`tel:${HOSPITAL.emergency.tel}`} className="side-emergency">
            <span className="side-emergency-icon"><Icon name="phone" size={16} /></span>
            <span>
              <span className="side-emergency-label">{t('Emergency call')}</span>
              <strong>{HOSPITAL.emergency.label}</strong>
            </span>
          </a>
          <button type="button" className="side-signout" onClick={logout}>
            <Icon name="logout" size={18} />
            <span>{t('Sign out')}</span>
          </button>
        </div>
      </aside>

      <div className="shell">
        <header className="topbar">
          <img className="topbar-logo" src="/aph-logo.png" alt="Adhiparasakthi Hospitals" width="92" height="34" />
          <span className="topbar-date">{todayLong(lang)}</span>
          <div className="topbar-actions">
            {/* Phones: under More (no room in the top bar) */}
            <TextSizeControl className="topbar-text-size" />
            <LangToggle />
            <BookLink className="btn btn-primary btn-sm topbar-book">
              <Icon name="calendarPlus" size={16} />
              <span className="topbar-book-label">{t('Book')}</span>
            </BookLink>
            <NavLink to="/profile" className="user-chip" aria-label={`My details: ${name}`}>
              <Avatar name={user?.name} uhid={user?.uhid} />
              <span className="user-text">
                <span className="user-name">{name}</span>
                <span className="user-uhid">UHID {user?.uhid}</span>
              </span>
            </NavLink>
          </div>
        </header>

        {user?.adminView && <AdminViewBanner user={user} onClose={logout} />}
        <PrivacyGuard />
        <main className="main">
          <RecordsNote />
          <Outlet />
        </main>
      </div>

      <nav className="bottom-nav" aria-label="Main">
        {NAV.filter((n) => !n.desktopOnly).map((n) => (
          <NavLink key={n.to} to={n.to} end className={() => (isUnder(pathname, n.match) ? 'active' : undefined)}>
            <Icon name={n.icon} size={22} />
            <span>{n.short ? t(n.short) : t(n.label, n.taKey)}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
