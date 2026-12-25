/**
 * One day at a time: the figures behind /admin's calendar and day view.
 *
 *   GET /api/admin/days?from=YYYY-MM-DD&to=YYYY-MM-DD   a row per day
 *   GET /api/admin/day?day=YYYY-MM-DD                   one day in full
 *
 * A day is a day in Riyadh, midnight to midnight. There is one exception:
 * how many DIFFERENT visitors (or bots) came is counted from 03:00 to 03:00,
 * because the key that tells one visitor from another is made new at 00:00 UTC
 * and thrown away two days later (trafficRepo.ts). METRICS says so, and so
 * does every screen that shows one.
 *
 * The rule this file keeps: a figure nobody recorded is null, never 0.
 *   null  the day is before that figure was first kept, or it cannot be read
 *   0     it was being kept, and nothing happened
 * Each source says when it began (SourceId), each day says whether it is whole
 * (`partial`), and stretches when the site recorded nothing are listed (`gaps`).
 *
 * Adding a figure: a line in METRICS, and a column in one of SOURCES (or a new
 * one). The calendar, the day view, the CSV and the copied text all read
 * METRICS, so nothing in the page has to change.
 *
 * Read-only, on the maintenance pool, counts only: no account, address or text
 * of anybody's is here, except the titles and @names of designs that are public.
 */
import type pg from 'pg';
import { riyadhDate, riyadhStart, type Silence, type TrafficDayDetail, type TrafficRepository } from './trafficRepo';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** The longest range one request may ask for: what page views are kept for, and a week. */
export const MAX_RANGE_DAYS = 187;
/** A silence this long is worth telling the owner about: bots alone come more often than this. */
const SILENCE_HOURS = 4;

/** Stretches when nothing was saved, and why. The page shows them on the days they touch. */
export const KNOWN_GAPS: readonly { from: string; to: string; why: string }[] = [
  {
    from: '2026-12-24T14:18:00.000Z',
    to: '2026-12-25T06:15:00.000Z',
    why: 'The database was down after a hardware fault at Railway, so nothing was saved.',
  },
];

/**
 * Figures that read too low on every day before a moment, and why. They are
 * shown, because they still say which days were busy, but as "about", with the
 * reason, and never compared with days counted properly.
 */
export const TOO_LOW: { keys: readonly string[]; until: string; why: string } = {
  keys: ['visitors', 'botVisitors'],
  // The first 3 AM (Riyadh) after the fix went live: from here the count is right.
  until: '2026-12-26T00:00:00.000Z',
  why: 'Until 25 December 2026 the server could not tell apart people who reached it through the same machine of the hosting company with the same browser, so several could count as one. How far back this goes is not known. Page views, bot requests and accounts are not affected.',
};

/** Where a figure comes from. Each has its own beginning. */
export type SourceId = 'traffic' | 'site' | 'editor' | 'ai' | 'security' | 'shares';

export type MetricGroup = 'people' | 'accounts' | 'making' | 'money' | 'ai' | 'inbox' | 'health';

export interface Metric {
  key: string;
  label: string;
  /** What one of them is, and several: "visitor", "visitors". */
  unit: [string, string];
  group: MetricGroup;
  source: SourceId;
  /** How it is counted, in a sentence or two. */
  how: string;
  /** money: SAR; usd: US dollars. Anything else is a plain count. */
  format?: 'sar' | 'usd';
  /** Counted 03:00 to 03:00 in Riyadh instead of midnight to midnight. */
  utcDay?: true;
}

export const METRICS: readonly Metric[] = [
  { key: 'visitors', label: 'Visitors', unit: ['visitor', 'visitors'], group: 'people', source: 'traffic', utcDay: true,
    how: 'Real people: different devices that opened a page, bots left out. Counted from 3 AM to 3 AM Riyadh time. If the server restarts during the day, someone who comes back can count twice.' },
  { key: 'views', label: 'Page views', unit: ['page view', 'page views'], group: 'people', source: 'traffic',
    how: 'Every page a person opened, moving around the site included. Bots are left out.' },
  { key: 'bots', label: 'Bot requests', unit: ['request', 'requests'], group: 'people', source: 'traffic',
    how: 'Pages opened by programs: search engines, AI crawlers, link previews, scanners. They are left out of visitors and page views.' },
  { key: 'botVisitors', label: 'Different bots', unit: ['bot', 'bots'], group: 'people', source: 'traffic', utcDay: true,
    how: 'Different programs, told apart by address and name, from 3 AM to 3 AM. Kept for each day from 25 December 2026.' },

  { key: 'signups', label: 'New accounts', unit: ['account', 'accounts'], group: 'accounts', source: 'site',
    how: 'Accounts made that day that still exist. One that was deleted later is not counted.' },
  { key: 'verified', label: 'Confirmed their email', unit: ['account', 'accounts'], group: 'accounts', source: 'site',
    how: 'Of the accounts made that day, those that have confirmed their email by now.' },
  { key: 'google', label: 'Signed up with Google', unit: ['account', 'accounts'], group: 'accounts', source: 'site',
    how: 'Of the accounts made that day, those that were made with Google. The rest chose a password.' },

  { key: 'editor', label: 'Editor sessions', unit: ['session', 'sessions'], group: 'making', source: 'editor',
    how: 'Browser tabs that opened the editor. Only visitors who accepted analytics are counted, so it reads low.' },
  { key: 'designs', label: 'Designs saved', unit: ['design', 'designs'], group: 'making', source: 'site',
    how: 'New designs saved that day, private ones included. The starter templates are left out, and so is a design that was deleted for good.' },
  { key: 'published', label: 'Published', unit: ['design', 'designs'], group: 'making', source: 'site',
    how: 'Of the designs first saved that day, those that are public now. The day a design was published is not kept.' },
  { key: 'remixes', label: 'Remixes', unit: ['design', 'designs'], group: 'making', source: 'site',
    how: 'Designs saved that day that started from somebody’s published one.' },
  { key: 'shares', label: 'Share presses', unit: ['press', 'presses'], group: 'making', source: 'shares',
    how: 'Presses on a share button of a published tifo, once a day for each person, tifo and platform.' },
  { key: 'likes', label: 'Likes', unit: ['like', 'likes'], group: 'making', source: 'site', how: 'Likes given that day that still stand.' },
  { key: 'comments', label: 'Comments', unit: ['comment', 'comments'], group: 'making', source: 'site', how: 'Comments written that day that are still there.' },
  { key: 'follows', label: 'Follows', unit: ['follow', 'follows'], group: 'making', source: 'site', how: 'Follows made that day that still stand.' },
  { key: 'photos', label: 'Match photos', unit: ['photo', 'photos'], group: 'making', source: 'site', how: 'Match-day photos added to a design that day.' },

  { key: 'orders', label: 'Paid orders', unit: ['order', 'orders'], group: 'money', source: 'site',
    how: 'Real orders paid that day, refunded later or not. Test orders are left out.' },
  { key: 'income', label: 'Money in', unit: ['', ''], group: 'money', source: 'site', format: 'sar',
    how: 'What those orders paid, before Moyasar fees and before any refund.' },
  { key: 'refunds', label: 'Money refunded', unit: ['', ''], group: 'money', source: 'site', format: 'sar',
    how: 'Sent back that day, whenever the order was paid.' },
  { key: 'gifts', label: 'Gifts started', unit: ['gift', 'gifts'], group: 'money', source: 'site', how: 'Accounts whose 7 free days of Pro started that day.' },
  { key: 'given', label: 'Pro given by you', unit: ['pass', 'passes'], group: 'money', source: 'site', how: 'Passes given by hand from this page that day.' },

  { key: 'aiDesigns', label: 'AI designs', unit: ['design', 'designs'], group: 'ai', source: 'ai', how: 'Requests to the AI designer that came back with a design.' },
  { key: 'aiQuick', label: 'Made by the quick designer', unit: ['design', 'designs'], group: 'ai', source: 'ai', how: 'Designs from the free engine on the site, with no model call.' },
  { key: 'aiRequests', label: 'AI requests', unit: ['request', 'requests'], group: 'ai', source: 'ai', how: 'Every AI request of every kind, whatever came of it.' },
  { key: 'aiFailed', label: 'AI busy or failed', unit: ['request', 'requests'], group: 'ai', source: 'ai', how: 'The model did not answer, or answered with something unusable.' },
  { key: 'aiRefused', label: 'AI limit reached', unit: ['request', 'requests'], group: 'ai', source: 'ai', how: 'Turned away because an allowance was used up.' },
  { key: 'aiCost', label: 'AI cost', unit: ['', ''], group: 'ai', source: 'ai', format: 'usd', how: 'An estimate at list prices, from the tokens each request used.' },

  { key: 'feedback', label: 'Feedback', unit: ['message', 'messages'], group: 'inbox', source: 'site', how: 'Sent from the feedback form that day.' },
  { key: 'enquiries', label: 'Club enquiries', unit: ['enquiry', 'enquiries'], group: 'inbox', source: 'site', how: 'Sent from the For clubs page that day.' },
  { key: 'reports', label: 'Reported designs', unit: ['report', 'reports'], group: 'inbox', source: 'site', how: 'Reports made that day, decided or not.' },
  { key: 'stadiums', label: 'Stadiums sent in', unit: ['stadium', 'stadiums'], group: 'inbox', source: 'site', how: 'Stadium submissions that day, approved or not.' },
  { key: 'refundRequests', label: 'Refund requests', unit: ['request', 'requests'], group: 'inbox', source: 'site', how: 'Asked for from the account page that day.' },

  { key: 'serverErrors', label: 'Server errors', unit: ['error', 'errors'], group: 'health', source: 'security', how: 'Answers with a 500 error. Kept for 30 days.' },
  { key: 'failedSignins', label: 'Failed sign-ins', unit: ['try', 'tries'], group: 'health', source: 'security', how: 'A wrong password, or an account that does not exist. Kept for 30 days.' },
  { key: 'blocked', label: 'Blocked requests', unit: ['request', 'requests'], group: 'health', source: 'security',
    how: 'Stopped by a rate or size limit, or a scanner looking for weak spots. Kept for 30 days.' },
];

export type Figures = Record<string, number | null>;

export interface Gap extends Silence {
  /** Why, when it is known. */
  why: string | null;
}

export interface DayRow {
  day: string;
  /** Today, or the first day of a source: some of it is missing. */
  partial: boolean;
  /** Touched by a gap of an hour or more. */
  gap: boolean;
  /** Figures of this day known to read too low (TOO_LOW). */
  low: string[];
  figures: Figures;
}

export interface DaysAnswer {
  about: string;
  timezone: 'Asia/Riyadh';
  generatedAt: string;
  today: string;
  from: string;
  to: string;
  metrics: readonly Metric[];
  /** When each source's records begin, ISO. null: nothing recorded yet. */
  since: Record<SourceId, string | null>;
  days: DayRow[];
  gaps: Gap[];
  /** Which figures read too low, until when, and why (each day lists its own in `low`). */
  tooLow: typeof TOO_LOW;
  /** Sources that could not be read just now; their figures are null. */
  unreadable: SourceId[];
}

export interface DayExtras {
  traffic: TrafficDayDetail | null;
  /** New accounts by hour of the Riyadh day. */
  signupsByHour: { hour: number; count: number }[];
  /** Sessions that did each thing in the editor. */
  steps: { name: string; sessions: number }[] | null;
  /** Share presses by platform. */
  sharedTo: { key: string; count: number }[];
  /** Paid orders by plan. */
  plans: { key: string; count: number; amount: number }[];
  /** AI requests by kind and by why they failed. */
  aiKinds: { key: string; count: number }[];
  aiReasons: { key: string; count: number }[];
  /** Public designs first saved that day, the most viewed first. */
  designs: { id: string; title: string; owner: string | null; views: number }[];
}

export interface DayAnswer extends DayExtras {
  about: string;
  timezone: 'Asia/Riyadh';
  generatedAt: string;
  today: string;
  day: string;
  partial: boolean;
  metrics: readonly Metric[];
  figures: Figures;
  /** Figures of this day known to read too low (tooLow.why). */
  low: string[];
  tooLow: typeof TOO_LOW;
  /** The mean of the whole days among the seven before it, gaps left out; null with fewer than three. A figure that read too low is only compared with others that did. */
  usual: Figures;
  gaps: Gap[];
  since: Record<SourceId, string | null>;
  unreadable: SourceId[];
}

const EMPTY_EXTRAS = (): DayExtras => ({
  traffic: null, signupsByHour: [], steps: null, sharedTo: [], plans: [], aiKinds: [], aiReasons: [], designs: [],
});

/** What the store beside the page views answers: rows by day, and when each source began. */
export interface DayStore {
  /** Figures by day for one source. Only days with something in them. Throws when it cannot be read. */
  figures(source: Exclude<SourceId, 'traffic'>, from: string, to: string): Promise<Map<string, Record<string, number>>>;
  since(): Promise<Record<Exclude<SourceId, 'traffic'>, string | null>>;
  extras(day: string): Promise<Omit<DayExtras, 'traffic'>>;
}

const isDay = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
/** `day` moved by `n` days. */
export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** The range a request asked for, or why it cannot be answered. */
export function parseRange(q: { from?: unknown; to?: unknown }, now = Date.now()): { from: string; to: string } | { error: string } {
  const today = riyadhDate(now);
  const to = q.to === undefined ? today : q.to;
  if (!isDay(to)) return { error: 'to must be a date like 2026-12-25' };
  const from = q.from === undefined ? addDays(to, -29) : q.from;
  if (!isDay(from)) return { error: 'from must be a date like 2026-12-25' };
  if (from > to) return { error: 'from is after to' };
  if ((Date.parse(to) - Date.parse(from)) / DAY_MS >= MAX_RANGE_DAYS) return { error: `at most ${MAX_RANGE_DAYS} days at a time` };
  return { from, to };
}

export function parseDay(day: unknown, now = Date.now()): { day: string } | { error: string } {
  if (!isDay(day)) return { error: 'day must be a date like 2026-12-25' };
  if (day > riyadhDate(now)) return { error: 'that day has not started yet' };
  return { day };
}

const overlapMs = (g: Silence, lo: number, hi: number): number => Math.min(Date.parse(g.to), hi) - Math.max(Date.parse(g.from), lo);

/** The gaps we know the reason for, and any other long silence, on these days. */
export function gapsBetween(silences: Silence[], from: string, to: string, known = KNOWN_GAPS): Gap[] {
  const lo = riyadhStart(from);
  const hi = riyadhStart(to) + DAY_MS;
  const named = known.filter((k) => overlapMs(k, lo, hi) > 0).map((k) => ({ ...k }));
  const others = silences
    .filter((s) => !known.some((k) => overlapMs(k, Date.parse(s.from), Date.parse(s.to)) > 0))
    .map((s) => ({ ...s, why: null }));
  return [...named, ...others].sort((a, b) => (a.from < b.from ? -1 : 1));
}

export class DayStats {
  constructor(
    private readonly traffic: TrafficRepository | null,
    private readonly store: DayStore,
    private readonly now: () => number = Date.now,
  ) {}

  private async trafficSince(): Promise<string | null> {
    return this.traffic ? this.traffic.firstAt().catch(() => null) : null;
  }

  async days(from: string, to: string): Promise<DaysAnswer> {
    const now = this.now();
    const today = riyadhDate(now);
    const unreadable: SourceId[] = [];
    const others = ['site', 'editor', 'ai', 'security', 'shares'] as const;
    const none = new Map<string, Record<string, number>>();
    const [first, storeSince, traffic, silences, ...rest] = await Promise.all([
      this.trafficSince(),
      this.store.since(),
      this.traffic ? this.traffic.perDay(from, to).catch(() => null) : Promise.resolve([]),
      this.traffic ? this.traffic.silences(from, to, SILENCE_HOURS).catch(() => []) : Promise.resolve([]),
      ...others.map((s) => this.store.figures(s, from, to).catch(() => null)),
    ]);
    if (traffic === null) unreadable.push('traffic');
    const bySource = new Map<SourceId, Map<string, Record<string, number>>>();
    others.forEach((s, i) => {
      const got = rest[i];
      if (got === null) unreadable.push(s);
      bySource.set(s, got ?? none);
    });
    const since: Record<SourceId, string | null> = { ...storeSince, traffic: first };
    const seen = new Map((traffic ?? []).map((t) => [t.day, t]));
    const gaps = gapsBetween(silences, from, to);

    const days: DayRow[] = [];
    for (let day = from; day <= to; day = addDays(day, 1)) {
      const start = riyadhStart(day);
      const end = start + DAY_MS;
      const figures: Figures = {};
      let partial = day === today;
      for (const m of METRICS) {
        // Nothing recorded yet counts as recording since the start of today.
        const began = since[m.source] ? Date.parse(since[m.source]!) : riyadhStart(today);
        // A 03:00 to 03:00 figure has not begun before 03:00.
        const opened = m.utcDay ? start + 3 * HOUR_MS <= now : start <= now;
        if (!opened || end <= began || unreadable.includes(m.source)) {
          figures[m.key] = null;
          continue;
        }
        if (began > start + HOUR_MS && m.source === 'traffic') partial = true;
        if (m.source === 'traffic') {
          const t = seen.get(day);
          figures[m.key] = t ? t[m.key as 'views' | 'bots' | 'visitors' | 'botVisitors'] : 0;
        } else {
          figures[m.key] = bySource.get(m.source)?.get(day)?.[m.key] ?? 0;
        }
      }
      const low = start + 3 * HOUR_MS < Date.parse(TOO_LOW.until) ? TOO_LOW.keys.filter((k) => figures[k] !== null) : [];
      days.push({ day, partial, gap: gaps.some((g) => overlapMs(g, start, Math.min(end, now)) >= HOUR_MS), low, figures });
    }
    return {
      about:
        'Tifo Maker, one row per day. A day is midnight to midnight in Riyadh; a metric with utcDay is counted 03:00 to 03:00. ' +
        'null means not recorded, 0 means recorded and none. partial: the day is not whole. gap: the site recorded nothing for part of it (see gaps). ' +
        'low: figures of that day that read too low, so do not compare them with days that do not list them (see tooLow).',
      timezone: 'Asia/Riyadh', generatedAt: new Date(now).toISOString(), today, from, to, metrics: METRICS, since, days, gaps, tooLow: TOO_LOW, unreadable,
    };
  }

  async day(day: string): Promise<DayAnswer> {
    const [range, extras, traffic] = await Promise.all([
      this.days(addDays(day, -7), day),
      this.store.extras(day).catch(() => EMPTY_EXTRAS()),
      this.traffic ? this.traffic.oneDay(day).catch(() => null) : Promise.resolve(null),
    ]);
    const self = range.days[range.days.length - 1]!;
    const usual: Figures = {};
    const before = range.days.slice(0, -1).filter((d) => !d.partial && !d.gap);
    for (const m of METRICS) {
      const low = self.low.includes(m.key);
      const had = before.filter((d) => d.low.includes(m.key) === low).map((d) => d.figures[m.key]).filter((v): v is number => v !== null && v !== undefined);
      usual[m.key] = had.length >= 3 ? Math.round((had.reduce((a, b) => a + b, 0) / had.length) * 10) / 10 : null;
    }
    return {
      about:
        'Tifo Maker, one day. Midnight to midnight in Riyadh; a metric with utcDay is counted 03:00 to 03:00. ' +
        'null means not recorded, 0 means recorded and none. usual is the mean of the whole days among the seven before. ' +
        'low: figures of this day that read too low (see tooLow).',
      timezone: 'Asia/Riyadh', generatedAt: range.generatedAt, today: range.today, day, partial: self.partial, metrics: METRICS,
      figures: self.figures, low: self.low, tooLow: TOO_LOW, usual, gaps: gapsBetween(range.gaps.filter((g) => g.why === null), day, day).filter((g) => overlapMs(g, riyadhStart(day), riyadhStart(day) + DAY_MS) > 0),
      since: range.since, unreadable: range.unreadable, ...extras, traffic,
    };
  }
}

/** Development, with no database: page views work, everything else says it is not recorded. */
export class MemoryDayStore implements DayStore {
  async figures(): Promise<Map<string, Record<string, number>>> {
    throw new Error('kept only with a database');
  }
  async since(): Promise<Record<Exclude<SourceId, 'traffic'>, string | null>> {
    return { site: null, editor: null, ai: null, security: null, shares: null };
  }
  async extras(): Promise<Omit<DayExtras, 'traffic'>> {
    return EMPTY_EXTRAS();
  }
}

/** A timestamp column's Riyadh day, as SQL. */
const DAY = (col: string): string => `to_char(${col} AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD')`;

/** One grouped read: `cols` are `count` expressions with the metric's key as their name. */
const counted = (table: string, at: string, cols: Record<string, string>, where = 'true'): string =>
  `SELECT ${DAY(at)} AS day, ${Object.entries(cols).map(([k, e]) => `${e} AS "${k}"`).join(', ')}
     FROM ${table} WHERE ${at} >= $1 AND ${at} < $2 AND ${where} GROUP BY 1`;

/** Every read of each source. A table that does not exist yet counts as nothing in it. */
const SOURCES: Record<Exclude<SourceId, 'traffic'>, readonly string[]> = {
  site: [
    counted('users u', 'u.created_at', {
      signups: 'count(*)',
      verified: 'count(*) FILTER (WHERE u.email_verified_at IS NOT NULL)',
      google: `count(*) FILTER (WHERE EXISTS (SELECT 1 FROM oauth_identities o WHERE o.user_id = u.id AND o.linked_at < u.created_at + interval '2 minutes'))`,
    }),
    counted('designs', 'created_at', { designs: 'count(*)', published: 'count(*) FILTER (WHERE is_public)', remixes: 'count(*) FILTER (WHERE remixed_from IS NOT NULL)' }, 'owner_id IS NOT NULL AND NOT is_template'),
    counted('design_votes', 'created_at', { likes: 'count(*)' }, 'value > 0'),
    counted('comments', 'created_at', { comments: 'count(*)' }),
    counted('follows', 'created_at', { follows: 'count(*)' }),
    counted('design_photos', 'created_at', { photos: 'count(*)' }),
    counted('pro_orders', 'paid_at', { orders: 'count(*)', income: 'sum(amount) / 100.0' }, "NOT test_mode AND status IN ('paid', 'refunded')"),
    counted('pro_orders', 'refunded_at', { refunds: 'sum(refunded) / 100.0' }, 'NOT test_mode'),
    counted('pro_gifts', 'accepted_at', { gifts: 'count(*)' }),
    counted('pro_passes', 'created_at', { given: 'count(*)' }, "source = 'admin'"),
    counted('feedback', 'created_at', { feedback: 'count(*)' }),
    counted('leads', 'created_at', { enquiries: 'count(*)' }),
    counted('moderation_reports', 'created_at', { reports: 'count(*)' }),
    counted('community_stadiums', 'created_at', { stadiums: 'count(*)' }),
    counted('pro_refund_requests', 'created_at', { refundRequests: 'count(*)' }),
  ],
  editor: [counted('events', 'created_at', { editor: 'count(DISTINCT session_id)' }, "name = 'landed'")],
  ai: [
    counted('ai_events', 'at', {
      aiDesigns: "count(*) FILTER (WHERE outcome = 'model' AND mode IN ('std', 'super'))",
      aiQuick: "count(*) FILTER (WHERE outcome = 'quick')",
      aiRequests: 'count(*)',
      aiFailed: "count(*) FILTER (WHERE outcome = 'busy')",
      aiRefused: "count(*) FILTER (WHERE outcome = 'quota')",
      aiCost: 'coalesce(sum(cost_micros), 0) / 1000000.0',
    }),
  ],
  security: [
    counted('soc_events', 'minute', {
      serverErrors: "coalesce(sum(count) FILTER (WHERE kind = 'server_error'), 0)",
      failedSignins: "coalesce(sum(count) FILTER (WHERE kind = 'login_failed'), 0)",
      blocked: "coalesce(sum(count) FILTER (WHERE kind IN ('rate_limited', 'oversized_body', 'scanner_probe')), 0)",
    }),
  ],
  shares: [counted('design_shares', 'created_at', { shares: 'count(*)' }, "kind = 'share'")],
};

const MISSING_TABLE = '42P01';

export class PgDayStore implements DayStore {
  constructor(private readonly pool: pg.Pool) {}

  private async rows(sql: string, params: unknown[]): Promise<Record<string, unknown>[]> {
    try {
      return (await this.pool.query(sql, params)).rows as Record<string, unknown>[];
    } catch (e) {
      if ((e as { code?: string }).code === MISSING_TABLE) return [];
      throw e;
    }
  }

  async figures(source: Exclude<SourceId, 'traffic'>, from: string, to: string): Promise<Map<string, Record<string, number>>> {
    const range = [new Date(riyadhStart(from)), new Date(riyadhStart(to) + DAY_MS)];
    const out = new Map<string, Record<string, number>>();
    // One after another: the maintenance pool has three connections and the
    // dashboard's other panels are asking at the same time.
    for (const sql of SOURCES[source]) {
      for (const { day, ...cols } of await this.rows(sql, range)) {
        const row = out.get(String(day)) ?? {};
        for (const [k, v] of Object.entries(cols)) row[k] = Number(v) || 0;
        out.set(String(day), row);
      }
    }
    return out;
  }

  async since(): Promise<Record<Exclude<SourceId, 'traffic'>, string | null>> {
    // Each by an index or in id order, so none reads its whole table.
    const first = async (sql: string): Promise<string | null> => {
      const r = await this.rows(sql, []).catch(() => []);
      return r[0]?.at ? new Date(r[0].at as string).toISOString() : null;
    };
    const [site, editor, ai, security, shares] = await Promise.all([
      first('SELECT min(created_at) AS at FROM users'),
      first('SELECT created_at AS at FROM events ORDER BY id LIMIT 1'),
      first('SELECT at FROM ai_events ORDER BY at LIMIT 1'),
      first('SELECT minute AS at FROM soc_events ORDER BY minute LIMIT 1'),
      first('SELECT created_at AS at FROM design_shares ORDER BY id LIMIT 1'),
    ]);
    return { site, editor, ai, security, shares };
  }

  async extras(day: string): Promise<Omit<DayExtras, 'traffic'>> {
    const range = [new Date(riyadhStart(day)), new Date(riyadhStart(day) + DAY_MS)];
    const read = (sql: string): Promise<Record<string, unknown>[]> => this.rows(sql, range).catch(() => []);
    const pairs = (rows: Record<string, unknown>[]): { key: string; count: number }[] => rows.map((r) => ({ key: String(r.key), count: Number(r.n) || 0 }));
    const hours = await read(`SELECT extract(hour FROM created_at AT TIME ZONE 'Asia/Riyadh')::int AS hour, count(*)::int AS n FROM users WHERE created_at >= $1 AND created_at < $2 GROUP BY 1 ORDER BY 1`);
    const steps = await read('SELECT name, count(DISTINCT session_id)::int AS n FROM events WHERE created_at >= $1 AND created_at < $2 GROUP BY 1 ORDER BY 2 DESC, 1');
    const shared = await read("SELECT platform AS key, count(*)::int AS n FROM design_shares WHERE created_at >= $1 AND created_at < $2 AND kind = 'share' GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 15");
    const plans = await read(`SELECT product AS key, count(*)::int AS n, sum(amount) / 100.0 AS amount FROM pro_orders WHERE paid_at >= $1 AND paid_at < $2 AND NOT test_mode AND status IN ('paid', 'refunded') GROUP BY 1 ORDER BY 2 DESC, 1`);
    const kinds = await read('SELECT mode AS key, count(*)::int AS n FROM ai_events WHERE at >= $1 AND at < $2 GROUP BY 1 ORDER BY 2 DESC, 1');
    const reasons = await read('SELECT reason AS key, count(*)::int AS n FROM ai_events WHERE at >= $1 AND at < $2 AND reason IS NOT NULL GROUP BY 1 ORDER BY 2 DESC, 1');
    const designs = await read(
      `SELECT d.id, d.title, u.username AS owner, d.view_count AS views FROM designs d JOIN users u ON u.id = d.owner_id
        WHERE d.created_at >= $1 AND d.created_at < $2 AND d.is_public AND NOT d.is_template AND d.deleted_at IS NULL ORDER BY d.view_count DESC, d.created_at LIMIT 10`,
    );
    return {
      signupsByHour: hours.map((r) => ({ hour: Number(r.hour), count: Number(r.n) || 0 })),
      steps: steps.map((r) => ({ name: String(r.name), sessions: Number(r.n) || 0 })),
      sharedTo: pairs(shared),
      plans: plans.map((r) => ({ key: String(r.key), count: Number(r.n) || 0, amount: Number(r.amount) || 0 })),
      aiKinds: pairs(kinds),
      aiReasons: pairs(reasons),
      designs: designs.map((r) => ({ id: String(r.id), title: String(r.title ?? 'Untitled'), owner: r.owner == null ? null : String(r.owner), views: Number(r.views) || 0 })),
    };
  }
}
