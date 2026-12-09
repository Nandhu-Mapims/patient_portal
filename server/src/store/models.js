import mongoose from 'mongoose';

// The portal's own copy of HIS records (docs/data-store-plan.md). Every collection holds the same
// envelope, so the sync code is shared:
//   _id        source + source key, e.g. 'op:1234567' (re-copying a record overwrites it)
//   patId      HIS iPat_id
//   seq        position in the patient's list as the page shows it (pages read in this order)
//   date       as HIS stores it (local time, never converted), for reading and checks
//   data       exactly the object the portal page shows today
//   hash       fingerprint of data, seq and any extra fields: unchanged records are not rewritten
//   syncedAt   when this record was last written
//   removedAt  set when HIS stops returning the record (cancelled, deactivated); hidden, not deleted
// Some collections keep extra fields beside data (patients: uhid, dead, find; labResults: trend;
// dischargeSummaries: html). Only the sync worker writes these collections. HIS is only ever read.

const envelope = {
  _id: { type: String, required: true },
  patId: { type: Number, required: true },
  seq: { type: Number, default: 0 },
  date: String,
  data: { type: mongoose.Schema.Types.Mixed, required: true },
  hash: { type: String, required: true },
  syncedAt: { type: Date, required: true },
  removedAt: { type: Date, default: null },
};

function recordModel(name, collection, indexes = []) {
  if (mongoose.models[name]) return mongoose.models[name];
  const schema = new mongoose.Schema(envelope, { versionKey: false, minimize: false, strict: false });
  schema.index({ patId: 1, seq: 1 });
  for (const ix of indexes) (Array.isArray(ix) ? schema.index(...ix) : schema.index(ix));
  return mongoose.model(name, schema, collection);
}

// collection name -> model. The names are also the keys sync modules return their records under.
export const STORE_MODELS = {
  // find.*: the admin page's search (src/admin/searchFields.js); date: registrations per day.
  patients: recordModel('StorePatient', 'patients', [{ uhid: 1 }, { 'find.mobile': 1 }, { 'find.name': 1 }, { date: 1 }]),
  // visitNo: the admin search by OP / IP number; date and dischargeDate: the hospital activity dashboard.
  visits: recordModel('StoreVisit', 'visits', [
    { 'data.visitNo': 1 }, { date: 1 },
    [{ 'data.dischargeDate': 1 }, { partialFilterExpression: { 'data.type': 'IP' } }],
  ]),
  labTests: recordModel('StoreLabTest', 'labTests', [{ date: 1 }]),
  labResults: recordModel('StoreLabResult', 'labResults'),
  bloodGroups: recordModel('StoreBloodGroup', 'bloodGroups'),
  scanOrders: recordModel('StoreScanOrder', 'scanOrders', [{ date: 1 }]),
  prescriptions: recordModel('StorePrescription', 'prescriptions'),
  freeMedicines: recordModel('StoreFreeMedicine', 'freeMedicines'),
  pharmacyBills: recordModel('StorePharmacyBill', 'pharmacyBills'),
  bills: recordModel('StoreBill', 'bills'),
  billLines: recordModel('StoreBillLines', 'billLines'),
  receipts: recordModel('StoreReceipt', 'receipts'),
  insurance: recordModel('StoreInsurance', 'insurance'),
  surgeries: recordModel('StoreSurgery', 'surgeries'),
  physio: recordModel('StorePhysio', 'physio'),
  stayDetails: recordModel('StoreStayDetails', 'stayDetails'),
  dischargeSummaries: recordModel('StoreDischargeSummary', 'dischargeSummaries'),
  photos: recordModel('StorePhoto', 'photos'),
  insightRecords: recordModel('StoreInsightRecord', 'insightRecords'),
};

export const StorePatient = STORE_MODELS.patients;
export const StoreVisit = STORE_MODELS.visits;

// Sync progress per job and coverage per module: ids, counts, errors. Never patient data.
const syncStateSchema = new mongoose.Schema({ _id: String }, { versionKey: false, strict: false });
export const SyncState = mongoose.models.SyncState || mongoose.model('SyncState', syncStateSchema, 'syncState');
