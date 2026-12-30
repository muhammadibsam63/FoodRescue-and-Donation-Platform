import test from 'node:test';
import assert from 'node:assert/strict';

process.env.AUTH_SECRET = 'test-secret-for-email-verification-unit-tests';

const {
  EMAIL_CODE_TTL_MS,
  emailCodeMatches,
  emailVerificationPending,
  generateEmailCode,
  hashEmailCode,
  issueEmailCode,
  resendCooldownRemainingMs,
} = await import('../../lib/emailVerification.js');

test('generated codes are 6 digits', () => {
  for (let i = 0; i < 50; i += 1) assert.match(generateEmailCode(), /^\d{6}$/);
});

test('code hash is bound to the email and matches only the right code', () => {
  const hash = hashEmailCode('User@Example.com', '123456');
  assert.equal(emailCodeMatches('user@example.com', '123456', hash), true);
  assert.equal(emailCodeMatches('user@example.com', '123457', hash), false);
  assert.equal(emailCodeMatches('other@example.com', '123456', hash), false);
  assert.equal(emailCodeMatches('user@example.com', '123456', ''), false);
});

test('legacy and demo accounts are grandfathered, new accounts are pending', () => {
  assert.equal(emailVerificationPending({ emailVerified: false }), false);
  assert.equal(emailVerificationPending({ emailVerified: false, emailVerificationRequired: false }), false);
  assert.equal(emailVerificationPending({ emailVerified: false, emailVerificationRequired: true }), true);
  assert.equal(emailVerificationPending({ emailVerified: true, emailVerificationRequired: true }), false);
});

test('issuing a code sets 10 minute expiry, resets attempts, starts cooldown', () => {
  const now = new Date('2026-12-30T00:00:00Z');
  const user = { email: 'a@b.com', emailVerificationAttempts: 4 };
  const code = issueEmailCode(user, now);
  assert.match(code, /^\d{6}$/);
  assert.equal(user.emailVerificationAttempts, 0);
  assert.equal(user.emailVerificationExpires.getTime() - now.getTime(), EMAIL_CODE_TTL_MS);
  assert.equal(emailCodeMatches('a@b.com', code, user.emailVerificationCodeHash), true);
  assert.ok(resendCooldownRemainingMs(user, new Date(now.getTime() + 30_000)) > 0);
  assert.equal(resendCooldownRemainingMs(user, new Date(now.getTime() + 61_000)), 0);
});
