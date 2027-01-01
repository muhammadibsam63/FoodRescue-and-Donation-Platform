import mongoose from 'mongoose';
import { connectDB } from '../../../lib/mongodb.js';
import Donation from '../../../models/Donation.js';
import DonationRequest from '../../../models/DonationRequest.js';
import User from '../../../models/User.js';
import Notification from '../../../models/Notification.js';
import Report from '../../../models/Report.js';
import PickupVerification from '../../../models/PickupVerification.js';
import { requireUser, ok, handleError } from '../../../lib/api.js';
import { getSweepState } from '../../../lib/lifecycle.js';
import { isAiConfigured, aiModel } from '../../../lib/gemini.js';
import { isEmailConfigured } from '../../../lib/email.js';
import { isCloudinaryConfigured } from '../../../lib/cloudinary.js';

export const dynamic = 'force-dynamic';

// Admin-only system health: DB state, record counts, process uptime and
// integration configuration booleans (never secret values).
export async function GET() {
  const auth = await requireUser(['admin']);
  if (auth.response) return auth.response;
  const started = Date.now();
  try {
    await connectDB();
    await mongoose.connection.db.admin().ping();
    const [users, donations, liveDonations, pendingRequests, activePickups, lockedPickups, openReports, unreadNotifications] =
      await Promise.all([
        User.countDocuments({}),
        Donation.countDocuments({}),
        Donation.countDocuments({ status: { $in: ['available', 'requested', 'accepted', 'ready_for_pickup'] } }),
        DonationRequest.countDocuments({ status: 'pending' }),
        PickupVerification.countDocuments({ status: 'active' }),
        PickupVerification.countDocuments({ status: 'active', lockedUntil: { $gt: new Date() } }),
        Report.countDocuments({ status: { $in: ['open', 'reviewing'] } }),
        Notification.countDocuments({ read: false }),
      ]);
    const memory = process.memoryUsage();
    return ok({
      status: 'ok',
      database: { state: 'connected', readyState: mongoose.connection.readyState, pingMs: Date.now() - started },
      counts: { users, donations, liveDonations, pendingRequests, activePickups, lockedPickups, openReports, unreadNotifications },
      process: {
        uptimeSeconds: Math.round(process.uptime()),
        nodeVersion: process.version,
        memoryRssMb: Math.round(memory.rss / 1048576),
        heapUsedMb: Math.round(memory.heapUsed / 1048576),
      },
      expirySweep: getSweepState(),
      integrations: {
        ai: isAiConfigured() ? `configured (${aiModel()})` : 'not configured',
        email: isEmailConfigured() ? 'configured' : 'not configured',
        uploads: isCloudinaryConfigured() ? 'cloudinary' : 'local disk',
      },
      time: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[admin-health] failed:', error.message);
    return ok({ status: 'degraded', database: { state: 'disconnected' } }, { status: 503 });
  }
}
