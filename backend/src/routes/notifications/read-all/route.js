import { connectDB } from '../../../lib/mongodb.js';
import Notification from '../../../models/Notification.js';
import { requireUser, ok, handleError } from '../../../lib/api.js';

export async function POST() {
  const auth = await requireUser();
  if (auth.response) return auth.response;

  try {
    await connectDB();
    const result = await Notification.updateMany(
      { user: auth.user.id, read: false },
      { $set: { read: true, readAt: new Date() } }
    );
    return ok({ success: true, updated: result.modifiedCount || 0 });
  } catch (error) {
    return handleError(error);
  }
}
