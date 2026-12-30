import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COLLECTION_METHODS,
  WELFARE_VERIFY_BLOCKED_MESSAGE,
  canChangeCollectionMethod,
  collectionMethodLabel,
  hasExplicitCollectionMethod,
  normalizeCollectionMethod,
  welfareCanVerifyPickup,
} from '../../lib/constants.js';
import { collectionMethodChangeSchema, requestCreateSchema } from '../../lib/validation.js';
import { collectionMethodShape } from '../../lib/shapes.js';
import {
  LEGACY_NO_VOLUNTEER_COMPLETION_NOTE,
  METHOD_CHANGED_CLOSURE_NOTE,
  closureNoteFor,
  closureTypeForDonationStatus,
} from '../../lib/delivery.js';
import DonationRequest from '../../models/DonationRequest.js';

test('collection method enum, default and legacy normalization', () => {
  assert.deepEqual(COLLECTION_METHODS, ['volunteer_delivery', 'organization_direct']);
  assert.equal(normalizeCollectionMethod('organization_direct'), 'organization_direct');
  assert.equal(normalizeCollectionMethod('volunteer_delivery'), 'volunteer_delivery');
  // Legacy rows have no stored value: never assume direct collection.
  for (const legacy of [undefined, null, '', 'bogus']) {
    assert.equal(normalizeCollectionMethod(legacy), 'volunteer_delivery');
    assert.equal(hasExplicitCollectionMethod(legacy), false);
  }
  assert.equal(collectionMethodLabel('organization_direct'), 'Organization collects directly');
  assert.equal(collectionMethodLabel(undefined), 'Volunteer delivery');

  const path = DonationRequest.schema.path('collectionMethod');
  assert.ok(path, 'collectionMethod path exists');
  assert.deepEqual(path.enumValues, COLLECTION_METHODS);
  assert.equal(path.defaultValue, 'volunteer_delivery');
  assert.ok(DonationRequest.schema.path('collectionMethodSetBy'));
  assert.ok(DonationRequest.schema.path('collectionMethodSetAt'));
  assert.ok(DonationRequest.schema.path('correctionNote'));
});

test('welfare verify gating: only direct collection self-verifies', () => {
  assert.equal(welfareCanVerifyPickup('organization_direct'), true);
  assert.equal(welfareCanVerifyPickup('volunteer_delivery'), false);
  assert.equal(welfareCanVerifyPickup(undefined), false); // legacy
  assert.equal(
    WELFARE_VERIFY_BLOCKED_MESSAGE,
    'Volunteer delivery selected — the assigned volunteer verifies the code at pickup.'
  );
});

test('closure mapping respects collection method', () => {
  for (const status of ['picked_up', 'completed']) {
    assert.equal(closureTypeForDonationStatus(status, 'organization_direct'), 'organization_self_pickup');
    assert.equal(closureTypeForDonationStatus(status, 'volunteer_delivery'), 'donation_closed');
    assert.equal(closureTypeForDonationStatus(status, undefined), 'donation_closed');
    assert.equal(
      closureNoteFor('donation_closed', status, 'volunteer_delivery'),
      LEGACY_NO_VOLUNTEER_COMPLETION_NOTE
    );
  }
  for (const status of ['cancelled', 'expired', 'rejected']) {
    assert.equal(closureTypeForDonationStatus(status, 'organization_direct'), 'donation_closed');
    assert.equal(closureTypeForDonationStatus(status, 'volunteer_delivery'), 'donation_closed');
  }
  assert.match(METHOD_CHANGED_CLOSURE_NOTE, /Collection method changed/);
});

test('method change lock: before ready only, admin excepted', () => {
  const base = { requestStatus: 'approved', donationStatus: 'accepted', taskStatus: null };
  assert.equal(canChangeCollectionMethod({ role: 'welfare', ...base }), true);
  assert.equal(canChangeCollectionMethod({ role: 'donor', ...base, requestStatus: 'pending', donationStatus: 'requested' }), true);
  // After ready: locked for donor/welfare, admin may still change.
  assert.equal(canChangeCollectionMethod({ role: 'welfare', ...base, donationStatus: 'ready_for_pickup' }), false);
  assert.equal(canChangeCollectionMethod({ role: 'donor', ...base, donationStatus: 'ready_for_pickup' }), false);
  assert.equal(canChangeCollectionMethod({ role: 'admin', ...base, donationStatus: 'ready_for_pickup' }), true);
  // Claimed task: locked.
  assert.equal(canChangeCollectionMethod({ role: 'welfare', ...base, taskStatus: 'accepted' }), false);
  assert.equal(canChangeCollectionMethod({ role: 'admin', ...base, taskStatus: 'accepted' }), true);
  // Closed requests: locked.
  assert.equal(canChangeCollectionMethod({ role: 'welfare', ...base, requestStatus: 'completed', donationStatus: 'completed' }), false);
  assert.equal(canChangeCollectionMethod({ role: 'volunteer', ...base, donationStatus: 'ready_for_pickup' }), false);
});

test('request create + change schemas validate collectionMethod', () => {
  const base = {
    requestedQuantity: 10,
    pickupContactName: 'Tester',
    pickupContactPhone: '03001234567',
  };
  assert.equal(requestCreateSchema.parse(base).collectionMethod, 'volunteer_delivery');
  assert.equal(
    requestCreateSchema.parse({ ...base, collectionMethod: 'organization_direct' }).collectionMethod,
    'organization_direct'
  );
  assert.equal(requestCreateSchema.safeParse({ ...base, collectionMethod: 'teleport' }).success, false);
  assert.equal(collectionMethodChangeSchema.safeParse({ collectionMethod: 'volunteer_delivery' }).success, true);
  assert.equal(collectionMethodChangeSchema.safeParse({ collectionMethod: 'x' }).success, false);
  assert.equal(collectionMethodChangeSchema.safeParse({}).success, false);
});

test('collectionMethodShape mirrors method + audit, legacy-safe', () => {
  assert.deepEqual(collectionMethodShape({}), {
    collectionMethod: 'volunteer_delivery',
    collectionMethodLabel: 'Volunteer delivery',
    collectionMethodExplicit: false,
    collectionMethodSetBy: null,
    collectionMethodSetAt: null,
    correctionNote: '',
  });
  const at = new Date('2026-12-30T00:00:00Z');
  const shaped = collectionMethodShape({
    collectionMethod: 'organization_direct',
    collectionMethodSetBy: '507f1f77bcf86cd799439011',
    collectionMethodSetAt: at,
    correctionNote: 'note',
  });
  assert.equal(shaped.collectionMethod, 'organization_direct');
  assert.equal(shaped.collectionMethodExplicit, true);
  assert.equal(shaped.collectionMethodSetBy, '507f1f77bcf86cd799439011');
  assert.equal(shaped.collectionMethodSetAt, at);
  assert.equal(shaped.correctionNote, 'note');
});
