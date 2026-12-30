// FOODBRIDGE delivery marketplace E2E. Run against the DEMO deployment
// (isolated database) with demo role accounts from DEMO_GUIDE.md.
// Usage:
//   ALLOW_LIVE_TEST=1 BASE_URL=https://foodbridge-demo-six.vercel.app \
//   node scripts/e2e-delivery.mjs
// Optional env overrides: DEMO_ADMIN_EMAIL/PASSWORD, DEMO_DONOR_*,
// DEMO_WELFARE_*, DEMO_VOLUNTEER_* (defaults are the documented demo-only
// accounts; never point this at production with real credentials).

if (process.env.ALLOW_LIVE_TEST !== '1') {
  console.error('Refusing to run: set ALLOW_LIVE_TEST=1 (creates [TEST] records on the target).');
  process.exit(1);
}
const BASE = (process.env.BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const runId = Date.now().toString(36);
let passed = 0;
let failed = 0;
function check(name, condition, detail = '') {
  if (condition) { passed += 1; console.log(`PASS ${name}`); }
  else { failed += 1; console.log(`FAIL ${name} ${detail}`); }
}

class Client {
  constructor() { this.cookie = ''; }
  async req(method, path, body) {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(this.cookie ? { Cookie: this.cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) this.cookie = setCookie.split(';')[0];
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* html */ }
    return { status: res.status, data, text };
  }
  login(email, password) { return this.req('POST', '/api/auth/login', { email, password }); }
}

const mins = (m) => new Date(Date.now() + m * 60000).toISOString();
const cred = (role) => [
  process.env[`DEMO_${role}_EMAIL`] || `${role.toLowerCase()}@demo.foodbridge.pk`,
  process.env[`DEMO_${role}_PASSWORD`] || 'demo1234',
];

async function makeDonation(donor, title, quantity = 40) {
  const res = await donor.req('POST', '/api/donations', {
    title: `[TEST] ${title} ${runId}`,
    category: 'cooked_meals',
    description: '[TEST] Delivery E2E donation, freshly cooked and refrigerated in covered trays.',
    quantity, quantityUnit: 'servings',
    preparationAt: mins(-30),
    pickupWindowStart: mins(10),
    pickupWindowEnd: mins(300),
    storageConditions: 'refrigerated', imageUrl: '',
    pickupAddress: '[TEST] private address, Gulshan-e-Iqbal',
    pickupArea: 'Gulshan-e-Iqbal',
    specialInstructions: '[TEST] gate 2.',
    safetyAcknowledged: true,
  });
  return { res, id: res.data?.donation?._id };
}

async function requestAndAccept(donor, welfare, donationId, quantity, collectionMethod = 'volunteer_delivery') {
  const reqRes = await welfare.req('POST', `/api/donations/${donationId}/requests`, {
    requestedQuantity: quantity, collectionNotes: '[TEST] collection plan.',
    pickupContactName: 'E2E Tester', pickupContactPhone: '03001234567', vehicleType: 'Van / Pickup',
    collectionMethod,
  });
  const incoming = await donor.req('GET', '/api/requests?status=pending&limit=50');
  const requestId = (incoming.data?.requests || []).find((r) => (r.donation?._id || r.donation) === donationId)?._id;
  const approve = requestId
    ? await donor.req('POST', `/api/requests/${requestId}/respond`, { action: 'approve', note: '[TEST] approved' })
    : { status: 0 };
  return { reqRes, requestId, approve };
}

async function donorCode(donor, requestId) {
  const res = await donor.req('GET', '/api/pickups');
  const item = (res.data?.pickups || []).find((i) => i.requestId === requestId);
  return item?.code;
}

async function main() {
  const admin = new Client(); const donor = new Client();
  const welfare = new Client(); const volunteer = new Client();
  const volunteer2 = new Client(); const anon = new Client();

  for (const [client, role] of [[admin, 'ADMIN'], [donor, 'DONOR'], [welfare, 'WELFARE'], [volunteer, 'VOLUNTEER']]) {
    const [email, password] = cred(role);
    const res = await client.login(email, password);
    check(`${role.toLowerCase()} login`, res.status === 200, `status ${res.status}`);
  }
  check('unauthenticated deliveries API rejected', (await anon.req('GET', '/api/admin/deliveries')).status === 401);
  check('volunteer cannot use admin deliveries', (await volunteer.req('GET', '/api/admin/deliveries')).status === 403);

  // Second volunteer for the concurrent-claim race (registered + admin approved).
  const v2Email = `e2e-volunteer-${runId}@demo.foodbridge.pk`;
  const reg = await volunteer2.req('POST', '/api/auth/register', {
    accountType: 'volunteer', name: 'E2E Volunteer Two', email: v2Email,
    password: 'e2e-test-1234', phone: '03001234567', area: 'Gulshan-e-Iqbal',
    vehicleType: 'Motorcycle', agree: true,
  });
  check('second volunteer registers', [200, 201].includes(reg.status), `status ${reg.status} ${reg.text.slice(0, 120)}`);
  const pending = await admin.req('GET', `/api/admin/volunteers?status=pending&q=${encodeURIComponent(v2Email)}`);
  const v2 = (pending.data?.volunteers || [])[0];
  const approveV2 = v2
    ? await admin.req('PATCH', '/api/admin/volunteers', { id: v2.id, action: 'approve' })
    : { status: 0 };
  check('admin approves second volunteer', approveV2.status === 200, `status ${approveV2.status}`);
  const v2Login = await volunteer2.login(v2Email, 'e2e-test-1234');
  check('second volunteer login', v2Login.status === 200, `status ${v2Login.status}`);

  // Main lifecycle: 40 servings, welfare requests 30.
  const { res: create, id: donationId } = await makeDonation(donor, 'Delivery Biryani', 40);
  check('donor creates donation', create.status === 201 && !!donationId, `status ${create.status}`);
  const { reqRes, requestId, approve } = await requestAndAccept(donor, welfare, donationId, 30);
  check('welfare requests 30 servings', [200, 201].includes(reqRes.status), `status ${reqRes.status}`);
  check('donor accepts request', approve.status === 200 && !!requestId, `status ${approve.status}`);
  const dup = await welfare.req('POST', `/api/donations/${donationId}/requests`, {
    requestedQuantity: 5, collectionNotes: '[TEST] duplicate.',
    pickupContactName: 'E2E Tester', pickupContactPhone: '03001234567', vehicleType: 'Van / Pickup',
  });
  check('duplicate request blocked', dup.status >= 400, `status ${dup.status}`);

  check('request carries volunteer_delivery method',
    reqRes.data?.request?.collectionMethod === 'volunteer_delivery',
    `method ${reqRes.data?.request?.collectionMethod}`);
  const toDirect = await welfare.req('POST', `/api/requests/${requestId}/collection-method`, {
    collectionMethod: 'organization_direct',
  });
  check('welfare changes method before ready', toDirect.status === 200 && toDirect.data?.collectionMethod === 'organization_direct',
    `status ${toDirect.status}`);
  const backToVolunteer = await donor.req('POST', `/api/requests/${requestId}/collection-method`, {
    collectionMethod: 'volunteer_delivery',
  });
  check('donor changes method back before ready', backToVolunteer.status === 200, `status ${backToVolunteer.status}`);
  const badMethod = await welfare.req('POST', `/api/requests/${requestId}/collection-method`, {
    collectionMethod: 'teleport',
  });
  check('invalid collection method rejected', badMethod.status === 422, `status ${badMethod.status}`);

  const ready = await donor.req('POST', `/api/requests/${requestId}/ready`, {});
  check('donor marks ready + delivery task created',
    ready.status === 200 && !!ready.data?.deliveryTaskId && ready.data?.collectionMethod === 'volunteer_delivery',
    `status ${ready.status} task ${ready.data?.deliveryTaskId}`);
  const taskId = ready.data?.deliveryTaskId;

  const lockedChange = await welfare.req('POST', `/api/requests/${requestId}/collection-method`, {
    collectionMethod: 'organization_direct',
  });
  check('method change locked after ready (409)', lockedChange.status === 409, `status ${lockedChange.status}`);

  // Welfare must NOT verify a volunteer-delivery pickup: 409, code not
  // consumed, task still available for a volunteer to claim.
  const welfareCode = await donorCode(donor, requestId);
  const welfareVerify = await welfare.req('POST', '/api/pickups/verify', { requestId, code: welfareCode });
  check('welfare verify blocked for volunteer delivery (409)',
    welfareVerify.status === 409 &&
      String(welfareVerify.data?.error || '').includes('assigned volunteer verifies'),
    `status ${welfareVerify.status} ${welfareVerify.text.slice(0, 120)}`);
  const codeAfterBlock = await donorCode(donor, requestId);
  check('pickup code not consumed by blocked welfare verify',
    !!codeAfterBlock && codeAfterBlock === welfareCode);

  const avail = await volunteer.req('GET', '/api/volunteer/tasks');
  const availableTask = (avail.data?.availableTasks || []).find((t) => t.id === taskId);
  check('task still available after blocked welfare verify, with map coords + estimate',
    !!availableTask && !!availableTask.pickupCoords && !!availableTask.dropoffCoords &&
    availableTask.estimatedDistanceKm != null,
    `found ${!!availableTask}`);
  check('available task hides exact address/phone',
    !!availableTask && !availableTask.donation?.pickupAddress && !availableTask.donor?.phone);

  const [claimA, claimB] = await Promise.all([
    volunteer.req('PATCH', '/api/volunteer/tasks', { assignmentId: taskId, action: 'claim' }),
    volunteer2.req('PATCH', '/api/volunteer/tasks', { assignmentId: taskId, action: 'claim' }),
  ]);
  const winners = [claimA, claimB].filter((r) => r.status === 200);
  const losers = [claimA, claimB].filter((r) => r.status === 409);
  check('concurrent claim: exactly one volunteer wins', winners.length === 1 && losers.length === 1,
    `statuses ${claimA.status}/${claimB.status}`);
  const winner = claimA.status === 200 ? volunteer : volunteer2;
  const loser = claimA.status === 200 ? volunteer2 : volunteer;

  for (const status of ['on_the_way', 'arrived']) {
    const res = await winner.req('PATCH', '/api/volunteer/tasks', { assignmentId: taskId, status });
    check(`volunteer ${status}`, res.status === 200, `status ${res.status}`);
  }
  const earlyCollect = await winner.req('PATCH', '/api/volunteer/tasks', { assignmentId: taskId, status: 'collected' });
  check('collected blocked before pickup verification', earlyCollect.status === 409, `status ${earlyCollect.status}`);

  const code = await donorCode(donor, requestId);
  check('donor sees 6-digit pickup code', typeof code === 'string' && code.length === 6);
  const wrong = code === '000000' ? '111111' : '000000';
  const wrongRes = await winner.req('POST', '/api/pickups/verify', { requestId, code: wrong });
  check('wrong pickup code rejected (invalid_code)', wrongRes.status === 400 && wrongRes.data?.code === 'invalid_code', `status ${wrongRes.status} code ${wrongRes.data?.code}`);
  const loserVerify = await loser.req('POST', '/api/pickups/verify', { requestId, code });
  check('other volunteer cannot verify pickup (unauthorized_volunteer)', loserVerify.status === 403 && loserVerify.data?.code === 'unauthorized_volunteer', `status ${loserVerify.status} code ${loserVerify.data?.code}`);
  const verify = await winner.req('POST', '/api/pickups/verify', { requestId, code });
  check('assigned volunteer verifies pickup code', verify.status === 200, `status ${verify.status} ${verify.text.slice(0, 120)}`);
  const reuse = await winner.req('POST', '/api/pickups/verify', { requestId, code });
  check('pickup code reuse blocked (used_code)', reuse.status === 409 && reuse.data?.code === 'used_code', `status ${reuse.status} code ${reuse.data?.code}`);

  for (const status of ['collected', 'delivering', 'arrived_dropoff', 'delivered']) {
    const res = await winner.req('PATCH', '/api/volunteer/tasks', { assignmentId: taskId, status });
    check(`volunteer ${status}`, res.status === 200, `status ${res.status} ${res.text.slice(0, 100)}`);
  }
  const welfareView = await welfare.req('GET', '/api/welfare/assignments');
  const deliveredTask = (welfareView.data?.assignments || []).find((a) => a.id === taskId);
  check('organization sees awaiting-confirmation delivery', deliveredTask?.status === 'delivered',
    `status ${deliveredTask?.status}`);
  const confirm = await welfare.req('PATCH', '/api/welfare/assignments', { assignmentId: taskId, action: 'confirm_handover' });
  check('organization confirms handover -> completed',
    confirm.status === 200 && confirm.data?.assignment?.status === 'completed',
    `status ${confirm.status} ${confirm.data?.assignment?.status}`);

  const dist = await welfare.req('POST', '/api/welfare/distributions', {
    donationId, quantityDistributed: 30, beneficiaries: 30,
    location: '[TEST] Community kitchen, Gulshan-e-Iqbal', area: 'Gulshan-e-Iqbal',
    method: 'community_kitchen', notes: '[TEST] E2E distribution.',
  });
  check('distribution recorded', [200, 201].includes(dist.status), `status ${dist.status} ${dist.text.slice(0, 120)}`);
  const complete = await welfare.req('POST', `/api/requests/${requestId}/complete`, { distributedCount: 30 });
  check('donation completed after distribution', complete.status === 200, `status ${complete.status}`);

  const adminDeliveries = await admin.req('GET', '/api/admin/deliveries?status=completed');
  check('admin delivery monitoring sees completed task',
    (adminDeliveries.data?.deliveries || []).some((d) => d.id === taskId));
  const donorPickups = await donor.req('GET', '/api/pickups');
  const donorItem = (donorPickups.data?.pickups || []).find((i) => i.requestId === requestId);
  check('donor sees completed delivery status', donorItem?.delivery?.status === 'completed',
    `delivery ${donorItem?.delivery?.status}`);
  const notifications = await welfare.req('GET', '/api/notifications?limit=20');
  check('organization received delivery notifications',
    (notifications.data?.notifications || []).some((n) => String(n.type || '').startsWith('delivery_')));

  // Direct collection: ready creates NO volunteer task, welfare verifies.
  // (Also covers regenerated code: old code dies, new code works.)
  const regenDonation = await makeDonation(donor, 'Regen Rice', 10);
  const regenFlow = await requestAndAccept(donor, welfare, regenDonation.id, 10, 'organization_direct');
  check('direct request carries organization_direct method',
    regenFlow.reqRes.data?.request?.collectionMethod === 'organization_direct',
    `method ${regenFlow.reqRes.data?.request?.collectionMethod}`);
  const directReady = await donor.req('POST', `/api/requests/${regenFlow.requestId}/ready`, {});
  check('direct ready: no delivery task',
    directReady.status === 200 && directReady.data?.collectionMethod === 'organization_direct' &&
      !directReady.data?.deliveryTaskId,
    `status ${directReady.status} task ${directReady.data?.deliveryTaskId}`);
  const availDirect = await volunteer.req('GET', '/api/volunteer/tasks');
  check('no available volunteer task for direct collection',
    !(availDirect.data?.availableTasks || []).some((t) => t.requestId === regenFlow.requestId));
  const oldCode = await donorCode(donor, regenFlow.requestId);
  const regen = await donor.req('POST', `/api/requests/${regenFlow.requestId}/ready`, { regenerate: true });
  const newCode = await donorCode(donor, regenFlow.requestId);
  check('pickup code regenerated', regen.status === 200 && !!newCode && newCode !== oldCode,
    `status ${regen.status}`);
  const oldVerify = await welfare.req('POST', '/api/pickups/verify', { requestId: regenFlow.requestId, code: oldCode });
  check('old code invalid after regeneration', oldVerify.status === 400, `status ${oldVerify.status}`);
  const donorQr = await donor.req('GET', '/api/pickups');
  const qrItem = (donorQr.data?.pickups || []).find((i) => i.requestId === regenFlow.requestId);
  const qrToken = qrItem?.qrPayload ? new URL(qrItem.qrPayload, BASE).searchParams.get('token') : null;
  check('donor QR payload carries token', !!qrToken);
  const wrongDonation = await welfare.req('POST', '/api/pickups/verify', { token: qrToken, requestId });
  check('QR for wrong donation blocked (wrong_donation)',
    wrongDonation.status === 400 && wrongDonation.data?.code === 'wrong_donation',
    `status ${wrongDonation.status} code ${wrongDonation.data?.code}`);
  const badQr = await welfare.req('POST', '/api/pickups/verify', { token: 'not-a-real-token-123456' });
  check('invalid QR token blocked (invalid_qr)',
    badQr.status === 400 && badQr.data?.code === 'invalid_qr',
    `status ${badQr.status} code ${badQr.data?.code}`);
  const concurrent = await Promise.all([
    welfare.req('POST', '/api/pickups/verify', { token: qrToken, requestId: regenFlow.requestId }),
    welfare.req('POST', '/api/pickups/verify', { requestId: regenFlow.requestId, code: newCode }),
  ]);
  check('concurrent QR+code verification: exactly one wins',
    concurrent.filter((r) => r.status === 200).length === 1 &&
      concurrent.filter((r) => r.status === 409).length === 1,
    `statuses ${concurrent.map((r) => r.status).join(',')}`);
  const directDist = await welfare.req('POST', '/api/welfare/distributions', {
    donationId: regenDonation.id, quantityDistributed: 10, beneficiaries: 10,
    location: '[TEST] Community kitchen, Gulshan-e-Iqbal', area: 'Gulshan-e-Iqbal',
    method: 'community_kitchen', notes: '[TEST] Direct distribution.',
  });
  check('direct distribution recorded', [200, 201].includes(directDist.status), `status ${directDist.status}`);
  const directComplete = await welfare.req('POST', `/api/requests/${regenFlow.requestId}/complete`, { distributedCount: 10 });
  check('direct donation completed', directComplete.status === 200, `status ${directComplete.status}`);

  // Rejected request.
  const rejDonation = await makeDonation(donor, 'Reject Soup', 10);
  await welfare.req('POST', `/api/donations/${rejDonation.id}/requests`, {
    requestedQuantity: 10, collectionNotes: '[TEST] reject me.',
    pickupContactName: 'E2E Tester', pickupContactPhone: '03001234567', vehicleType: 'Van / Pickup',
  });
  const pendingReqs = await donor.req('GET', '/api/requests?status=pending&limit=50');
  const rejRequestId = (pendingReqs.data?.requests || [])
    .find((r) => (r.donation?._id || r.donation) === rejDonation.id)?._id;
  const reject = await donor.req('POST', `/api/requests/${rejRequestId}/respond`, { action: 'reject', note: '[TEST] no' });
  check('donor rejects request', reject.status === 200, `status ${reject.status}`);

  console.log(`\n${passed} passed, ${failed} failed (target ${BASE})`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => { console.error(error); process.exit(1); });
