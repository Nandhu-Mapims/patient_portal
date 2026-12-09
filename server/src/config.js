const env = process.env;

function required(name) {
  const v = env[name];
  if (!v) throw new Error(`Missing required environment variable ${name}`);
  return v;
}

export const config = {
  port: Number(env.PORT || 4100),
  his: {
    url: env.HIS_URL || '', // only in .env: the address is never kept in the code
    conn: env.HIS_CONN || '',
    cookie: env.HIS_COOKIE || '',
    timeoutMs: Number(env.HIS_TIMEOUT_MS || 20000),
    maxConcurrency: Number(env.HIS_MAX_CONCURRENCY || 4),
    slowMs: Number(env.HIS_SLOW_MS ?? 3000), // log HIS queries slower than this
  },
  reports: {
    // Base URL of the finalized-report service, e.g. http://<host>:<port>
    baseUrl: env.REPORTS_API_URL || '',
    // A stay's first request makes the service build its PDFs (20-30 s), so allow a full minute.
    timeoutMs: Number(env.REPORTS_TIMEOUT_MS || 60000),
  },
  pacs: {
    // Base URL of PACS Connect (scan reports), e.g. http://<host>:<port>
    baseUrl: env.PACS_API_URL || '',
    timeoutMs: Number(env.PACS_TIMEOUT_MS || 30000),
  },
  jwtSecret: required('JWT_SECRET'),
  sessionMinutes: Number(env.SESSION_MINUTES || 30), // signed out after this long without using the portal
  sessionMaxHours: Number(env.SESSION_MAX_HOURS || 12), // and always after this long since sign-in
  cookieSecure: env.COOKIE_SECURE === 'true',
  authMode: env.AUTH_MODE || 'uhid',
  loginRateLimit: Number(env.LOGIN_RATE_LIMIT || 20), // sign-in attempts per IP per 10 minutes
  // The /monitor page for IT (src/routes/monitor.js). No password = no monitor page.
  monitor: { password: env.MONITOR_PASSWORD || '' },
  // The /admin page (src/routes/admin.js): staff accounts are made with `npm run admin` and on the page.
  admin: {
    idleMinutes: Number(env.ADMIN_IDLE_MINUTES || 30), // signed out after this long without using the page
    maxHours: Number(env.ADMIN_MAX_HOURS || 10), // and always after this long since sign-in
  },
  adminViewMinutes: Number(env.ADMIN_VIEW_MINUTES || 30), // a read-only "view as patient" ends after this long
  mongoUri: env.MONGO_URI || '',
  // Alerts to IT about the sync worker (src/alerts.js, src/sync/monitor.js). The monitor runs in the API
  // when pages read the copy, or when SYNC_MONITOR=on; SYNC_MONITOR=off switches it off.
  alerts: {
    webhookUrl: env.SYNC_ALERT_WEBHOOK_URL || '',
    monitor: (env.SYNC_MONITOR || '').toLowerCase(),
    healthToken: env.SYNC_HEALTH_TOKEN || '', // if set, /api/health/sync needs ?token=<it>
  },
  // Sync worker (src/sync/worker.js): weekly full refresh of the copy, in an IST night window.
  sync: {
    refreshDay: Number(env.SYNC_REFRESH_DAY ?? 0), // 0 = Sunday
    refreshStart: env.SYNC_REFRESH_START || '22:00',
    refreshEnd: env.SYNC_REFRESH_END || '06:00',
  },
  // Where pages read records (src/records/index.js): live | store | store+live, per module.
  // DATA_SOURCE sets every module; DATA_SOURCE_<MODULE> (e.g. DATA_SOURCE_PHARMACY_BILLS) overrides one.
  dataSource: {
    default: env.DATA_SOURCE || 'live',
    ...Object.fromEntries(['patients', 'visits', 'lab', 'scans', 'medicines', 'pharmacyBills', 'bills', 'insurance',
      'surgeries', 'physio', 'stays', 'discharge', 'photos', 'insights']
      .map((m) => [m, env[`DATA_SOURCE_${m.replace(/[A-Z]/g, '_$&').toUpperCase()}`] || ''])),
  },
  // AI Health Insights. The provider is a setting so it can be changed without code changes.
  // Keys live only in .env, never in code or logs.
  ai: {
    provider: (env.AI_PROVIDER || 'gemini').toLowerCase(),
    apiKey: env.AI_API_KEY || env.GEMINI_API_KEY || '',
    model: env.AI_MODEL || 'gemini-3.6-flash',
    // Tried once if the main model is busy or not responding ('' = no backup).
    fallbackModel: env.AI_FALLBACK_MODEL ?? 'gemini-3.5-flash',
    timeoutMs: Number(env.AI_TIMEOUT_MS || 60000), // per attempt
    dailyPerPatient: Number(env.AI_DAILY_PER_PATIENT || 1), // fresh analyses per patient per day (IST)
  },
  // Tamil translation of the AI's English explanation (Sarvam AI). Optional: without it, English only.
  sarvam: {
    apiKey: env.SARVAM_API_KEY || '',
    model: env.SARVAM_MODEL || 'sarvam-translate:v1',
    timeoutMs: Number(env.SARVAM_TIMEOUT_MS || 30000),
  },
};

for (const [module, mode] of Object.entries(config.dataSource)) {
  if (mode && !['live', 'store', 'store+live'].includes(mode)) {
    const name = module === 'default' ? 'DATA_SOURCE' : `DATA_SOURCE_${module.replace(/[A-Z]/g, '_$&').toUpperCase()}`;
    throw new Error(`${name} must be live, store or store+live`);
  }
}

if (config.jwtSecret === 'change-me' && env.NODE_ENV === 'production') {
  throw new Error('JWT_SECRET must be changed in production');
}
