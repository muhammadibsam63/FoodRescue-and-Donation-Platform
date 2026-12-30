import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimateRoute } from '../../lib/delivery.js';
import {
  ACTIVE_ASSIGNMENT_STATUSES,
  ASSIGNMENT_LABELS,
  ASSIGNMENT_STAGE_FIELD,
  ASSIGNMENT_TRANSITIONS,
  LIVE_ASSIGNMENT_STATUSES,
  shapeAssignment,
  taskUpdateSchema,
} from '../../lib/volunteer.js';
import { ASSIGNMENT_STATUSES } from '../../models/VolunteerAssignment.js';
import { NOTIFICATION_TYPES, notificationCategoryForType } from '../../lib/constants.js';

test('delivery transitions follow the marketplace lifecycle', () => {
  assert.deepEqual(ASSIGNMENT_TRANSITIONS.available, ['accepted', 'cancelled']);
  assert.deepEqual(ASSIGNMENT_TRANSITIONS.assigned, ['accepted', 'cancelled']);
  assert.deepEqual(ASSIGNMENT_TRANSITIONS.accepted, ['on_the_way', 'cancelled']);
  assert.deepEqual(ASSIGNMENT_TRANSITIONS.on_the_way, ['arrived', 'cancelled']);
  assert.deepEqual(ASSIGNMENT_TRANSITIONS.arrived, ['collected']);
  assert.deepEqual(ASSIGNMENT_TRANSITIONS.collected, ['delivering', 'delivered']);
  assert.deepEqual(ASSIGNMENT_TRANSITIONS.delivering, ['arrived_dropoff']);
  assert.deepEqual(ASSIGNMENT_TRANSITIONS.arrived_dropoff, ['delivered']);
  assert.deepEqual(ASSIGNMENT_TRANSITIONS.delivered, []);
  assert.deepEqual(ASSIGNMENT_TRANSITIONS.completed, []);
  assert.deepEqual(ASSIGNMENT_TRANSITIONS.cancelled, []);
  // No skipping stages or going backwards.
  assert.equal(ASSIGNMENT_TRANSITIONS.available.includes('collected'), false);
  assert.equal(ASSIGNMENT_TRANSITIONS.arrived.includes('delivered'), false);
  assert.equal(ASSIGNMENT_TRANSITIONS.delivered.includes('completed'), false);
});

test('every assignment status has a label and live/active sets are sane', () => {
  for (const status of ASSIGNMENT_STATUSES) {
    assert.ok(ASSIGNMENT_LABELS[status], `missing label for ${status}`);
    assert.ok(Array.isArray(ASSIGNMENT_TRANSITIONS[status]), `missing transitions for ${status}`);
  }
  assert.ok(ACTIVE_ASSIGNMENT_STATUSES.includes('available'));
  assert.equal(LIVE_ASSIGNMENT_STATUSES.includes('available'), false);
  assert.ok(LIVE_ASSIGNMENT_STATUSES.includes('arrived_dropoff'));
  assert.equal(LIVE_ASSIGNMENT_STATUSES.includes('delivered'), false);
  assert.equal(ASSIGNMENT_STAGE_FIELD.delivering, 'deliveryStartedAt');
  assert.equal(ASSIGNMENT_STAGE_FIELD.arrived_dropoff, 'arrivedDropoffAt');
  assert.equal(ASSIGNMENT_STAGE_FIELD.completed, 'handoverConfirmedAt');
});

test('estimateRoute uses area centres and labels values as estimates', () => {
  const route = estimateRoute({ pickupArea: 'Clifton' }, { area: 'Gulshan-e-Iqbal' });
  assert.ok(route.estimatedDistanceKm > 10 && route.estimatedDistanceKm < 20, route.estimatedDistanceKm);
  // 25 km/h assumed city speed.
  assert.equal(route.estimatedDurationMin, Math.ceil((route.estimatedDistanceKm / 25) * 60) || route.estimatedDurationMin);
  assert.ok(route.estimatedDurationMin >= 24);
  assert.equal(route.isEstimate, true);
  assert.equal(route.distanceKm, route.estimatedDistanceKm);
  assert.equal(route.durationMin, route.estimatedDurationMin);

  const sameArea = estimateRoute({ pickupArea: 'Saddar' }, { area: 'Saddar' });
  assert.equal(sameArea.estimatedDistanceKm, 0);
  assert.equal(sameArea.estimatedDurationMin, 1);
});

test('estimateRoute prefers exact coordinates and returns nulls when unknown', () => {
  const exact = estimateRoute(
    { pickupArea: 'Clifton', lat: 24.86, lng: 67.02 },
    { area: 'Malir', lat: 24.87, lng: 67.03 }
  );
  assert.ok(exact.estimatedDistanceKm > 0 && exact.estimatedDistanceKm < 3, exact.estimatedDistanceKm);

  const unknown = estimateRoute({ pickupArea: 'Nowhere' }, { area: 'Also Nowhere' });
  assert.equal(unknown.estimatedDistanceKm, null);
  assert.equal(unknown.estimatedDurationMin, null);
  assert.equal(estimateRoute(null, null).estimatedDistanceKm, null);
  assert.equal(estimateRoute({ pickupArea: 'Clifton' }, null).estimatedDurationMin, null);
});

test('delivery notification types exist and map to the pickups category', () => {
  const expected = {
    DELIVERY_AVAILABLE: 'delivery_available',
    DELIVERY_ACCEPTED: 'delivery_accepted',
    DELIVERY_ARRIVED_PICKUP: 'delivery_arrived_pickup',
    DELIVERY_COLLECTED: 'delivery_collected',
    DELIVERY_STARTED: 'delivery_started',
    DELIVERY_ARRIVED_DROPOFF: 'delivery_arrived_dropoff',
    DELIVERY_COMPLETED: 'delivery_completed',
    DELIVERY_CANCELLED: 'delivery_cancelled',
    DELIVERY_ISSUE: 'delivery_issue',
  };
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(NOTIFICATION_TYPES[key], value);
    assert.equal(notificationCategoryForType(value), 'pickups');
  }
});

test('taskUpdateSchema accepts actions and new stages, rejects empty updates', () => {
  assert.equal(taskUpdateSchema.safeParse({ assignmentId: '507f1f77bcf86cd799439011', action: 'claim' }).success, true);
  assert.equal(
    taskUpdateSchema.safeParse({ assignmentId: '507f1f77bcf86cd799439011', action: 'issue', issueType: 'pickup', message: 'Gate closed' }).success,
    true
  );
  assert.equal(taskUpdateSchema.safeParse({ assignmentId: '507f1f77bcf86cd799439011', status: 'delivering' }).success, true);
  assert.equal(taskUpdateSchema.safeParse({ assignmentId: '507f1f77bcf86cd799439011', status: 'arrived_dropoff' }).success, true);
  assert.equal(taskUpdateSchema.safeParse({ assignmentId: '507f1f77bcf86cd799439011' }).success, false);
  assert.equal(taskUpdateSchema.safeParse({ assignmentId: '507f1f77bcf86cd799439011', status: 'available' }).success, false);
  assert.equal(taskUpdateSchema.safeParse({ assignmentId: '507f1f77bcf86cd799439011', action: 'steal' }).success, false);
});

test('shapeAssignment hides exact coords without reveal and handles unclaimed tasks', () => {
  const task = {
    _id: 'a1',
    status: 'available',
    source: 'marketplace',
    request: 'r1',
    donation: 'd1',
    volunteer: null,
    organization: 'o1',
    donor: 'u1',
    deadline: new Date('2026-12-31T00:00:00Z'),
    pickupInstructions: 'Ring the bell',
    deliveryInstructions: 'Side gate',
    estimatedDistanceKm: 12.3,
    estimatedDurationMin: 30,
    issueReports: [],
    history: [],
  };
  const ctx = {
    donation: { _id: 'd1', title: 'Meals', pickupArea: 'Clifton', lat: 24.8, lng: 67.01, pickupAddress: 'Secret 1' },
    request: { _id: 'r1' },
    org: { orgName: 'Org', area: 'Saddar', lat: 24.87, lng: 67.03, address: 'Secret 2' },
  };
  const hidden = shapeAssignment(task, { ...ctx, revealContacts: false });
  assert.equal(hidden.volunteerId, null);
  assert.equal(hidden.source, 'marketplace');
  assert.equal(hidden.pickupArea, 'Clifton');
  assert.equal(hidden.dropoffArea, 'Saddar');
  assert.notEqual(hidden.pickupCoords.lat, 24.8); // area centre, not exact
  assert.notEqual(hidden.dropoffCoords.lat, 24.87);
  assert.equal(hidden.donation.pickupAddress, '');
  assert.equal(hidden.estimatedDistanceKm, 12.3);

  const revealed = shapeAssignment(task, { ...ctx, revealContacts: true });
  assert.deepEqual(revealed.pickupCoords, { lat: 24.8, lng: 67.01 });
  assert.deepEqual(revealed.dropoffCoords, { lat: 24.87, lng: 67.03 });
});
