import { useLocation } from 'react-router-dom';
import { useApi } from '../useApi.js';
import { Icon } from './icons.jsx';
import { fmtDateTime } from '../format.js';

// "Records updated ..." when the portal shows its own copy of the hospital records instead of reading the
// hospital system live (docs/data-store-plan.md). Nothing is shown when the records are read live.
export default function RecordsNote() {
  const { pathname } = useLocation();
  const q = useApi(pathname === '/more' ? null : '/me/records-status');
  const s = q.data;
  if (!s || s.source !== 'copy' || (!s.updatedAt && !s.refreshing)) return null;
  return (
    <p className="records-note" role="status">
      <Icon name={s.refreshing ? 'clock' : 'check'} size={14} />
      {s.refreshing ? 'Updating your records…' : `Records updated ${fmtDateTime(s.updatedAt)}`}
    </p>
  );
}
