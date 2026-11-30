import { useApi } from '../useApi.js';
import { Loading, NewBadge, PageHeader, Section, Tabs } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { clean, dosePattern, fmtDate, fmtMoney } from '../format.js';
import { useAuth } from '../auth.jsx';
import { useListFilter, FilterBar, ShowMore, NoMatches } from '../components/Filters.jsx';

const presDate = (p) => p.date;
const presText = (p) => [p.doctor && `Dr. ${p.doctor}`, p.dischargeMeds ? 'discharge' : '', ...p.medicines.map((m) => m.medicine)];

const SLOTS = ['Morning', 'Afternoon', 'Evening', 'Night'];

const issueDate = (i) => i.date;
const issueText = (i) => [i.doctor && `Dr. ${i.doctor}`, i.store, ...i.medicines.map((m) => m.medicine)];

const medName = (m) =>
  [clean(m.medicine), clean(m.strength) && `${m.strength.trim()}${m.strengthUnit ? ` ${m.strengthUnit.trim()}` : ''}`]
    .filter(Boolean)
    .join(' ');

// "TABLETS" -> "Tablets"
const formLabel = (f) => (clean(f) ? f.trim()[0] + f.trim().slice(1).toLowerCase() : '');
const qtyLabel = (q) => (Number.isInteger(q) ? q : Number(q).toFixed(2).replace(/\.?0+$/, ''));

function MedicineLine({ m }) {
  const name = [m.medicine, clean(m.strength) && `${m.strength}${m.strengthUnit ? ` ${m.strengthUnit}` : ''}`]
    .filter(Boolean)
    .join(' ');
  const pattern = dosePattern(m);
  const details = [
    clean(m.form),
    !pattern && clean(m.frequency),
    clean(m.days) && `${m.days} day${Number(m.days) === 1 ? '' : 's'}`,
    m.asNeeded && 'When required',
  ].filter(Boolean);
  return (
    <li className="med">
      <span className="mini-icon tone-brand"><Icon name="pill" size={16} /></span>
      <div className="med-main">
        <strong>{name}</strong>
        {details.length > 0 && <span className="muted small block">{details.join(' · ')}</span>}
        {clean(m.instructions) && <span className="med-note">{m.instructions}</span>}
      </div>
      {pattern && (
        <span className="dose" aria-label={`Dose: ${pattern} (morning, afternoon, evening, night)`}>
          {pattern.split(' - ').map((v, i) => (
            <span key={SLOTS[i]} className={`dose-slot ${v === '0' ? 'dose-off' : ''}`} title={SLOTS[i]}>
              <span className="dose-val">{v}</span>
              <span className="dose-lbl">{SLOTS[i][0]}</span>
            </span>
          ))}
        </span>
      )}
    </li>
  );
}


function PrescriptionList({ list }) {
  const f = useListFilter(list, { dateOf: presDate, textOf: presText, pageSize: 15 });
  const shown = f.filtered.slice(0, f.limit);
  return (
    <>
      <FilterBar bar={f.bar} placeholder="Search medicine or doctor" shown={f.filtered.length} total={list.length} unit="prescriptions" />
      {f.filtered.length === 0 ? <NoMatches onClear={f.bar.reset} /> : (
        <ul className="list">
            {shown.map((p) => (
              <li key={p.presId} className="item item-stack">
                <div className="group-head">
                  <span className="mini-icon tone-neutral"><Icon name="file" size={16} /></span>
                  <div className="group-head-main">
                    <strong>{fmtDate(p.date)}</strong>
                    <span className="muted small block">
                      {p.dischargeMeds ? 'Discharge medicines' : p.ipId ? 'Inpatient' : 'Outpatient'} · Dr. {p.doctor || '—'}
                    </span>
                  </div>
                  {p.reviewDate && <span className="badge badge-info">Review {fmtDate(p.reviewDate)}</span>}
                </div>
                <ul className="plain">
                  {p.medicines.map((m) => (
                    <MedicineLine key={m.lineId} m={m} />
                  ))}
                </ul>
              </li>
            ))}
        </ul>
      )}
      <ShowMore shown={shown.length} total={f.filtered.length} onMore={f.showMore} unit="more prescriptions" />
    </>
  );
}

// Medicines handed over free of cost at the OP pharmacy counters, one card per pharmacy visit.
function FreeMedicineList({ list }) {
  const since = useAuth().user?.since;
  const f = useListFilter(list, { dateOf: issueDate, textOf: issueText, pageSize: 15 });
  const shown = f.filtered.slice(0, f.limit);
  return (
    <>
      <FilterBar bar={f.bar} placeholder="Search medicine or doctor" shown={f.filtered.length} total={list.length} unit="pharmacy visits" />
      {f.filtered.length === 0 ? <NoMatches onClear={f.bar.reset} /> : (
        <ul className="list">
          {shown.map((i) => (
            <li key={i.issueId} className="item item-stack">
              <div className="group-head">
                <span className="mini-icon tone-ok"><Icon name="pill" size={16} /></span>
                <div className="group-head-main">
                  <strong>{fmtDate(i.date)}</strong> <NewBadge date={i.date} since={since} />
                  <span className="muted small block">
                    {[i.store, i.doctor && `Dr. ${i.doctor}`].filter(Boolean).join(' · ')}
                  </span>
                </div>
                <span className="free-tag">
                  <span className="badge badge-ok">Free of cost</span>
                  {i.value > 0 && <span className="muted small">Worth {fmtMoney(i.value)}</span>}
                </span>
              </div>
              <ul className="plain">
                {i.medicines.map((m) => (
                  <li key={m.lineId} className="med">
                    <span className="mini-icon tone-brand"><Icon name="pill" size={16} /></span>
                    <div className="med-main">
                      <strong>{medName(m)}</strong>
                      {formLabel(m.form) && <span className="muted small block">{formLabel(m.form)}</span>}
                    </div>
                    <span className="med-qty" aria-label={`Quantity ${qtyLabel(m.qty)}`}>
                      <span className="med-qty-val">{qtyLabel(m.qty)}</span>
                      <span className="med-qty-lbl">Qty</span>
                    </span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      <ShowMore shown={shown.length} total={f.filtered.length} onMore={f.showMore} unit="more pharmacy visits" />
    </>
  );
}

function Prescribed({ q }) {
  return (
    <Section q={q} empty="No prescriptions found." emptyIcon="pill">
      {(list) => <PrescriptionList list={list} />}
    </Section>
  );
}

function FromPharmacy({ q }) {
  return (
    <>
      <p className="muted small tab-intro">
        Medicines you received free of cost at the hospital's OP pharmacy. How to take them is on your doctor's
        prescription, under Prescribed.
      </p>
      <Section q={q} empty="No free medicines from the OP pharmacy found." emptyIcon="pill">
        {(list) => <FreeMedicineList list={list} />}
      </Section>
    </>
  );
}

export default function Medicines() {
  const pres = useApi('/me/prescriptions');
  const free = useApi('/me/free-medicines');
  // Many OP patients have no EMR prescription but did collect free medicines at the counter:
  // open on the pharmacy tab for them rather than on an empty list.
  const initial = pres.data?.length === 0 && free.data?.length > 0 ? 'pharmacy' : 'prescribed';
  return (
    <>
      <PageHeader title="Medicines" subtitle="Medicines prescribed by your doctors and given by the hospital pharmacy" />
      <div className="notice notice-wait">
        <Icon name="info" size={18} />
        <span>
          Always follow the instructions your doctor or pharmacist gave you. Do not change or stop medicines without
          talking to your doctor.
        </span>
      </div>
      {pres.loading || free.loading ? <Loading /> : (
        <Tabs
          initial={initial}
          tabs={[
            { id: 'prescribed', label: 'Prescribed', icon: 'file', render: () => <Prescribed q={pres} /> },
            { id: 'pharmacy', label: 'Free from pharmacy', icon: 'pill', render: () => <FromPharmacy q={free} /> },
          ]}
        />
      )}
    </>
  );
}
