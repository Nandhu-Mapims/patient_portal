import { hisQuery } from '../client.js';
import { sqlUhid, patScope, isRangeScope, byPatient, onePatient, CENSUS_PAT_TYPE } from '../sql.js';

// Look up active patients by UHID (Mast_Patient.iReg_No, indexed).
// Returns an array because a small number of UHIDs are duplicated in the HIS.
export async function findPatientsByUhid(uhid) {
  return hisQuery(
    `Use kmch_frontoffice;
     select top 5 p.iPat_id as patId, p.iReg_No as uhid, p.cPat_Name as name, p.bDead as dead
     from Mast_Patient p
     where p.iReg_No = ${sqlUhid(uhid)} and p.bActive = 1 and isnull(p.iPat_Type_id, 0) <> ${CENSUS_PAT_TYPE}`,
    { label: 'findPatientsByUhid' },
  );
}

// Profile for "My details". Fields that are almost never filled in at registration (Aadhaar,
// occupation, mother's name, alternate phone: under 1% of patients) are not read.
// Address: registration saves two active rows, H (home: the address) and E (usually only the mobile), and the
// E row is often the newer one. The row with an address is read, home first, then the newest.
// State is stored on the address for almost no one, so it is taken from the city's district. The district
// itself is not shown: the master predates the 2019 district splits (e.g. Melmaruvathur under Kancheepuram).
export async function getProfile(patId) {
  const rows = await hisQuery(profileSql({ patId }), { label: 'getProfile' });
  if (!rows[0]) return null;
  const { dead, ...profile } = rows[0];
  return profile;
}

// The same profile for every active patient in an iPat_id range (sync worker). Each row also carries
// `dead` (Mast_Patient.bDead), which sign-in needs; the "My details" page does not show it.
export async function listProfiles(scope) {
  return hisQuery(profileSql(scope), { label: 'listProfiles' });
}

function profileSql(scope) {
  return `Use kmch_frontoffice;
     select ${isRangeScope(scope) ? '' : 'top 1'}
       p.iPat_id as patId, p.iReg_No as uhid, p.dReg_dt as registeredOn, p.bDead as dead,
       p.cSal as salutation, p.cPat_Name as name, p.cSex as sex,
       p.iAge as age, p.dDob as dob,
       p.cRelation as relation, p.cRelationName as relationName,
       p.cMarital_St as maritalStatus, p.cNationality as nationality,
       p.cABHAId as abhaId, p.cWhatsApp_No as whatsApp,
       bg.cBldGrp as bloodGroup,
       a.cAddress1 as address1, a.cAddress2 as address2, a.cAddress3 as address3,
       ar.cArea_Name as area, c.cCity as city, dt.cDist as district,
       coalesce(s.cState, ds.cState) as state,
       coalesce(nullif(ltrim(rtrim(a.cPinCode)), ''), nullif(ltrim(rtrim(ar.cPin_Code)), '')) as pinCode,
       a.cMobile as mobile, a.cEmail as email
     from Mast_Patient p
     left join Mast_BldGrp bg on bg.iBldGrp_id = p.iBldGrp_id
     outer apply (
       select top 1 * from Mast_Pat_Addr x
       where x.iPat_id = p.iPat_id and x.bActive = 1
       order by
         case when nullif(ltrim(rtrim(x.cAddress1)), '') is not null or x.iArea_Id > 0 or x.iCity_id > 0 then 0 else 1 end,
         case when x.bAddrType = 'H' then 0 else 1 end,
         x.iPat_Addr_id desc
     ) a
     left join Mast_Area ar on ar.iArea_id = a.iArea_Id and a.iArea_Id > 0
     left join Mast_City c on c.iCity_id = a.iCity_id
     left join Mast_Dist dt on dt.iDist_id = c.iDist_id
     left join Mast_State ds on ds.iState_id = dt.iState_id
     left join Mast_State s on s.iState_id = a.iState_id and a.iState_id > 0
     where ${patScope(scope, 'p.iPat_id')} and p.bActive = 1`;
}

// Blood group from the lab: the latest final BLOOD GROUPING result (KMCH_Lab Mast_Proc 586), e.g.
// "O Rh (D) POSITIVE". The registration field (Mast_Patient.iBldGrp_id) is filled for almost no one.
// Release rule as for lab results: approved and signed (not provisional, bLabDigitalSign 2), or the
// test dispatched; tests with an approved cancellation request are skipped.
export const BLOOD_GROUPING_PROC_ID = 586;
export async function getLabBloodGroup(patId) {
  const scope = onePatient(patId);
  return (await bloodGroupsByPatient(scope)).get(scope.patId) ?? null;
}

// Every patient in the scope: patId -> { testedOn, result } (patients without one are not in the map).
export async function bloodGroupsByPatient(scope) {
  const rows = await hisQuery(
    `Use kmch_frontoffice;
     select patId, testedOn, result from (
       select eo.iPat_id as patId, eo.dEMR_Order_Dt as testedOn, ltrim(rtrim(r.cResult_Descriptive)) as result,
              row_number() over (partition by eo.iPat_id order by eo.dEMR_Order_Dt desc, eod.iEMR_Order_Dtl_id desc) as rn
       from EMR_Orders eo
       join EMR_Order_Dtl eod on eod.iEMR_Order_id = eo.iEMR_Order_id and eod.iProc_id = ${BLOOD_GROUPING_PROC_ID}
       join KMCH_Lab.dbo.Task_List_Dtl tld on tld.iEMR_Order_Dtl_id = eod.iEMR_Order_Dtl_id
       join KMCH_Lab.dbo.Proc_Result r on r.iTask_List_Dtl_id = tld.iTask_list_Dtl_id and r.bActive = 1
       join KMCH_Lab.dbo.Mast_Proc_Bio_template bt on bt.iProc_Template_id = r.iProc_Template_id
         and bt.iProc_id = ${BLOOD_GROUPING_PROC_ID}
       where ${patScope(scope, 'eo.iPat_id')} and eod.bFrontOffice_Approval < 2
         and tld.bApproved = 1 and tld.bProc_Status > 2
         and (tld.bLabDigitalSign in (1, 3) or eod.bProc_Status = 4)
         and nullif(ltrim(rtrim(r.cResult_Descriptive)), '') is not null
         and not exists (select 1 from EMR_Order_Cancel_Req_Dtl c
                         where c.iEMR_Order_Dtl_id = eod.iEMR_Order_Dtl_id and c.bApproved = 1)
     ) x
     where x.rn = 1`,
    { label: 'labBloodGroup' },
  );
  return new Map([...byPatient(rows)].map(([id, list]) => [id, list[0]]));
}

// Patient photo, as taken at registration (mostly from the ABHA profile, since 2024): Mast_Patient_IDProof rows
// flagged bPatient_Photo = 1, latest active one. Read only for the signed-in patient; never sent to the AI.
export async function getPhoto(patId) {
  const scope = onePatient(patId);
  return photoBytes((await photosByPatient(scope)).get(scope.patId));
}

// Every patient in the scope: patId -> the latest photo as the HIS proxy returns it (base64 text);
// photoBytes() turns it into { type, bytes }.
export async function photosByPatient(scope) {
  const rows = await hisQuery(
    `Use kmch_frontoffice;
     select patId, img from (
       select i.ipat_id as patId, i.pPatIDImage as img,
              row_number() over (partition by i.ipat_id order by i.dCreate_dt desc, i.iMast_Patient_IDProof_Id desc) as rn
       from Mast_Patient_IDProof i
       where ${patScope(scope, 'i.ipat_id')} and i.bPatient_Photo = 1 and i.bActive = 1
         and i.pPatIDImage is not null
     ) x
     where x.rn = 1`,
    { label: 'patientPhoto' },
  );
  return new Map(rows.map((r) => [Number(r.patId), r.img]));
}

const MAX_PHOTO_BYTES = 300 * 1024;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function kind(b) {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(PNG)) return 'image/png';
  return null;
}

// The HIS proxy returns the image column as base64. The column itself holds the picture three ways:
// the image bytes, the image as base64 text ("/9j/…"), or a data URL ("data:image/jpeg;base64,…").
// Returns { type, bytes } for a JPEG or PNG only; anything else is treated as no photo.
export function photoBytes(value) {
  if (typeof value !== 'string' || !value) return null;
  let bytes = Buffer.from(value, 'base64');
  for (let i = 0; i < 2 && !kind(bytes); i++) {
    const text = bytes.toString('latin1').trim().replace(/^data:image\/[\w+.-]+;base64,/i, '');
    if (!/^[A-Za-z0-9+/=\s]+$/.test(text)) return null;
    bytes = Buffer.from(text, 'base64');
  }
  const type = kind(bytes);
  return type && bytes.length <= MAX_PHOTO_BYTES ? { type, bytes } : null;
}
