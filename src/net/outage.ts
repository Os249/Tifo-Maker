/**
 * What of the site is down, as this page knows it (server/src/outage.ts).
 *
 * Asked once when a page has settled, and again the moment one of its own
 * requests fails on the server's side. While something is down it is asked
 * again every half minute or so, and not at all once everything is well.
 *
 * Every page loads this file, so it carries no words and no styles: those are
 * ui/outageStrip.ts, fetched the first time there is something to say.
 */

export interface TimeWindow { from: string; until: string }
export interface OutageState {
  /** 'database', 'email', 'payments', and 'server' when nothing answers at all. */
  down: string[];
  /** Work announced ahead of time. */
  planned: TimeWindow | null;
  /** An outage that is over and still worth a word. */
  note: TimeWindow | null;
}

const ASK_EVERY_MS = 25_000;
/** The server needs three missed looks before it says so: a failure it does not explain yet is asked about once more. */
const ASK_AGAIN_MS = 50_000;

let state: OutageState = { down: [], planned: null, note: null };
const listeners = new Set<(now: OutageState, was: OutageState) => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
let asking: Promise<OutageState> | null = null;
let failedHere = false;
let sessionUnread = false;
let started = false;

const has = (part: string): boolean => state.down.includes(part);

/** Accounts, saved projects and the community are out of reach. */
export const accountsDown = (): boolean => has('database') || has('server');
export const partDown = (part: 'email' | 'payments'): boolean => has(part);
/** Something this page asked for did not come because of it. */
export const failedDuringOutage = (): boolean => failedHere;

/** This browser holds a session and the server could not say whose. Not the same as signed out. */
export const accountUnread = (): boolean => sessionUnread;
export function setAccountUnread(on: boolean): void {
  sessionUnread = on;
}

/** Did this fail on the server's side? A 404, a refusal or a lost connection of the visitor's own did not. */
export const isServerFault = (e: unknown): boolean => {
  const status = (e as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 500;
};

export function onOutageChange(fn: (now: OutageState, was: OutageState) => void): void {
  listeners.add(fn);
}

function set(next: OutageState): void {
  const was = state;
  state = next;
  if (JSON.stringify(was) !== JSON.stringify(next)) for (const fn of listeners) fn(next, was);
}

function askIn(ms: number): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    // A tab nobody is looking at asks when it is looked at again.
    if (document.visibilityState === 'hidden') document.addEventListener('visibilitychange', () => void askOutage(), { once: true });
    else void askOutage();
  }, ms * (0.9 + Math.random() * 0.2));
}

/** Ask now. Never rejects; with no connection at all, what was known stands. */
export function askOutage(): Promise<OutageState> {
  asking ??= (async () => {
    try {
      const res = await fetch('/api/status', { cache: 'no-store' });
      const s = (await res.json().catch(() => null)) as Partial<OutageState> | null;
      if (res.ok && Array.isArray(s?.down)) set({ down: s.down, planned: s.planned ?? null, note: s.note ?? null });
      else if (res.status >= 500) set({ ...state, down: ['server'] });
    } catch {
      /* the visitor's own connection, most likely */
    }
    asking = null;
    if (state.down.length) askIn(ASK_EVERY_MS);
    return state;
  })();
  return asking;
}

/** Every answer from the API passes here (net/api.ts). */
export function noticeAnswer(res: Response): void {
  if (res.status < 500 || !started) return;
  if (res.headers.get('x-outage') || res.status >= 520 || res.status === 502 || res.status === 504) failedHere = true;
  if (state.down.length) return;
  void askOutage().then((s) => {
    if (!s.down.length) askIn(ASK_AGAIN_MS);
    else failedHere = true;
  });
}

/** fetch(), with the answer looked at on its way past. */
export const watchedFetch: typeof fetch = async (input, init) => {
  const res = await fetch(input, init);
  noticeAnswer(res);
  return res;
};

/** What the editor hands over: its own download, and its save for when the account can be reached again. */
export interface EditorHooks { download: () => void; saveNow: () => Promise<boolean>; hasUnsaved: () => boolean }
let editor: EditorHooks | null = null;
export const editorHooks = (): EditorHooks | null => editor;
export function outageInEditor(hooks: EditorHooks): void {
  editor = hooks;
  // Said before the toolbar was there: say it again, now with its button.
  if (state.down.length) for (const fn of listeners) fn(state, state);
}

/** What a page does with the news. */
export type OutagePlace = 'page' | 'pro' | 'editor';

/** Start watching. Once per page; the words arrive only when they are needed. */
export function watchForOutage(place: OutagePlace): void {
  if (started) return;
  started = true;
  let strip: Promise<typeof import('../ui/outageStrip')> | null = null;
  onOutageChange((now, was) => {
    strip ??= import('../ui/outageStrip');
    strip.then((m) => m.showOutage(place, now, was)).catch(() => { strip = null; });
  });
  const idle = (window as unknown as { requestIdleCallback?: (fn: () => void, o?: { timeout: number }) => void }).requestIdleCallback
    ?? ((fn: () => void) => window.setTimeout(fn, 1200));
  idle(() => void askOutage(), { timeout: 4000 });
}
