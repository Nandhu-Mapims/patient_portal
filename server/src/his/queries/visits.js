import { hisQuery } from '../client.js';
import { sqlInt, patScope } from '../sql.js';

// One IP stay, only if it belongs to this patient (ownership check before
// fetching documents from the report service).
export async function getOwnedStay(patId, ipId) {
  const rows = await hisQuery(
    `Use kmch_frontoffice;
     select top 1 i.iIP_id as ipId, i.iIP_Reg_No as ipNo, i.dIP_dt as admittedOn, i.dDisCharge_Dt as dischargedOn
     from Mast_IP_Admission i
     where i.iIP_id = ${sqlInt(ipId)} and i.iPat_id = ${sqlInt(patId)} and i.bActive = 1`,
    { label: 'getOwnedStay' },
  );
  return rows[0] || null;
}

// OP visits + IP admissions for one patient, newest first.
// Filters follow the vendor's own portal procedure (sp_patientdashboard_mapps_pp):
// OP: bActive = 1 and iAdmission_Cat <> 1; IP: bActive = 1.
// Department: the visit's own iDept_id, else the doctor's (the vendor procedure always uses the doctor's).
// About a third of OP visits store iDept_id = 0 rather than NULL, so 0 counts as "not set".
export async function listVisits(patId) {
  return hisQuery(visitsSql({ patId }), { label: 'listVisits' });
}

// The same visits for every patient in an iPat_id range (sync worker); each row also carries `patId`.
export async function listVisitsInScope(scope) {
  return hisQuery(visitsSql(scope, { withPatId: true }), { label: 'listVisitsInScope' });
}

function visitsSql(scope, { withPatId = false } = {}) {
  return `Use kmch_frontoffice;
     select ${withPatId ? 'o.iPat_id as patId, ' : ''}'OP' as type, o.iOP_id as id, o.iOP_Reg_No as visitNo, o.dOP_dt as date,
            null as dischargeDate,
            case when o.bNew = 1 then 'New' else 'Review' end as visitKind,
            o.iIsER_Patient as emergency,
            d.cDocName as doctor, dp.cDept_Name as department
     from Mast_OP_Admission o
     left join Mast_Doctor d on d.iDoc_id = o.iDoc_id
     left join Mast_Dept dp on dp.iDept_id = coalesce(nullif(o.iDept_id, 0), d.iDept_id)
     where ${patScope(scope, 'o.iPat_id')} and o.bActive = 1 and o.iAdmission_Cat <> 1
     union all
     select ${withPatId ? 'i.iPat_id, ' : ''}'IP', i.iIP_id, i.iIP_Reg_No, i.dIP_dt,
            i.dDisCharge_Dt,
            case when i.bDay_Care = 1 then 'Day care' else 'Admission' end,
            cast(i.bER_Patient as int),
            d.cDocName, dp.cDept_Name
     from Mast_IP_Admission i
     left join Mast_Doctor d on d.iDoc_id = i.iAdmit_Doc_id
     left join Mast_Dept dp on dp.iDept_id = coalesce(nullif(i.iDept_id, 0), d.iDept_id)
     where ${patScope(scope, 'i.iPat_id')} and i.bActive = 1
     order by date desc`;
}
