import { hisQuery } from '../client.js';
import { patScope, byPatient, onePatient } from '../sql.js';

// Surgeries and procedures from the OT module (KMCH_OT): summary only - date, surgery names,
// surgeons and type of anaesthesia. Operation, anaesthesia and nursing notes are never read.
//
// Pat_OT_Booking is the OT request; bStatus 1 = performed (a Pat_OT_Job row exists), 3 = cancelled,
// -1 = booked and waiting (the live "planned" state), 0 = old bookings never closed (not shown).
// Performed: Pat_OT_Job -> Pat_OT_Job_Proc (iJob_Proc_id -> Mast_Surgery) and
// Pat_OT_Job_Primary_Surgeon (iJob_Surgeon_id -> Mast_Doctor), as entered in the OT job entry.
// Planned (date today or later): OT_Booking_Proc / OT_Booking_Surgeon, else the booking's own
// iSurgery_id / iPrimary_Surg_id. The table is small (~25k bookings), so no index on iPat_id is needed.
//
// Extra details (coded fields, filled for every surgery since 2024):
//   urgency   Pat_OT_Booking.iPat_SurgeryType_id: 1 Elective, 2 Emergency (Mast_Pat_SurgeryType)
//   category  Pat_OT_Job.iMaj_Min: 1 Major, 2 Minor, 3 Day care (Mast_Surgery_Type)
//   department  the first surgeon's department (Pat_OT_Job.iDept_id is never filled)
//   anaesthetists  Pat_OT_Job_Doc with bDoc_Type 3 (done) / OT_Booking_AneasDoc (planned), only doctors of
//                  the Anaesthesiology department (a few type-3 rows are physicians or lab doctors)
// Not used: operation, post-operative, anaesthesia and biopsy notes (empty), patient in/out times (the same
// as the surgery times), the booking diagnosis (free-text clinical shorthand), theatre, implant flag.
export async function listSurgeries(patId) {
  const scope = onePatient(patId);
  return (await surgeriesByPatient(scope)).get(scope.patId) ?? [];
}

// Every patient in the scope: patId -> surgeries (planned first, then completed, as on the page).
export async function surgeriesByPatient(scope) {
  const where = patScope(scope, 'b.iPat_id');
  const [done, planned, anaes] = await Promise.all([
    hisQuery(
      `Use KMCH_OT;
       select b.iPat_id as patId, b.iPat_OT_Booking_id as id, b.iIP_id as ipId, b.iIp_Reg_No as ipNo,
              j.dActual_St_dt as date, j.dActual_End_dt as endDate, j.iAcutal_iAnaes_id as anaesId,
              b.iPat_SurgeryType_id as urgencyId, j.iMaj_Min as categoryId,
              ms.cSurgery_Name as surgery, jp.iJob_Proc_SNo as procNo,
              d.cDocName as surgeon, ps.iJob_Surgeon_SNo as surgeonNo, dp.cDept_Name as department
       from dbo.Pat_OT_Booking b
       join dbo.Pat_OT_Job j on j.iPat_OT_Booking_id = b.iPat_OT_Booking_id
       left join dbo.Pat_OT_Job_Proc jp on jp.iPat_OT_Job_id = j.iPat_OT_Job_id
       left join dbo.Mast_Surgery ms on ms.iSurgery_id = jp.iJob_Proc_id
       left join dbo.Pat_OT_Job_Primary_Surgeon ps on ps.iPat_OT_Job_id = j.iPat_OT_Job_id
       left join KMCH_FrontOffice.dbo.Mast_Doctor d on d.iDoc_id = ps.iJob_Surgeon_id
       left join KMCH_FrontOffice.dbo.Mast_Dept dp on dp.iDept_id = d.iDept_id
       where ${where} and b.bActive = 1 and b.bStatus = 1
       order by j.dActual_St_dt desc, b.iPat_OT_Booking_id desc, jp.iJob_Proc_SNo, ps.iJob_Surgeon_SNo`,
      { label: 'listSurgeries' },
    ),
    hisQuery(
      `Use KMCH_OT;
       select b.iPat_id as patId, b.iPat_OT_Booking_id as id, b.iIP_id as ipId, b.iIp_Reg_No as ipNo,
              b.dReq_Frm_Dt as date, null as endDate, b.iAnaes_id as anaesId,
              b.iPat_SurgeryType_id as urgencyId, null as categoryId,
              isnull(ms.cSurgery_Name, mb.cSurgery_Name) as surgery, bp.iOT_Booking_Proc_id as procNo,
              isnull(d.cDocName, db.cDocName) as surgeon, bs.iOT_Booking_Surgeon_id as surgeonNo,
              isnull(dp.cDept_Name, dpb.cDept_Name) as department
       from dbo.Pat_OT_Booking b
       left join dbo.OT_Booking_Proc bp on bp.iPat_OT_Booking_id = b.iPat_OT_Booking_id
       left join dbo.Mast_Surgery ms on ms.iSurgery_id = bp.iProc_id
       left join dbo.Mast_Surgery mb on mb.iSurgery_id = b.iSurgery_id
       left join dbo.OT_Booking_Surgeon bs on bs.iPat_OT_Booking_id = b.iPat_OT_Booking_id
       left join KMCH_FrontOffice.dbo.Mast_Doctor d on d.iDoc_id = bs.iSurgeon_id
       left join KMCH_FrontOffice.dbo.Mast_Doctor db on db.iDoc_id = b.iPrimary_Surg_id
       left join KMCH_FrontOffice.dbo.Mast_Dept dp on dp.iDept_id = d.iDept_id
       left join KMCH_FrontOffice.dbo.Mast_Dept dpb on dpb.iDept_id = db.iDept_id
       where ${where} and b.bActive = 1 and b.bStatus = -1
         and b.dReq_Frm_Dt >= cast(getdate() as date)
       order by b.dReq_Frm_Dt, b.iPat_OT_Booking_id`,
      { label: 'listPlannedSurgeries' },
    ),
    hisQuery(
      `Use KMCH_OT;
       select x.id, d.cDocName as name
       from (
         select j.iPat_OT_Booking_id as id, jd.iDoc_id as docId, jd.iPat_OT_Doc_id as sno
         from dbo.Pat_OT_Booking b
         join dbo.Pat_OT_Job j on j.iPat_OT_Booking_id = b.iPat_OT_Booking_id
         join dbo.Pat_OT_Job_Doc jd on jd.iPat_OT_Job_id = j.iPat_OT_Job_id and jd.bActive = 1 and jd.bDoc_Type = 3
         where ${where} and b.bActive = 1 and b.bStatus = 1
         union all
         select b.iPat_OT_Booking_id, a.iDoc_id, a.iOT_Booking_AneasDoc_id
         from dbo.Pat_OT_Booking b
         join dbo.OT_Booking_AneasDoc a on a.iPat_OT_Booking_id = b.iPat_OT_Booking_id
         where ${where} and b.bActive = 1 and b.bStatus = -1
       ) x
       join KMCH_FrontOffice.dbo.Mast_Doctor d on d.iDoc_id = x.docId
       join KMCH_FrontOffice.dbo.Mast_Dept dp on dp.iDept_id = d.iDept_id and dp.cDept_Name like 'ANAES%'
       order by x.id, x.sno`,
      { label: 'listSurgeryAnaesthetists' },
    ).catch(() => []), // extra detail: the list still loads without it
  ]);
  const anaesthetists = new Map();
  for (const r of anaes) {
    const name = String(r.name || '').trim();
    if (!name) continue;
    if (!anaesthetists.has(r.id)) anaesthetists.set(r.id, []);
    if (!anaesthetists.get(r.id).includes(name)) anaesthetists.get(r.id).push(name);
  }
  // Booking ids are unique across patients, so one anaesthetist map serves every patient.
  const plannedBy = byPatient(planned);
  const doneBy = byPatient(done);
  const out = new Map();
  for (const id of new Set([...plannedBy.keys(), ...doneBy.keys()])) {
    out.set(id, [...groupSurgeries(plannedBy.get(id) || [], 'Planned', anaesthetists), ...groupSurgeries(doneBy.get(id) || [], 'Completed', anaesthetists)]);
  }
  return out;
}

const URGENCY = { 1: 'Elective', 2: 'Emergency' };
const CATEGORY = { 1: 'Major surgery', 2: 'Minor surgery', 3: 'Day care' };

// One entry per OT booking; the join gives one row per (procedure x surgeon). Exported for tests.
export function groupSurgeries(rows, status, anaesthetists = new Map()) {
  const byId = new Map();
  for (const r of rows) {
    let s = byId.get(r.id);
    if (!s) {
      s = {
        id: r.id, status, date: r.date, endDate: r.endDate || null,
        minutes: minutesBetween(r.date, r.endDate),
        ipId: r.ipId > 0 ? r.ipId : null, ipNo: r.ipNo || null,
        anaesthesia: ANAESTHESIA[r.anaesId] || null,
        urgency: URGENCY[r.urgencyId] || null,
        category: CATEGORY[r.categoryId] || null,
        department: deptName(r.department),
        procedures: [], surgeons: [], anaesthetists: anaesthetists.get(r.id) || [],
      };
      byId.set(r.id, s);
    }
    const name = surgeryName(r.surgery);
    if (name && !s.procedures.includes(name)) s.procedures.push(name);
    const doc = String(r.surgeon || '').trim();
    if (doc && !s.surgeons.includes(doc)) s.surgeons.push(doc);
  }
  return [...byId.values()];
}

// Time in theatre as entered in the OT job; nothing shown for missing, reversed or over-12-hour times.
function minutesBetween(start, end) {
  const m = (Date.parse(end) - Date.parse(start)) / 60000;
  return Number.isFinite(m) && m > 0 && m <= 720 ? Math.round(m) : null;
}

// "OTORHINOLARYNGOLOGY (ENT)" -> "Otorhinolaryngology (ENT)", "OBSTETRICS AND GYNAECOLOGY" -> "Obstetrics and gynaecology".
function deptName(v) {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!s) return null;
  return s.replace(/\(([a-z&]+)\)/g, (_, w) => `(${w.toUpperCase()})`).replace(/^./, (c) => c.toUpperCase());
}

// Mast_Anaes names are typed with typos and duplicated words ("GA LDGeneralAnaesthesia",
// "TIVA Total Intravenuus Anaesthesia"), so they are mapped by id to plain names.
const ANAESTHESIA = {
  1: 'General anaesthesia',
  2: 'Spinal anaesthesia',
  3: 'Local anaesthesia',
  4: 'Epidural anaesthesia',
  5: 'Monitored sedation',
  6: 'Nerve block',
  7: 'Total intravenous anaesthesia',
  8: "Bier's block",
  9: 'Epidural and spinal anaesthesia',
  10: 'Intravenous anaesthesia with caudal block',
  11: 'Epidural and general anaesthesia',
  12: 'General anaesthesia with nerve block',
  13: 'Peribulbar block (eye)',
  14: 'Tumescent anaesthesia',
  15: 'Caudal block',
  16: 'Regional anaesthesia',
  1001: 'Ultrasound-guided nerve block',
};

// "LAPAROSCOPIC CHOLECYSTECTOMY" -> "Laparoscopic cholecystectomy"; short all-caps words (LSCS, ORIF,
// TKR) are kept as written.
function surgeryName(v) {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  if (s !== s.toUpperCase()) return s;
  const words = s.split(' ').map((w) => (/^[A-Z]{2,5}$/.test(w) && !COMMON.has(w) ? w : w.toLowerCase()));
  const out = words.join(' ');
  return out[0].toUpperCase() + out.slice(1);
}
const COMMON = new Set(['AND', 'OF', 'THE', 'WITH', 'FOR', 'LEFT', 'RIGHT', 'LEG', 'ARM', 'HAND', 'FOOT', 'KNEE', 'HIP', 'EYE', 'EAR', 'NOSE', 'SKIN', 'BONE', 'NAIL', 'CYST', 'LUMP', 'UNDER', 'OPEN', 'TOTAL', 'BOTH', 'NECK', 'BACK', 'WOUND', 'MINOR', 'MAJOR', 'REPAIR', 'BLOCK', 'GRAFT']);
