import { createHash } from 'node:crypto';

// Records from the sync modules -> store documents. A record is { _id, date, data, ...extra }, where
// `data` is exactly what the page shows today, so a page reading the copy gets the same object.

// A change fingerprint (not a security control): equal records give equal hashes. 128 bits of SHA-256 in
// base64url (22 characters) is plenty to tell a changed record, and saves space on ~15 million records.
export function dataHash(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest().subarray(0, 16).toString('base64url');
}

// One patient's records, in page order -> documents. seq is the position in that order.
export function finishDocs(patId, records) {
  return records.map(({ _id, date, data, ...extra }, seq) => ({
    _id,
    patId: Number(patId),
    seq,
    date: date == null ? null : String(date),
    data,
    ...extra,
    hash: dataHash({ data, seq, extra }),
  }));
}

// Map of patId -> list -> Map of patId -> records, one record per list item.
export function recordsOf(byPatientMap, toRecord) {
  const out = new Map();
  for (const [patId, list] of byPatientMap) out.set(patId, list.map((item) => toRecord(item, patId)));
  return out;
}
