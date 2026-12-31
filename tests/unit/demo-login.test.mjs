import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  matchDemoLogin,
  isDemoLoginEmail,
  timingSafeStringEqual,
  getCachedDemoUser,
  setCachedDemoUser,
  clearDemoUserCache,
  DEMO_USER_CACHE_TTL_MS,
} from '../../lib/demoLogin.js';

const ENV = {
  DEMO_ADMIN_EMAIL: 'Admin@Example.com',
  DEMO_ADMIN_PASSWORD: 'admin-secret',
  DEMO_DONOR_EMAIL: 'donor@example.com',
  DEMO_DONOR_PASSWORD: 'donor-secret',
  // welfare/volunteer intentionally unconfigured
};

test('demo fast path matches configured env accounts only', () => {
  assert.deepEqual(matchDemoLogin('admin@example.com', 'admin-secret', ENV), {
    role: 'admin',
    email: 'admin@example.com',
    source: 'env',
  });
  // Email matching is case/space-insensitive, password is exact.
  assert.equal(matchDemoLogin('  ADMIN@example.com ', 'admin-secret', ENV)?.role, 'admin');
  assert.equal(matchDemoLogin('admin@example.com', 'Admin-secret', ENV), null);
  assert.equal(matchDemoLogin('admin@example.com', 'wrong', ENV), null);
  assert.equal(matchDemoLogin('admin@example.com', '', ENV), null);
  // Right password, wrong account: no cross-account match.
  assert.equal(matchDemoLogin('donor@example.com', 'admin-secret', ENV), null);
  // Unconfigured demo roles and ordinary users never fast-path.
  assert.equal(matchDemoLogin('welfare@example.com', 'welfare-secret', ENV), null);
  assert.equal(matchDemoLogin('someone@gmail.com', 'admin-secret', ENV), null);
  assert.equal(matchDemoLogin('', 'admin-secret', ENV), null);
});

test('demo login email detection ignores password, respects config', () => {
  assert.equal(isDemoLoginEmail('admin@example.com', ENV), true);
  assert.equal(isDemoLoginEmail('DONOR@example.com', ENV), true);
  assert.equal(isDemoLoginEmail('welfare@example.com', ENV), false);
  assert.equal(isDemoLoginEmail('someone@gmail.com', ENV), false);
  // Email configured but password missing -> not a demo login.
  assert.equal(
    isDemoLoginEmail('a@example.com', { DEMO_ADMIN_EMAIL: 'a@example.com' }),
    false
  );
});

test('isolated demo mode matches seeded accounts with the seed password', () => {
  const demoEnv = { DEMO_MODE: 'true', DEMO_SEED_PASSWORD: 'seed-pass', ...ENV };
  assert.deepEqual(matchDemoLogin('volunteer@demo.foodbridge.pk', 'seed-pass', demoEnv), {
    role: 'volunteer',
    email: 'volunteer@demo.foodbridge.pk',
    source: 'demo-seed',
  });
  // Production env accounts must not fast-path inside the demo deployment.
  assert.equal(matchDemoLogin('admin@example.com', 'admin-secret', demoEnv), null);
  assert.equal(isDemoLoginEmail('admin@demo.foodbridge.pk', demoEnv), true);
  assert.equal(isDemoLoginEmail('admin@example.com', demoEnv), false);
  // Password source order: DEMO_SEED_PASSWORD, then NEXT_PUBLIC_DEMO_PASSWORD,
  // then the public demo default shown on the login cards.
  assert.equal(
    matchDemoLogin('admin@demo.foodbridge.pk', 'public-pass', {
      DEMO_MODE: 'true',
      NEXT_PUBLIC_DEMO_PASSWORD: 'public-pass',
    })?.role,
    'admin'
  );
  assert.equal(
    matchDemoLogin('admin@demo.foodbridge.pk', 'demo1234', { DEMO_MODE: 'true' })?.role,
    'admin'
  );
  assert.equal(
    matchDemoLogin('admin@demo.foodbridge.pk', 'demo1234', {
      DEMO_MODE: 'true',
      DEMO_SEED_PASSWORD: 'changed',
    }),
    null
  );
});

test('timing-safe compare handles length differences', () => {
  assert.equal(timingSafeStringEqual('abc', 'abc'), true);
  assert.equal(timingSafeStringEqual('abc', 'abcd'), false);
  assert.equal(timingSafeStringEqual('', ''), true);
  assert.equal(timingSafeStringEqual(null, 'x'), false);
});

test('demo user cache expires after its TTL', () => {
  clearDemoUserCache();
  const user = { _id: 'u1', name: 'Demo', email: 'admin@example.com', role: 'admin', status: 'active' };
  setCachedDemoUser('Admin@Example.com', user, 1000);
  assert.equal(getCachedDemoUser('admin@example.com', 1000)?.name, 'Demo');
  assert.equal(
    getCachedDemoUser('admin@example.com', 1000 + DEMO_USER_CACHE_TTL_MS - 1)?.name,
    'Demo'
  );
  assert.equal(getCachedDemoUser('admin@example.com', 1000 + DEMO_USER_CACHE_TTL_MS), null);
  assert.equal(getCachedDemoUser('nobody@example.com', 1000), null);
  clearDemoUserCache();
  assert.equal(getCachedDemoUser('admin@example.com', 1000), null);
});
