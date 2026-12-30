import { connectDB } from '@/lib/mongodb';
import Notification from '@/models/Notification';
import DonationRequest from '@/models/DonationRequest';
import WelfareOrganization from '@/models/WelfareOrganization';
import PickupVerification from '@/models/PickupVerification';
import { requireUser, ok, handleError } from '@/lib/api';
import { getSettings } from '@/lib/settings';

export const dynamic = 'force-dynamic';

// Sidebar badge counts for the signed-in role.
export async function GET() {
  const auth = await requireUser();
  if (auth.response) return auth.response;

  try {
    await connectDB();
    const [unreadNotifications, settings] = await Promise.all([
      Notification.countDocuments({ user: auth.user.id, read: false }),
      getSettings(),
    ]);
    const badges = { notifications: unreadNotifications };

    if (auth.user.role === 'donor' || auth.user.role === 'welfare') {
      const ownerField = auth.user.role === 'donor' ? 'donor' : 'organization';
      const [pendingRequests, ownedRequests] = await Promise.all([
        auth.user.role === 'donor'
          ? DonationRequest.countDocuments({ donor: auth.user.id, status: 'pending' })
          : Promise.resolve(0),
        DonationRequest.find({ [ownerField]: auth.user.id }).select('_id').lean(),
      ]);
      if (auth.user.role === 'donor') badges.requests = pendingRequests;
      const [activeCodes, awaitingReady] = await Promise.all([
        PickupVerification.countDocuments({
          request: { $in: ownedRequests.map((r) => r._id) },
          status: 'active',
          expiresAt: { $gt: new Date() },
        }),
        DonationRequest.countDocuments({ [ownerField]: auth.user.id, status: 'approved', pickedUpAt: null, readyAt: null }),
      ]);
      badges.pickups = activeCodes + awaitingReady;
    } else if (auth.user.role === 'admin') {
      badges.verifications = await WelfareOrganization.countDocuments({ verificationStatus: 'pending' });
    }

    return ok({ badges, announcement: settings.announcement || '' });
  } catch (error) {
    return handleError(error);
  }
}
