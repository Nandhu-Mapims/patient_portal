import { useEffect, useMemo, useRef, useState } from 'react';
import { fmtDate } from '../format.js';

// One lab value over time: a 2px line, dots (when there are few enough to read), a faint band for the
// normal range, recessive solid gridlines, and a crosshair that snaps to the nearest result with a
// tooltip. Single series, so no legend: the panel title names the value. High/Low is always written
// out in text (tooltip and table), never shown by colour alone.

// Drawn at the container's real width (not scaled), so 11px labels stay 11px on a phone.
const PAD = { top: 16, right: 16, bottom: 30, left: 44 };
const LINE = '#2a78d6'; // reference palette slot 1 (blue), validated for the light surface
const MAX_DOTS = 60;

const toTime = (d) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(String(d ?? ''));
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0)) : NaN;
};

function niceTicks(min, max, count = 4) {
  const span = max - min || Math.abs(max) || 1;
  const raw = span / count;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) || raw;
  const start = Math.floor(min / step) * step;
  const ticks = [];
  for (let v = start; v <= max + step * 0.001; v += step) ticks.push(Number(v.toFixed(6)));
  return ticks;
}

const fmtNum = (v) => (Math.abs(v) >= 100 ? String(Math.round(v)) : String(Number(v.toFixed(2))));

export default function TrendChart({ points, unit, name }) {
  const svgRef = useRef(null);
  const wrapRef = useRef(null);
  const [hover, setHover] = useState(null); // index into pts
  const [W, setW] = useState(640);
  const H = W < 480 ? 200 : 240;
  const narrow = W < 480;

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([entry]) => setW(Math.max(260, Math.round(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pts = useMemo(() => points.map((p) => ({ ...p, t: toTime(p.date) })).filter((p) => Number.isFinite(p.t) && Number.isFinite(p.value)), [points]);

  const geo = useMemo(() => {
    if (pts.length === 0) return null;
    const latest = pts[pts.length - 1];
    const band = latest.low != null || latest.high != null ? { low: latest.low ?? 0, high: latest.high ?? latest.low } : null;
    const values = pts.map((p) => p.value);
    let lo = Math.min(...values, ...(band ? [band.low, band.high] : []));
    let hi = Math.max(...values, ...(band ? [band.low, band.high] : []));
    const padY = (hi - lo || Math.abs(hi) || 1) * 0.12;
    lo -= padY;
    hi += padY;
    if (Math.min(...values) >= 0 && lo < 0) lo = 0;
    const ticks = niceTicks(lo, hi);
    const y0 = Math.min(lo, ticks[0]);
    const y1 = Math.max(hi, ticks[ticks.length - 1]);
    let t0 = pts[0].t;
    let t1 = latest.t;
    if (t0 === t1) {
      t0 -= 15 * 86400000;
      t1 += 15 * 86400000;
    }
    const x = (t) => PAD.left + ((t - t0) / (t1 - t0)) * (W - PAD.left - PAD.right);
    const y = (v) => PAD.top + (1 - (v - y0) / (y1 - y0)) * (H - PAD.top - PAD.bottom);
    const xTicks = [...new Set((narrow ? [0, 1] : [0, 0.5, 1]).map((f) => Math.round(t0 + f * (t1 - t0))))];
    return { x, y, ticks: ticks.filter((v) => v >= y0 && v <= y1), band, xTicks };
  }, [pts, W, H, narrow]);

  if (!geo) return null;
  const { x, y, ticks, band, xTicks } = geo;
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
  const showDots = pts.length <= MAX_DOTS;
  const h = hover != null ? pts[hover] : null;

  function nearest(clientX) {
    const svg = svgRef.current;
    if (!svg) return null;
    const box = svg.getBoundingClientRect();
    const sx = ((clientX - box.left) / box.width) * W;
    let best = 0;
    let bestD = Infinity;
    pts.forEach((p, i) => {
      const d = Math.abs(x(p.t) - sx);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  }

  function onKey(e) {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const step = e.key === 'ArrowLeft' ? -1 : 1;
      setHover((i) => Math.min(pts.length - 1, Math.max(0, (i ?? pts.length - 1) + (i == null ? 0 : step))));
    } else if (e.key === 'Escape' && hover != null) {
      // First Escape clears the readout; the next one reaches the sheet and closes it.
      e.stopPropagation();
      setHover(null);
    }
  }

  const tipLeft = h ? `${x(h.t)}px` : 0;
  const tipFlip = h && x(h.t) > W * 0.62;

  return (
    <div className="trend-chart" ref={wrapRef}>
      {band && (
        <div className="trend-key">
          <span className="trend-key-swatch" aria-hidden="true" />
          Normal range {fmtNum(band.low)} – {fmtNum(band.high)}{unit ? ` ${unit}` : ''}
        </div>
      )}
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        width={W}
        height={H}
        role="img"
        aria-label={`${name} over time, ${pts.length} results from ${fmtDate(pts[0].date)} to ${fmtDate(pts[pts.length - 1].date)}. Use left and right arrow keys to read each result.`}
        tabIndex={0}
        onPointerMove={(e) => setHover(nearest(e.clientX))}
        onPointerLeave={() => setHover(null)}
        onKeyDown={onKey}
        onBlur={() => setHover(null)}
      >
        {band && (
          <g className="trend-band">
            <rect x={PAD.left} width={W - PAD.left - PAD.right} y={y(band.high)} height={Math.max(1, y(band.low) - y(band.high))} />
          </g>
        )}
        <g className="trend-grid">
          {ticks.map((v) => (
            <g key={v}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} />
              <text x={PAD.left - 8} y={y(v) + 4} textAnchor="end">{fmtNum(v)}</text>
            </g>
          ))}
          {xTicks.map((t, i) => (
            <text key={t} x={x(t)} y={H - 8} textAnchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}>
              {fmtDate(new Date(t).toISOString())}
            </text>
          ))}
        </g>
        <path d={path} fill="none" stroke={LINE} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {showDots && pts.map((p, i) => (
          <circle key={i} cx={x(p.t)} cy={y(p.value)} r="4" fill={LINE} stroke="#fff" strokeWidth="2" />
        ))}
        {h && (
          <g className="trend-cross">
            <line x1={x(h.t)} x2={x(h.t)} y1={PAD.top} y2={H - PAD.bottom} />
            <circle cx={x(h.t)} cy={y(h.value)} r="5" fill={LINE} stroke="#fff" strokeWidth="2" />
          </g>
        )}
      </svg>
      {h && (
        <div className={`trend-tip ${tipFlip ? 'trend-tip-flip' : ''}`} style={{ left: tipLeft }} role="status">
          <span className="trend-tip-date">{fmtDate(h.date)}</span>
          <strong>
            {h.display}
            {unit ? ` ${unit}` : ''}
          </strong>
          {h.flag && <span className={`flag flag-${h.flag.toLowerCase()}`}>{h.flag}</span>}
        </div>
      )}
    </div>
  );
}
