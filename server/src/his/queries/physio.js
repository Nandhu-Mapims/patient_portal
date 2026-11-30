import { hisQuery } from '../client.js';
import { patScope, byPatient, onePatient } from '../sql.js';

// Physiotherapy sessions, OP and IP, from the ASTIL_Physiotherapy module.
//
// Physio_Order is one session request: OP sessions are billed at the OP counter (iBill_Hdr_id) and
// completed by the therapist with SOAP notes (cSubjective / cObjective / cAssessment / cPlan); IP
// sessions are ward requests (cPhysio_Procedure, iPhysio_Type_id -> Mast_PhysioType) posted to the
// IP bill. Services: Physio_Order_Dtl -> KMCH_Billing.Mast_Service.
// Status, as in the vendor report A00061_physiorequeststatus: bStatus 0 = in process, 1 = completed,
// 2 = cancelled (Physio_Order_Cancel.bApproved = 1; a pending request is still in process).
// OP completion notes are often entered days or weeks after the session, so "In progress" on a
// recent OP session usually means the notes are not entered yet.
// Physio_Order has no index on iPat_id; the table is small (~41k rows), so the scan is cheap.
export async function listPhysio(patId) {
  const scope = onePatient(patId);
  return (await physioByPatient(scope)).get(scope.patId) ?? [];
}

// Every patient in the scope: patId -> physiotherapy sessions.
export async function physioByPatient(scope) {
  const rows = await hisQuery(
    `Use ASTIL_Physiotherapy;
     select po.iPat_id as patId, po.iPhysio_Order_id as id, po.dCreate_dt as date, po.dComplete_Entry_dt as completedDate,
            po.iOP_id as opId, po.iIP_id as ipId, ia.iIP_Reg_No as ipNo,
            po.bStatus as status, c.bApproved as cancelApproved,
            d.cDocName as doctor, t.cPhysioType as physioType,
            po.cPhysio_Procedure as requested, po.cRemarks as remarks,
            po.cSubjective as subjective, po.cObjective as objective,
            po.cAssessment as assessment, po.cPlan as planText,
            ms.cService_Name as service
     from dbo.Physio_Order po
     left join dbo.Physio_Order_Dtl pd on pd.iPhysio_Order_id = po.iPhysio_Order_id
     left join KMCH_Billing.dbo.Mast_Service ms on ms.iService_id = pd.iService_id
     left join dbo.Mast_PhysioType t on t.iMast_PhysioType_id = po.iPhysio_Type_id
     left join KMCH_FrontOffice.dbo.Mast_Doctor d on d.iDoc_id = po.iRequest_Doc_id
     left join KMCH_FrontOffice.dbo.Mast_IP_Admission ia on ia.iIP_id = po.iIP_id and po.iIP_id > 0
     outer apply (
       select top 1 x.bApproved from dbo.Physio_Order_Cancel x
       where x.iPhysio_Order_id = po.iPhysio_Order_id order by x.iPhysio_Order_Cancel_id desc
     ) c
     where ${patScope(scope, 'po.iPat_id')}
     order by po.dCreate_dt desc, po.iPhysio_Order_id desc, pd.iPhysio_Order_Dtl_id`,
    { label: 'listPhysio' },
  );
  const out = new Map();
  for (const [id, list] of byPatient(rows)) out.set(id, groupSessions(list));
  return out;
}

// One entry per session; services (one row each from the join) collected underneath. Exported for tests.
export function groupSessions(rows) {
  const byId = new Map();
  for (const r of rows) {
    let s = byId.get(r.id);
    if (!s) {
      const { status, final } = physioStatus(r);
      const soap = [text(r.subjective), text(r.objective), text(r.assessment), text(r.planText)];
      // Ward (IP) therapists usually type only the treatment given ("EXERCISE", "IFT AND WAX") into
      // the first field; when nothing else is filled it is the treatment, not a complaint.
      const onlyFirst = soap[0] && !soap[1] && !soap[2] && !soap[3];
      const labelled = onlyFirst
        ? [['Treatment given', soap[0]]]
        : [['Complaint', soap[0]], ['Findings', soap[1]], ['Assessment', soap[2]], ['Treatment', soap[3]]];
      const notes = final ? labelled.filter(([, v]) => v).map(([label, value]) => ({ label, value })) : [];
      const treatmentText = onlyFirst ? soap[0] : soap[3];
      s = {
        id: r.id, date: r.date, completedDate: final ? r.completedDate : null,
        type: r.ipId > 0 ? 'IP' : 'OP', ipNo: r.ipNo || null,
        status, final, doctor: r.doctor || null,
        physioType: text(r.physioType), requested: text(r.requested),
        services: [], notes,
        treatments: final ? treatmentTerms(treatmentText) : [],
        conditionHelp: final ? conditionHelp(soap[2]) : [],
      };
      byId.set(r.id, s);
    }
    const name = serviceName(r.service);
    if (name && !s.services.includes(name)) s.services.push(name);
  }
  return [...byId.values()];
}

export function physioStatus(r) {
  if (r.status === 1) return { status: 'Completed', final: true };
  if (r.status === 2 && r.cancelApproved === 1) return { status: 'Cancelled', final: false };
  return { status: 'In progress', final: false };
}

// Free text from the module: blanks, "." and the ward placeholder "IP" carry nothing for a patient.
function text(v) {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  if (!s || /^[.\-,/\d\s]*$/.test(s) || /^(ip|op|nil|na|n\/a)$/i.test(s)) return '';
  return s;
}

// "PHYSIO -Pre-Operative Care" -> "Pre-operative care"; "PHYSIOTHERAPY CHARGES" -> "Physiotherapy session".
function serviceName(v) {
  let s = text(v);
  if (!s) return '';
  if (/^physiotherapy charges?$/i.test(s)) return 'Physiotherapy session';
  s = s.replace(/^physio\s*-\s*/i, '').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').trim();
  // Keep short all-caps words (IPT, IFT, CPM) as written; sentence-case the rest.
  const words = s.split(' ').map((w, i) => {
    if (/^[A-Z+]{2,4}$/.test(w) && !/^(AND|THE|FOR)$/.test(w)) return w;
    const lw = w.toLowerCase();
    return i === 0 ? lw[0].toUpperCase() + lw.slice(1) : lw;
  });
  return words.join(' ');
}

// Standard physiotherapy abbreviations used in the treatment plan (cPlan), e.g. "IFT & EXERCISE",
// "US+EX", "IFT IPT", "WAX". Multi-word names are matched first, then single words; words that are
// not treatments (THERAPY, "LOW BACK PAIN") are ignored, and the raw text is always shown as well.
const PHRASES = [
  [/\bELECTRICAL (MUSCLE )?STIMULATION\b/g, 'Electrical muscle stimulation'],
  [/\bULTRA ?SOUND( THERAPY)?\b/g, 'Ultrasound therapy'],
  [/\bLASER( THERAPY)?\b/g, 'Laser therapy'],
  [/\bWAX( BATH)?( THERAPY)?\b/g, 'Wax bath therapy'],
];
const WORDS = {
  IFT: 'Interferential therapy', IFC: 'Interferential therapy', ITF: 'Interferential therapy',
  US: 'Ultrasound therapy', UST: 'Ultrasound therapy', USG: 'Ultrasound therapy',
  WAX: 'Wax bath therapy', WXA: 'Wax bath therapy',
  TENS: 'TENS (nerve stimulation for pain)',
  ES: 'Electrical muscle stimulation', EMS: 'Electrical muscle stimulation', STIMULATION: 'Electrical muscle stimulation',
  SWD: 'Shortwave diathermy', MWD: 'Microwave diathermy',
  IR: 'Infrared therapy', IRR: 'Infrared therapy',
  IPT: 'Lumbar (pelvic) traction', ICT: 'Neck (cervical) traction',
  CPM: 'Continuous passive motion',
  MFR: 'Myofascial release', CRYO: 'Cold (cryo) therapy', CRYOTHERAPY: 'Cold (cryo) therapy',
  MOBILIZATION: 'Joint mobilisation', MOBILISATION: 'Joint mobilisation', MASSAGE: 'Massage',
  EX: 'Exercises', EXS: 'Exercises', EXERCISE: 'Exercises', EXERCISES: 'Exercises', EXERCSE: 'Exercises',
};

export function treatmentTerms(plan) {
  let rest = String(plan ?? '').toUpperCase();
  const found = []; // [position in the text, name]
  for (const [re, name] of PHRASES) {
    // Blank out each phrase with spaces of the same length, so later positions stay true.
    rest = rest.replace(re, (m, ...args) => {
      found.push([args[args.length - 2], name]);
      return ' '.repeat(m.length);
    });
  }
  for (const m of rest.matchAll(/[A-Z]+/g)) {
    // Misspellings seen in the data: EXRECISE, EXERSISES, EXERISE.
    const name = WORDS[m[0]] || (/^EX[A-Z]{3,}$/.test(m[0]) && /S/.test(m[0]) ? 'Exercises' : null);
    if (name) found.push([m.index, name]);
  }
  const out = [];
  for (const [, name] of found.sort((a, b) => a[0] - b[0])) if (!out.includes(name)) out.push(name);
  return out;
}

// Plain-language meaning of the abbreviations and terms most used in the assessment (cAssessment),
// e.g. "OA KNEE", "PA SHOULDER", "IVDP", "PTS WRIST", "TRAPEZITIS". Shown under the assessment as
// "What this means"; the therapist's own wording is always shown too.
const CONDITIONS = [
  [/\bOA\b/, 'OA', 'osteoarthritis, wear and tear of the joint'],
  [/\bPA\b/, 'PA shoulder', 'periarthritis of the shoulder, also called frozen shoulder'],
  [/\b(IVDP|PIVD)\b/, 'IVDP', 'a slipped (prolapsed) disc in the spine'],
  [/\bPTS\b/, 'PTS', 'post-traumatic stiffness, stiffness after an injury or fracture'],
  [/\bLBA\b/, 'LBA', 'low back ache'],
  [/\bACL\b/, 'ACL', 'anterior cruciate ligament, one of the main ligaments of the knee'],
  [/\b(B\/L|BL|BILATERAL)\b/, 'B/L', 'on both sides'],
  [/\bTMJ\b/, 'TMJ', 'the jaw joint'],
  [/\bMCP\b/, 'MCP joint', 'a knuckle joint'],
  [/\bIP\s*(JOINT|JT)\b/, 'IP joint', 'a finger or toe joint'],
  [/\bIT\s*BAND\b/, 'IT band', 'the band of tissue along the outer side of the thigh'],
  [/TRAPEZITIS/, 'Trapezitis', 'strain of the trapezius muscle across the neck and upper back'],
  [/SPONDYLOLISTHESIS/, 'Spondylolisthesis', 'one bone of the spine has slipped forward over the one below'],
  [/SPONDYLOSIS/, 'Spondylosis', 'age-related wear of the spine'],
  [/RADICULOPATHY/, 'Radiculopathy', 'an irritated or pinched nerve root, felt as pain along the arm or leg'],
  [/SCIATICA/, 'Sciatica', 'pain running from the lower back down the leg'],
  [/LATERAL EPICONDYLITIS/, 'Lateral epicondylitis', 'tennis elbow'],
  [/MEDIAL EPIC?ONDYLITIS/, 'Medial epicondylitis', "golfer's elbow"],
  [/PLANTAR FAS?C?I?I?TIS/, 'Plantar fasciitis', 'pain under the heel and along the sole of the foot'],
  [/RETROCALCANEAL BURSITIS/, 'Retrocalcaneal bursitis', 'inflammation just behind the heel'],
  [/CALCANEAL SPUR/, 'Calcaneal spur', 'a small bony growth on the heel bone'],
  [/BELL.?S PALSY/, "Bell's palsy", 'weakness of the facial nerve on one side of the face'],
  [/ROTATOR CUFF/, 'Rotator cuff', 'the muscles and tendons that hold the shoulder joint in place'],
  [/DE ?QU[EA]R?V?[IA]+[NR]?|DEQUERIAN/, "De Quervain's", 'pain and swelling at the thumb side of the wrist'],
  [/TENDINITIS|TENDONITIS/, 'Tendinitis', 'inflammation of a tendon'],
  [/FIBROMYALGIA/, 'Fibromyalgia', 'long-term pain and tenderness in the muscles'],
  [/PARASPINAL/, 'Paraspinal muscle spasm', 'tightness of the muscles beside the spine'],
  [/LUMBAR/, 'Lumbar', 'the lower back'],
  [/CERVICAL/, 'Cervical', 'the neck'],
  [/RHOMBOID/, 'Rhomboid', 'the muscle between the shoulder blades'],
  [/DELTOID/, 'Deltoid', 'the large muscle over the shoulder'],
  [/GLUTEAL/, 'Gluteal', 'the buttock muscles'],
  [/PIRIFORMIS/, 'Piriformis', 'a muscle deep in the buttock'],
  [/\bQL\b/, 'QL', 'quadratus lumborum, a deep muscle of the lower back'],
  [/CHONDROMALACIA/, 'Chondromalacia patella', 'softening of the cartilage under the kneecap'],
  [/COCCYDYNIA/, 'Coccydynia', 'pain at the tailbone'],
  [/TRIGGER (THUMB|FINGER)/, 'Trigger thumb/finger', 'the finger or thumb catches or locks when bent'],
  [/ERB.?S PALSY/, "Erb's palsy", 'weakness of the arm from an injury to the nerves at the shoulder'],
];

export function conditionHelp(assessment) {
  const a = String(assessment ?? '').toUpperCase();
  if (!a) return [];
  return CONDITIONS.filter(([re]) => re.test(a)).map(([, term, meaning]) => ({ term, meaning }));
}
