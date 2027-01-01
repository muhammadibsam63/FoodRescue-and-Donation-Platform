# FOODBRIDGE Backend (Express)

**Rescue Food. Reduce Waste. Feed Hope.**

Standalone Node.js + Express + Mongoose backend for FOODBRIDGE. It serves the
exact same 78 API endpoints, business logic, models and response shapes as the
Next.js app's `app/api` routes — the route handlers, `lib/`, `models/` and
`services/` were moved here and run through a small Express adapter
(`src/app.js`) with `next/server` / `next/headers` shims (`src/shims/`), so
auth sessions, email verification, donations, volunteer delivery, welfare
organizations, admin, AI proxy and email behave identically.

## Structure

```
backend/
├── server.js            # long-running entry (npm start / npm run dev)
├── api/index.js         # Vercel serverless entry
├── vercel.json
├── package.json
├── .env.example         # variable names only
├── tests/smoke.mjs      # end-to-end smoke test (in-memory MongoDB)
└── src/
    ├── app.js           # Express app: CORS, CSRF origin guard, route adapter
    ├── context.js       # per-request cookie/header context
    ├── routes-manifest.js
    ├── routes/          # all 78 endpoint handlers (auth, donations, admin, ai, ...)
    ├── lib/             # auth, email verification, delivery, AI, storage, ...
    ├── models/          # Mongoose models (same collections)
    ├── services/        # AI / analytics / matching services
    └── shims/           # NextResponse / cookies() compatibility
```

## Run locally

```bash
cd backend
npm install
cp .env.example .env   # fill MONGODB_URI + AUTH_SECRET at minimum
npm run dev            # http://localhost:4000/api/health
npm test               # smoke test against an in-memory MongoDB
```

## Endpoints (base `/api`, 78 routes)

- `GET /health`
- Auth: register, verify-email, resend-verification, login, logout, me,
  forgot-password, reset-password, change-password
- Donations: list/create/detail, cancel, dispute, matches, requests
- Requests lifecycle (`/requests/:id/:action`), pickups + QR/OTP verify
- Donor / welfare / volunteer profiles, summaries, assignments, tasks, rewards
- Admin: summary, analytics, users, organizations review, donations moderate,
  deliveries, distributions, volunteers, abuse reports, activity, AI usage,
  platform config, settings, reconciliation, demo controls, health
- AI: chat, matching, insights, demand, describe, safety, fraud-signals,
  report, usage (OpenRouter/Gemini, honest not-configured state)
- Notifications, reviews, reports, contact, uploads, gamification

## Security notes

- Same `fb_session` cookie and HMAC session tokens as the Next.js app, so a
  session works on either backend when `AUTH_SECRET` matches. In production
  the cookie is upgraded to `SameSite=None; Secure` for the cross-site
  frontend, CORS is restricted to the FOODBRIDGE origins, and mutations with
  a foreign `Origin` header are rejected.
- Secrets live only in environment variables — never commit `.env`.
- Demo isolation is unchanged: `DEMO_MODE=true` connects only to
  `DEMO_MONGODB_URI` whose database name must contain `demo`.
