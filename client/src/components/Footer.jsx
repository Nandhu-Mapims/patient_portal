import { Link } from 'react-router-dom';
import { ExternalLink } from './Layout.jsx';
import { HOSPITAL } from '../config.js';

// Short hospital footer (feedback page): name, four links, copyright.
export default function Footer() {
  return (
    <footer className="site-footer">
      <strong className="footer-name">{HOSPITAL.name}</strong>
      <nav className="footer-links" aria-label="Hospital links">
        <a href={`tel:${HOSPITAL.tollFree.tel}`} aria-label={`Help desk, call ${HOSPITAL.tollFree.label}`}>Help desk</a>
        <span aria-hidden="true">·</span>
        <a href={`mailto:${HOSPITAL.email}`} aria-label={`Email ${HOSPITAL.email}`}>Email</a>
        <span aria-hidden="true">·</span>
        <ExternalLink href={HOSPITAL.mapsUrl}>Directions</ExternalLink>
        <span aria-hidden="true">·</span>
        <Link to="/privacy">Privacy</Link>
      </nav>
      <p className="footer-copy">© {new Date().getFullYear()} {HOSPITAL.name}</p>
    </footer>
  );
}
