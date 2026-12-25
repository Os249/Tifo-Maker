/**
 * Traffic sources — privacy-preserving, cookieless, server-side reach measurement.
 *
 * WHY THIS EXISTS
 * The client funnel in src/net/analytics.ts only fires after "Accept all", so it
 * measured a small minority of real visits and could never answer the one question
 * that actually matters: where do people come from? The Referer header — the single
 * best answer — was never read at all. This module reads it on the server, where no
 * consent banner can hide it and no ad-blocker can strip it.
 *
 * WHY IT NEEDS NO CONSENT
 * ePrivacy Art. 5(3) consent is about *storing or reading information on the user's
 * device*. This module writes no cookie and touches no localStorage, so that article
 * does not apply. What remains is GDPR/PDPL, which needs a lawful basis for personal
 * data — so this module simply never stores any:
 *
 *   - The IP address is NEVER written to the database. It is used for exactly one
 *     in-memory hash and then discarded.
 *   - The full User-Agent is NEVER stored. Only coarse buckets ("mobile", "iOS",
 *     "Safari") derived from it.
 *   - The Referer is reduced to its HOSTNAME before storage. Paths and query strings
 *     are dropped, so a referring URL can never carry someone's search terms,
 *     session token or personal identifiers into this table.
 *   - visitor_key is a salted SHA-256 of (ip + user-agent + date). The salt is 32
 *     random bytes generated at boot, held ONLY in memory, and regenerated whenever
 *     the UTC day rolls over. It is never written to disk, never logged and never
 *     leaves the process, so the hash is not reversible even by whoever holds the
 *     database. Because the salt changes daily, the same person on two days produces
 *     two unrelated keys — there is no cross-day profile to build, by construction.
 *   - purge() then strips visitor_key entirely after ANONYMIZE_AFTER_DAYS, so older
 *     rows are irreversibly aggregate. Before a day's keys go, the number of
 *     distinct keys that day is kept as one integer in visits_daily. Without it
 *     every "people" figure on the dashboard only ever covered the last two days
 *     (the 29 Sep review read "1,296 people, 9 to 29 Sep" when it meant three).
 *
 * That is the CNIL-endorsed "audience measurement" shape: aggregate reach statistics,
 * no identifiers, no profiling, no cross-site tracking, no data sold or shared. It is
 * used for nothing but understanding traffic — never advertising, retargeting or
 * personalisation, which WOULD require consent and are deliberately not implemented.
 *
 * Self-contained like statsRepo.ts: one interface, an in-memory stub for dev, and a
 * Postgres implementation. Every query is wrapped so a failure degrades to an empty
 * value instead of breaking the dashboard, and record() never throws into a response.
 */

import { createHash, randomBytes } from 'node:crypto';
import type pg from 'pg';
import { inBatches } from './retention';

/** How long a row keeps its (already irreversible) visitor_key before being stripped. */
const ANONYMIZE_AFTER_DAYS = 2;
/** How long aggregate rows are kept at all. */
const RETAIN_DAYS = 180;

/**
 * `shared` is a link someone passed on from the site's own share buttons: they
 * are tagged utm_medium=share, which is the only way to see the ones sent over
 * WhatsApp, Telegram or Discord, since those apps send no referrer at all.
 */
export type SourceKind = 'search' | 'social' | 'ai' | 'referral' | 'campaign' | 'shared' | 'direct' | 'internal';

/** One recorded page view, already stripped of everything identifying. */
export interface VisitInput {
  visitorKey: string;
  source: SourceKind;
  referrerHost: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  path: string;
  device: string;
  os: string | null;
  browser: string | null;
  lang: string | null;
  country: string | null;
  isBot: boolean;
  /** Which automated client, as a coarse name ("Google", "Scripts"); null for a person, or a row from before 25 Dec 2026. */
  botName?: string | null;
}

/**
 * One day's traffic, for /admin's calendar (dayStats.ts).
 *
 * `views` and `bots` are requests, counted midnight to midnight in Riyadh.
 * `visitors` and `botVisitors` are different clients, and can only be counted
 * on the UTC day (03:00 to 03:00 in Riyadh): the key that tells one from
 * another is new each UTC day and gone two days later. null: not recorded,
 * which is never the same as 0.
 */
export interface TrafficDay {
  day: string;
  views: number;
  bots: number;
  visitors: number | null;
  botVisitors: number | null;
}

/** Everything the visits table can still say about one Riyadh day. */
export interface TrafficDayDetail {
  hourly: { hour: number; views: number; bots: number }[];
  sources: Bucket[];
  referrers: Bucket[];
  campaigns: Bucket[];
  shared: Bucket[];
  pages: Bucket[];
  devices: Bucket[];
  browsers: Bucket[];
  languages: Bucket[];
  countries: Bucket[];
  /** Requests by automated client; rows from before the name was kept are under "". */
  botNames: { key: string; visits: number }[];
}

/** A stretch with no request of any kind, people or bots: the site or its database was probably down. */
export interface Silence {
  from: string;
  to: string;
}

export interface Bucket {
  key: string;
  visits: number;
  visitors: number;
}
export interface DayCount {
  day: string;
  visits: number;
  visitors: number;
}

export interface TrafficSummary {
  days: number;
  enabled: boolean;
  totals: { visits: number; visitors: number; botVisits: number };
  sources: Bucket[];
  referrers: Bucket[];
  campaigns: Bucket[];
  /** Visits that arrived on a link from the site's share buttons, by utm_source (the platform). */
  shared: Bucket[];
  pages: Bucket[];
  devices: Bucket[];
  browsers: Bucket[];
  languages: Bucket[];
  countries: Bucket[];
  daily: DayCount[];
  /**
   * Page views of tifo pages (/t/:id, /d/:id and their /ar twins), over every
   * such page. `pages` (above) is the site's 15 busiest paths, and summing the
   * tifo pages out of that list left most of them out.
   */
  tifoPages: { visits: number; pages: number; top: Bucket[] };
  /** Page views that arrived on a link from the site's share buttons, per UTC day. */
  sharedDaily: { day: string; visits: number }[];
}

export interface TrafficRepository {
  record(v: VisitInput): Promise<void>;
  summary(days: number): Promise<TrafficSummary>;
  /** Strip visitor keys past the anonymisation window and drop rows past retention. */
  purge(): Promise<void>;
  /** Riyadh days `from` to `to`, both included. Only days with something in them are returned. Throws when it cannot be read. */
  perDay(from: string, to: string): Promise<TrafficDay[]>;
  /** One Riyadh day, broken down. Throws when it cannot be read. */
  oneDay(day: string): Promise<TrafficDayDetail>;
  /** When the first page view still kept was recorded, ISO; null when there is none. */
  firstAt(): Promise<string | null>;
  /** Stretches of at least `minHours` with nothing recorded at all, touching the days `from` to `to`. */
  silences(from: string, to: string, minHours: number): Promise<Silence[]>;
}

/** One page view as it waits to be written: buildVisit's output and when it happened. */
export interface TimedVisit {
  visit: VisitInput;
  at: Date;
}

/** A store that can take many page views in one write. */
export interface VisitBatchStore extends TrafficRepository {
  recordMany(rows: TimedVisit[]): Promise<void>;
}

/**
 * Page views written in batches (performance plan P2.18).
 *
 * Every HTML page view used to take a database connection for one INSERT,
 * after its response. They are now kept in memory and written every five
 * seconds as one statement, so a busy minute is twelve writes instead of
 * hundreds, and a page view never waits for a connection the requests need.
 *
 * What waits in memory is exactly what would have been written: buildVisit's
 * output (the salted daily key, coarse buckets, a referrer host) and the time
 * of the view, so the row keeps its real time and day. The address and the
 * user-agent are dropped by buildVisit before anything reaches here, as they
 * always were.
 *
 * Bounded three ways:
 *  - at most `maxBuffered` views wait; beyond that they are dropped and
 *    counted, and the next flush says how many, once (a flood of page views
 *    must not grow memory without end, and analytics are not worth an
 *    out-of-memory kill);
 *  - a flush that fails is logged and its views dropped, never retried, so a
 *    database that is down does not make the buffer an ever-growing queue;
 *  - one flush at a time.
 *
 * The admin views read through flush(), so what they show includes the last
 * few seconds; and the server awaits one last flush when it is stopped
 * (server.ts, SIGTERM), with a time limit.
 */
export class BatchedTrafficRepository implements TrafficRepository {
  private buffer: TimedVisit[] = [];
  private dropped = 0;
  private flushing: Promise<void> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly maxBuffered: number;
  private readonly flushMs: number;
  private readonly log: (message: string) => void;

  constructor(
    private readonly inner: VisitBatchStore,
    opts: { maxBuffered?: number; flushMs?: number; log?: (message: string) => void } = {},
  ) {
    this.maxBuffered = opts.maxBuffered ?? 5_000;
    this.flushMs = opts.flushMs ?? 5_000;
    this.log = opts.log ?? ((m) => console.warn(m));
  }

  /** Write every few seconds. unref(): the timer never holds the process open. */
  start(): this {
    if (!this.timer) {
      this.timer = setInterval(() => void this.flush(), this.flushMs);
      this.timer.unref();
    }
    return this;
  }

  async record(v: VisitInput): Promise<void> {
    if (this.buffer.length >= this.maxBuffered) {
      this.dropped++;
      return;
    }
    this.buffer.push({ visit: v, at: new Date() });
  }

  /** How many views are waiting (for tests and the boot report). */
  get pending(): number {
    return this.buffer.length;
  }

  /** Write what is waiting, as one batch. Never throws. */
  flush(): Promise<void> {
    if (this.flushing) return this.flushing.then(() => this.flush());
    const batch = this.buffer;
    const dropped = this.dropped;
    this.buffer = [];
    this.dropped = 0;
    if (dropped) this.log(`[tifo] visits: ${dropped} page view(s) not recorded, the buffer was full (${this.maxBuffered})`);
    if (!batch.length) return Promise.resolve();
    this.flushing = this.inner
      .recordMany(batch)
      .catch((e) => this.log(`[tifo] visits: ${batch.length} page view(s) could not be written and were dropped: ${(e as Error).message}`))
      .finally(() => {
        this.flushing = null;
      });
    return this.flushing;
  }

  async summary(days: number): Promise<TrafficSummary> {
    await this.flush();
    return this.inner.summary(days);
  }

  purge(): Promise<void> {
    return this.inner.purge();
  }

  async perDay(from: string, to: string): Promise<TrafficDay[]> {
    await this.flush();
    return this.inner.perDay(from, to);
  }

  async oneDay(day: string): Promise<TrafficDayDetail> {
    await this.flush();
    return this.inner.oneDay(day);
  }

  firstAt(): Promise<string | null> {
    return this.inner.firstAt();
  }

  silences(from: string, to: string, minHours: number): Promise<Silence[]> {
    return this.inner.silences(from, to, minHours);
  }

  /** Stop the timer and write what is left, waiting at most `limitMs`. */
  async close(limitMs = 2_000): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      this.flush(),
      // Not unref()'d: this timer is the limit, so it must be able to fire
      // even when nothing else is left to keep the process running.
      new Promise<void>((resolve) => {
        timeout = setTimeout(() => {
          this.log(`[tifo] visits: the last batch was still being written after ${limitMs} ms; not waiting for it`);
          resolve();
        }, limitMs);
      }),
    ]);
    if (timeout) clearTimeout(timeout);
  }
}

// ============ classification (pure, unit-testable) ============

/**
 * Known search engines. Matched against the referrer hostname's registrable part,
 * so "www.google.co.uk" and "news.google.com" both resolve to "Google".
 */
const SEARCH: [RegExp, string][] = [
  [/(^|\.)google\./, 'Google'],
  [/(^|\.)bing\.com$/, 'Bing'],
  [/(^|\.)duckduckgo\.com$/, 'DuckDuckGo'],
  [/(^|\.)search\.yahoo\./, 'Yahoo'],
  [/(^|\.)yandex\./, 'Yandex'],
  [/(^|\.)baidu\.com$/, 'Baidu'],
  [/(^|\.)ecosia\.org$/, 'Ecosia'],
  [/(^|\.)search\.brave\.com$/, 'Brave Search'],
  [/(^|\.)startpage\.com$/, 'Startpage'],
  [/(^|\.)qwant\.com$/, 'Qwant'],
  [/(^|\.)naver\.com$/, 'Naver'],
  [/(^|\.)search\.marcaria\./, 'Other search'],
];

const SOCIAL: [RegExp, string][] = [
  [/(^|\.)tiktok\.com$/, 'TikTok'],
  [/(^|\.)instagram\.com$/, 'Instagram'],
  [/(^|\.)facebook\.com$|(^|\.)fb\.(com|me)$/, 'Facebook'],
  [/(^|\.)(twitter|x)\.com$|(^|\.)t\.co$/, 'X / Twitter'],
  [/(^|\.)reddit\.com$|(^|\.)redd\.it$/, 'Reddit'],
  [/(^|\.)youtube\.com$|(^|\.)youtu\.be$/, 'YouTube'],
  [/(^|\.)linkedin\.com$|(^|\.)lnkd\.in$/, 'LinkedIn'],
  [/(^|\.)pinterest\./, 'Pinterest'],
  [/(^|\.)snapchat\.com$/, 'Snapchat'],
  [/(^|\.)t\.me$|(^|\.)telegram\./, 'Telegram'],
  [/(^|\.)whatsapp\.com$|(^|\.)wa\.me$/, 'WhatsApp'],
  [/(^|\.)discord\.(com|gg)$/, 'Discord'],
  [/(^|\.)threads\.(net|com)$/, 'Threads'],
];

/**
 * True when a referrer host is a social or messaging platform. Exported for the
 * shares dashboard, which uses it to separate "arrived from something someone
 * shared" from ordinary referral traffic. It is a floor, not a count: most
 * messaging apps send no referrer at all, so those arrivals look direct.
 */
export function isSocialHost(host: string): boolean {
  return SOCIAL.some(([re]) => re.test(host.toLowerCase()));
}

/**
 * True for a stored referrer that names a social or messaging platform.
 *
 * Stored referrers are the friendly LABEL for social sources ("X / Twitter"),
 * not the hostname, so isSocialHost never matched a single one of them and the
 * shares dashboard's "arrived from a social site" row was always empty.
 */
const SOCIAL_LABELS = new Set(SOCIAL.map(([, label]) => label));
export function isSocialReferrer(key: string): boolean {
  return SOCIAL_LABELS.has(key) || isSocialHost(key);
}

const AI_REFERRERS: [RegExp, string][] = [
  [/(^|\.)chatgpt\.com$|(^|\.)openai\.com$/, 'ChatGPT'],
  [/(^|\.)perplexity\.ai$/, 'Perplexity'],
  [/(^|\.)claude\.ai$/, 'Claude'],
  [/(^|\.)gemini\.google\.com$|(^|\.)bard\.google\.com$/, 'Gemini'],
  [/(^|\.)copilot\.microsoft\.com$/, 'Copilot'],
];

/**
 * Automated clients. Deliberately broad: a false "bot" only moves a row out of the
 * human counts, whereas a missed bot silently inflates every number on the dashboard
 * — which is exactly the failure mode that made the old stats untrustworthy.
 */
const BOT_UA =
  /bot\b|bot\/|crawler|spider|slurp|semrush|ahrefs|mj12|dotbot|petalbot|bytespider|yandex|baidu|python-requests|curl\/|wget|go-http|java\/|okhttp|scrapy|zgrab|censys|masscan|nmap|headless|phantomjs|puppeteer|playwright|expanse|netsystems|l9scan|paloalto|internet-measurement|facebookexternalhit|whatsapp|telegrambot|slackbot|discordbot|twitterbot|linkedinbot|embedly|quora link preview|pinterest|gptbot|ccbot|claude-?(bot|user|web)|anthropic|applebot|amazonbot|dataforseo|serpstat|zoominfo|riddler|scanner|nuclei|nikto|sqlmap|monitoring|uptime|pingdom|statuscake|newrelic|lighthouse|chrome-lighthouse|google-?(read-?aloud|site-verification|favicon)|bingpreview|preview|fetcher|feedfetcher|archive\.org_bot|ia_archiver/i;

export function isBotUa(ua: string): boolean {
  if (!ua || ua.length < 12) return true; // no/short UA is a script, not a browser
  return BOT_UA.test(ua);
}

/**
 * Which automated client, in words the owner knows. Kept for bots only, so it
 * says nothing about a person; the user-agent itself is still never stored.
 * First match wins, so the specific names come before the general ones.
 */
const BOT_NAMES: [RegExp, string][] = [
  [/gptbot|chatgpt-user|oai-searchbot|openai/i, 'ChatGPT (OpenAI)'],
  [/claude-?(bot|user|web|searchbot)|anthropic/i, 'Claude (Anthropic)'],
  [/perplexity/i, 'Perplexity'],
  [/google/i, 'Google'],
  [/bingbot|bingpreview|msnbot|adidxbot/i, 'Bing'],
  [/applebot/i, 'Apple'],
  [/amazonbot/i, 'Amazon'],
  [/duckduck/i, 'DuckDuckGo'],
  [/yandex/i, 'Yandex'],
  [/baidu/i, 'Baidu'],
  [/petalbot/i, 'Huawei Petal'],
  [/bytespider|tiktokspider/i, 'TikTok (ByteDance)'],
  [/ccbot/i, 'Common Crawl'],
  [/facebookexternalhit|meta-external|facebookcatalog|facebookbot/i, 'Facebook and Instagram'],
  [/whatsapp/i, 'WhatsApp link preview'],
  [/telegrambot/i, 'Telegram link preview'],
  [/twitterbot/i, 'X link preview'],
  [/discordbot/i, 'Discord link preview'],
  [/slackbot/i, 'Slack link preview'],
  [/linkedinbot/i, 'LinkedIn link preview'],
  [/pinterest/i, 'Pinterest'],
  [/semrush|ahrefs|mj12|dotbot|serpstat|dataforseo|seznam|riddler|zoominfo/i, 'SEO tools'],
  [/uptime|pingdom|statuscake|newrelic|monitoring|better ?stack/i, 'Uptime checks'],
  [/zgrab|censys|masscan|nmap|expanse|netsystems|l9scan|paloalto|internet-measurement|scanner|nuclei|nikto|sqlmap/i, 'Security scanners'],
  [/headless|phantomjs|puppeteer|playwright|lighthouse/i, 'Automated browsers'],
  [/python|curl\/|wget|go-http|java\/|okhttp|scrapy|axios|node-fetch|undici|libwww|ruby|php/i, 'Scripts'],
];

export function botNameOf(ua: string): string {
  for (const [re, name] of BOT_NAMES) if (re.test(ua)) return name;
  return !ua || ua.length < 12 ? 'No browser named' : 'Other bots';
}

/** Reduce a Referer header to a bare hostname; null for same-site, empty or unparseable. */
export function referrerHost(referer: string | undefined, selfHost: string | undefined): string | null {
  if (!referer) return null;
  let host: string;
  try {
    host = new URL(referer).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
  if (!host) return null;
  const self = (selfHost ?? '').toLowerCase().replace(/^www\./, '').split(':')[0];
  if (self && (host === self || host.endsWith('.' + self))) return null; // internal navigation
  return host.slice(0, 120);
}

/** Map a referrer host + UTM tags onto a coarse source bucket and a display label. */
export function classifySource(
  host: string | null,
  utmSource: string | null,
  utmMedium: string | null,
  hadReferer: boolean,
): { kind: SourceKind; label: string } {
  // A utm_source used to short-circuit straight to "campaign", before the AI,
  // search and social lists were ever consulted. ChatGPT rewrites the links it
  // recommends with ?utm_source=chatgpt.com, so the site's single largest
  // referrer was being filed under "campaign" - a bucket that reads as "my own
  // marketing" - and was invisible as a result. Classify the utm_source by WHO
  // it names first; fall back to "campaign" only for a genuine campaign tag.
  // A link from the site's own share buttons. Checked first: "whatsapp" with
  // utm_medium=share is a visitor passing a tifo on, not a campaign of ours.
  if (utmMedium === 'share') return { kind: 'shared', label: (utmSource || 'link').slice(0, 60) };
  if (utmSource) {
    const claimed = utmSource.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    for (const [re, label] of AI_REFERRERS) if (re.test(claimed)) return { kind: 'ai', label };
    for (const [re, label] of SEARCH) if (re.test(claimed)) return { kind: 'search', label };
    for (const [re, label] of SOCIAL) if (re.test(claimed)) return { kind: 'social', label };
  }
  if (utmSource || utmMedium) {
    return { kind: 'campaign', label: (utmSource || utmMedium || 'campaign').slice(0, 60) };
  }
  if (!host) {
    // No referrer at all: typed the URL, a bookmark, a QR code, or a link from an
    // app/PDF that sends no Referer. All genuinely indistinguishable — "direct".
    return hadReferer ? { kind: 'internal', label: 'Internal' } : { kind: 'direct', label: 'Direct / QR' };
  }
  for (const [re, label] of SEARCH) if (re.test(host)) return { kind: 'search', label };
  for (const [re, label] of SOCIAL) if (re.test(host)) return { kind: 'social', label };
  for (const [re, label] of AI_REFERRERS) if (re.test(host)) return { kind: 'ai', label };
  return { kind: 'referral', label: host };
}

/** Coarse device/OS/browser buckets. Never the raw UA string. */
export function classifyClient(ua: string): { device: string; os: string | null; browser: string | null } {
  const u = ua || '';
  const tablet = /iPad|Tablet|PlayBook|Silk|(Android(?!.*Mobile))/i.test(u);
  const mobile = /Mobi|iPhone|iPod|Android|Windows Phone|IEMobile/i.test(u);
  const device = tablet ? 'Tablet' : mobile ? 'Mobile' : 'Desktop';

  let os: string | null = null;
  if (/iPhone|iPad|iPod|iOS/i.test(u)) os = 'iOS';
  else if (/Android/i.test(u)) os = 'Android';
  else if (/Windows NT/i.test(u)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(u)) os = 'macOS';
  else if (/CrOS/i.test(u)) os = 'ChromeOS';
  else if (/Linux/i.test(u)) os = 'Linux';

  // In-app webviews first — they masquerade as Safari/Chrome further down the string.
  let browser: string | null = null;
  if (/musical_ly|BytedanceWebview|TikTok|Trill/i.test(u)) browser = 'TikTok in-app';
  else if (/Instagram/i.test(u)) browser = 'Instagram in-app';
  else if (/FBAN|FBAV|FB_IAB/i.test(u)) browser = 'Facebook in-app';
  else if (/Snapchat/i.test(u)) browser = 'Snapchat in-app';
  else if (/Twitter/i.test(u)) browser = 'X in-app';
  else if (/Edg\//i.test(u)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(u)) browser = 'Opera';
  else if (/SamsungBrowser/i.test(u)) browser = 'Samsung Internet';
  else if (/Firefox\//i.test(u)) browser = 'Firefox';
  else if (/Chrome\//i.test(u)) browser = 'Chrome';
  else if (/Safari\//i.test(u)) browser = 'Safari';

  return { device, os, browser };
}

/** Primary language subtag only ("ar-SA,en;q=0.9" → "ar"). Not identifying on its own. */
export function primaryLang(header: string | undefined): string | null {
  if (!header) return null;
  const first = header.split(',')[0]?.trim().split(';')[0]?.trim();
  if (!first) return null;
  const tag = first.split('-')[0].toLowerCase();
  return /^[a-z]{2,3}$/.test(tag) ? tag : null;
}

/**
 * Two-letter country from an edge header (Cloudflare's CF-IPCountry). "XX" is
 * Cloudflare's own "unknown", "T1" means Tor — neither is a country, so both become
 * null rather than polluting the breakdown with fake entries.
 */
export function normCountry(v: string | undefined): string | null {
  if (!v) return null;
  const c = v.trim().toUpperCase().slice(0, 2);
  if (!/^[A-Z]{2}$/.test(c) || c === 'XX' || c === 'T1') return null;
  return c;
}

/**
 * Rotating in-memory salt. Never persisted, never logged, regenerated on each UTC
 * day change — so a visitor_key cannot be reversed, and cannot be correlated across
 * days even by someone holding the whole database.
 */
class DailySalt {
  private salt = randomBytes(32);
  private day = new Date().toISOString().slice(0, 10);

  current(): { salt: Buffer; day: string } {
    const today = new Date().toISOString().slice(0, 10);
    if (today !== this.day) {
      this.salt = randomBytes(32);
      this.day = today;
    }
    return { salt: this.salt, day: this.day };
  }
}

const dailySalt = new DailySalt();

/** Irreversible per-day visitor key. The IP never leaves this function. */
export function visitorKeyFor(ip: string, ua: string): string {
  const { salt, day } = dailySalt.current();
  return createHash('sha256').update(salt).update('|').update(ip).update('|').update(ua).update('|').update(day).digest('hex').slice(0, 32);
}

/** Build a storable visit from raw request parts. Raw values are dropped here. */
export function buildVisit(raw: {
  ip: string;
  ua: string;
  referer?: string;
  host?: string;
  path: string;
  query: Record<string, unknown>;
  acceptLanguage?: string;
  country?: string;
}): VisitInput {
  const host = referrerHost(raw.referer, raw.host);
  const str = (v: unknown): string | null =>
    typeof v === 'string' && v.trim() ? v.trim().slice(0, 60).toLowerCase() : null;
  const utmSource = str(raw.query.utm_source);
  const utmMedium = str(raw.query.utm_medium);
  const utmCampaign = str(raw.query.utm_campaign);
  const { kind, label } = classifySource(host, utmSource, utmMedium, Boolean(raw.referer));
  const { device, os, browser } = classifyClient(raw.ua);
  return {
    visitorKey: visitorKeyFor(raw.ip, raw.ua),
    source: kind,
    // For search/social/ai we store the friendly label; for referral it IS the host.
    // A shared link keeps the label of wherever it was opened from (t.co → X),
    // not the utm_source, which already has its own column.
    referrerHost: kind === 'referral' ? host : kind === 'shared' ? (host ? classifySource(host, null, null, true).label : null) : host ? label : null,
    utmSource,
    utmMedium,
    utmCampaign,
    path: (raw.path.split('?')[0] || '/').slice(0, 120),
    device,
    os,
    browser,
    lang: primaryLang(raw.acceptLanguage),
    country: normCountry(raw.country),
    isBot: isBotUa(raw.ua),
    // Only a bot's row has it: a person's says exactly what it did before.
    ...(isBotUa(raw.ua) ? { botName: botNameOf(raw.ua) } : {}),
  };
}

// ============ days ============

/** Riyadh is UTC+3 all year: no clock changes, so a day is always 24 hours. */
export const RIYADH_OFFSET_MS = 3 * 3_600_000;
const DAY_MS = 86_400_000;
/** The Riyadh date of a moment, YYYY-MM-DD. */
export const riyadhDate = (ms: number): string => new Date(ms + RIYADH_OFFSET_MS).toISOString().slice(0, 10);
/** When that Riyadh date starts, in epoch milliseconds. */
export const riyadhStart = (day: string): number => Date.parse(`${day}T00:00:00.000Z`) - RIYADH_OFFSET_MS;

/** Stretches of `minMs` or more between moments (sorted), the last one running up to `now`. */
export function silencesIn(times: number[], minMs: number, now: number): Silence[] {
  const out: Silence[] = [];
  for (let i = 0; i < times.length; i++) {
    const next = i + 1 < times.length ? times[i + 1]! : now;
    if (next - times[i]! >= minMs) out.push({ from: new Date(times[i]!).toISOString(), to: new Date(next).toISOString() });
  }
  return out;
}

// ============ implementations ============

const EMPTY = (days: number, enabled: boolean): TrafficSummary => ({
  days,
  enabled,
  totals: { visits: 0, visitors: 0, botVisits: 0 },
  sources: [],
  referrers: [],
  campaigns: [],
  shared: [],
  pages: [],
  tifoPages: { visits: 0, pages: 0, top: [] },
  sharedDaily: [],
  devices: [],
  browsers: [],
  languages: [],
  countries: [],
  daily: [],
});

/** Dev/in-memory mode: keeps a bounded ring of visits so /admin renders locally. */
export class MemoryTrafficRepository implements VisitBatchStore {
  private rows: (VisitInput & { at: number })[] = [];

  async record(v: VisitInput): Promise<void> {
    await this.recordMany([{ visit: v, at: new Date() }]);
  }

  async recordMany(batch: TimedVisit[]): Promise<void> {
    for (const { visit, at } of batch) this.rows.push({ ...visit, at: at.getTime() });
    if (this.rows.length > 20000) this.rows.splice(0, this.rows.length - 20000);
  }

  async summary(days: number): Promise<TrafficSummary> {
    const since = Date.now() - days * 864e5;
    const rows = this.rows.filter((r) => r.at >= since);
    const human = rows.filter((r) => !r.isBot);
    const bucket = (pick: (r: VisitInput) => string | null): Bucket[] => {
      const m = new Map<string, { visits: number; vis: Set<string> }>();
      for (const r of human) {
        const k = pick(r);
        if (!k) continue;
        const e = m.get(k) ?? { visits: 0, vis: new Set<string>() };
        e.visits++;
        e.vis.add(r.visitorKey);
        m.set(k, e);
      }
      return [...m.entries()]
        .map(([key, e]) => ({ key, visits: e.visits, visitors: e.vis.size }))
        .sort((a, b) => b.visits - a.visits)
        .slice(0, 15);
    };
    const tifo = human.filter((r) => /^(?:\/ar)?\/(d|t)\//.test(r.path ?? ''));
    const tifoBy = new Map<string, { visits: number; vis: Set<string> }>();
    for (const r of tifo) {
      const k = String(r.path).replace(/^\/ar(?=\/)/, '');
      const e = tifoBy.get(k) ?? { visits: 0, vis: new Set<string>() };
      e.visits++;
      e.vis.add(r.visitorKey);
      tifoBy.set(k, e);
    }
    const sharedBy = new Map<string, number>();
    for (const r of human) {
      if (r.source !== 'shared') continue;
      const d = new Date(r.at).toISOString().slice(0, 10);
      sharedBy.set(d, (sharedBy.get(d) ?? 0) + 1);
    }
    const dayMap = new Map<string, { visits: number; vis: Set<string> }>();
    for (const r of human) {
      const d = new Date(r.at).toISOString().slice(0, 10);
      const e = dayMap.get(d) ?? { visits: 0, vis: new Set<string>() };
      e.visits++;
      e.vis.add(r.visitorKey);
      dayMap.set(d, e);
    }
    return {
      days,
      enabled: true,
      totals: {
        visits: human.length,
        visitors: new Set(human.map((r) => r.visitorKey)).size,
        botVisits: rows.length - human.length,
      },
      sources: bucket((r) => r.source),
      referrers: bucket((r) => r.referrerHost),
      campaigns: bucket((r) =>
        r.source === 'campaign' && (r.utmCampaign || r.utmSource)
          ? `${r.utmSource ?? '-'} / ${r.utmCampaign ?? '-'}`
          : null,
      ),
      shared: bucket((r) => (r.source === 'shared' ? r.utmSource ?? 'link' : null)),
      pages: bucket((r) => r.path),
      tifoPages: {
        visits: tifo.length,
        pages: tifoBy.size,
        top: [...tifoBy.entries()]
          .map(([key, e]) => ({ key, visits: e.visits, visitors: e.vis.size }))
          .sort((a, b) => b.visits - a.visits)
          .slice(0, 10),
      },
      sharedDaily: [...sharedBy.entries()].map(([day, visits]) => ({ day, visits })).sort((a, b) => a.day.localeCompare(b.day)),
      devices: bucket((r) => r.device),
      browsers: bucket((r) => r.browser),
      languages: bucket((r) => r.lang),
      countries: bucket((r) => r.country),
      daily: [...dayMap.entries()]
        .map(([day, e]) => ({ day, visits: e.visits, visitors: e.vis.size }))
        .sort((a, b) => a.day.localeCompare(b.day)),
    };
  }

  async purge(): Promise<void> {
    const cutoff = Date.now() - RETAIN_DAYS * 864e5;
    this.rows = this.rows.filter((r) => r.at >= cutoff);
  }

  async perDay(from: string, to: string): Promise<TrafficDay[]> {
    const views = new Map<string, { views: number; bots: number }>();
    const keys = new Map<string, { people: Set<string>; bots: Set<string> }>();
    for (const r of this.rows) {
      const d = riyadhDate(r.at);
      const v = views.get(d) ?? { views: 0, bots: 0 };
      if (r.isBot) v.bots++; else v.views++;
      views.set(d, v);
      const u = new Date(r.at).toISOString().slice(0, 10);
      const k = keys.get(u) ?? { people: new Set<string>(), bots: new Set<string>() };
      (r.isBot ? k.bots : k.people).add(r.visitorKey);
      keys.set(u, k);
    }
    return [...new Set([...views.keys(), ...keys.keys()])]
      .filter((d) => d >= from && d <= to)
      .sort()
      .map((day) => ({
        day,
        views: views.get(day)?.views ?? 0,
        bots: views.get(day)?.bots ?? 0,
        visitors: keys.get(day)?.people.size ?? 0,
        botVisitors: keys.get(day)?.bots.size ?? 0,
      }));
  }

  async oneDay(day: string): Promise<TrafficDayDetail> {
    const start = riyadhStart(day);
    const rows = this.rows.filter((r) => r.at >= start && r.at < start + DAY_MS);
    const human = rows.filter((r) => !r.isBot);
    const count = (list: VisitInput[], pick: (r: VisitInput) => string | null | undefined): Bucket[] => {
      const m = new Map<string, number>();
      for (const r of list) {
        const k = pick(r);
        if (k != null) m.set(k, (m.get(k) ?? 0) + 1);
      }
      return [...m.entries()].map(([key, visits]) => ({ key, visits, visitors: 0 })).sort((a, b) => b.visits - a.visits).slice(0, 15);
    };
    const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, views: 0, bots: 0 }));
    for (const r of rows) hourly[Math.floor((r.at - start) / 3_600_000)]![r.isBot ? 'bots' : 'views']++;
    return {
      hourly: hourly.filter((h) => h.views || h.bots),
      sources: count(human, (r) => r.source),
      referrers: count(human, (r) => r.referrerHost),
      campaigns: count(human, (r) => (r.source === 'campaign' ? `${r.utmSource ?? '-'} / ${r.utmCampaign ?? '-'}` : null)),
      shared: count(human, (r) => (r.source === 'shared' ? r.utmSource ?? 'link' : null)),
      pages: count(human, (r) => r.path),
      devices: count(human, (r) => r.device),
      browsers: count(human, (r) => r.browser),
      languages: count(human, (r) => r.lang),
      countries: count(human, (r) => r.country),
      botNames: count(rows.filter((r) => r.isBot), (r) => r.botName ?? '').map(({ key, visits }) => ({ key, visits })),
    };
  }

  async firstAt(): Promise<string | null> {
    return this.rows.length ? new Date(Math.min(...this.rows.map((r) => r.at))).toISOString() : null;
  }

  async silences(from: string, to: string, minHours: number): Promise<Silence[]> {
    const lo = riyadhStart(from);
    const hi = riyadhStart(to) + DAY_MS;
    return silencesIn(this.rows.map((r) => r.at).sort((a, b) => a - b), minHours * 3_600_000, Date.now())
      .filter((g) => Date.parse(g.to) > lo && Date.parse(g.from) < hi);
  }
}

/** Postgres traffic store. All reads are defensive; a failure yields empty, never a 500. */
export class PgTrafficRepository implements VisitBatchStore {
  /**
   * `maintenance` is the small pool for slow, non-request work (server/src/db.ts,
   * performance plan P1.26); it defaults to the one pool where only one exists.
   */
  constructor(private readonly pool: pg.Pool, private readonly maintenance: pg.Pool = pool) {}

  /**
   * Idempotent table creation, mirroring stadiumRepo's boot-safe pattern.
   * Its tables, made if missing. `run` is how each statement is applied: the
   * schema ledger at boot (schema.ts, performance plan P2.15), so a boot that
   * finds them already there takes no lock; directly otherwise.
   */
  async init(run: (sql: string) => Promise<unknown> = (sql) => this.maintenance.query(sql)): Promise<void> {
    await run(`
      CREATE TABLE IF NOT EXISTS visits (
        id            BIGSERIAL PRIMARY KEY,
        visitor_key   TEXT,
        source        TEXT NOT NULL,
        referrer_host TEXT,
        utm_source    TEXT,
        utm_medium    TEXT,
        utm_campaign  TEXT,
        path          TEXT NOT NULL,
        device        TEXT,
        os            TEXT,
        browser       TEXT,
        lang          TEXT,
        country       TEXT,
        is_bot        BOOLEAN NOT NULL DEFAULT false,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    await run('CREATE INDEX IF NOT EXISTS visits_created_idx ON visits (created_at DESC)');
    await run('CREATE INDEX IF NOT EXISTS visits_source_idx ON visits (source, created_at DESC)');
    await run('CREATE INDEX IF NOT EXISTS visits_human_idx ON visits (created_at DESC) WHERE NOT is_bot');
    // One row per UTC day: how many distinct visitors it had. Written before
    // that day's keys are stripped, and holds nothing but a date and a count.
    await run(`CREATE TABLE IF NOT EXISTS visits_daily (
        day      DATE PRIMARY KEY,
        visitors INTEGER NOT NULL
      )`);
    // Added 25 Dec 2026, for /admin's day view (dayStats.ts): which bot a
    // request came from, and how many different bots a day had. Each is a
    // nullable column, so adding it rewrites nothing. One that cannot be added
    // now (a lock not granted) must not switch page views off: it is logged,
    // tried again at the next boot, and until then rows are written without it.
    for (const sql of [
      'ALTER TABLE visits ADD COLUMN IF NOT EXISTS bot_name TEXT',
      'ALTER TABLE visits_daily ADD COLUMN IF NOT EXISTS bots INTEGER',
    ]) {
      await run(sql).catch((e) => console.error(`[tifo] visits: ${sql.split(' ').slice(2, 3)}: a column was not added, tried again next boot: ${(e as Error).message}`));
    }
    await this.readColumns();
  }

  /** What the tables have. Unknown until read; a store used without init() reads it on first use. */
  private columns: Promise<{ botName: boolean; dailyBots: boolean }> | null = null;
  private readColumns(): Promise<{ botName: boolean; dailyBots: boolean }> {
    this.columns = this.maintenance
      .query(
        `SELECT table_name || '.' || column_name AS c FROM information_schema.columns
          WHERE table_schema = current_schema()
            AND ((table_name = 'visits' AND column_name = 'bot_name') OR (table_name = 'visits_daily' AND column_name = 'bots'))`,
      )
      .then((r) => {
        const has = new Set(r.rows.map((x) => String(x.c)));
        return { botName: has.has('visits.bot_name'), dailyBots: has.has('visits_daily.bots') };
      })
      .catch(() => {
        this.columns = null; // not known: ask again next time
        return { botName: false, dailyBots: false };
      });
    return this.columns;
  }
  private has(): Promise<{ botName: boolean; dailyBots: boolean }> {
    return this.columns ?? this.readColumns();
  }

  async record(v: VisitInput): Promise<void> {
    await this.recordMany([{ visit: v, at: new Date() }]);
  }

  /**
   * Many page views in one statement (P2.18): one array per column, unnested,
   * so a batch of any size is fifteen parameters, never near Postgres's
   * limit of 65,535.
   */
  async recordMany(batch: TimedVisit[]): Promise<void> {
    if (!batch.length) return;
    const col = <T>(pick: (v: VisitInput) => T): T[] => batch.map((b) => pick(b.visit));
    const { botName } = await this.has();
    await this.pool.query(
      `INSERT INTO visits
         (visitor_key, source, referrer_host, utm_source, utm_medium, utm_campaign,
          path, device, os, browser, lang, country, is_bot, created_at${botName ? ', bot_name' : ''})
       SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
                            $7::text[], $8::text[], $9::text[], $10::text[], $11::text[], $12::text[],
                            $13::bool[], $14::timestamptz[]${botName ? ', $15::text[]' : ''})`,
      [
        col((v) => v.visitorKey), col((v) => v.source), col((v) => v.referrerHost), col((v) => v.utmSource),
        col((v) => v.utmMedium), col((v) => v.utmCampaign), col((v) => v.path), col((v) => v.device),
        col((v) => v.os), col((v) => v.browser), col((v) => v.lang), col((v) => v.country),
        col((v) => v.isBot), batch.map((b) => b.at), ...(botName ? [col((v) => v.botName ?? null)] : []),
      ],
    );
  }

  /** One grouped query; [] on any failure so a single bad column can't blank the page. */
  private async bucket(expr: string, days: number, extra = ''): Promise<Bucket[]> {
    try {
      const r = await this.maintenance.query(
        `SELECT ${expr} AS key, count(*)::int AS visits, count(DISTINCT visitor_key)::int AS visitors
           FROM visits
          WHERE NOT is_bot AND created_at >= now() - ($1::int * interval '1 day')
            AND ${expr} IS NOT NULL ${extra}
          GROUP BY 1 ORDER BY visits DESC LIMIT 15`,
        [days],
      );
      return r.rows.map((x) => ({ key: String(x.key), visits: Number(x.visits) || 0, visitors: Number(x.visitors) || 0 }));
    } catch {
      return [];
    }
  }

  async summary(days: number): Promise<TrafficSummary> {
    const out = EMPTY(days, true);
    try {
      const r = await this.maintenance.query(
        `SELECT
           count(*) FILTER (WHERE NOT is_bot)::int                    AS visits,
           count(DISTINCT visitor_key) FILTER (WHERE NOT is_bot)::int AS visitors,
           count(*) FILTER (WHERE is_bot)::int                        AS bots
         FROM visits WHERE created_at >= now() - ($1::int * interval '1 day')`,
        [days],
      );
      const x = r.rows[0] ?? {};
      out.totals = { visits: Number(x.visits) || 0, visitors: Number(x.visitors) || 0, botVisits: Number(x.bots) || 0 };
    } catch {
      /* keep zeros */
    }

    out.sources = await this.bucket('source', days);
    out.referrers = await this.bucket('referrer_host', days);
    out.campaigns = await this.bucket(
      "coalesce(utm_source,'-') || ' / ' || coalesce(utm_campaign,'-')",
      days,
      "AND source = 'campaign' AND (utm_source IS NOT NULL OR utm_campaign IS NOT NULL)",
    );
    out.shared = await this.bucket("coalesce(utm_source,'link')", days, "AND source = 'shared'");
    out.pages = await this.bucket('path', days);
    // Tifo pages, all of them: the Arabic twin of a page is the same tifo.
    try {
      const key = "regexp_replace(path, '^/ar/', '/')";
      const where = "NOT is_bot AND created_at >= now() - ($1::int * interval '1 day') AND path ~ '^(/ar)?/(d|t)/'";
      const [tot, top] = await Promise.all([
        this.maintenance.query(`SELECT count(*)::int AS visits, count(DISTINCT ${key})::int AS pages FROM visits WHERE ${where}`, [days]),
        this.maintenance.query(
          `SELECT ${key} AS key, count(*)::int AS visits, count(DISTINCT visitor_key)::int AS visitors
             FROM visits WHERE ${where} GROUP BY 1 ORDER BY visits DESC LIMIT 10`,
          [days],
        ),
      ]);
      out.tifoPages = {
        visits: Number(tot.rows[0]?.visits) || 0,
        pages: Number(tot.rows[0]?.pages) || 0,
        top: top.rows.map((x) => ({ key: String(x.key), visits: Number(x.visits) || 0, visitors: Number(x.visitors) || 0 })),
      };
    } catch {
      /* keep zeros */
    }
    try {
      const r = await this.maintenance.query(
        `SELECT to_char(date_trunc('day', created_at),'YYYY-MM-DD') AS day, count(*)::int AS visits
           FROM visits
          WHERE NOT is_bot AND source = 'shared' AND created_at >= now() - ($1::int * interval '1 day')
          GROUP BY 1 ORDER BY 1`,
        [days],
      );
      out.sharedDaily = r.rows.map((x) => ({ day: String(x.day).slice(0, 10), visits: Number(x.visits) || 0 }));
    } catch {
      out.sharedDaily = [];
    }
    out.devices = await this.bucket('device', days);
    out.browsers = await this.bucket('browser', days);
    out.languages = await this.bucket('lang', days);
    out.countries = await this.bucket('country', days);

    try {
      const r = await this.maintenance.query(
        `SELECT to_char(date_trunc('day', created_at),'YYYY-MM-DD') AS day,
                count(*)::int AS visits, count(DISTINCT visitor_key)::int AS visitors
           FROM visits
          WHERE NOT is_bot AND created_at >= now() - ($1::int * interval '1 day')
          GROUP BY 1 ORDER BY 1`,
        [days],
      );
      out.daily = r.rows.map((x) => ({ day: String(x.day).slice(0, 10), visits: Number(x.visits) || 0, visitors: Number(x.visitors) || 0 }));
    } catch {
      out.daily = [];
    }
    // Days whose keys are already gone: the count kept before they went.
    try {
      const r = await this.maintenance.query(
        `SELECT to_char(day,'YYYY-MM-DD') AS day, visitors FROM visits_daily
          WHERE day >= (now() - ($1::int * interval '1 day'))::date`,
        [days],
      );
      const kept = new Map(r.rows.map((x) => [String(x.day).slice(0, 10), Number(x.visitors) || 0]));
      out.daily = out.daily.map((d) => (kept.has(d.day) ? { ...d, visitors: Math.max(d.visitors, kept.get(d.day)!) } : d));
    } catch {
      /* no rollup yet: live counts only */
    }
    // The salt rotates daily, so one person on two days is two keys either
    // way: the window's people are the sum of each day's.
    if (out.daily.length) out.totals.visitors = out.daily.reduce((n, d) => n + d.visitors, 0);
    return out;
  }

  /**
   * Two-stage minimisation: drop the (already irreversible) visitor key after the
   * anonymisation window so old rows are pure aggregates, then delete past retention.
   */
  async purge(): Promise<void> {
    try {
      // Yesterday is complete and every one of its keys is still present (keys
      // live two days), and purge runs at boot and every 24 h, so every day is
      // "yesterday" for at least one run. Kept first, stripped after.
      // The day's different bots are kept beside its visitors (25 Dec 2026).
      const { dailyBots } = await this.has();
      await this.maintenance.query(
        `INSERT INTO visits_daily (day, visitors${dailyBots ? ', bots' : ''})
         SELECT created_at::date, (count(DISTINCT visitor_key) FILTER (WHERE NOT is_bot))::int
                ${dailyBots ? ', (count(DISTINCT visitor_key) FILTER (WHERE is_bot))::int' : ''}
           FROM visits
          WHERE ${dailyBots ? '' : 'NOT is_bot AND '}visitor_key IS NOT NULL
            AND created_at >= date_trunc('day', now()) - interval '1 day'
            AND created_at <  date_trunc('day', now())
          GROUP BY 1
         ON CONFLICT (day) DO UPDATE SET visitors = GREATEST(visits_daily.visitors, EXCLUDED.visitors)
                ${dailyBots ? ', bots = GREATEST(visits_daily.bots, EXCLUDED.bots)' : ''}`,
      );
    } catch {
      /* best-effort, like the rest of purge */
    }
    // In batches (performance plan P3.5). Stripping the keys used to read
    // every row older than two days, 180 days of them, to find one day's
    // keys (190 ms at 300k rows); visits_keyed_idx (schema.ts) holds only
    // the rows that still have one. One line in the log for the run.
    const started = Date.now();
    let stripped = 0;
    let removed = 0;
    let more = false;
    try {
      const strip = await inBatches(async (limit) => {
        const r = await this.maintenance.query(
          `UPDATE visits SET visitor_key = NULL WHERE id = ANY (ARRAY(
             SELECT id FROM visits WHERE visitor_key IS NOT NULL AND created_at < now() - ($1::int * interval '1 day') LIMIT $2))`,
          [ANONYMIZE_AFTER_DAYS, limit],
        );
        return r.rowCount ?? 0;
      });
      stripped = strip.removed;
      const drop = await inBatches(async (limit) => {
        const r = await this.maintenance.query(
          `DELETE FROM visits WHERE id = ANY (ARRAY(SELECT id FROM visits WHERE created_at < now() - ($1::int * interval '1 day') LIMIT $2))`,
          [RETAIN_DAYS, limit],
        );
        return r.rowCount ?? 0;
      });
      removed = drop.removed;
      more = strip.more || drop.more;
      await this.maintenance.query(`DELETE FROM visits_daily WHERE day < (now() - ($1::int * interval '1 day'))::date`, [RETAIN_DAYS]);
      console.log(`[tifo] retention: visits (keys after ${ANONYMIZE_AFTER_DAYS} days, rows after ${RETAIN_DAYS}): ${stripped} keys stripped, ${removed} removed in ${Date.now() - started} ms${more ? ', more next run' : ''}`);
    } catch (e) {
      /* purge is best-effort; never block the app */
      console.log(`[tifo] retention: visits: stopped after ${stripped} keys stripped, ${removed} removed, tried again next run: ${(e as Error).message}`);
    }
  }

  /**
   * Views and bots by Riyadh day from the rows themselves (kept 180 days);
   * visitors by UTC day, live while the keys last and from visits_daily after.
   * A UTC day whose keys are partly gone and that kept no count answers null:
   * what is left would read as a real, smaller number.
   */
  async perDay(from: string, to: string): Promise<TrafficDay[]> {
    const { dailyBots } = await this.has();
    const lo = new Date(riyadhStart(from));
    const hi = new Date(riyadhStart(to) + DAY_MS);
    const [byDay, live, kept] = await Promise.all([
      this.maintenance.query(
        `SELECT to_char(created_at AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD') AS day,
                (count(*) FILTER (WHERE NOT is_bot))::int AS views, (count(*) FILTER (WHERE is_bot))::int AS bots
           FROM visits WHERE created_at >= $1 AND created_at < $2 GROUP BY 1`,
        [lo, hi],
      ),
      this.maintenance.query(
        `SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
                (count(DISTINCT visitor_key) FILTER (WHERE NOT is_bot))::int AS visitors,
                (count(DISTINCT visitor_key) FILTER (WHERE is_bot))::int AS bots,
                (count(*) FILTER (WHERE NOT is_bot AND visitor_key IS NULL))::int AS lost,
                (count(*) FILTER (WHERE is_bot AND visitor_key IS NULL))::int AS lost_bots
           FROM visits WHERE created_at >= $1::date::timestamp AT TIME ZONE 'UTC' AND created_at < ($2::date + 1)::timestamp AT TIME ZONE 'UTC'
          GROUP BY 1`,
        [from, to],
      ),
      this.maintenance.query(
        `SELECT to_char(day, 'YYYY-MM-DD') AS day, visitors, ${dailyBots ? 'bots' : 'NULL::int AS bots'} FROM visits_daily WHERE day BETWEEN $1::date AND $2::date`,
        [from, to],
      ),
    ]);
    const out = new Map<string, TrafficDay>();
    const row = (day: string): TrafficDay => {
      let r = out.get(day);
      if (!r) out.set(day, (r = { day, views: 0, bots: 0, visitors: null, botVisitors: null }));
      return r;
    };
    for (const x of byDay.rows) Object.assign(row(String(x.day)), { views: Number(x.views) || 0, bots: Number(x.bots) || 0 });
    for (const x of live.rows) {
      const r = row(String(x.day));
      if (!Number(x.lost)) r.visitors = Number(x.visitors) || 0;
      if (!Number(x.lost_bots)) r.botVisitors = Number(x.bots) || 0;
    }
    for (const x of kept.rows) {
      const r = row(String(x.day));
      r.visitors = Math.max(r.visitors ?? 0, Number(x.visitors) || 0);
      if (x.bots != null) r.botVisitors = Math.max(r.botVisitors ?? 0, Number(x.bots) || 0);
    }
    return [...out.values()].filter((d) => d.day >= from && d.day <= to).sort((a, b) => (a.day < b.day ? -1 : 1));
  }

  async oneDay(day: string): Promise<TrafficDayDetail> {
    const { botName } = await this.has();
    const range = [new Date(riyadhStart(day)), new Date(riyadhStart(day) + DAY_MS)];
    // One read of the day's rows for every list: each column's top 15.
    const lists: [keyof TrafficDayDetail, string, string][] = [
      ['sources', 'source', 'NOT is_bot'],
      ['referrers', 'referrer_host', 'NOT is_bot'],
      ['campaigns', "coalesce(utm_source,'-') || ' / ' || coalesce(utm_campaign,'-')", "NOT is_bot AND source = 'campaign'"],
      ['shared', "coalesce(utm_source,'link')", "NOT is_bot AND source = 'shared'"],
      ['pages', 'path', 'NOT is_bot'],
      ['devices', 'device', 'NOT is_bot'],
      ['browsers', 'browser', 'NOT is_bot'],
      ['languages', 'lang', 'NOT is_bot'],
      ['countries', 'country', 'NOT is_bot'],
      ['botNames', botName ? "coalesce(bot_name, '')" : "''", 'is_bot'],
    ];
    const part = lists.map(
      ([name, expr, where]) =>
        `(SELECT '${name}' AS list, ${expr} AS key, count(*)::int AS visits FROM d WHERE ${where} AND ${expr} IS NOT NULL GROUP BY 2 ORDER BY 3 DESC, 2 LIMIT 15)`,
    );
    const [hours, buckets] = await Promise.all([
      this.maintenance.query(
        `SELECT extract(hour FROM created_at AT TIME ZONE 'Asia/Riyadh')::int AS hour,
                (count(*) FILTER (WHERE NOT is_bot))::int AS views, (count(*) FILTER (WHERE is_bot))::int AS bots
           FROM visits WHERE created_at >= $1 AND created_at < $2 GROUP BY 1 ORDER BY 1`,
        range,
      ),
      this.maintenance.query(
        `WITH d AS MATERIALIZED (SELECT * FROM visits WHERE created_at >= $1 AND created_at < $2) ${part.join(' UNION ALL ')}`,
        range,
      ),
    ]);
    const of = (name: string): Bucket[] =>
      buckets.rows
        .filter((x) => x.list === name)
        .map((x) => ({ key: String(x.key), visits: Number(x.visits) || 0, visitors: 0 }))
        .sort((a, b) => b.visits - a.visits);
    return {
      hourly: hours.rows.map((x) => ({ hour: Number(x.hour), views: Number(x.views) || 0, bots: Number(x.bots) || 0 })),
      sources: of('sources'),
      referrers: of('referrers'),
      campaigns: of('campaigns'),
      shared: of('shared'),
      pages: of('pages'),
      devices: of('devices'),
      browsers: of('browsers'),
      languages: of('languages'),
      countries: of('countries'),
      botNames: of('botNames').map(({ key, visits }) => ({ key, visits })),
    };
  }

  async firstAt(): Promise<string | null> {
    const r = await this.maintenance.query('SELECT created_at AS at FROM visits ORDER BY created_at LIMIT 1');
    return r.rows[0] ? new Date(r.rows[0].at as string).toISOString() : null;
  }

  async silences(from: string, to: string, minHours: number): Promise<Silence[]> {
    const lo = new Date(riyadhStart(from) - 3 * DAY_MS);
    const hi = new Date(riyadhStart(to) + 4 * DAY_MS);
    const r = await this.maintenance.query(
      `SELECT at, coalesce(next, now()) AS next FROM (
         SELECT created_at AS at, lead(created_at) OVER (ORDER BY created_at) AS next FROM visits WHERE created_at >= $1 AND created_at < $2) t
        WHERE coalesce(next, least(now(), $2::timestamptz)) - at >= $3::int * interval '1 hour' ORDER BY at`,
      [lo, hi, minHours],
    );
    return r.rows
      .map((x) => ({ from: new Date(x.at as string).toISOString(), to: new Date(Math.min(Date.now(), new Date(x.next as string).getTime())).toISOString() }))
      .filter((g) => Date.parse(g.to) > riyadhStart(from) && Date.parse(g.from) < riyadhStart(to) + DAY_MS);
  }
}
