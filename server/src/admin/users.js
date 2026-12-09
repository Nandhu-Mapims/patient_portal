import mongoose from 'mongoose';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

// Staff accounts for the /admin page. Each person has their own username and password, so every
// search and every patient opened is logged under their name. Roles:
//   super  everything, plus staff accounts and the audit log
//   admin  dashboards, patient search, patient summary and the read-only patient view
// Passwords are kept only as scrypt hashes. A new or reset password is shown once, and must be changed
// at the next sign-in.

const scryptAsync = promisify(scrypt);
const KEY_LEN = 32;
const COST = { N: 16384, r: 8, p: 1 };
export const ROLES = ['super', 'admin'];
export const MIN_PASSWORD = 10;

const adminUserSchema = new mongoose.Schema(
  {
    username: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    role: { type: String, enum: ROLES, default: 'admin' },
    passwordHash: { type: String, required: true },
    passwordChangedAt: { type: Date, required: true }, // changing it ends every session of this account
    mustChange: { type: Boolean, default: true },
    disabled: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now },
    createdBy: String,
    lastLoginAt: Date,
  },
  { versionKey: false },
);
export const AdminUser = mongoose.models.AdminUser || mongoose.model('AdminUser', adminUserSchema, 'adminUsers');

export const USERNAME = /^[a-z][a-z0-9._-]{2,31}$/;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(String(password), salt, KEY_LEN, COST);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const [kind, salt, key] = String(stored ?? '').split('$');
  if (kind !== 'scrypt' || !salt || !key) return false;
  const expected = Buffer.from(key, 'base64');
  const actual = await scryptAsync(String(password ?? ''), Buffer.from(salt, 'base64'), expected.length, COST);
  return timingSafeEqual(actual, expected);
}

// A first password to hand over (12 letters and digits, no look-alikes).
export function newPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  return [...randomBytes(12)].map((b) => chars[b % chars.length]).join('');
}

export function passwordProblem(password, { username } = {}) {
  const p = String(password ?? '');
  if (p.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (p.length > 200) return 'That password is too long.';
  if (username && p.toLowerCase().includes(String(username).toLowerCase())) return 'Do not use your username in the password.';
  if (/^(.)\1+$/.test(p)) return 'Choose a less predictable password.';
  return null;
}

// Spends the same time when the username does not exist, so a wrong username cannot be told apart.
const DUMMY_HASH = `scrypt$${Buffer.alloc(16).toString('base64')}$${Buffer.alloc(KEY_LEN).toString('base64')}`;
export async function checkLogin(username, password) {
  const user = await AdminUser.findOne({ username: String(username ?? '').trim().toLowerCase() }).lean();
  const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok || user.disabled) return null;
  return user;
}

// What the page and the session may see of an account (never the hash).
export function publicUser(u) {
  return {
    id: String(u._id), username: u.username, name: u.name, role: u.role, mustChange: Boolean(u.mustChange),
    disabled: Boolean(u.disabled), createdAt: u.createdAt, createdBy: u.createdBy ?? null, lastLoginAt: u.lastLoginAt ?? null,
  };
}

// New account with a first password, which is returned once.
export async function createUser({ username, name, role = 'admin' }, by) {
  const u = String(username ?? '').trim().toLowerCase();
  if (!USERNAME.test(u)) throw Object.assign(new Error('Username: 3-32 small letters, digits, . _ or -, starting with a letter.'), { status: 400 });
  if (!String(name ?? '').trim()) throw Object.assign(new Error('Enter the person\'s name.'), { status: 400 });
  if (!ROLES.includes(role)) throw Object.assign(new Error('Unknown role.'), { status: 400 });
  if (await AdminUser.exists({ username: u })) throw Object.assign(new Error('That username is already taken.'), { status: 409 });
  const password = newPassword();
  const user = await AdminUser.create({
    username: u, name: String(name).trim().slice(0, 80), role, passwordHash: await hashPassword(password),
    passwordChangedAt: new Date(), mustChange: true, createdBy: by,
  });
  return { user: publicUser(user.toObject()), password };
}

// A new first password (forgotten password, or a person leaving a shared desk signed in).
export async function resetPassword(id) {
  const password = newPassword();
  const user = await AdminUser.findByIdAndUpdate(
    id,
    { $set: { passwordHash: await hashPassword(password), passwordChangedAt: new Date(), mustChange: true } },
    { new: true, lean: true },
  );
  return user ? { user: publicUser(user), password } : null;
}

export async function changeOwnPassword(id, current, next) {
  const user = await AdminUser.findById(id).lean();
  if (!user || !(await verifyPassword(current, user.passwordHash))) {
    throw Object.assign(new Error('Your current password is not right.'), { status: 400 });
  }
  const problem = passwordProblem(next, user);
  if (problem) throw Object.assign(new Error(problem), { status: 400 });
  if (await verifyPassword(next, user.passwordHash)) throw Object.assign(new Error('Choose a password different from the current one.'), { status: 400 });
  const changedAt = new Date();
  await AdminUser.updateOne({ _id: id }, { $set: { passwordHash: await hashPassword(next), passwordChangedAt: changedAt, mustChange: false } });
  return changedAt;
}

export const activeSuperCount = () => AdminUser.countDocuments({ role: 'super', disabled: false });
