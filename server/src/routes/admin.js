import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { config } from '../config.js';
import { audit } from '../middleware/requestContext.js';
import { issueSession } from '../auth/session.js';
import { lastSignIn, toIstString } from '../lastSeen.js';
import { queueSigninRefresh } from '../sync/queue.js';
import { usesCopy } from '../records/index.js';
import { jsonOnly, systemStatus } from './monitor.js';
import {
  AdminUser, ROLES, activeSuperCount, changeOwnPassword, checkLogin, createUser, publicUser, resetPassword,
} from '../admin/users.js';
import { patientForView, patientPhoto, patientSummary, searchPatients, SEARCH_BY } from '../admin/search.js';
import { AUDIT_KINDS, auditLog, hospitalActivity, portalUsage } from '../admin/dashboards.js';

// The /admin page for hospital administration: dashboards, patient search, the patient summary and a read-only
// view of a patient's portal. Every staff member has their own account (src/admin/users.js); every search and
// every patient opened is in the audit log under their username. Reads the portal's copy only, never HIS.

export const ADMIN_COOKIE = 'aph_admin';
const COOKIE_PATH = '/api/admin';

// Each session carries a tag of the account's password time: a password change or reset ends every session.
const pwTag = (u) => String(new Date(u.passwordChangedAt).getTime());

function issueAdminSession(res, user, signedInAt = Math.floor(Date.now() / 1000)) {
  const token = jwt.sign({ sub: String(user._id), role: 'admin', pw: pwTag(user), sat: signedInAt }, config.jwtSecret, {
    expiresIn: `${config.admin.idleMinutes}m`,
  });
  res.cookie(ADMIN_COOKIE, token, {
    httpOnly: true, secure: config.cookieSecure, sameSite: 'strict', path: COOKIE_PATH, maxAge: config.admin.idleMinutes * 60 * 1000,
  });
}

const clearAdminSession = (res) => res.clearCookie(ADMIN_COOKIE, { path: COOKIE_PATH });
const unauthenticated = (res, message = 'Please sign in.') => {
  clearAdminSession(res);
  return res.status(401).json({ code: 'UNAUTHENTICATED', message });
};

// Signed in, account still enabled, password not changed since. Until a first password is changed, only
// /me, /password and /logout work.
const FIRST_PASSWORD_PATHS = new Set(['/me', '/password', '/logout']);
export async function requireAdmin(req, res, next) {
  let claims;
  try {
    claims = jwt.verify(req.cookies?.[ADMIN_COOKIE] ?? '', config.jwtSecret);
    if (claims.role !== 'admin' || !mongoose.isValidObjectId(claims.sub)) throw new Error('not an admin session');
  } catch {
    return unauthenticated(res);
  }
  try {
    const now = Math.floor(Date.now() / 1000);
    if (now - (claims.sat || claims.iat) > config.admin.maxHours * 3600) return unauthenticated(res, 'Your session has ended. Please sign in again.');
    const user = await AdminUser.findById(claims.sub).lean();
    if (!user || user.disabled || pwTag(user) !== claims.pw) return unauthenticated(res, 'Your session has ended. Please sign in again.');
    req.staff = { id: String(user._id), username: user.username, name: user.name, role: user.role, mustChange: Boolean(user.mustChange) };
    // Sliding: renewed while the page is used; ends after the idle time or the absolute limit.
    if (now - claims.iat > (config.admin.idleMinutes * 60) / 2) issueAdminSession(res, user, claims.sat || claims.iat);
    if (req.staff.mustChange && !FIRST_PASSWORD_PATHS.has(req.path)) {
      return res.status(403).json({ code: 'CHANGE_PASSWORD', message: 'Please choose your own password first.' });
    }
    next();
  } catch (err) {
    next(err);
  }
}

export function requireSuper(req, res, next) {
  if (req.staff?.role !== 'super') return res.status(403).json({ code: 'FORBIDDEN', message: 'Only a super admin can do this.' });
  next();
}

function databaseUp(req, res, next) {
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ code: 'DATABASE_DOWN', message: 'The portal database is not reachable. Please try again shortly.' });
  }
  next();
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { code: 'RATE_LIMITED', message: 'Too many attempts. Please wait 15 minutes.' },
});

// Errors thrown with a status (bad input) go back as a message; anything else to the error handler.
const handle = (fn) => async (req, res, next) => {
  try {
    const out = await fn(req, res);
    if (out !== undefined && !res.headersSent) res.json(out);
  } catch (err) {
    if (err.status && err.status < 500) return res.status(err.status).json({ code: 'BAD_REQUEST', message: err.message });
    next(err);
  }
};

const me = (s) => ({ username: s.username, name: s.name, role: s.role, mustChange: s.mustChange });

export const adminRouter = Router();
adminRouter.use(databaseUp);

adminRouter.post('/login', loginLimiter, jsonOnly, audit('admin.login'), handle(async (req, res) => {
  const username = String(req.body?.username ?? '').trim().toLowerCase().slice(0, 40);
  req.staff = { username }; // the audit entry names who tried, also when it fails
  const user = await checkLogin(username, req.body?.password);
  if (!user) return res.status(401).json({ code: 'WRONG_LOGIN', message: 'Wrong username or password, or the account is disabled.' });
  await AdminUser.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });
  issueAdminSession(res, user);
  return me({ ...publicUser(user) });
}));

adminRouter.post('/logout', (req, res) => {
  clearAdminSession(res);
  res.status(204).end();
});

adminRouter.use(requireAdmin);

adminRouter.get('/me', (req, res) => res.json(me(req.staff)));

adminRouter.post('/password', jsonOnly, audit('admin.password'), handle(async (req, res) => {
  await changeOwnPassword(req.staff.id, req.body?.current, req.body?.next);
  // The change ends every session of this account, this one included: sign this one in again.
  issueAdminSession(res, await AdminUser.findById(req.staff.id).lean());
  return { ...me(req.staff), mustChange: false };
}));

// ---- patients ----
adminRouter.get('/search', audit('admin.search'), handle((req) => {
  const by = String(req.query.by ?? '');
  if (!SEARCH_BY.includes(by)) throw Object.assign(new Error('Choose what to search by.'), { status: 400 });
  return searchPatients(by, req.query.q);
}));

const patIdParam = (req) => {
  const id = Number(req.params.patId);
  if (!Number.isSafeInteger(id) || id <= 0) throw Object.assign(new Error('Bad patient id.'), { status: 400 });
  return id;
};

adminRouter.get('/patients/:patId', audit('admin.patient'), handle(async (req, res) => {
  const summary = await patientSummary(patIdParam(req));
  if (!summary) return res.status(404).json({ code: 'NOT_FOUND', message: 'This patient is not in the portal\'s copy.' });
  req.auditPatient = { patId: summary.patId, uhid: summary.profile.uhid };
  return summary;
}));

adminRouter.get('/patients/:patId/photo', handle(async (req, res) => {
  const photo = await patientPhoto(patIdParam(req));
  if (!photo) return res.status(404).json({ code: 'NOT_FOUND', message: 'No photo.' });
  res.type(photo.type).send(photo.bytes);
}));

// Opens the patient's portal in this browser, read-only (src/auth/session.js): the patient's own pages,
// with a banner naming the staff member. Their "new since last visit" markers are left as they are.
adminRouter.post('/patients/:patId/view', jsonOnly, audit('admin.viewAsPatient'), handle(async (req, res) => {
  const p = await patientForView(patIdParam(req));
  if (!p) return res.status(404).json({ code: 'NOT_FOUND', message: 'This patient is not in the portal\'s copy.' });
  req.auditPatient = p;
  issueSession(res, { ...p, adminView: req.staff.username }, toIstString(await lastSignIn(p.patId)));
  queueSigninRefresh(p.patId, { usesCopy: usesCopy() }); // as at a sign-in: the copy is brought up to date
  return { ok: true, minutes: config.adminViewMinutes };
}));

// ---- dashboards ----
adminRouter.get('/dashboard/usage', handle((req) => portalUsage(req.query.period ?? req.query.days)));
adminRouter.get('/dashboard/activity', handle((req) => hospitalActivity(req.query.period ?? req.query.days)));
adminRouter.get('/dashboard/health', handle(() => systemStatus()));

// ---- super admin: the audit log and staff accounts ----
adminRouter.get('/audit', requireSuper, handle((req) => {
  const kind = String(req.query.kind ?? 'all');
  return auditLog({
    kind: AUDIT_KINDS[kind] ? kind : 'all',
    staff: req.query.staff || undefined,
    uhid: /^\d{1,12}$/.test(String(req.query.uhid ?? '')) ? String(req.query.uhid) : undefined,
    day: req.query.day,
    before: req.query.before,
  });
}));

adminRouter.get('/users', requireSuper, handle(async () => {
  const users = await AdminUser.find().sort({ disabled: 1, username: 1 }).lean();
  return users.map(publicUser);
}));

// New account: the first password is returned once, for the super admin to hand over.
adminRouter.post('/users', requireSuper, jsonOnly, audit('admin.userCreate'), handle((req) => (
  createUser({ username: req.body?.username, name: req.body?.name, role: req.body?.role }, req.staff.username)
)));

// One change at a time: { disabled: true|false } | { role: 'super'|'admin' } | { resetPassword: true }.
adminRouter.post('/users/:id', requireSuper, jsonOnly, audit('admin.userChange'), handle(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw Object.assign(new Error('Unknown account.'), { status: 400 });
  const user = await AdminUser.findById(req.params.id).lean();
  if (!user) return res.status(404).json({ code: 'NOT_FOUND', message: 'Unknown account.' });
  const self = String(user._id) === req.staff.id;
  const b = req.body ?? {};
  // There must always be an enabled super admin left.
  const losesLastSuper = async () => user.role === 'super' && !user.disabled && (await activeSuperCount()) <= 1;
  if (typeof b.disabled === 'boolean') {
    if (self && b.disabled) throw Object.assign(new Error('You cannot disable your own account.'), { status: 400 });
    if (b.disabled && (await losesLastSuper())) throw Object.assign(new Error('This is the last super admin.'), { status: 400 });
    await AdminUser.updateOne({ _id: user._id }, { $set: { disabled: b.disabled } });
    return publicUser({ ...user, disabled: b.disabled });
  }
  if (b.role !== undefined) {
    if (!ROLES.includes(b.role)) throw Object.assign(new Error('Unknown role.'), { status: 400 });
    if (b.role !== 'super' && (await losesLastSuper())) throw Object.assign(new Error('This is the last super admin.'), { status: 400 });
    await AdminUser.updateOne({ _id: user._id }, { $set: { role: b.role } });
    return publicUser({ ...user, role: b.role });
  }
  if (b.resetPassword === true) {
    if (self) throw Object.assign(new Error('Change your own password with "Change password".'), { status: 400 });
    return resetPassword(user._id);
  }
  throw Object.assign(new Error('Nothing to change.'), { status: 400 });
}));
