import { useMemo, useState } from 'react';
import { useApi } from '../useApi.js';
import { Loading, ErrorState } from './ui.jsx';
import { Icon } from './icons.jsx';
import TrendChart from './TrendChart.jsx';
import { fmtDate } from '../format.js';

const RANGES = [
  { id: '1y', label: '1 year', days: 365 },
  { id: '2y', label: '2 years', days: 730 },
  { id: 'all', label: 'All' },
];
const TABLE_PAGE = 12;

const istDay = (offsetDays) => new Date(Date.now() + 5.5 * 3600 * 1000 - offsetDays * 86400 * 1000).toISOString().slice(0, 10);

// Trend of one lab value (chart + table of every result), shown inside the result sheet.
export default function TrendPanel({ paramId, name, onBack }) {
  const q = useApi(`/me/lab/trend/${paramId}`);
  const [range, setRange] = useState('all');
  const [rows, setRows] = useState(TABLE_PAGE);

  const points = useMemo(() => {
    const all = q.data?.points || [];
    const r = RANGES.find((x) => x.id === range);
    if (!r?.days) return all;
    const from = istDay(r.days);
    return all.filter((p) => String(p.date).slice(0, 10) >= from);
  }, [q.data, range]);

  const t = q.data;
  const latest = t?.points[t.points.length - 1];
  const newestFirst = [...points].reverse();

  return (
    <section className="trend-panel" aria-labelledby="trend-title">
      <button type="button" className="trend-back" onClick={onBack}>
        <Icon name="chevronRight" size={16} className="flip-h" />
        Back to result
      </button>
      <header className="trend-head">
        <div>
          <h2 id="trend-title">{t?.name || name}</h2>
          <span className="muted small">Your results over time{t?.unit ? ` · ${t.unit}` : ''}</span>
        </div>
        {latest && (
          <div className="trend-latest">
            <span className="muted small">Latest · {fmtDate(latest.date)}</span>
            <strong>
              {latest.display}
              {t.unit ? <span className="trend-unit"> {t.unit}</span> : null}
            </strong>
            {latest.flag && <span className={`flag flag-${latest.flag.toLowerCase()}`}>{latest.flag}</span>}
          </div>
        )}
      </header>

      {q.loading && <Loading label="Loading past results…" />}
      {q.error && <ErrorState error={q.error} onRetry={q.reload} />}
      {t && (
        <>
          {t.points.length > 1 && (
            <div className="filter-ranges trend-ranges" role="group" aria-label="Time range">
              {RANGES.map((r) => (
                <button key={r.id} type="button" className={`filter-chip ${range === r.id ? 'filter-chip-on' : ''}`} aria-pressed={range === r.id} onClick={() => { setRange(r.id); setRows(TABLE_PAGE); }}>
                  {r.label}
                </button>
              ))}
            </div>
          )}

          {points.length >= 2 ? (
            <TrendChart points={points} unit={t.unit} name={t.name} />
          ) : (
            <p className="trend-note">
              <Icon name="info" size={16} />
              {t.points.length === 1
                ? 'Only one result so far. A chart appears once there are two or more.'
                : 'Only one result in this period. Choose a longer time range to see a chart.'}
            </p>
          )}

          <div className="table-wrap trend-table-wrap">
            <table className="table">
              <caption className="sr-only">{t.name} results, newest first</caption>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Result</th>
                  <th className="col-range">Normal range</th>
                </tr>
              </thead>
              <tbody>
                {newestFirst.slice(0, rows).map((p, i) => (
                  <tr key={`${p.date}-${i}`} className={p.flag ? 'row-flag' : undefined}>
                    <td className="nowrap">{fmtDate(p.date)}</td>
                    <td className="result-value">
                      {p.display}
                      {t.unit ? <span className="muted"> {t.unit}</span> : null}
                      {p.flag && <span className={`flag flag-${p.flag.toLowerCase()}`}>{p.flag}</span>}
                    </td>
                    <td className="col-range muted">{p.low != null || p.high != null ? `${p.low ?? ''} – ${p.high ?? ''}` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {newestFirst.length > rows && (
            <div className="show-more">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRows((n) => n + TABLE_PAGE * 2)}>
                Show more <span className="muted small">({newestFirst.length - rows} more)</span>
              </button>
            </div>
          )}
          <p className="hint hint-foot">
            <Icon name="info" size={16} />
            Only results the laboratory has approved are shown. Discuss changes in your results with your doctor.
          </p>
        </>
      )}
    </section>
  );
}
