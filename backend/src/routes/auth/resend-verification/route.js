import { connectDB } from '../../../lib/mongodb.js';
import User from '../../../models/User.js';
import { resendVerificationSchema } from '../../../lib/validation.js';
import { ok, readJson, handleError, checkRate, zodFail } from '../../../lib/api.js';
import { devLinksAllowed, isEmailConfigured } from '../../../lib/email.js';
import {
  emailVerificationPending,
  issueEmailCode,
  resendCooldownRemainingMs,
  sendVerificationCodeEmail,
} from '../../../lib/emailVerification.js';

export async function POST(req) {
  const limited = checkRate(req, 'resend-verification', { limit: 5, windowMs: 30 * 60 * 1000 });
  if (limited) return limited;

  try {
    const { body, error } = await readJson(req);
    if (error) return error;
    const parsed = resendVerificationSchema.safeParse(body);
    if (!parsed.success) return zodFail(parsed.error);

    await connectDB();
    const user = await User.findOne({ email: parsed.data.email }).select(
      '+emailVerificationLastSentAt'
    );
    const generic = {
      message: 'If that account exists and is not verified, a new 6-digit code is on its way.',
      cooldownSeconds: 60,
      emailConfigured: isEmailConfigured(),
    };

    if (!user || !emailVerificationPending(user) || user.status !== 'active') return ok(generic);
    // Cooldown: silently keep the existing code valid.
    if (resendCooldownRemainingMs(user) > 0) return ok(generic);

    const code = issueEmailCode(user);
    await user.save();
    const result = await sendVerificationCodeEmail(user, code);
    return ok({
      ...generic,
      emailSent: result.delivered,
      devCode: !result.delivered && devLinksAllowed() ? code : undefined,
    });
  } catch (error) {
    return handleError(error);
  }
}
