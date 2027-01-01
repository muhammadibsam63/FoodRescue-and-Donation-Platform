// Parse a scanned QR payload into a pickup verification token or 6-digit
// code. Donor QR codes encode a verify URL with ?token=…; a bare token or a
// bare 6-digit code is also accepted. Anything else returns null so the UI
// can show a scan-failure message instead of guessing.
export function parseQrPayload(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  if (/^\d{6}$/.test(text)) return { code: text };
  try {
    const url = new URL(text);
    const token = url.searchParams.get('token');
    if (token) return { token };
  } catch {
    // Not a URL — fall through to bare-token handling.
  }
  // Bare token: URL-safe, reasonably long, no spaces.
  if (/^[A-Za-z0-9._~-]{16,}$/.test(text)) return { token: text };
  return null;
}

export function formatCountdown(ms) {
  if (!Number.isFinite(ms)) return '';
  if (ms <= 0) return 'Expired';
  const totalSeconds = Math.floor(ms / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) return `${days}d ${hours}h left`;
  if (hours > 0) return `${hours}h ${minutes}m left`;
  if (minutes > 0) return `${minutes}m ${seconds}s left`;
  return `${seconds}s left`;
}
