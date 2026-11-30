import { useSyncExternalStore } from 'react';
import { useLang } from './i18n.jsx';

// Larger text for patients who need it (A / A+ / A++). All text sizes are in rem, so the setting changes
// the page's base size (html font-size); spacing and layout stay as they are. Remembered on this device
// only (a display preference, no patient data).
const KEY = 'aph-text-size';
const SIZES = [
  { id: 'normal', label: 'A', name: 'Normal text', ta: 'சாதாரண எழுத்து' },
  { id: 'large', label: 'A+', name: 'Large text', ta: 'பெரிய எழுத்து' },
  { id: 'xlarge', label: 'A++', name: 'Extra large text', ta: 'மிகப் பெரிய எழுத்து' },
];

const listeners = new Set();
let current = read();

function read() {
  try {
    const v = localStorage.getItem(KEY);
    return SIZES.some((s) => s.id === v) ? v : 'normal';
  } catch {
    return 'normal';
  }
}

function apply(id) {
  if (id === 'normal') delete document.documentElement.dataset.textSize;
  else document.documentElement.dataset.textSize = id;
}

// Applied before the first render (imported by main.jsx), so the page never jumps size.
apply(current);

export function setTextSize(id) {
  current = id;
  apply(id);
  try { localStorage.setItem(KEY, id); } catch { /* storage blocked: lasts for this visit */ }
  listeners.forEach((fn) => fn());
}

const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export function TextSizeControl({ className = '' }) {
  const size = useSyncExternalStore(subscribe, () => current);
  const { lang, t } = useLang();
  return (
    <div className={`text-size ${className}`} role="group" aria-label={t('Text size')}>
      {SIZES.map((s) => (
        <button
          key={s.id}
          type="button"
          className={`text-size-btn text-size-${s.id}`}
          aria-pressed={size === s.id}
          aria-label={lang === 'ta' ? s.ta : s.name}
          title={lang === 'ta' ? s.ta : s.name}
          onClick={() => setTextSize(s.id)}
        >
          {s.label}
        </button>
      ))}
    </div>
  );
}
