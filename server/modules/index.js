// Feature modules added after the first build. Each one owns its tables and its API routes,
// so new screens can grow without everything living in server/index.js.
//   export const SCHEMA = `CREATE TABLE IF NOT EXISTS ...`;   (optional)
//   export function upgrade(db) { ... }                        (optional, ALTER TABLE for older databases)
//   export const router = express.Router();                    (mounted under /api, after sign-in)
import { db } from '../db.js';
import * as site from './site.js';
import * as billing from './billing.js';
import * as documents from './documents.js';
import * as admin from './admin.js';

export const MODULES = [site, billing, documents, admin];

export function migrateModules() {
  for (const m of MODULES) {
    if (m.SCHEMA) db.exec(m.SCHEMA);
    if (m.upgrade) m.upgrade(db);
  }
}

export function mountModules(app) {
  for (const m of MODULES) if (m.router) app.use('/api', m.router);
}
