# Changelog

## 2.5.0 — 2026-12-31 (login/demo speed fix)
- Demo one-tap login is now a fast path: the public demo accounts are
  env-synced, so an exact timing-safe env match (`lib/demoLogin.js`)
  skips the bcryptjs cost-12 compare; status/email-verification checks
  still run, repeat warm logins reuse a 60s in-process demo-user cache,
  and non-demo logins keep full bcrypt. Login bookkeeping
  (`lastLoginAt`, audit log, failed-login audit) moved to `after()` so
  the response returns as soon as the session cookie is set.
- "Login only works after reload" fixed: the login page no longer
  prefetches dashboards before auth (the prefetched redirect/RSC could
  be replayed from the router cache after login) and post-login /
  post-logout navigation is a hard `window.location` navigation that
  bypasses the router cache; dashboard `loading.jsx` skeletons show
  immediately. The background session check no longer blocks or
  relabels the sign-in button, and the 120ms artificial demo fill
  delay is gone.
- Cold starts: demo bootstrap (env sync / demo seed) runs in the
  background instead of blocking the first request of every instance —
  only demo-account logins and `/api/health` await it; the synced check
  is a single query (fingerprint now stamped after profiles exist).
  Mongoose pool tuned for serverless (max 5 / min 1, 5s server
  selection, 30s socket timeout, IPv4).
- `getCurrentUser` memoized per token for 20s (suspension/password
  changes can lag up to 20s on a warm instance; logout evicts).
  Badges API: all counts in one parallel round-trip, private 15s
  HTTP cache, shell polling 60s and paused when the tab is hidden;
  platform settings memoized 60s.
- No request can spin forever: `apiFetch` timeouts (login 15s, default
  30s, AI 60s), upload XHR 60s, `useFetch` 30s — all surface a clear
  "taking too long, try again" error.
- Service worker v3: volunteer routes and Next RSC payloads are
  explicitly network-only; HTML/API/auth were already never cached.
- Keep-warm: Vercel Hobby cron is daily-only, so no `vercel.json`
  cron; `.github/workflows/keep-warm.yml` pings production + demo
  `/api/health`, `/login`, `/api/auth/me` every 5 minutes (default
  branch only, GitHub may delay runs). See DEPLOYMENT.md.

## 2.4.0 — 2026-12-30 (email verification codes)
- New donor/welfare/volunteer registrations must verify a 6-digit email
  code (crypto-random, HMAC-hashed at rest, 10-minute expiry, 5-attempt
  lockout, 60-second resend cooldown, single-use atomic claim) before
  login; register no longer creates a session, login returns
  `EMAIL_NOT_VERIFIED` with a verify-screen link, and verifying
  auto-signs-in. Duplicate unverified registration resumes with a fresh
  code instead of dead-ending.
- Legacy/demo/seeded accounts are grandfathered
  (`emailVerificationRequired` only on new registrations); welfare and
  volunteer admin-approval flows are preserved on top of email
  verification.
- Email sending: Brevo HTTP API (`BREVO_API_KEY`, sender
  `EMAIL_FROM=FoodBridge <muhammadibsam63@gmail.com>`) with Resend
  fallback; premium OTP verify screen with resend countdown.
- Brevo sending configured in both Vercel projects (production + demo);
  redeployed so `BREVO_API_KEY` / `EMAIL_FROM` apply.

## 2.3.0 — 2026-12-30 (pickup verification upgrade)
- Camera QR scanner (native BarcodeDetector, no new dependency) on welfare
  Pickup Verification and volunteer handover, with distinct camera
  permission / no-camera / unsupported-browser / unrecognized-QR messages;
  manual 6-digit OTP entry (auto-focus, backspace, paste) remains.
- Welfare verification: donation search, selected donation/donor/
  organization/status details, live code-expiry countdown, GSAP entrance
  and error shake. Volunteer verify is now the same dark emerald OTP panel
  with inline error/success. Donor code panel shows full expiry date with
  a live ticking countdown.
- Verify API returns distinct machine-readable error codes:
  `invalid_code`, `expired_code`, `used_code`, `wrong_organization`,
  `unauthorized_volunteer`, `wrong_donation`, `cancelled`,
  `invalid_status`, `invalid_qr`, `locked`,
  `volunteer_delivery_selected`. Atomic single-use claim, lockout and
  collection-method gate unchanged.
- Status labels: `picked_up` now reads "Pickup verified", used codes read
  "Code used".

## 2.2.0 — 2026-12-30 (collection method correction)
- New `collectionMethod` on donation requests: `volunteer_delivery`
  (default; legacy requests without a value read as volunteer delivery)
  or `organization_direct`, chosen in the welfare request form and
  changeable by donor/organization before the donation is marked ready
  (locked after ready or once a volunteer claims; admin excepted), with
  audit fields, activity log and other-party notification.
- Welfare pickup verification is now gated by method: for volunteer
  delivery it returns 409 ("Volunteer delivery selected — the assigned
  volunteer verifies the code at pickup") without consuming the code,
  counting attempts, closing the task or changing statuses. Direct
  collection keeps the existing welfare verify flow.
- Mark ready respects the method: volunteer delivery publishes exactly
  one delivery task (code unassigned until claim); direct collection
  creates no task and closes any unclaimed task with an explicit
  method-change audit note. Response includes `collectionMethod` and
  `deliveryTaskId` (null for direct).
- Self-heal/closure classification respects the method: picked_up/
  completed is only an organization self-pickup for direct collection;
  for volunteer delivery it closes as donation_closed with "Closed
  without volunteer completion (legacy)". Legacy self-pickup closures
  with no explicit method show "Classification recorded by system before
  collection method was introduced." in volunteer history; no legacy
  donation/request status was rewritten.
- UI: method selector in request form, method badges + change controls
  on donor incoming requests/pickup status and welfare accepted/pickup
  management, volunteer-task status and explanation instead of a Verify
  button for volunteer delivery (white + green, basic English).

## 2.1.0 — 2026-12-30 (delivery marketplace + image upload)
- Image upload works on serverless: Cloudinary when configured, otherwise
  Vercel Blob (stores foodbridge-images / foodbridge-demo-images connected).
  Multi-photo (max 4) with progress, retry, remove; magic-byte validation.
  Cloudinary vars still missing: CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY,
  CLOUDINARY_API_SECRET — set them and uploads switch automatically.
- Handover confirmation records received quantity, condition and notes.
- Admin pickup detail shows verification attempts/lockout and delivery stage.
- Delivery task auto-created when donor marks ready; approved volunteers
  browse Available tasks and claim atomically (one winner, concurrent-safe),
  reject/release returns task to the pool, issue reports notify
  organization + donor + admins.
- Full delivery stages: accepted -> on the way -> arrived at pickup ->
  pickup code verified -> collected -> delivering -> arrived at drop-off ->
  delivered (awaiting confirmation) -> organization confirms handover ->
  completed. Collected is gated on pickup verification.
- Volunteer task map: pickup + drop-off markers, OSRM road route with
  labelled distance/duration estimate (straight-line fallback), navigation
  links, consent-only own-location marker (never saved/faked).
- Admin Delivery Monitoring (/admin/deliveries): counts, filters, open
  issues resolve, cancel. Donor pickup view shows delivery status/volunteer.
- Delivery notifications for every stage; task deadline/instructions/
  estimates; contact + exact coords only for assigned parties.
- Known limit: request acceptance remains exclusive to one organization
  (serving limits enforced, no overbooking); partial multi-organization
  allocation is not enabled.

## 2.0.0 — 2026-12-24
- Obsidian/Ivory/Champagne-Gold redesign across public, auth and all four
  dashboards; Manrope + Inter; landing hero; `/transparency` page.
- Lifecycle: `disputed` state, `statusHistory` audit trail, dispute
  raise/resolve UI.
- Pickup security: HMAC hash at rest, encrypted donor display copy,
  attempt lockout, legacy plaintext dual-verify + migration.
- Food safety: allergens/packaging/prepared/handling/quality fields
  end-to-end with safety panel and expiry chip.
- Notifications: categories, preferences API + UI (account always on),
  grouping, dedupe, expiry reminders.
- Abuse reporting: report model/APIs, admin queue with
  review/resolve/dismiss; report buttons on donation pages.
- Admin operations: health, AI usage and platform-config panels.
- Analytics filters/CSV, documented meals-estimate formula.
- Gamification: points, badges, leaderboard, certificate UI.
- AI: mode-labelled basic fallback, usage logging, demand/matching/
  fraud-signals/report endpoints; premium privacy-aware maps.
- PWA icons/splashes regenerated in the 2.0 palette at prebuild.
- Fixes: request-rollback data loss, CSRF unparsable Origin,
  `distributedCount` dropped, unknown analytics sort 400, donation-form
  safety payload mismatch, notification-prefs wiring, shapes safety
  fields.
- Docs: AUDIT_REPORT, IMPLEMENTATION_PLAN, FEATURE_STATUS, CHANGELOG;
  refreshed README/ARCHITECTURE/API/DATABASE/SECURITY/DEPLOYMENT/TESTING.

## 1.x — 2026-12-22/23
- Initial live platform, four-role dashboards, volunteer role, partial
  distribution, reviews/rewards, reconciliation, PWA/APK, isolated demo
  deployment, homepage speed fix (stats cache, sweep throttle).

## 2.0.1 — 2026-12-25 (theme direction)
- Owner rejected the obsidian/gold dark UI after seeing it live; restyled
  to the classic white + green palette (deep forest #075C42, emerald
  #12865A, fresh #20A66A, mint #E8F7EF, warm white #FAFCF9) across
  public, auth and all four dashboards via design-token remap plus a
  hardcoded-hex sweep. All 2.0 features/layouts retained. Hero bottom
  card no longer clipped by the floating food image. PWA icons/manifest
  back to green/white.
