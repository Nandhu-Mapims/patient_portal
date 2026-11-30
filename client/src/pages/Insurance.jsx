import { useApi } from '../useApi.js';
import { DateBlock, NewBadge, PageHeader, Section, StatusBadge } from '../components/ui.jsx';
import { useAuth } from '../auth.jsx';
import { Icon } from '../components/icons.jsx';
import { fmtDate, fmtMoney, readable } from '../format.js';
import { useListFilter, FilterBar, ShowMore, NoMatches } from '../components/Filters.jsx';
import { useLang } from '../i18n.jsx';

// Insurance and government schemes (CMCHIS, ESI, private insurers) used at the hospital, from the
// billing desk's authorisations, and how far the scheme has paid the hospital for each visit or stay.
// The HIS records no claim forms, approvals or pre-authorisation letters, so those are not shown.

const coverDate = (c) => c.date;
const coverText = (c) => [c.scheme, c.refNo, c.department, c.doctor, c.visitNo, c.status, c.type === 'IP' ? 'hospital stay' : 'outpatient visit'];

function SchemeCards({ schemes }) {
  return (
    <div className="ins-grid">
      {schemes.map((s) => (
        <section key={s.name} className="card ins-card">
          <span className="stat-icon tone-brand"><Icon name="shield" size={22} /></span>
          <div className="ins-card-text">
            <strong>{s.name}</strong>
            {s.refNo && (
              <span className="ins-ref">
                <span className="muted small">Latest reference no.</span>
                <span className="ins-ref-no">{s.refNo}</span>
              </span>
            )}
            <span className="muted small">
              {[
                s.visits > 0 && `${s.visits} ${s.visits === 1 ? 'outpatient visit' : 'outpatient visits'}`,
                s.stays > 0 && `${s.stays} ${s.stays === 1 ? 'hospital stay' : 'hospital stays'}`,
              ].filter(Boolean).join(' · ')}
            </span>
            <span className="muted small">
              {s.firstUsed === s.lastUsed ? `Used on ${fmtDate(s.lastUsed)}` : `Last used ${fmtDate(s.lastUsed)} · since ${fmtDate(s.firstUsed)}`}
            </span>
          </div>
        </section>
      ))}
    </div>
  );
}

// The scheme's part of the visit: billed to it, else the amount (or share) approved.
function coverAmount(c) {
  if (c.billed) return { label: 'Billed to scheme', value: fmtMoney(c.billed) };
  if (c.approvedAmount) return { label: 'Approved', value: fmtMoney(c.approvedAmount) };
  if (c.approvedPercent) return { label: 'Approved', value: `${c.approvedPercent}% of the bill` };
  return null;
}

function stayDates(c) {
  if (c.type !== 'IP') return null;
  if (!c.dischargeDate) return `Admitted ${fmtDate(c.date)} · still admitted`;
  return `${fmtDate(c.date)} to ${fmtDate(c.dischargeDate)}`;
}

function CoverRows({ cover }) {
  const since = useAuth().user?.since;
  const f = useListFilter(cover, { dateOf: coverDate, textOf: coverText });
  const shown = f.filtered.slice(0, f.limit);
  return (
    <>
      <FilterBar bar={f.bar} placeholder="Search scheme, department or reference" shown={f.filtered.length} total={cover.length} unit="visits and stays" />
      {f.filtered.length === 0 ? <NoMatches onClear={f.bar.reset} /> : (
        <ul className="list">
          {shown.map((c) => {
            const amount = coverAmount(c);
            return (
              <li key={c.key} className="item ins-row">
                <DateBlock value={c.date} />
                <div className="item-main">
                  <span className="item-title">
                    {c.scheme}
                    <NewBadge date={c.date} since={since} />
                  </span>
                  <span className="meta">
                    <span>{c.type === 'IP' ? `Hospital stay${c.visitNo ? ` ${c.visitNo}` : ''}` : 'Outpatient visit'}</span>
                    {c.department && <span>{readable(c.department)}</span>}
                    {c.doctor && <span>Dr. {c.doctor}</span>}
                  </span>
                  {stayDates(c) && <span className="muted small block">{stayDates(c)}</span>}
                  {c.refNo && <span className="muted small block">Reference no. <span className="ins-ref-no">{c.refNo}</span></span>}
                  {(c.status || amount) && (
                    <span className="ins-status">
                      {c.status && <StatusBadge status={c.status} />}
                      {c.receivedOn && <span className="muted small">on {fmtDate(c.receivedOn)}</span>}
                    </span>
                  )}
                </div>
                {amount && (
                  <span className="amount-col">
                    <span className="amount">{amount.value}</span>
                    <span className="muted small">{amount.label}</span>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <ShowMore shown={shown.length} total={f.filtered.length} onMore={f.showMore} unit="more" />
    </>
  );
}

export default function Insurance() {
  const q = useApi('/me/insurance');
  const { t } = useLang();
  return (
    <>
      <PageHeader title="Insurance" subtitle="Insurance and government schemes used for your treatment" />
      <Section q={q} isEmpty={(d) => !d.cover.length} empty="No insurance or government scheme is recorded for your visits." emptyIcon="shield">
        {(d) => (
          <>
            <SchemeCards schemes={d.schemes} />
            <section className="card">
              <div className="card-head"><h2>{t('Visits and stays covered')}</h2></div>
              <p className="hint">
                <Icon name="info" size={16} />
                The hospital claims the scheme's part of the bill directly from your insurer or scheme; you do not pay
                it. “Paid by scheme” means the hospital has received the scheme's payment. Amounts are as recorded by the
                billing desk.
              </p>
              <CoverRows cover={d.cover} />
            </section>
          </>
        )}
      </Section>
      <p className="hint hint-foot">
        <Icon name="phone" size={16} />
        For claim forms, approvals, documents for your insurer or a new scheme card, please contact the hospital's
        insurance desk.
      </p>
    </>
  );
}
