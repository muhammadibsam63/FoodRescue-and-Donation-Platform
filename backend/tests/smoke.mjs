// Express backend smoke test against an in-memory MongoDB (no prod data).
import { MongoMemoryServer } from 'mongodb-memory-server';

import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
const systemBinary = process.env.MONGOD_PATH || `${homedir()}/workspace/.cache-mongo/mongod`;
let mongo = null;
if (process.env.TEST_MONGODB_URI) {
  process.env.MONGODB_URI = process.env.TEST_MONGODB_URI;
} else {
  mongo = await MongoMemoryServer.create(
    existsSync(systemBinary) ? { binary: { systemBinary } } : {});
  process.env.MONGODB_URI = mongo.getUri('foodbridge_test');
}
process.env.AUTH_SECRET = 'test-secret-at-least-32-characters-long';
process.env.NODE_ENV = 'development';
delete process.env.DEMO_MODE;

const { default: app } = await import('../src/app.js');
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
let passed = 0, failed = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log('  ok -', name); }
  else { failed++; console.log('  FAIL -', name, extra); }
}
async function call(method, path, { body, cookie } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, setCookie: res.headers.get('set-cookie') || '' };
}

const root = await call('GET', '/');
check('root lists endpoints', root.data.ok && root.data.endpoints >= 78, JSON.stringify(root.data));

const health = await call('GET', '/api/health');
check('health connected', health.status === 200 && health.data.database === 'connected', JSON.stringify(health.data));

const reg = await call('POST', '/api/auth/register', { body: {
  accountType: 'donor', name: 'Test Donor', email: 'donor@test.pk', password: 'secret123',
  donorType: 'Restaurant', phone: '03001234567', area: 'Clifton', address: 'Block 5', agree: true,
}});
check('register requires verification', reg.status < 300 && reg.data.requiresVerification, JSON.stringify(reg.data));
check('dev code issued (no email configured)', Boolean(reg.data.devCode));

const earlyLogin = await call('POST', '/api/auth/login', { body: { email: 'donor@test.pk', password: 'secret123' } });
check('unverified login blocked', earlyLogin.status >= 400, String(earlyLogin.status));

const wrong = await call('POST', '/api/auth/verify-email', { body: { email: 'donor@test.pk', code: '000000' } });
check('wrong code rejected', wrong.status >= 400, String(wrong.status));

const verify = await call('POST', '/api/auth/verify-email', { body: { email: 'donor@test.pk', code: reg.data.devCode } });
check('verify succeeds + session cookie', verify.status === 200 && verify.setCookie.includes('fb_session='), JSON.stringify(verify.data));
const cookie = verify.setCookie.split(';')[0];

const me = await call('GET', '/api/auth/me', { cookie });
check('me returns donor', me.status === 200 && me.data.user?.email === 'donor@test.pk', JSON.stringify(me.data));

const adminGuard = await call('GET', '/api/admin/summary', { cookie });
check('admin guard 403 for donor', adminGuard.status === 403, String(adminGuard.status));
const adminAnon = await call('GET', '/api/admin/users');
check('admin guard 401 anonymous', adminAnon.status === 401, String(adminAnon.status));

const donations = await call('GET', '/api/donations');
check('donations list', donations.status === 200, JSON.stringify(donations.data).slice(0, 200));

const notif = await call('GET', '/api/notifications', { cookie });
check('notifications for user', notif.status === 200, String(notif.status));

const ai = await call('POST', '/api/ai/chat', { cookie, body: { message: 'hello' } });
check('AI honest not-configured/basic', [200, 503].includes(ai.status), String(ai.status));

const logout = await call('POST', '/api/auth/logout', { cookie });
check('logout clears cookie', logout.status === 200 && /fb_session=;|Max-Age=0/.test(logout.setCookie), logout.setCookie);

const login = await call('POST', '/api/auth/login', { body: { email: 'donor@test.pk', password: 'secret123' } });
check('login after verify', login.status === 200 && login.setCookie.includes('fb_session='), JSON.stringify(login.data).slice(0, 200));

console.log(`\n${passed} passed, ${failed} failed`);
server.close();
if (mongo) await mongo.stop();
process.exit(failed ? 1 : 0);
