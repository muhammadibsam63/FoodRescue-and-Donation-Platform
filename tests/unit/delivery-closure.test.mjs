import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DONATION_CLOSED_STATUSES,
  SELF_PICKUP_CLOSABLE_STATUSES,
  SELF_PICKUP_CLOSURE_NOTE,
  buildClosureUpdate,
  closureNoteFor,
  closureTypeForDonationStatus,
  isClosableTaskStatus,
} from '../../lib/delivery.js';
import {
  CLOSURE_LABELS,
  assignmentStatusLabel,
  escapeRegExp,
  parseVolunteerTaskQuery,
  shapeAssignment,
  startOfDayKarachi,
  volunteerMetricsFromCounts,
} from '../../lib/volunteer.js';
import VolunteerAssignment, { CLOSURE_TYPES } from '../../models/VolunteerAssignment.js';

test('only pre-collection tasks can be closed by organization self-pickup', () => {
  assert.deepEqual(SELF_PICKUP_CLOSABLE_STATUSES, ['available', 'assigned', 'accepted', 'on_the_way', 'arrived']);
  for (const status of SELF_PICKUP_CLOSABLE_STATUSES) assert.equal(isClosableTaskStatus(status), true);
  // A volunteer who already has the food, or a finished task, is never closed.
  for (const status of ['collected', 'delivering', 'arrived_dropoff', 'delivered', 'completed', 'cancelled']) {
    assert.equal(isClosableTaskStatus(status), false, status);
  }
});

test('donation status maps to the right closure type', () => {
  assert.deepEqual(DONATION_CLOSED_STATUSES, ['picked_up', 'completed', 'cancelled', 'expired', 'rejected']);
  // picked_up/completed is only a self-pickup for direct collection.
  assert.equal(closureTypeForDonationStatus('picked_up', 'organization_direct'), 'organization_self_pickup');
  assert.equal(closureTypeForDonationStatus('completed', 'organization_direct'), 'organization_self_pickup');
  // Volunteer delivery (and legacy missing method) never assumes self-pickup.
  assert.equal(closureTypeForDonationStatus('picked_up', 'volunteer_delivery'), 'donation_closed');
  assert.equal(closureTypeForDonationStatus('completed', 'volunteer_delivery'), 'donation_closed');
  assert.equal(closureTypeForDonationStatus('picked_up'), 'donation_closed');
  assert.equal(closureTypeForDonationStatus('completed', undefined), 'donation_closed');
  assert.equal(closureTypeForDonationStatus('cancelled'), 'donation_closed');
  assert.equal(closureTypeForDonationStatus('expired'), 'donation_closed');
  assert.equal(closureTypeForDonationStatus('rejected'), 'donation_closed');
  // Still claimable / unrelated states never close a task.
  for (const status of ['available', 'requested', 'accepted', 'ready_for_pickup', 'draft', 'disputed']) {
    assert.equal(closureTypeForDonationStatus(status), '', status);
  }
  assert.equal(closureNoteFor('organization_self_pickup'), 'Organization collected directly — task closed');
  assert.equal(closureNoteFor('donation_closed', 'expired'), 'Donation expired — task closed');
  assert.equal(
    closureNoteFor('donation_closed', 'completed', 'volunteer_delivery'),
    'Closed without volunteer completion (legacy)'
  );
  assert.equal(
    closureNoteFor('donation_closed', 'picked_up'),
    'Closed without volunteer completion (legacy)'
  );
});

test('closure update keeps status cancelled and stamps closure fields + history', () => {
  const now = new Date('2026-12-30T13:49:00Z');
  const update = buildClosureUpdate({
    actor: { id: '507f1f77bcf86cd799439011', role: 'welfare' },
    now,
    closureType: 'organization_self_pickup',
  });
  assert.equal(update.$set.status, 'cancelled');
  assert.equal(update.$set.closureType, 'organization_self_pickup');
  assert.equal(update.$set.closedAt, now);
  assert.equal(update.$set.cancelledAt, now);
  assert.equal(update.$set.closedBy, '507f1f77bcf86cd799439011');
  assert.equal(update.$set.cancelledBy, '507f1f77bcf86cd799439011');
  assert.equal(update.$set.cancelReason, SELF_PICKUP_CLOSURE_NOTE);
  assert.deepEqual(update.$push.history, {
    status: 'cancelled',
    at: now,
    by: '507f1f77bcf86cd799439011',
    byRole: 'welfare',
    note: 'Organization collected directly — task closed',
  });

  // Self-heal (system actor, no id) still produces a valid history entry.
  const healed = buildClosureUpdate({ actor: { role: 'system' }, now, closureType: 'donation_closed', note: 'Donation completed — task closed' });
  assert.equal(healed.$set.closedBy, null);
  assert.equal(healed.$push.history.by, null);
  assert.equal(healed.$push.history.byRole, 'system');
});

test('model carries closureType/closedAt with the closure enum', () => {
  assert.deepEqual(CLOSURE_TYPES, ['organization_self_pickup', 'donation_closed', '']);
  const closureType = VolunteerAssignment.schema.path('closureType');
  assert.ok(closureType, 'closureType path exists');
  assert.deepEqual(closureType.enumValues, CLOSURE_TYPES);
  assert.equal(closureType.defaultValue, '');
  assert.ok(VolunteerAssignment.schema.path('closedAt'), 'closedAt path exists');
  assert.ok(VolunteerAssignment.schema.path('closedBy'), 'closedBy path exists');
});

test('shapeAssignment labels self-pickup closures distinctly and hides contacts', () => {
  const closedAt = new Date('2026-12-30T13:49:00Z');
  const task = {
    _id: 'a1',
    status: 'cancelled',
    closureType: 'organization_self_pickup',
    closedAt,
    closedBy: 'o1',
    cancelReason: SELF_PICKUP_CLOSURE_NOTE,
    source: 'marketplace',
    request: 'r1',
    donation: 'd1',
    volunteer: null,
    organization: 'o1',
    donor: 'u1',
    issueReports: [],
    history: [{ status: 'cancelled', at: closedAt, byRole: 'welfare', note: SELF_PICKUP_CLOSURE_NOTE }],
  };
  const ctx = {
    donation: { _id: 'd1', title: 'test1', pickupArea: 'Clifton', lat: 24.8, lng: 67.01, pickupAddress: 'Secret 1', status: 'completed' },
    request: { _id: 'r1', pickupContactName: 'Secret', pickupContactPhone: '0300' },
    org: { orgName: 'Org', area: 'Saddar', lat: 24.87, lng: 67.03, address: 'Secret 2', phone: '0301' },
    donorPhone: '0302',
  };
  const shaped = shapeAssignment(task, { ...ctx, revealContacts: false });
  assert.equal(shaped.status, 'cancelled');
  assert.equal(shaped.statusLabel, 'Organization collected directly — task closed');
  assert.equal(shaped.closureType, 'organization_self_pickup');
  assert.equal(shaped.closedAt, closedAt);
  assert.equal(shaped.closedByOrganization, true);
  assert.equal(shaped.collectionMethod, 'volunteer_delivery');
  assert.equal(shaped.collectionMethodExplicit, false);
  assert.equal(
    shaped.correctionNote,
    'Classification recorded by system before collection method was introduced.'
  );
  assert.equal(shaped.donation.pickupAddress, '');
  assert.equal(shaped.donor.phone, '');
  assert.equal(shaped.organization.phone, '');
  assert.equal(shaped.organization.address, '');
  assert.deepEqual(shaped.pickupContact, { name: '', phone: '' });

  assert.equal(assignmentStatusLabel({ status: 'cancelled', closureType: '' }), 'Assignment cancelled');
  assert.equal(assignmentStatusLabel({ status: 'cancelled', closureType: 'donation_closed' }), CLOSURE_LABELS.donation_closed);
  assert.equal(assignmentStatusLabel({ status: 'available', closureType: '' }), 'Available for volunteers');
});

test('volunteer metrics are real counts and closures do not hurt success rate', () => {
  const metrics = volunteerMetricsFromCounts({
    available: 3,
    statusCounts: {
      assigned: 1,
      accepted: 1,
      on_the_way: 1,
      arrived: 1,
      collected: 1,
      delivering: 1,
      arrived_dropoff: 1,
      delivered: 2,
      completed: 6,
      cancelled: 3,
    },
    closureCancelled: 2, // 2 of the 3 cancellations were organization closures
    todayCompleted: 2,
  });
  assert.deepEqual(metrics, {
    available: 3,
    active: 7,
    completed: 6,
    delivered: 8,
    pendingConfirmations: 2,
    collected: 3,
    todayCompleted: 2,
    successRate: 89, // 8 delivered / (8 + 1 real cancellation)
    totalMine: 18,
  });

  const fresh = volunteerMetricsFromCounts({ available: 1, statusCounts: {}, todayCompleted: 0 });
  assert.equal(fresh.successRate, null);
  assert.equal(fresh.totalMine, 0);
  assert.equal(fresh.available, 1);
});

test('task query parsing defaults to legacy behaviour and clamps input', () => {
  assert.deepEqual(parseVolunteerTaskQuery(new URLSearchParams('')), {
    q: '',
    filter: 'all',
    sort: 'newest',
    page: 1,
    limit: 100,
    status: null,
  });
  assert.deepEqual(
    parseVolunteerTaskQuery(new URLSearchParams('q=%20test1%20&filter=closed&sort=deadline&page=2&limit=10')),
    { q: 'test1', filter: 'closed', sort: 'deadline', page: 2, limit: 10, status: null }
  );
  const clamped = parseVolunteerTaskQuery(new URLSearchParams('filter=bogus&sort=bogus&page=-3&limit=5000&status=active'));
  assert.equal(clamped.filter, 'all');
  assert.equal(clamped.sort, 'newest');
  assert.equal(clamped.page, 1);
  assert.equal(clamped.limit, 100);
  assert.equal(clamped.status, 'active');
  assert.equal(escapeRegExp('a.b*c'), 'a\\.b\\*c');
});

test('startOfDayKarachi is midnight PKT regardless of server timezone', () => {
  // 2026-12-30T13:47Z is 18:47 PKT; Karachi midnight that day is 19:00Z prior day.
  assert.equal(startOfDayKarachi(new Date('2026-12-30T13:47:00Z')).toISOString(), '2026-12-29T19:00:00.000Z');
  // Just after Karachi midnight.
  assert.equal(startOfDayKarachi(new Date('2026-12-30T19:30:00Z')).toISOString(), '2026-12-30T19:00:00.000Z');
});
