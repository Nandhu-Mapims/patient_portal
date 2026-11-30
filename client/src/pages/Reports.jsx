import { Suspense, useEffect, useState } from 'react';
import { lazyWithReload } from '../lazyWithReload.js';
import LoadBoundary from '../components/LoadBoundary.jsx';
import { useApi } from '../useApi.js';
import { DateBlock, Empty, ErrorState, NewBadge, PageHeader, Section, StatusBadge, Tabs, Loading } from '../components/ui.jsx';
import { useAuth } from '../auth.jsx';
import { Icon } from '../components/icons.jsx';
import { fmtDate, fmtDateTime, fmtTime } from '../format.js';
import LabResult from '../components/LabResult.jsx';
import Physio from '../components/Physio.jsx';
import { useListFilter, FilterBar, ShowMore, NoMatches } from '../components/Filters.jsx';

const labDate = (t) => t.orderDate;
const labText = (t) => [t.testName, t.testGroup, t.doctor && `Dr. ${t.doctor}`, t.labNo, t.status];
const scanDate = (s) => s.studyDate;
const scanText = (s) => [s.description, MODALITY[s.modality] || s.modality, s.reportedBy, s.status];
const orderDate = (r) => r.orderDate;
const orderText = (r) => [r.studyName, r.doctor && `Dr. ${r.doctor}`];

// Statuses with released results the patient can open.
const VIEWABLE = new Set(['Report ready', 'Provisional report', 'Partly ready']);

// pdf.js is large: load it only when a report is opened.
const PdfViewer = lazyWithReload(() => import('../components/PdfViewer.jsx'));
// Stay documents from the portal's own copy (discharge summary, lab chart) when the report service is not used.
const SummaryViewer = lazyWithReload(() => import('../components/StayDocViewer.jsx').then((m) => ({ default: m.SummaryViewer })));
const StayLabChart = lazyWithReload(() => import('../components/StayDocViewer.jsx').then((m) => ({ default: m.StayLabChart })));

// Group rows by order so tests ordered together appear together.
function groupBy(rows, key) {
  const map = new Map();
  for (const r of rows) {
    const k = r[key];
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  }
  return [...map.values()];
}

function visitLabel(r) {
  if (r.ipId) return 'Inpatient';
  if (r.opId) return 'Outpatient';
  return '';
}

function StayDocuments({ stay, onOpen }) {
  const q = useApi(`/me/stays/${stay.id}/reports`);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!q.loading) return undefined;
    const t = setTimeout(() => setSlow(true), 3000);
    return () => clearTimeout(t);
  }, [q.loading]);
  if (q.loading) {
    return (
      <p className="doc-status doc-status-wait">
        <span className="spinner spinner-sm" aria-hidden="true" />
        {slow ? 'Preparing your reports… this can take up to a minute the first time.' : 'Checking for reports…'}
      </p>
    );
  }
  if (q.error) {
    const notReady = q.error.code === 'REPORTS_NOT_CONFIGURED';
    return <p className="doc-status">{notReady ? 'Report viewing will be available soon.' : q.error.message}</p>;
  }
  const docs = [
    { type: 'lab', label: 'Lab investigation chart', icon: 'flask', available: q.data.lab },
    { type: 'summary', label: 'Discharge summary', icon: 'file', available: q.data.summary },
  ];
  return (
    <div className="docs">
      {docs.map((d) =>
        d.available ? (
          <button
            key={d.type}
            type="button"
            className="doc"
            onClick={() => onOpen(q.data.source === 'copy'
              ? { kind: d.type === 'summary' ? 'summary' : 'labChart', ipId: stay.id, title: `${d.label} · ${stay.visitNo}` }
              : { url: `/api/v1/me/stays/${stay.id}/reports/${d.type}`, title: `${d.label} · ${stay.visitNo}` })}
          >
            <span className="doc-icon"><Icon name={d.icon} size={18} /></span>
            <span className="doc-text">
              <strong>{d.label}</strong>
              <span>{d.type === 'summary' ? 'Final · View summary' : 'View report'}</span>
            </span>
            <Icon name="chevronRight" size={18} className="doc-arrow" />
          </button>
        ) : (
          <div key={d.type} className="doc doc-off">
            <span className="doc-icon"><Icon name={d.icon} size={18} /></span>
            <span className="doc-text">
              <strong>{d.label}</strong>
              <span>Not available yet</span>
            </span>
          </div>
        ),
      )}
    </div>
  );
}

function Stays({ onOpen }) {
  const q = useApi('/me/visits');
  return (
    <Section q={q} isEmpty={(v) => !v.some((x) => x.type === 'IP')} empty="No hospital admissions found." emptyIcon="bed">
      {(visits) => (
        <ul className="list">
          {visits.filter((v) => v.type === 'IP').map((s) => (
            <li key={s.id} className="item item-stack">
              <div className="item-row">
                <DateBlock value={s.date} />
                <div className="item-main">
                  <div className="item-title">{s.department || 'Admission'}</div>
                  <div className="item-sub">
                    <Icon name="stethoscope" size={15} />
                    Dr. {s.doctor || '—'}
                  </div>
                  <div className="meta">
                    <span>IP No {s.visitNo}</span>
                    <span>Admitted {fmtDate(s.date)}</span>
                    {s.dischargeDate ? <span>Discharged {fmtDate(s.dischargeDate)}</span> : null}
                  </div>
                </div>
                {!s.dischargeDate && <span className="badge badge-info">Admitted</span>}
              </div>
              {s.dischargeDate ? (
                <StayDocuments stay={s} onOpen={onOpen} />
              ) : (
                <p className="doc-status">Reports are available after discharge.</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function LabTests({ onOpenResult }) {
  const q = useApi('/me/lab');
  return (
    <Section q={q} empty="No lab tests found." emptyIcon="flask">
      {(rows) => <LabTestList rows={rows} onOpenResult={onOpenResult} />}
    </Section>
  );
}

function LabTestList({ rows, onOpenResult }) {
  const since = useAuth().user?.since;
  const f = useListFilter(rows, { dateOf: labDate, textOf: labText, pageSize: 20 });
  const groups = groupBy(f.filtered, 'orderId');
  return (
    <>
      <p className="hint">
        <Icon name="info" size={16} />
        Tap a test marked “Report ready” to see its results. Results appear once the laboratory has approved
        them. Full lab charts for admissions are under “Hospital stays”.
      </p>
      <FilterBar bar={f.bar} placeholder="Search test, doctor or lab number" shown={f.filtered.length} total={rows.length} unit="tests" />
      {f.filtered.length === 0 ? <NoMatches onClear={f.bar.reset} /> : (
          <ul className="list">
            {groups.slice(0, f.limit).map((group) => (
              <li key={group[0].orderId} className="item item-stack">
                <div className="group-head">
                  <span className="mini-icon tone-ok"><Icon name="flask" size={16} /></span>
                  <div>
                    <strong>{fmtDateTime(group[0].orderDate)}</strong>
                    <span className="muted small block">
                      {[visitLabel(group[0]), `Dr. ${group[0].doctor || '—'}`, group[0].labNo && `Lab No ${group[0].labNo}`]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </div>
                </div>
                <ul className="plain test-list">
                  {group.map((t) =>
                    VIEWABLE.has(t.status) ? (
                      <li key={t.itemId}>
                        <button type="button" className="test-row test-open" onClick={() => onOpenResult(t.itemId)}>
                          <span>
                            {t.testName}
                            {t.final && <NewBadge date={t.approvedDate || t.orderDate} since={since} />}
                            {t.testGroup && <span className="muted small block">{t.testGroup}</span>}
                          </span>
                          <span className="test-actions">
                            <StatusBadge status={t.status} />
                            <span className="view-link">
                              View result
                              <Icon name="chevronRight" size={16} />
                            </span>
                          </span>
                        </button>
                      </li>
                    ) : (
                      <li key={t.itemId} className="test-row">
                        <span>
                          {t.testName}
                          {t.testGroup && <span className="muted small block">{t.testGroup}</span>}
                        </span>
                        <StatusBadge status={t.status} />
                      </li>
                    ),
                  )}
                </ul>
              </li>
            ))}
          </ul>
      )}
      <ShowMore shown={Math.min(f.limit, groups.length)} total={groups.length} onMore={f.showMore} unit="more orders" />
    </>
  );
}

const MODALITY = {
  CT: 'CT scan', MR: 'MRI', US: 'Ultrasound', DX: 'X-ray', CR: 'X-ray', XA: 'Angiography',
  MG: 'Mammography', NM: 'Nuclear medicine', PT: 'PET scan', RF: 'Fluoroscopy', OT: 'Imaging',
};

// Scan states: "Report ready" (a finalised PDF report they can open), "Report viewing unavailable"
// (finalised, but only as a Word file, which the portal never opens) or "In progress" (not reported yet).

// Group scans by calendar day (YYYY-MM-DD), keeping the newest-first order.
function byDay(rows, dateOf) {
  const map = new Map();
  for (const r of rows) {
    const day = String(dateOf(r) ?? '').slice(0, 10) || 'unknown';
    if (!map.has(day)) map.set(day, []);
    map.get(day).push(r);
  }
  return [...map.entries()];
}

function dayHead(day, count) {
  return (
    <div className="group-head">
      <span className="mini-icon tone-info"><Icon name="scan" size={16} /></span>
      <div>
        <strong>{day === 'unknown' ? 'Date not recorded' : fmtDate(day)}</strong>
        <span className="muted small block">{count} {count === 1 ? 'scan' : 'scans'}</span>
      </div>
    </div>
  );
}

function ScanName({ title, kind, showKind, sub, badge }) {
  return (
    <span>
      {title}
      {badge}
      {showKind && <span className="chip chip-plain scan-kind">{kind}</span>}
      {sub && <span className="muted small block">{sub}</span>}
    </span>
  );
}

// Scan studies from PACS Connect, one card per day.
function ScanReports({ studies, onOpen }) {
  const since = useAuth().user?.since;
  const f = useListFilter(studies, { dateOf: scanDate, textOf: scanText, pageSize: 20 });
  if (!studies.length) return <Empty icon="scan">No scans found.</Empty>;
  const days = byDay(f.filtered, (s) => s.studyDate);
  return (
    <>
    <FilterBar bar={f.bar} placeholder="Search scan, type or radiologist" shown={f.filtered.length} total={studies.length} unit="scans" />
    {f.filtered.length === 0 ? <NoMatches onClear={f.bar.reset} /> : (
    <ul className="list">
      {days.slice(0, f.limit).map(([day, group]) => (
        <li key={day} className="item item-stack">
          {dayHead(day, group.length)}
          <ul className="plain test-list">
            {group.map((s) => {
              const kind = MODALITY[s.modality] || s.modality || 'Scan';
              const title = s.description || kind;
              const sub = [s.studyTime && fmtTime(s.studyTime), s.final && s.reportedBy && `Reported by ${s.reportedBy}`]
                .filter(Boolean)
                .join(' · ');
              const name = <ScanName title={title} kind={kind} showKind={Boolean(s.description && s.modality)} sub={sub} badge={s.final && <NewBadge date={`${s.studyDate}T${s.studyTime || '00:00'}`} since={since} />} />;
              return s.final ? (
                <li key={s.studyUid}>
                  <button
                    type="button"
                    className="test-row test-open"
                    // Radiology reports are shown without the watermark.
                    onClick={() => onOpen({ url: `/api/v1/me/scans/reports/${encodeURIComponent(s.studyUid)}`, title: `${title} · ${fmtDate(s.studyDate)}`, watermark: false })}
                  >
                    {name}
                    <span className="test-actions">
                      <StatusBadge status="Report ready" />
                      <span className="view-link">
                        View report
                        <Icon name="chevronRight" size={16} />
                      </span>
                    </span>
                  </button>
                </li>
              ) : (
                <li key={s.studyUid} className={`test-row ${s.status === 'Report viewing unavailable' ? 'test-row-note' : ''}`}>
                  <span>
                    {name}
                    {s.status === 'Report viewing unavailable' && (
                      <span className="muted small block">Report finalised. Please ask at the radiology department.</span>
                    )}
                  </span>
                  <StatusBadge status={s.status || 'In progress'} />
                </li>
              );
            })}
          </ul>
        </li>
      ))}
    </ul>
    )}
    <ShowMore shown={Math.min(f.limit, days.length)} total={days.length} onMore={f.showMore} unit="more days" />
    </>
  );
}

// Scan orders from the HIS, used only if PACS Connect is not configured. No report can be opened from
// here, so every order shows "In progress"; cancelled orders are left out.
function ScanOrders() {
  const q = useApi('/me/radiology');
  const visible = (rows) => rows.filter((r) => r.status !== 'Cancelled');
  return (
    <Section q={q} isEmpty={(rows) => visible(rows).length === 0} empty="No scans or X-rays found." emptyIcon="scan">
      {(rows) => <ScanOrderList rows={visible(rows)} />}
    </Section>
  );
}

function ScanOrderList({ rows }) {
  const f = useListFilter(rows, { dateOf: orderDate, textOf: orderText, pageSize: 20 });
  const days = byDay(f.filtered, (r) => r.orderDate);
  return (
    <>
      <FilterBar bar={f.bar} placeholder="Search scan or doctor" shown={f.filtered.length} total={rows.length} unit="scans" />
      {f.filtered.length === 0 ? <NoMatches onClear={f.bar.reset} /> : (
        <ul className="list">
          {days.slice(0, f.limit).map(([day, group]) => (
            <li key={day} className="item item-stack">
              {dayHead(day, group.length)}
              <ul className="plain test-list">
                {group.map((r) => (
                  <li key={r.itemId} className="test-row">
                    <ScanName
                      title={r.studyName}
                      sub={[fmtTime(r.orderDate), visitLabel(r), `Dr. ${r.doctor || '—'}`].filter(Boolean).join(' · ')}
                    />
                    <StatusBadge status="In progress" />
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      <ShowMore shown={Math.min(f.limit, days.length)} total={days.length} onMore={f.showMore} unit="more days" />
    </>
  );
}

function Scans({ onOpen }) {
  const q = useApi('/me/scans/reports');
  const pacsOff = q.error?.code === 'REPORTS_NOT_CONFIGURED';
  return (
    <div className="scan-sections">
      <p className="hint">
        <Icon name="info" size={16} />
        A scan shows “Report ready” once the radiologist has finalised its report. Tap “View report” to read it.
        {q.data?.some((s) => s.status === 'Report viewing unavailable') &&
          ' Some finalised reports cannot be viewed in the portal yet: they show “Report viewing unavailable”.'}
      </p>
      {q.loading && <Loading label="Loading scans…" />}
      {q.error && !pacsOff && <ErrorState error={q.error} onRetry={q.reload} />}
      {q.data && <ScanReports studies={q.data} onOpen={onOpen} />}
      {pacsOff && <ScanOrders />}
    </div>
  );
}

export default function Reports() {
  const [viewing, setViewing] = useState(null);
  const [result, setResult] = useState(null);
  return (
    <>
      <PageHeader title="Reports" subtitle="Lab tests, scans, physiotherapy and documents from your hospital stays" />
      <Tabs
        tabs={[
          { id: 'stays', label: 'Hospital stays', icon: 'bed', render: () => <Stays onOpen={setViewing} /> },
          { id: 'lab', label: 'Lab tests', icon: 'flask', render: () => <LabTests onOpenResult={setResult} /> },
          { id: 'scans', label: 'Scans & X-rays', icon: 'scan', render: () => <Scans onOpen={setViewing} /> },
          { id: 'physio', label: 'Physiotherapy', icon: 'activity', render: () => <Physio /> },
        ]}
      />
      {result && <LabResult itemId={result} onClose={() => setResult(null)} />}
      {viewing && (
        <LoadBoundary onClose={() => setViewing(null)}>
          <Suspense fallback={<div className="viewer"><Loading label="Opening report…" /></div>}>
          {viewing.kind === 'summary' && <SummaryViewer ipId={viewing.ipId} title={viewing.title} onClose={() => setViewing(null)} />}
          {viewing.kind === 'labChart' && <StayLabChart ipId={viewing.ipId} title={viewing.title} onClose={() => setViewing(null)} />}
          {!viewing.kind && <PdfViewer url={viewing.url} title={viewing.title} watermark={viewing.watermark !== false} onClose={() => setViewing(null)} />}
        </Suspense>
        </LoadBoundary>
      )}
    </>
  );
}
