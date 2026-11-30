// The HIS endpoint only accepts a full SQL string (no bound parameters),
// so every value placed into SQL must go through one of these helpers.
// Never interpolate request input into SQL any other way.

export function sqlInt(value) {
  const n = typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(n)) throw new TypeError(`Not a safe integer for SQL: ${value}`);
  return String(n);
}

// UHID (Mast_Patient.iReg_No) is a varchar of digits. Quoted as a string so
// SQL Server can use the IX_IReg_no index (no implicit conversion).
export function sqlUhid(value) {
  const s = String(value ?? '').trim();
  if (!/^\d{1,12}$/.test(s)) throw new TypeError('Invalid UHID');
  return `'${s}'`;
}

// Which patients a query covers. The portal pages ask for one patient ({ patId }); the sync worker copies
// patients in ranges of iPat_id ({ fromPatId, toPatId }) using the same SQL. A range is capped so a
// mistake can never turn into a scan of the whole table on the live HIS.
export const MAX_PAT_RANGE = 20000;

// Census entries: dummy patients registered for the bed census ("Zpatient"), never real people.
// Decided by patient type only: Mast_Patient.iPat_Type_id 62, "ZPATIENT" in KMCH_Billing..Mast_ConcessionSource
// (since Mar 2024; ~494k of 5.29M patients). Bills, visits and price lists are not part of the rule.
// They cannot sign in, and nothing of theirs is read or copied (user decision, 26 Nov 2026).
export const CENSUS_PAT_TYPE = 62;
const notCensus = (column) =>
  `not exists (select 1 from KMCH_FrontOffice.dbo.Mast_Patient zp where zp.iPat_id = ${column} and zp.iPat_Type_id = ${CENSUS_PAT_TYPE})`;

export function patScope(scope, column) {
  if (!/^[a-z]\w*\.\w+$/i.test(column)) throw new TypeError(`Invalid column for scope: ${column}`);
  if (scope?.patId != null) return `(${column} = ${sqlInt(scope.patId)} and ${notCensus(column)})`;
  if (scope?.fromPatId != null && scope?.toPatId != null) {
    const from = Number(sqlInt(scope.fromPatId));
    const to = Number(sqlInt(scope.toPatId));
    if (to < from || to - from >= MAX_PAT_RANGE) throw new RangeError(`Patient range must be 1-${MAX_PAT_RANGE} ids`);
    return `(${column} between ${from} and ${to} and ${notCensus(column)})`;
  }
  throw new TypeError('A patient ({ patId }) or patient range ({ fromPatId, toPatId }) is required');
}

export const isRangeScope = (scope) => scope?.patId == null;

// Rows from a scoped query (each with `patId`) -> Map of patId -> that patient's rows without `patId`,
// in query order. Page functions take their one patient's rows, the sync worker every patient's.
export function byPatient(rows) {
  const map = new Map();
  for (const { patId, ...row } of rows) {
    const id = Number(patId);
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(row);
  }
  return map;
}

// The scope for a page function's single patient.
export const onePatient = (patId) => ({ patId: Number(sqlInt(patId)) });

// Read-only guard: rejects statements containing write/DDL keywords outside string literals.
const WRITE_KEYWORDS = /\b(insert|update|delete|merge|drop|alter|truncate|create|grant|revoke|deny|exec|execute|sp_executesql|xp_\w+|into|backup|restore|shutdown|dbcc)\b/i;

export function assertReadOnly(sql) {
  const withoutStrings = sql.replace(/'(?:[^']|'')*'/g, "''");
  const m = withoutStrings.match(WRITE_KEYWORDS);
  if (m) throw new Error(`Blocked non-read-only SQL keyword: ${m[0]}`);
}
