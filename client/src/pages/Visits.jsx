import { useState } from 'react';
import { useApi } from '../useApi.js';
import { DateBlock, NewBadge, PageHeader, Section, Tabs, VisitType } from '../components/ui.jsx';
import { StayDetails, SurgeryList } from '../components/StayInfo.jsx';
import { useAuth } from '../auth.jsx';
import { Icon } from '../components/icons.jsx';
import { fmtDate, fmtDateTime } from '../format.js';
import { useListFilter, FilterBar, ShowMore, NoMatches } from '../components/Filters.jsx';

const visitDate = (v) => v.date;
const visitText = (v) => [v.department, v.doctor && `Dr. ${v.doctor}`, v.visitNo, v.visitKind, v.type === 'IP' ? 'inpatient admission' : 'outpatient'];

// Surgeries, diet, blood transfusions and insurance of one stay, loaded when opened.
function StayToggle({ ipId }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="stay-toggle-wrap">
      <button type="button" className="physio-toggle stay-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Hide stay details' : 'Surgery, diet, blood and insurance'}
        <Icon name="chevronDown" size={16} className={open ? 'flip' : ''} />
      </button>
      {open && <div className="stay-details"><StayDetails ipId={ipId} /></div>}
    </div>
  );
}

function VisitList({ visits }) {
  const since = useAuth().user?.since;
  const f = useListFilter(visits, { dateOf: visitDate, textOf: visitText });
  const shown = f.filtered.slice(0, f.limit);
  return (
    <>
      <FilterBar bar={f.bar} placeholder="Search department, doctor or visit number" shown={f.filtered.length} total={visits.length} unit="visits" />
      {f.filtered.length === 0 ? <NoMatches onClear={f.bar.reset} /> : (
        <ul className="list">
          {shown.map((v) => (
            <li key={`${v.type}-${v.id}`} className="item item-stack">
              <div className="item-row">
              <DateBlock value={v.date} />
              <div className="item-main">
                <div className="item-title">
                  {v.department || 'Department not recorded'}
                  {v.emergency ? <span className="badge badge-danger">Emergency</span> : null}
                  <NewBadge date={v.date} since={since} />
                </div>
                <div className="item-sub">
                  <Icon name="stethoscope" size={15} />
                  Dr. {v.doctor || '—'}
                </div>
                <div className="meta">
                  <span>{v.type === 'IP' ? 'Admitted' : 'Visited'} {fmtDateTime(v.date)}</span>
                  {v.type === 'IP' && (
                    <span>{v.dischargeDate ? `Discharged ${fmtDate(v.dischargeDate)}` : 'Currently admitted'}</span>
                  )}
                  {v.visitKind && <span>{v.visitKind}</span>}
                  <span>{v.type === 'IP' ? 'IP No' : 'OP No'} {v.visitNo}</span>
                </div>
              </div>
              <VisitType type={v.type} />
              </div>
              {v.type === 'IP' && <StayToggle ipId={v.id} />}
            </li>
          ))}
        </ul>
      )}
      <ShowMore shown={shown.length} total={f.filtered.length} onMore={f.showMore} unit="more visits" />
    </>
  );
}

export default function Visits() {
  const q = useApi('/me/visits');
  return (
    <>
      <PageHeader title="Visits" subtitle="Your outpatient (OP) visits, inpatient (IP) stays and surgeries" />
      <Tabs
        tabs={[
          {
            id: 'visits', label: 'Visits & stays', icon: 'calendar',
            render: () => (
              <Section q={q} empty="No hospital visits found." emptyIcon="calendar">
                {(visits) => <VisitList visits={visits} />}
              </Section>
            ),
          },
          { id: 'surgeries', label: 'Surgeries', icon: 'scissors', render: () => <SurgeryList /> },
        ]}
      />
    </>
  );
}
