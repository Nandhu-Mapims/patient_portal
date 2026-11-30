import { useMemo } from 'react';
import { useAuth } from '../auth.jsx';

// Repeating, see-through stamp over reports: UHID, date and time, "Confidential".
// Browsers cannot block screenshots or screen recording; a stamped copy is at least traceable.
export default function Watermark() {
  const { user } = useAuth();
  const style = useMemo(() => {
    const when = new Intl.DateTimeFormat('en-IN', {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata',
    }).format(new Date());
    const text = `UHID ${user?.uhid ?? ''} · ${when} · Confidential`.replace(/[<>&"]/g, '');
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='420' height='220'>`
      + `<text x='210' y='110' text-anchor='middle' transform='rotate(-28 210 110)' fill='rgba(17,24,39,0.11)' `
      + `font-family='Inter, Arial, sans-serif' font-size='15' font-weight='600'>${text}</text></svg>`;
    return { backgroundImage: `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")` };
  }, [user?.uhid]);
  return <div className="watermark" style={style} aria-hidden="true" />;
}
