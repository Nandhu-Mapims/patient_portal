import { hisQuery } from '../his/client.js';
import { sqlInt, byPatient } from '../his/sql.js';
import { listProfiles, bloodGroupsByPatient, photosByPatient, photoBytes } from '../his/queries/patient.js';
import { listVisitsInScope } from '../his/queries/visits.js';
import { labTestsByPatient } from '../his/queries/lab.js';
import { labResultsForTests } from '../his/queries/labResults.js';
import { radiologyByPatient } from '../his/queries/radiology.js';
import { prescriptionsByPatient } from '../his/queries/prescriptions.js';
import { freeMedicinesByPatient, pharmacyBillsByPatient } from '../his/queries/pharmacy.js';
import { billsByPatient, billLinesByPatient, receiptsByPatient } from '../his/queries/billing.js';
import { insuranceByPatient } from '../his/queries/insurance.js';
import { surgeriesByPatient } from '../his/queries/surgery.js';
import { physioByPatient } from '../his/queries/physio.js';
import { stayDetailsByPatient } from '../his/queries/stay.js';
import { dischargeSummariesByPatient, summaryIsFinal } from '../his/queries/discharge.js';
import { vitalsByPatient, medicineGenericsByPatient, diagnosisCodesByPatient, billedPackagesByPatient } from '../insights/queries.js';
import { addMonths, todayIst, LAB_MONTHS } from '../insights/snapshot.js';
import { recordsOf } from '../store/docs.js';
import { sanitizeHtml } from '../store/sanitize.js';
import { patientExtras } from '../admin/searchFields.js';

// What the sync worker copies (docs/data-store-plan.md, sections 4-5). Each module loads one scope (one
// patient, or an iPat_id range) with the same query functions the pages use, and returns its records per
// collection: { collection: Map of patId -> [{ _id, date, data, ...extra }] } in page order.
// `batch` is the default number of patient ids per backfill query for the module.

const single = (map, toRecord) => new Map([...map].map(([patId, value]) => [patId, [toRecord(value, patId)]]));

export const MODULES = {
  patients: {
    batch: 5000,
    async load(scope) {
      const rows = await listProfiles(scope);
      const map = new Map();
      for (const { dead, ...data } of rows) {
        // Extra fields beside data: uhid and dead for sign-in, find for the admin page's search.
        map.set(Number(data.patId), [{ _id: `pat:${data.patId}`, date: data.registeredOn, data, ...patientExtras(data, dead) }]);
      }
      return { patients: map };
    },
  },

  visits: {
    batch: 5000,
    async load(scope) {
      const map = byPatient(await listVisitsInScope(scope));
      return { visits: recordsOf(map, (v) => ({ _id: `${v.type === 'IP' ? 'ip' : 'op'}:${v.id}`, date: v.date, data: v })) };
    },
  },

  // Lab tests, each test's result sheet (with the points for trend charts) and the blood group.
  lab: {
    batch: 2000,
    async load(scope) {
      const tests = await labTestsByPatient(scope);
      const results = await labResultsForTests([...tests.values()].flat());
      const groups = await bloodGroupsByPatient(scope);
      return {
        labTests: recordsOf(tests, (t) => ({ _id: `lab:${t.itemId}`, date: t.orderDate, data: t })),
        labResults: recordsOf(tests, (t) => {
          const r = results.get(t.itemId);
          return { _id: `labres:${t.itemId}`, date: t.orderDate, data: r.result, trend: r.trend };
        }),
        bloodGroups: single(groups, (g, patId) => ({ _id: `bg:${patId}`, date: g.testedOn, data: g })),
      };
    },
  },

  scans: {
    batch: 5000,
    async load(scope) {
      const map = await radiologyByPatient(scope);
      return { scanOrders: recordsOf(map, (r) => ({ _id: `rad:${r.itemId}`, date: r.orderDate, data: r })) };
    },
  },

  medicines: {
    batch: 5000,
    async load(scope) {
      const [rx, free] = await Promise.all([prescriptionsByPatient(scope), freeMedicinesByPatient(scope)]);
      return {
        prescriptions: recordsOf(rx, (p) => ({ _id: `rx:${p.presId}`, date: p.date, data: p })),
        freeMedicines: recordsOf(free, (i) => ({ _id: `free:${i.issueId}`, date: i.date, data: i })),
      };
    },
  },

  pharmacyBills: {
    batch: 5000,
    async load(scope) {
      const map = await pharmacyBillsByPatient(scope);
      return { pharmacyBills: recordsOf(map, (b) => ({ _id: `phb:${b.issueId}`, date: b.date, data: b })) };
    },
  },

  bills: {
    batch: 5000,
    async load(scope) {
      const [bills, lines, receipts] = await Promise.all([billsByPatient(scope), billLinesByPatient(scope), receiptsByPatient(scope)]);
      const lineRecords = new Map();
      for (const [patId, byBill] of lines) {
        lineRecords.set(patId, [...byBill].map(([key, list]) => ({ _id: `lines:${key}`, date: null, data: list })));
      }
      return {
        bills: recordsOf(bills, (b) => ({ _id: `bill:${b.type}:${b.billId}`, date: b.date, data: b })),
        billLines: lineRecords,
        receipts: recordsOf(receipts, (r) => ({ _id: `rcpt:${r.key}`, date: r.date, data: r })),
      };
    },
  },

  insurance: {
    batch: 5000,
    async load(scope) {
      const map = await insuranceByPatient(scope);
      return { insurance: single(map, (v, patId) => ({ _id: `ins:${patId}`, date: null, data: v })) };
    },
  },

  surgeries: {
    batch: 5000,
    async load(scope) {
      const map = await surgeriesByPatient(scope);
      return { surgeries: recordsOf(map, (s) => ({ _id: `ot:${s.id}`, date: s.date, data: s })) };
    },
  },

  physio: {
    batch: 20000, // Physio_Order has no index on iPat_id: fewer, wider batches (the table is small)
    async load(scope) {
      const map = await physioByPatient(scope);
      return { physio: recordsOf(map, (s) => ({ _id: `physio:${s.id}`, date: s.date, data: s })) };
    },
  },

  stays: {
    batch: 5000,
    async load(scope) {
      const map = await stayDetailsByPatient(scope);
      const out = new Map();
      for (const [patId, byStay] of map) out.set(patId, [...byStay].map(([ipId, d]) => ({ _id: `stay:${ipId}`, date: null, data: d })));
      return { stayDetails: out };
    },
  },

  // Discharge summaries: the list the page shows, plus the summary itself (HTML, cleaned) for when the
  // report service is no longer used.
  discharge: {
    batch: 5000,
    async load(scope) {
      const map = await dischargeSummariesByPatient(scope);
      // A draft (patient not discharged yet) is never shown, so its text is not copied; discharge re-copies it.
      const ids = [...map.values()].flat().filter((d) => summaryIsFinal({ dischargedOn: d.stayDischargedOn })).map((d) => d.summaryId);
      const html = await summaryHtml(ids);
      return {
        dischargeSummaries: recordsOf(map, (d) => ({
          _id: `dis:${d.summaryId}`, date: d.dischargedOn, data: d, html: sanitizeHtml(html.get(d.summaryId) ?? ''),
        })),
      };
    },
  },

  photos: {
    batch: 20000,
    async load(scope) {
      const out = new Map();
      for (const [patId, raw] of await photosByPatient(scope)) {
        const photo = photoBytes(raw);
        if (photo) out.set(patId, [{ _id: `photo:${patId}`, date: null, data: { type: photo.type, base64: photo.bytes.toString('base64') } }]);
      }
      return { photos: out };
    },
  },
};

// (after MODULES) The rows AI Health Insights reads besides the lists above: one record per patient who has any.
// Vitals and medicines: the window the analysis uses. No names or free-text notes.
MODULES.insights = {
  batch: 5000,
  async load(scope) {
    const since = addMonths(todayIst(), -LAB_MONTHS);
    const [vitals, medicines, diagnoses, packages] = await Promise.all([
      vitalsByPatient(scope, since), medicineGenericsByPatient(scope, since), diagnosisCodesByPatient(scope), billedPackagesByPatient(scope),
    ]);
    const out = new Map();
    for (const id of new Set([...vitals.keys(), ...medicines.keys(), ...diagnoses.keys(), ...packages.keys()])) {
      out.set(id, [{
        _id: `ai:${id}`, date: null,
        data: {
          vitals: vitals.get(id) ?? [], medicines: medicines.get(id) ?? [],
          diagnoses: diagnoses.get(id) ?? { ip: [], op: [] }, packages: packages.get(id) ?? [],
        },
      }]);
    }
    return { insightRecords: out };
  },
};

// The summary text (Mast_Dis_Summary.cSummary, HTML, about 42 KB each), 50 summaries per query.
async function summaryHtml(ids) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const rows = await hisQuery(
      `Use kmch_frontoffice;
       select ds.iDisChrg_id as summaryId, ds.cSummary as html
       from Mast_Dis_Summary ds
       where ds.iDisChrg_id in (${ids.slice(i, i + 50).map(sqlInt).join(', ')})`,
      { label: 'dischargeSummaryHtml' },
    );
    for (const r of rows) out.set(r.summaryId, r.html);
  }
  return out;
}
