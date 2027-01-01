import mongoose from 'mongoose';
import { connectDB } from '../../lib/mongodb.js';
import { ok } from '../../lib/api.js';
import { isAiConfigured, aiModel } from '../../lib/gemini.js';
import { isEmailConfigured } from '../../lib/email.js';
import { isCloudinaryConfigured } from '../../lib/cloudinary.js';

export const dynamic = 'force-dynamic';

// Health + keep-warm probe (see .github/workflows/keep-warm.yml).
// Unlike ordinary requests it AWAITS the demo bootstrap, so a warm ping
// fully exercises the cold path: function start, MongoDB connect, demo
// account sync / demo seed check, and a database ping. Never cached.
export async function GET() {
  const headers = { 'Cache-Control': 'no-store' };
  try {
    await connectDB({ awaitBootstrap: true });
    await mongoose.connection.db.admin().ping();
    return ok(
      {
        status: 'ok',
        database: 'connected',
        ai: isAiConfigured() ? `configured (${aiModel()})` : 'not configured',
        email: isEmailConfigured() ? 'configured' : 'not configured (links shown in development)',
        uploads: isCloudinaryConfigured() ? 'cloudinary' : 'local disk',
        time: new Date().toISOString(),
      },
      { headers }
    );
  } catch (error) {
    console.error('[health] Database check failed:', error.message);
    return ok({ status: 'degraded', database: 'disconnected' }, { status: 503, headers });
  }
}
