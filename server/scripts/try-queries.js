// Dev helper: run portal queries for one patient and print a summary.
// Usage: npm run try -- <iPat_id> [module]
// Prints to the terminal only; never write patient data to files in the repo.
import * as patient from '../src/his/queries/patient.js';
import { listVisits } from '../src/his/queries/visits.js';
import { listLabTests } from '../src/his/queries/lab.js';
import { listRadiology } from '../src/his/queries/radiology.js';
import { listPrescriptions } from '../src/his/queries/prescriptions.js';
import { listDischargeSummaries } from '../src/his/queries/discharge.js';
import { listBills, getBillLines, listReceipts } from '../src/his/queries/billing.js';

const [patIdArg, only] = process.argv.slice(2);
if (!patIdArg) {
  console.error('usage: npm run try -- <iPat_id> [module]');
  process.exit(1);
}
const patId = Number(patIdArg);

const checks = {
  profile: () => patient.getProfile(patId),
  visits: () => listVisits(patId),
  lab: () => listLabTests(patId),
  radiology: () => listRadiology(patId),
  prescriptions: () => listPrescriptions(patId),
  discharge: () => listDischargeSummaries(patId),
  bills: () => listBills(patId),
  billLines: async () => {
    const bills = await listBills(patId);
    return bills.length ? getBillLines(patId, bills[0].type, bills[0].billId) : [];
  },
  receipts: () => listReceipts(patId),
};

for (const [name, fn] of Object.entries(checks)) {
  if (only && only !== name) continue;
  const t = Date.now();
  try {
    const out = await fn();
    const n = Array.isArray(out) ? out.length : out ? 1 : 0;
    console.log(`\n== ${name}: ${n} row(s) in ${Date.now() - t}ms`);
    console.dir(Array.isArray(out) ? out.slice(0, 2) : out, { depth: 3, breakLength: 160 });
  } catch (err) {
    console.log(`\n== ${name}: ERROR ${err.message}`);
  }
}
