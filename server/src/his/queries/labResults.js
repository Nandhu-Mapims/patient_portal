import { hisQuery } from '../client.js';
import { sqlInt } from '../sql.js';
import { labStatus } from './lab.js';

// Result values for one ordered lab test, as the lab released them.
// Tables and joins follow the vendor ward result view kmch_frontoffice..Sp_newwardlabresultview:
// Task_List_Dtl (one row per component) -> Proc_Result -> Mast_Proc_Bio_template (+ UOM).
//
// Only released components are returned: approved (bApproved = 1, bProc_Status > 2) and digitally
// signed, or the whole test dispatched (EMR_Order_Dtl.bProc_Status = 4). The value shown is
// iResult_val / cResult_Descriptive, the approved value: iModify_Result_Val holds the value before
// a correction.
export async function getLabResult(patId, itemId) {
  const p = sqlInt(patId);
  const item = sqlInt(itemId);

  // Step 1: the test, its components, and ownership (the patient filter is part of the query).
  const tasks = await hisQuery(
    `Use kmch_frontoffice;
     select eo.dEMR_Order_Dt as orderDate, eo.cEMR_LabNo as labNo, eo.iOP_id as opId, eo.iIP_id as ipId,
            isnull(d.cDocName, eo.cDoc_Name) as doctor,
            eod.iEMR_Order_Dtl_id as itemId, eod.bProc_Status as procStatus, eod.bSpecimen as specimen,
            mp.cProc_Name as testName, pg.cGroup_Name as testGroup, ec.bApproved as cancelReq,
            tld.iTask_list_Dtl_id as taskId, tld.bApproved as taskApproved, tld.bProc_Status as taskStatus,
            tld.bLabDigitalSign as taskSigned, tld.dDigital_Approve_dt as approvedOn,
            tld.iTaskDisplay_Order as displayOrder
     from EMR_Orders eo
     join EMR_Order_Dtl eod on eod.iEMR_Order_id = eo.iEMR_Order_id
     join KMCH_Lab.dbo.Mast_Proc mp on mp.iProc_id = eod.iProc_id and mp.iProc_Group_id <> 79
     left join KMCH_Lab.dbo.Proc_Group pg on pg.iProc_Group_id = mp.iProc_Group_id
     left join Mast_Doctor d on d.iDoc_id = eo.iDoc_id
     outer apply (
       select top 1 c.bApproved from EMR_Order_Cancel_Req_Dtl c
       where c.iEMR_Order_Dtl_id = eod.iEMR_Order_Dtl_id and c.bApproved <> 2
       order by c.bApproved desc
     ) ec
     left join KMCH_Lab.dbo.Task_List_Dtl tld on tld.iEMR_Order_Dtl_id = eod.iEMR_Order_Dtl_id
     where eo.iPat_id = ${p} and eod.iEMR_Order_Dtl_id = ${item} and eod.bFrontOffice_Approval < 2`,
    { label: 'labResultTasks' },
  );
  if (tasks.length === 0) return null; // not this patient's test

  const head = tasks[0];
  const components = tasks.filter((t) => t.taskId != null);
  const taskIds = releasedOf(head, components).map((t) => t.taskId);
  const [values, cultures] = await Promise.all([resultValues(taskIds), culturesByTask(taskIds)]);
  return assembleLabResult(head, components, values, cultures);
}

// A component (Task_List_Dtl row) the lab has released: approved and signed, or the whole test dispatched.
const isReleased = (head) => (t) =>
  t.taskApproved === 1 && t.taskStatus > 2 && ([1, 2, 3].includes(t.taskSigned) || head.procStatus === 4);

// Components in a fixed order (task id), so ties in display order always sort the same way.
const byTask = (a, b) => Number(a.taskId) - Number(b.taskId);

function releasedOf(head, components) {
  return head.cancelReq === 1 ? [] : [...components].sort(byTask).filter(isReleased(head));
}

const VALUE_CHUNK = 500;

// Released values of these components (literal ID list: index seek on Task_list_id).
async function resultValues(taskIds) {
  const rows = [];
  for (let i = 0; i < taskIds.length; i += VALUE_CHUNK) {
    const ids = taskIds.slice(i, i + VALUE_CHUNK).map(sqlInt).join(', ');
    rows.push(...await hisQuery(
      `Use KMCH_Lab;
       select r.iTask_List_Dtl_id as taskId, r.iProc_Result_id as resultId, bt.iProc_id as paramId,
              bt.cProc_Descriptive as label, cmp.cProc_Name as componentName, bt.bDescriptive as descriptive,
              r.iResult_val as value, r.cResult_Descriptive as text, r.cNumericResult_Prefix as prefix,
              r.iProc_Low_Val as low, r.iProc_High_Val as high, bt.iLow_Val as tmplLow, bt.iHigh_Val as tmplHigh,
              isnull(nullif(ltrim(rtrim(r.cUOM)), ''), u.cUOM) as unit,
              bt.bDisplayRef_Range as showRangeText, bt.cDisplayRef_Range as rangeText,
              bt.iCritical_Low_Val as critLow, bt.iCritical_High_Val as critHigh,
              r.cPath_Impression as impression, r.cTest_Remarks as remarks
       from dbo.Proc_Result r
       join dbo.Mast_Proc_Bio_template bt on bt.iProc_Template_id = r.iProc_Template_id and bt.bActive = 1
       left join dbo.Mast_Proc cmp on cmp.iProc_id = bt.iProc_id
       left join dbo.UOM u on u.iUom_id = bt.iVal_UOM_id and u.bActive = 1
       where r.iTask_List_Dtl_id in (${ids}) and r.bActive = 1
       order by r.iTask_List_Dtl_id, r.iProc_Template_id`,
      { label: 'labResultValues' },
    ));
  }
  return rows;
}

// One test's result sheet from its head (the test's fields), its components, the released values and the
// cultures by task id. Pure: the page (one test) and the sync worker (many tests at once) both build it here.
export function assembleLabResult(head, components, valueRows, culturesByTaskId = new Map()) {
  const sorted = [...components].sort(byTask);
  const released = releasedOf(head, sorted);
  const status = labStatus({
    procStatus: head.procStatus,
    specimen: head.specimen,
    cancelReq: head.cancelReq,
    tasks: sorted.length,
    approved: sorted.filter((t) => t.taskApproved === 1 && t.taskStatus > 2).length,
    signed: sorted.filter((t) => [1, 2, 3].includes(t.taskSigned)).length,
    provisional: sorted.filter((t) => t.taskSigned === 2).length,
  });

  const order = new Map(released.map((t, i) => [t.taskId, [t.displayOrder ?? 9999, i]]));
  const rows = valueRows.filter((r) => order.has(r.taskId));
  rows.sort((a, b) => {
    const [ao, ai] = order.get(a.taskId);
    const [bo, bi] = order.get(b.taskId);
    return ao - bo || ai - bi || a.resultId - b.resultId;
  });
  const results = rows.map(toResultRow).filter((r) => r.value !== '');
  const cultures = released.flatMap((t) => culturesByTaskId.get(t.taskId) || []);

  const notes = [...new Set(
    results.flatMap((r) => [r.impression, r.remarks]).filter(Boolean),
  )];
  const approvedOn = released.map((t) => t.approvedOn).filter(Boolean).sort().pop() || null;

  return {
    itemId: head.itemId,
    testName: head.testName,
    testGroup: head.testGroup,
    orderDate: head.orderDate,
    labNo: head.labNo,
    doctor: head.doctor,
    visit: head.ipId ? 'Inpatient' : head.opId ? 'Outpatient' : '',
    approvedOn,
    ...status,
    provisional: released.some((t) => t.taskSigned === 2),
    componentsTotal: sorted.length,
    componentsReleased: released.length,
    results: results.map(({ impression, remarks, ...r }) => r),
    cultures,
    notes,
  };
}

// Points for the trend chart (as getLabTrend makes them) from one test's released numeric values. Pure;
// kept with the copied result so the trend can be drawn from the copy.
export function trendPoints(head, components, valueRows) {
  const released = new Map(releasedOf(head, components).map((t) => [t.taskId, t]));
  const num = (x) => (x == null || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
  const points = [];
  for (const raw of valueRows) {
    const task = released.get(raw.taskId);
    if (!task) continue;
    const row = toResultRow(raw);
    if (row.paramId == null) continue;
    let low = num(raw.low);
    let high = num(raw.high);
    if (!low && !high) {
      low = num(raw.tmplLow);
      high = num(raw.tmplHigh);
    }
    points.push({
      paramId: row.paramId, name: row.name, resultId: raw.resultId,
      date: task.approvedOn || head.orderDate || null,
      value: Number(String(raw.value).trim()), display: row.value, flag: row.flag,
      low: low || high ? low : null, high: low || high ? high : null, unit: row.unit,
      itemId: head.itemId ?? null, testName: head.testName || null,
      // For AI Health Insights only (see storeLabValues): not part of the trend the page shows.
      range: row.range, critLow: criticalLimit(raw.critLow), critHigh: criticalLimit(raw.critHigh),
    });
  }
  return points;
}

// The lab's own critical limits are text in the HIS; 0 or blank means none.
export function criticalLimit(v) {
  const n = Number(String(v ?? '').trim());
  return Number.isFinite(n) && n > 0 ? n : null;
}

// Result sheets for many tests at once (sync worker). `tests` are lab list rows (labTestsByPatient), which
// carry the same test fields as getLabResult's first query. Returns Map of itemId -> { result, trend }.
// TEST_CHUNK tests at a time: components by literal id list (seek on IX_iEMR_Order_Dtl_id), then values
// and cultures of the released components.
const TEST_CHUNK = 200;
export async function labResultsForTests(tests) {
  const out = new Map();
  for (let i = 0; i < tests.length; i += TEST_CHUNK) {
    const chunk = tests.slice(i, i + TEST_CHUNK);
    const ids = chunk.map((t) => sqlInt(t.itemId)).join(', ');
    const tasks = await hisQuery(
      `Use KMCH_Lab;
       select t.iEMR_Order_Dtl_id as itemId, t.iTask_list_Dtl_id as taskId, t.bApproved as taskApproved,
              t.bProc_Status as taskStatus, t.bLabDigitalSign as taskSigned, t.dDigital_Approve_dt as approvedOn,
              t.iTaskDisplay_Order as displayOrder
       from dbo.Task_List_Dtl t
       where t.iEMR_Order_Dtl_id in (${ids})`,
      { label: 'labResultTasksBatch' },
    );
    const comps = new Map();
    for (const { itemId, ...t } of tasks) {
      if (!comps.has(itemId)) comps.set(itemId, []);
      comps.get(itemId).push(t);
    }
    const released = chunk.flatMap((t) => releasedOf(t, comps.get(t.itemId) || []).map((c) => c.taskId));
    const [values, cultures] = await Promise.all([resultValues(released), culturesByTask(released)]);
    const valuesByTask = new Map();
    for (const v of values) {
      if (!valuesByTask.has(v.taskId)) valuesByTask.set(v.taskId, []);
      valuesByTask.get(v.taskId).push(v);
    }
    for (const t of chunk) {
      const c = comps.get(t.itemId) || [];
      const v = c.flatMap((x) => valuesByTask.get(x.taskId) || []);
      out.set(t.itemId, { result: assembleLabResult(t, c, v, cultures), trend: trendPoints(t, c, v) });
    }
  }
  return out;
}

function cleanName(s) {
  return String(s ?? '').replace(/\s+/g, ' ').replace(/[\s.:-]+$/, '').trim();
}

// "13.0000" -> "13", "0.50" -> "0.5"
function num(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? String(n) : null;
}

export function toResultRow(r) {
  const descriptive = r.descriptive === 1 || (r.text != null && r.text !== '');
  const raw = descriptive ? htmlToText(r.text ?? r.value ?? '') : String(r.value ?? '').trim();
  const value = raw && r.prefix && !descriptive ? `${String(r.prefix).trim()} ${raw}` : raw;

  let low = num(r.low);
  let high = num(r.high);
  if ((low == null || low === '0') && (high == null || high === '0')) {
    low = num(r.tmplLow);
    high = num(r.tmplHigh);
  }
  const hasRange = !(low == null && high == null) && !(low === '0' && high === '0');
  let range = '';
  if (r.showRangeText === 1 && String(r.rangeText ?? '').trim()) range = htmlToText(r.rangeText);
  else if (hasRange) range = `${low ?? ''} – ${high ?? ''}`;

  let flag = null;
  const v = Number(raw);
  if (!descriptive && hasRange && raw !== '' && Number.isFinite(v)) {
    if (low != null && v < Number(low)) flag = 'Low';
    else if (high != null && Number(high) > 0 && v > Number(high)) flag = 'High';
  }

  const unit = String(r.unit ?? '').trim();
  return {
    // Numeric results can be charted over time (see getLabTrend); the key is the component's iProc_id.
    paramId: !descriptive && Number.isFinite(v) && r.paramId != null ? r.paramId : null,
    name: cleanName(r.label) || cleanName(r.componentName) || 'Result',
    value,
    unit: unit === '.' ? '' : unit,
    range,
    flag,
    descriptive,
    impression: htmlToText(r.impression ?? ''),
    remarks: htmlToText(r.remarks ?? ''),
  };
}

const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", deg: '°', micro: 'µ', plusmn: '±' };

// Some descriptive results are stored as HTML. Patients get plain text: tags are removed, never rendered.
export function htmlToText(s) {
  return String(s ?? '')
    .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*\/\s*(p|div|tr|li|h[1-6]|table)\s*>/gi, '\n')
    .replace(/<\s*\/\s*t[dh]\s*>/gi, '  ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, code) => {
      if (code[0] === '#') {
        const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
      }
      return ENTITIES[code.toLowerCase()] ?? m;
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ---------------------------------------------------------------------------------------------------
// Trend: every released numeric value of one component (e.g. Haemoglobin, HbA1c) for this patient.
// The component is identified by its iProc_id, which is the same on Task_List_Dtl and on the result
// template however it was ordered (a CBC or a single test).
// Uses the patient's cached lab list for the test IDs, then seeks Task_List_Dtl on
// IX_OrderDtlIDProcIDReportNo (iEMR_Order_Dtl_id, iProc_id) in chunks, as the lab list does.
const TREND_CHUNK = 400;

export async function getLabTrend(patId, paramId, tests) {
  const param = sqlInt(paramId);
  const byItem = new Map(tests.filter((t) => t.status !== 'Cancelled').map((t) => [t.itemId, t]));
  const ids = [...byItem.keys()].map(sqlInt);

  const tasks = [];
  for (let i = 0; i < ids.length; i += TREND_CHUNK) {
    const rows = await hisQuery(
      `Use KMCH_Lab;
       select t.iTask_list_Dtl_id as taskId, t.iEMR_Order_Dtl_id as itemId, t.bApproved as approved,
              t.bProc_Status as taskStatus, t.bLabDigitalSign as signed, t.dDigital_Approve_dt as approvedOn
       from dbo.Task_List_Dtl t
       where t.iEMR_Order_Dtl_id in (${ids.slice(i, i + TREND_CHUNK).join(', ')}) and t.iProc_id = ${param}`,
      { label: 'labTrendTasks' },
    );
    tasks.push(...rows);
  }
  // Released only: the same rule as the result sheet.
  const released = tasks.filter((t) => t.approved === 1 && t.taskStatus > 2
    && ([1, 2, 3].includes(t.signed) || byItem.get(t.itemId)?.procStatus === 4));
  if (released.length === 0) return null;

  const results = [];
  for (let i = 0; i < released.length; i += TREND_CHUNK) {
    const rows = await hisQuery(
      `Use KMCH_Lab;
       select r.iTask_List_Dtl_id as taskId, r.iProc_Result_id as resultId, bt.iProc_id as paramId,
              bt.cProc_Descriptive as label, cmp.cProc_Name as componentName, bt.bDescriptive as descriptive,
              r.iResult_val as value, r.cResult_Descriptive as text, r.cNumericResult_Prefix as prefix,
              r.iProc_Low_Val as low, r.iProc_High_Val as high, bt.iLow_Val as tmplLow, bt.iHigh_Val as tmplHigh,
              isnull(nullif(ltrim(rtrim(r.cUOM)), ''), u.cUOM) as unit,
              bt.bDisplayRef_Range as showRangeText, bt.cDisplayRef_Range as rangeText
       from dbo.Proc_Result r
       join dbo.Mast_Proc_Bio_template bt on bt.iProc_Template_id = r.iProc_Template_id and bt.bActive = 1
       left join dbo.Mast_Proc cmp on cmp.iProc_id = bt.iProc_id
       left join dbo.UOM u on u.iUom_id = bt.iVal_UOM_id and u.bActive = 1
       where r.iTask_List_Dtl_id in (${released.slice(i, i + TREND_CHUNK).map((t) => sqlInt(t.taskId)).join(', ')})
         and r.bActive = 1 and bt.iProc_id = ${param}`,
      { label: 'labTrendValues' },
    );
    results.push(...rows);
  }

  const taskById = new Map(released.map((t) => [t.taskId, t]));
  const points = [];
  for (const raw of results) {
    const row = toResultRow(raw);
    if (row.paramId == null) continue; // descriptive or not a number
    const task = taskById.get(raw.taskId);
    const test = byItem.get(task?.itemId);
    const num = (x) => (x == null || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
    let low = num(raw.low);
    let high = num(raw.high);
    if (!low && !high) {
      low = num(raw.tmplLow);
      high = num(raw.tmplHigh);
    }
    points.push({
      date: task?.approvedOn || test?.orderDate || null,
      value: Number(String(raw.value).trim()),
      display: row.value,
      flag: row.flag,
      low: low || high ? low : null,
      high: low || high ? high : null,
      unit: row.unit,
      itemId: task?.itemId ?? null,
      testName: test?.testName || null,
    });
  }
  if (points.length === 0) return null;
  points.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const latest = points[points.length - 1];
  return {
    paramId: param,
    name: toResultRow(results[0]).name,
    unit: latest.unit,
    points,
  };
}

// ---------------------------------------------------------------------------------------------------
// Culture & sensitivity (microbiology) results are not in Proc_Result. They follow the vendor report
// KMCH_Lab..CultureIsolateReportNewSE: Culture_Isolate (one per culture test) with the outcome in
// Mast_Organisms (e.g. "PATHOGEN ISOLATED", "NO GROWTH"), up to three isolates (Mast_Isolate), colony
// counts, remarks (Culture_Isolate_Remarks -> Mast_Culture_Remarks) and the antibiotic panel
// (Culture_Result_Antibiotic -> Cul_Master; S / MS / R per isolate).
export async function getCultureResults(taskIds) {
  const byTaskId = await culturesByTask(taskIds);
  return [...taskIds].sort((a, b) => Number(a) - Number(b)).flatMap((id) => byTaskId.get(id) || []);
}

// Cultures of these components: Map of taskId -> cultures, in isolate order.
export async function culturesByTask(taskIds) {
  const byTaskId = new Map();
  for (let i = 0; i < taskIds.length; i += VALUE_CHUNK) {
    for (const [id, list] of await culturesChunk(taskIds.slice(i, i + VALUE_CHUNK))) byTaskId.set(id, list);
  }
  return byTaskId;
}

async function culturesChunk(taskIds) {
  if (!taskIds.length) return new Map();
  const ids = taskIds.map(sqlInt).join(', ');
  const isolates = await hisQuery(
    `Use KMCH_Lab;
     select ci.iCulture_Isolate_id as isolateId, ci.iTask_list_Dtl_id as taskId, mp.cProc_Name as testName,
            outcome.cOrganisms_Name as outcome, spec.cSpecimen_Type as specimenType, ci.cNatureofSpecimen as specimen,
            site.cSiteSpec as site, ci.cInvestigation as investigation, ci.cDirect_Observation as directObservation,
            ci.cMicroscopy as microscopy, ci.cZNObservation as znObservation,
            i1.cIsolate as iso1, ci.cGrowth1 as growth1, cc1.cColony_Count_Prefix as ccPrefix1, cc1.iColony_Count_Superscript as ccSup1,
            i2.cIsolate as iso2, ci.cGrowth2 as growth2, cc2.cColony_Count_Prefix as ccPrefix2, cc2.iColony_Count_Superscript as ccSup2,
            i3.cIsolate as iso3, ci.cGrowth3 as growth3, cc3.cColony_Count_Prefix as ccPrefix3, cc3.iColony_Count_Superscript as ccSup3,
            ci.cGrowth_Comments as growthComments, ci.cResistance_Pattern as resistance1, ci.cResistance_Pattern2 as resistance2,
            ci.cIntrinsic_Resistance as intrinsicResistance, ci.cAntibiotics as antibioticNote, ci.cDiagnosis as diagnosis,
            ci.cClinical_Note as clinicalNote, ci.cComments as comments, rs.cRptStatus as reportStatus, tm.cTestMethod as testMethod
     from dbo.Culture_Isolate ci
     join dbo.Task_List_Dtl tld on tld.iTask_list_Dtl_id = ci.iTask_list_Dtl_id
     left join dbo.Mast_Proc mp on mp.iProc_id = tld.iProc_id
     left join dbo.Mast_Organisms outcome on outcome.iOrganisms_id = ci.iCulture
     left join dbo.Mast_Isolate i1 on i1.iMast_Isolate_id = ci.iIsolate1
     left join dbo.Mast_Isolate i2 on i2.iMast_Isolate_id = ci.iIsolate2
     left join dbo.Mast_Isolate i3 on i3.iMast_Isolate_id = ci.iIsolate3
     left join dbo.A00061_Colony_Count cc1 on cc1.iColony_Count_id = try_cast(ci.cColonyCount1 as int)
     left join dbo.A00061_Colony_Count cc2 on cc2.iColony_Count_id = try_cast(ci.cColonyCount2 as int)
     left join dbo.A00061_Colony_Count cc3 on cc3.iColony_Count_id = try_cast(ci.cColonyCount3 as int)
     left join dbo.Mast_Specimen spec on spec.iSpecimen_Type_id = ci.iSpecimen_id and spec.bActive = 1
     left join dbo.Mast_CultureSiteSpec site on site.iSiteSpec_id = ci.iSiteSpec_id and site.bActive = 1
     left join dbo.Mast_RptStatus rs on rs.iRptStatus_id = ci.iRptStatus_id
     left join dbo.Mast_TestMethod tm on tm.iTestMethod_id = ci.iTestMethod_id
     where ci.iTask_list_Dtl_id in (${ids})
     order by ci.iTask_list_Dtl_id, ci.iCulture_Isolate_id`,
    { label: 'cultureIsolates' },
  );
  if (!isolates.length) return new Map();
  const isoIds = isolates.map((x) => sqlInt(x.isolateId)).join(', ');
  const [antibiotics, remarks] = await Promise.all([
    hisQuery(
      `Use KMCH_Lab;
       select cra.iCulture_Isolate_id as isolateId, cm.cCul_Master as name, cm.iCul_Sort_Order as sortOrder,
              cra.cAntibiotic_Isolate1 as r1, cra.cAntibiotic_Isolate2 as r2, cra.cAntibiotic_Isolate3 as r3,
              cra.cMIC1 as mic1, cra.cMIC2 as mic2, cra.cMIC3 as mic3
       from dbo.Culture_Result_Antibiotic cra
       left join dbo.Cul_Master cm on cm.iCul_Master_id = cra.iCul_Master_id
       where cra.iCulture_Isolate_id in (${isoIds}) and cra.bAntibiotic_Active = 1`,
      { label: 'cultureAntibiotics' },
    ),
    hisQuery(
      `Use KMCH_Lab;
       select cir.iCulture_Isolate_id as isolateId, mcr.cCultureRemarks as remark
       from dbo.Culture_Isolate_Remarks cir
       join dbo.Mast_Culture_Remarks mcr on mcr.iCultureRemarks_id = cir.iCultureRemarks_id and mcr.bActive = 1
       where cir.iCulture_Isolate_id in (${isoIds})
       order by cir.iCulture_Isolate_id, mcr.iCultureRemarks_id`,
      { label: 'cultureRemarks' },
    ),
  ]);
  const byTaskId = new Map();
  for (const c of isolates) {
    if (!byTaskId.has(c.taskId)) byTaskId.set(c.taskId, []);
    byTaskId.get(c.taskId).push(toCulture(c, antibiotics.filter((a) => a.isolateId === c.isolateId), remarks.filter((r) => r.isolateId === c.isolateId)));
  }
  return byTaskId;
}

const SENS = { S: 'Sensitive', MS: 'Moderately sensitive', I: 'Intermediate', R: 'Resistant' };

export function toCulture(c, antibiotics = [], remarks = []) {
  const t = (v) => htmlToText(v ?? '').replace(/^[.\-\s]+$/, '');
  const colony = (prefix, sup) => [t(prefix), sup ? `10^${sup}` : ''].filter(Boolean).join(' ');
  const organisms = [1, 2, 3]
    .map((k) => ({ name: t(c[`iso${k}`]), growth: t(c[`growth${k}`]), colonyCount: colony(c[`ccPrefix${k}`], c[`ccSup${k}`]) }))
    .filter((o) => o.name);
  const slots = organisms.length || 1;
  const panel = antibiotics
    .map((a) => ({
      name: t(a.name),
      sortOrder: a.sortOrder ?? 9999,
      results: [a.r1, a.r2, a.r3].slice(0, slots).map((r) => {
        const code = String(r ?? '').trim().toUpperCase();
        return code ? { code, label: SENS[code] || code } : null;
      }),
      mic: [a.mic1, a.mic2, a.mic3].slice(0, slots).map((m) => t(m)),
    }))
    .filter((a) => a.name && a.results.some(Boolean))
    .sort((x, y) => x.sortOrder - y.sortOrder || x.name.localeCompare(y.name))
    .map(({ sortOrder, ...a }) => a);
  const notes = [
    ...remarks.map((r) => t(r.remark)),
    t(c.growthComments), t(c.comments), t(c.resistance1), t(c.resistance2),
    t(c.intrinsicResistance) && `Intrinsic resistance: ${t(c.intrinsicResistance)}`,
    t(c.antibioticNote),
  ].filter(Boolean);
  return {
    testName: t(c.testName),
    outcome: t(c.outcome),
    specimen: t(c.specimenType) || t(c.specimen),
    site: t(c.site),
    findings: [
      ['Investigation', t(c.investigation)],
      ['Direct observation', t(c.directObservation)],
      ['Microscopy', t(c.microscopy)],
      ['ZN stain', t(c.znObservation)],
      ['Test method', t(c.testMethod)],
    ].filter(([, v]) => v).map(([label, value]) => ({ label, value })),
    organisms,
    antibiotics: panel,
    notes: [...new Set(notes)],
    reportStatus: t(c.reportStatus),
  };
}
