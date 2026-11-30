import mongoose from 'mongoose';
import { config } from './config.js';

// Append-only record of who viewed what. Stores identifiers only, never
// medical content.
const auditSchema = new mongoose.Schema(
  {
    at: { type: Date, default: Date.now, index: true },
    patId: { type: Number, index: true },
    uhid: String,
    action: String,
    path: String,
    status: Number,
    ms: Number,
    ip: String,
    userAgent: String,
    requestId: String,
  },
  { versionKey: false },
);
const AuditEvent = mongoose.model('AuditEvent', auditSchema, 'auditEvents');

let mongoReady = false;

export function isAuditStoreReady() {
  return mongoReady && mongoose.connection.readyState === 1;
}

export async function connectAuditStore() {
  if (!config.mongoUri) {
    console.warn('[audit] MONGO_URI not set: audit events go to stdout');
    return;
  }
  try {
    await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 5000 });
    mongoReady = true;
    console.log('[audit] connected to MongoDB');
  } catch (err) {
    console.error(`[audit] MongoDB unavailable (${err.message}); audit events go to stdout`);
  }
}

export function recordAudit(event) {
  if (mongoReady && mongoose.connection.readyState === 1) {
    AuditEvent.create(event).catch((err) => {
      console.error('[audit] write failed:', err.message, JSON.stringify(event));
    });
  } else {
    console.log('[audit]', JSON.stringify(event));
  }
}
