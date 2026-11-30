import { STORE_MODELS } from './models.js';

// Reading the copy. Records come back exactly as the page shows them (`data`), in page order (`seq`).
// Removed records (no longer in HIS) are never returned. Always filtered by the patient.

function model(collection) {
  const m = STORE_MODELS[collection];
  if (!m) throw new Error(`Unknown store collection ${collection}`);
  return m;
}

export async function storeList(collection, patId) {
  const docs = await model(collection).find({ patId: Number(patId), removedAt: null }, { data: 1 }).sort({ seq: 1 }).lean();
  return docs.map((d) => d.data);
}

// One record by its id, only if it belongs to this patient. Returns the whole document (data and extras).
export async function storeDoc(collection, id, patId) {
  return model(collection).findOne({ _id: String(id), patId: Number(patId), removedAt: null }).lean();
}
