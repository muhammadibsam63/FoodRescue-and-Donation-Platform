import VolunteerAssignment from '../models/VolunteerAssignment.js';
import VolunteerProfile from '../models/VolunteerProfile.js';
import WelfareOrganization from '../models/WelfareOrganization.js';
import PickupVerification from '../models/PickupVerification.js';
import { NOTIFICATION_TYPES } from './constants.js';
import { areaCoords, haversineKm, sanitizeCoords } from './geo.js';
import { notifyMany } from './notifications.js';
import { displayPickupSecrets, pickupSecretFields } from './pickupSecurity.js';

// Delivery-task marketplace helpers. A task is a VolunteerAssignment row:
// "available" (unclaimed, volunteer null) until an approved volunteer claims
// it or the welfare organization assigns a chosen volunteer.

export const ESTIMATE_SPEED_KMH = 25;
const VOLUNTEER_NOTIFY_CAP = 50;

// Exact coordinates when stored, otherwise the Karachi area centre. Returns
// null when neither is known (callers then store null estimates).
function endpointCoords(record, areaName) {
  return sanitizeCoords(record) || areaCoords(areaName);
}

// Estimated straight-line route from the donation pickup point to the
// organization. This is an estimate only (haversine at an assumed average
// city speed), never live routing; both values are null when an endpoint
// location is unknown.
export function estimateRoute(donation, org) {
  const from = donation ? endpointCoords(donation, donation.pickupArea) : null;
  const to = org ? endpointCoords(org, org.area) : null;
  const km = from && to ? haversineKm(from, to) : null;
  if (km == null || !Number.isFinite(km)) {
    return {
      estimatedDistanceKm: null,
      estimatedDurationMin: null,
      distanceKm: null,
      durationMin: null,
      isEstimate: true,
    };
  }
  const estimatedDistanceKm = Math.round(km * 10) / 10;
  const estimatedDurationMin = Math.max(1, Math.ceil((km / ESTIMATE_SPEED_KMH) * 60));
  return {
    estimatedDistanceKm,
    estimatedDurationMin,
    distanceKm: estimatedDistanceKm,
    durationMin: estimatedDurationMin,
    isEstimate: true,
  };
}

export function deliveryTaskFields({ request, donation, org }) {
  const { estimatedDistanceKm, estimatedDurationMin } = estimateRoute(donation, org);
  return {
    deadline: donation?.pickupWindowEnd || null,
    pickupInstructions: [donation?.specialInstructions, donation?.handlingInstructions]
      .map((v) => (v || '').trim())
      .filter(Boolean)
      .join('\n')
      .slice(0, 1000),
    deliveryInstructions: (request?.collectionNotes || '').trim().slice(0, 1000),
    estimatedDistanceKm,
    estimatedDurationMin,
  };
}

// Notify approved volunteers that a marketplace task can be claimed.
// dedupeKey is per task (plus an optional suffix when a released task becomes
// available again) so re-running ensureDeliveryTask never re-notifies.
export async function notifyVolunteersOfTask(task, donation, { dedupeSuffix = '' } = {}) {
  const profiles = await VolunteerProfile.find({ status: 'approved' })
    .select('user')
    .limit(VOLUNTEER_NOTIFY_CAP)
    .lean();
  const rejected = new Set((task.rejectedBy || []).map(String));
  const recipients = profiles.map((p) => p.user).filter((id) => !rejected.has(String(id)));
  if (!recipients.length) return;
  const deadline = task.deadline ? new Date(task.deadline) : null;
  await notifyMany(recipients, {
    type: NOTIFICATION_TYPES.DELIVERY_AVAILABLE,
    title: 'New delivery task available',
    message:
      `A delivery task for "${donation?.title || 'a donation'}" from ${donation?.pickupArea || 'Karachi'} ` +
      `is available to claim.${deadline ? ` Pickup deadline: ${deadline.toLocaleString('en-GB')}.` : ''}`,
    link: '/volunteer',
    dedupeKey: `delivery_available:${task._id}${dedupeSuffix ? `:${dedupeSuffix}` : ''}`,
  });
}

// Create the marketplace task for a request when no non-cancelled assignment
// exists yet (an assigned/claimed task is returned untouched, so the welfare
// assignment flow and the marketplace can never double-book a request).
// Returns the task (lean) or null when inputs are missing.
export async function ensureDeliveryTask({ request, donation, actor = null } = {}) {
  if (!request?._id || !donation?._id) return null;

  const existing = await VolunteerAssignment.findOne({
    request: request._id,
    status: { $ne: 'cancelled' },
  }).lean();
  if (existing) return existing;

  const org = await WelfareOrganization.findOne({ user: request.organization }).lean();
  let task;
  try {
    task = await VolunteerAssignment.create({
      request: request._id,
      donation: donation._id,
      donor: donation.donor,
      organization: request.organization,
      volunteer: null,
      assignedBy: null,
      source: 'marketplace',
      status: 'available',
      ...deliveryTaskFields({ request, donation, org }),
      history: [
        {
          status: 'available',
          at: new Date(),
          by: actor?.id || actor?._id || null,
          byRole: actor?.role || 'system',
          note: 'Delivery task published for volunteers to claim.',
        },
      ],
    });
  } catch (error) {
    if (error?.code === 11000) {
      // Lost a race with a concurrent assign/ensure: the winner's task stands.
      return VolunteerAssignment.findOne({ request: request._id, status: { $ne: 'cancelled' } }).lean();
    }
    throw error;
  }

  const lean = task.toObject();
  await notifyVolunteersOfTask(lean, donation);
  return lean;
}

// Re-bind the active pickup code/token to a (new) volunteer without changing
// the code the donor already holds: decrypt the stored secrets and re-issue
// the same values with hashes bound to the new volunteer id (null unbinds,
// e.g. when a volunteer releases a task). No-op when there is no active,
// unused code. Attempt/lockout state is preserved.
export async function rebindPickupToVolunteer(requestId, volunteerId) {
  if (!requestId) return false;
  const record = await PickupVerification.findOne({ request: requestId, status: 'active' })
    .select('+code +token +codeCipher +tokenCipher')
    .lean();
  if (!record) return false;
  if (String(record.volunteer || '') === String(volunteerId || '')) return false;

  const { code, token } = displayPickupSecrets(record);
  if (!code || !token) return false;

  const fields = pickupSecretFields({
    code,
    token,
    donationId: record.donation,
    requestId: record.request,
    organizationId: record.organization,
    volunteerId: volunteerId || null,
  });
  // Re-binding must not reset an in-progress lockout.
  delete fields.attempts;
  delete fields.lockedUntil;
  delete fields.lastAttemptAt;

  const updated = await PickupVerification.updateOne(
    { _id: record._id, status: 'active' },
    { $set: fields }
  );
  return updated.modifiedCount > 0;
}
