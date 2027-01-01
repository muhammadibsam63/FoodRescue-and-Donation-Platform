import { connectDB } from '../../../lib/mongodb.js';
import Notification from '../../../models/Notification.js';
import DonationRequest from '../../../models/DonationRequest.js';
import WelfareOrganization from '../../../models/WelfareOrganization.js';
import PickupVerification from '../../../models/PickupVerification.js';
import { requireUser, ok, handleError } from '../../../lib/api.js';
import { getSettings } from '../../../lib/settings.js';

export const dynamic = 'force-dynamic';

// Sidebar badge counts for the signed-in role. All independent counts
// run in one parallel round-trip (only the active-pickup-code count
// depends on the owned-request ids). The response is privately
// cacheable for 15s so dashboard navigation does not re-query counts
// on every page change; Vary: Cookie keeps accounts on a shared
// browser from seeing each other's cached badges.
export async function GET() {
  const auth = await requireUser();
  if (auth.response) return auth.response;

  try {
    await connectDB();
    const role = auth.user.role;
    const ownerField = role === 'donor' ? 'donor' : 'organization';
    const isDonorOrWelfare = role === 'donor' || role === 'welfare';

    const [unreadNotifications, settings, pendingRequests, ownedRequests, awaitingReady, pendingVerifications] =
      await Promise.all([
        Notification.countDocuments({ user: auth.user.id, read: false }),
        getSettings(),
        role === 'donor'
          ? DonationRequest.countDocuments({ donor: auth.user.id, status: 'pending' })
          : Promise.resolve(0),
        isDonorOrWelfare
          ? DonationRequest.find({ [ownerField]: auth.user.id }).select('_id').lean()
          : Promise.resolve([]),
        isDonorOrWelfare
          ? DonationRequest.countDocuments({
              [ownerField]: auth.user.id,
              status: 'approved',
              pickedUpAt: null,
              readyAt: null,
            })
          : Promise.resolve(0),
        role === 'admin'
          ? WelfareOrganization.countDocuments({ verificationStatus: 'pending' })
          : Promise.resolve(0),
      ]);

    const badges = { notifications: unreadNotifications };
    if (role === 'donor') badges.requests = pendingRequests;
    if (isDonorOrWelfare) {
      const activeCodes = await PickupVerification.countDocuments({
        request: { $in: ownedRequests.map((r) => r._id) },
        status: 'active',
        expiresAt: { $gt: new Date() },
      });
      badges.pickups = activeCodes + awaitingReady;
    }
    if (role === 'admin') badges.verifications = pendingVerifications;

    return ok(
      { badges, announcement: settings.announcement || '' },
      { headers: { 'Cache-Control': 'private, max-age=15', Vary: 'Cookie' } }
    );
  } catch (error) {
    return handleError(error);
  }
}
