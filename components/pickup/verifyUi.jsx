'use client';

// Shared pickup-verification UI: 6-digit OTP boxes, live expiry countdown,
// and a camera QR scanner (native BarcodeDetector, no extra bundle).
// Used by the welfare Pickup Verification screen and the volunteer
// handover panel — both dark emerald/teal, rest of site stays light.

import { useEffect, useRef, useState } from 'react';
import { faCamera, faCircleExclamation, faXmark } from '@fortawesome/free-solid-svg-icons';
import { cn } from '@/utils/cn';
import Icon from '@/components/ui/Icon';
import Button from '@/components/ui/Button';
import { parseQrPayload, formatCountdown } from '@/lib/qrPayload';

export function OtpBoxes({ value, onChange, disabled, invalid, idPrefix = 'otp' }) {
  const refs = useRef([]);
  const digits = Array.from({ length: 6 }, (_, i) => value[i] || '');

  function setDigit(index, digit) {
    const next = digits.slice();
    next[index] = digit;
    onChange(next.join('').replace(/\D/g, '').slice(0, 6));
  }

  function handleChange(index, raw) {
    const clean = raw.replace(/\D/g, '');
    if (!clean) {
      setDigit(index, '');
      return;
    }
    if (clean.length > 1) {
      onChange(clean.slice(0, 6));
      refs.current[Math.min(clean.length, 5)]?.focus();
      return;
    }
    setDigit(index, clean);
    if (index < 5) refs.current[index + 1]?.focus();
  }

  function handleKeyDown(index, event) {
    if (event.key === 'Backspace' && !digits[index] && index > 0) {
      event.preventDefault();
      setDigit(index - 1, '');
      refs.current[index - 1]?.focus();
    }
    if (event.key === 'ArrowLeft' && index > 0) refs.current[index - 1]?.focus();
    if (event.key === 'ArrowRight' && index < 5) refs.current[index + 1]?.focus();
  }

  return (
    <div className="flex justify-between gap-2 sm:justify-start sm:gap-2.5" role="group" aria-label="6-digit pickup code">
      {digits.map((digit, index) => (
        <input
          key={index}
          id={`${idPrefix}-${index}`}
          ref={(el) => {
            refs.current[index] = el;
          }}
          value={digit}
          onChange={(e) => handleChange(index, e.target.value)}
          onKeyDown={(e) => handleKeyDown(index, e)}
          onPaste={(e) => {
            e.preventDefault();
            const clean = (e.clipboardData.getData('text') || '').replace(/\D/g, '').slice(0, 6);
            if (clean) {
              onChange(clean);
              refs.current[Math.min(clean.length, 5)]?.focus();
            }
          }}
          inputMode="numeric"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          aria-label={`Digit ${index + 1} of 6`}
          disabled={disabled}
          className={cn(
            'num h-14 w-full min-w-0 max-w-14 flex-1 rounded-2xl border-2 bg-white/10 text-center font-display text-2xl font-extrabold text-white caret-fresh outline-none backdrop-blur transition placeholder:text-white/25 focus:border-fresh focus:bg-white/15 focus:ring-4 focus:ring-fresh/20 disabled:opacity-50 sm:h-16 sm:text-[28px]',
            digit ? 'border-fresh/70' : 'border-white/20',
            invalid && 'border-danger/80'
          )}
          placeholder="•"
        />
      ))}
    </div>
  );
}

// Live ticking remaining-validity label for a code expiry timestamp.
export function ExpiryCountdown({ expiresAt, className }) {
  const [now, setNow] = useState(null);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  if (!expiresAt || now === null) return null;
  const remaining = new Date(expiresAt).getTime() - now;
  const expired = remaining <= 0;
  return (
    <span className={cn('num font-semibold', expired ? 'text-[#F2B8AE]' : 'text-emerald-50', className)} role="timer">
      {expired ? 'Code expired' : formatCountdown(remaining)}
    </span>
  );
}

const CAMERA_ERRORS = {
  NotAllowedError: 'Camera permission was denied. Allow camera access in your browser, or enter the 6-digit code instead.',
  NotFoundError: 'No camera was found on this device. Enter the 6-digit code instead.',
  NotReadableError: 'The camera is busy in another app. Close it and try again, or enter the 6-digit code.',
  OverconstrainedError: 'This camera cannot be used for scanning. Enter the 6-digit code instead.',
};

// Camera QR scanner. Calls onScan({ token } | { code }) once a valid
// FoodBridge payload is read. Distinct messages for permission denial,
// missing camera, unsupported browser, and unrecognized QR content.
export function QrScanner({ onScan, onClose }) {
  const videoRef = useRef(null);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(true);
  const doneRef = useRef(false);

  useEffect(() => {
    let stream = null;
    let raf = 0;
    let cancelled = false;

    async function start() {
      if (typeof window === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setError('Camera scanning is not supported in this browser. Scan the donor QR with your phone camera, or enter the 6-digit code.');
        setStarting(false);
        return;
      }
      if (!('BarcodeDetector' in window)) {
        setError('QR scanning is not supported in this browser. Scan the donor QR with your phone camera, or enter the 6-digit code.');
        setStarting(false);
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      } catch (err) {
        if (!cancelled) {
          setError(CAMERA_ERRORS[err?.name] || 'The camera could not be started. Enter the 6-digit code instead.');
          setStarting(false);
        }
        return;
      }
      if (cancelled) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play().catch(() => {});
      }
      setStarting(false);
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      let badReads = 0;
      const tick = async () => {
        if (cancelled || doneRef.current) return;
        try {
          if (video && video.readyState >= 2) {
            const codes = await detector.detect(video);
            for (const found of codes) {
              const parsed = parseQrPayload(found.rawValue);
              if (parsed) {
                doneRef.current = true;
                onScan(parsed);
                return;
              }
              badReads += 1;
              if (badReads === 3) {
                setError('That QR code is not a FoodBridge pickup code. Point the camera at the donor QR, or enter the 6-digit code.');
              }
            }
          }
        } catch {
          // Transient detect failures are normal between frames.
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }

    start();
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="overflow-hidden rounded-2xl border border-white/20 bg-black/40">
      <div className="relative aspect-[4/3] w-full bg-black">
        <video ref={videoRef} playsInline muted className="h-full w-full object-cover" aria-label="QR scanner camera preview" />
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden="true">
          <span className="h-44 w-44 rounded-3xl border-2 border-fresh/80 shadow-[0_0_0_999px_rgba(0,0,0,0.35)]" />
        </div>
        {starting && !error ? (
          <p className="absolute inset-x-0 bottom-3 text-center text-xs font-semibold text-white/85" role="status">
            Starting camera…
          </p>
        ) : null}
      </div>
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <p className="flex items-start gap-2 text-xs leading-relaxed text-white/80">
          <Icon icon={error ? faCircleExclamation : faCamera} className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span role={error ? 'alert' : 'status'}>{error || 'Point the camera at the donor QR code.'}</span>
        </p>
        <Button type="button" variant="outline" size="sm" className="min-h-10 shrink-0 !border-white/30 !text-white hover:!bg-white/10" onClick={onClose}>
          <Icon icon={faXmark} className="h-3.5 w-3.5" />
          Close scanner
        </Button>
      </div>
    </div>
  );
}
