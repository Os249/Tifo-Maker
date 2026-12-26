/**
 * Is something the site depends on down, and does the owner know?
 *
 * On 24 December 2026 the database stopped for sixteen hours. The site kept
 * answering, every page that needs an account or the gallery failed, and
 * nobody was told: /health never touches the database, the security monitor's
 * alert needs twenty errors in ten minutes (a quiet night has fewer), and it
 * reads its own history from the database before it mails.
 *
 * So this monitor lives in memory only, and nothing it does needs the thing it
 * is watching:
 *
 *  - The database is asked for a real row every 15 s, on a connection of its
 *    own. Three misses in a row and it is down, two answers and it is back.
 *  - While it is down the pools refuse at once (db.ts, gatePool), so a page
 *    that can do without it opens straight away. Before, each one waited the
 *    pool's full 5 s first, or for ever on a connection that had gone silent.
 *  - Email and payments report how each real call went. Nothing is sent or
 *    charged to find out.
 *  - Alerts go out from here directly: a push to a phone (ntfy) and an email,
 *    two minutes in, again every half hour, and once when it is over.
 *
 * The same two channels carry one alert that is not about an outage: every
 * admin sign-in (adminSignIn, called by the security monitor).
 *
 * What it cannot see is itself: a server that is not running sends nothing.
 * That is the outside check's job (docs/outages.md).
 */
import type { EmailSender } from './email';

export type OutagePart = 'database' | 'email' | 'payments';

/** What GET /api/status answers. Public, so it names parts and times and nothing else. */
export interface OutageStatus {
  ok: boolean;
  down: OutagePart[];
  /** When the oldest of them started, ISO. */
  since: string | null;
  /** The owner has been told. The outside check speaks up when this stays false. */
  alerted: boolean;
  /** Work announced ahead: shown from a day before until it ends. */
  planned: TimeWindow | null;
  /** An outage that is over and still worth telling visitors about. */
  note: TimeWindow | null;
}

export interface TimeWindow { from: string; until: string }

/**
 * "from/until", or "from/until/shown until", as ISO times; null when it is
 * not that, or its time to be shown has passed or not come. Both kinds end by
 * themselves, so nobody has to remember to take a message down.
 */
export function timeWindow(value: string | undefined, now: number, leadMs = 0): TimeWindow | null {
  const [from, until, shown] = (value ?? '').trim().split('/').map((s) => Date.parse(s));
  const end = shown ?? until;
  if (!(from! < until!) || !(end! > now) || now < from! - leadMs) return null;
  return { from: new Date(from!).toISOString(), until: new Date(until!).toISOString() };
}

/** What the routes need of the monitor. */
export interface OutageView {
  databaseDown(): boolean;
  status(): OutageStatus;
}

export const PROBE_EVERY_MS = 15_000;
const MINUTE = 60_000;
/** Shorter blips than this are logged, never sent to a phone. */
export const ALERT_AFTER_MS = 2 * MINUTE;
export const REMIND_EVERY_MS = 30 * MINUTE;
const MISSES_TO_DOWN = 3;
const ANSWERS_TO_UP = 2;
/** Failed calls in a row before email or payments count as down. Few payments are made, so two is already a pattern. */
const FAULTS_TO_DOWN: Record<Exclude<OutagePart, 'database'>, number> = { email: 3, payments: 2 };
/** With no new failure for this long, email or payments stop counting as down: nobody has tried since. */
const FAULT_FORGOTTEN_MS = 30 * MINUTE;
/** After a try where every channel failed. */
const RETRY_ALERT_MS = MINUTE;
const CHANNEL_TIMEOUT_MS = 10_000;

interface PartState {
  down: boolean;
  /** The first failure of the current run. */
  since: number;
  misses: number;
  answers: number;
  lastFault: number;
  /** Last alert that got through, and last one tried. */
  told: number | null;
  tried: number | null;
  /** Over, and the "it's back" message has not got through yet. */
  over: { since: number; until: number; quiet: boolean; tries: number } | null;
}

const WORDS: Record<OutagePart, { down: string; effect: string; look: string }> = {
  database: {
    down: 'The database is not answering',
    effect: 'Sign-in, the community page and saved projects do not load.',
    look: 'Open Railway, then the Postgres service, and check that it is running.',
  },
  email: {
    down: 'Emails are not going out',
    effect: 'Sign-up codes and password resets do not arrive.',
    look: 'Open Resend and check the domain, the key and the daily limit.',
  },
  payments: {
    down: 'Moyasar is not answering',
    effect: 'Nobody can buy Pro, and new payments are not confirmed.',
    look: 'Check the Moyasar dashboard, and the MOYASAR settings in Railway.',
  },
};

export interface OutageOptions {
  /** Resolves when the database answered, rejects when it did not. */
  probe: () => Promise<void>;
  /** Run once when the database is found to be down: lets go of requests still waiting for it. */
  onDatabaseDown?: () => void;
  sender?: EmailSender;
  alertTo?: string;
  /** The ntfy topic's address. Whoever knows it can read the alerts and send their own, so it is never logged. */
  pushUrl?: string;
  publicUrl?: string;
  /** "from/until": planned work, announced a day ahead. */
  planned?: string;
  /** "from/until/shown until": the last outage, told to visitors for a while after. */
  note?: string;
  now?: () => number;
  fetch?: typeof fetch;
  log?: (message: string) => void;
  /** 0: the tests call tick() themselves. */
  everyMs?: number;
}

/** "16 h 57 min", "4 min", "less than a minute". */
export function howLong(ms: number): string {
  const min = Math.round(ms / MINUTE);
  if (min < 1) return 'less than a minute';
  const h = Math.floor(min / 60);
  return h ? `${h} h${min % 60 ? ` ${min % 60} min` : ''}` : `${min} min`;
}

/** The time in Riyadh, where the owner reads it: "Thu 5:18 PM". */
const clock = (t: number): string =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Riyadh', weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(t).replace(/\u202f/g, ' ');

/** An ntfy topic address split for its JSON API, or null when it is not one. */
export function pushTarget(url: string | undefined): { server: string; topic: string } | null {
  try {
    const u = new URL((url ?? '').trim());
    const topic = u.pathname.replace(/^\/+|\/+$/g, '');
    if (u.protocol !== 'https:' || !/^[A-Za-z0-9_-]{16,64}$/.test(topic)) return null;
    return { server: `${u.origin}/`, topic };
  } catch {
    return null;
  }
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> => {
  let timer: NodeJS.Timeout;
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timed out')), ms);
      timer.unref();
    }),
  ]).finally(() => clearTimeout(timer));
};

export class OutageMonitor implements OutageView {
  private readonly parts: Record<OutagePart, PartState>;
  private readonly push: { server: string; topic: string } | null;
  private readonly alertTo: string | null;
  private readonly publicUrl: string;
  private readonly now: () => number;
  private readonly fetchFn: typeof fetch;
  private readonly log: (message: string) => void;
  private timer: NodeJS.Timeout | null = null;
  private probing = false;
  private telling: Promise<void> | null = null;

  constructor(private readonly opts: OutageOptions) {
    const fresh = (): PartState => ({ down: false, since: 0, misses: 0, answers: 0, lastFault: 0, told: null, tried: null, over: null });
    this.parts = { database: fresh(), email: fresh(), payments: fresh() };
    this.push = pushTarget(opts.pushUrl);
    this.alertTo = opts.alertTo?.trim() || null;
    this.publicUrl = (opts.publicUrl ?? 'https://tifomaker.org').replace(/\/+$/, '');
    this.now = opts.now ?? Date.now;
    this.fetchFn = opts.fetch ?? fetch;
    this.log = opts.log ?? ((m) => console.error(m));
    if (opts.pushUrl?.trim() && !this.push) {
      this.log('[tifo] OUTAGE_PUSH_URL is not used: it must be https:// with a topic of 16 to 64 letters, digits, - or _.');
    }
  }

  get channels(): { push: boolean; email: boolean } {
    return { push: !!this.push, email: !!(this.alertTo && this.opts.sender) };
  }

  start(): this {
    const every = this.opts.everyMs ?? PROBE_EVERY_MS;
    if (every > 0 && !this.timer) {
      this.timer = setInterval(() => void this.tick(), every);
      this.timer.unref();
    }
    return this;
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  databaseDown(): boolean {
    return this.parts.database.down;
  }

  status(): OutageStatus {
    const down = this.downParts();
    return {
      ok: down.length === 0,
      down,
      since: down.length ? new Date(Math.min(...down.map((p) => this.parts[p].since))).toISOString() : null,
      alerted: down.length > 0 && down.every((p) => this.parts[p].told !== null),
      planned: timeWindow(this.opts.planned, this.now(), 24 * 60 * MINUTE),
      note: timeWindow(this.opts.note, this.now()),
    };
  }

  /** One look at everything. Never throws, and never waits for an alert to be delivered. */
  async tick(): Promise<void> {
    if (!this.probing) {
      this.probing = true;
      try {
        await this.opts.probe();
        this.answered('database');
      } catch {
        this.missed('database', MISSES_TO_DOWN);
      } finally {
        this.probing = false;
      }
    }
    for (const part of ['email', 'payments'] as const) {
      const s = this.parts[part];
      if ((s.down || s.misses) && this.now() - s.lastFault >= FAULT_FORGOTTEN_MS) this.recovered(part, true);
    }
    this.tellOwner();
  }

  /** How a real email or a real call to Moyasar went. */
  report(part: Exclude<OutagePart, 'database'>, ok: boolean): void {
    if (ok) this.recovered(part, false);
    else this.missed(part, FAULTS_TO_DOWN[part]);
  }

  /** A message that says it is a test, on the phone channel. Answers whether it was accepted. */
  async sendTest(): Promise<boolean> {
    if (!this.push) return false;
    return this.sendPush('Tifo Maker alerts are on', 'This is a test. If the site stops working, the alert arrives here like this one.', 4, 'white_check_mark').then(() => true, () => false);
  }

  /**
   * Someone is in the admin dashboard: with the password, or as `account`, an
   * ADMIN_USERNAMES account (soc.ts decides when). Sent at once, every time and
   * on both channels: the owner is the one person who knows whose sign-in it was.
   * It carries no address and no session. Never throws; answers whether it went.
   */
  async adminSignIn(account: string | null = null): Promise<boolean> {
    if (!this.push && !this.channels.email) return false;
    const at = `${clock(this.now())}, Saudi time`;
    return this.tell(
      'Tifo Maker: admin sign-in',
      account
        ? `The account ${account} opened the admin tools on ${at}.\nIf this was you, there is nothing to do. If it was not, reset that account's password now, then look at the audit trail on the Security tab.`
        : `Someone signed in to the admin dashboard with the admin password on ${at}.\nIf this was you, there is nothing to do. If it was not, change AI_ADMIN_PASSWORD in Railway now. That ends every admin session.`,
      4,
      'key',
      { path: '/admin#security', lost: 'an admin sign-in alert did not go out on any channel; the sign-in is in the audit trail' },
    );
  }

  /** Waits for alerts on their way out (tests, shutdown). */
  async settled(): Promise<void> {
    while (this.telling) await this.telling;
  }

  // ---- internals ----

  private downParts(): OutagePart[] {
    return (Object.keys(this.parts) as OutagePart[]).filter((p) => this.parts[p].down);
  }

  private missed(part: OutagePart, limit: number): void {
    const s = this.parts[part];
    const now = this.now();
    s.answers = 0;
    s.lastFault = now;
    if (s.misses++ === 0 && !s.down) s.since = now;
    if (!s.down && s.misses >= limit) {
      s.down = true;
      s.told = s.tried = s.over = null;
      this.log(`[tifo] OUTAGE: ${WORDS[part].down.toLowerCase()} (since ${new Date(s.since).toISOString()})`);
      if (part === 'database') this.opts.onDatabaseDown?.();
    }
  }

  private answered(part: OutagePart): void {
    const s = this.parts[part];
    s.misses = 0;
    if (s.down && ++s.answers >= ANSWERS_TO_UP) this.recovered(part, false);
  }

  private recovered(part: OutagePart, quiet: boolean): void {
    const s = this.parts[part];
    s.misses = 0;
    if (!s.down) return;
    s.down = false;
    const until = this.now();
    this.log(`[tifo] OUTAGE over: ${part}, after ${howLong(until - s.since)}`);
    // Nobody was told it was down, so nobody needs to hear it is back.
    if (s.told !== null) s.over = { since: s.since, until, quiet, tries: 0 };
  }

  private tellOwner(): void {
    if (this.telling || (!this.push && !this.channels.email)) return;
    const now = this.now();
    const due: (() => Promise<void>)[] = [];
    for (const part of Object.keys(this.parts) as OutagePart[]) {
      const s = this.parts[part];
      if (s.over) {
        const over = s.over;
        due.push(async () => {
          const sent = await this.tell(
            over.quiet ? `Tifo Maker: no new ${part} failures` : `Tifo Maker: ${part} is back`,
            over.quiet
              ? `Nothing has failed for 30 minutes, but nothing has gone through either. It started ${clock(over.since)}.`
              : `It was down for ${howLong(over.until - over.since)}, from ${clock(over.since)} to ${clock(over.until)}, Saudi time.`,
            3,
            'white_check_mark',
          );
          if ((sent || ++over.tries >= 5) && s.over === over) s.over = null;
        });
        continue;
      }
      if (!s.down || now - s.since < ALERT_AFTER_MS) continue;
      if (s.tried !== null && now - s.tried < RETRY_ALERT_MS) continue;
      if (s.told !== null && now - s.told < REMIND_EVERY_MS) continue;
      const again = s.told !== null;
      const since = s.since;
      s.tried = now;
      due.push(async () => {
        const w = WORDS[part];
        const sent = await this.tell(
          again ? `Still down after ${howLong(now - since)}: ${part}` : `Tifo Maker: ${w.down.toLowerCase()}`,
          `${w.effect} Down since ${clock(since)}, Saudi time.\n${w.look}`,
          again ? 4 : 5,
          'rotating_light',
        );
        if (sent && s.down && s.since === since) s.told = now;
      });
    }
    if (!due.length) return;
    this.telling = (async () => {
      for (const send of due) await send();
    })().finally(() => { this.telling = null; });
  }

  /** Both channels at once. True when at least one took the message. */
  private async tell(
    title: string, message: string, priority: number, tag: string,
    { path = '', lost = 'OUTAGE: the alert did not go out on any channel; trying again in a minute' } = {},
  ): Promise<boolean> {
    const tries: Promise<void>[] = [];
    if (this.push) tries.push(this.sendPush(title, message, priority, tag, path));
    if (this.alertTo && this.opts.sender) {
      const text = `${message}\n\n${this.publicUrl}${path}`;
      const html = `<div style="font:16px/1.5 system-ui,sans-serif">${text.split('\n').map((l) => l.replace(/&/g, '&amp;').replace(/</g, '&lt;')).join('<br>')}</div>`;
      tries.push(withTimeout(this.opts.sender.send({ to: this.alertTo, subject: title, html, text }), CHANNEL_TIMEOUT_MS));
    }
    const done = await Promise.allSettled(tries);
    const sent = done.some((d) => d.status === 'fulfilled');
    if (!sent) this.log(`[tifo] ${lost}`);
    return sent;
  }

  private async sendPush(title: string, message: string, priority: number, tag: string, path = ''): Promise<void> {
    if (!this.push) throw new Error('no push channel');
    // The topic is in the body, not the address, so no error message can carry it into a log.
    const res = await this.fetchFn(this.push.server, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ topic: this.push.topic, title, message, priority, tags: [tag], click: this.publicUrl + path }),
      signal: AbortSignal.timeout(CHANNEL_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`push refused: ${res.status}`);
  }
}
