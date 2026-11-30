import { useEffect, useState } from 'react';
import { Loading, StatusBadge } from './ui.jsx';
import { Icon } from './icons.jsx';
import Watermark from './Watermark.jsx';
import CultureResult from './CultureResult.jsx';
import { fmtDate, fmtDateTime } from '../format.js';

// Hospital-stay documents read from the portal's own copy of the records (docs/data-store-plan.md, phase 5):
// the signed discharge summary and the lab investigation chart, shown in the portal instead of the report
// service's PDFs. View only, like the PDF viewer: no download or print, right-click off, watermark.

async function fetchViewerJson(url) {
  // The header tells the server this is the portal's viewer (viewerOnly on the server).
  const res = await fetch(url, { credentials: 'same-origin', headers: { 'X-Portal-Viewer': '1' } });
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) throw new Error(data?.message || 'This report could not be opened.');
  return data;
}

function useViewerData(url) {
  const [state, setState] = useState({ loading: true, error: null, data: null });
  useEffect(() => {
    let cancelled = false;
    setState({ loading: true, error: null, data: null });
    fetchViewerJson(url)
      .then((data) => !cancelled && setState({ loading: false, error: null, data }))
      .catch((err) => !cancelled && setState({ loading: false, error: err.message, data: null }));
    return () => { cancelled = true; };
  }, [url]);
  return state;
}

function useModal(onClose) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.classList.add('no-print', 'modal-open');
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.classList.remove('no-print', 'modal-open');
    };
  }, [onClose]);
}

function Frame({ title, icon, tone, note, onClose, children }) {
  useModal(onClose);
  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label={title}>
      <div className="viewer-bar">
        <span className="viewer-heading">
          <span className={`mini-icon tone-${tone}`}><Icon name={icon} size={16} /></span>
          <span className="viewer-title-wrap">
            <strong className="viewer-title">{title}</strong>
            <span className="muted small">View only{note ? ` · ${note}` : ''}</span>
          </span>
        </span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} autoFocus>
          <Icon name="close" size={16} />
          Close
        </button>
      </div>
      <div className="viewer-body" onContextMenu={(e) => e.preventDefault()} onDragStart={(e) => e.preventDefault()}>
        {children}
      </div>
    </div>
  );
}

function Failed({ message }) {
  return (
    <div className="state state-error" role="alert">
      <strong>Report not available</strong>
      <span>{message}</span>
    </div>
  );
}

// The summary is HTML written in the hospital's summary editor, already reduced to plain formatting on the
// server. It is still shown in a sandboxed frame with no permissions and a content policy that blocks
// everything but inline styles: nothing in it can run, load or link anywhere.
const FRAME_CSS = `
  body { font: 15px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; color: #1c2430; margin: 0; padding: 20px 24px;
         -webkit-user-select: none; user-select: none; }
  table { border-collapse: collapse; margin: 8px 0; max-width: 100%; }
  td, th { border: 1px solid #c9d1db; padding: 4px 8px; vertical-align: top; }
  h1, h2, h3, h4 { font-size: 1.05em; margin: 1em 0 .4em; }
  p { margin: .35em 0; }
  @media print { body { display: none; } }`;

export function SummaryViewer({ ipId, title, onClose }) {
  const s = useViewerData(`/api/v1/me/stays/${ipId}/summary`);
  const d = s.data;
  const srcDoc = d
    ? `<!doctype html><html><head><meta charset="utf-8">
       <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
       <style>${FRAME_CSS}</style></head><body>${d.html}</body></html>`
    : '';
  return (
    <Frame title={title} icon="file" tone="brand" note={d ? (d.signedOn ? `Final · signed ${fmtDate(d.signedOn)}` : 'Final') : ''} onClose={onClose}>
      {s.loading && <Loading label="Opening summary…" />}
      {s.error && <Failed message={s.error} />}
      {d && (
        <div className="result-sheet summary-sheet">
          <Watermark />
          <dl className="result-meta">
            <div><dt>Admitted</dt><dd>{fmtDateTime(d.admittedOn)}</dd></div>
            {d.dischargedOn && <div><dt>Discharged</dt><dd>{fmtDateTime(d.dischargedOn)}</dd></div>}
            {d.doctor && <div><dt>Doctor</dt><dd>Dr. {String(d.doctor).replace(/^dr\.?\s*/i, '')}</dd></div>}
            {d.department && <div><dt>Department</dt><dd>{d.department}</dd></div>}
          </dl>
          <iframe className="summary-frame" title={title} sandbox="" srcDoc={srcDoc} referrerPolicy="no-referrer" />
        </div>
      )}
    </Frame>
  );
}

// The lab investigation chart of a stay: every final test of the stay with its results.
export function StayLabChart({ ipId, title, onClose }) {
  const s = useViewerData(`/api/v1/me/stays/${ipId}/lab-chart`);
  const d = s.data;
  return (
    <Frame title={title} icon="flask" tone="ok" note={d ? `${d.tests.length} test${d.tests.length === 1 ? '' : 's'}` : ''} onClose={onClose}>
      {s.loading && <Loading label="Opening lab chart…" />}
      {s.error && <Failed message={s.error} />}
      {d && (
        <div className="result-sheet">
          <Watermark />
          {d.tests.length === 0 && <p className="muted">No lab results were released for this stay.</p>}
          {d.tests.map((r) => (
            <section key={r.itemId} className="chart-test">
              <header className="result-head">
                <div className="result-title">
                  <h2>{r.testName}</h2>
                  <span className="muted">{fmtDateTime(r.approvedOn || r.orderDate)}{r.testGroup ? ` · ${r.testGroup}` : ''}</span>
                </div>
                <StatusBadge status={r.status} />
              </header>
              {r.results.length > 0 && (
                <div className="table-wrap result-table-wrap">
                  <table className="table result-table">
                    <thead>
                      <tr><th>Test</th><th>Result</th><th className="col-unit">Unit</th><th className="col-range">Normal range</th></tr>
                    </thead>
                    <tbody>
                      {r.results.map((x, i) => (
                        <tr key={i} className={x.flag ? 'row-flag' : undefined}>
                          <td className="result-name">{x.name}</td>
                          <td className={x.descriptive ? 'result-text' : 'result-value'}>
                            <span>{x.value}</span>
                            {x.flag && <span className={`flag flag-${x.flag.toLowerCase()}`}>{x.flag}</span>}
                            {(x.unit || x.range) && (
                              <span className="result-mobile-ref">{[x.unit, x.range && `Normal ${x.range}`].filter(Boolean).join(' · ')}</span>
                            )}
                          </td>
                          <td className="col-unit muted">{x.unit}</td>
                          <td className="col-range muted result-range">{x.range}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {(r.cultures || []).map((c, i) => <CultureResult key={i} c={c} showTitle={r.cultures.length > 1 || c.testName !== r.testName} />)}
              {r.notes.length > 0 && r.notes.map((n, i) => <p key={i} className="muted small">{n}</p>)}
            </section>
          ))}
          <p className="hint hint-foot">
            <Icon name="info" size={16} />
            Results marked High or Low are outside the usual range. Please discuss your results with your doctor.
          </p>
        </div>
      )}
    </Frame>
  );
}
