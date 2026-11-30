import { useState } from 'react';
import { useApi } from '../useApi.js';
import { NewBadge, PageHeader, Section, Tabs, Loading, ErrorState, VisitType } from '../components/ui.jsx';
import { useAuth } from '../auth.jsx';
import { Icon } from '../components/icons.jsx';
import { fmtDate, fmtMoney } from '../format.js';
import { useListFilter, FilterBar, ShowMore, NoMatches } from '../components/Filters.jsx';

const billDate = (b) => b.date;
const billText = (b) => [b.billNo, b.type === 'IP' ? 'inpatient' : 'outpatient', b.cancelled ? 'cancelled' : '', Number(b.outstanding) > 0 ? 'due' : ''];
const receiptDate = (r) => r.date;
const receiptText = (r) => [r.type, r.receiptNo, r.payMode, r.forText, r.status];

function BillLines({ bill }) {
  const q = useApi(`/me/bills/${bill.type}/${bill.billId}`);
  if (q.loading) return <Loading label="Loading bill items…" />;
  if (q.error) return <ErrorState error={q.error} onRetry={q.reload} />;
  // Group IP bill lines by category (room, pharmacy, lab…).
  const groups = new Map();
  for (const l of q.data) {
    const k = l.category || 'Other';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(l);
  }
  return (
    <div className="bill-lines">
      {[...groups.entries()].map(([cat, lines]) => (
        <div key={cat} className="table-wrap">
          <div className="bill-cat">{cat}</div>
          <table className="table">
            <thead>
              <tr>
                <th>Item</th>
                <th className="num col-qty">Qty</th>
                <th className="num col-amt">Amount</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.lineId}>
                  <td>
                    {l.service || 'Service'}
                    {l.date && <span className="muted small block">{fmtDate(l.date)}</span>}
                  </td>
                  <td className="num">{l.qty ?? ''}</td>
                  <td className="num">{fmtMoney(l.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

// How a bill was settled: money paid, deposit adjusted, insurance/scheme. Shown only when known.
function Settled({ b }) {
  const parts = [
    b.paid > 0 && `Paid ${fmtMoney(b.paid)}`,
    b.fromDeposit > 0 && `From deposit ${fmtMoney(b.fromDeposit)}`,
    b.insurance > 0 && `Insurance / scheme ${fmtMoney(b.insurance)}`,
  ].filter(Boolean);
  if (!parts.length) return null;
  return (
    <span className="settled">
      <Icon name="check" size={14} />
      {parts.join(' · ')}
    </span>
  );
}

function BillList() {
  const q = useApi('/me/bills');
  return (
    <Section q={q} empty="No bills found." emptyIcon="receipt">
      {(bills) => <BillRows bills={bills} />}
    </Section>
  );
}

function BillRows({ bills }) {
  const since = useAuth().user?.since;
  const [open, setOpen] = useState(null);
  const f = useListFilter(bills, { dateOf: billDate, textOf: billText });
  const shown = f.filtered.slice(0, f.limit);
  return (
    <>
      <FilterBar bar={f.bar} placeholder="Search bill number" shown={f.filtered.length} total={bills.length} unit="bills" />
      {f.filtered.length === 0 ? <NoMatches onClear={f.bar.reset} /> : (
        <ul className="list">
          {shown.map((b) => {
            const key = `${b.type}-${b.billId}`;
            const isOpen = open === key;
            return (
              <li key={key} className={`item item-stack ${isOpen ? 'item-open' : ''}`}>
                <button type="button" className="row-button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : key)}>
                  <VisitType type={b.type} />
                  <span className="item-main">
                    <span className="item-title">
                      Bill {b.billNo}
                      <NewBadge date={b.date} since={since} />
                      {b.cancelled ? <span className="badge badge-muted">Cancelled</span> : null}
                      {Number(b.outstanding) > 0 && <span className="badge badge-danger">Due {fmtMoney(b.outstanding)}</span>}
                    </span>
                    <span className="meta">
                      <span>{fmtDate(b.date)}</span>
                      {b.ipNo && <span>{b.ipNo}</span>}
                      {b.type === 'IP' && b.netAmount != null && b.total !== b.netAmount && (
                        <span>Before concession {fmtMoney(b.total)}</span>
                      )}
                    </span>
                    {!b.cancelled && <Settled b={b} />}
                  </span>
                  <span className="amount-col">
                    <span className={`amount ${b.cancelled ? 'amount-void' : ''}`}>{fmtMoney(b.netAmount ?? b.total)}</span>
                    <span className="expand">
                      {isOpen ? 'Hide items' : 'View items'}
                      <Icon name="chevronDown" size={16} className={isOpen ? 'flip' : ''} />
                    </span>
                  </span>
                </button>
                {isOpen && <BillLines bill={b} />}
              </li>
            );
          })}
        </ul>
      )}
      <ShowMore shown={shown.length} total={f.filtered.length} onMore={f.showMore} unit="more bills" />
    </>
  );
}

// Pharmacy: paid OP counter bills and medicines issued during hospital stays (free OP counter
// medicines are on the Medicines page).
const pharmDate = (b) => b.date;
const pharmText = (b) => [b.store, b.ipNo, b.kind === 'stay' ? 'hospital stay' : 'counter', ...b.medicines.map((m) => m.medicine)];
const medName = (m) => [String(m.medicine || '').trim(), String(m.strength || '').trim() && `${String(m.strength).trim()} ${String(m.strengthUnit || '').trim()}`.trim()].filter(Boolean).join(' ');

function stayNote(b) {
  if (b.kind !== 'stay') return 'Paid at counter';
  return `${b.ipNo || 'Hospital stay'} · on the stay bill`;
}

function PharmacyBills() {
  const q = useApi('/me/pharmacy-bills');
  return (
    <>
      <p className="hint">
        <Icon name="info" size={16} />
        Medicines bought at the pharmacy counter, and medicines given during your hospital stays (these are part of
        the stay's bill). Free medicines from the OP pharmacy are on the Medicines page.
      </p>
      <Section q={q} empty="No pharmacy bills found." emptyIcon="pill">
        {(bills) => <PharmacyRows bills={bills} />}
      </Section>
    </>
  );
}

function PharmacyRows({ bills }) {
  const since = useAuth().user?.since;
  const [open, setOpen] = useState(null);
  const f = useListFilter(bills, { dateOf: pharmDate, textOf: pharmText });
  const shown = f.filtered.slice(0, f.limit);
  return (
    <>
      <FilterBar bar={f.bar} placeholder="Search medicine or IP number" shown={f.filtered.length} total={bills.length} unit="pharmacy bills" />
      {f.filtered.length === 0 ? <NoMatches onClear={f.bar.reset} /> : (
        <ul className="list">
          {shown.map((b) => {
            const isOpen = open === b.issueId;
            return (
              <li key={b.issueId} className={`item item-stack ${isOpen ? 'item-open' : ''}`}>
                <button type="button" className="row-button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : b.issueId)}>
                  <span className="mini-icon tone-brand"><Icon name="pill" size={16} /></span>
                  <span className="item-main">
                    <span className="item-title">
                      {b.kind === 'stay' ? 'Medicines during stay' : 'Pharmacy bill'}
                      <NewBadge date={b.date} since={since} />
                      {b.kind === 'counter' && b.amount === 0 && <span className="badge badge-ok">Free</span>}
                    </span>
                    <span className="meta">
                      <span>{fmtDate(b.date)}</span>
                      {b.store && <span>{b.store}</span>}
                      <span>{stayNote(b)}</span>
                      <span>{b.medicines.length} {b.medicines.length === 1 ? 'item' : 'items'}</span>
                    </span>
                  </span>
                  <span className="amount-col">
                    <span className="amount">{fmtMoney(b.amount)}</span>
                    {b.concession > 0 && <span className="muted small">MRP {fmtMoney(b.mrpValue)}</span>}
                    <span className="expand">
                      {isOpen ? 'Hide items' : 'View items'}
                      <Icon name="chevronDown" size={16} className={isOpen ? 'flip' : ''} />
                    </span>
                  </span>
                </button>
                {isOpen && (
                  <div className="bill-lines table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Medicine</th>
                          <th className="num col-qty">Qty</th>
                          <th className="num col-amt">Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {b.medicines.map((m) => (
                          <tr key={m.lineId}>
                            <td>
                              {medName(m)}
                              {m.form && <span className="muted small block">{String(m.form).trim().toLowerCase().replace(/^./, (c) => c.toUpperCase())}</span>}
                            </td>
                            <td className="num">{m.qty}</td>
                            <td className="num">{fmtMoney(m.amount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {b.concession > 0 && (
                      <p className="muted small bill-conc">
                        {b.amount === 0 ? `Given free (MRP ${fmtMoney(b.mrpValue)})` : `Concession ${fmtMoney(b.concession)} on MRP ${fmtMoney(b.mrpValue)}`}
                      </p>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <ShowMore shown={shown.length} total={f.filtered.length} onMore={f.showMore} unit="more pharmacy bills" />
    </>
  );
}

function Receipts() {
  const q = useApi('/me/receipts');
  return (
    <Section q={q} empty="No payments found." emptyIcon="wallet">
      {(rows) => <ReceiptRows rows={rows} />}
    </Section>
  );
}

function ReceiptRows({ rows: all }) {
  const f = useListFilter(all, { dateOf: receiptDate, textOf: receiptText, pageSize: 50 });
  const rows = f.filtered.slice(0, f.limit);
  return (
    <>
      <FilterBar bar={f.bar} placeholder="Search receipt, bill or IP number" shown={f.filtered.length} total={all.length} unit="payments" />
      {f.filtered.length === 0 ? <NoMatches onClear={f.bar.reset} /> : (
        <div className="table-card table-wrap">
          <table className="table pay-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Payment</th>
                <th>For</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td className="nowrap pay-date">{fmtDate(r.date)}</td>
                  <td className="pay-what">
                    {r.type}
                    <span className="muted small block">
                      {[r.receiptNo && `Receipt ${r.receiptNo}`, r.payMode].filter(Boolean).join(' · ')}
                    </span>
                  </td>
                  <td className="pay-for">
                    {r.forText}
                    {r.status && <span className="muted small block">{r.status}</span>}
                  </td>
                  <td className="num strong pay-amt">{fmtMoney(r.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ShowMore shown={rows.length} total={f.filtered.length} onMore={f.showMore} unit="more payments" />
    </>
  );
}

export default function Bills() {
  return (
    <>
      <PageHeader title="Bills & payments" subtitle="Hospital bills and the payments you have made" />
      <Tabs
        tabs={[
          { id: 'bills', label: 'Bills', icon: 'receipt', render: () => <BillList /> },
          { id: 'receipts', label: 'Payments', icon: 'wallet', render: () => <Receipts /> },
          { id: 'pharmacy', label: 'Pharmacy', icon: 'pill', render: () => <PharmacyBills /> },
        ]}
      />
      <p className="hint hint-foot">
        <Icon name="info" size={16} />
        For billing questions, contact the billing desk.
      </p>
    </>
  );
}
