import { after } from '../../../shims/next-server.js';
import { connectDB } from '../../../lib/mongodb.js';
import User from '../../../models/User.js';
import { verifyPassword, setSessionCookie, publicUser } from '../../../lib/auth.js';
import { loginSchema } from '../../../lib/validation.js';
import { ok, fail, readJson, handleError, checkRate, zodFail } from '../../../lib/api.js';
import { ROLE_HOME } from '../../../lib/constants.js';
import { logActivity } from '../../../lib/activity.js';
import { emailVerificationPending } from '../../../lib/emailVerification.js';
import {
  matchDemoLogin,
  isDemoLoginEmail,
  getCachedDemoUser,
  setCachedDemoUser,
} from '../../../lib/demoLogin.js';

// Fields the login decision + response actually need. The password hash
// is only selected on the normal (non-demo) path.
const LOGIN_USER_FIELDS =
  'name email role status suspendedReason emailVerified emailVerificationRequired demo';

function suspendedFail(user) {
  return fail(
    `This account is suspended.${user.suspendedReason ? ` Reason: ${user.suspendedReason}` : ''} Contact FoodBridge support if you think this is a mistake.`,
    403
  );
}

function unverifiedFail(user) {
  return fail(
    'Please verify your email first. Enter the 6-digit code we sent to your inbox.',
    403,
    { code: 'EMAIL_NOT_VERIFIED', email: user.email }
  );
}

// Bookkeeping never blocks the response: lastLoginAt + audit log run in
// after(), once the session cookie is already on its way to the browser.
// (Same pattern as logout.) Failures are logged, never surfaced.
function scheduleLoginBookkeeping(user, req) {
  after(async () => {
    try {
      await connectDB();
      await Promise.all([
        User.updateOne({ _id: user._id || user.id }, { $set: { lastLoginAt: new Date() } }),
        logActivity({
          actor: user,
          action: 'auth.login',
          entityType: 'User',
          entityId: user._id || user.id,
          description: 'Signed in',
          req,
        }),
      ]);
    } catch (error) {
      console.error('[auth] Login bookkeeping failed:', error?.message || error);
    }
  });
}

function scheduleFailedLoginAudit(user, req) {
  after(async () => {
    try {
      await connectDB();
      await logActivity({
        actor: { id: user._id, name: user.name, role: user.role },
        action: 'auth.login_failed',
        entityType: 'User',
        entityId: user._id,
        description: 'Failed sign-in attempt',
        req,
      });
    } catch (error) {
      console.error('[auth] Failed-login audit failed:', error?.message || error);
    }
  });
}

export async function POST(req) {
  const limited = checkRate(req, 'login', { limit: 15, windowMs: 10 * 60 * 1000 });
  if (limited) return limited;

  try {
    const { body, error } = await readJson(req);
    if (error) return error;

    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) return zodFail(parsed.error);
    const { email, password } = parsed.data;

    const emailLimited = checkRate(req, 'login-email', { limit: 8, windowMs: 10 * 60 * 1000, key: email });
    if (emailLimited) return emailLimited;

    const generic = 'Incorrect email or password.';

    // Demo fast path: the one-tap demo accounts are public and their
    // passwords are env-synced (lib/demoAdmin.js), so an exact env match
    // (timing-safe, lib/demoLogin.js) replaces the bcryptjs cost-12
    // compare that dominated login time. Status / email-verification
    // checks below still run exactly as for any other account.
    const demoMatch = matchDemoLogin(email, password);

    // Demo-account logins (right or wrong password) await the demo
    // bootstrap so a cold instance finishes the env sync / demo seed
    // before credentials are checked; every other request lets it run
    // in the background (see lib/mongodb.js).
    await connectDB({ awaitBootstrap: isDemoLoginEmail(email) });

    if (demoMatch) {
      let user = getCachedDemoUser(demoMatch.email);
      if (!user) {
        const found = await User.findOne({ email: demoMatch.email })
          .select(LOGIN_USER_FIELDS)
          .lean();
        // Trust the fast path only when the record is the expected demo
        // account: same role, and in the isolated demo deployment really
        // a seeded demo record. Anything else falls through to bcrypt.
        if (found && found.role === demoMatch.role && (demoMatch.source !== 'demo-seed' || found.demo)) {
          user = found;
          setCachedDemoUser(demoMatch.email, user);
        }
      }
      if (user) {
        if (emailVerificationPending(user)) return unverifiedFail(user);
        if (user.status === 'suspended') return suspendedFail(user);
        await setSessionCookie(user);
        scheduleLoginBookkeeping(user, req);
        return ok({ user: publicUser(user), redirectTo: ROLE_HOME[user.role] || '/' });
      }
      // Env says this demo account should exist but the database does
      // not have it (bootstrap failed): fall through to the normal path
      // rather than inventing a session.
    }

    let user = await User.findOne({ email }).select('+passwordHash');
    // A simple username can be used instead of the full email address
    // (for example "ayesha" for "ayesha@example.com").
    if (!user && !email.includes('@')) {
      const pattern = new RegExp(`^${email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}@`);
      const matches = await User.find({ email: pattern }).select('+passwordHash').limit(2);
      if (matches.length === 1) user = matches[0];
    }

    if (!user) {
      // Dummy compare so missing accounts take the same time as wrong passwords.
      await verifyPassword(password, '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinva');
      return fail(generic, 401);
    }
    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      scheduleFailedLoginAudit(user, req);
      return fail(generic, 401);
    }

    if (emailVerificationPending(user)) return unverifiedFail(user);
    if (user.status === 'suspended') return suspendedFail(user);

    await setSessionCookie(user);
    scheduleLoginBookkeeping(user, req);
    return ok({ user: publicUser(user), redirectTo: ROLE_HOME[user.role] || '/' });
  } catch (error) {
    return handleError(error);
  }
}
