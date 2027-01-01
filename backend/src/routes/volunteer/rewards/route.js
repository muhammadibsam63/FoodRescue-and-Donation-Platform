import { connectDB } from '../../../lib/mongodb.js';
import VolunteerProfile from '../../../models/VolunteerProfile.js';
import { requireUser, ok, handleError } from '../../../lib/api.js';
import { computeRewards } from '../../../lib/volunteer.js';

export const dynamic = 'force-dynamic';

// Achievements computed from verified events only: delivered assignments.
// Also included in GET /api/volunteer/tasks.
export async function GET() {
  const auth = await requireUser(['volunteer']);
  if (auth.response) return auth.response;

  try {
    await connectDB();
    const profile = await VolunteerProfile.findOne({ user: auth.user.id }).select('status').lean();
    return ok({
      profileStatus: profile?.status || 'pending',
      rewards: await computeRewards(auth.user.id),
    });
  } catch (error) {
    return handleError(error);
  }
}
