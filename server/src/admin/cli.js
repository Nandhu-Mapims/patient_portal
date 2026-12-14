import mongoose from 'mongoose';
import { config } from '../config.js';
import { AdminUser, createUser, resetPassword, publicUser } from './users.js';
import { STORE_MODELS } from '../store/models.js';
import { dataHash } from '../store/docs.js';
import { patientExtras } from './searchFields.js';

// Admin page accounts and upkeep, from server/ (on the VPS: docker compose exec api npm run admin -- ...):
//   npm run admin -- add <username> --name "Full Name" [--super]   new account; prints its first password once
//   npm run admin -- reset <username>                              new first password (printed once)
//   npm run admin -- disable <username> | enable <username>
//   npm run admin -- list
//   npm run admin -- fill-search [--batch 1000]   search keys (mobile, name words) for patients copied before
//                                                 the admin page existed; safe to stop and run again
//   npm run admin -- check-numbers [--days 7]     the admin page's hospital counts against HIS, per day
//                                                 (counts only; read-only; one HIS query at a time)
// The first account must be made here with --super; after that, super admins add people on the page.

function parseArgs(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      opt[k] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    } else pos.push(a);
  }
  return { pos, opt };
}

async function fillSearch(batch) {
  const Patients = STORE_MODELS.patients;
  await Patients.syncIndexes();
  const todo = await Patients.countDocuments({ find: { $exists: false } });
  console.log(`[admin] ${todo} patients need search keys`);
  let done = 0;
  let seen = 0;
  let lastId = '';
  const t0 = Date.now();
  let stop = false;
  process.on('SIGINT', () => { stop = true; console.log('[admin] Ctrl+C: stopping after this batch'); });
  // Walk the collection once in _id order (each batch starts where the last ended), so every batch is as fast as the first.
  while (!stop && todo > 0) {
    const docs = await Patients.find({ _id: { $gt: lastId } }, { data: 1, seq: 1, dead: 1, find: 1 }).sort({ _id: 1 }).limit(batch).lean();
    if (!docs.length) break;
    lastId = docs.at(-1)._id;
    seen += docs.length;
    // The same extra fields and change hash the sync worker writes, so it does not rewrite these records.
    const ops = docs.filter((d) => !d.find).map((d) => {
      const extra = patientExtras(d.data, d.dead);
      return { updateOne: { filter: { _id: d._id }, update: { $set: { ...extra, hash: dataHash({ data: d.data, seq: d.seq, extra }) } } } };
    });
    if (ops.length) await Patients.bulkWrite(ops, { ordered: false });
    done += ops.length;
    if ((seen / batch) % 50 === 0) console.log(`[admin] ${done} of ${todo} filled (${Math.round((Date.now() - t0) / 1000)} s)`);
    await new Promise((r) => setTimeout(r, 50)); // leave room for the portal and the sync worker
  }
  console.log(`[admin] filled ${done} in ${Math.round((Date.now() - t0) / 1000)} s${stop ? ' (stopped; run again to continue)' : ''}`);
}

async function main() {
  const { pos, opt } = parseArgs(process.argv.slice(2));
  const [cmd, username] = pos;
  if (!cmd) {
    console.log('Usage: npm run admin -- <add|reset|disable|enable|list|fill-search|check-numbers> ...  (see src/admin/cli.js)');
    return;
  }
  if (!config.mongoUri) throw new Error('MONGO_URI is not set');
  await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 5000 });
  try {
    await AdminUser.syncIndexes();
    const find = async () => {
      const u = await AdminUser.findOne({ username: String(username ?? '').toLowerCase() }).lean();
      if (!u) throw new Error(`no account "${username}"`);
      return u;
    };
    if (cmd === 'add') {
      if (!opt.name || opt.name === true) throw new Error('add needs --name "Full Name"');
      const { user, password } = await createUser({ username, name: opt.name, role: opt.super ? 'super' : 'admin' }, 'command line');
      console.log(`[admin] added ${user.username} (${user.role}). First password, shown only now: ${password}`);
      console.log('[admin] They must choose their own password at the first sign-in.');
    } else if (cmd === 'reset') {
      const { password } = await resetPassword((await find())._id);
      console.log(`[admin] new first password for ${username}, shown only now: ${password}`);
    } else if (cmd === 'disable' || cmd === 'enable') {
      await AdminUser.updateOne({ _id: (await find())._id }, { $set: { disabled: cmd === 'disable' } });
      console.log(`[admin] ${username} ${cmd}d`);
    } else if (cmd === 'list') {
      for (const u of (await AdminUser.find().sort({ username: 1 }).lean()).map(publicUser)) {
        console.log(`${u.username.padEnd(20)} ${u.role.padEnd(6)} ${u.disabled ? 'disabled' : 'active  '} last sign-in ${u.lastLoginAt?.toISOString?.() ?? 'never'}`);
      }
    } else if (cmd === 'check-numbers') {
      const { checkNumbers } = await import('./checkNumbers.js');
      if (await checkNumbers(Math.min(31, Math.max(1, Number(opt.days) || 7)))) process.exitCode = 2;
    } else if (cmd === 'fill-search') {
      await fillSearch(Math.min(5000, Math.max(100, Number(opt.batch) || 1000)));
    } else {
      throw new Error(`unknown command ${cmd}`);
    }
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error(`[admin] ${err.message}`);
  process.exitCode = 1;
});
