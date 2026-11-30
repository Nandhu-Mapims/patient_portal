// Culture & sensitivity (microbiology) report: outcome, specimen, findings, organisms isolated and the
// antibiotic sensitivity panel, as on the hospital's printed culture report.

const TONE = { S: 'sens-s', MS: 'sens-ms', I: 'sens-ms', R: 'sens-r' };
const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '-': '⁻' };
// "> 10^5" -> "> 10⁵"
const pow = (s) => String(s).replace(/\^(-?\d+)/g, (_, n) => [...n].map((ch) => SUP[ch] ?? ch).join(''));

export default function CultureResult({ c, showTitle = true }) {
  const many = c.organisms.length > 1;
  return (
    <section className="culture">
      <header className="culture-head">
        <div>
          {showTitle && <h3>{c.testName}</h3>}
          {(c.specimen || c.site) && (
            <span className="muted small">{[c.specimen && `Specimen: ${c.specimen}`, c.site && `Site: ${c.site}`].filter(Boolean).join(' · ')}</span>
          )}
        </div>
        {c.reportStatus && <span className="chip chip-plain">{c.reportStatus}</span>}
      </header>

      {c.outcome && (
        <p className={`culture-outcome ${/no growth|sterile/i.test(c.outcome) ? 'culture-outcome-neg' : ''}`}>
          <span className="muted small block">Culture</span>
          <strong>{c.outcome}</strong>
        </p>
      )}

      {c.findings.length > 0 && (
        <dl className="culture-findings">
          {c.findings.map((f) => (
            <div key={f.label}>
              <dt>{f.label}</dt>
              <dd>{f.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {c.organisms.length > 0 && (
        <div className="culture-organisms">
          <span className="muted small block">Organism{many ? 's' : ''} isolated</span>
          <ul className="plain">
            {c.organisms.map((o, i) => (
              <li key={i}>
                {many && <span className="culture-iso-no">{i + 1}</span>}
                <strong>{o.name}</strong>
                {[o.growth && `${o.growth} growth`, o.colonyCount && `Colony count ${pow(o.colonyCount)}`].filter(Boolean).map((x) => (
                  <span key={x} className="muted small"> · {x}</span>
                ))}
              </li>
            ))}
          </ul>
        </div>
      )}

      {c.antibiotics.length > 0 && (
        <div className="table-wrap culture-table-wrap">
          <table className="table culture-table">
            <caption className="sr-only">Antibiotic sensitivity</caption>
            <thead>
              <tr>
                <th>Antibiotic</th>
                {c.antibiotics[0].results.map((_, i) => (
                  <th key={i}>{many ? `Organism ${i + 1}` : 'Result'}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {c.antibiotics.map((a) => (
                <tr key={a.name}>
                  <td className="result-name">{a.name}</td>
                  {a.results.map((r, i) => (
                    <td key={i}>
                      {r ? <span className={`sens ${TONE[r.code] || ''}`}>{r.label}</span> : <span className="muted">—</span>}
                      {a.mic[i] && <span className="muted small block">MIC {a.mic[i]}</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {c.notes.length > 0 && (
        <div className="result-notes">
          <h3>Comments</h3>
          {c.notes.map((n, i) => <p key={i}>{n}</p>)}
        </div>
      )}
    </section>
  );
}
