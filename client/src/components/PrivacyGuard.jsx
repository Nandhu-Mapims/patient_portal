import { useEffect, useState } from 'react';
import { Icon } from './icons.jsx';

// Deterrents only: no website can stop the operating system taking a screenshot or recording the screen.
// - Hides the page whenever the portal is not the active window (most snipping and recording tools take
//   focus, and switching apps on a phone hides the tab).
// - Hides it briefly when Print Screen is pressed and empties the clipboard where the browser allows.
// - Blocks the print and save-page shortcuts (printing is also blanked in CSS).
//
// Development only: VITE_PRIVACY_GUARD=off in client/.env switches this off (for screenshots while
// building). Read at build time; a build without it keeps the guard on. Never set it for go-live.
const GUARD_OFF = import.meta.env.VITE_PRIVACY_GUARD === 'off';
if (GUARD_OFF) console.warn('[portal] Privacy guard is OFF (VITE_PRIVACY_GUARD=off). Development only.');

export default function PrivacyGuard() {
  return GUARD_OFF ? null : <Guard />;
}

function Guard() {
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    let timer;
    const hide = () => setHidden(true);
    const show = () => { clearTimeout(timer); setHidden(document.hidden || !document.hasFocus()); };
    const onVisibility = () => (document.hidden ? hide() : show());

    const onKeyDown = (e) => {
      const key = String(e.key || '').toLowerCase();
      if ((e.ctrlKey || e.metaKey) && (key === 'p' || key === 's')) {
        e.preventDefault();
        e.stopPropagation();
      }
      if (key === 'printscreen') hide();
    };
    const onKeyUp = (e) => {
      if (String(e.key || '').toLowerCase() !== 'printscreen') return;
      hide();
      navigator.clipboard?.writeText?.('').catch(() => {});
      clearTimeout(timer);
      timer = setTimeout(show, 1500);
    };

    window.addEventListener('blur', hide);
    window.addEventListener('focus', show);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('blur', hide);
      window.removeEventListener('focus', show);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, []);

  if (!hidden) return null;
  return (
    <div className="privacy-shield" role="status" onClick={() => setHidden(document.hidden || !document.hasFocus())}>
      <Icon name="shield" size={36} />
      <strong>Your records are hidden</strong>
      <span>For your privacy, the portal hides your information while it is not the active window.</span>
      <span className="privacy-hint">Click or tap here to continue.</span>
    </div>
  );
}
