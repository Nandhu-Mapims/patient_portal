import { useEffect, useState } from 'react';
import { useApi } from '../useApi.js';
import { Loading, ErrorState, StatusBadge } from './ui.jsx';
import { Icon } from './icons.jsx';
import Watermark from './Watermark.jsx';
import TrendPanel from './TrendPanel.jsx';
import CultureResult from './CultureResult.jsx';
import { fmtDate, fmtDateTime } from '../format.js';

// View-only lab result sheet. Like the PDF viewer: no download or print, and the context menu is off.
export default function LabResult({ itemId, onClose }) {
  const q = useApi(`/me/lab/${itemId}`);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.classList.add('no-print', 'modal-open');
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.classList.remove('no-print', 'modal-open');
    };
  }, [onClose]);

  const r = q.data;
  const [trend, setTrend] = useState(null); // { paramId, name } while a trend is open
  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label={r ? `Result: ${r.testName}` : 'Lab result'}>
      <div className="viewer-bar">
        <span className="viewer-heading">
          <span className="mini-icon tone-ok"><Icon name="flask" size={16} /></span>
          <span className="viewer-title-wrap">
            <strong className="viewer-title">{r ? r.testName : 'Lab result'}</strong>
            <span className="muted small">View only</span>
          </span>
        </span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} autoFocus>
          <Icon name="close" size={16} />
          Close
        </button>
      </div>

      <div className="viewer-body" onContextMenu={(e) => e.preventDefault()} onDragStart={(e) => e.preventDefault()}>
        <div className="result-sheet">
          {r && <Watermark />}
          {q.loading && <Loading label="Loading result…" />}
          {q.error && <ErrorState error={q.error} onRetry={q.reload} />}
          {r && trend && <TrendPanel paramId={trend.paramId} name={trend.name} onBack={() => setTrend(null)} />}
          {r && !trend && (
            <>
              <header className="result-head">
                <div className="result-title">
                  <h2>{r.testName}</h2>
                  {r.testGroup && <span className="muted">{r.testGroup}</span>}
                </div>
                <StatusBadge status={r.status} />
              </header>
              <dl className="result-meta">
                <div><dt>Ordered</dt><dd>{fmtDateTime(r.orderDate)}</dd></div>
                {r.approvedOn && <div><dt>Approved</dt><dd>{fmtDateTime(r.approvedOn)}</dd></div>}
                <div><dt>Doctor</dt><dd>Dr. {r.doctor || '—'}</dd></div>
                {r.labNo && <div><dt>Lab No</dt><dd>{r.labNo}</dd></div>}
                {r.visit && <div><dt>Visit</dt><dd>{r.visit}</dd></div>}
              </dl>

              {r.provisional && (
                <div className="notice notice-info">
                  <Icon name="info" size={18} />
                  <span>This is a provisional report. The laboratory may update it; the final report can differ.</span>
                </div>
              )}

              {r.componentsReleased < r.componentsTotal && r.status !== 'Cancelled' && (
                <div className="notice notice-wait">
                  <Icon name="clock" size={18} />
                  <span>
                    {r.componentsReleased === 0
                      ? 'The laboratory has not released results for this test yet.'
                      : `Showing ${r.componentsReleased} of ${r.componentsTotal} parts of this test. The rest will appear once the laboratory approves them.`}
                  </span>
                </div>
              )}

              {r.results.length > 0 && (
                <div className="table-wrap result-table-wrap">
                  <table className="table result-table">
                    <thead>
                      <tr>
                        <th>Test</th>
                        <th>Result</th>
                        <th className="col-unit">Unit</th>
                        <th className="col-range">Normal range</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.results.map((x, i) => (
                        <tr key={i} className={x.flag ? 'row-flag' : undefined}>
                          <td className="result-name">
                            {x.name}
                            {x.paramId && (
                              <button type="button" className="trend-link" onClick={() => setTrend({ paramId: x.paramId, name: x.name })}>
                                <Icon name="trend" size={14} />
                                Trend
                              </button>
                            )}
                          </td>
                          <td className={x.descriptive ? 'result-text' : 'result-value'}>
                            <span>{x.value}</span>
                            {x.flag && <span className={`flag flag-${x.flag.toLowerCase()}`}>{x.flag}</span>}
                            {(x.unit || x.range) && (
                              <span className="result-mobile-ref">
                                {[x.unit, x.range && `Normal ${x.range}`].filter(Boolean).join(' · ')}
                              </span>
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

              {r.results.length === 0 && !(r.cultures || []).length && r.componentsReleased > 0 && (
                <div className="notice notice-info">
                  <Icon name="info" size={18} />
                  <span>The result for this test is available as a printed report at the hospital laboratory.</span>
                </div>
              )}

              {r.notes.length > 0 && (
                <section className="result-notes">
                  <h3>Comments</h3>
                  {r.notes.map((n, i) => <p key={i}>{n}</p>)}
                </section>
              )}

              <p className="hint hint-foot">
                <Icon name="info" size={16} />
                Results marked High or Low are outside the usual range. Please discuss your results with your
                doctor; do not change treatment on your own. Report date {fmtDate(r.approvedOn || r.orderDate)}.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
