import { useEffect, useMemo, useState } from 'react';
import { Icon } from './icons.jsx';

// Search + date filters for long histories. Filtering happens in the browser on the list already loaded,
// so it is instant and adds no load on the HIS.

const RANGES = [
  { id: 'all', label: 'All time' },
  { id: '30d', label: '30 days', days: 30 },
  { id: '6m', label: '6 months', days: 183 },
  { id: '1y', label: '1 year', days: 365 },
  { id: 'custom', label: 'Custom' },
];

// Today in IST as YYYY-MM-DD (HIS dates are IST without a timezone).
function istDay(offsetDays = 0) {
  return new Date(Date.now() + 5.5 * 3600 * 1000 - offsetDays * 86400 * 1000).toISOString().slice(0, 10);
}

const day = (v) => String(v ?? '').slice(0, 10);

export function useListFilter(rows, { dateOf, textOf, pageSize = 25 }) {
  const [query, setQuery] = useState('');
  const [range, setRange] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [limit, setLimit] = useState(pageSize);

  const filtered = useMemo(() => {
    const list = rows || [];
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let lo = '';
    let hi = '';
    const preset = RANGES.find((r) => r.id === range);
    if (preset?.days) lo = istDay(preset.days);
    if (range === 'custom') {
      lo = from;
      hi = to;
    }
    return list.filter((r) => {
      const d = day(dateOf(r));
      if (lo && (!d || d < lo)) return false;
      if (hi && (!d || d > hi)) return false;
      if (words.length) {
        const text = textOf(r).filter(Boolean).join(' ').toLowerCase();
        if (!words.every((w) => text.includes(w))) return false;
      }
      return true;
    });
    // dateOf/textOf are stable module-level functions in every caller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, query, range, from, to]);

  // A new search starts again from the first page.
  useEffect(() => setLimit(pageSize), [query, range, from, to, pageSize]);

  const active = query.trim() !== '' || range !== 'all';
  const reset = () => {
    setQuery('');
    setRange('all');
    setFrom('');
    setTo('');
  };

  return {
    filtered,
    limit,
    showMore: () => setLimit((n) => n + pageSize),
    bar: { query, setQuery, range, setRange, from, setFrom, to, setTo, active, reset },
  };
}

export function FilterBar({ bar, placeholder = 'Search', shown, total, unit = 'items' }) {
  return (
    <div className="filter-bar" role="search">
      <div className="filter-row">
        <label className="filter-search">
          <Icon name="search" size={18} />
          <span className="sr-only">Search</span>
          <input
            type="search"
            value={bar.query}
            onChange={(e) => bar.setQuery(e.target.value)}
            placeholder={placeholder}
            autoComplete="off"
          />
        </label>
        <div className="filter-ranges" role="group" aria-label="Date range">
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              className={`filter-chip ${bar.range === r.id ? 'filter-chip-on' : ''}`}
              aria-pressed={bar.range === r.id}
              onClick={() => bar.setRange(r.id)}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>
      {bar.range === 'custom' && (
        <div className="filter-dates">
          <label>
            From
            <input type="date" value={bar.from} max={bar.to || istDay()} onChange={(e) => bar.setFrom(e.target.value)} />
          </label>
          <label>
            To
            <input type="date" value={bar.to} min={bar.from || undefined} max={istDay()} onChange={(e) => bar.setTo(e.target.value)} />
          </label>
        </div>
      )}
      {bar.active && (
        <p className="filter-count">
          Showing {shown} of {total} {unit}
          <button type="button" className="filter-clear" onClick={bar.reset}>Clear filters</button>
        </p>
      )}
    </div>
  );
}

export function ShowMore({ shown, total, onMore, unit = 'more' }) {
  if (shown >= total) return null;
  return (
    <div className="show-more">
      <button type="button" className="btn btn-secondary" onClick={onMore}>
        Show more
        <span className="muted small">({total - shown} {unit})</span>
      </button>
    </div>
  );
}

export function NoMatches({ onClear }) {
  return (
    <div className="state state-empty">
      <span className="state-icon"><Icon name="search" size={22} /></span>
      <span>Nothing matches your search or dates.</span>
      <button type="button" className="btn btn-secondary btn-sm" onClick={onClear}>Clear filters</button>
    </div>
  );
}
