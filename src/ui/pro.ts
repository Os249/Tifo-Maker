/**
 * Pro in the interface: the crown, the counts and the words for "back on
 * Sunday", and the countdown chip. The sheets (the gift, the export choice,
 * what Pro adds) are ui/proSheets.ts, loaded when one first opens.
 *
 * Everything here SHOWS what /api/pro says; nothing here decides. A page that
 * edits this module can make a crown disappear or a sheet say "yes", and the
 * server still refuses anything Pro the account does not hold.
 */
import './pro.css';
import { escapeHtml } from '../core/escape';
import { fetchPro, isSignedIn, type Allowance, type ProPlan, type ProState } from '../net/api';
import { getLang, localPath, onLangChange, t, tv } from './i18n';
import { CROWN_SVG } from './crown';

/** The crown: the one mark for everything Pro (its own module, so a page can show it without the rest of Pro). */
export { CROWN_SVG };

/** "♛ Pro" / "♛ برو"; the crown alone (with a spoken name) on a small thumbnail. */
export function proChipHtml(opts: { icon?: boolean; quiet?: boolean } = {}): string {
  const cls = `pro-chip${opts.icon ? ' icon' : ''}${opts.quiet ? ' quiet' : ''}`;
  return opts.icon
    ? `<span class="${cls}" role="img" aria-label="${escapeHtml(t('pro.chip'))}">${CROWN_SVG}</span>`
    : `<span class="${cls}">${CROWN_SVG}<span>${escapeHtml(t('pro.chip'))}</span></span>`;
}


export function proChip(opts: { icon?: boolean; quiet?: boolean } = {}): HTMLElement {
  const box = document.createElement('span');
  box.innerHTML = proChipHtml(opts);
  return box.firstElementChild as HTMLElement;
}

// ------------------------------------------------------------- the words ---

const DAY = 24 * 60 * 60 * 1000;

/** A date and time in the reader's language, with Western digits and the Gregorian calendar. */
export function whenDate(iso: string, withTime = true): string {
  const loc = getLang() === 'ar' ? 'ar-u-ca-gregory-nu-latn' : 'en-GB';
  return new Intl.DateTimeFormat(loc, {
    weekday: 'long', day: 'numeric', month: 'short',
    ...(withTime ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}),
  }).format(new Date(iso));
}

/** When a pass ends: the day and time while it is near, the day and year when it is months off. */
export function endsText(iso: string, now = Date.now()): string {
  return Date.parse(iso) - now > 14 * DAY ? whenDay(iso) : whenDate(iso);
}

/** A day far enough off to need its year: "31 May 2027" / "31 مايو 2027". */
export function whenDay(iso: string): string {
  const loc = getLang() === 'ar' ? 'ar-u-ca-gregory-nu-latn' : 'en-GB';
  return new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));
}

/** "in 2 days", "in 5 hours", "tomorrow", in the reader's language. */
export function inTime(iso: string, now = Date.now()): string {
  const ms = Date.parse(iso) - now;
  if (ms <= 60_000) return t('pro.when.now');
  const mins = Math.ceil(ms / 60_000);
  if (mins < 60) return tv('pro.when.minutes', { n: mins });
  const hours = Math.round(ms / 3_600_000);
  if (hours < 24) {
    if (hours <= 1) return t('pro.when.hour1');
    if (hours === 2) return t('pro.when.hours2');
    // Arabic counts 3 to 10 with a plural noun and 11 up with a singular one.
    return tv(hours > 10 ? 'pro.when.hoursMany' : 'pro.when.hours', { n: hours });
  }
  const days = Math.round(ms / DAY);
  if (days === 1) return t('pro.when.tomorrow');
  if (days === 2) return t('pro.when.days2');
  return tv(days > 10 ? 'pro.when.daysMany' : 'pro.when.days', { n: days });
}

/** When an allowance comes back: "on Sunday, in 2 days" for a week, "tomorrow" for a day. */
export function backWhen(a: Pick<Allowance, 'period' | 'resetAt'>, now = Date.now()): string {
  if (a.period === 'day') return inTime(a.resetAt, now);
  const loc = getLang() === 'ar' ? 'ar-u-ca-gregory-nu-latn' : 'en-GB';
  const day = new Intl.DateTimeFormat(loc, { weekday: 'long' }).format(new Date(a.resetAt));
  return tv('pro.when.onDay', { day, in: inTime(a.resetAt, now) });
}

/** "designs" / "تصاميم", "smart cut-outs" / "قص ذكي", by kind. */
export function kindName(kind: Allowance['kind']): string {
  return t(`pro.kind.${kind}`);
}

/** One of them: "design" / "تصميم". */
export function kindOne(kind: Allowance['kind']): string {
  return t(`pro.kind1.${kind}`);
}

/** "That's all 15 designs for today" / "You've used this week's smart cut-out". */
export function limitTitle(a: Pick<Allowance, 'kind' | 'period' | 'limit'>): string {
  return a.limit === 1
    ? tv(`pro.limit1.${a.period}`, { what: kindOne(a.kind) })
    : tv(`pro.limit.${a.period}`, { limit: a.limit, what: kindName(a.kind) });
}

/** "They come back on Sunday (in 2 days)." */
export function limitBack(a: Pick<Allowance, 'period' | 'resetAt' | 'limit'>): string {
  return tv(a.limit === 1 ? 'pro.limit.backOne' : 'pro.limit.back', { when: backWhen(a) });
}

/** The quota line under the AI buttons: what is left and when it comes back. */
export function allowanceLine(a: Allowance, plan: ProPlan | undefined): string {
  if (a.remaining <= 0) return tv('pro.q.none', { what: kindName(a.kind), when: backWhen(a) });
  const per = t(`pro.per.${a.period}`);
  const base =
    a.remaining === 1 && a.limit > 1
      ? tv('pro.q.last', { what: kindOne(a.kind), per })
      : tv('pro.q.left', { n: a.remaining, limit: a.limit, what: kindName(a.kind), per });
  return plan && plan !== 'free' ? `${t('pro.chip')} · ${base}` : base;
}

// --------------------------------------------------------- the countdown ---

/** "Pro · 5 days left" for a pass that is running, or null. */
export function chipText(state: ProState, now = Date.now()): string | null {
  if (!state.live || !state.pass || !state.plan || state.plan === 'free') return null;
  const left = Date.parse(state.pass.endsAt) - now;
  if (left <= 0) return null;
  if (left < DAY) {
    const h = Math.max(1, Math.ceil(left / 3_600_000));
    return h <= 1 ? t('pro.chip.lastHour') : tv('pro.chip.hours', { n: h });
  }
  const days = Math.ceil(left / DAY);
  if (days > 14) return tv('pro.chip.until', { date: whenDay(state.pass.endsAt) });
  if (days === 1) return t('pro.chip.day1');
  if (days === 2) return t('pro.chip.days2');
  return tv(days > 10 ? 'pro.chip.daysMany' : 'pro.chip.days', { n: days });
}

/**
 * The header's "Pro · soon" link says just "Pro" once Pro is on sale to this
 * visitor. When it is on sale to everyone the server already sends the page
 * that way (routes.ts pagesOf); this covers an account that can buy before
 * that (the owner's preview).
 */
export function proNavOnSale(state: ProState | null): void {
  if (!state?.offer?.paymentsOpen) return;
  document.querySelectorAll<HTMLElement>('[data-i18n="nav.proSoon"]').forEach((el) => {
    el.setAttribute('data-i18n', 'nav.pro');
    el.textContent = t('nav.pro');
  });
}

/**
 * The automatic gift's two moments (22 Nov 2026), from whatever page first
 * learns of them: the welcome while a gift that started by itself has not been
 * shown, and the end card once it has run out; and the rating question once
 * any Pro has ended (ProState.rate). Each is said once (the server
 * remembers), in one place: the sheets are ui/proSheets.ts, loaded only now.
 * A page asks at most once per load; a sheet that finds another first-run
 * layer up does nothing, and the next page load asks again.
 */
let momentAsked = false;
export function giftMoment(state: ProState | null): void {
  const g = state?.live ? state.gift : undefined;
  if (!state?.live || momentAsked) return;
  const welcome = g?.state === 'active' && g.welcome === true;
  const ended = g?.state === 'used' && g.endCard === true && state.plan === 'free';
  // Pro has ended and the account has not rated it (28 Nov 2026): asked once, on a visit of its own, never with the end card.
  const rate = !welcome && !ended && !!state.rate && state.plan === 'free';
  if (!welcome && !ended && !rate) return;
  momentAsked = true;
  // A beat after the page settles, so it never lands on top of the page's own first paint.
  window.setTimeout(() => {
    void import('./proSheets')
      .then((m) => (welcome ? m.openWelcomeSheet(state!) : ended ? m.openGiftEndSheet(state!) : m.openRatingSheet(state!)))
      .then(() => { if (!document.querySelector('[data-pro-welcome], [data-pro-gift-end], [data-pro-rate]')) momentAsked = false; })
      .catch(() => { momentAsked = false; });
  }, 1200);
}

/** A moment as a fan in Saudi Arabia reads it, whatever the device's clock: "4 December 2026, 12:00". */
export function whenRiyadh(iso: string, time = true): string {
  return new Intl.DateTimeFormat(getLang() === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', {
    timeZone: 'Asia/Riyadh', day: 'numeric', month: 'long', year: 'numeric',
    ...(time ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}),
  }).format(new Date(iso));
}

/** A price as it is written: 19 or 13.99, never 13.9. */
export const money = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/**
 * Keep a countdown chip in `host`, before `before` when given. Hidden unless
 * a pass is running. Follows sign-in, a gift accepted elsewhere on the page,
 * and the clock (once a minute).
 */
export function mountProChip(host: HTMLElement, before?: Element | null): void {
  const a = document.createElement('a');
  a.className = 'pro-head-chip';
  a.hidden = true;
  a.href = localPath('/account') + '#pro';
  host.insertBefore(a, before ?? null);
  let state: ProState | null = null;
  const paint = (): void => {
    const text = state ? chipText(state) : null;
    a.hidden = !text;
    if (text) a.innerHTML = `${CROWN_SVG}<span>${escapeHtml(text)}</span>`;
    a.title = text && state?.pass ? tv('pro.ends', { date: endsText(state.pass.endsAt) }) : '';
  };
  const load = async (fresh = false): Promise<void> => {
    // Signed out there is no pass to count down: no request at all.
    state = isSignedIn() ? await fetchPro(fresh).catch(() => null) : null;
    proNavOnSale(state);
    paint();
    giftMoment(state);
  };
  void load();
  window.addEventListener('tifo:pro', () => void load(true));
  window.addEventListener('tifo:auth', () => void load(true));
  onLangChange(paint);
  window.setInterval(paint, 60_000);
}
