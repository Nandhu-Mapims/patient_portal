// Hospital-stay information: the current admission card (Home), the details of any stay (Visits) and
// the list of surgeries and procedures (Visits → Surgeries).
import { Link } from 'react-router-dom';
import { useApi } from '../useApi.js';
import { useAuth } from '../auth.jsx';
import { Icon } from './icons.jsx';
import { DateBlock, ErrorState, Loading, NewBadge, Section } from './ui.jsx';
import { fmtDate, fmtDateTime, fmtMoney, fmtTime } from '../format.js';
import { useListFilter, FilterBar, ShowMore, NoMatches } from './Filters.jsx';

// Some doctor names in the HIS already start with "Dr".
const dr = (d) => `Dr. ${String(d || '').replace(/^dr(\.\s*|\s+)/i, '').trim()}`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Day N of the stay, counted in calendar days (admission day = day 1).
function stayDay(admittedOn) {
  const start = new Date(String(admittedOn).slice(0, 10));
  const today = new Date(new Date().toISOString().slice(0, 10));
  const days = Math.round((today - start) / 86400000) + 1;
  return Number.isFinite(days) && days > 0 ? days : null;
}

// ---- Facts about one stay: surgeries, diet, blood transfusions, insurance ----------------------

function Fact({ icon, title, children }) {
  return (
    <li className="stay-fact">
      <span className="stay-fact-icon" aria-hidden="true"><Icon name={icon} size={15} /></span>
      <div className="stay-fact-main">
        <span className="stay-fact-title">{title}</span>
        {children}
      </div>
    </li>
  );
}

export function StayFacts({ d, surgeries = d.surgeries || [] }) {
  const diets = [...new Set((d.diet || []).map((x) => x.diet))];
  const items = [];
  if (surgeries.length) {
    items.push(
      <Fact key="ot" icon="scissors" title={surgeries.length === 1 ? 'Surgery' : 'Surgeries'}>
        <ul className="plain stay-fact-list">
          {surgeries.map((s) => (
            <li key={s.id}>
              <strong>{s.procedures.join(', ') || 'Procedure'}</strong>
              <span className="muted small block">
                {[s.status === 'Planned' ? `Planned for ${fmtDate(s.date)}` : fmtDate(s.date), s.surgeons.length && s.surgeons.map(dr).join(', ')].filter(Boolean).join(' · ')}
              </span>
            </li>
          ))}
        </ul>
      </Fact>,
    );
  }
  if (diets.length) {
    items.push(
      <Fact key="diet" icon="utensils" title="Diet">
        <span>{diets.join(', ')}</span>
      </Fact>,
    );
  }
  if (d.transfusions?.length) {
    const total = d.transfusions.reduce((a, t) => a + t.units, 0);
    items.push(
      <Fact key="blood" icon="droplet" title={`Blood transfusion · ${plural(total, 'unit')}`}>
        <ul className="plain stay-fact-list">
          {d.transfusions.map((t) => (
            <li key={t.component}>
              {t.component} <span className="muted">× {t.units}</span>
              <span className="muted small block">
                {fmtDate(t.firstDate)}{t.lastDate && fmtDate(t.lastDate) !== fmtDate(t.firstDate) ? ` to ${fmtDate(t.lastDate)}` : ''}
              </span>
            </li>
          ))}
        </ul>
      </Fact>,
    );
  }
  if (d.insurance?.length) {
    items.push(
      <Fact key="ins" icon="shield" title="Insurance / scheme">
        <ul className="plain stay-fact-list">
          {d.insurance.map((c) => (
            <li key={c.scheme}>
              {c.scheme}
              {c.approvedOnBill != null && (
                <span className="muted small block">Approved by the scheme on the final bill: {fmtMoney(c.approvedOnBill)}</span>
              )}
            </li>
          ))}
        </ul>
        <span className="muted small block">For claim status, please contact the hospital's insurance desk.</span>
      </Fact>,
    );
  }
  if (!items.length) return null;
  return <ul className="plain stay-facts">{items}</ul>;
}

// Lazily loaded when a stay is expanded on the Visits page.
export function StayDetails({ ipId }) {
  const q = useApi(`/me/stays/${ipId}/details`);
  if (q.loading) return <Loading label="Loading stay details…" />;
  if (q.error) return <ErrorState error={q.error} onRetry={q.reload} />;
  const facts = <StayFacts d={q.data} />;
  return facts || <p className="muted small stay-none">No surgery, diet, blood transfusion or insurance recorded for this stay.</p>;
}

// ---- Current admission (Home) -----------------------------------------------------------------

function BillRow({ label, value, strong }) {
  return (
    <div className={`adm-bill-row ${strong ? 'adm-bill-total' : ''}`}>
      <span>{label}</span>
      <span className="num">{fmtMoney(value)}</span>
    </div>
  );
}

// Approximate bill against deposit, as in the hospital's daily billing SMS.
function RunningBill({ a }) {
  const r = a.running;
  if (a.finalBill) {
    return (
      <p className="muted small">
        Your final bill has been prepared. <Link to="/bills">See Bills</Link>.
      </p>
    );
  }
  if (!r) return <p className="muted small">No charges recorded for this stay so far.</p>;
  return (
    <>
      <BillRow label="Investigations" value={r.investigations} />
      <BillRow label="Pharmacy" value={r.pharmacy} />
      <BillRow label="Room, procedures and other" value={r.other} />
      <BillRow label="Approximate bill" value={r.total} strong />
      <BillRow label="Deposit paid" value={r.deposit} />
      <div className={`adm-balance ${r.balance > 0 ? 'adm-balance-due' : 'adm-balance-ok'}`}>
        <span>{r.balance > 0 ? 'Balance over deposit' : 'Deposit remaining'}</span>
        <strong className="num">{fmtMoney(Math.abs(r.balance))}</strong>
      </div>
      <p className="muted small adm-note">
        Approximate, updated as charges are added during your stay. The final bill may differ
        (concessions, insurance and charges still to be added).
      </p>
    </>
  );
}

export function AdmissionCard() {
  const q = useApi('/me/admission');
  const ot = useApi('/me/surgeries');
  const a = q.data;
  if (!a) return null; // not admitted, still loading, or unavailable: Home works without it
  const day = stayDay(a.admittedOn);
  const surgeries = (ot.data || []).filter((s) => s.ipId === a.ipId);
  return (
    <section className="card adm-card" aria-labelledby="adm-title">
      <div className="adm-head">
        <span className="adm-icon"><Icon name="bed" size={22} /></span>
        <div className="adm-head-main">
          <span className="adm-eyebrow">You are admitted</span>
          <h2 id="adm-title">{[a.ward, a.bed && `Bed ${a.bed}`].filter(Boolean).join(' · ') || 'Hospital stay'}</h2>
          <span className="muted small">
            {[day && `Day ${day}`, `Admitted ${fmtDateTime(a.admittedOn)}`, a.ipNo].filter(Boolean).join(' · ')}
          </span>
        </div>
      </div>
      <div className="adm-body">
        <div className="adm-facts">
          <ul className="plain stay-facts">
            <Fact icon="stethoscope" title="Admitting doctor">
              <span>{a.doctor ? dr(a.doctor) : '—'}</span>
              {a.department && <span className="muted small block">{a.department}</span>}
            </Fact>
          </ul>
          <StayFacts d={a} surgeries={surgeries} />
        </div>
        <div className="adm-bill">
          <span className="stay-fact-title">Billing so far</span>
          <RunningBill a={a} />
        </div>
      </div>
    </section>
  );
}

// ---- Surgeries and procedures (Visits → Surgeries) --------------------------------------------

const surgeryDate = (s) => s.date;
const surgeryText = (s) => [
  ...s.procedures, ...s.surgeons.map(dr), ...(s.anaesthetists || []).map(dr),
  s.anaesthesia, s.status, s.ipNo, s.department, s.urgency, s.category,
];

// "1 h 25 min", "45 min"
function duration(min) {
  if (!min) return null;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return [h && `${h} h`, m && `${m} min`].filter(Boolean).join(' ');
}

function SurgeryRows({ list }) {
  const since = useAuth().user?.since;
  const f = useListFilter(list, { dateOf: surgeryDate, textOf: surgeryText });
  const shown = f.filtered.slice(0, f.limit);
  return (
    <>
      <FilterBar bar={f.bar} placeholder="Search surgery, surgeon or department"shown={f.filtered.length} total={list.length} unit="surgeries" />
      {f.filtered.length === 0 ? <NoMatches onClear={f.bar.reset} /> : (
        <ul className="list">
          {shown.map((s) => (
            <li key={s.id} className="item">
              <DateBlock value={s.date} />
              <div className="item-main">
                <div className="item-title">
                  {s.procedures.join(', ') || 'Procedure'}
                  {s.status === 'Planned'
                    ? <span className="badge badge-info">Planned</span>
                    : <NewBadge date={s.date} since={since} />}
                </div>
                {(s.surgeons.length > 0 || s.department) && (
                  <div className="item-sub">
                    <Icon name="stethoscope" size={15} />
                    {[s.surgeons.map(dr).join(', '), s.department].filter(Boolean).join(' · ')}
                  </div>
                )}
                {s.anaesthetists?.length > 0 && (
                  <div className="item-sub">
                    <Icon name="activity" size={15} />
                    {s.anaesthetists.length === 1 ? 'Anaesthetist' : 'Anaesthetists'}: {s.anaesthetists.map(dr).join(', ')}
                  </div>
                )}
                <div className="meta">
                  {s.status === 'Planned'
                    ? <span>Planned date · the hospital will confirm the time</span>
                    : (
                      <span>
                        {[fmtTime(s.date), s.endDate && fmtTime(s.endDate)].filter(Boolean).join(' – ')}
                        {s.minutes ? ` (${duration(s.minutes)})` : ''}
                      </span>
                    )}
                  {s.urgency && <span>{s.urgency}</span>}
                  {s.category && !(s.category === 'Day care' && !s.ipNo) && <span>{s.category}</span>}
                  {s.anaesthesia && <span>{s.anaesthesia}</span>}
                  <span>{s.ipNo ? `Hospital stay · ${s.ipNo}` : 'Day care / outpatient'}</span>
                </div>
              </div>
              <span className="mini-icon tone-brand"><Icon name="scissors" size={16} /></span>
            </li>
          ))}
        </ul>
      )}
      <ShowMore shown={shown.length} total={f.filtered.length} onMore={f.showMore} unit="more surgeries" />
    </>
  );
}

export function SurgeryList() {
  const q = useApi('/me/surgeries');
  return (
    <>
      <p className="hint">
        <Icon name="info" size={16} />
        Surgeries and procedures done in the operation theatre. For the operation notes, ask your surgeon or the
        medical records department.
      </p>
      <Section q={q} empty="No surgeries or procedures found." emptyIcon="scissors">
        {(list) => <SurgeryRows list={list} />}
      </Section>
    </>
  );
}
