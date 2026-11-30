import HealthCheckupHero from '../components/HealthCheckup.jsx';
import { BookLink, CheckupLink } from '../components/Layout.jsx';
import { Icon } from '../components/icons.jsx';

// Content follows the MAPIMS AI Health Assessment site (mh.mapims.edu.in).
const STEPS = [
  { title: 'Fill assessment', text: 'Answer simple questions about your health.' },
  { title: 'AI analysis', text: 'The AI analyses your health profile.' },
  { title: 'Get recommendations', text: 'Receive personalised package suggestions.' },
  { title: 'Book & pay', text: 'Choose your package and schedule an appointment.' },
];

const AREAS = [
  { icon: 'heart', title: 'Cardiovascular', text: 'Heart disease, hypertension, stroke risks', tone: 'red' },
  { icon: 'droplet', title: 'Metabolic', text: 'Diabetes, thyroid, cholesterol issues', tone: 'amber' },
  { icon: 'wind', title: 'Respiratory', text: 'Lung conditions, breathing problems', tone: 'blue' },
  { icon: 'activity', title: 'Lifestyle', text: 'Stress, sleep, exercise patterns', tone: 'green' },
];

const BENEFITS = [
  { icon: 'zap', title: '60-second assessment', text: 'Get personalised health recommendations in just one minute.' },
  { icon: 'sparkles', title: 'AI-powered analysis', text: 'Advanced AI analyses your health profile.' },
  { icon: 'stethoscope', title: 'Expert recommendations', text: 'Get the right health checkup package for your needs.' },
  { icon: 'award', title: 'Professional excellence', text: 'Trusted healthcare with advanced technology and expert care.' },
];

const FAQ = [
  { q: 'Is the assessment really free?', a: 'Yes. The AI health assessment is completely free. You only pay when you book a health checkup package.' },
  { q: 'How accurate is the AI analysis?', a: 'The AI uses algorithms trained on medical data to assess health risks. It suggests a checkup package; it is not a diagnosis, so discuss any concerns with a doctor.' },
  { q: 'Is my data secure?', a: 'The assessment site follows privacy protocols and keeps your answers confidential. Your portal records are not shared with it.' },
  { q: 'Can I book home sample collection?', a: 'Yes. Both hospital visits and home sample collection are available.' },
];

export default function HealthCheckup() {
  return (
    <div className="mh-page">
      <HealthCheckupHero />

      <section id="mh-how" className="mh-section">
        <div className="mh-section-head">
          <span className="mh-kicker">How it works</span>
          <h2>From questions to your checkup in four steps</h2>
        </div>
        <ol className="mh-steps">
          {STEPS.map((s, i) => (
            <li key={s.title} className="mh-step">
              <span className="mh-step-no">{i + 1}</span>
              <strong>{s.title}</strong>
              <span className="muted">{s.text}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="mh-section">
        <div className="mh-section-head">
          <span className="mh-kicker">What it looks at</span>
          <h2>Health risks the assessment can identify</h2>
        </div>
        <div className="mh-areas-grid">
          {AREAS.map((a) => (
            <div key={a.title} className={`mh-area-card mh-tone-${a.tone}`}>
              <span className="mh-area-icon"><Icon name={a.icon} size={22} /></span>
              <strong>{a.title}</strong>
              <span className="muted small">{a.text}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="mh-section">
        <div className="mh-section-head">
          <span className="mh-kicker">Why take it</span>
          <h2>Why choose the MAPIMS AI Health Assessment?</h2>
        </div>
        <div className="mh-benefits">
          {BENEFITS.map((b) => (
            <div key={b.title} className="mh-benefit">
              <span className="mh-benefit-icon"><Icon name={b.icon} size={20} /></span>
              <div>
                <strong>{b.title}</strong>
                <p className="muted small">{b.text}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="mh-section">
        <div className="mh-section-head">
          <span className="mh-kicker">FAQ</span>
          <h2>Frequently asked questions</h2>
        </div>
        <div className="mh-faq">
          {FAQ.map((f) => (
            <details key={f.q} className="mh-faq-item">
              <summary>
                {f.q}
                <Icon name="chevronDown" size={18} className="mh-faq-chev" />
              </summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="mh-final">
        <div>
          <h2>Ready to know your health status?</h2>
          <p>Get your free AI health assessment in 60 seconds.</p>
        </div>
        <div className="mh-final-actions">
          <CheckupLink className="mh-cta">
            Start free assessment
            <Icon name="external" size={16} />
          </CheckupLink>
          <BookLink className="mh-ghost">
            <Icon name="calendarPlus" size={16} />
            Book an appointment
          </BookLink>
        </div>
      </section>

      <p className="hint hint-foot">
        <Icon name="info" size={16} />
        The assessment opens on the MAPIMS health assessment website in a new tab. Your portal records are not shared
        with it.
      </p>
    </div>
  );
}
