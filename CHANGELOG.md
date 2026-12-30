# Changelog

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
