import { requireUser, ok, readJson, handleError, checkRate, zodFail } from '../../../lib/api.js';
import { settingsSchema } from '../../../lib/validation.js';
import { getSettings, saveSettings } from '../../../lib/settings.js';
import { logActivity } from '../../../lib/activity.js';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireUser(['admin']);
  if (auth.response) return auth.response;
  try {
    const settings = await getSettings();
    return ok({ settings });
  } catch (error) {
    return handleError(error);
  }
}

export async function PATCH(req) {
  const auth = await requireUser(['admin']);
  if (auth.response) return auth.response;
  const limited = checkRate(req, 'admin-settings', { limit: 30, windowMs: 60 * 60 * 1000, key: auth.user.id });
  if (limited) return limited;

  try {
    const { body, error } = await readJson(req);
    if (error) return error;
    const parsed = settingsSchema.safeParse(body);
    if (!parsed.success) return zodFail(parsed.error);

    const settings = await saveSettings(parsed.data);
    await logActivity({
      actor: auth.user,
      action: 'settings.update',
      entityType: 'Setting',
      entityId: 'platform',
      description: 'Updated platform contact settings',
      meta: { announcementChanged: true },
      req,
    });
    return ok({ settings, message: 'Settings saved.' });
  } catch (error) {
    return handleError(error);
  }
}
