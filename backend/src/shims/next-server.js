// Minimal NextResponse shim so the exact route handlers run under Express.
export class NextResponse {
  constructor(body = null, init = {}) {
    this.body = body;
    this.status = init.status || 200;
    this.headers = new Map(Object.entries(init.headers || {}));
    this.cookies = { set: () => {} };
  }
  static json(data, init = {}) {
    const res = new NextResponse(JSON.stringify(data), init);
    if (!res.headers.has('Content-Type')) res.headers.set('Content-Type', 'application/json');
    return res;
  }
  static redirect(url, status = 307) {
    const res = new NextResponse(null, { status });
    res.headers.set('Location', String(url));
    return res;
  }
}
export class NextRequest extends Request {}
// Next after(): run work after the response. Under Express the response is
// already being sent by the adapter, so schedule it on the next tick.
export function after(fn) {
  setImmediate(() => { Promise.resolve().then(fn).catch((e) => console.error('[after]', e?.message)); });
}
