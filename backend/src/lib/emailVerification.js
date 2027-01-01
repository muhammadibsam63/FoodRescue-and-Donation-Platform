import crypto from 'node:crypto';
import { sendEmail, verificationCodeEmail } from './email.js';

export const EMAIL_CODE_TTL_MS = 10 * 60 * 1000;
export const EMAIL_CODE_RESEND_COOLDOWN_MS = 60 * 1000;
export const EMAIL_CODE_MAX_ATTEMPTS = 5;

// Only accounts created after this system shipped carry
// emailVerificationRequired=true. Legacy/demo/seeded accounts (field
// missing or false) are grandfathered as verified for login purposes.
export function emailVerificationPending(user) {
  return Boolean(user?.emailVerificationRequired) && !user?.emailVerified;
}

export function generateEmailCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

export function hashEmailCode(email, code) {
  const secret = process.env.AUTH_SECRET || 'foodbridge-email-verification';
  return crypto
    .createHmac('sha256', secret)
    .update(`${String(email).trim().toLowerCase()}:${String(code).trim()}`)
    .digest('hex');
}

export function emailCodeMatches(email, code, expectedHash) {
  if (!expectedHash) return false;
  const actual = Buffer.from(hashEmailCode(email, code));
  const expected = Buffer.from(String(expectedHash));
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

// Sets a fresh code on the user document (caller saves) and returns the
// plaintext code for the email only. Any previous code is invalidated.
export function issueEmailCode(user, now = new Date()) {
  const code = generateEmailCode();
  user.emailVerificationCodeHash = hashEmailCode(user.email, code);
  user.emailVerificationExpires = new Date(now.getTime() + EMAIL_CODE_TTL_MS);
  user.emailVerificationAttempts = 0;
  user.emailVerificationLastSentAt = now;
  return code;
}

export function resendCooldownRemainingMs(user, now = new Date()) {
  const last = user?.emailVerificationLastSentAt
    ? new Date(user.emailVerificationLastSentAt).getTime()
    : 0;
  if (!last) return 0;
  return Math.max(0, EMAIL_CODE_RESEND_COOLDOWN_MS - (now.getTime() - last));
}

export async function sendVerificationCodeEmail(user, code) {
  return sendEmail({ to: user.email, ...verificationCodeEmail(user.name, code) });
}
