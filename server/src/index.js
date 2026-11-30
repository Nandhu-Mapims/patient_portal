import { config } from './config.js';
import { createApp } from './app.js';
import { connectAuditStore } from './audit.js';
import { usesCopy } from './records/index.js';
import { startSyncMonitor } from './sync/monitor.js';

if (config.authMode === 'uhid') {
  console.warn('[auth] DEVELOPMENT LOGIN ENABLED: UHID alone signs a patient in. Do not expose publicly.');
}

await connectAuditStore();

createApp().listen(config.port, () => {
  console.log(`[server] APH patient portal API on http://localhost:${config.port}`);
});

// Alerts when the sync worker stops or falls behind: on when pages read the copy (or SYNC_MONITOR=on).
if (config.alerts.monitor === 'on' || (config.alerts.monitor !== 'off' && usesCopy())) startSyncMonitor();
