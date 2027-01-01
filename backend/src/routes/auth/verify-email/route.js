import { connectDB } from '../../../lib/mongodb.js';
import User from '../../../models/User.js';
import { hashToken, setSessionCookie, publicUser } from '../../../lib/auth.js';
import { verifyEmailSchema } from '../../../lib/validation.js';
import { ok, fail, readJson, handleError, checkRate, zodFail } from '../../../lib/api.js';
import { NOTIFICATION_TYPES, ROLE_HOME } from '../../../lib/constants.js';
import { notify } from '../../../lib/notifications.js';
import { logActivity } from '../../../lib/activity.js';
import {
  EMAIL_CODE_MAX_ATTEMPTS,
  emailCodeMatches,
  emailVerificationPending,
} from '../../../lib/emailVerification.js';

async function completeVerification(user, req) {
  await notify(user._id, {
    type: NOTIFICATION_TYPES.ACCOUNT,
    title: 'Email verified',
    message: 'Your email address is verified. Thank you for helping rescue food in Karachi.',
    link: user.role === 'welfare' ? '/welfare/profile' : user.role === 'volunteer' ? '/volunteer/profile' : '/donor/profile',
  }).catch(() => {});
  await logActivity({
    actor: user,
    action: 'auth.email_verified',
    entityType: 'User',
    entityId: user._id,
    description: 'Email verified with 6-digit code',
    req,
  }).catch(() => {});
  await setSessionCookie(user);
  return ok({
    success: true,
    message:
      user.role === 'welfare'
        ? 'Email verified. Your organization still needs admin approval before it can request food.'
        : user.role === 'volunteer'
          ? 'Email verified. Your volunteer profile still needs admin approval before you can take deliveries.'
          : 'Your email is verified. Welcome to FoodBridge.',
    user: publicUser(user),
    redirectTo: ROLE_HOME[user.role] || '/',
  });
}

export async function POST(req) {
  const limited = checkRate(req, 'verify-email', { limit: 20, windowMs: 15 * 60 * 1000 });
  if (limited) return limited;

  try {
    const { body, error } = await readJson(req);
    if (error) return error;
    const parsed = verifyEmailSchema.safeParse(body);
    if (!parsed.success) return zodFail(parsed.error);
    const { email, code, token } = parsed.data;

    await connectDB();

    // Legacy verification-link support for accounts created before codes.
    if (token && !code) {
      const user = await User.findOne({
        emailVerificationTokenHash: hashToken(token),
        emailVerificationExpires: { $gt: new Date() },
      }).select('+emailVerificationTokenHash +emailVerificationExpires');
      if (!user) {
        return fail('This verification link is invalid or has expired. Request a new code.', 400, {
          code: 'invalid_or_expired',
        });
      }
      user.emailVerified = true;
      user.emailVerifiedAt = new Date();
      user.emailVerificationTokenHash = undefined;
      user.emailVerificationExpires = undefined;
      await user.save();
      return completeVerification(user, req);
    }

    const user = await User.findOne({ email }).select(
      '+emailVerificationCodeHash +emailVerificationExpires +emailVerificationAttempts'
    );
    if (!user) {
      return fail('No account was found for that email. Check the address or register first.', 404, {
        code: 'account_not_found',
      });
    }
    if (user.status === 'suspended') {
      return fail('This account is suspended. Contact FoodBridge support.', 403, { code: 'suspended' });
    }
    if (!emailVerificationPending(user)) {
      // Already verified (or grandfathered legacy account).
      return completeVerification(user, req);
    }
    if (!user.emailVerificationCodeHash || !user.emailVerificationExpires) {
      return fail('No active code for this account. Tap Resend code to get a new one.', 400, {
        code: 'no_active_code',
      });
    }
    if (new Date(user.emailVerificationExpires).getTime() <= Date.now()) {
      return fail('This code has expired. Tap Resend code to get a new one.', 410, {
        code: 'expired_code',
      });
    }
    if ((user.emailVerificationAttempts || 0) >= EMAIL_CODE_MAX_ATTEMPTS) {
      return fail('Too many wrong attempts. Tap Resend code to get a new code.', 429, {
        code: 'locked',
      });
    }
    if (!emailCodeMatches(user.email, code, user.emailVerificationCodeHash)) {
      const updated = await User.findOneAndUpdate(
        { _id: user._id, emailVerificationCodeHash: user.emailVerificationCodeHash },
        { $inc: { emailVerificationAttempts: 1 } },
        { new: true }
      ).select('+emailVerificationAttempts');
      const attempts = updated?.emailVerificationAttempts || EMAIL_CODE_MAX_ATTEMPTS;
      if (attempts >= EMAIL_CODE_MAX_ATTEMPTS) {
        return fail('Too many wrong attempts. Tap Resend code to get a new code.', 429, {
          code: 'locked',
        });
      }
      return fail(
        `Incorrect code. ${EMAIL_CODE_MAX_ATTEMPTS - attempts} attempt${EMAIL_CODE_MAX_ATTEMPTS - attempts === 1 ? '' : 's'} left.`,
        400,
        { code: 'invalid_code' }
      );
    }

    // Atomic single-use claim: only the request that still sees this exact
    // code hash can flip the account to verified.
    const claimed = await User.findOneAndUpdate(
      {
        _id: user._id,
        emailVerified: false,
        emailVerificationCodeHash: user.emailVerificationCodeHash,
        emailVerificationExpires: { $gt: new Date() },
      },
      {
        $set: { emailVerified: true, emailVerifiedAt: new Date(), lastLoginAt: new Date() },
        $unset: {
          emailVerificationCodeHash: '',
          emailVerificationExpires: '',
          emailVerificationAttempts: '',
          emailVerificationLastSentAt: '',
          emailVerificationTokenHash: '',
        },
      },
      { new: true }
    );
    if (!claimed) {
      return fail('This code was already used. Sign in with your email and password.', 409, {
        code: 'used_code',
      });
    }
    return completeVerification(claimed, req);
  } catch (error) {
    return handleError(error);
  }
}
