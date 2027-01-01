import * as r0 from './routes/admin/abuse-reports/[id]/route.js';
import * as r1 from './routes/admin/abuse-reports/route.js';
import * as r2 from './routes/admin/activity/route.js';
import * as r3 from './routes/admin/ai-usage/route.js';
import * as r4 from './routes/admin/analytics/route.js';
import * as r5 from './routes/admin/deliveries/route.js';
import * as r6 from './routes/admin/demo/route.js';
import * as r7 from './routes/admin/distributions/route.js';
import * as r8 from './routes/admin/donations/[id]/moderate/route.js';
import * as r9 from './routes/admin/donations/[id]/route.js';
import * as r10 from './routes/admin/donations/route.js';
import * as r11 from './routes/admin/health/route.js';
import * as r12 from './routes/admin/organizations/[id]/review/route.js';
import * as r13 from './routes/admin/organizations/route.js';
import * as r14 from './routes/admin/platform-config/route.js';
import * as r15 from './routes/admin/profile/route.js';
import * as r16 from './routes/admin/reconciliation/repair/route.js';
import * as r17 from './routes/admin/reconciliation/route.js';
import * as r18 from './routes/admin/reports/route.js';
import * as r19 from './routes/admin/settings/route.js';
import * as r20 from './routes/admin/summary/route.js';
import * as r21 from './routes/admin/users/[id]/suspend/route.js';
import * as r22 from './routes/admin/users/route.js';
import * as r23 from './routes/admin/volunteers/route.js';
import * as r24 from './routes/ai/chat/route.js';
import * as r25 from './routes/ai/demand/route.js';
import * as r26 from './routes/ai/describe/route.js';
import * as r27 from './routes/ai/fraud-signals/route.js';
import * as r28 from './routes/ai/insights/route.js';
import * as r29 from './routes/ai/matching/route.js';
import * as r30 from './routes/ai/report/route.js';
import * as r31 from './routes/ai/safety/route.js';
import * as r32 from './routes/ai/usage/route.js';
import * as r33 from './routes/auth/change-password/route.js';
import * as r34 from './routes/auth/forgot-password/route.js';
import * as r35 from './routes/auth/login/route.js';
import * as r36 from './routes/auth/logout/route.js';
import * as r37 from './routes/auth/me/route.js';
import * as r38 from './routes/auth/register/route.js';
import * as r39 from './routes/auth/resend-verification/route.js';
import * as r40 from './routes/auth/reset-password/route.js';
import * as r41 from './routes/auth/verify-email/route.js';
import * as r42 from './routes/contact/route.js';
import * as r43 from './routes/dashboard/badges/route.js';
import * as r44 from './routes/donations/[id]/cancel/route.js';
import * as r45 from './routes/donations/[id]/dispute/route.js';
import * as r46 from './routes/donations/[id]/matches/route.js';
import * as r47 from './routes/donations/[id]/requests/route.js';
import * as r48 from './routes/donations/[id]/route.js';
import * as r49 from './routes/donations/route.js';
import * as r50 from './routes/donor/donations/route.js';
import * as r51 from './routes/donor/profile/route.js';
import * as r52 from './routes/donor/summary/route.js';
import * as r53 from './routes/gamification/certificate/route.js';
import * as r54 from './routes/gamification/leaderboard/route.js';
import * as r55 from './routes/gamification/me/route.js';
import * as r56 from './routes/health/route.js';
import * as r57 from './routes/notifications/[id]/read/route.js';
import * as r58 from './routes/notifications/preferences/route.js';
import * as r59 from './routes/notifications/read-all/route.js';
import * as r60 from './routes/notifications/route.js';
import * as r61 from './routes/pickups/route.js';
import * as r62 from './routes/pickups/verify/route.js';
import * as r63 from './routes/reports/route.js';
import * as r64 from './routes/requests/[id]/[action]/route.js';
import * as r65 from './routes/requests/[id]/route.js';
import * as r66 from './routes/requests/route.js';
import * as r67 from './routes/reviews/route.js';
import * as r68 from './routes/uploads/route.js';
import * as r69 from './routes/volunteer/profile/route.js';
import * as r70 from './routes/volunteer/rewards/route.js';
import * as r71 from './routes/volunteer/tasks/route.js';
import * as r72 from './routes/welfare/assignments/route.js';
import * as r73 from './routes/welfare/distributions/route.js';
import * as r74 from './routes/welfare/profile/route.js';
import * as r75 from './routes/welfare/recommendations/route.js';
import * as r76 from './routes/welfare/summary/route.js';
import * as r77 from './routes/welfare/volunteers/route.js';
export const ROUTES=[
  {path:'/api/admin/abuse-reports/:id', handlers:r0},
  {path:'/api/admin/abuse-reports', handlers:r1},
  {path:'/api/admin/activity', handlers:r2},
  {path:'/api/admin/ai-usage', handlers:r3},
  {path:'/api/admin/analytics', handlers:r4},
  {path:'/api/admin/deliveries', handlers:r5},
  {path:'/api/admin/demo', handlers:r6},
  {path:'/api/admin/distributions', handlers:r7},
  {path:'/api/admin/donations/:id/moderate', handlers:r8},
  {path:'/api/admin/donations/:id', handlers:r9},
  {path:'/api/admin/donations', handlers:r10},
  {path:'/api/admin/health', handlers:r11},
  {path:'/api/admin/organizations/:id/review', handlers:r12},
  {path:'/api/admin/organizations', handlers:r13},
  {path:'/api/admin/platform-config', handlers:r14},
  {path:'/api/admin/profile', handlers:r15},
  {path:'/api/admin/reconciliation/repair', handlers:r16},
  {path:'/api/admin/reconciliation', handlers:r17},
  {path:'/api/admin/reports', handlers:r18},
  {path:'/api/admin/settings', handlers:r19},
  {path:'/api/admin/summary', handlers:r20},
  {path:'/api/admin/users/:id/suspend', handlers:r21},
  {path:'/api/admin/users', handlers:r22},
  {path:'/api/admin/volunteers', handlers:r23},
  {path:'/api/ai/chat', handlers:r24},
  {path:'/api/ai/demand', handlers:r25},
  {path:'/api/ai/describe', handlers:r26},
  {path:'/api/ai/fraud-signals', handlers:r27},
  {path:'/api/ai/insights', handlers:r28},
  {path:'/api/ai/matching', handlers:r29},
  {path:'/api/ai/report', handlers:r30},
  {path:'/api/ai/safety', handlers:r31},
  {path:'/api/ai/usage', handlers:r32},
  {path:'/api/auth/change-password', handlers:r33},
  {path:'/api/auth/forgot-password', handlers:r34},
  {path:'/api/auth/login', handlers:r35},
  {path:'/api/auth/logout', handlers:r36},
  {path:'/api/auth/me', handlers:r37},
  {path:'/api/auth/register', handlers:r38},
  {path:'/api/auth/resend-verification', handlers:r39},
  {path:'/api/auth/reset-password', handlers:r40},
  {path:'/api/auth/verify-email', handlers:r41},
  {path:'/api/contact', handlers:r42},
  {path:'/api/dashboard/badges', handlers:r43},
  {path:'/api/donations/:id/cancel', handlers:r44},
  {path:'/api/donations/:id/dispute', handlers:r45},
  {path:'/api/donations/:id/matches', handlers:r46},
  {path:'/api/donations/:id/requests', handlers:r47},
  {path:'/api/donations/:id', handlers:r48},
  {path:'/api/donations', handlers:r49},
  {path:'/api/donor/donations', handlers:r50},
  {path:'/api/donor/profile', handlers:r51},
  {path:'/api/donor/summary', handlers:r52},
  {path:'/api/gamification/certificate', handlers:r53},
  {path:'/api/gamification/leaderboard', handlers:r54},
  {path:'/api/gamification/me', handlers:r55},
  {path:'/api/health', handlers:r56},
  {path:'/api/notifications/:id/read', handlers:r57},
  {path:'/api/notifications/preferences', handlers:r58},
  {path:'/api/notifications/read-all', handlers:r59},
  {path:'/api/notifications', handlers:r60},
  {path:'/api/pickups', handlers:r61},
  {path:'/api/pickups/verify', handlers:r62},
  {path:'/api/reports', handlers:r63},
  {path:'/api/requests/:id/:action', handlers:r64},
  {path:'/api/requests/:id', handlers:r65},
  {path:'/api/requests', handlers:r66},
  {path:'/api/reviews', handlers:r67},
  {path:'/api/uploads', handlers:r68},
  {path:'/api/volunteer/profile', handlers:r69},
  {path:'/api/volunteer/rewards', handlers:r70},
  {path:'/api/volunteer/tasks', handlers:r71},
  {path:'/api/welfare/assignments', handlers:r72},
  {path:'/api/welfare/distributions', handlers:r73},
  {path:'/api/welfare/profile', handlers:r74},
  {path:'/api/welfare/recommendations', handlers:r75},
  {path:'/api/welfare/summary', handlers:r76},
  {path:'/api/welfare/volunteers', handlers:r77},
];
