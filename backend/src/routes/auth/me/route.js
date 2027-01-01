import { getCurrentUser } from '../../../lib/auth.js';
import { ok } from '../../../lib/api.js';
import { ROLE_HOME } from '../../../lib/constants.js';

export async function GET() {
  const user = await getCurrentUser();
  return ok({ user, home: user ? ROLE_HOME[user.role] : null });
}
