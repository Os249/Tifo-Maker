/**
 * /admin: the owner's dashboard. This file only puts the pieces together.
 *
 *   admin/shell.ts       the page itself: sign-in form, menu, empty frame
 *   admin/css.ts         how it looks
 *   admin/unlock.ts      the sign-in script, the only one a stranger is given
 *   admin/client/        the dashboard's script, a file per screen
 *     core.ts            signing in, talking to the server, loading (loadAll, loadPeriod)
 *     ui.ts              the parts screens are made of: stat, chart, barList, tableCard
 *     nav.ts             TABS (one line per screen), the menu, the page head, Copy for Claude
 *     today.ts days.ts visitors.ts funnel.ts ai.ts pro.ts orders.ts members.ts
 *     prices.ts events.ts review.ts feedback.ts email.ts security.ts
 *     start.ts           the listeners, and init()
 *   dayStats.ts          the figures of each day (METRICS), dayRoutes.ts their endpoints
 *
 * docs/admin.md says what every endpoint answers and how to add a figure or a
 * screen.
 *
 * The client files are one script when served, so they share their names: no
 * two may declare the same function. They are plain browser JavaScript inside
 * a template literal, which means no backtick and no dollar-brace, and a
 * backslash is written twice. test/days.test.mts parses the result.
 *
 * Both this page's address and nothing else is public. /admin.js is served
 * only to a signed-in admin (routes.ts), every endpoint checks for itself, and
 * the page allows no inline script (CSP script-src 'self').
 */
import { CORE } from './admin/client/core';
import { UI } from './admin/client/ui';
import { NAV } from './admin/client/nav';
import { TODAY } from './admin/client/today';
import { DAYS_VIEW } from './admin/client/days';
import { VISITORS } from './admin/client/visitors';
import { FUNNEL } from './admin/client/funnel';
import { AI } from './admin/client/ai';
import { PRO } from './admin/client/pro';
import { ORDERS } from './admin/client/orders';
import { PRICES } from './admin/client/prices';
import { MEMBERS } from './admin/client/members';
import { EVENTS } from './admin/client/events';
import { REVIEW } from './admin/client/review';
import { FEEDBACK } from './admin/client/feedback';
import { EMAIL } from './admin/client/email';
import { SECURITY } from './admin/client/security';
import { START } from './admin/client/start';

export { adminHtml } from './admin/shell';
export { ADMIN_UNLOCK_JS } from './admin/unlock';

/** Functions are hoisted across the files; START runs last, when every `var` has its value. */
export const ADMIN_JS = [
  CORE, UI, NAV, TODAY, DAYS_VIEW, VISITORS, FUNNEL, AI, PRO, ORDERS, PRICES, MEMBERS,
  EVENTS, REVIEW, FEEDBACK, EMAIL, SECURITY, START,
].join('\n');
