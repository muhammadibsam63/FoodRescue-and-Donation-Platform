import express from 'express';
import { ROUTES } from './routes-manifest.js';
import { requestContext } from './context.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

const ALLOWED_ORIGINS = (process.env.CORS_ORIGINS ||
  'https://foodbridge-ten-eta.vercel.app,https://foodbridge-demo-six.vercel.app,http://localhost:3000,http://127.0.0.1:3000')
  .split(',').map((s) => s.trim()).filter(Boolean);

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

// CSRF guard for cookie-authenticated cross-site mutations: when an Origin
// header is present it must be an allowed frontend origin.
app.use((req, res, next) => {
  if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)) {
    const origin = req.headers.origin;
    if (origin && !ALLOWED_ORIGINS.includes(origin)) {
      return res.status(403).json({ error: 'Origin not allowed.' });
    }
  }
  next();
});

app.get('/', (req, res) => res.json({ ok: true, brand: 'FOODBRIDGE', service: 'foodbridge-express-api', endpoints: ROUTES.length }));

// Capture the raw body so handlers receive a real Fetch Request
// (req.json(), req.formData(), req.headers.get(), new URL(req.url)).
app.use(express.raw({ type: '*/*', limit: '15mb' }));

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

for (const route of ROUTES) {
  app.all(route.path, async (req, res) => {
    const handler = route.handlers[req.method];
    if (!handler) return res.status(405).json({ error: 'Method not allowed.' });
    const store = {
      cookies: parseCookies(req.headers.cookie || ''),
      headers: req.headers,
      setCookies: [],
    };
    try {
      const url = `${req.protocol}://${req.get('host')}${req.originalUrl}`;
      const init = { method: req.method, headers: req.headers };
      if (!['GET', 'HEAD'].includes(req.method) && req.body && req.body.length) init.body = req.body;
      const fetchReq = new Request(url, init);
      const result = await requestContext.run(store, () =>
        handler(fetchReq, { params: Promise.resolve(req.params) }));
      if (store.setCookies.length) res.setHeader('Set-Cookie', store.setCookies);
      if (!result) return res.status(204).end();
      if (result instanceof Response) {
        result.headers.forEach((v, k) => res.setHeader(k, v));
        const buf = Buffer.from(await result.arrayBuffer());
        return res.status(result.status).send(buf);
      }
      // NextResponse shim
      for (const [k, v] of result.headers || []) res.setHeader(k, v);
      return res.status(result.status || 200).send(result.body ?? '');
    } catch (error) {
      console.error('[express]', req.method, req.path, error?.message);
      if (!res.headersSent) return res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
    }
  });
}

app.use((req, res) => res.status(404).json({ error: 'Not found.' }));
export default app;
