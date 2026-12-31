// Every request gets a timeout so no button can spin forever on a hung
// connection or a cold serverless instance that never answers. Default
// 30s; callers pass timeoutMs to tighten it (login: 15s) or loosen it
// (AI calls: 60s, they legitimately take longer). timeoutMs: 0 disables.
export async function apiFetch(url, { method = 'GET', body, headers, timeoutMs = 30000, signal, ...rest } = {}) {
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  const controller = new AbortController();
  let timedOut = false;
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason);
    else signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
  }
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}), ...(headers || {}) },
      body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
      signal: controller.signal,
      ...rest,
    });
  } catch (cause) {
    if (timedOut) {
      const err = new Error('This is taking too long. Check your connection and try again.');
      err.status = 0;
      err.code = 'TIMEOUT';
      throw err;
    }
    if (cause?.name === 'AbortError') {
      const err = new Error('Request cancelled. Please try again.');
      err.status = 0;
      err.code = 'ABORTED';
      throw err;
    }
    const err = new Error('Network error. Check your connection and try again.');
    err.status = 0;
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'Something went wrong. Please try again.');
    err.status = res.status;
    err.fields = data.fields || null;
    err.code = data.code || null;
    err.data = data;
    throw err;
  }
  return data;
}

export async function downloadFile(url, fallbackName = 'download') {
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Could not download the file.');
  }
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="?([^"]+)"?/);
  const name = match?.[1] || fallbackName;
  const link = document.createElement('a');
  const objectUrl = URL.createObjectURL(blob);
  link.href = objectUrl;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 2000);
}
