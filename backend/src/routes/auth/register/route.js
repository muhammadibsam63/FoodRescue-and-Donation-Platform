import { connectDB } from '../../../lib/mongodb.js';
import User from '../../../models/User.js';
import DonorProfile from '../../../models/DonorProfile.js';
import WelfareOrganization from '../../../models/WelfareOrganization.js';
import VolunteerProfile from '../../../models/VolunteerProfile.js';
import { hashPassword, publicUser } from '../../../lib/auth.js';
import { donorRegisterSchema, welfareRegisterSchema } from '../../../lib/validation.js';
import { ok, fail, readJson, handleError, checkRate, zodFail } from '../../../lib/api.js';
import { AREA_MAP, NOTIFICATION_TYPES } from '../../../lib/constants.js';
import { devLinksAllowed, isEmailConfigured } from '../../../lib/email.js';
import {
  emailVerificationPending,
  issueEmailCode,
  resendCooldownRemainingMs,
  sendVerificationCodeEmail,
} from '../../../lib/emailVerification.js';
import { notifyAdmins } from '../../../lib/notifications.js';
import { logAudit, volunteerRegisterSchema } from '../../../lib/volunteer.js';

export async function POST(req) {
  const limited = checkRate(req, 'register', { limit: 6, windowMs: 60 * 60 * 1000 });
  if (limited) return limited;

  try {
    const { body, error } = await readJson(req);
    if (error) return error;

    // Donor, welfare and volunteer accounts can be created here. Admin
    // accounts are never self-service. Volunteers may send either
    // accountType: "volunteer" (existing form convention) or role: "volunteer".
    const requestedType = body.accountType || body.role;
    const accountType = requestedType === 'welfare' ? 'welfare' : requestedType === 'volunteer' ? 'volunteer' : 'donor';
    const schema =
      accountType === 'welfare'
        ? welfareRegisterSchema
        : accountType === 'volunteer'
          ? volunteerRegisterSchema
          : donorRegisterSchema;
    const parsed = schema.safeParse(body);
    if (!parsed.success) return zodFail(parsed.error);
    const data = parsed.data;

    await connectDB();
    const existing = await User.findOne({ email: data.email }).select(
      '+emailVerificationLastSentAt'
    );
    if (existing) {
      // Unverified account: resume instead of dead-ending. A fresh code is
      // sent (respecting the resend cooldown) and the user continues to
      // the verify screen. The original password/profile are untouched.
      if (emailVerificationPending(existing)) {
        let emailSent = false;
        let devCode;
        if (resendCooldownRemainingMs(existing) === 0) {
          const code = issueEmailCode(existing);
          await existing.save();
          const result = await sendVerificationCodeEmail(existing, code);
          emailSent = result.delivered;
          if (!result.delivered && devLinksAllowed()) devCode = code;
        }
        return ok({
          requiresVerification: true,
          resumed: true,
          email: existing.email,
          emailSent,
          emailConfigured: isEmailConfigured(),
          message: emailSent
            ? 'This email is already registered but not verified. We sent a new 6-digit code.'
            : 'This email is already registered but not verified. Enter the code from your email, or resend it from the verify screen.',
          devCode,
        });
      }
      return fail('An account with this email already exists.', 409, {
        fields: { email: 'An account with this email already exists. Try signing in instead.' },
      });
    }

    const passwordHash = await hashPassword(data.password);
    const area = AREA_MAP[data.area];

    const user = new User({
      name: data.name,
      email: data.email,
      passwordHash,
      role: accountType,
      emailVerified: false,
      emailVerificationRequired: true,
    });
    const verificationCode = issueEmailCode(user);
    await user.save();

    try {
      if (accountType === 'donor') {
        await DonorProfile.create({
          user: user._id,
          donorType: data.donorType,
          phone: data.phone,
          address: data.address || '',
          area: data.area,
          lat: area?.lat ?? null,
          lng: area?.lng ?? null,
        });
      } else if (accountType === 'volunteer') {
        // Pending until an admin approves via PATCH /api/admin/volunteers.
        await VolunteerProfile.create({
          user: user._id,
          phone: data.phone || '',
          area: data.area || '',
          address: data.address || '',
          vehicleType: data.vehicleType || data.vehicle || '',
          availability: data.availability || '',
          skills: Array.isArray(data.skills)
            ? data.skills
            : String(data.skills || '')
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
                .slice(0, 12),
          bio: data.bio || '',
          status: 'pending',
        });
      } else {
        await WelfareOrganization.create({
          user: user._id,
          orgName: data.orgName,
          regNumber: data.regNumber,
          contactPerson: data.contactPerson,
          phone: data.phone,
          website: data.website || '',
          description: data.description,
          address: data.address,
          area: data.area,
          lat: area?.lat ?? null,
          lng: area?.lng ?? null,
          capacityPerDay: data.capacityPerDay,
          foodTypes: data.foodTypes,
        });
      }
    } catch (profileError) {
      await User.deleteOne({ _id: user._id });
      throw profileError;
    }

    const emailResult = await sendVerificationCodeEmail(user, verificationCode);

    if (accountType === 'welfare') {
      await notifyAdmins({
        type: NOTIFICATION_TYPES.ORG_VERIFICATION,
        title: 'New organization needs verification',
        message: `${data.orgName} (${data.area}) registered and is waiting for review.`,
        link: '/admin/verifications',
      });
    }

    if (accountType === 'volunteer') {
      await notifyAdmins({
        type: NOTIFICATION_TYPES.ACCOUNT,
        title: 'New volunteer needs approval',
        message: `${data.name}${data.area ? ` (${data.area})` : ''} registered as a volunteer and is waiting for approval.`,
        link: '/admin/volunteers',
      });
    }

    await logAudit({
      actor: { id: user._id, name: user.name, role: user.role },
      action: 'auth.register',
      entityType: 'User',
      entityId: user._id,
      description: `${accountType === 'welfare' ? 'Welfare organization' : accountType === 'volunteer' ? 'Volunteer' : 'Donor'} account registered`,
      req,
    });

    // No session until the email code is verified.
    return ok(
      {
        user: publicUser(user),
        requiresVerification: true,
        email: user.email,
        emailSent: emailResult.delivered,
        emailConfigured: isEmailConfigured(),
        message: emailResult.delivered
          ? 'We sent a 6-digit verification code to your email. Enter it to activate your account.'
          : 'Your account was created, but the verification email could not be sent right now. Use Resend code on the verify screen.',
        ...(accountType === 'volunteer'
          ? { volunteerProfile: { status: 'pending' } }
          : {}),
        devCode: !emailResult.delivered && devLinksAllowed() ? verificationCode : undefined,
      },
      { status: 201 }
    );
  } catch (error) {
    return handleError(error);
  }
}
