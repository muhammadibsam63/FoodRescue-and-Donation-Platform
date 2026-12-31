import mongoose from 'mongoose';
import { ensureDemoAdmin } from './demoAdmin.js';
import { isServerDemoMode, resolveMongoUri } from './demoMode.js';

export { isDemoMode, isServerDemoMode } from './demoMode.js';

const globalCache = globalThis;
if (!globalCache.__foodbridgeMongoose) {
  globalCache.__foodbridgeMongoose = { conn: null, promise: null, uri: null };
}
const cached = globalCache.__foodbridgeMongoose;

// Demo bootstrap guard: a fresh demo deployment starts against an empty
// demo database with no login at all (seed otherwise needs the script or
// an admin, and ensureDemoAdmin is skipped in demo mode). On first connect
// in server demo mode, if the demo DB has zero users, seed once per process.
// seedDemoData's own triple guards re-verify demo mode + demo DB name +
// connected DB name before writing, so this can never seed production.
if (!globalCache.__foodbridgeDemoBootstrap) {
  globalCache.__foodbridgeDemoBootstrap = { promise: null, done: false, failedAt: 0 };
}
const demoBootstrap = globalCache.__foodbridgeDemoBootstrap;

async function ensureDemoSeeded() {
  if (demoBootstrap.done) return;
  // connectDB triggers this per request now; after a failure retry at
  // most once a minute rather than on every request.
  if (!demoBootstrap.promise && Date.now() - demoBootstrap.failedAt < 60 * 1000) return;
  if (!demoBootstrap.promise) {
    demoBootstrap.promise = (async () => {
      const users = mongoose.connection.collection('users');
      const existing = await users.findOne({}, { projection: { _id: 1 } });
      if (existing) {
        demoBootstrap.done = true;
        return;
      }
      // Dynamic import avoids a circular import (demoSeed imports models,
      // which do not import this module, but keep the graph one-way anyway).
      const { seedDemoData } = await import('./demoSeed.js');
      const result = await seedDemoData({ reset: false });
      demoBootstrap.done = true;
      console.log(
        `[demo] Auto-seeded empty demo database "${result.database}" (${result.counts?.users ?? '?'} users, ${result.counts?.donations ?? '?'} donations).`
      );
    })().catch((error) => {
      // Never crash a request because bootstrap seeding failed; allow a
      // later request in this process to retry (after the cooldown).
      demoBootstrap.promise = null;
      demoBootstrap.failedAt = Date.now();
      console.error('[demo] Auto-seed of empty demo database failed:', error?.message || error);
    });
  }
  await demoBootstrap.promise;
}

export async function connectDB({ awaitBootstrap = false } = {}) {
  // Demo isolation: with DEMO_MODE=true this resolves DEMO_MONGODB_URI and
  // hard-fails unless its database name contains "demo" (see lib/demoMode.js).
  // Without DEMO_MODE it is exactly the previous MONGODB_URI behaviour.
  // Resolved per call (not at module load) so the guard always sees the
  // current environment.
  const uri = resolveMongoUri();

  if (cached.uri && cached.uri !== uri) {
    // Never silently switch databases inside one process: a demo/production
    // mix-up here is exactly what isolation exists to prevent.
    throw new Error(
      'Refusing to switch MongoDB database within the same process. Restart the server after changing DEMO_MODE / database environment variables.'
    );
  }

  if (!(cached.conn && mongoose.connection.readyState === 1)) {
    if (!cached.promise) {
      cached.uri = uri;
      cached.promise = mongoose
        .connect(uri, {
          bufferCommands: false,
          // Fail fast on a dead cluster instead of hanging the request;
          // Atlas + same-region functions connect in well under this.
          serverSelectionTimeoutMS: 5000,
          socketTimeoutMS: 30000,
          // Serverless instances are short-lived and single-request-at-a-
          // time-ish: a small pool avoids connection storms against Atlas
          // while minPoolSize keeps one socket warm for the next request.
          maxPoolSize: 5,
          minPoolSize: 1,
          // Skip slow/broken IPv6 DNS paths in some serverless networks.
          family: 4,
        })
        .catch((error) => {
          cached.promise = null;
          cached.uri = null;
          throw error;
        });
    }
    cached.conn = await cached.promise;
  }

  // Demo bootstrap (env-synced demo accounts in production, auto-seed in
  // the isolated demo database) used to be awaited on the first request
  // of every cold instance, adding its round-trips to whatever page or
  // API happened to wake the instance. It now runs in the background —
  // the keep-warm ping and ordinary traffic keep it done — EXCEPT when
  // the caller passes awaitBootstrap: demo-account logins (credentials
  // must not be checked before the sync/seed lands) and /api/health
  // (the warm-up probe deliberately exercises this path). Both
  // bootstraps are once-per-process singletons that swallow their own
  // errors, so the floating promise can never reject unhandled; if the
  // instance freezes mid-sync, the next demo login simply awaits the
  // same in-flight promise after thaw.
  // The env-synced production demo accounts (lib/demoAdmin.js) must never
  // be created in the isolated demo database — the demo seed creates its
  // own @demo.foodbridge.pk accounts there.
  const bootstrap = isServerDemoMode() ? ensureDemoSeeded() : ensureDemoAdmin();
  if (awaitBootstrap) await bootstrap;
  return cached.conn;
}

export function dbState() {
  return mongoose.connection.readyState;
}
