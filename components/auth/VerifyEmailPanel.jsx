'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  faArrowRight,
  faCircleCheck,
  faCircleNotch,
  faEnvelope,
  faEnvelopeCircleCheck,
  faPaperPlane,
  faShieldHalved,
} from '@fortawesome/free-solid-svg-icons';
import { apiFetch } from '@/utils/api';
import Button from '@/components/ui/Button';
import Icon from '@/components/ui/Icon';
import { OtpBoxes } from '@/components/pickup/verifyUi';
import { AuthCard, ErrorBanner, StatusMedallion, TextField, useAuthEntrance } from './authUi';

export default function VerifyEmailPanel({ token = '', initialEmail = '' }) {
  const router = useRouter();
  const rootRef = useRef(null);
  const started = useRef(false);
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState('');
  const [status, setStatus] = useState(token ? 'loading' : 'form');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [notice, setNotice] = useState('');

  useAuthEntrance(rootRef, [status]);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const timer = setInterval(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  useEffect(() => {
    if (started.current || !token) return;
    started.current = true;
    (async () => {
      try {
        const data = await apiFetch('/api/auth/verify-email', { method: 'POST', body: { token } });
        setMessage(data.message || 'Your email is verified.');
        setStatus('success');
        setTimeout(() => router.replace(data.redirectTo || '/login'), 900);
      } catch (err) {
        setError(err.message || 'This verification link is invalid or has expired. Enter the 6-digit code instead.');
        setStatus('form');
      }
    })();
  }, [token, router]);

  async function onVerify(event) {
    event.preventDefault();
    if (busy) return;
    if (!email.trim()) {
      setError('Enter the email address you registered with.');
      return;
    }
    if (code.length !== 6) {
      setError('Enter the full 6-digit code from your email.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const data = await apiFetch('/api/auth/verify-email', {
        method: 'POST',
        body: { email: email.trim(), code },
      });
      setMessage(data.message || 'Your email is verified.');
      setStatus('success');
      setTimeout(() => router.replace(data.redirectTo || '/login'), 900);
    } catch (err) {
      setError(err.message);
      if (err.code === 'invalid_code' || err.code === 'expired_code' || err.code === 'locked') {
        setCode('');
      }
    } finally {
      setBusy(false);
    }
  }

  async function onResend() {
    if (resending || cooldown > 0) return;
    if (!email.trim()) {
      setError('Enter your registered email first, then resend the code.');
      return;
    }
    setResending(true);
    setError('');
    setNotice('');
    try {
      const data = await apiFetch('/api/auth/resend-verification', {
        method: 'POST',
        body: { email: email.trim() },
      });
      setNotice(
        data.emailConfigured === false
          ? 'Email sending is not configured on this server yet. Please try again shortly or contact support.'
          : 'A new 6-digit code is on its way. Check your inbox and spam folder.'
      );
      setCooldown(data.cooldownSeconds || 60);
    } catch (err) {
      setError(err.message);
    } finally {
      setResending(false);
    }
  }

  return (
    <div ref={rootRef}>
      <AuthCard className="p-6 sm:p-8">
        {status === 'loading' ? (
          <div className="flex flex-col items-center py-8 text-center" role="status" aria-live="polite">
            <StatusMedallion icon={faCircleNotch} spin />
            <h1 className="mt-5 font-display text-[26px] font-extrabold leading-tight text-ink">
              Verifying your email…
            </h1>
            <p className="mt-2 text-sm text-muted">This takes a moment. Please keep this page open.</p>
          </div>
        ) : status === 'success' ? (
          <div data-auth-animate>
            <StatusMedallion icon={faCircleCheck} />
            <h1 className="mt-5 font-display text-[26px] font-extrabold leading-tight text-ink">Email verified</h1>
            <p className="mt-2 text-sm leading-relaxed text-muted">{message} Taking you to your dashboard…</p>
            <Button href="/login" className="mt-6 h-12 w-full rounded-2xl" size="lg">
              Continue
              <Icon icon={faArrowRight} className="h-4 w-4" />
            </Button>
          </div>
        ) : (
          <div data-auth-animate>
            <StatusMedallion icon={faEnvelopeCircleCheck} />
            <h1 className="mt-5 font-display text-[26px] font-extrabold leading-tight text-ink">
              Verify your email
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              We sent a 6-digit code to your email. Enter it below to activate your account — you can
              sign in after verification. The code expires in 10 minutes.
            </p>

            <form onSubmit={onVerify} noValidate className="mt-6 space-y-5">
              <ErrorBanner message={error} />
              {notice ? (
                <div className="rounded-2xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm font-medium text-softemerald" role="status">
                  {notice}
                </div>
              ) : null}
              <TextField
                id="verify-email-address"
                label="Account email"
                type="email"
                autoComplete="email"
                placeholder="Enter your registered email address"
                icon={faEnvelope}
                disabled={busy}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
              <div className="rounded-3xl bg-gradient-to-br from-[#063D2B] via-[#075C42] to-[#0B7A55] p-5 shadow-soft">
                <p className="mb-4 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-emerald-100/80">
                  <Icon icon={faShieldHalved} className="h-3.5 w-3.5" />
                  6-digit verification code
                </p>
                <OtpBoxes value={code} onChange={setCode} disabled={busy} invalid={Boolean(error)} idPrefix="email-code" />
                <p className="mt-4 text-[13px] leading-relaxed text-emerald-50/80">
                  Check your inbox and spam folder. Never share this code with anyone.
                </p>
              </div>
              <Button
                type="submit"
                loading={busy}
                disabled={busy || code.length !== 6}
                aria-busy={busy}
                className="h-12 w-full rounded-2xl"
                size="lg"
              >
                {!busy ? <Icon icon={faCircleCheck} className="h-4 w-4" /> : null}
                {busy ? 'Verifying…' : 'Verify email'}
              </Button>
            </form>

            <div className="mt-5 flex flex-col items-center gap-3 text-center">
              <button
                type="button"
                onClick={onResend}
                disabled={resending || cooldown > 0}
                className="inline-flex min-h-10 items-center gap-2 rounded-full px-4 text-sm font-bold text-emerald transition hover:bg-mint disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Icon icon={resending ? faCircleNotch : faPaperPlane} className={`h-4 w-4 ${resending ? 'animate-spin' : ''}`} />
                {resending ? 'Sending…' : cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend code'}
              </button>
              <p className="text-[13px] text-muted">
                Already verified?{' '}
                <Link href="/login" className="link font-semibold">
                  Sign in
                </Link>
              </p>
            </div>
          </div>
        )}
      </AuthCard>
    </div>
  );
}
