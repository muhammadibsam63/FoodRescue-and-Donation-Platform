import mongoose from 'mongoose';
import { connectDB } from '../../../lib/mongodb.js';
import Donation from '../../../models/Donation.js';
import DonationRequest from '../../../models/DonationRequest.js';
import ActivityLog from '../../../models/ActivityLog.js';
import { requireUser, ok, handleError } from '../../../lib/api.js';
import { categoryLabel } from '../../../lib/constants.js';
import { expireStaleDonations } from '../../../lib/lifecycle.js';
import { getMonthlyTrend } from '../../../services/analyticsService.js';
import { fullDonation } from '../../../lib/shapes.js';
import { serialize } from '../../../lib/serialize.js';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireUser(['donor']);
  if (auth.response) return auth.response;

  try {
    await connectDB();
    await expireStaleDonations();
    const uid = new mongoose.Types.ObjectId(auth.user.id);

    const [statusRows, pendingRequests, approvedRequests, recentDocs, recentActivity, monthly, categoryRows] = await Promise.all([
        Donation.aggregate([{ $match: { donor: uid } }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
        DonationRequest.countDocuments({ donor: uid, status: 'pending' }),
        DonationRequest.countDocuments({ donor: uid, status: 'approved' }),
        Donation.find({ donor: uid }).sort({ createdAt: -1 }).limit(5).lean(),
        ActivityLog.find({ actor: uid }).sort({ createdAt: -1 }).limit(6).lean(),
        getMonthlyTrend({ months: 6, match: { donor: uid } }),
        Donation.aggregate([
          { $match: { donor: uid, status: { $ne: 'draft' } } },
          { $group: { _id: '$category', count: { $sum: 1 } } },
          { $sort: { count: -1 } },
        ]),
      ]);

    const pendingByDonation = await DonationRequest.aggregate([
      { $match: { donor: uid, status: 'pending', donation: { $in: recentDocs.map((d) => d._id) } } },
      { $group: { _id: '$donation', count: { $sum: 1 } } },
    ]);

    const byStatus = Object.fromEntries(statusRows.map((r) => [r._id, r.count]));
    const totalDonations = statusRows.reduce((sum, r) => sum + r.count, 0);
    const activeDonations = ['available', 'requested', 'accepted', 'ready_for_pickup', 'picked_up'].reduce(
      (sum, key) => sum + (byStatus[key] || 0),
      0
    );
    const pendingMap = new Map(pendingByDonation.map((r) => [String(r._id), r.count]));

    return ok({
      stats: {
        totalDonations,
        activeDonations,
        completedDonations: byStatus.completed || 0,
        pendingRequests,
        draftDonations: byStatus.draft || 0,
        availableDonations: (byStatus.available || 0) + (byStatus.requested || 0),
        acceptedRequests: approvedRequests,
      },
      monthly,
      categories: categoryRows.map((c) => ({ category: c._id, label: categoryLabel(c._id), count: c.count })),
      recentDonations: recentDocs.map((d) => ({
        ...fullDonation(d),
        pendingRequestsCount: pendingMap.get(String(d._id)) || 0,
      })),
      recentActivity: serialize(recentActivity),
    });
  } catch (error) {
    return handleError(error);
  }
}
