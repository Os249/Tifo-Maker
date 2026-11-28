/**
 * Pro's sheets: the gift, what Pro adds, a confirm, and the export choice.
 *
 * Its own module, loaded the first time a sheet opens: the editor's start
 * carries the crown, the counts and the countdown (ui/pro.ts), not the words
 * of sheets most visits never open (e2e-pages-load counts the strings at start).
 *
 * Like the rest of Pro in the interface, a sheet SHOWS what /api/pro says and
 * asks the server to act; it decides nothing.
 */
import { escapeHtml } from '../core/escape';
import { acceptProGift, giftEndSeen, giftWelcomed, markGiftSeen, notifyPro, proRatingAsked, sendProRating, type ProOffer, type ProState } from '../net/api';
import { track } from '../net/analytics';
import { getPressed, offerSeen, proLink, type ProPlace } from './proWhere';
import { madeList } from './proUse';
import { containDialog } from './dialogFocus';
import { getLang, localPath, t, tv } from './i18n';
import { STAR_SVG } from './star';
import { CROWN_SVG, money, whenDate } from './pro';
import type { BothWays } from './proGate';
import { otherPlansHtml, plansListed, wirePlanList } from './proPlanList';

const DAY = 24 * 60 * 60 * 1000;

// ------------------------------------------------------------- the sheet ---

interface Sheet {
  root: HTMLElement;
  body: HTMLElement;
  close: () => void;
  closed: Promise<void>;
}

/** One sheet at a time: a modal on a desktop, a bottom sheet on a phone. */
let open: Sheet | null = null;

function openSheet(html: string): Sheet {
  open?.close();
  const root = document.createElement('div');
  root.className = 'pro-sheet-backdrop';
  root.innerHTML =
    `<div class="pro-sheet" role="dialog" aria-modal="true">` +
    `<button type="button" class="pro-sheet-close" aria-label="${escapeHtml(t('common.close'))}">&times;</button>` +
    `<div class="pro-sheet-body">${html}</div></div>`;
  document.body.appendChild(root);
  let done: () => void = () => {};
  const closed = new Promise<void>((r) => { done = r; });
  let finished = false;
  const close = (): void => {
    if (finished) return;
    finished = true;
    release();
    if (open === sheet) open = null;
    // Closes quicker than it opened, and never waits on reduced motion.
    root.classList.add('closing');
    const gone = (): void => { root.remove(); done(); };
    const ms = parseFloat(getComputedStyle(root).animationDuration || '0') * 1000;
    if (ms > 0) setTimeout(gone, ms); else gone();
  };
  const release = containDialog(root, close);
  root.addEventListener('mousedown', (e) => { if (e.target === root) close(); });
  root.querySelector('.pro-sheet-close')!.addEventListener('click', close);
  const sheet: Sheet = { root, body: root.querySelector('.pro-sheet-body') as HTMLElement, close, closed };
  open = sheet;
  return sheet;
}

const mark = (): string => `<div class="pro-sheet-mark" aria-hidden="true">${CROWN_SVG}</div>`;

function perksHtml(keys: string[]): string {
  return `<ul class="pro-perks">${keys.map((k) => `<li>${CROWN_SVG}<span>${escapeHtml(t(k))}</span></li>`).join('')}</ul>`;
}
/** What Pro adds, in the order the sheets list it (the 7-day gift is all of Pro). */
const GIFT_PERKS = [
  'pro.perk.ai', 'pro.perk.cutout', 'pro.perk.polish', 'pro.perk.mark', 'pro.perk.video', 'pro.perk.styles', 'pro.perk.kit', 'pro.perk.noLimits',
];

/**
 * Only what Pro really adds. An allowance Pro gives no more of than Free
 * (server/src/proPlan AI_ON_PRO and PHOTO_ON_PRO) is not a perk: more AI
 * designs and "no limit cards" go while designs are off the list, and the
 * Polish line says "and stadium photos" only while Pro gives more photos.
 */
function perksOf(keys: string[], st?: ProState | null): string[] {
  const lim = st?.offer?.limits;
  const more = (k: 'std' | 'critique' | 'photo'): boolean => !lim || JSON.stringify(lim.pro[k]) !== JSON.stringify(lim.free[k]);
  // A kind the server says not to list (server/src/proPlan.ts UNLISTED: the smart cut-out, 19 Nov 2026).
  const unlisted = st?.offer?.unlisted ?? st?.soon?.unlisted ?? [];
  return keys.flatMap((k) => {
    if (k === 'pro.perk.cutout') return unlisted.includes('cutout') ? [] : [k];
    if (k === 'pro.perk.ai' || k === 'pro.perk.noLimits') return more('std') ? [k] : [];
    if (k !== 'pro.perk.polish') return [k];
    // The line is AI Critique's now (it took Polish's place, 18 Nov 2026); its key keeps the old name.
    if (!more('critique')) return [];
    return more('photo') ? [k] : ['qp.perk.polish'];
  });
}

/**
 * Accept the 7-day gift. Shows when it would end if started now, and starts
 * it only on the button. Resolves true when the gift is running.
 */
export function openGiftSheet(state?: ProState | null): Promise<boolean> {
  const days = state?.gift && 'days' in state.gift ? state.gift.days : 7;
  markGiftSeen();
  const endsIfNow = new Date(Date.now() + days * DAY).toISOString();
  const sheet = openSheet(
    mark() +
    `<h2>${escapeHtml(tv('gift.sheetTitle', { n: days }))}</h2>` +
    `<p>${escapeHtml(t('gift.sheetLead'))}</p>` +
    perksHtml(perksOf(GIFT_PERKS, state)) +
    `<p>${escapeHtml(t('gift.endsIfNow'))} <span class="pro-when">${escapeHtml(whenDate(endsIfNow))}</span>.</p>` +
    `<div class="pro-actions">` +
    `<button type="button" class="pro-primary" data-act="start">${escapeHtml(tv('gift.start', { n: days }))}</button>` +
    `<button type="button" class="pro-text-btn" data-act="later">${escapeHtml(t('pro.act.notNow'))}</button>` +
    `</div><p class="pro-note" role="status" aria-live="polite"></p>`,
  );
  return new Promise<boolean>((resolve) => {
    let started = false;
    void sheet.closed.then(() => resolve(started));
    const note = sheet.body.querySelector('.pro-note') as HTMLElement;
    sheet.body.querySelector('[data-act="later"]')!.addEventListener('click', sheet.close);
    const go = sheet.body.querySelector('[data-act="start"]') as HTMLButtonElement;
    go.addEventListener('click', async () => {
      go.disabled = true;
      note.textContent = t('gift.starting');
      const r = await acceptProGift();
      if (!r.ok) {
        go.disabled = false;
        note.textContent = t(r.reason === 'used' ? 'gift.used' : r.status === 403 ? 'gift.verify' : 'gift.failed');
        return;
      }
      started = true;
      track('gift_accepted');
      sheet.body.innerHTML =
        mark() +
        `<h2>${escapeHtml(t('gift.startedTitle'))}</h2>` +
        `<p>${escapeHtml(t('gift.startedBody'))} <span class="pro-when">${escapeHtml(whenDate(r.endsAt))}</span>.</p>` +
        `<div class="pro-actions"><button type="button" class="pro-primary" data-act="done">${escapeHtml(t('gift.startedGo'))}</button></div>`;
      const done = sheet.body.querySelector('[data-act="done"]') as HTMLButtonElement;
      done.addEventListener('click', sheet.close);
      done.focus();
    });
  });
}

/** The one plan's price in one line, from the server's offer. */
export function priceLine(offer: ProOffer): string {
  return tv(offer.autoRenew ? 'pro.priceLineRenew' : 'pro.priceLine', { price: money(offer.monthly.price), days: offer.monthly.days });
}

/** The match pass in one quiet line that is also the way to it, while it is sold; otherwise nothing. */
function matchLine(offer: ProOffer | undefined, place: ProPlace): string {
  // Where the sheets name every plan on sale (PRO_THREE_PLANS): the match pass and the year, with their prices and lengths.
  if (plansListed(offer)) return otherPlansHtml(offer, place);
  const m = offer?.paymentsOpen ? offer.match : undefined;
  if (!m) return '';
  return `<a class="pro-text-btn" data-act="match" href="${escapeHtml(proLink(place, 'match'))}">${escapeHtml(tv('pro.matchLine', { hours: m.hours, price: money(m.price) }))}</a>`;
}

/** Get Pro and the match pass link in a sheet count as "pressed Get Pro" at this place. */
function wireGet(sheet: Sheet, place: ProPlace, offer?: ProOffer): void {
  sheet.body.querySelectorAll('[data-act="get"], [data-act="match"]').forEach((a) => a.addEventListener('click', () => getPressed(place)));
  // The plans named on the sheet: shown here, and which one was pressed.
  wirePlanList(sheet.body, offer, place);
}

/** The month's own button on a sheet: "Get Pro for SAR 9.99", or "Get the month" where the other plans are named beside it. */
function monthLabel(offer: ProOffer, keep = false): string {
  const price = money(offer.monthly.price);
  return plansListed(offer) ? tv(keep ? 'pl.month.keep' : 'pl.month.get', { price }) : tv(keep ? 'ge.keepBtn' : 'pro.act.getPro', { price });
}

// -------------------------------------------------- the automatic gift ---

/** Whether another first-run layer is up: a sheet of ours waits its turn rather than stack on one. */
const busyScreen = (): boolean => !!document.querySelector('.tour-overlay, .news-card, .mds-overlay, [data-post-sheet], .pm-nudge, .pro-sheet-backdrop, .auth-backdrop, .onb-overlay');

/**
 * Open the editor's export panel with the vertical video picked: the one
 * thing the welcome points at. Only in the editor; false anywhere else.
 */
function showVertical(): boolean {
  const rail = document.getElementById('rail-anim');
  if (!rail) return false;
  const more = document.querySelector<HTMLElement>('.m-tab[data-tab="more"]');
  const pick = (): void => {
    const size = document.getElementById('sx-size') as HTMLSelectElement | null;
    if (!size) return;
    size.value = 'vertical';
    size.dispatchEvent(new Event('change', { bubbles: true }));
    size.scrollIntoView({ block: 'center' });
  };
  if (more && more.getClientRects().length) {
    // A phone: the export is behind More, then the film tile.
    more.click();
    window.setTimeout(() => {
      document.querySelector<HTMLElement>('.m-tool:has(.ti-movie)')?.click();
      window.setTimeout(pick, 200);
    }, 60);
  } else {
    rail.click();
    window.setTimeout(pick, 200);
  }
  return true;
}

/**
 * The welcome: Pro is on for 7 days, by itself. Said once, calmly, with the
 * one thing to try first. The box (never ticked for anyone) asks whether Pro's
 * news and offers may come by email; closing the sheet any way keeps the
 * answer and marks the welcome as shown, on every device.
 */
export function openWelcomeSheet(state: ProState): Promise<void> {
  const g = state.gift;
  if (!g || g.state !== 'active' || busyScreen()) return Promise.resolve();
  const inEditor = !!document.getElementById('rail-anim');
  const sheet = openSheet(
    mark() +
    `<h2>${escapeHtml(tv('gw.title', { n: g.days }))}</h2>` +
    `<p>${escapeHtml(t('gw.lead'))} <span class="pro-when">${escapeHtml(whenDate(g.endsAt))}</span>.</p>` +
    `<div class="pro-try"><b>${escapeHtml(t('gw.tryTitle'))}</b><p>${escapeHtml(t(inEditor ? 'gw.try' : 'gw.tryOut'))}</p></div>` +
    `<label class="pro-option pro-mail-ok"><input type="checkbox" data-act="offers" /> <span>${escapeHtml(t('gw.offers'))}</span></label>` +
    `<div class="pro-actions">` +
    `<button type="button" class="pro-primary" data-act="go">${escapeHtml(t(inEditor ? 'gw.go' : 'gw.ok'))}</button>` +
    (inEditor ? `<button type="button" class="pro-text-btn" data-act="later">${escapeHtml(t('pro.act.notNow'))}</button>` : '') +
    `</div>`,
  );
  sheet.root.dataset.proWelcome = '1';
  track('gift_auto');
  track('gift_welcome');
  const box = sheet.body.querySelector('[data-act="offers"]') as HTMLInputElement;
  let go = false;
  (sheet.body.querySelector('[data-act="go"]') as HTMLButtonElement).addEventListener('click', () => { go = true; sheet.close(); });
  sheet.body.querySelector('[data-act="later"]')?.addEventListener('click', sheet.close);
  (sheet.body.querySelector('[data-act="go"]') as HTMLButtonElement).focus();
  return sheet.closed.then(async () => {
    await giftWelcomed(box.checked);
    if (go && inEditor) showVertical();
  });
}

/**
 * The gift ended: what they made with Pro, what stays theirs, what Pro did
 * that Free does not, and one blue way to keep it at the price it is now.
 * Shown once per gift; "Not now" is as easy as the button.
 */
export function openGiftEndSheet(state: ProState): Promise<void> {
  const g = state.gift;
  if (!g || g.state !== 'used' || !g.endCard || busyScreen()) return Promise.resolve();
  const offer = state.offer;
  const made = madeList(g.made?.items ?? {});
  const ai = g.made?.ai ?? 0;
  const lines = [...made, ...(ai > 0 ? [tv('ge.madeAi', { n: ai })] : [])];
  const sheet = openSheet(
    mark() +
    `<h2>${escapeHtml(tv('ge.title', { n: offer?.gift.days ?? 7 }))}</h2>` +
    (lines.length
      ? `<p><b>${escapeHtml(t('ge.madeTitle'))}</b></p><ul class="pro-items">${lines.map((l) => `<li>${CROWN_SVG}<span>${escapeHtml(l)}</span></li>`).join('')}</ul>`
      : '') +
    `<p>${escapeHtml(t('ge.keep'))}</p>` +
    `<p>${escapeHtml(t('ge.lose'))}</p>` +
    (offer?.paymentsOpen ? `<p>${escapeHtml(priceLine(offer))}</p>` : '') +
    `<div class="pro-actions">` +
    (offer?.paymentsOpen
      ? `<a class="pro-primary" data-act="get" href="${escapeHtml(proLink('giftend'))}">${escapeHtml(monthLabel(offer, true))}</a>` + matchLine(offer, 'giftend')
      : `<a class="pro-primary" href="${escapeHtml(localPath('/pro'))}">${escapeHtml(t('pro.act.seePage'))}</a>`) +
    `<button type="button" class="pro-text-btn" data-act="later">${escapeHtml(t('pro.act.notNow'))}</button>` +
    `</div>`,
  );
  sheet.root.dataset.proGiftEnd = '1';
  track('gift_end_seen');
  offerSeen('giftend');
  void giftEndSeen();
  wireGet(sheet, 'giftend', offer);
  sheet.body.querySelector('[data-act="later"]')!.addEventListener('click', sheet.close);
  return sheet.closed;
}

/**
 * Pro has ended: what does this account rate it? Stars, its own words if it
 * likes, and a box (never ticked for it) to let those words be shown on the
 * site with its username. Asked once per ended pass (the server remembers the
 * moment the sheet opens); "Not now" is as easy as sending. Nothing is sold
 * here.
 */
export function openRatingSheet(state: ProState): Promise<void> {
  if (!state.rate || busyScreen()) return Promise.resolve();
  const star = (n: number): string =>
    `<label class="pro-rate-star"><input type="radio" name="pro-rate" value="${n}" aria-label="${escapeHtml(tv('ra.star', { n }))}" />${STAR_SVG}</label>`;
  const sheet = openSheet(
    mark() +
    `<h2>${escapeHtml(t('ra.title'))}</h2>` +
    `<p>${escapeHtml(t('ra.lead'))}</p>` +
    `<fieldset class="pro-rate"><legend>${escapeHtml(t('ra.stars'))}</legend><div class="pro-rate-row">${[1, 2, 3, 4, 5].map(star).join('')}</div></fieldset>` +
    `<label class="pro-rate-why"><span>${escapeHtml(t('ra.why'))}</span>` +
    `<textarea rows="3" maxlength="280" dir="auto" placeholder="${escapeHtml(t('ra.whyPh'))}"></textarea></label>` +
    `<label class="pro-option pro-mail-ok"><input type="checkbox" data-act="show" /> <span>${escapeHtml(t('ra.show'))}</span></label>` +
    `<div class="pro-actions">` +
    `<button type="button" class="pro-primary" data-act="send">${escapeHtml(t('ra.send'))}</button>` +
    `<button type="button" class="pro-text-btn" data-act="later">${escapeHtml(t('pro.act.notNow'))}</button>` +
    `</div><p class="pro-note" role="status" aria-live="polite"></p>`,
  );
  sheet.root.dataset.proRate = '1';
  void proRatingAsked();
  const note = sheet.body.querySelector('.pro-note') as HTMLElement;
  const labels = [...sheet.body.querySelectorAll<HTMLLabelElement>('.pro-rate-star')];
  const text = sheet.body.querySelector('textarea') as HTMLTextAreaElement;
  const show = sheet.body.querySelector('[data-act="show"]') as HTMLInputElement;
  let stars = 0;
  labels.forEach((l, i) => l.querySelector('input')!.addEventListener('change', () => {
    stars = i + 1;
    labels.forEach((x, j) => x.classList.toggle('on', j < stars));
    note.textContent = '';
  }));
  sheet.body.querySelector('[data-act="later"]')!.addEventListener('click', sheet.close);
  const send = sheet.body.querySelector('[data-act="send"]') as HTMLButtonElement;
  send.addEventListener('click', async () => {
    if (!stars) {
      note.textContent = t('ra.pick');
      labels[0].querySelector('input')!.focus();
      return;
    }
    send.disabled = true;
    note.textContent = t('ra.sending');
    const ok = await sendProRating({ stars, comment: text.value, show: show.checked, lang: getLang() === 'ar' ? 'ar' : 'en' });
    if (!ok) {
      send.disabled = false;
      note.textContent = t('ra.failed');
      return;
    }
    track('pro_rated');
    sheet.body.innerHTML =
      mark() +
      `<h2>${escapeHtml(t('ra.thanksTitle'))}</h2>` +
      `<p role="status">${escapeHtml(t('ra.thanks'))}</p>` +
      `<div class="pro-actions"><button type="button" class="pro-primary" data-act="done">${escapeHtml(t('common.close'))}</button></div>`;
    const done = sheet.body.querySelector('[data-act="done"]') as HTMLButtonElement;
    done.addEventListener('click', sheet.close);
    done.focus();
  });
  return sheet.closed;
}

/**
 * What Pro adds, from a limit card or a crown: the perks, the prices, and the
 * one way forward that exists right now (until payments open, being told when
 * they do).
 */
export function openProSheet(state: ProState, opts: { title?: string; lead?: string; place?: ProPlace } = {}): Promise<void> {
  const place = opts.place ?? 'limit';
  const offer = state.offer;
  const notified = !!state.notified;
  const gift = state.gift?.state === 'offered';
  const sheet = openSheet(
    mark() +
    `<h2>${escapeHtml(opts.title ?? t('pro.sheet.whatTitle'))}</h2>` +
    `<p>${escapeHtml(opts.lead ?? t('pro.sheet.whatLead'))}</p>` +
    // The crown comes with any paid plan: where the plans are named, it is not said to be the month's.
    perksHtml(perksOf([...GIFT_PERKS, plansListed(offer) ? 'pl.perk.badge' : 'pro.perk.badge'], state)) +
    (offer ? `<p>${escapeHtml(priceLine(offer))}</p>` : '') +
    `<div class="pro-actions">` +
    (gift
      ? `<button type="button" class="pro-primary" data-act="gift">${escapeHtml(t('pro.act.useGift'))}</button>`
      : offer?.paymentsOpen
        ? `<a class="pro-primary" data-act="get" href="${escapeHtml(proLink(place))}">${escapeHtml(monthLabel(offer))}</a>` + matchLine(offer, place)
        : `<button type="button" class="pro-primary" data-act="notify" ${notified ? 'disabled' : ''}>${escapeHtml(t(notified ? 'pro.act.notified' : 'pro.act.notify'))}</button>`) +
    `<a class="pro-text-btn" href="${escapeHtml(localPath('/pro'))}">${escapeHtml(t('pro.act.seePage'))}</a>` +
    `</div><p class="pro-note" role="status" aria-live="polite"></p>`,
  );
  offerSeen(place);
  wireGet(sheet, place, offer);
  const note = sheet.body.querySelector('.pro-note') as HTMLElement;
  sheet.body.querySelector('[data-act="gift"]')?.addEventListener('click', () => {
    sheet.close();
    void openGiftSheet(state);
  });
  const notify = sheet.body.querySelector('[data-act="notify"]') as HTMLButtonElement | null;
  notify?.addEventListener('click', async () => {
    notify.disabled = true;
    if (await notifyPro()) {
      track('pro_notify');
      notify.textContent = t('pro.act.notified');
      note.textContent = t('pro.notify.done');
    } else {
      notify.disabled = false;
      note.textContent = t('pro.notify.failed');
    }
  });
  return sheet.closed;
}

/**
 * A short sheet: the crown, a title, a few lines and one blue step, with "Not
 * now" beside it. Resolves true when the step was pressed.
 */
export function openConfirmSheet(o: { title: string; lines: string[]; go: string; note?: string }): Promise<boolean> {
  const sheet = openSheet(
    mark() +
    `<h2>${escapeHtml(o.title)}</h2>` +
    o.lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('') +
    `<div class="pro-actions">` +
    `<button type="button" class="pro-primary" data-act="go">${escapeHtml(o.go)}</button>` +
    `<button type="button" class="pro-text-btn" data-act="later">${escapeHtml(t('pro.act.notNow'))}</button>` +
    `</div>` +
    (o.note ? `<p class="pro-note">${escapeHtml(o.note)}</p>` : ''),
  );
  return new Promise<boolean>((resolve) => {
    let ok = false;
    void sheet.closed.then(() => resolve(ok));
    const go = sheet.body.querySelector('[data-act="go"]') as HTMLButtonElement;
    go.addEventListener('click', () => { ok = true; sheet.close(); });
    sheet.body.querySelector('[data-act="later"]')!.addEventListener('click', sheet.close);
    go.focus();
  });
}

/** A picture at the sheet's size: no more pixels kept than the two small frames show. */
function thumbOf(src: HTMLCanvasElement): HTMLCanvasElement {
  const k = Math.min(1, 640 / Math.max(src.width, src.height, 1));
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(src.width * k));
  out.height = Math.max(1, Math.round(src.height * k));
  const g = out.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, out.width, out.height);
  out.setAttribute('role', 'img');
  return out;
}

/**
 * A Pro item stands between someone and an export. Three ways on, never a
 * dead end: the gift (when there is one), Pro, or the free version. With
 * `both`, the sheet shows the fan's own tifo as each: the free export and
 * the Pro one.
 */
export function openExportSheet(items: string[], state: ProState, both?: BothWays): Promise<'free' | null> {
  const gift = state.gift?.state === 'offered';
  const offer = state.offer;
  const notified = !!state.notified;
  // The fan's own tifo, both ways (proGate.ts BothWays): pictures, where the words alone were.
  const way = (id: 'free' | 'pro'): string =>
    `<figure class="pro-both-way" data-way="${id}"><div class="pro-both-pic" aria-busy="true"></div>` +
    `<figcaption>${id === 'pro' ? CROWN_SVG : ''}<span>${escapeHtml(t(id === 'pro' ? 'pro.both.pro' : 'pro.both.free'))}</span></figcaption></figure>`;
  const sheet = openSheet(
    mark() +
    `<h2>${escapeHtml(items.length === 1 ? t('pro.export.title1') : tv('pro.export.titleN', { n: items.length }))}</h2>` +
    (both ? `<div class="pro-both" role="group" aria-label="${escapeHtml(t('pro.both.label'))}">${way('free')}${way('pro')}</div>` : '') +
    `<ul class="pro-items">${items.map((i) => `<li>${CROWN_SVG}<span>${escapeHtml(i)}</span></li>`).join('')}</ul>` +
    `<p>${escapeHtml(t('pro.export.lead'))}</p>` +
    `<div class="pro-actions">` +
    (gift
      ? `<button type="button" class="pro-primary" data-act="gift">${escapeHtml(t('pro.act.useGift'))}</button>`
      : offer?.paymentsOpen
        ? `<a class="pro-primary" data-act="get" href="${escapeHtml(proLink('export'))}">${escapeHtml(tv('pro.act.getPro', { price: money(offer.monthly.price) }))}</a>`
        : `<button type="button" class="pro-primary" data-act="notify" ${notified ? 'disabled' : ''}>${escapeHtml(t(notified ? 'pro.act.notified' : 'pro.act.notify'))}</button>`) +
    `<button type="button" class="pro-alt" data-act="free">${escapeHtml(t('pro.export.free'))}</button>` +
    (gift ? '' : matchLine(offer, 'export')) +
    `</div><p class="pro-note" role="status" aria-live="polite">${escapeHtml(t('pro.export.never'))}</p>`,
  );
  track('export_sheet');
  offerSeen('export');
  wireGet(sheet, 'export', offer);
  // Free first, then Pro, one at a time (they share the device's one 3D view).
  // A side with no picture is left out; with neither, the block goes.
  const stop = new AbortController();
  const drawing = (async (): Promise<void> => {
    if (!both) return;
    const box = sheet.body.querySelector('.pro-both') as HTMLElement;
    let shown = 0;
    for (const id of ['free', 'pro'] as const) {
      const fig = box.querySelector(`[data-way="${id}"]`) as HTMLElement;
      const pic = stop.signal.aborted ? null : await both[id](stop.signal).catch(() => null);
      if (stop.signal.aborted) return;
      if (!pic) {
        fig.remove();
        continue;
      }
      const slot = fig.querySelector('.pro-both-pic') as HTMLElement;
      slot.removeAttribute('aria-busy');
      slot.appendChild(thumbOf(pic));
      shown++;
    }
    if (!shown) box.remove();
  })();
  return new Promise((resolve) => {
    let choice: 'free' | null = null;
    // The answer waits for the picture in hand: an export never starts under one still drawing.
    void sheet.closed.then(async () => {
      stop.abort();
      await drawing.catch(() => {});
      resolve(choice);
    });
    const note = sheet.body.querySelector('.pro-note') as HTMLElement;
    sheet.body.querySelector('[data-act="free"]')!.addEventListener('click', () => {
      choice = 'free';
      track('export_free');
      sheet.close();
    });
    sheet.body.querySelector('[data-act="gift"]')?.addEventListener('click', () => {
      sheet.close();
      void openGiftSheet(state);
    });
    const notify = sheet.body.querySelector('[data-act="notify"]') as HTMLButtonElement | null;
    notify?.addEventListener('click', async () => {
      notify.disabled = true;
      if (await notifyPro()) {
        track('pro_notify');
        notify.textContent = t('pro.act.notified');
        note.textContent = t('pro.notify.done');
      } else {
        notify.disabled = false;
        note.textContent = t('pro.notify.failed');
      }
    });
  });
}

