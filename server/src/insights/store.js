import mongoose from 'mongoose';
import { isAuditStoreReady } from '../audit.js';

// AI Health Insights records in the portal's own MongoDB (never in the HIS):
//  - consent: whether the patient agreed to have their de-identified results analysed by the AI service;
//  - analyses: the AI's explanation (English, and Tamil when translated), so it is shown again without
//    another AI call until the patient's records change. Only the latest few per patient are kept.
//    The records sent to the AI are not stored, only a hash to tell whether they have changed.

const consentSchema = new mongoose.Schema(
  {
    patId: { type: Number, required: true, unique: true },
    agreed: { type: Boolean, required: true },
    agreedAt: Date,
    withdrawnAt: Date,
    // Fresh AI analyses today (IST day), for the daily limit. Kept here, not counted from the saved
    // analyses, so withdrawing (which deletes them) and agreeing again does not reset the limit.
    runDay: String,
    runCount: Number,
  },
  { versionKey: false },
);
const Consent = mongoose.models.InsightConsent || mongoose.model('InsightConsent', consentSchema, 'insightConsents');

const analysisSchema = new mongoose.Schema(
  {
    patId: { type: Number, required: true, index: true },
    createdAt: { type: Date, default: Date.now },
    day: String, // IST day, for the daily limit
    viewHash: String,
    model: String,
    en: Object,
    ta: Object,
    usage: Object,
    ms: Number,
    dropped: [String],
  },
  { versionKey: false },
);
const Analysis = mongoose.models.InsightAnalysis || mongoose.model('InsightAnalysis', analysisSchema, 'insightAnalyses');

const KEEP_PER_PATIENT = 3;

export const storeReady = () => isAuditStoreReady();

export async function getConsent(patId) {
  if (!storeReady()) return null;
  return Consent.findOne({ patId }, { _id: 0 }).lean();
}

export async function setConsent(patId, agreed) {
  const now = new Date();
  const update = agreed ? { agreed: true, agreedAt: now, withdrawnAt: null } : { agreed: false, withdrawnAt: now };
  await Consent.updateOne({ patId }, { $set: update }, { upsert: true });
  // Withdrawing consent also removes the saved explanations.
  if (!agreed) await Analysis.deleteMany({ patId });
  return getConsent(patId);
}

export async function latestAnalysis(patId) {
  if (!storeReady()) return null;
  return Analysis.findOne({ patId }, { _id: 0, patId: 0 }).sort({ createdAt: -1 }).lean();
}

export async function countToday(patId, day) {
  const c = await Consent.findOne({ patId }, { runDay: 1, runCount: 1 }).lean();
  return c?.runDay === day ? c.runCount || 0 : 0;
}

export async function saveAnalysis(patId, doc) {
  await Analysis.create({ patId, ...doc });
  const c = await Consent.findOne({ patId }, { runDay: 1, runCount: 1 }).lean();
  const runCount = c?.runDay === doc.day ? (c.runCount || 0) + 1 : 1;
  await Consent.updateOne({ patId }, { $set: { runDay: doc.day, runCount } });
  const old = await Analysis.find({ patId }, { _id: 1 }).sort({ createdAt: -1 }).skip(KEEP_PER_PATIENT).lean();
  if (old.length) await Analysis.deleteMany({ _id: { $in: old.map((o) => o._id) } });
}
