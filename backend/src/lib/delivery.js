import VolunteerAssignment from '../models/VolunteerAssignment.js';
import VolunteerProfile from '../models/VolunteerProfile.js';
import WelfareOrganization from '../models/WelfareOrganization.js';
import PickupVerification from '../models/PickupVerification.js';
import Donation from '../models/Donation.js';
import DonationRequest from '../models/DonationRequest.js';
import { NOTIFICATION_TYPES, normalizeCollectionMethod } from './constants.js';
import { areaCoords, haversineKm, sanitizeCoords } from './geo.js';
import { notify, notifyMany } from './notifications.js';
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
  // Direct collection never gets a volunteer task.
  if (normalizeCollectionMethod(request.collectionMethod) === 'organization_direct') return null;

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

/* ----------------------- Self-pickup task closure ----------------------- */

// A task can still be closed by an organization collecting the food itself
// only before a volunteer has collected it. Once collected/delivering, the
// volunteer physically has the food and the task must run its course.
export const SELF_PICKUP_CLOSABLE_STATUSES = ['available', 'assigned', 'accepted', 'on_the_way', 'arrived'];

// Donation states that mean no volunteer pickup can still happen, so an
// unclaimed marketplace task left in "available" is stale and self-heals.
export const DONATION_CLOSED_STATUSES = ['picked_up', 'completed', 'cancelled', 'expired', 'rejected'];

export const SELF_PICKUP_CLOSURE_NOTE = 'Organization collected directly — task closed';
export const METHOD_CHANGED_CLOSURE_NOTE =
  'Collection method changed to organization collects directly — task closed';
export const LEGACY_NO_VOLUNTEER_COMPLETION_NOTE =
  'Closed without volunteer completion (legacy)';

export function isClosableTaskStatus(status) {
  return SELF_PICKUP_CLOSABLE_STATUSES.includes(status);
}

// picked_up/completed only mean the organization collected the food itself
// when the request's collection method is organization_direct. For
// volunteer_delivery (including legacy requests with no method stored) a
// picked_up/completed donation without volunteer completion must NOT be
// classified as an organization self-pickup: it closes as donation_closed
// with the legacy note. cancelled/expired/rejected mean the donation ended.
export function closureTypeForDonationStatus(status, collectionMethod) {
  if (status === 'picked_up' || status === 'completed') {
    return normalizeCollectionMethod(collectionMethod) === 'organization_direct'
      ? 'organization_self_pickup'
      : 'donation_closed';
  }
  if (['cancelled', 'expired', 'rejected'].includes(status)) return 'donation_closed';
  return '';
}

export function closureNoteFor(closureType, donationStatus = '', collectionMethod) {
  if (closureType === 'organization_self_pickup') return SELF_PICKUP_CLOSURE_NOTE;
  if (closureType === 'donation_closed') {
    if (
      ['picked_up', 'completed'].includes(donationStatus) &&
      normalizeCollectionMethod(collectionMethod) !== 'organization_direct'
    ) {
      return LEGACY_NO_VOLUNTEER_COMPLETION_NOTE;
    }
    return donationStatus ? `Donation ${donationStatus} — task closed` : 'Donation closed — task closed';
  }
  return 'Task closed';
}

// Pure update document for closing a task (unit-testable). Status stays
// "cancelled" so the partial unique index (one non-cancelled task per
// request) and reassign logic are untouched; closureType/closedAt carry
// the distinct outcome.
export function buildClosureUpdate({ actor = null, now = new Date(), closureType, note } = {}) {
  const reason = note || closureNoteFor(closureType);
  return {
    $set: {
      status: 'cancelled',
      closureType,
      closedAt: now,
      closedBy: actor?.id || actor?._id || null,
      cancelledAt: now,
      cancelledBy: actor?.id || actor?._id || null,
      cancelReason: reason,
    },
    $push: {
      history: {
        status: 'cancelled',
        at: now,
        by: actor?.id || actor?._id || null,
        byRole: actor?.role || 'system',
        note: reason,
      },
    },
  };
}

async function notifyClosureParties(task, { donationTitle = '' } = {}) {
  // Only a claimed volunteer needs telling: for an unclaimed task the donor
  // and organization already get the pickup-verified/completed notices, and
  // self-healing a stale task must not spam anyone.
  if (!task?.volunteer) return false;
  let title = donationTitle;
  if (!title) {
    const donation = await Donation.findById(task.donation).select('title').lean().catch(() => null);
    title = donation?.title || 'the donation';
  }
  const message =
    task.closureType === 'organization_self_pickup'
      ? `The organization collected "${title}" directly, so your delivery task is closed. No pickup is needed.`
      : `The donation "${title}" is closed, so your delivery task is closed. No pickup is needed.`;
  await notify(task.volunteer, {
    type: NOTIFICATION_TYPES.DELIVERY_CANCELLED,
    title: task.closureType === 'organization_self_pickup' ? SELF_PICKUP_CLOSURE_NOTE : 'Delivery task closed',
    message,
    link: '/volunteer',
    dedupeKey: `delivery_task_closed:${task._id}:volunteer`,
  });
  const selfPickup = task.closureType === 'organization_self_pickup';
  await notify(task.donor, {
    type: NOTIFICATION_TYPES.DELIVERY_CANCELLED,
    title: 'Delivery task closed',
    message: selfPickup
      ? `The volunteer delivery task for "${title}" was closed because the organization collected the food directly.`
      : `The volunteer delivery task for "${title}" was closed. No volunteer pickup is needed.`,
    link: '/donor/requests',
    dedupeKey: `delivery_task_closed:${task._id}:donor`,
  });
  await notify(task.organization, {
    type: NOTIFICATION_TYPES.DELIVERY_CANCELLED,
    title: 'Delivery task closed',
    message: selfPickup
      ? `The volunteer delivery task for "${title}" was closed because your organization collected the food directly. The claimed volunteer was notified.`
      : `The volunteer delivery task for "${title}" was closed. The claimed volunteer was notified.`,
    link: '/welfare/accepted',
    dedupeKey: `delivery_task_closed:${task._id}:organization`,
  });
  return true;
}

// Atomically close the pre-collection delivery task for a request because
// the organization collected the food itself (or, with closureType
// "donation_closed", because the donation ended). Works whether the task is
// unclaimed (volunteer null) or claimed; a claimed volunteer (plus donor and
// organization) is notified. Idempotent: an already-closed or
// already-collected/delivered/completed task is returned untouched with
// closed:false. Returns { task, closed, alreadyClosed, notifiedVolunteer }.
export async function closeDeliveryTaskForSelfPickup({
  requestId,
  actor = null,
  now = new Date(),
  closureType = 'organization_self_pickup',
  donationStatus = '',
  donationTitle = '',
  collectionMethod,
  note: noteOverride = '',
} = {}) {
  if (!requestId) return { task: null, closed: false, alreadyClosed: false, notifiedVolunteer: false };
  const note = noteOverride || closureNoteFor(closureType, donationStatus, collectionMethod);
  const task = await VolunteerAssignment.findOneAndUpdate(
    { request: requestId, status: { $in: SELF_PICKUP_CLOSABLE_STATUSES } },
    buildClosureUpdate({ actor, now, closureType, note }),
    { new: true }
  ).lean();
  if (!task) {
    const existing = await VolunteerAssignment.findOne({ request: requestId })
      .sort({ createdAt: -1 })
      .lean();
    return {
      task: existing || null,
      closed: false,
      alreadyClosed: Boolean(existing?.closureType),
      notifiedVolunteer: false,
    };
  }
  let notifiedVolunteer = false;
  try {
    notifiedVolunteer = await notifyClosureParties(task, { donationTitle });
  } catch (error) {
    console.error('[delivery] closure notifications failed:', error.message);
  }
  return { task, closed: true, alreadyClosed: false, notifiedVolunteer };
}

// Close out the delivery task when distribution completes: a delivered
// task's handover is confirmed (completed, volunteer notified); a
// pre-collection task is closed as an organization self-pickup. Anything
// else (collected/delivering, already closed) is left untouched.
// Returns { task, action: 'completed' | 'closed' | 'none', ... }.
export async function closeDeliveryTaskOnCompletion({
  requestId,
  actor = null,
  now = new Date(),
  donationTitle = '',
  collectionMethod,
} = {}) {
  if (!requestId) return { task: null, action: 'none' };
  const confirmed = await VolunteerAssignment.findOneAndUpdate(
    { request: requestId, status: 'delivered' },
    {
      $set: { status: 'completed', handoverConfirmedAt: now, handoverConfirmedBy: actor?.id || actor?._id || null },
      $push: {
        history: {
          status: 'completed',
          at: now,
          by: actor?.id || actor?._id || null,
          byRole: actor?.role || 'welfare',
          note: 'Handover confirmed by distribution recording.',
        },
      },
    },
    { new: true }
  ).lean();
  if (confirmed) {
    if (confirmed.volunteer) {
      await notify(confirmed.volunteer, {
        type: NOTIFICATION_TYPES.DELIVERY_COMPLETED,
        title: 'Handover confirmed',
        message: `The organization confirmed handover${donationTitle ? ` for "${donationTitle}"` : ''}. Thank you for delivering it.`,
        link: '/volunteer',
        dedupeKey: `delivery_handover_confirmed:${confirmed._id}`,
      }).catch(() => null);
    }
    return { task: confirmed, action: 'completed', closed: false, alreadyClosed: false };
  }
  // A pre-collection task at completion is an organization self-pickup
  // only for direct collection. For volunteer delivery it closed without
  // volunteer completion (legacy) and must not claim the org collected it.
  let method = collectionMethod;
  if (method === undefined) {
    const request = await DonationRequest.findById(requestId)
      .select('collectionMethod')
      .lean()
      .catch(() => null);
    method = request?.collectionMethod;
  }
  const direct = normalizeCollectionMethod(method) === 'organization_direct';
  const result = await closeDeliveryTaskForSelfPickup({
    requestId,
    actor,
    now,
    closureType: direct ? 'organization_self_pickup' : 'donation_closed',
    donationStatus: 'completed',
    collectionMethod: method,
    donationTitle,
  });
  return { ...result, action: result.closed ? 'closed' : 'none' };
}

// Self-heal stale marketplace tasks: "available" tasks whose donation has
// already been picked up/completed/cancelled/expired/rejected can never be
// claimed (the volunteer list filters them out), so close them with the
// matching closureType. Two indexed queries plus one atomic update per
// stale task, oldest first, capped so a volunteer page load stays cheap.
// Claimed tasks are deliberately not healed here: a claimed pre-collection
// task with a picked-up donation may be a volunteer who verified the code
// and is about to mark collected; welfare self-verification closes claimed
// tasks at verify time instead.
export async function healStaleAvailableTasks({ actor = null, now = new Date(), limit = 50 } = {}) {
  const cap = Math.max(1, Math.min(100, limit || 50));
  const available = await VolunteerAssignment.find({ status: 'available' })
    .select('_id request donation')
    .sort({ createdAt: 1 })
    .limit(cap)
    .lean();
  if (!available.length) return { checked: 0, closedCount: 0, closed: [] };
  const donations = await Donation.find({
    _id: { $in: available.map((a) => a.donation) },
    status: { $in: DONATION_CLOSED_STATUSES },
  })
    .select('_id status title')
    .lean();
  const staleByDonation = new Map(donations.map((d) => [String(d._id), d]));
  const requests = await DonationRequest.find({
    _id: { $in: available.map((a) => a.request) },
  })
    .select('_id collectionMethod')
    .lean();
  const methodByRequest = new Map(requests.map((r) => [String(r._id), r.collectionMethod]));
  const closed = [];
  for (const task of available) {
    const donation = staleByDonation.get(String(task.donation));
    if (!donation) continue;
    const collectionMethod = methodByRequest.get(String(task.request));
    const result = await closeDeliveryTaskForSelfPickup({
      requestId: task.request,
      actor: actor || { role: 'system' },
      now,
      closureType: closureTypeForDonationStatus(donation.status, collectionMethod),
      donationStatus: donation.status,
      collectionMethod,
      donationTitle: donation.title || '',
    });
    if (result.closed) closed.push(result.task);
  }
  return { checked: available.length, closedCount: closed.length, closed };
}
