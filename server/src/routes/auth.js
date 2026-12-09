import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { config } from '../config.js';
import { issueSession, clearSession, requireAuth } from '../auth/session.js';
import { audit } from '../middleware/requestContext.js';
import { recordSignIn, toIstString } from '../lastSeen.js';
import { warmStayReports } from '../reports/warm.js';
import { queueSigninRefresh } from '../sync/queue.js';
import { usesCopy, records } from '../records/index.js';

export const authRouter = Router();

const loginLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: config.loginRateLimit,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { code: 'RATE_LIMITED', message: 'Too many attempts. Please wait a few minutes.' },
});

// DEVELOPMENT LOGIN: the UHID alone signs the patient in.
// This must be replaced (e.g. OTP to the registered mobile) before go-live.
authRouter.post('/login', loginLimiter, audit('login'), async (req, res, next) => {
  try {
    if (config.authMode !== 'uhid') {
      return res.status(501).json({ code: 'AUTH_MODE', message: 'This sign-in method is not enabled.' });
    }
    const uhid = String(req.body?.uhid ?? '').trim();
    if (!/^\d{1,12}$/.test(uhid)) {
      return res.status(400).json({ code: 'INVALID_UHID', message: 'Enter a valid UHID (numbers only).' });
    }
    const matches = await records.findByUhid(uhid); // HIS, or the portal's copy (DATA_SOURCE_PATIENTS)
    if (matches.length === 0) {
      return res.status(401).json({ code: 'NOT_FOUND', message: 'No patient record found for this UHID.' });
    }
    if (matches.length > 1) {
      // A few UHIDs are duplicated in the HIS; never guess which person it is.
      return res.status(409).json({
        code: 'AMBIGUOUS_UHID',
        message: 'We could not uniquely identify this UHID. Please contact the hospital help desk.',
      });
    }
    const p = matches[0];
    req.patient = { patId: p.patId, uhid: p.uhid };
    const since = toIstString(await recordSignIn(p.patId));
    issueSession(res, p, since);
    res.json({ uhid: p.uhid, name: p.name, since });
    warmStayReports(p.patId); // after the response: never slows the sign-in
    queueSigninRefresh(p.patId, { usesCopy: usesCopy() }); // fresh copy for this visit (sync worker)
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', (req, res) => {
  clearSession(res);
  res.status(204).end();
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({
    uhid: req.patient.uhid, name: req.patient.name, since: req.patient.since, authMode: config.authMode,
    ...(req.patient.adminView ? { adminView: req.patient.adminView } : {}),
  });
});
