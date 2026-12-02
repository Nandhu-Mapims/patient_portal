import mongoose from 'mongoose';
import { SyncState } from './store/models.js';

// The HIS switch on the monitor page (/monitor). Kept in MongoDB, so the API, the sync worker and any
// command-line run see the same setting. While it is off, hisQuery refuses every query: pages read only the
// portal's copy and the worker pauses, as if HIS were closed. Each process re-reads it at most every
// CACHE_MS; until MongoDB is reachable it keeps the last value it read (at start: connected).

const KEY = 'control:his';
export const CACHE_MS = 5000;

let cached = { connected: true, changedAt: null, changedBy: null };
let readAt = 0;

export async function hisSwitch({ fresh = false } = {}) {
  if (!fresh && Date.now() - readAt < CACHE_MS) return cached;
  if (mongoose.connection.readyState !== 1) return cached;
  try {
    const doc = await SyncState.findById(KEY).lean();
    cached = { connected: doc?.connected !== false, changedAt: doc?.changedAt ?? null, changedBy: doc?.changedBy ?? null };
    readAt = Date.now();
  } catch {
    /* keep the last value */
  }
  return cached;
}

export async function hisConnected() {
  return (await hisSwitch()).connected;
}

// `by` is a short label for the log (e.g. the address it was changed from), never patient data.
export async function setHisConnected(connected, by = null) {
  const doc = { connected: Boolean(connected), changedAt: new Date(), changedBy: by };
  await SyncState.updateOne({ _id: KEY }, { $set: doc }, { upsert: true });
  cached = doc;
  readAt = Date.now();
  return doc;
}
