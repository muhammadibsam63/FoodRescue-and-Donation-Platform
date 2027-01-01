import { currentStore } from '../context.js';
// cookies()/headers() shim backed by the Express request context.
// Cookie writes are collected and emitted as Set-Cookie by the adapter.
// Cross-site frontend (separate Vercel domain) needs SameSite=None; Secure
// in production, so lax is upgraded there; localhost keeps lax.
export async function cookies() {
  const store = currentStore();
  return {
    get(name) {
      const value = store?.cookies?.[name];
      return value === undefined ? undefined : { name, value };
    },
    getAll() {
      return Object.entries(store?.cookies || {}).map(([name, value]) => ({ name, value }));
    },
    has(name) { return Boolean(store?.cookies && name in store.cookies); },
    set(name, value, options = {}) {
      if (!store) return;
      const opts = { ...options };
      if (process.env.NODE_ENV === 'production' && (opts.sameSite === 'lax' || !opts.sameSite)) {
        opts.sameSite = 'none';
        opts.secure = true;
      }
      store.setCookies.push(serializeCookie(name, value, opts));
      if (value) store.cookies[name] = value; else delete store.cookies[name];
    },
    delete(name) { this.set(name, '', { path: '/', maxAge: 0 }); },
  };
}
export async function headers() {
  const store = currentStore();
  return { get: (n) => store?.headers?.[String(n).toLowerCase()] ?? null };
}
export function serializeCookie(name, value, o = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  if (o.path) parts.push(`Path=${o.path}`);
  if (o.maxAge !== undefined) parts.push(`Max-Age=${o.maxAge}`);
  if (o.expires) parts.push(`Expires=${new Date(o.expires).toUTCString()}`);
  if (o.httpOnly) parts.push('HttpOnly');
  if (o.secure) parts.push('Secure');
  if (o.sameSite) parts.push(`SameSite=${o.sameSite[0].toUpperCase()}${o.sameSite.slice(1)}`);
  if (o.domain) parts.push(`Domain=${o.domain}`);
  return parts.join('; ');
}
