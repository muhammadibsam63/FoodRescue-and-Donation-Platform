import { connectDB } from '@/lib/mongodb';
import VolunteerAssignment from '@/models/VolunteerAssignment';
import VolunteerProfile from '@/models/VolunteerProfile';
import Donation from '@/models/Donation';
import PickupVerification from '@/models/PickupVerification';
import { requireUser, ok, fail, readJson, handleError, checkRate, zodFail } from '@/lib/api';
import { NOTIFICATION_TYPES } from '@/lib/constants';
import { notify, notifyAdmins } from '@/lib/notifications';
import { notifyVolunteersOfTask, rebindPickupToVolunteer } from '@/lib/delivery';
import {
  ASSIGNMENT_LABELS,
  ASSIGNMENT_STAGE_FIELD,
  ASSIGNMENT_TRANSITIONS,
  LIVE_ASSIGNMENT_STATUSES,
  computeRewards,
  loadAssignmentContexts,
  logAudit,
  shapeAssignment,
  taskUpdateSchema,
} from '@/lib/volunteer';

export const dynamic = 'force-dynamic';

const PRE_COLLECTED = ['assigned', 'accepted', 'on_the_way', 'arrived'];
const OWN_STATUSES = [...LIVE_ASSIGNMENT_STATUSES, 'delivered', 'completed', 'cancelled'];

const STAGE_NOTIFICATION_TYPE = {
  accepted: NOTIFICATION_TYPES.DELIVERY_ACCEPTED,
  on_the_way: NOTIFICATION_TYPES.SYSTEM,
  arrived: NOTIFICATION_TYPES.DELIVERY_ARRIVED_PICKUP,
  collected: NOTIFICATION_TYPES.DELIVERY_COLLECTED,
  delivering: NOTIFICATION_TYPES.DELIVERY_STARTED,
  arrived_dropoff: NOTIFICATION_TYPES.DELIVERY_ARRIVED_DROPOFF,
  delivered: NOTIFICATION_TYPES.DELIVERY_COMPLETED,
};

async function shaped(task, revealContacts) {
  const contexts = await loadAssignmentContexts([task]);
  return shapeAssignment(task, { ...contexts.get(String(task._id)), revealContacts });
}

async function notifyParties(task, payload) {
  await notify(task.organization, { ...payload, link: '/welfare/accepted' });
  await notify(task.donor, { ...payload, link: '/donor/requests' });
}

// The signed-in volunteer's own assignments plus marketplace tasks they can
// still claim. Available tasks hide contact details and exact coordinates
// (area centre only) and exclude tasks this volunteer rejected/released or
// whose pickup deadline has passed. Rewards ride along so the dashboard
// needs one call (see also GET /api/volunteer/rewards).
export async function GET(req) {
  const auth = await requireUser(['volunteer']);
  if (auth.response) return auth.response;

  try {
    await connectDB();
    const { searchParams } = new URL(req.url);
    const status = searchParams.get('status');

    const profile = await VolunteerProfile.findOne({ user: auth.user.id }).lean();
    const query = { volunteer: auth.user.id };
    if (status === 'active') query.status = { $in: LIVE_ASSIGNMENT_STATUSES };
    else if (status && OWN_STATUSES.includes(status)) query.status = status;

    const now = new Date();
    const [assignments, available] = await Promise.all([
      VolunteerAssignment.find(query).sort({ createdAt: -1 }).limit(100).lean(),
      profile?.status === 'approved'
        ? VolunteerAssignment.find({
            status: 'available',
            rejectedBy: { $ne: auth.user.id },
            $or: [{ deadline: null }, { deadline: { $gt: now } }],
          })
            .sort({ deadline: 1, createdAt: -1 })
            .limit(100)
            .lean()
        : [],
    ]);

    // Only offer tasks whose donation is still waiting for pickup.
    let availableTasks = [];
    if (available.length) {
      const donations = await Donation.find({
        _id: { $in: available.map((a) => a.donation) },
        status: { $in: ['ready_for_pickup', 'accepted'] },
      })
        .select('_id')
        .lean();
      const liveDonationIds = new Set(donations.map((d) => String(d._id)));
      availableTasks = available.filter((a) => liveDonationIds.has(String(a.donation)));
    }

    const [contexts, availableContexts, rewards] = await Promise.all([
      loadAssignmentContexts(assignments),
      loadAssignmentContexts(availableTasks),
      computeRewards(auth.user.id),
    ]);

    return ok({
      profileStatus: profile?.status || 'pending',
      tasks: assignments.map((a) =>
        shapeAssignment(a, {
          ...contexts.get(String(a._id)),
          revealContacts: LIVE_ASSIGNMENT_STATUSES.includes(a.status),
        })
      ),
      availableTasks: availableTasks.map((a) =>
        shapeAssignment(a, { ...availableContexts.get(String(a._id)), revealContacts: false })
      ),
      rewards,
    });
  } catch (error) {
    return handleError(error);
  }
}

// PATCH { assignmentId, action: claim|reject|release|issue, issueType?, message? }
// or PATCH { assignmentId, status, note? } for stage transitions. Claim is
// atomic: exactly one volunteer wins an available task. Release (or status
// "cancelled" before collection) returns the task to the marketplace.
// Collected requires the pickup code to have been verified first; delivered
// requires the donation to be picked up. Every change is timestamped in
// history and notifies the organization and the donor.
export async function PATCH(req) {
  const auth = await requireUser(['volunteer']);
  if (auth.response) return auth.response;
  const limited = checkRate(req, 'volunteer-task-update', { limit: 120, windowMs: 60 * 60 * 1000, key: auth.user.id });
  if (limited) return limited;

  try {
    const { body, error } = await readJson(req);
    if (error) return error;
    const parsed = taskUpdateSchema.safeParse(body);
    if (!parsed.success) return zodFail(parsed.error);
    const assignmentId = parsed.data.assignmentId || parsed.data.id;
    if (!assignmentId) return fail('Choose a task.', 422, { fields: { assignmentId: 'Choose a task.' } });
    const { status: nextStatus, action, issueType, message, note } = parsed.data;
    const now = new Date();

    await connectDB();
    const profile = await VolunteerProfile.findOne({ user: auth.user.id }).select('status').lean();
    if (!profile || profile.status !== 'approved') {
      return fail('Your volunteer profile is not approved, so you cannot update tasks yet.', 403);
    }

    /* ------------------------------- Claim ------------------------------ */
    if (action === 'claim') {
      const existing = await VolunteerAssignment.findById(assignmentId).select('status deadline rejectedBy donation').lean();
      if (!existing) return fail('Task not found.', 404);
      if (existing.status === 'available') {
        const claimDonation = await Donation.findById(existing.donation).select('status').lean();
        if (!['ready_for_pickup', 'accepted'].includes(claimDonation?.status)) {
          return fail('This task is no longer available because the donation is not waiting for pickup.', 409);
        }
      }
      if (existing.status === 'available' && existing.deadline && new Date(existing.deadline) <= now) {
        return fail('The pickup deadline for this task has passed, so it can no longer be claimed.', 409);
      }
      const claimed = await VolunteerAssignment.findOneAndUpdate(
        {
          _id: assignmentId,
          status: 'available',
          rejectedBy: { $ne: auth.user.id },
          $or: [{ deadline: null }, { deadline: { $gt: now } }],
        },
        {
          $set: { volunteer: auth.user.id, status: 'accepted', acceptedAt: now },
          $push: {
            history: { status: 'accepted', at: now, by: auth.user.id, byRole: 'volunteer', note: 'Claimed from available tasks.' },
          },
        },
        { new: true }
      ).lean();
      if (!claimed) {
        return fail('This task was already accepted by another volunteer.', 409);
      }

      await rebindPickupToVolunteer(claimed.request, auth.user.id).catch((e) =>
        console.error('[delivery] pickup rebind on claim failed:', e.message)
      );
      const donation = await Donation.findById(claimed.donation).select('title').lean();
      const title = donation?.title || 'the donation';
      await notifyParties(claimed, {
        type: NOTIFICATION_TYPES.DELIVERY_ACCEPTED,
        title: 'Volunteer accepted the delivery',
        message: `Volunteer ${auth.user.name} accepted the delivery task for "${title}".`,
      });
      await logAudit({
        actor: auth.user,
        action: 'volunteer.task_claim',
        entityType: 'VolunteerAssignment',
        entityId: claimed._id,
        description: `Claimed delivery task for "${title}"`,
        meta: { donationId: String(claimed.donation) },
        req,
      });
      return ok({
        task: await shaped(claimed, true),
        rewards: await computeRewards(auth.user.id),
        message: 'Task accepted. Pickup details are now visible in your tasks.',
      });
    }

    /* ------------------------------- Reject ----------------------------- */
    if (action === 'reject') {
      const updated = await VolunteerAssignment.findOneAndUpdate(
        { _id: assignmentId, status: 'available' },
        { $addToSet: { rejectedBy: auth.user.id } },
        { new: true }
      ).lean();
      if (!updated) return fail('This task is no longer available.', 409);
      return ok({
        task: await shaped(updated, false),
        message: 'Task hidden from your available list. It stays available for other volunteers.',
      });
    }

    // Remaining actions operate on the volunteer's own task.
    const assignment = await VolunteerAssignment.findOne({ _id: assignmentId, volunteer: auth.user.id }).lean();
    if (!assignment) return fail('Task not found.', 404);
    const donation = await Donation.findById(assignment.donation).select('title status').lean();
    const title = donation?.title || 'the donation';

    /* ------------------------------- Release ---------------------------- */
    if (action === 'release' || nextStatus === 'cancelled') {
      if (!PRE_COLLECTED.includes(assignment.status)) {
        return fail(
          'This task can no longer be released because the food has already been collected. Report an issue instead.',
          409
        );
      }
      const released = await VolunteerAssignment.findOneAndUpdate(
        { _id: assignment._id, volunteer: auth.user.id, status: assignment.status },
        {
          $set: {
            status: 'available',
            volunteer: null,
            source: 'marketplace',
            assignedBy: null,
            acceptedAt: null,
            onTheWayAt: null,
            arrivedAt: null,
          },
          $addToSet: { rejectedBy: auth.user.id },
          $push: {
            history: {
              status: 'available',
              at: now,
              by: auth.user.id,
              byRole: 'volunteer',
              note: note || message || 'Released by volunteer.',
            },
          },
        },
        { new: true }
      ).lean();
      if (!released) return fail('This task changed before the update could be saved. Refresh and try again.', 409);

      await rebindPickupToVolunteer(released.request, null).catch((e) =>
        console.error('[delivery] pickup unbind on release failed:', e.message)
      );
      await notifyParties(released, {
        type: NOTIFICATION_TYPES.DELIVERY_CANCELLED,
        title: 'Volunteer released the delivery',
        message: `Volunteer ${auth.user.name} released the delivery task for "${title}". The task is available again for another volunteer.${note || message ? ` Note: ${note || message}` : ''}`,
      });
      const fullDonation = await Donation.findById(released.donation).lean();
      await notifyVolunteersOfTask(released, fullDonation, { dedupeSuffix: String(now.getTime()) }).catch((e) =>
        console.error('[delivery] re-notify on release failed:', e.message)
      );
      await logAudit({
        actor: auth.user,
        action: 'volunteer.task_release',
        entityType: 'VolunteerAssignment',
        entityId: released._id,
        description: `Released delivery task for "${title}"`,
        meta: { from: assignment.status, donationId: String(released.donation), note: note || message || '' },
        req,
      });
      return ok({
        task: await shaped(released, false),
        rewards: await computeRewards(auth.user.id),
        message: 'Task released. It is available again for another volunteer.',
      });
    }

    /* -------------------------------- Issue ----------------------------- */
    if (action === 'issue') {
      if (!LIVE_ASSIGNMENT_STATUSES.includes(assignment.status)) {
        return fail('Issues can only be reported on a live task assigned to you.', 409);
      }
      const text = (message || note || '').trim();
      if (!text) return fail('Describe the issue.', 422, { fields: { message: 'Describe the issue.' } });
      const updated = await VolunteerAssignment.findOneAndUpdate(
        { _id: assignment._id, volunteer: auth.user.id, status: assignment.status },
        {
          $push: {
            issueReports: {
              by: auth.user.id,
              byRole: 'volunteer',
              type: issueType || 'other',
              message: text,
              at: now,
              status: 'open',
            },
          },
        },
        { new: true }
      ).lean();
      if (!updated) return fail('This task changed before the update could be saved. Refresh and try again.', 409);

      const payload = {
        type: NOTIFICATION_TYPES.DELIVERY_ISSUE,
        title: 'Delivery issue reported',
        message: `Volunteer ${auth.user.name} reported a ${issueType || 'other'} issue on "${title}": ${text}`,
      };
      await notifyParties(updated, payload);
      await notifyAdmins({ ...payload, link: '/admin' });
      await logAudit({
        actor: auth.user,
        action: 'volunteer.task_issue',
        entityType: 'VolunteerAssignment',
        entityId: updated._id,
        description: `Reported ${issueType || 'other'} issue on "${title}": ${text}`,
        meta: { donationId: String(updated.donation), issueType: issueType || 'other' },
        req,
      });
      return ok({
        task: await shaped(updated, true),
        message: 'Issue reported. The organization, donor and admins were notified.',
      });
    }

    /* --------------------------- Stage transition ----------------------- */
    const allowed = ASSIGNMENT_TRANSITIONS[assignment.status] || [];
    if (!allowed.includes(nextStatus)) {
      return fail(
        assignment.status === nextStatus
          ? `This task is already marked "${ASSIGNMENT_LABELS[nextStatus]}".`
          : `This task cannot move from "${ASSIGNMENT_LABELS[assignment.status]}" to "${ASSIGNMENT_LABELS[nextStatus]}".`,
        409
      );
    }

    if (nextStatus === 'collected') {
      const verification = await PickupVerification.findOne({ request: assignment.request })
        .select('status')
        .lean();
      const verified = verification?.status === 'used' || ['picked_up', 'completed'].includes(donation?.status);
      if (!verified) {
        return fail(
          'Verify the pickup code first. The organization must enter the donor pickup code (or scan the QR) before this task can be marked collected.',
          409
        );
      }
    }
    if (nextStatus === 'delivered' && !['picked_up', 'completed'].includes(donation?.status)) {
      return fail(
        'Pickup verification is still pending. The organization must verify the pickup code before delivery can be confirmed.',
        409
      );
    }

    const set = { status: nextStatus };
    const stageField = ASSIGNMENT_STAGE_FIELD[nextStatus];
    if (stageField) set[stageField] = now;

    const updated = await VolunteerAssignment.findOneAndUpdate(
      { _id: assignment._id, volunteer: auth.user.id, status: assignment.status },
      {
        $set: set,
        $push: { history: { status: nextStatus, at: now, by: auth.user.id, byRole: 'volunteer', note: note || '' } },
      },
      { new: true }
    ).lean();
    if (!updated) return fail('This task changed before the update could be saved. Refresh and try again.', 409);

    await notifyParties(updated, {
      type: STAGE_NOTIFICATION_TYPE[nextStatus] || NOTIFICATION_TYPES.SYSTEM,
      title: ASSIGNMENT_LABELS[nextStatus],
      message: `Volunteer ${auth.user.name}: ${ASSIGNMENT_LABELS[nextStatus].toLowerCase()} — "${title}".${note ? ` Note: ${note}` : ''}`,
    });

    await logAudit({
      actor: auth.user,
      action: `volunteer.task_${nextStatus}`,
      entityType: 'VolunteerAssignment',
      entityId: updated._id,
      description: `Marked "${title}" task as ${nextStatus}`,
      meta: { from: assignment.status, to: nextStatus, donationId: String(updated.donation), note },
      req,
    });

    return ok({
      task: await shaped(updated, LIVE_ASSIGNMENT_STATUSES.includes(updated.status)),
      rewards: await computeRewards(auth.user.id),
      message: `Task updated: ${ASSIGNMENT_LABELS[nextStatus]}. The organization and donor were notified.`,
    });
  } catch (error) {
    return handleError(error);
  }
}
