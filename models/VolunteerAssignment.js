import mongoose from 'mongoose';

export const ASSIGNMENT_STATUSES = [
  'available',
  'assigned',
  'accepted',
  'on_the_way',
  'arrived',
  'collected',
  'delivering',
  'arrived_dropoff',
  'delivered',
  'completed',
  'cancelled',
];

export const ASSIGNMENT_SOURCES = ['marketplace', 'assigned'];
export const ISSUE_TYPES = ['pickup', 'delivery', 'other'];
// Why a task was closed without a volunteer delivery. The status stays
// "cancelled" (so the one-active-task-per-request index and reassign logic
// are unchanged); closureType distinguishes an organization collecting the
// food itself from a plain cancellation and from the donation itself ending.
export const CLOSURE_TYPES = ['organization_self_pickup', 'donation_closed', ''];

const issueReportSchema = new mongoose.Schema(
  {
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    byRole: { type: String, trim: true, maxlength: 20, default: '' },
    type: { type: String, enum: ISSUE_TYPES, default: 'other' },
    message: { type: String, trim: true, maxlength: 500, default: '' },
    at: { type: Date, default: Date.now },
    status: { type: String, enum: ['open', 'resolved'], default: 'open' },
    resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    resolvedAt: { type: Date, default: null },
  },
  { _id: true }
);

const historySchema = new mongoose.Schema(
  {
    status: { type: String, enum: ASSIGNMENT_STATUSES, required: true },
    at: { type: Date, default: Date.now },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    byRole: { type: String, trim: true, maxlength: 20, default: '' },
    note: { type: String, trim: true, maxlength: 300, default: '' },
  },
  { _id: false }
);

// A delivery task for one accepted donation request: either assigned by the
// welfare organization to a chosen volunteer, or published to the volunteer
// marketplace (status "available", volunteer null) for an approved volunteer
// to claim. Lifecycle: available/assigned -> accepted -> on_the_way ->
// arrived -> collected -> delivering -> arrived_dropoff -> delivered ->
// completed (organization confirms handover). This lifecycle is deliberately
// separate from pickup-code verification: a volunteer marking
// "collected"/"delivered" never bypasses the welfare organization's pickup
// verification or distribution recording.
const volunteerAssignmentSchema = new mongoose.Schema(
  {
    request: { type: mongoose.Schema.Types.ObjectId, ref: 'DonationRequest', required: true },
    donation: { type: mongoose.Schema.Types.ObjectId, ref: 'Donation', required: true, index: true },
    donor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    // Null while a marketplace task is still "available" (unclaimed).
    volunteer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    assignedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    source: { type: String, enum: ASSIGNMENT_SOURCES, default: 'assigned', index: true },
    // Volunteers who rejected/released this marketplace task; it stays
    // available to everyone else but is hidden from them.
    rejectedBy: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    deadline: { type: Date, default: null },
    pickupInstructions: { type: String, trim: true, maxlength: 1000, default: '' },
    deliveryInstructions: { type: String, trim: true, maxlength: 1000, default: '' },
    // Estimates only (area/exact-coordinate haversine at an assumed speed);
    // null when either endpoint is unknown. Never presented as live routing.
    estimatedDistanceKm: { type: Number, default: null },
    estimatedDurationMin: { type: Number, default: null },
    issueReports: { type: [issueReportSchema], default: [] },
    status: { type: String, enum: ASSIGNMENT_STATUSES, default: 'assigned', index: true },
    notes: { type: String, trim: true, maxlength: 500, default: '' },
    history: { type: [historySchema], default: [] },
    acceptedAt: { type: Date, default: null },
    onTheWayAt: { type: Date, default: null },
    arrivedAt: { type: Date, default: null },
    collectedAt: { type: Date, default: null },
    deliveryStartedAt: { type: Date, default: null },
    arrivedDropoffAt: { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
    handoverConfirmedAt: { type: Date, default: null },
    handoverConfirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    receivedQuantity: { type: Number, default: null, min: 0 },
    receivedCondition: { type: String, enum: ['good', 'partial', 'damaged', ''], default: '' },
    handoverNotes: { type: String, trim: true, maxlength: 500, default: '' },
    cancelledAt: { type: Date, default: null },
    cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    cancelReason: { type: String, trim: true, maxlength: 300, default: '' },
    // Set only when the task is closed because the organization collected
    // the food itself (organization_self_pickup) or the donation ended
    // (donation_closed: cancelled/expired/rejected). '' for every other
    // state, including ordinary cancellations/releases.
    closureType: { type: String, enum: CLOSURE_TYPES, default: '', index: true },
    closedAt: { type: Date, default: null },
    closedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    // True only for records created by the isolated demo seed (lib/demoSeed.js).
    demo: { type: Boolean, default: false, index: true },
  },
  { timestamps: true }
);

// At most one non-cancelled assignment per request, so a request can be
// re-assigned after a cancellation/decline but never double-assigned.
volunteerAssignmentSchema.index(
  { request: 1 },
  { unique: true, partialFilterExpression: { status: { $nin: ['cancelled'] } } }
);
volunteerAssignmentSchema.index({ volunteer: 1, status: 1, createdAt: -1 });
volunteerAssignmentSchema.index({ organization: 1, status: 1, createdAt: -1 });
volunteerAssignmentSchema.index({ volunteer: 1, deliveredAt: 1 });
volunteerAssignmentSchema.index({ status: 1, deadline: 1 });
volunteerAssignmentSchema.index({ volunteer: 1, status: 1 });
// Recent self-pickup closures for the volunteer history/overview feed.
volunteerAssignmentSchema.index({ status: 1, closureType: 1, closedAt: -1 });

export default mongoose.models.VolunteerAssignment ||
  mongoose.model('VolunteerAssignment', volunteerAssignmentSchema);
