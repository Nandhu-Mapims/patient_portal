import mongoose from 'mongoose';
import { isAuditStoreReady } from './audit.js';

// When each patient last signed in, so the portal can point out what is new since then.
// One small record per patient (identifiers and times only, no medical content).
const lastSeenSchema = new mongoose.Schema(
  {
    patId: { type: Number, required: true, unique: true },
    lastSignInAt: { type: Date, required: true },
  },
  { versionKey: false },
);
export const LastSeen = mongoose.model('LastSeen', lastSeenSchema, 'patientLastSeen');

// The last sign-in without recording a new one (admin page; the read-only admin view).
export async function lastSignIn(patId) {
  if (!isAuditStoreReady()) return null;
  return (await LastSeen.findOne({ patId: Number(patId) }, { lastSignInAt: 1 }).lean())?.lastSignInAt ?? null;
}

// Records this sign-in and returns the previous one (a Date), or null for a first sign-in or when the
// store is unavailable (the portal then simply shows no "new" markers).
export async function recordSignIn(patId) {
  if (!isAuditStoreReady()) return null;
  try {
    const before = await LastSeen.findOneAndUpdate(
      { patId },
      { $set: { lastSignInAt: new Date() } },
      { upsert: true, new: false, lean: true },
    );
    return before?.lastSignInAt ?? null;
  } catch (err) {
    console.error('[lastSeen] update failed:', err.message);
    return null;
  }
}

// HIS timestamps are IST without a zone ("2026-11-04T15:20:00"); compare in the same form.
export function toIstString(date) {
  if (!date) return null;
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 19);
}

// True when a HIS / PACS date-time is after the previous sign-in.
export function isAfter(hisDate, sinceIst) {
  if (!sinceIst || !hisDate) return false;
  return String(hisDate).replace(' ', 'T').slice(0, 19) > sinceIst;
}
