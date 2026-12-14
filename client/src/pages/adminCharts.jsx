import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

// Charts for the admin page: plain SVG drawn at the card's real width (text stays readable on phones), with
// motion that eases in once per period (lines draw, columns grow, numbers count up) and none when the
// device asks for reduced motion. Every chart has a hover/keyboard readout and a "Show the numbers" table.
//
// Colours: a validated categorical set (no two that are close ever share a chart; blue and teal never meet).
export const C = { blue: '#0369a1', amber: '#d97706', violet: '#6d28d9', teal: '#0d9488' };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const num = (n) => (n == null ? '—' : Math.round(Number(n)).toLocaleString('en-IN'));
export const shortDay = (d) => { const [, mo, da] = d.split('-'); return `${Number(da)} ${MONTHS[Number(mo) - 1]}`; };
const weekday = (d) => WEEKDAYS[new Date(`${d}T00:00:00Z`).getUTCDay()];
const hourText = (h) => { const n = Number(h); return `${((n + 11) % 12) + 1} ${n < 12 ? 'am' : 'pm'}`; };
export const hourSpan = (h) => { const n = Number(h); return `${hourText(n)} to ${hourText((n + 1) % 24)}`; };
// Axis and readout text for a bucket: a day ('2026-12-09') or an hour of the day ('14').
const axisLabel = (b, by) => (by === 'hour' ? hourText(b) : shortDay(b));
const longLabel = (b, by) => (by === 'hour' ? hourSpan(b) : `${weekday(b)}, ${shortDay(b)}`);
// Axis numbers: in full below 10,000, then 12K, 1.2M.
const compact = (n) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${+(n / 1e3).toFixed(1)}K` : num(n));

// A round top for the axis: 1, 2, 2.5 or 5 times a power of ten.
export function niceMax(v) {
  if (v <= 0) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  const m = [1, 2, 2.5, 5, 10].find((s) => s * p >= v);
  return m * p;
}

export const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// The width an element really has, kept current as the window changes.
function useWidth(fallback = 600) {
  const ref = useRef(null);
  const [w, setW] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    setW(el.clientWidth || fallback);
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [fallback]);
  return [ref, w];
}

// A number that counts from where it was to its new value.
export function useCountUp(value, ms = 900) {
  const [shown, setShown] = useState(reducedMotion() ? value : 0);
  const from = useRef(reducedMotion() ? value : 0);
  useEffect(() => {
    if (value == null) return undefined;
    if (reducedMotion()) { setShown(value); from.current = value; return undefined; }
    const start = performance.now();
    const a = from.current ?? 0;
    let raf;
    const step = (t) => {
      const k = Math.min(1, (t - start) / ms);
      const e = 1 - (1 - k) ** 3;
      const v = a + (value - a) * e;
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(step);
      else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); from.current = value; };
  }, [value, ms]);
  return value == null ? null : shown;
}

export function CountUp({ value }) {
  const v = useCountUp(value);
  return <>{num(v)}</>;
}

// Change against the previous period of the same length.
export function Delta({ now, before, vs }) {
  if (before == null || now == null) return null;
  if (before === 0) return now === 0 ? null : <span className="adm-delta">new this period</span>;
  const pct = Math.round(((now - before) / before) * 100);
  const dir = pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat';
  return (
    <span className={`adm-delta is-${dir}`} title={`${vs}: ${num(before)}`}>
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
        {dir === 'flat' ? <path d="M1 5h8" /> : <path d={dir === 'up' ? 'M5 1.5 9 7.5H1z' : 'M5 8.5 1 2.5h8z'} />}
      </svg>
      {pct > 0 ? '+' : ''}{pct}% <span className="adm-delta-vs">vs {vs}</span>
    </span>
  );
}

// A small trend line for a tile.
export function Sparkline({ values, color }) {
  const id = useId().replace(/:/g, '');
  const W = 120;
  const H = 34;
  const max = Math.max(1, ...values);
  const n = values.length;
  if (n < 2) return null;
  const pts = values.map((v, i) => [(i / (n - 1)) * (W - 4) + 2, H - 3 - (v / max) * (H - 8)]);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
  const [lx, ly] = pts.at(-1);
  return (
    <svg className="adm-spark" viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden="true">
      <defs>
        <linearGradient id={`sg${id}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.22" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path className="adm-fade" d={`${line}L${W - 2},${H}L2,${H}Z`} fill={`url(#sg${id})`} />
      <path className="adm-draw" pathLength="1" d={line} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle className="adm-pop" cx={lx} cy={ly} r="3" fill={color} stroke="var(--surface)" strokeWidth="1.5" />
    </svg>
  );
}

function Legend({ series, shape }) {
  if (series.length < 2) return null;
  return (
    <ul className="adm-legend">
      {series.map((s) => (
        <li key={s.key}>
          <span className={`adm-key is-${shape}`} style={{ background: s.color }} aria-hidden="true" />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

// Values per day. kind 'line': each series a line with a soft wash under it; kind 'stack': stacked columns
// (series bottom to top). extra: more rows for the readout that are not drawn (e.g. emergency).
export function TimeChart({ title, buckets, by = 'day', series, kind = 'line', height = 220, extra = [] }) {
  const days = buckets;
  const [box, width] = useWidth();
  const [hover, setHover] = useState(null);
  const gid = useId().replace(/:/g, '');
  const n = days.length;
  const left = 44;
  const right = kind === 'line' ? 44 : 8;
  const top = 12;
  const bottom = 26;
  const W = width;
  const H = height;
  const pw = Math.max(10, W - left - right);
  const ph = H - top - bottom;
  const totals = days.map((_, i) => series.reduce((s, x) => s + (x.values[i] ?? 0), 0));
  const peak = kind === 'stack' ? Math.max(0, ...totals) : Math.max(0, ...series.flatMap((s) => s.values));
  const max = niceMax(peak);
  const y = (v) => top + ph * (1 - v / max);
  const slot = pw / n;
  const x = (i) => (kind === 'stack' ? left + slot * i + slot / 2 : left + (n === 1 ? pw / 2 : (pw * i) / (n - 1)));
  const ticks = [0, max / 2, max];
  const labelEvery = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(pw / 64))));
  const bar = Math.max(2, Math.min(24, slot - 4));

  const pick = (clientX) => {
    const r = box.current.getBoundingClientRect();
    const px = clientX - r.left;
    const i = kind === 'stack' ? Math.floor((px - left) / slot) : Math.round(((px - left) / pw) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };
  const onKey = (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      setHover((h) => Math.max(0, Math.min(n - 1, (h ?? n - 1) + (e.key === 'ArrowRight' ? 1 : -1))));
    } else if (e.key === 'Escape') setHover(null);
  };

  const shown = hover ?? n - 1;
  const tipLeft = Math.min(Math.max(x(shown), 90), W - 90);
  const allRows = [...series, ...extra];
  return (
    <figure className="adm-tchart">
      <div className="adm-tchart-top">
        {title && <figcaption>{title}</figcaption>}
        <Legend series={series} shape={kind === 'stack' ? 'box' : 'line'} />
      </div>
      <div className="adm-plot" ref={box} onPointerMove={(e) => pick(e.clientX)} onPointerLeave={() => setHover(null)}>
        <svg width={W} height={H} role="img" tabIndex={0} onKeyDown={onKey} onFocus={() => setHover(n - 1)} onBlur={() => setHover(null)}
          aria-label={`${title || series.map((s) => s.label).join(' and ')}, ${n} ${by === 'hour' ? 'hours' : 'days'} from ${axisLabel(days[0], by)} to ${axisLabel(days[n - 1], by)}. Use the arrow keys to read each one.`}>
          <defs>
            {series.map((s) => (
              <linearGradient key={s.key} id={`g${gid}${s.key}`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor={s.color} stopOpacity={series.length > 1 ? 0.12 : 0.2} />
                <stop offset="1" stopColor={s.color} stopOpacity="0" />
              </linearGradient>
            ))}
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={left} x2={W - right} y1={y(t)} y2={y(t)} className={t === 0 ? 'adm-axis' : 'adm-grid'} />
              <text x={left - 8} y={y(t) + 4} textAnchor="end" className="adm-tick">{compact(t)}</text>
            </g>
          ))}
          {/* Every few days a date, always the last one, and none so close to the last that they touch. */}
          {days.map((d, i) => i === n - 1 || (i % labelEvery === 0 && x(n - 1) - x(i) >= 58) ? (
            <text key={d} x={x(i)} y={H - 8} textAnchor={i === n - 1 && kind === 'line' ? 'end' : 'middle'} className="adm-tick">{axisLabel(d, by)}</text>
          ) : null)}

          {kind === 'stack' && days.map((d, i) => {
            let base = 0;
            const parts = series.map((s) => {
              const v = s.values[i] ?? 0;
              const y0 = y(base);
              base += v;
              return { s, v, y0, y1: y(base) };
            }).filter((p) => p.v > 0);
            const bx = x(i) - bar / 2;
            return (
              <g key={d} className={`adm-col ${hover === i ? 'is-hover' : ''} ${hover != null && hover !== i ? 'is-dim' : ''}`} style={{ '--i': i }}>
                {parts.map((p, j) => {
                  const last = j === parts.length - 1;
                  const gap = j > 0 ? 2 : 0;
                  const yb = p.y0 - gap;
                  const yt = p.y1;
                  const h = Math.max(0, yb - yt);
                  if (h <= 0) return null;
                  const r = last ? Math.min(4, bar / 2, h) : 0;
                  return (
                    <path key={p.s.key} fill={p.s.color}
                      d={`M${bx},${yb} V${yt + r} Q${bx},${yt} ${bx + r},${yt} H${bx + bar - r} Q${bx + bar},${yt} ${bx + bar},${yt + r} V${yb} Z`} />
                  );
                })}
              </g>
            );
          })}

          {kind === 'line' && series.map((s) => {
            const pts = s.values.map((v, i) => [x(i), y(v ?? 0)]);
            const d = smooth(pts);
            const [ex, ey] = pts.at(-1);
            return (
              <g key={s.key}>
                <path className="adm-fade" d={`${d}L${pts.at(-1)[0]},${y(0)}L${pts[0][0]},${y(0)}Z`} fill={`url(#g${gid}${s.key})`} />
                <path className="adm-draw" pathLength="1" d={d} fill="none" stroke={s.color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                <circle className="adm-pop" cx={ex} cy={ey} r="4" fill={s.color} stroke="var(--surface)" strokeWidth="2" />
                {series.length === 1 && <text className="adm-endlabel adm-pop" x={ex + 8} y={ey + 4}>{compact(s.values.at(-1) ?? 0)}</text>}
              </g>
            );
          })}

          {hover != null && (
            <g className="adm-cross" pointerEvents="none">
              {kind === 'line' && <line x1={x(hover)} x2={x(hover)} y1={top} y2={y(0)} />}
              {kind === 'line' && series.map((s) => <circle key={s.key} cx={x(hover)} cy={y(s.values[hover] ?? 0)} r="5" fill={s.color} stroke="var(--surface)" strokeWidth="2" />)}
            </g>
          )}
        </svg>
        <div className={`adm-tip ${hover == null ? 'is-rest' : ''}`} style={{ left: tipLeft }} aria-hidden="true">
          <div className="adm-tip-day">{longLabel(days[shown], by)}</div>
          {allRows.map((s) => (
            <div key={s.key} className="adm-tip-row">
              <span className="adm-tip-key" style={{ background: s.color || 'transparent' }} />
              <strong>{num(s.values[shown])}</strong><span>{s.label}</span>
            </div>
          ))}
          {kind === 'stack' && series.length > 1 && <div className="adm-tip-row adm-tip-total"><span className="adm-tip-key" /><strong>{num(totals[shown])}</strong><span>in all</span></div>}
        </div>
      </div>
      <details className="adm-table-view">
        <summary>Show the numbers</summary>
        <div className="adm-table-wrap">
          <table>
            <thead><tr><th scope="col">{by === 'hour' ? 'Hour' : 'Day'}</th>{allRows.map((s) => <th key={s.key} scope="col">{s.label}</th>)}</tr></thead>
            <tbody>
              {days.map((d, i) => (
                <tr key={d}><th scope="row">{longLabel(d, by)}</th>{allRows.map((s) => <td key={s.key}>{num(s.values[i])}</td>)}</tr>
              )).reverse()}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

// A gentle curve through the points that never overshoots (monotone in y between neighbours).
function smooth(pts) {
  if (pts.length < 3) return pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x},${y}`).join('');
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    const cx = (x1 - x0) / 2.6;
    d += `C${(x0 + cx).toFixed(1)},${y0.toFixed(1)} ${(x1 - cx).toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
  }
  return d;
}

// Average per weekday over the days shown (Mon first), the busiest one marked.
export function WeekdayChart({ days, values, color, label }) {
  const sums = Array(7).fill(0);
  const counts = Array(7).fill(0);
  days.forEach((d, i) => {
    const w = new Date(`${d}T00:00:00Z`).getUTCDay();
    sums[w] += values[i] ?? 0;
    counts[w] += 1;
  });
  const order = [1, 2, 3, 4, 5, 6, 0];
  const rows = order.map((w) => ({ label: WEEKDAYS[w], n: counts[w] ? sums[w] / counts[w] : 0 }));
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <figure className="adm-week" aria-label={`${label}: average per weekday`}>
      <ol>
        {rows.map((r, i) => (
          <li key={r.label} className={r.n === max ? 'is-top' : ''} style={{ '--i': i }}>
            <span className="adm-week-n">{num(r.n)}</span>
            <span className="adm-week-track"><span style={{ height: `${(r.n / max) * 100}%`, background: color }} /></span>
            <span className="adm-week-day">{r.label}</span>
          </li>
        ))}
      </ol>
    </figure>
  );
}

// Horizontal bars for a ranked list, each with its share of the whole.
export function Ranked({ rows, color = C.blue, total }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  const all = total ?? rows.reduce((s, r) => s + r.n, 0);
  return (
    <ol className="adm-ranked">
      {rows.map((r, i) => (
        <li key={r.label} style={{ '--i': i }}>
          <span className="adm-ranked-label" title={r.label}>{r.label}</span>
          <span className="adm-ranked-track"><span style={{ width: `${(r.n / max) * 100}%`, background: color }} /></span>
          <span className="adm-ranked-n">{num(r.n)}{all > 0 && <small>{Math.round((r.n / all) * 100)}%</small>}</span>
        </li>
      ))}
    </ol>
  );
}
