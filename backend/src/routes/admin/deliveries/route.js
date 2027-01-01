import mongoose from 'mongoose';
import { connectDB } from '../../../lib/mongodb.js';
import VolunteerAssignment, { ASSIGNMENT_STATUSES } from '../../../models/VolunteerAssignment.js';
import Donation from '../../../models/Donation.js';
import { requireUser, ok, fail, readJson, handleError, checkRate } from '../../../lib/api.js';
import { NOTIFICATION_TYPES } from '../../../lib/constants.js';
import { notify } from '../../../lib/notifications.js';
import { ACTIVE_ASSIGNMENT_STATUSES, loadAssignmentContexts, logAudit, shapeAssignment } from '../../../lib/volunteer.js';

export const dynamic = 'force-dynamic';

// Admin delivery oversight. GET lists delivery tasks (optional ?status=,
// newest first, limit 100) with counts by status and open issue totals.
// PATCH { assignmentId, action: resolve_issue|cancel, issueIndex?, reason? }
// resolves open issue reports (one by index, or all) or cancels a
// live/available task, notifying the parties and writing an audit entry.
export async function GET(req) {
  const auth = await requireUser(['admin']);
  if (auth.response) return auth.response;

  try {
    await connectDB();
    const { searchParams } = new URL(req.url);
    const status = searchParams.get('status');
    const query = {};
    if (status && ASSIGNMENT_STATUSES.includes(status)) query.status = status;

    const [assignments, statusRows, issueRows] = await Promise.all([
      VolunteerAssignment.find(query).sort({ createdAt: -1 }).limit(100).lean(),
      VolunteerAssignment.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      VolunteerAssignment.aggregate([
        { $unwind: '$issueReports' },
        { $match: { 'issueReports.status': 'open' } },
        { $group: { _id: null, openIssues: { $sum: 1 }, tasks: { $addToSet: '$_id' } } },
      ]),
    ]);

    const counts = Object.fromEntries(ASSIGNMENT_STATUSES.map((s) => [s, 0]));
    for (const row of statusRows) {
      if (row._id in counts) counts[row._id] = row.count;
    }

    const contexts = await loadAssignmentContexts(assignments);
    return ok({
      deliveries: assignments.map((a) =>
        shapeAssignment(a, { ...contexts.get(String(a._id)), revealContacts: true })
      ),
      counts,
      openIssues: issueRows[0]?.openIssues || 0,
      openIssueTasks: issueRows[0]?.tasks?.length || 0,
    });
  } catch (error) {
    return handleError(error);
  }
}

export async function PATCH(req) {
  const auth = await requireUser(['admin']);
  if (auth.response) return auth.response;
  const limited = checkRate(req, 'admin-delivery-update', { limit: 120, windowMs: 60 * 60 * 1000, key: auth.user.id });
  if (limited) return limited;

  try {
    const { body, error } = await readJson(req);
    if (error) return error;
    const assignmentId = body?.assignmentId || body?.id;
    const action = body?.action;
    const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 300) : '';
    const issueIndex =
      body?.issueIndex === undefined || body?.issueIndex === null ? null : Number(body.issueIndex);
    if (!assignmentId || !mongoose.isValidObjectId(assignmentId)) {
      return fail('Choose a delivery task.', 422, { fields: { assignmentId: 'Choose a delivery task.' } });
    }
    if (!['resolve_issue', 'cancel'].includes(action)) {
      return fail('Choose resolve_issue or cancel.', 422, { fields: { action: 'Choose resolve_issue or cancel.' } });
    }
    if (issueIndex !== null && (!Number.isInteger(issueIndex) || issueIndex < 0)) {
      return fail('Choose a valid issue.', 422, { fields: { issueIndex: 'Choose a valid issue.' } });
    }

    await connectDB();
    const assignment = await VolunteerAssignment.findById(assignmentId).lean();
    if (!assignment) return fail('Delivery task not found.', 404);
    const donation = await Donation.findById(assignment.donation).select('title').lean();
    const title = donation?.title || 'a donation';
    const now = new Date();
    let updated;

    if (action === 'resolve_issue') {
      const reports = assignment.issueReports || [];
      if (issueIndex !== null && !reports[issueIndex]) return fail('Issue not found.', 404);
      const targets =
        issueIndex !== null
          ? reports[issueIndex].status === 'open'
            ? [issueIndex]
            : []
          : reports.map((r, i) => (r.status === 'open' ? i : -1)).filter((i) => i >= 0);
      if (!targets.length) return fail('There is no open issue to resolve on this task.', 409);

      const set = {};
      for (const i of targets) {
        set[`issueReports.${i}.status`] = 'resolved';
        set[`issueReports.${i}.resolvedBy`] = auth.user.id;
        set[`issueReports.${i}.resolvedAt`] = now;
      }
      updated = await VolunteerAssignment.findOneAndUpdate(
        { _id: assignment._id },
        { $set: set },
        { new: true }
      ).lean();
      if (!updated) return fail('Delivery task not found.', 404);

      const payload = {
        type: NOTIFICATION_TYPES.DELIVERY_ISSUE,
        title: 'Delivery issue resolved',
        message: `An admin resolved ${targets.length === 1 ? 'the reported issue' : `${targets.length} reported issues`} on "${title}".${reason ? ` Note: ${reason}` : ''}`,
      };
      if (updated.volunteer) await notify(updated.volunteer, { ...payload, link: '/volunteer' });
      await notify(updated.organization, { ...payload, link: '/welfare/accepted' });
      await notify(updated.donor, { ...payload, link: '/donor/requests' });
      await logAudit({
        actor: auth.user,
        action: 'admin.delivery_issue_resolve',
        entityType: 'VolunteerAssignment',
        entityId: updated._id,
        description: `Resolved ${targets.length} delivery issue(s) on "${title}"${reason ? ` — ${reason}` : ''}`,
        meta: { issueIndexes: targets, reason },
        req,
      });
      const contexts = await loadAssignmentContexts([updated]);
      return ok({
        delivery: shapeAssignment(updated, { ...contexts.get(String(updated._id)), revealContacts: true }),
        message: 'Issue resolved. The volunteer, organization and donor were notified.',
      });
    }

    // cancel
    if (!ACTIVE_ASSIGNMENT_STATUSES.includes(assignment.status)) {
      return fail(`A ${assignment.status} delivery task cannot be cancelled.`, 409);
    }
    updated = await VolunteerAssignment.findOneAndUpdate(
      { _id: assignment._id, status: assignment.status },
      {
        $set: { status: 'cancelled', cancelledAt: now, cancelledBy: auth.user.id, cancelReason: reason },
        $push: {
          history: { status: 'cancelled', at: now, by: auth.user.id, byRole: 'admin', note: reason || 'Cancelled by admin.' },
        },
      },
      { new: true }
    ).lean();
    if (!updated) return fail('This task changed before it could be cancelled. Refresh and try again.', 409);

    const payload = {
      type: NOTIFICATION_TYPES.DELIVERY_CANCELLED,
      title: 'Delivery task cancelled',
      message: `The delivery task for "${title}" was cancelled by an admin.${reason ? ` Reason: ${reason}` : ''}`,
    };
    if (updated.volunteer) await notify(updated.volunteer, { ...payload, link: '/volunteer' });
    await notify(updated.organization, { ...payload, link: '/welfare/accepted' });
    await notify(updated.donor, { ...payload, link: '/donor/requests' });
    await logAudit({
      actor: auth.user,
      action: 'admin.delivery_cancel',
      entityType: 'VolunteerAssignment',
      entityId: updated._id,
      description: `Cancelled delivery task for "${title}"${reason ? ` — ${reason}` : ''}`,
      meta: { from: assignment.status, reason },
      req,
    });
    const contexts = await loadAssignmentContexts([updated]);
    return ok({
      delivery: shapeAssignment(updated, { ...contexts.get(String(updated._id)), revealContacts: true }),
      message: 'Delivery task cancelled. The parties were notified.',
    });
  } catch (error) {
    return handleError(error);
  }
}
