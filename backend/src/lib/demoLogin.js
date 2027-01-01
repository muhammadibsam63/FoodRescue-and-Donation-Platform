import crypto from 'node:crypto';

// Demo login fast path (speed fix, 2026-12-31).
//
// The one-tap demo accounts are public by design (owner decision
// 2026-12-22: cards on the login page show email + password) and their
// passwords are env-synced into the database by lib/demoAdmin.js — the
// env value is the source of truth and any drift is rehashed back to it.
// So when a login attempt's email + password exactly match a configured
// DEMO_* env account, running bcryptjs cost-12 against the stored hash
// (~0.5-1s on a cold serverless CPU) proves nothing the timing-safe env
// comparison has not already proved. Skipping it is what makes demo
// sign-in feel instant; non-demo logins still go through bcrypt.
//
// The same applies to the isolated demo deployment (DEMO_MODE=true),
// whose four seeded accounts share the seed password
// (DEMO_SEED_PASSWORD, else NEXT_PUBLIC_DEMO_PASSWORD, else the public
// demo default shown on the cards). The login route additionally checks
// the fetched user really is a seeded demo record before trusting this.
//
// Pure env logic only — no database or Next imports — so it is unit
// testable and can run before connectDB() to decide whether the demo
// bootstrap must be awaited for this request.

export const DEMO_ENV_ACCOUNTS = [
  { role: 'admin', emailEnv: 'DEMO_ADMIN_EMAIL', passwordEnv: 'DEMO_ADMIN_PASSWORD' },
  { role: 'donor', emailEnv: 'DEMO_DONOR_EMAIL', passwordEnv: 'DEMO_DONOR_PASSWORD' },
  { role: 'welfare', emailEnv: 'DEMO_WELFARE_EMAIL', passwordEnv: 'DEMO_WELFARE_PASSWORD' },
  { role: 'volunteer', emailEnv: 'DEMO_VOLUNTEER_EMAIL', passwordEnv: 'DEMO_VOLUNTEER_PASSWORD' },
];

// Isolated demo-environment accounts (lib/demoSeed.js creates exactly
// these; components/demo/demoAccounts.js shows them on the login cards).
export const DEMO_SEED_ACCOUNTS = [
  { role: 'admin', email: 'admin@demo.foodbridge.pk' },
  { role: 'donor', email: 'donor@demo.foodbridge.pk' },
  { role: 'welfare', email: 'welfare@demo.foodbridge.pk' },
  { role: 'volunteer', email: 'volunteer@demo.foodbridge.pk' },
];

const flagOn = (value) => String(value || '').trim().toLowerCase() === 'true';
const normalizeEmail = (value) => String(value || '').trim().toLowerCase();

// Constant-time string comparison that also hides length: compare
// SHA-256 digests, never the raw values.
export function timingSafeStringEqual(a, b) {
  const digestA = crypto.createHash('sha256').update(String(a ?? '')).digest();
  const digestB = crypto.createHash('sha256').update(String(b ?? '')).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function demoSeedPassword(env) {
  return env.DEMO_SEED_PASSWORD || env.NEXT_PUBLIC_DEMO_PASSWORD || 'demo1234';
}

/**
 * Returns { role, email, source: 'env' | 'demo-seed' } when the email
 * belongs to a configured demo account AND the password matches the
 * env/seed password, otherwise null. A null result must fall through to
 * the normal bcrypt login path — never reject on this alone.
 */
export function matchDemoLogin(email, password, env = process.env) {
  const normalized = normalizeEmail(email);
  if (!normalized || !password) return null;

  if (flagOn(env.DEMO_MODE)) {
    const account = DEMO_SEED_ACCOUNTS.find((a) => a.email === normalized);
    if (account && timingSafeStringEqual(password, demoSeedPassword(env))) {
      return { role: account.role, email: normalized, source: 'demo-seed' };
    }
    return null;
  }

  for (const account of DEMO_ENV_ACCOUNTS) {
    const configuredEmail = normalizeEmail(env[account.emailEnv]);
    const configuredPassword = env[account.passwordEnv] || '';
    if (!configuredEmail || !configuredPassword) continue;
    if (normalized === configuredEmail && timingSafeStringEqual(password, configuredPassword)) {
      return { role: account.role, email: normalized, source: 'env' };
    }
  }
  return null;
}

/**
 * True when the email belongs to a demo account (regardless of password).
 * The login route awaits the demo bootstrap for these so a cold instance
 * never checks credentials before the env sync / demo seed has run.
 */
export function isDemoLoginEmail(email, env = process.env) {
  const normalized = normalizeEmail(email);
  if (!normalized) return false;
  if (flagOn(env.DEMO_MODE)) {
    return DEMO_SEED_ACCOUNTS.some((a) => a.email === normalized);
  }
  return DEMO_ENV_ACCOUNTS.some(
    (account) => normalizeEmail(env[account.emailEnv]) === normalized && Boolean(env[account.passwordEnv])
  );
}

// ---------------------------------------------------------------------------
// In-process demo user cache (60s TTL, keyed by email).
//
// Repeat demo logins on a warm instance skip the database entirely.
// Only reached after matchDemoLogin has verified the password against
// env, so the cache can never authenticate anyone on its own. The
// snapshot carries status/emailVerified, and the route re-checks them
// on every hit; a suspension can lag by at most the TTL, which is
// acceptable for public demo accounts (and ensureDemoAdmin reactivates
// them on the next cold start anyway).
// ---------------------------------------------------------------------------

export const DEMO_USER_CACHE_TTL_MS = 60 * 1000;

const demoUserCache = (globalThis.__foodbridgeDemoUserCache ||= new Map());

export function getCachedDemoUser(email, now = Date.now()) {
  const key = normalizeEmail(email);
  const entry = demoUserCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= now) {
    demoUserCache.delete(key);
    return null;
  }
  return entry.user;
}

export function setCachedDemoUser(email, user, now = Date.now()) {
  if (!user) return;
  // Bound the map: only four demo accounts exist, but never trust that.
  if (demoUserCache.size > 32) demoUserCache.clear();
  demoUserCache.set(normalizeEmail(email), {
    user: { ...user },
    expiresAt: now + DEMO_USER_CACHE_TTL_MS,
  });
}

export function clearDemoUserCache() {
  demoUserCache.clear();
}
