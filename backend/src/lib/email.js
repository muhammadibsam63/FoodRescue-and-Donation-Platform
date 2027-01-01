// Email delivery. Brevo HTTP API first (BREVO_API_KEY), Resend fallback
// (RESEND_API_KEY). Secrets stay server-side in hosting env only.

export function appUrl(path = '') {
  const base = (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/$/, '');
  return `${base}${path}`;
}

export function devLinksAllowed() {
  return process.env.NODE_ENV !== 'production'; // dev links are NEVER exposed in production
}

export function isEmailConfigured() {
  return Boolean(process.env.BREVO_API_KEY || process.env.RESEND_API_KEY);
}

export function emailProvider() {
  if (process.env.BREVO_API_KEY) return 'brevo';
  if (process.env.RESEND_API_KEY) return 'resend';
  return null;
}

function parseFrom() {
  const raw = process.env.EMAIL_FROM || 'FoodBridge <muhammadibsam63@gmail.com>';
  const match = raw.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  if (match) return { name: match[1] || 'FoodBridge', email: match[2].trim() };
  return { name: 'FoodBridge', email: raw.trim() };
}

function wrap(title, body) {
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#F7FAF8;font-family:Arial,Helvetica,sans-serif;color:#1E2B24">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #E5ECE7;border-radius:14px;padding:32px">
      <div style="font-size:13px;font-weight:700;letter-spacing:.14em;color:#075B39;text-transform:uppercase">FoodBridge</div>
      <h1 style="font-size:22px;margin:16px 0 12px;color:#1E2B24">${title}</h1>
      <div style="font-size:15px;line-height:1.6;color:#66746C">${body}</div>
      <p style="margin-top:28px;font-size:12px;color:#66746C">Rescue Food. Reduce Waste. Feed Hope.</p>
    </div></body></html>`;
}

function button(url, label) {
  return `<p style="margin:24px 0"><a href="${url}" style="display:inline-block;background:#138A52;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:600">${label}</a></p>
  <p style="font-size:13px;color:#66746C;word-break:break-all">Or open this link: ${url}</p>`;
}

export async function sendEmail({ to, subject, html, text }) {
  const from = parseFrom();
  if (process.env.BREVO_API_KEY) {
    try {
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': process.env.BREVO_API_KEY,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          sender: from,
          to: [{ email: to }],
          subject,
          htmlContent: html,
          textContent: text,
        }),
        signal: AbortSignal.timeout(15000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        console.error('[email] Brevo error:', res.status, data?.code || data?.message || '');
        return { delivered: false, provider: 'brevo', status: res.status, reason: 'provider_error' };
      }
      return { delivered: true, provider: 'brevo', status: res.status, messageId: data?.messageId || null };
    } catch (error) {
      console.error('[email] Brevo network error:', error.message);
      return { delivered: false, provider: 'brevo', reason: 'network_error' };
    }
  }
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    console.info(`[email:not-configured] "${subject}" was not sent (BREVO_API_KEY / RESEND_API_KEY missing).`);
    return { delivered: false, provider: null, reason: 'not_configured' };
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: `${from.name} <${from.email}>`,
        to: [to],
        subject,
        html,
        text,
      }),
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error('[email] Resend error:', res.status, data?.name || data?.message || '');
      return { delivered: false, provider: 'resend', status: res.status, reason: 'provider_error' };
    }
    return { delivered: true, provider: 'resend', status: res.status, messageId: data?.id || null };
  } catch (error) {
    console.error('[email] Network error:', error.message);
    return { delivered: false, provider: 'resend', reason: 'network_error' };
  }
}

export function verificationCodeEmail(name, code) {
  const html = wrap(
    `Verify your email, ${name}`,
    `<p>Welcome to FoodBridge. Enter this 6-digit code to verify your email and activate your account:</p>
     <p style="margin:24px 0;text-align:center"><span style="display:inline-block;background:#E8F7EF;border:1px solid #BFE6D2;border-radius:14px;padding:16px 28px;font-size:32px;font-weight:800;letter-spacing:.35em;color:#075C42">${code}</span></p>
     <p>This code expires in 10 minutes and can be used once. If you did not create this account, ignore this email.</p>`
  );
  return {
    subject: `${code} is your FoodBridge verification code`,
    html,
    text: `Your FoodBridge verification code is ${code}. It expires in 10 minutes.`,
  };
}

export function verificationEmail(name, url) {
  const html = wrap(
    `Verify your email, ${name}`,
    `<p>Thanks for joining FoodBridge. Confirm your email address so we can keep your account secure.</p>${button(url, 'Verify email')}
     <p>This link expires in 24 hours. If you did not create this account, ignore this email.</p>`
  );
  return { subject: 'Verify your FoodBridge email', html, text: `Verify your FoodBridge email: ${url}` };
}

export function resetEmail(name, url) {
  const html = wrap(
    `Reset your password, ${name}`,
    `<p>We received a request to reset your FoodBridge password.</p>${button(url, 'Choose a new password')}
     <p>This link expires in 30 minutes and can be used once. If you did not ask for this, ignore this email.</p>`
  );
  return { subject: 'Reset your FoodBridge password', html, text: `Reset your FoodBridge password: ${url}` };
}
