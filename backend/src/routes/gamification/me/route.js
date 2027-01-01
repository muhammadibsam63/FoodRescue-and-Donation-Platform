import { connectDB } from '../../../lib/mongodb.js';
import { requireUser, ok, handleError } from '../../../lib/api.js';
import { summaryForUser } from '../../../lib/gamificationData.js';

export const dynamic = 'force-dynamic';

// Own badges/points/level from verified activity.
export async function GET() {
  const auth = await requireUser(['donor', 'welfare', 'volunteer']);
  if (auth.response) return auth.response;
  try {
    await connectDB();
    return ok({ gamification: await summaryForUser(auth.user) });
  } catch (error) {
    return handleError(error);
  }
}
