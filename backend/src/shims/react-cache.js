// React cache() is per-request memoization in Next; identity is safe here
// (the session-user cache in lib/auth.js still applies).
export function cache(fn) { return fn; }
export default { cache };
