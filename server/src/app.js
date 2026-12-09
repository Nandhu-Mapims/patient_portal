import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { authRouter } from './routes/auth.js';
import { patientRouter } from './routes/patient.js';
import { requestId, noStore, notFound, errorHandler } from './middleware/requestContext.js';
import { syncHealthHandler } from './sync/healthRoute.js';
import { monitorRouter } from './routes/monitor.js';
import { adminRouter } from './routes/admin.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind the VPS reverse proxy (nginx/caddy)

  app.use(helmet());
  app.use(requestId);
  app.use(express.json({ limit: '10kb' }));
  app.use(cookieParser());

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  // For an uptime monitor: 200 when the sync worker keeps the copy current, 503 with problem codes when not.
  app.get('/api/health/sync', noStore, syncHealthHandler);

  // The React app is served from the same origin, so no CORS is enabled.
  app.use('/api/v1/auth', noStore, authRouter);
  app.use('/api/v1/me', noStore, patientRouter);
  app.use('/api/monitor', noStore, monitorRouter);
  app.use('/api/admin', noStore, adminRouter);
  app.use('/api', notFound);

  // Production: serve the built React app.
  const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
  if (fs.existsSync(dist)) {
    // Built files have content hashes in their names, so they never change: cache them for a year.
    app.use('/assets', express.static(path.join(dist, 'assets'), { index: false, maxAge: '1y', immutable: true }));
    app.use('/assets', (req, res) => res.status(404).type('text/plain').send('Not found'));
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    // App routes get index.html (always re-checked, so a new version is picked up). A missing file under
    // /assets is a 404 (handler above), never index.html: a tab left open from an older
    // version must get a clear failure when it asks for a file that no longer exists (the app then
    // reloads itself, see client/src/lazyWithReload.js).
    app.get(/^\/(?!api\/|assets\/).*/, (req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(dist, 'index.html'));
    });
  }

  app.use(errorHandler);
  return app;
}
