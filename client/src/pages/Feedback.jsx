import { ExternalLink } from '../components/Layout.jsx';
import { Icon } from '../components/icons.jsx';
import { FEEDBACK_URL } from '../config.js';
import Footer from '../components/Footer.jsx';

// Same choices as the MAPIMS Patient Feedback System. Each opens its form in a new tab;
// nothing about the patient is passed to it.
const OPTIONS = [
  { icon: 'bot', title: 'AI Voice Guide', sub: 'Tamil Q&A', href: `${FEEDBACK_URL}/bot` },
  { icon: 'waveform', title: 'Voice feedback', sub: 'Speak freely', href: `${FEEDBACK_URL}/give?mode=voice` },
  { icon: 'keyboard', title: 'Rate & share', sub: 'Stars + comments', href: `${FEEDBACK_URL}/give` },
];

export default function Feedback() {
  return (
    <>
    <section className="fb-card" aria-labelledby="fb-title">
      <span className="fb-heart" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="64" height="64">
          <path
            fill="#fff"
            d="M12 21.35 10.55 20C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54z"
          />
        </svg>
      </span>

      <h1 id="fb-title" className="fb-title">
        Thank you for visiting
        <span className="fb-hospital">MAPIMS Hospital</span>
      </h1>
      <p className="fb-sub">Your feedback helps us improve care</p>

      <p className="fb-question">How would you like to share feedback?</p>
      <div className="fb-options">
        {OPTIONS.map((o) => (
          <ExternalLink key={o.title} href={o.href} className="fb-option">
            <span className="fb-option-icon"><Icon name={o.icon} size={28} /></span>
            <strong>{o.title}</strong>
            <span className="fb-option-sub">{o.sub}</span>
          </ExternalLink>
        ))}
      </div>

      <p className="hint fb-note">
        <Icon name="info" size={16} />
        Feedback opens on the MAPIMS Patient Feedback System in a new tab. Your portal records are not shared with it.
      </p>
    </section>
    {/* Hospital contact details are shown on this page only. */}
    <Footer />
    </>
  );
}
