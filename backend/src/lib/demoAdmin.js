import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import User from '../models/User.js';
import DonorProfile from '../models/DonorProfile.js';
import WelfareOrganization from '../models/WelfareOrganization.js';
import Donation from '../models/Donation.js';
import DonationRequest from '../models/DonationRequest.js';
import VolunteerProfile from '../models/VolunteerProfile.js';
import PickupVerification from '../models/PickupVerification.js';
import Distribution from '../models/Distribution.js';
import VolunteerAssignment from '../models/VolunteerAssignment.js';
import Notification from '../models/Notification.js';
import { isServerDemoMode } from './demoMode.js';

// Owner decision (2026-12-22): the demo accounts are shown as one-tap
// cards on the login page, so all of them are env-synced from DEMO_* env vars
// in production (created if missing, reactivated if suspended,
// password rehashed to the env value so the cards always work). No
// credential fallbacks exist in source. Runs once per server process after
// the first DB connection; failures are non-fatal so a seeding hiccup can
// never take the site down.
const DEMO_ACCOUNTS = [
  {
    role: 'admin',
    name: 'FoodBridge Admin',
    emailEnv: 'DEMO_ADMIN_EMAIL',
    passwordEnv: 'DEMO_ADMIN_PASSWORD',
    legacyEmails: ['admin@foodbridge.local'],
  },
  {
    role: 'donor',
    name: 'Shahzain',
    legacyNames: ['Sadia Rahman', 'Ayesha Khan'],
    emailEnv: 'DEMO_DONOR_EMAIL',
    passwordEnv: 'DEMO_DONOR_PASSWORD',
    legacyEmails: ['donor@foodbridge.pk', 'donor@foodbridge.local', 'donor@gmail.com'],
  },
  {
    role: 'welfare',
    name: 'Muhammad Ali',
    legacyNames: ['Fatima Siddiqui'],
    emailEnv: 'DEMO_WELFARE_EMAIL',
    passwordEnv: 'DEMO_WELFARE_PASSWORD',
    legacyEmails: ['org@foodbridge.pk', 'welfare@foodbridge.local'],
  },
  {
    // Pre-approved demo volunteer. Like the other demo accounts there is no
    // credential fallback in source: set DEMO_VOLUNTEER_EMAIL and
    // DEMO_VOLUNTEER_PASSWORD in the environment or no account is created.
    role: 'volunteer',
    name: 'Demo Volunteer',
    emailEnv: 'DEMO_VOLUNTEER_EMAIL',
    passwordEnv: 'DEMO_VOLUNTEER_PASSWORD',
    legacyEmails: [],
  },
];

let ensurePromise = null;

// Cheap config fingerprint: if every configured demo account already exists
// active with this fingerprint, a cold instance can skip the full sync
// (which costs four sequential bcrypt compares + legacy lookups and was
// adding seconds to the first login on every new serverless instance).
function accountConfig(account) {
  const email = (process.env[account.emailEnv] || '').trim().toLowerCase();
  const password = process.env[account.passwordEnv] || '';
  if (!email || !password) return null;
  const fingerprint = crypto
    .createHash('sha256')
    .update(`${account.role}:${email}:${password}:${account.name}`)
    .digest('hex');
  return { account, email, password, fingerprint };
}

async function demoAccountsAlreadySynced(configs) {
  if (!configs.length) return true;
  // Single query: the fingerprint is stamped only AFTER the full sync
  // (accounts + profiles) completes — see syncDemoAccounts — so a
  // matching fingerprint implies the profiles were created too. No
  // separate profile existence checks on the cold-start path.
  const users = await User.find({ email: { $in: configs.map((c) => c.email) } })
    .select('+demoSyncFingerprint name email role status emailVerified')
    .lean();
  const byEmail = new Map(users.map((u) => [u.email, u]));
  for (const { account, email, fingerprint } of configs) {
    const user = byEmail.get(email);
    if (!user) return false;
    if (user.role !== account.role || user.status !== 'active' || !user.emailVerified) return false;
    if (account.legacyNames?.includes(user.name)) return false;
    if (user.demoSyncFingerprint !== fingerprint) return false;
  }
  return true;
}

async function removeLegacyAccount(legacy, replacement) {
  // Preserve demo data integrity: move the legacy demo account's donations
  // and requests to the replacement demo account, then remove only the
  // legacy demo user and its profile/organization records.
  await Donation.updateMany({ donor: legacy._id }, { $set: { donor: replacement._id } });
  await Donation.updateMany({ acceptedOrganization: legacy._id }, { $set: { acceptedOrganization: replacement._id } });
  await DonationRequest.updateMany({ donor: legacy._id }, { $set: { donor: replacement._id } });
  await PickupVerification.updateMany({ donor: legacy._id }, { $set: { donor: replacement._id } });
  await PickupVerification.updateMany({ organization: legacy._id }, { $set: { organization: replacement._id } });
  await Distribution.updateMany({ organization: legacy._id }, { $set: { organization: replacement._id } });
  await Distribution.updateMany({ recordedBy: legacy._id }, { $set: { recordedBy: replacement._id } });
  await VolunteerAssignment.updateMany({ donor: legacy._id }, { $set: { donor: replacement._id } });
  await VolunteerAssignment.updateMany({ organization: legacy._id }, { $set: { organization: replacement._id } });
  await VolunteerAssignment.updateMany({ volunteer: legacy._id }, { $set: { volunteer: replacement._id } });
  await Notification.updateMany({ user: legacy._id }, { $set: { user: replacement._id } });
  const legacyRequests = await DonationRequest.find({ organization: legacy._id }).select('_id donation');
  for (const request of legacyRequests) {
    const duplicate = await DonationRequest.exists({
      donation: request.donation,
      organization: replacement._id,
      _id: { $ne: request._id },
    });
    if (duplicate) {
      await DonationRequest.deleteOne({ _id: request._id });
    } else {
      await DonationRequest.updateOne({ _id: request._id }, { $set: { organization: replacement._id } });
    }
  }
  await DonorProfile.deleteOne({ user: legacy._id });
  await WelfareOrganization.deleteOne({ user: legacy._id });
  await VolunteerProfile.deleteOne({ user: legacy._id });
  await User.deleteOne({ _id: legacy._id });
}

async function syncDemoAccount(account, { resetPassword = true } = {}) {
  const email = (process.env[account.emailEnv] || '').trim().toLowerCase();
  const password = process.env[account.passwordEnv] || '';
  if (!email || !password) return null;
  const legacyEmails = account.legacyEmails.filter((legacy) => legacy !== email);

  // Note: demoSyncFingerprint is deliberately NOT stamped here. It is
  // stamped in syncDemoAccounts only after profiles exist too, so the
  // single-query fast check can trust a matching fingerprint.
  let user = await User.findOne({ email }).select('+passwordHash +demoSyncFingerprint');
  if (!user && legacyEmails.length) {
    // Rename the previous demo account in place so its donations, requests
    // and profile/organization records stay attached to the demo login.
    user = await User.findOne({ email: { $in: legacyEmails } }).select('+passwordHash +demoSyncFingerprint');
    if (user) user.email = email;
  }
  if (!user) {
    user = await User.create({
      name: account.name,
      email,
      passwordHash: await bcrypt.hash(password, 12),
      role: account.role,
      status: 'active',
      emailVerified: true,
      emailVerificationRequired: false,
    });
  } else {
    let dirty = user.isModified('email');
    if (account.legacyNames?.includes(user.name) && user.name !== account.name) {
      user.name = account.name;
      dirty = true;
    }
    if (user.role !== account.role) {
      user.role = account.role;
      dirty = true;
    }
    if (user.status !== 'active') {
      user.status = 'active';
      user.suspendedReason = '';
      user.suspendedAt = null;
      dirty = true;
    }
    if (!user.emailVerified) {
      user.emailVerified = true;
      dirty = true;
    }
    const matches = resetPassword ? await bcrypt.compare(password, user.passwordHash) : true;
    if (!matches) {
      user.passwordHash = await bcrypt.hash(password, 12);
      user.passwordChangedAt = new Date();
      dirty = true;
    }
    if (dirty) await user.save();
  }

  // Remove any remaining replaced demo accounts so only the configured
  // demo login works for this role.
  if (legacyEmails.length) {
    const legacies = await User.find({ email: { $in: legacyEmails } });
    for (const legacy of legacies) {
      if (String(legacy._id) !== String(user._id)) {
        await removeLegacyAccount(legacy, user);
      }
    }
  }
  return user;
}

async function ensureDemoProfiles(users) {
  const donor = users.donor;
  if (donor) {
    const profile = await DonorProfile.findOne({ user: donor._id });
    if (profile && !profile.phone) {
      profile.phone = '03001112223';
      await profile.save();
    }
    if (!profile) {
      await DonorProfile.create({
        user: donor._id,
        donorType: 'Restaurant',
        phone: '03001112223',
        address: 'Sample address: Karachi Spice Kitchen, Block 4, Clifton, Karachi',
        area: 'Clifton',
        city: 'Karachi',
        lat: 24.8138,
        lng: 67.03,
        bio: 'Sample demo donor profile. A family-run restaurant in Clifton that packs surplus food from catering orders.',
      });
    }
  }

  const welfare = users.welfare;
  if (welfare) {
    const organization = await WelfareOrganization.findOne({ user: welfare._id });
    if (!organization) {
      await WelfareOrganization.create({
        user: welfare._id,
        orgName: 'Al-Noor Community Kitchen',
        regNumber: 'KHI-WO-1001 (sample)',
        contactPerson: 'Muhammad Ali',
        phone: '03001234567',
        description:
          'Sample organization profile for the FoodBridge demo. Al-Noor Community Kitchen is a fictional community kitchen in Clifton that serves daily meals and collects surplus food from local restaurants, bakeries and households.',
        address: 'Sample address: Community Hall, Block 2, Clifton, Karachi',
        area: 'Clifton',
        city: 'Karachi',
        lat: 24.8138,
        lng: 67.03,
        capacityPerDay: 250,
        foodTypes: ['cooked_meals', 'bakery', 'fresh_produce', 'fruits', 'packaged_groceries', 'dry_rations'],
        vehicleType: 'Van / Pickup',
        verificationStatus: 'approved',
        verificationNote: 'Approved demo organization.',
        reviewedAt: new Date(),
      });
    } else {
      let orgDirty = false;
      if (['Fatima Siddiqui', 'Welfare Organization'].includes(organization.contactPerson)) {
        organization.contactPerson = 'Muhammad Ali';
        orgDirty = true;
      }
      if (organization.verificationStatus !== 'approved') {
        organization.verificationStatus = 'approved';
        organization.verificationNote = 'Approved demo organization.';
        organization.reviewedAt = new Date();
        orgDirty = true;
      }
      if (orgDirty) await organization.save();
    }
  }

  const volunteer = users.volunteer;
  if (volunteer) {
    const profile = await VolunteerProfile.findOne({ user: volunteer._id });
    if (!profile) {
      await VolunteerProfile.create({
        user: volunteer._id,
        phone: '03001112224',
        area: 'Clifton',
        city: 'Karachi',
        vehicleType: 'Motorcycle',
        availability: 'Weekdays and weekends (demo)',
        bio: 'Sample demo volunteer profile. Helps welfare organizations collect surplus food from donors in Clifton and nearby areas.',
        status: 'approved',
        reviewNote: 'Approved demo volunteer.',
        reviewedAt: new Date(),
      });
    } else if (profile.status !== 'approved') {
      // Env-synced demo account: keep it assignable like the demo
      // organization stays verified.
      profile.status = 'approved';
      profile.reviewNote = 'Approved demo volunteer.';
      profile.reviewedAt = new Date();
      await profile.save();
    }
  }
}

async function syncDemoAccounts() {
  const configs = DEMO_ACCOUNTS.map(accountConfig).filter(Boolean);
  // Fast path (normal production state): one query verifies all demo
  // accounts already match the env config — no bcrypt work on cold start.
  if (await demoAccountsAlreadySynced(configs)) return;
  const entries = await Promise.all(
    DEMO_ACCOUNTS.map(async (account) => [account.role, await syncDemoAccount(account)])
  );
  const usersByRole = Object.fromEntries(entries);
  await ensureDemoProfiles(usersByRole);
  // Stamp fingerprints LAST: a matching fingerprint must imply accounts
  // AND profiles are in place, because the cold-start fast check above
  // no longer verifies profiles separately. A crash before this point
  // simply re-runs the full sync on the next instance.
  await Promise.all(
    configs.map(({ account, fingerprint }) => {
      const user = usersByRole[account.role];
      if (!user) return null;
      return User.updateOne({ _id: user._id }, { $set: { demoSyncFingerprint: fingerprint } });
    })
  );
}

let ensureFailedAt = 0;

export function ensureDemoAccounts() {
  // Demo isolation: in DEMO_MODE the isolated demo database gets its own
  // seeded accounts (lib/demoSeed.js). The production env-synced demo
  // accounts must never be created there. lib/mongodb.js already skips this
  // call in demo mode; this guard is defence in depth for any other caller.
  if (isServerDemoMode()) return Promise.resolve();
  if (!ensurePromise) {
    // connectDB now calls this on every request (background bootstrap);
    // after a failure, retry at most once a minute instead of hammering
    // the database with a full sync per request.
    if (Date.now() - ensureFailedAt < 60 * 1000) return Promise.resolve();
    ensurePromise = syncDemoAccounts().catch((error) => {
      ensurePromise = null;
      ensureFailedAt = Date.now();
      console.error('ensureDemoAccounts failed:', error?.message || error);
    });
  }
  return ensurePromise;
}

// Backwards-compatible name used by lib/mongodb.js.
export const ensureDemoAdmin = ensureDemoAccounts;
