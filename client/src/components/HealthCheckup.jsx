import { Link } from 'react-router-dom';
import { CheckupLink } from './Layout.jsx';
import { Icon } from './icons.jsx';

function Pills() {
  return (
    <div className="mh-pills">
      <span className="mh-pill"><Icon name="check" size={14} /> Free</span>
      <span className="mh-pill"><Icon name="check" size={14} /> Trusted by thousands</span>
      <span className="mh-pill"><Icon name="check" size={14} /> 100% confidential</span>
    </div>
  );
}

// Decorative preview of the assessment (illustration only, not patient data).
function PreviewCard() {
  const areas = [
    { icon: 'heart', label: 'Cardiovascular', w: '78%' },
    { icon: 'droplet', label: 'Metabolic', w: '62%' },
    { icon: 'wind', label: 'Respiratory', w: '84%' },
    { icon: 'activity', label: 'Lifestyle', w: '55%' },
  ];
  return (
    <div className="mh-preview" aria-hidden="true">
      <div className="mh-preview-head">
        <span className="mh-preview-icon"><Icon name="sparkles" size={18} /></span>
        <span>
          <strong>AI health profile</strong>
          <span className="mh-preview-sub">Ready in about 60 seconds</span>
        </span>
      </div>
      <svg className="mh-pulse" viewBox="0 0 300 60" preserveAspectRatio="none">
        <path d="M0 34h70l12-22 16 44 14-30 10 8h40l10-18 14 36 12-18h102" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <ul className="mh-areas">
        {areas.map((a) => (
          <li key={a.label}>
            <Icon name={a.icon} size={16} />
            <span className="mh-area-label">{a.label}</span>
            <span className="mh-bar"><span style={{ width: a.w }} /></span>
          </li>
        ))}
      </ul>
      <div className="mh-preview-foot">
        <Icon name="clipboard" size={16} />
        Recommended checkup package
      </div>
    </div>
  );
}

// Red hero in the style of the MAPIMS AI Health Assessment site.
// compact: slim strip for the home page that links to the full module.
export default function HealthCheckupHero({ compact = false }) {
  if (compact) {
    return (
      <section className="mh-strip" aria-label="Master health checkup">
        <span className="mh-strip-icon"><Icon name="heart" size={24} /></span>
        <div className="mh-strip-text">
          <span className="mh-strip-eyebrow">Master health checkup</span>
          <strong>MAPIMS AI Health Assessment · Free in 60 Seconds</strong>
          <span className="mh-strip-desc">Find the right health checkup package for your needs.</span>
        </div>
        <div className="mh-strip-actions">
          <CheckupLink className="mh-cta mh-cta-sm">
            Start assessment
            <Icon name="external" size={15} />
          </CheckupLink>
          <Link to="/health-checkup" className="mh-strip-more">Learn more</Link>
        </div>
      </section>
    );
  }

  return (
    <section className="mh-hero" aria-labelledby="mh-title">
      <div className="mh-hero-grid">
        <div className="mh-hero-text">
          <span className="mh-eyebrow"><Icon name="heart" size={14} /> Master Health Checkup</span>
          <h1 id="mh-title" className="mh-title">MAPIMS AI Health Assessment</h1>
          <p className="mh-tagline">Free in 60 Seconds</p>
          <p className="mh-desc">Advanced AI-Powered Health Assessment for Personalized Care</p>
          <div className="mh-hero-actions">
            <CheckupLink className="mh-cta">
              Start AI Health Assessment
              <Icon name="external" size={16} />
            </CheckupLink>
            <a href="#mh-how" className="mh-ghost">How it works</a>
          </div>
          <Pills />
        </div>
        <PreviewCard />
      </div>
    </section>
  );
}
