import jwt from 'jsonwebtoken';
import { config } from '../config.js';

export const COOKIE_NAME = 'aph_session';

// `since` is the previous sign-in time as an IST string (or null): fixed for the whole session, so
// "new since your last visit" stays the same while the patient browses.
// `signedInAt` (seconds) is the original sign-in time: renewals keep it, so the absolute limit holds.
// `patient.adminView` (a staff username) marks a read-only view opened from the admin page (src/routes/admin.js):
// the same pages as the patient sees, nothing can be changed, and it ends after ADMIN_VIEW_MINUTES.
export function issueSession(res, patient, since = null, signedInAt = Math.floor(Date.now() / 1000)) {
  const token = jwt.sign(
    { sub: String(patient.patId), uhid: patient.uhid, name: patient.name, since, sat: signedInAt, ...(patient.adminView ? { adm: patient.adminView } : {}) },
    config.jwtSecret,
    { expiresIn: `${config.sessionMinutes}m` },
  );
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'strict',
    maxAge: config.sessionMinutes * 60 * 1000,
    path: '/api',
  });
}

export function clearSession(res) {
  res.clearCookie(COOKIE_NAME, { path: '/api' });
}

// The patient identity always comes from the signed session, never from
// request parameters, so one patient cannot ask for another patient's data.
export function requireAuth(req, res, next) {
  const token = req.cookies?.[COOKIE_NAME];
  if (!token) return res.status(401).json({ code: 'UNAUTHENTICATED', message: 'Please sign in.' });
  try {
    const claims = jwt.verify(token, config.jwtSecret);
    const patId = Number(claims.sub);
    if (!Number.isSafeInteger(patId)) throw new Error('bad subject');
    const now = Math.floor(Date.now() / 1000);
    const signedInAt = claims.sat || claims.iat;
    const maxSeconds = claims.adm ? config.adminViewMinutes * 60 : config.sessionMaxHours * 3600;
    if (now - signedInAt > maxSeconds) throw new Error('absolute limit reached');
    req.patient = { patId, uhid: claims.uhid, name: claims.name, since: claims.since || null, adminView: claims.adm || null };
    // Sliding session: renew once half the idle time has passed, so a patient who keeps using the
    // portal (or refreshes the page) stays signed in; only inactivity or the absolute limit ends it.
    if (now - claims.iat > (config.sessionMinutes * 60) / 2) {
      issueSession(res, { patId, uhid: claims.uhid, name: claims.name, adminView: claims.adm }, claims.since || null, signedInAt);
    }
    // Admin view: look, never change (no consent, no AI analysis, nothing else a patient can do).
    if (claims.adm && req.method !== 'GET' && req.method !== 'HEAD') {
      return res.status(403).json({ code: 'ADMIN_VIEW', message: 'This is a read-only admin view. Nothing can be changed here.' });
    }
    next();
  } catch {
    clearSession(res);
    return res.status(401).json({ code: 'SESSION_EXPIRED', message: 'Your session has ended. Please sign in again.' });
  }
}
