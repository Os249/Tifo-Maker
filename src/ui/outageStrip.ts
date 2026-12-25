/**
 * What a visitor is told when part of the site is down (docs/outages.md).
 *
 * One strip under the header, with the one thing that matters most on this
 * page: work being announced or an outage that is over comes last, and
 * payments and email are said only where someone is about to use them. The
 * editor has its own words, because there the question is whether the work is
 * safe, and its own button, Download a copy.
 *
 * Nothing here is an error message about one request. It says what is wrong
 * with the site, that it is not the visitor's doing, and it goes by itself.
 */
import './outageStrip.css';
import { accountsDown, askOutage, editorHooks, failedDuringOutage, onOutageChange, partDown, type OutagePlace, type OutageState, type TimeWindow } from '../net/outage';
import { getLang, localPath, onLangChange, t, tv } from './i18n';

const NOTE_KEY = 'tifo_outage_note_v1';
const TOKEN_KEY = 'tifo_token_v1';
const SAVED_FOR_MS = 12_000;

interface Words { tone: 'warn' | 'ok' | 'info'; title: string; body?: string; action?: { label: string; run?: () => void; href?: string }; dismiss?: () => void }

let place: OutagePlace = 'page';
let now: OutageState = { down: [], planned: null, note: null };
let el: HTMLElement | null = null;
let savedUntil = 0;
/** The whole page already says it (mountCannotOpen). */
let pageSaysIt = false;

const signedIn = (): boolean => {
  try { return !!localStorage.getItem(TOKEN_KEY); } catch { return false; }
};

/** "Thursday 5:18 PM" or "الخميس 5:18 مساءً", in Riyadh. `day` false: the time alone. */
export function saudiTime(iso: string, day = true): string {
  const d = new Date(iso);
  const part = (o: Intl.DateTimeFormatOptions, l = 'en-US'): string => new Intl.DateTimeFormat(l, { timeZone: 'Asia/Riyadh', ...o }).format(d);
  const [clock, half] = part({ hour: 'numeric', minute: '2-digit' }).split(/\s+/);
  const ar = getLang() === 'ar';
  const time = `${clock} ${ar ? (half === 'AM' ? 'صباحًا' : 'مساءً') : half}`;
  return day ? `${part({ weekday: 'long' }, ar ? 'ar' : 'en-US')} ${time}` : time;
}

function plannedWords(p: TimeWindow): Words {
  return { tone: 'info', title: tv('out.planned', { from: saudiTime(p.from), until: saudiTime(p.until, false) }), body: t('out.plannedBody') };
}

function noteWords(n: TimeWindow): Words | null {
  try { if (localStorage.getItem(NOTE_KEY) === n.from) return null; } catch { /* shown again next time */ }
  return {
    tone: 'info',
    title: tv('out.note', { from: saudiTime(n.from), until: saudiTime(n.until) }),
    body: t('out.noteBody'),
    action: { label: t('nav.projects'), href: localPath('/projects') },
    dismiss: () => {
      try { localStorage.setItem(NOTE_KEY, n.from); } catch { /* gone for this page */ }
      now = { ...now, note: null };
      paint();
    },
  };
}

function words(): Words | null {
  if (pageSaysIt) return null;
  if (place === 'editor') {
    if (Date.now() < savedUntil) return { tone: 'ok', title: t('out.saved') };
    if (accountsDown()) {
      const editor = editorHooks();
      return signedIn()
        ? { tone: 'warn', title: t('out.edit'), body: t('out.editBody'), ...(editor ? { action: { label: t('out.download'), run: editor.download } } : {}) }
        : { tone: 'warn', title: t('out.site'), body: t('out.siteBody') };
    }
    return now.planned ? plannedWords(now.planned) : null;
  }
  if (accountsDown()) return { tone: 'warn', title: t('out.site'), body: t('out.siteBody') };
  if (place === 'pro' && partDown('payments')) return { tone: 'warn', title: t('out.pay'), body: t('out.payBody') };
  if (now.planned) return plannedWords(now.planned);
  return now.note ? noteWords(now.note) : null;
}

function paint(): void {
  const w = words();
  if (!w) {
    el?.remove();
    el = null;
    return;
  }
  if (!el) {
    el = document.createElement('section');
    el.className = 'outage';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    const main = document.querySelector('main');
    if (main) main.before(el);
    else document.body.prepend(el);
  }
  el.dataset.tone = w.tone;
  // The editor and a tifo's own page are night grounds whatever the theme says.
  if (getComputedStyle(document.documentElement).colorScheme.includes('dark')) el.dataset.ground = 'night';
  else delete el.dataset.ground;
  const inner = document.createElement('div');
  inner.className = 'outage-in';
  const text = document.createElement('p');
  text.className = 'outage-text';
  const title = document.createElement('b');
  title.textContent = w.title;
  text.append(title);
  if (w.body) text.append(' ', w.body);
  inner.append(text);
  if (w.action) {
    const { label, run, href } = w.action;
    const b = document.createElement(href ? 'a' : 'button');
    b.className = 'outage-act';
    b.textContent = label;
    if (href) (b as HTMLAnchorElement).href = href;
    else (b as HTMLButtonElement).type = 'button';
    if (run) b.addEventListener('click', run);
    inner.append(b);
  }
  if (w.dismiss) {
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'outage-x';
    x.setAttribute('aria-label', t('common.close'));
    x.textContent = '×';
    x.addEventListener('click', w.dismiss);
    inner.append(x);
  }
  el.replaceChildren(inner);
}

const down = (s: OutageState): boolean => s.down.includes('database') || s.down.includes('server');

/** Told of every change (net/outage.ts). */
export function showOutage(where: OutagePlace, next: OutageState, was: OutageState): void {
  place = where;
  now = next;
  if (down(was) && !down(next)) void back();
  paint();
}

/** The account can be reached again. */
async function back(): Promise<void> {
  if (place === 'editor') {
    const editor = editorHooks();
    if (!editor || !signedIn() || !editor.hasUnsaved()) return;
    if (!(await editor.saveNow())) return;
    savedUntil = Date.now() + SAVED_FOR_MS;
    paint();
    setTimeout(paint, SAVED_FOR_MS + 50);
    return;
  }
  // What this page could not fetch is fetched by opening it again, unless
  // someone is in the middle of typing something.
  const typing = Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not([type=hidden]), textarea'))
    .some((i) => i.offsetParent !== null && !/^(checkbox|radio|button|submit)$/.test(i.type) && i.value !== i.defaultValue);
  if (failedDuringOutage() && !typing) location.reload();
}

/**
 * In place of a page that could not be read: a project in the editor, a shared
 * tifo. It says the thing is not gone, and opens it by itself when it can be read.
 */
export function mountCannotOpen(host: HTMLElement, what: 'project' | 'tifo'): void {
  pageSaysIt = true;
  paint();
  const box = document.createElement('div');
  box.className = 'outage-page';
  box.setAttribute('role', 'status');
  const h = document.createElement('h1');
  const p = document.createElement('p');
  const again = document.createElement('button');
  again.type = 'button';
  again.className = 'outage-act';
  const say = (): void => {
    h.textContent = t(what === 'project' ? 'out.open' : 'out.tifo');
    p.textContent = t(what === 'project' ? 'out.openBody' : 'out.tifoBody');
    again.textContent = t('common.retry');
  };
  say();
  onLangChange(say);
  again.addEventListener('click', () => location.reload());
  box.append(h, p, again);
  host.replaceChildren(box);
  // Tried again when the outage is over; or, where none was ever named (one bad answer), once after half a minute.
  onOutageChange((s, was) => { if (down(was) && !down(s)) location.reload(); });
  setTimeout(() => void askOutage().then((s) => { if (!down(s)) location.reload(); }), 30_000);
}

/** One line in the dialogs that send a code, while email is late. */
export function emailNote(host: HTMLElement): void {
  if (!partDown('email') || host.querySelector('.outage-line')) return;
  const p = document.createElement('p');
  p.className = 'outage-line';
  p.setAttribute('role', 'status');
  const b = document.createElement('b');
  b.textContent = t('out.mail');
  p.append(b, ' ', t('out.mailBody'));
  host.prepend(p);
}

onLangChange(paint);
