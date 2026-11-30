import mongoose from 'mongoose';
import { SyncState } from '../store/models.js';
import { SyncQueue } from '../sync/queue.js';
import { sourceFor } from './index.js';
import { toIstString } from '../lastSeen.js';

// For the "Records updated ..." note. The copy is current as of the sync worker's last change scan: anything
// that changed in HIS since then is found by the next scan (docs/data-store-plan.md, section 6). A patient
// waiting in the worker's queue (e.g. just signed in) is being refreshed. Times only, no patient data.
export async function recordsStatus(patId, { usesCopy }) {
  if (!usesCopy || mongoose.connection.readyState !== 1) return { source: 'live' };
  if ((await sourceFor('visits', patId)) !== 'store') return { source: 'live' };
  const [scan, queued] = await Promise.all([
    SyncState.findById('changes:watermarks', { updatedAt: 1 }).lean(),
    SyncQueue.exists({ _id: Number(patId) }),
  ]);
  // IST local time, like every HIS date the pages format.
  return { source: 'copy', updatedAt: scan?.updatedAt ? toIstString(scan.updatedAt) : null, refreshing: Boolean(queued) };
}
