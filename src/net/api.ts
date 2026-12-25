import { drawBowl } from '../ui/bowlPicture';
import type { DesignStore } from '../core/design';
import type { FactsVote, PhotoKnown } from '../core/photoFacts';
import type { SeatMap, StadiumTemplate } from '../core/types';
import type { TifoSpec } from '../core/tifoSpec';

// The server-error strings are fetched the first time a call fails, not with
// every page that talks to the API (performance plan P2.6); every use below
// sits after an await already.
import { tErrLater } from '../ui/i18n';
// Every call below goes through it: the first one the server fails tells the page to ask what is down.
import { isServerFault, setAccountUnread, watchedFetch as fetch } from './outage';
/**
 * Browser client for the Tifo Maker API. Cells gzip client-side with
 * CompressionStream (a 60k design is ~300 B on the wire); thumbnails are
 * rendered client-side on save, exactly as the blueprint planned — the server
 * never rasterizes anything.
 *
 * The bearer token lives in module memory: a page refresh signs you out.
 * Swapping in persistent storage is a product decision for later.
 */

const API = '/api';
const TOKEN_KEY = 'tifo_token_v1';

export interface CommunityStadium {
  id: string;
  name: string;
  country: string | null;
  template: StadiumTemplate;
}

/** Fetch approved community stadium templates (best-effort; [] on any failure). */
export async function fetchCommunityStadiums(): Promise<CommunityStadium[]> {
  try {
    const res = await fetch(`${API}/stadiums/community`);
    if (!res.ok) return [];
    const data = (await res.json().catch(() => null)) as { stadiums?: CommunityStadium[] } | null;
    return Array.isArray(data?.stadiums) ? (data as { stadiums: CommunityStadium[] }).stadiums : [];
  } catch {
    return [];
  }
}

/** Submit a stadium template to the community for review. Returns its id, or null. */
export async function submitStadium(template: StadiumTemplate, name: string, country?: string): Promise<{ id: string } | null> {
  try {
    const res = await fetch(`${API}/stadiums`, {
      method: 'POST',
      headers: authHeaders(true),
      body: JSON.stringify({ template, name, ...(country ? { country } : {}) }),
    });
    if (!res.ok) return null;
    return (await res.json().catch(() => null)) as { id: string } | null;
  } catch {
    return null;
  }
}

export interface PendingStadium {
  id: string;
  name: string;
  country: string | null;
  template: StadiumTemplate;
  status: string;
  createdAt: string;
}

/** Admin: pending community submissions. Returns [] for non-admins (403) or errors. */
export async function fetchPendingStadiums(): Promise<PendingStadium[]> {
  try {
    const res = await fetch(`${API}/stadiums/pending`, { headers: authHeaders(false) });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => null)) as { stadiums?: PendingStadium[] } | null;
    return Array.isArray(data?.stadiums) ? (data as { stadiums: PendingStadium[] }).stadiums : [];
  } catch {
    return [];
  }
}

/** Admin: approve or reject a submission. Returns whether it succeeded. */
export async function reviewStadium(id: string, approve: boolean): Promise<boolean> {
  try {
    const res = await fetch(`${API}/stadiums/${encodeURIComponent(id)}/review`, {
      method: 'POST',
      headers: authHeaders(true),
      body: JSON.stringify({ approve }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
// Restore a persisted session on load so auth survives navigation between the
// editor, the community page, and share links (all separate page loads).
let token: string | null = (() => {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
})();

/**
 * Bumped on every change of token: sign in, sign out, an account switch
 * without a sign-out, a password change (which hands back a fresh token).
 * The page-memory caches below are keyed by it, so nothing fetched with one
 * session is ever handed to another (performance plan P1.8). Keyed by the
 * token itself changing, not by the sign-in event: a second sign-in over a
 * live session is a new generation too.
 */
let tokenGen = 0;

function setToken(t: string | null): void {
  const was = token !== null;
  token = t;
  tokenGen++;
  forgetPageMemos();
  try {
    if (t) localStorage.setItem(TOKEN_KEY, t);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage unavailable — session stays in-memory for this page */
  }
  // Anything that reads differently signed in and out (the AI button's
  // label, say) listens for this rather than polling.
  if (was !== (t !== null) && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('tifo:auth', { detail: { signedIn: t !== null } }));
  }
}

export const isSignedIn = (): boolean => token !== null;

/**
 * Sign out: revoke the session server-side, THEN clear it locally.
 *
 * Clearing the local token used to be the whole of it, which meant the bearer
 * token stayed valid on the server for its full 30-day life. Anyone holding a
 * copy — a shared computer's storage, a leaked log — kept access long after the
 * person believed they had signed out. The revoke is fire-and-forget because a
 * failed network call must never trap someone in a session they have left; the
 * local clear happens either way.
 */
export function signOut(): void {
  const had = token;
  if (had) {
    void fetch(`${API}/auth/logout`, { method: 'POST', headers: { authorization: `Bearer ${had}` } }).catch(() => {});
  }
  setToken(null);
}

/**
 * Headers for an API call.
 *
 * Pass `json: true` ONLY when the request carries a JSON body. The server
 * refused `content-type: application/json` with an empty body (400
 * FST_ERR_CTP_EMPTY_JSON_BODY) before any route ran. That is how the Resend
 * verification button, report dismissal, takedown and both photo deletes all
 * failed in production without ever reaching the server code behind them.
 * The server now tolerates it, and server/test/email.test.mts fails if a call
 * here goes back to sending the header without a body.
 */
export function authHeaders(json: boolean): Record<string, string> {
  const h: Record<string, string> = {};
  if (json) h['content-type'] = 'application/json';
  if (token) h.authorization = `Bearer ${token}`;
  return h;
}

/**
 * A refused API call. Still an Error whose message is the translated server
 * text, so every existing `catch (e) { e.message }` reads the same; the status
 * and Retry-After are there for the callers that must tell "try again in a
 * moment" from "this will never work" (moving local projects into an account).
 */
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly retryAfterS: number | null) {
    super(message);
    this.name = 'ApiError';
  }
}

async function expectOk(res: Response): Promise<unknown> {
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    // No header is "no hint", not "retry now": Number(null) is 0.
    const raw = res.headers.get('retry-after');
    const after = raw === null || raw.trim() === '' ? Number.NaN : Number(raw);
    throw new ApiError(
      body?.error ? await tErrLater(body.error) : `${res.status} ${res.statusText}`,
      res.status,
      Number.isFinite(after) && after >= 0 ? after : null,
    );
  }
  return res.status === 204 ? null : res.json();
}

// ---------- signing in with a provider ----------

/**
 * Which providers the server has credentials for.
 *
 * Asked once and remembered: a button that appears a beat after the dialog
 * opens is worse than one that was never offered, so the answer is cached for
 * the life of the page and the dialog renders whatever it has.
 */
let providerList: Promise<string[]> | null = null;
export function availableProviders(): Promise<string[]> {
  providerList ??= fetch(`${API}/auth/providers`)
    .then((r) => (r.ok ? r.json() : { providers: [] }))
    .then((d: { providers?: unknown }) => (Array.isArray(d.providers) ? (d.providers as string[]) : []))
    .catch(() => []);
  return providerList;
}

/** Remembered across the redirect, because the page is about to be thrown away. */
const CLAIM_KEY = 'tifo_oauth_claim';

/**
 * Leave for the provider's consent screen.
 *
 * A full navigation rather than a popup. A popup would keep the promise that
 * `openAuthModal` returns, which is tidier — but a lot of this site's traffic
 * arrives from TikTok and X links, which open pages inside the app's own
 * browser, and those handle popups and `window.opener` badly. Google refuses
 * OAuth in an embedded webview outright. A redirect is the one thing that works
 * everywhere it can work at all.
 */
export function startProviderSignIn(provider: string, opts: { claim?: boolean; returnTo?: string; policy?: string } = {}): void {
  try {
    if (opts.claim) sessionStorage.setItem(CLAIM_KEY, '1');
    else sessionStorage.removeItem(CLAIM_KEY);
  } catch {
    /* private mode: the claim is lost, the sign-in is not */
  }
  const q = new URLSearchParams({ returnTo: opts.returnTo ?? location.pathname });
  if (opts.claim) q.set('claim', '1');
  if (opts.policy) q.set('policy', opts.policy);
  location.assign(`${API}/auth/${provider}?${q.toString()}`);
}

/** Was a draft-claim asked for before we left? Reading it also clears it. */
export function takeClaimIntent(): boolean {
  try {
    const had = sessionStorage.getItem(CLAIM_KEY) === '1';
    sessionStorage.removeItem(CLAIM_KEY);
    return had;
  } catch {
    return false;
  }
}

/**
 * Pick up the session the callback left behind.
 *
 * The token never travelled in the URL — it is in a one-time HttpOnly cookie
 * that this call trades in. Returns the username on success. The `?signedin=`
 * marker is stripped either way, so a refresh does not try again.
 */
export async function adoptProviderSession(): Promise<string | null> {
  const params = new URLSearchParams(location.search);
  const provider = params.get('signedin');
  if (!provider) return null;
  let name: string | null = null;
  try {
    const res = await fetch(`${API}/auth/handoff`, { method: 'POST', credentials: 'same-origin' });
    if (res.ok) {
      const data = (await res.json()) as { token?: string; username?: string };
      if (data?.token) {
        setToken(data.token);
        name = data.username ?? null;
      }
    }
  } catch {
    /* a failed handoff leaves them signed out, which the UI already handles */
  }
  // Both markers go: `claim` was only ever a hint for the server's pending
  // record, and a stray query string that survives into history and into
  // anything the user copies out of the address bar is litter.
  params.delete('signedin');
  params.delete('claim');
  const rest = params.toString();
  history.replaceState(null, '', `${location.pathname}${rest ? `?${rest}` : ''}${location.hash}`);
  return name;
}

/** Why a provider sign-in did not finish, from `?signin=failed&reason=…`. */
export function providerFailure(): string | null {
  const params = new URLSearchParams(location.search);
  if (params.get('signin') !== 'failed') return null;
  const reason = params.get('reason') ?? 'provider';
  params.delete('signin');
  params.delete('reason');
  const rest = params.toString();
  history.replaceState(null, '', `${location.pathname}${rest ? `?${rest}` : ''}${location.hash}`);
  return reason;
}

/** Begin attaching a provider to the account we are already signed into. */
export async function beginLinkProvider(provider: string, returnTo: string, password?: string): Promise<void> {
  // The current password, when the account has one: a connected sign-in is a
  // lasting key, so the server asks for more than the session to add one.
  const data = (await expectOk(
    await fetch(`${API}/account/link/${provider}?returnTo=${encodeURIComponent(returnTo)}`, {
      method: 'POST',
      headers: authHeaders(true),
      credentials: 'same-origin',
      body: JSON.stringify(password ? { password } : {}),
    }),
  )) as { url: string };
  location.assign(data.url);
}

/** Detach one. The server refuses to leave an account with no way in. */
export async function unlinkProvider(provider: string): Promise<string[]> {
  forgetPageMemos(); // what /api/me says is about to change
  const data = (await expectOk(
    await fetch(`${API}/account/link/${provider}`, { method: 'DELETE', headers: authHeaders(false) }),
  )) as { providers?: string[] };
  return data?.providers ?? [];
}

// ---------- auth ----------

export async function login(username: string, password: string): Promise<string> {
  const data = (await expectOk(
    await fetch(`${API}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password }),
    }),
  )) as { token: string; username: string };
  setToken(data.token);
  // A sign-in sends no email, so it must not carry over what an earlier
  // registration in this tab reported.
  lastRegisterEmailSent = true;
  return data.username;
}

/**
 * Did the verification email for the most recent registration actually go out?
 *
 * A module-level answer rather than a changed return type, because `register`
 * is retried with different handles and its result is threaded through two
 * callers that only care about the name.
 */
let lastRegisterEmailSent = true;
export function registrationEmailWasSent(): boolean {
  return lastRegisterEmailSent;
}

export async function register(
  username: string,
  password: string,
  email: string,
  acceptedVersion: string,
): Promise<string> {
  const data = (await expectOk(
    await fetch(`${API}/auth/register`, {
      method: 'POST',
      // No admin session goes along any more: claiming a name reserved by
      // ADMIN_USERNAMES takes the admin password, on the Account page.
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password, email, acceptedVersion }),
    }),
  )) as { token: string; username: string; emailSent?: boolean };
  setToken(data.token);
  // The account exists either way; whether the verification email went out is a
  // separate question, and the server is the only thing that knows it. This used
  // to be read in login(), which never returns the field, so a refused
  // registration email still said "signed in" and pointed at an empty inbox.
  lastRegisterEmailSent = data.emailSent !== false;
  return data.username;
}

/** Attach or change the signed-in user's email (resets verification). */
export async function setAccountEmail(email: string, acceptedVersion?: string, password?: string): Promise<void> {
  forgetPageMemos(); // what /api/me says is about to change
  // Putting an address on the account, a first one included, needs the
  // current password when the account has one.
  await expectOk(
    await fetch(`${API}/account/email`, {
      method: 'POST',
      headers: authHeaders(true),
      body: JSON.stringify({ email, acceptedVersion, ...(password ? { password } : {}) }),
    }),
  );
}

/**
 * Ask the server to re-send the verification code and link.
 *
 * Reports what actually happened rather than throwing on everything: a refused
 * send and a cooldown are different situations and the person can act on both,
 * where "resend failed" tells them nothing. The endpoint used to answer 202
 * whether or not the message went out, which is how an inbox that was never
 * going to receive anything still said "check your inbox".
 */
export interface ResendResult {
  ok: boolean;
  /** HTTP status, so a caller can tell a refused send (502) from a cooldown
   *  (429), an expired session (401) and anything else. */
  status: number;
  /** Set on a cooldown: a message already went out this long ago. */
  retryInSeconds?: number;
  /** The address was verified in the meantime; nothing was sent. */
  alreadyVerified?: boolean;
  error?: string;
}
export async function resendVerification(): Promise<ResendResult> {
  forgetPageMemos(); // what /api/me says is about to change
  // No body, so no JSON content-type: that pairing is what made every press of
  // this button a 400 that never reached the server's send code.
  const res = await fetch(`${API}/auth/verify/resend`, { method: 'POST', headers: authHeaders(false) });
  const data = (await res.json().catch(() => null)) as
    | { error?: string; retryInSeconds?: number; alreadyVerified?: boolean }
    | null;
  if (res.ok) {
    // A message did go out after all, so "the email was not sent" is no longer
    // the news once the sign-up step closes.
    lastRegisterEmailSent = true;
    return { ok: true, status: res.status, alreadyVerified: data?.alreadyVerified === true };
  }
  return { ok: false, status: res.status, retryInSeconds: data?.retryInSeconds, error: data?.error };
}

/**
 * Verify the signed-in account's email with the 6-digit code from the message.
 *
 * Resolves with how many guesses remain when the code is wrong, so the UI can
 * say so before the budget runs out and a new code is needed.
 */
export async function verifyEmailCode(code: string): Promise<{ ok: boolean; triesLeft?: number; error?: string }> {
  forgetPageMemos(); // what /api/me says is about to change
  const res = await fetch(`${API}/auth/verify/code`, {
    method: 'POST',
    headers: authHeaders(true),
    body: JSON.stringify({ code }),
  });
  const data = (await res.json().catch(() => null)) as
    | { ok?: boolean; triesLeft?: number; error?: string; exhausted?: boolean }
    | null;
  if (res.ok) {
    lastRegisterEmailSent = true; // verified: nothing left to say about the email
    return { ok: true };
  }
  return { ok: false, triesLeft: data?.triesLeft, error: data?.error ?? 'could not verify' };
}

/**
 * Rename the signed-in account. Throws with the server's reason on 400/409;
 * a 409 error carries `taken: true`.
 *
 * `adminPassword` only when claiming a name reserved by ADMIN_USERNAMES: that
 * takes the admin password itself, not the AI panel's unlock session, which
 * used to be enough (audit round five).
 */
export async function changeUsername(username: string, adminPassword?: string): Promise<string> {
  const res = await fetch(`${API}/account/username`, {
    method: 'POST',
    headers: authHeaders(true),
    body: JSON.stringify(adminPassword ? { username, adminPassword } : { username }),
  });
  if (res.status === 409) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw Object.assign(new Error(await tErrLater(body?.error ?? 'that name is taken')), { taken: true });
  }
  const data = (await expectOk(res)) as { username: string };
  // Until a handle is chosen the server refuses designs (428); anything asked
  // for before this was refused, and /api/me has changed.
  forgetPageMemos();
  return data.username;
}

/**
 * Change the signed-in user's password (requires the current one).
 *
 * The server now ends every other session on success, which is the point of
 * changing a password after a device is lost. It hands back a fresh token so
 * this tab stays signed in; without adopting it, the next request would 401.
 */
export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  const res = (await expectOk(
    await fetch(`${API}/account/password`, {
      method: 'POST',
      headers: authHeaders(true),
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
  )) as { token?: string } | null;
  if (res?.token) setToken(res.token);
}

/** Request a password-reset email. Always resolves (no account enumeration). */
export async function requestPasswordReset(email: string): Promise<void> {
  await expectOk(
    await fetch(`${API}/auth/forgot`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    }),
  );
}

/** Complete a password reset using the emailed token. */
export async function resetPassword(token: string, newPassword: string): Promise<void> {
  await expectOk(
    await fetch(`${API}/auth/reset`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token, newPassword }),
    }),
  );
}

/** Download the signed-in user's data (PDPL/GDPR access right). */
export async function exportMyData(): Promise<unknown> {
  return await expectOk(await fetch(`${API}/account/export`, { headers: authHeaders(false) }));
}

/** Permanently delete the signed-in user's account + designs, then sign out. */
/** Delete the account for good. Needs the current password when the account has one. */
export async function deleteAccount(password?: string): Promise<void> {
  const res = await fetch(`${API}/account`, {
    method: 'DELETE',
    headers: authHeaders(true),
    body: JSON.stringify(password ? { password } : {}),
  });
  if (res.status !== 204) await expectOk(res); // throws an ApiError with the reason
  signOut();
}

// ---------- codecs ----------

async function gzip(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data.buffer as ArrayBuffer]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gunzip(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data.buffer as ArrayBuffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

function fromB64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// ---------- thumbnail ----------

/** The server refuses a thumbnail over 128 KB; keep well inside it. */
const THUMB_BUDGET = 120 * 1024;

/**
 * Render the design to a small PNG strip (the gallery card image).
 *
 * Kept under the server's size cap. A busy design on a deep bowl (the Jewel's
 * three tiers) came out over 128 KB at 800 px, and the server's refusal took
 * the whole Save down with it: "thumbnailPngB64 must decode to 1..131072
 * bytes", and the tifo was not saved. Seats are drawn on whole pixels, which
 * stops every edge antialiasing into a new colour (the main cost in a PNG),
 * and if it is still too big it is drawn narrower until it fits.
 */
export function makeThumbnailB64(map: SeatMap, store: DesignStore): string {
  let out = '';
  for (const W of [800, 640, 480, 320]) {
    out = renderThumbnailB64(map, store, W);
    if (out.length * 0.75 <= THUMB_BUDGET) return out;
  }
  return out;
}

function renderThumbnailB64(map: SeatMap, store: DesignStore, W: number): string {
  // Wider source than it displays at, so the card pictures drawn from it
  // (ui/bowlPicture.ts) stay crisp.
  return renderStripCanvas(map, store, W).toDataURL('image/png').split(',')[1];
}

// ---------- designs ----------

export interface SavedMeta {
  id: string;
  title: string;
  isPublic: boolean;
  updatedAt: string;
}

/** Create (no id) or overwrite (with id) a design, including a fresh thumbnail. */
export async function saveDesign(
  store: DesignStore,
  map: SeatMap,
  templateId: string,
  templateVersion: number,
  title: string,
  id: string | null,
  /** For a new design only: how the project began ('ai' earns a badge). */
  origin: 'ai' | null = null,
): Promise<SavedMeta> {
  forgetDesign(id);
  const cellsGzB64 = toB64(await gzip(store.cells));
  const thumbnailPngB64 = makeThumbnailB64(map, store);
  const payload = id
    ? { palette: store.palette, cellsGzB64, thumbnailPngB64 }
    : { title, templateId, templateVersion, palette: store.palette, cellsGzB64, thumbnailPngB64, ...(origin ? { origin } : {}) };
  const res = await fetch(id ? `${API}/designs/${id}` : `${API}/designs`, {
    method: id ? 'PUT' : 'POST',
    headers: authHeaders(true),
    body: JSON.stringify(payload),
  });
  const meta = (await expectOk(res)) as SavedMeta;
  // Generate + store the branded 1200x630 social card so /t/:id previews richly.
  // Best-effort: never fail a save because the OG image couldn't be stored.
  try {
    if (meta.id) await uploadOgImage(meta.id, makeOgImageB64(map, store, title || meta.title));
  } catch {
    /* ignore */
  }
  return meta;
}

// ---------- projects ----------

/** One account project, as the Projects page shows it. */
export interface AccountProject {
  id: string;
  title: string;
  templateId: string;
  templateVersion: number;
  isPublic: boolean;
  pinned: boolean;
  deletedAt: string | null;
  origin: string | null;
  hasThumbnail: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * A private design's card picture, as an object URL.
 *
 * An <img> cannot send the Authorization header, so a private design's
 * thumbnail route answers it 404. The Projects page fetches its own pictures
 * instead. Null when there is none.
 *
 * A private design's picture is fetched with `cache: 'no-store'` (performance
 * plan P2.4): it is the owner's alone, the server marks it private, no-store,
 * and the browser must not keep a copy either, whatever an older server sent.
 * Only a picture the caller knows is public keeps the normal cache, where the
 * server's ETag turns a repeat visit into a 304. Unknown counts as private.
 */
export async function fetchThumbnailObjectUrl(id: string, opts: { isPublic?: boolean } = {}): Promise<string | null> {
  const res = await fetch(`${API}/designs/${id}/thumbnail.png`, {
    headers: authHeaders(false),
    cache: opts.isPublic === true ? 'default' : 'no-store',
  });
  if (!res.ok) return null;
  // A data: URL, not a blob: one. The Content-Security-Policy allows images
  // from 'self' and data: only, so a blob: URL is refused and the card shows
  // nothing at all.
  const blob = await res.blob();
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(typeof r.result === 'string' ? r.result : null);
    r.onerror = () => resolve(null);
    r.readAsDataURL(blob);
  });
}

/** Every project on the signed-in account, trashed ones included. */
export async function listProjects(): Promise<{ projects: AccountProject[]; trashDays: number }> {
  const res = await fetch(`${API}/projects`, { headers: authHeaders(false), cache: 'no-store' });
  return (await expectOk(res)) as { projects: AccountProject[]; trashDays: number };
}

/**
 * Create an account project from seats that already exist somewhere else: a
 * local project being moved in, or a brand-new one the editor just laid out.
 */
export async function createDesignFromCells(d: {
  title: string;
  templateId: string;
  templateVersion: number;
  palette: string[];
  cells: Uint8Array;
  thumbnailPngB64?: string | null;
  origin?: 'ai' | null;
}): Promise<SavedMeta> {
  const cellsGzB64 = toB64(await gzip(d.cells));
  const res = await fetch(`${API}/designs`, {
    method: 'POST',
    headers: authHeaders(true),
    body: JSON.stringify({
      title: d.title,
      templateId: d.templateId,
      templateVersion: d.templateVersion,
      palette: d.palette,
      cellsGzB64,
      ...(d.thumbnailPngB64 ? { thumbnailPngB64: d.thumbnailPngB64 } : {}),
      ...(d.origin ? { origin: d.origin } : {}),
    }),
  });
  return (await expectOk(res)) as SavedMeta;
}

export async function setProjectPinned(id: string, pinned: boolean): Promise<void> {
  forgetDesign(id);
  await expectOk(await fetch(`${API}/designs/${id}`, {
    method: 'PATCH', headers: authHeaders(true), body: JSON.stringify({ pinned }),
  }));
}

/** Into the Trash (permanent=false), or out of existence from there. */
export async function deleteProject(id: string, permanent = false): Promise<void> {
  forgetDesign(id);
  const res = await fetch(`${API}/designs/${id}${permanent ? '?permanent=1' : ''}`, {
    method: 'DELETE', headers: authHeaders(false),
  });
  if (res.status === 204) return;
  await expectOk(res);
}

export async function restoreProject(id: string): Promise<void> {
  forgetDesign(id);
  await expectOk(await fetch(`${API}/designs/${id}/restore`, { method: 'POST', headers: authHeaders(false) }));
}

/** A private copy on the same stadium, banners included. */
export async function duplicateProject(id: string, title: string): Promise<SavedMeta> {
  return (await expectOk(await fetch(`${API}/designs/${id}/fork`, {
    method: 'POST', headers: authHeaders(true), body: JSON.stringify({ title }),
  }))) as SavedMeta;
}

/** The raw seats and palette of a design, without a store to load them into. */
/** When a design of this account was made and last changed; null when it is not there (or not ours). */
export async function fetchDesignFacts(id: string): Promise<{ revisionCount: number; createdAt: string; updatedAt: string } | null> {
  const res = await fetch(`${API}/designs/${id}`, { headers: authHeaders(false) });
  if (res.status === 404 || res.status === 403) return null;
  return (await expectOk(res)) as { revisionCount: number; createdAt: string; updatedAt: string };
}

export async function fetchDesignCells(id: string): Promise<{
  title: string; palette: string[]; cells: Uint8Array; templateId: string; templateVersion: number;
}> {
  const data = (await expectOk(await fetch(`${API}/designs/${id}`, { headers: authHeaders(false) }))) as {
    title: string; palette: string[]; cellsGzB64: string; templateId: string; templateVersion: number;
  };
  return { title: data.title, palette: data.palette, cells: await gunzip(fromB64(data.cellsGzB64)), templateId: data.templateId, templateVersion: data.templateVersion };
}

/**
 * Rename a saved design. Used when publishing: the public name is the page
 * title of the URL other people see, so it must not stay "Untitled tifo".
 */
export async function setDesignTitle(id: string, title: string): Promise<SavedMeta> {
  forgetDesign(id);
  const res = await fetch(`${API}/designs/${id}`, {
    method: 'PATCH',
    headers: authHeaders(true),
    body: JSON.stringify({ title }),
  });
  return (await expectOk(res)) as SavedMeta;
}

export async function setPublic(id: string, isPublic: boolean): Promise<SavedMeta> {
  forgetDesign(id);
  const res = await fetch(`${API}/designs/${id}`, {
    method: 'PATCH',
    headers: authHeaders(true),
    body: JSON.stringify({ isPublic }),
  });
  return (await expectOk(res)) as SavedMeta;
}

// ---------- one fetch of a design per page (performance plan P1.8) ----------
//
// A page that opens a design asked for it twice in a row: once for its
// stadium (to build the seat map), then again for its seats, and /api/me on
// top to learn whose it was. From Saudi Arabia each of those is a 240-290 ms
// round trip. Now one request answers both, and the server says `isOwner`.
//
// Page memory only. Nothing here is an HTTP cache, a service worker or a
// prefetch hint: the answer is private JSON (no-store), it lives in this
// page's memory for at most half a minute, keyed by the token generation,
// and it is dropped on any token change, on any change this page makes to
// the design, and once the seats have been loaded from it.

/** What GET /api/designs/:id answers (the fields this client reads). */
interface DesignJson {
  title: string;
  palette: string[];
  cellsGzB64: string;
  isPublic: boolean;
  /** True only when this session's account owns the design (server-computed). */
  isOwner?: boolean;
  ownerId: string | null;
  ownerName?: string | null;
  templateId: string;
  templateVersion: number;
  createdAt?: string;
  viewCount?: number;
  /** TifoMaker may feature it on its social accounts: true agreed, false opted out, null not yet agreed. */
  socialFeature?: boolean | null;
}

const DESIGN_MEMO_MS = 30_000;
const designMemo = new Map<string, { gen: number; at: number; p: Promise<DesignJson> }>();
let meMemo: { gen: number; p: Promise<Me | null> } | null = null;

/** Drop every page-memory answer: the session, or what it may see, changed. */
function forgetPageMemos(): void {
  designMemo.clear();
  meMemo = null;
}

/** This page changed the design: the next read goes to the server. */
function forgetDesign(id: string | null | undefined): void {
  if (id) designMemo.delete(id);
}

/**
 * The design's JSON, fetched once for the stadium lookup and the load that
 * follows it. `take` hands the answer over and forgets it, which is what
 * loading the seats does: a later look is a fresh request.
 */
function designJson(id: string, take = false): Promise<DesignJson> {
  const hit = designMemo.get(id);
  if (hit && hit.gen === tokenGen && Date.now() - hit.at < DESIGN_MEMO_MS) {
    if (take) designMemo.delete(id);
    return hit.p;
  }
  const p = fetch(`${API}/designs/${id}`, { headers: authHeaders(false) }).then(expectOk) as Promise<DesignJson>;
  if (!take) {
    const entry = { gen: tokenGen, at: Date.now(), p };
    designMemo.set(id, entry);
    // A refusal is not remembered: the next caller asks again.
    p.catch(() => {
      if (designMemo.get(id) === entry) designMemo.delete(id);
    });
  } else if (hit) {
    designMemo.delete(id);
  }
  return p;
}

/**
 * Start fetching a design now, for the stadium lookup and the load that will
 * follow. An ordinary request from this page, started sooner; not a browser
 * prefetch hint, and nothing is kept beyond the page memo above.
 */
export function fetchDesignEarly(id: string): void {
  void designJson(id).catch(() => {});
}

/** Is it this session's own design? The server says so; an older server is asked the old way. */
async function ownsIt(data: DesignJson): Promise<boolean> {
  if (typeof data.isOwner === 'boolean') return data.isOwner;
  if (!token) return false;
  const me = await fetchMeOnce();
  return !!me && !!data.ownerId && me.id === data.ownerId;
}

/** Fetch a design (must be public or yours) and load it into the store. */
export async function loadDesign(
  store: DesignStore,
  id: string,
): Promise<{ title: string; isPublic: boolean; ownerIsMe: boolean; templateId: string; templateVersion: number }> {
  const data = await designJson(id, true);
  const cells = await gunzip(fromB64(data.cellsGzB64));
  store.setPalette(data.palette.slice(0, 256));
  store.loadCells(cells);
  const ownerIsMe = await ownsIt(data);
  return {
    title: data.title,
    isPublic: data.isPublic,
    ownerIsMe,
    templateId: data.templateId,
    templateVersion: data.templateVersion,
  };
}

/**
 * The scene that travels with a design: its banners.
 *
 * Its own request, not a field on the design. A banner is optional, it is
 * written by a different part of the editor, and — the reason that matters —
 * it must never be able to fail a save of the tifo itself. Both of these are
 * best-effort at every call site: if the scene does not save, the design still
 * did, and the user is told which happened rather than being handed a success
 * that was half true.
 */
export async function saveScene(designId: string, scene: unknown): Promise<{ bytes: number }> {
  const json = new TextEncoder().encode(JSON.stringify(scene));
  const sceneGzB64 = toB64(await gzip(json));
  const res = await fetch(`${API}/designs/${designId}/scene`, {
    method: 'PUT',
    headers: authHeaders(true),
    body: JSON.stringify({ sceneGzB64 }),
  });
  return (await expectOk(res)) as { bytes: number };
}

/** A design's saved scene, or null when it has none. */
export async function fetchScene(designId: string): Promise<unknown | null> {
  const res = await fetch(`${API}/designs/${designId}/scene`, { headers: authHeaders(false) });
  const data = (await expectOk(res)) as { sceneGzB64: string | null };
  if (!data.sceneGzB64) return null;
  const bytes = await gunzip(fromB64(data.sceneGzB64));
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
}

/** Fetch a design's template id/version without loading cells (for share-link boot). */
export async function fetchDesignTemplate(id: string): Promise<{ templateId: string; templateVersion: number }> {
  // Kept for the load that follows (see designJson): the same answer serves both.
  const data = await designJson(id);
  return { templateId: data.templateId, templateVersion: data.templateVersion };
}

/** Canonical public share link for a design: https://host/t/:id (the dedicated
 * view page with rich previews). The old /d/:id editor-load link still works. */
export function shareUrl(id: string): string {
  return `${location.origin}/t/${id}`;
}

/** URL of a design's branded social card (falls back to the thumbnail server-side). */
export function ogImageUrl(id: string): string {
  return `${API}/designs/${id}/og.png`;
}

export interface PublicDesignMeta {
  title: string;
  ownerName: string | null;
  ownerIsMe: boolean;
  isPublic: boolean;
  templateId: string;
  templateVersion: number;
  createdAt: string;
  viewCount: number;
}

export interface ShareStats {
  views: number;
  shares: number;
  opens: number;
  byPlatform: Record<string, number>;
}

/** Load a design into the store AND return its public-page metadata. */
export async function loadPublicDesign(store: DesignStore, id: string): Promise<PublicDesignMeta> {
  const data = await designJson(id, true);
  const cells = await gunzip(fromB64(data.cellsGzB64));
  store.setPalette(data.palette.slice(0, 256));
  store.loadCells(cells);
  const ownerIsMe = await ownsIt(data);
  return {
    title: data.title,
    ownerName: data.ownerName ?? null,
    ownerIsMe,
    isPublic: data.isPublic,
    templateId: data.templateId,
    templateVersion: data.templateVersion,
    createdAt: data.createdAt ?? '',
    viewCount: data.viewCount ?? 0,
  };
}

/** Count a public view; returns the new total (0 on failure). */
export async function recordView(id: string): Promise<number> {
  try {
    const r = (await expectOk(await fetch(`${API}/designs/${id}/view`, { method: 'POST', headers: authHeaders(true), body: '{}' }))) as { views: number };
    return r.views ?? 0;
  } catch {
    return 0;
  }
}

/** Log a share button press (or a link open) for analytics. Best-effort. */
export function recordShare(id: string, platform: string, kind: 'share' | 'open' = 'share'): void {
  void fetch(`${API}/designs/${id}/share`, {
    method: 'POST',
    headers: authHeaders(true),
    body: JSON.stringify({ platform, kind }),
  }).catch(() => {});
}

/** Fetch share/view analytics for a design. */
export async function fetchShareStats(id: string): Promise<ShareStats> {
  return (await expectOk(await fetch(`${API}/designs/${id}/stats`, { headers: authHeaders(false) }))) as ShareStats;
}

/** Upload the branded OG card for a saved design (owner only). Best-effort. */
export async function uploadOgImage(id: string, ogPngB64: string): Promise<void> {
  await drained(fetch(`${API}/designs/${id}/og-image`, {
    method: 'POST',
    headers: authHeaders(true),
    body: JSON.stringify({ ogPngB64 }),
  }));
}

/**
 * Send a request whose answer nobody needs, and still read that answer to its
 * end. A fetch whose body is never read stays an open request in the browser:
 * the connection is held, and the page never counts as idle (a new project's
 * first save left its og-image upload hanging like that for as long as the
 * editor stayed open; found through e2e-layers, 19 Nov 2026). Never throws.
 */
async function drained(req: Promise<Response>): Promise<void> {
  try {
    await (await req).arrayBuffer();
  } catch {
    /* best-effort */
  }
}

/**
 * Compose a branded 1200x630 social card: the tifo in the bowl (the same
 * stand picture every card on the site shows, ui/bowlPicture.ts) beside its
 * title, its creator and the wordmark, on the night ground with a scarf along
 * the top. It used to be the unrolled strip across the card, which at a
 * chat app's preview size was a coloured line.
 */
export function makeOgImageB64(map: SeatMap, store: DesignStore, title: string, ownerName?: string | null): string {
  const W = 1200;
  const H = 630;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  // Night, with a grid of seats.
  const bg = ctx.createRadialGradient(W * 0.3, H * 0.5, 40, W * 0.3, H * 0.5, W * 0.8);
  bg.addColorStop(0, '#16213a');
  bg.addColorStop(1, '#070B14');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  for (let y = 6; y < H; y += 14) for (let x = 6; x < W; x += 14) ctx.fillRect(x, y, 2, 2);
  // The scarf: the brand's stripes along the top.
  const stripes = ['#1C6FE0', '#F1F4FB', '#0B1120', '#F1F4FB'];
  const widths = [22, 8, 22, 8];
  for (let x = 0, k = 0; x < W; x += widths[k % 4]!, k++) {
    ctx.fillStyle = stripes[k % 4]!;
    ctx.fillRect(x, 0, widths[k % 4]!, 10);
  }
  // The tifo in the bowl, on the left.
  const strip = renderStripCanvas(map, store, 800);
  const pic = drawBowl(strip, 720, 450);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(40, 110, 680, 425, 22);
  ctx.clip();
  ctx.drawImage(pic, 40, 110, 680, 425);
  ctx.restore();
  // Title, creator and wordmark, on the right.
  const x0 = 760;
  const maxW = W - x0 - 48;
  ctx.textBaseline = 'alphabetic';
  ctx.font = '800 36px Inter, Almarai, Arial, sans-serif';
  ctx.fillStyle = '#F1F4FB';
  ctx.fillText('TIFO', x0, 168);
  const tw = ctx.measureText('TIFO').width;
  ctx.fillStyle = '#4A92F2';
  ctx.fillText('MAKER', x0 + tw, 168);
  ctx.fillStyle = '#F1F4FB';
  ctx.font = '800 50px Changa, Inter, Almarai, Arial, sans-serif';
  const lines = wrap(ctx, title || 'Untitled tifo', maxW, 4);
  lines.forEach((line, i) => ctx.fillText(line, x0, 262 + i * 58));
  let y = 262 + lines.length * 58 + 6;
  if (ownerName) {
    ctx.fillStyle = '#7FB0FF';
    ctx.font = '600 30px Inter, Almarai, Arial, sans-serif';
    ctx.fillText(clip(ctx, `@${ownerName}`, maxW), x0, y);
    y += 46;
  }
  ctx.fillStyle = '#A6B0C8';
  ctx.font = '500 26px Inter, Almarai, Arial, sans-serif';
  ctx.fillText('tifomaker.org', x0, H - 96);
  return canvas.toDataURL('image/png').split(',')[1];
}

/** The unrolled bowl, W px wide: the strip every card picture is drawn from. */
function renderStripCanvas(map: SeatMap, store: DesignStore, W: number): HTMLCanvasElement {
  const bw = map.bounds.maxX - map.bounds.minX;
  const bh = map.bounds.maxY - map.bounds.minY;
  const scale = W / bw;
  const H = Math.max(24, Math.round(bh * scale) + 4);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#14171f';
  ctx.fillRect(0, 0, W, H);
  const colors = store.palette.map((hex, i) => (i === 0 ? '#262a33' : hex));
  const sw = Math.max(1, Math.round(3.2 * scale));
  const sh = Math.max(1, Math.round(8 * scale * 0.85));
  for (let c = 0; c < colors.length; c++) {
    ctx.fillStyle = colors[c];
    for (let i = 0; i < map.count; i++) {
      if (store.cells[i] !== c) continue;
      const x = Math.round((map.xy[i * 2] - map.bounds.minX) * scale);
      const y = Math.round((map.xy[i * 2 + 1] - map.bounds.minY) * scale + 2);
      ctx.fillRect(x, y, sw, sh);
    }
  }
  return canvas;
}

/** Break text into at most `max` lines of `maxW` px, the last one ellipsised. */
function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number, max: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let i = 0;
  while (i < words.length && lines.length < max) {
    let line = words[i++]!;
    while (i < words.length && ctx.measureText(`${line} ${words[i]}`).width <= maxW) line += ` ${words[i++]}`;
    if (lines.length === max - 1 && i < words.length) {
      line = `${line} ${words.slice(i).join(' ')}`;
      i = words.length;
    }
    lines.push(ctx.measureText(line).width > maxW ? clip(ctx, line, maxW) : line);
  }
  return lines;
}

/** Truncate text with an ellipsis to fit `maxW` px in the current ctx font. */
function clip(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}

export interface GalleryItem {
  id: string;
  title: string;
  /** Arabic title, when the design has one — the starter library ships them. */
  titleAr?: string | null;
  ownerId: string | null;
  ownerName: string;
  /** The owner holds a paid Pro pass (the Supporter crown). Shown only, never trusted. */
  ownerSupporter?: boolean;
  hasThumbnail: boolean;
  likeScore: number;
  myVote: number;
  /** Public view count. Absent on an older server; treat it as 0, not unknown. */
  viewCount?: number;
  /**
   * Comments on the card, counted as the thread would show them (performance
   * plan P1.11). Absent on an older server: then the card asks for its thread.
   */
  commentCount?: number;
  updatedAt: string;
  isTemplate: boolean;
  tags: string[];
  hasPhoto: boolean;
  description?: string | null;
  allowRemix?: boolean;
  /**
   * The designer's answer to "Let TifoMaker feature this on its social
   * accounts": true agreed, false opted out, null not yet agreed (published
   * before the terms said so). Only true allows a post without asking.
   */
  socialFeature?: boolean | null;
  remixedFrom?: string | null;
  remixedFromName?: string | null;
  remixedFromTitle?: string | null;
}

export type GallerySort = 'recent' | 'likes';

/** What the community filter chips can offer, and how many designs each covers. */
export interface GalleryFacets {
  total: number;
  /** How many designs the passed selection would return. Equals total when none. */
  matching: number;
  colors: { id: string; count: number }[];
  clubs: { id: string; name: string; nameAr: string; count: number }[];
}

export async function listGalleryFacets(
  opts: { peopleOnly?: boolean; templatesOnly?: boolean; colors?: string[]; tags?: string[]; clubId?: string } = {},
): Promise<GalleryFacets> {
  const params = new URLSearchParams();
  if (opts.peopleOnly) params.set('made', 'people');
  if (opts.templatesOnly) params.set('templates', '1');
  if (opts.colors?.length) params.set('colors', opts.colors.join(','));
  if (opts.tags?.length) params.set('tags', opts.tags.join(','));
  if (opts.clubId) params.set('club', opts.clubId);
  const qs = params.toString();
  const res = await fetch(`${API}/gallery/facets${qs ? `?${qs}` : ''}`, { headers: authHeaders(false) });
  if (!res.ok) return { total: 0, matching: 0, colors: [], clubs: [] };
  return (await res.json()) as GalleryFacets;
}

type GalleryOptions = {
  sort?: GallerySort; search?: string; tags?: string[]; templatesOnly?: boolean;
  /** Exclude the shipped template library — the other half of templatesOnly. */
  peopleOnly?: boolean;
  /** Colour families; a design matches if it carries ANY of them. */
  colors?: string[];
  clubId?: string;
  /** Page size. The server caps limit at 120 and defaults to 60. */
  limit?: number;
  /** Rows to skip; the server answers at most 1200. Paging uses `cursor`. */
  offset?: number;
  /**
   * The page after the one that handed this out (listGalleryPage's `next`),
   * with the same sort and filters. Opaque: sent back exactly as received.
   */
  cursor?: string;
};

export async function listGallery(opts: GalleryOptions = {}): Promise<GalleryItem[]> {
  return (await expectOk(await fetch(galleryUrl(opts), { headers: authHeaders(false) }))) as GalleryItem[];
}

/**
 * One page of the community feed, and the cursor for the next (performance
 * plan P3.4): null on the last page. The server reads every page after the
 * first from where the last one ended, so a page deep in the feed costs what
 * the first does.
 */
export async function listGalleryPage(opts: GalleryOptions = {}): Promise<{ items: GalleryItem[]; next: string | null }> {
  const res = await fetch(galleryUrl(opts), { headers: authHeaders(false) });
  const items = (await expectOk(res)) as GalleryItem[];
  return { items, next: res.headers.get('x-next-cursor') };
}

function galleryUrl(opts: GalleryOptions): string {
  const params = new URLSearchParams();
  if (opts.sort) params.set('sort', opts.sort);
  if (opts.search) params.set('search', opts.search);
  if (opts.tags && opts.tags.length) params.set('tags', opts.tags.join(','));
  if (opts.templatesOnly) params.set('templates', '1');
  if (opts.peopleOnly) params.set('made', 'people');
  if (opts.colors && opts.colors.length) params.set('colors', opts.colors.join(','));
  if (opts.clubId) params.set('club', opts.clubId);
  if (opts.limit != null) params.set('limit', String(opts.limit));
  if (opts.offset) params.set('offset', String(opts.offset));
  if (opts.cursor) params.set('cursor', opts.cursor);
  const qs = params.toString();
  return `${API}/gallery${qs ? `?${qs}` : ''}`;
}

/**
 * Today's Tifo of the Day, or null when the site has nothing to feature yet.
 *
 * Only the development path uses this: in production the home page arrives with
 * the card already in it (the server picks the day and renders it). Never
 * throws — an empty feature section is a normal state, not an error to show.
 */
export async function fetchFeaturedTifo(): Promise<{ day: string; item: GalleryItem | null } | null> {
  try {
    const res = await fetch(`${API}/featured/today`);
    if (!res.ok) return null;
    return (await res.json()) as { day: string; item: GalleryItem | null };
  } catch {
    return null;
  }
}

/**
 * One public design as a feed card, or null when it is private or gone.
 *
 * What a notification opens with: it carries a design id and nothing else, and
 * the preview needs the whole card.
 */
export async function fetchGalleryItem(id: string): Promise<GalleryItem | null> {
  const res = await fetch(`${API}/gallery/${encodeURIComponent(id)}`, { headers: authHeaders(false) });
  if (!res.ok) return null;
  return (await res.json()) as GalleryItem;
}

/** Most-used tags across public designs (for filter chips). */
export async function listPopularTags(): Promise<{ slug: string; kind: string; count: number }[]> {
  return (await expectOk(await fetch(`${API}/tags`))) as { slug: string; kind: string; count: number }[];
}

/** Replace a design's tags (owner only). */
export async function setDesignTags(id: string, tags: string[]): Promise<string[]> {
  const res = (await expectOk(
    await fetch(`${API}/designs/${id}/tags`, { method: 'PUT', headers: authHeaders(true), body: JSON.stringify({ tags }) }),
  )) as { tags: string[] };
  return res.tags;
}

/** Flag/unflag a design as a community template (owner only). */
export async function setDesignTemplate(id: string, isTemplate: boolean): Promise<boolean> {
  const res = (await expectOk(
    await fetch(`${API}/designs/${id}/template`, {
      method: 'PUT',
      headers: authHeaders(true),
      body: JSON.stringify({ isTemplate }),
    }),
  )) as { isTemplate: boolean };
  return res.isTemplate;
}

/** Report a public design for moderation. */
/** Report a public design for moderation. */
export async function reportDesign(id: string, reason: string): Promise<void> {
  await expectOk(
    await fetch(`${API}/report`, {
      method: 'POST',
      headers: authHeaders(false),
      body: JSON.stringify({ targetType: 'design', targetId: id, reason }),
    }),
  );
}

export interface PhotoMeta {
  id: string;
  designId: string;
  width: number;
  height: number;
  caption: string | null;
  isVerified: boolean;
  createdAt: string;
}

/** A design's real match-day photos (newest first). */
export async function listPhotos(designId: string): Promise<PhotoMeta[]> {
  return (await expectOk(await fetch(`${API}/designs/${designId}/photos`))) as PhotoMeta[];
}

export const photoUrl = (photoId: string): string => `${API}/photos/${photoId}`;

/**
 * Resize an image file to fit within maxDim (longest edge) as a JPEG, keeping
 * uploads lean, then upload it as a match-day photo. Returns the new photo id.
 */
export async function uploadPhoto(
  designId: string,
  file: File,
  caption: string,
  maxDim = 1600,
): Promise<string> {
  const { dataUrl, width, height } = await resizeToJpeg(file, maxDim);
  const imageB64 = dataUrl.split(',')[1];
  const res = (await expectOk(
    await fetch(`${API}/designs/${designId}/photos`, {
      method: 'POST',
      headers: authHeaders(true),
      body: JSON.stringify({ imageB64, width, height, caption }),
    }),
  )) as { photoId: string };
  return res.photoId;
}

/** Delete a photo (owner only). */
export async function deletePhoto(photoId: string): Promise<void> {
  await expectOk(await fetch(`${API}/photos/${photoId}`, { method: 'DELETE', headers: authHeaders(false) }));
}

/**
 * Show the model a photo of a real ground and get back what several readings of
 * it agreed on. The reply is a vote per field, not an answer — see
 * src/core/photoFacts for why that distinction is the whole feature.
 *
 * 1024 px on the longest edge. A vision model reads a stadium's tiers, roof and
 * floodlights from a thumbnail; the extra pixels cost upload time and tokens and
 * answer nothing.
 */
export async function readGroundPhoto(file: File, samples?: number): Promise<PhotoReadReply> {
  const { dataUrl } = await resizeToJpeg(file, 1024);
  return (await expectOk(
    await fetch(`${API}/stadium/photo`, {
      method: 'POST',
      headers: authHeaders(true),
      body: JSON.stringify({ image: dataUrl, ...(samples ? { samples } : {}) }),
    }),
  )) as PhotoReadReply;
}

export interface PhotoReadReply {
  vote: FactsVote;
  known: PhotoKnown;
  used: string[];
  dropped: Array<{ field: string; agreement: number; answered: number }>;
  /** Most readings said the photo shows no ground: nothing was used, and it was not counted. */
  noGround?: boolean;
  errors: string[];
}

/** Downscale an image to fit maxDim and re-encode as JPEG. Browser-side. */
async function resizeToJpeg(file: File, maxDim: number): Promise<{ dataUrl: string; width: number; height: number }> {
  const bitmap = await createImageBitmap(file);
  let { width, height } = bitmap;
  const scale = Math.min(1, maxDim / Math.max(width, height));
  width = Math.round(width * scale);
  height = Math.round(height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return { dataUrl: canvas.toDataURL('image/jpeg', 0.85), width, height };
}

/** Like (1), dislike (-1), or clear (0) a design. Returns the new score + vote. */
export async function voteDesign(id: string, value: 1 | -1 | 0): Promise<{ likeScore: number; myVote: number }> {
  return (await expectOk(
    await fetch(`${API}/designs/${id}/vote`, {
      method: 'POST',
      headers: authHeaders(true),
      body: JSON.stringify({ value }),
    }),
  )) as { likeScore: number; myVote: number };
}

export interface ProfileData {
  id: string;
  username: string;
  /** A paid Pro pass: the Supporter crown beside the name. */
  supporter?: boolean;
  created: GalleryItem[];
  liked: GalleryItem[];
  handle?: string | null;
  followerCount?: number;
  followingCount?: number;
  designCount?: number;
  isFollowing?: boolean;
}

export async function fetchProfile(userId: string): Promise<ProfileData> {
  return (await expectOk(await fetch(`${API}/users/${userId}/profile`, { headers: authHeaders(false) }))) as ProfileData;
}

export interface Me {
  id: string;
  username: string;
  email: string | null;
  emailVerified: boolean;
  isAdmin: boolean;
  /** Providers this account can sign in with, e.g. ['google']. */
  providers?: string[];
  /** False for an account created by signing in with a provider. */
  hasPassword?: boolean;
  /**
   * True while the account is still wearing a handle we invented for it.
   *
   * Everything except a tiny allow-list answers 428 until it is false, so this
   * is not advisory — it is the shape of what the server will accept.
   */
  needsUsername?: boolean;
}

/** The signed-in user's id + name, or null. Always asks the server. */
export async function fetchMe(): Promise<Me | null> {
  if (!token) return null;
  try {
    const me = (await expectOk(await fetch(`${API}/me`, { headers: authHeaders(false) }))) as Me;
    setAccountUnread(false);
    return me;
  } catch (e) {
    // The server failing to look is not the answer "nobody": the header does not offer Sign up on it.
    setAccountUnread(isServerFault(e));
    return null;
  }
}

/**
 * The same, asked once per page and session: for the checks a page makes as
 * it opens (the editor asked four times). Keyed by the token generation, so a
 * sign-in, sign-out or account switch asks again; a failure is not kept.
 * Anything that acts on fresh account state (verified yet? which name?)
 * keeps calling fetchMe().
 */
export function fetchMeOnce(): Promise<Me | null> {
  if (!token) return Promise.resolve(null);
  if (meMemo && meMemo.gen === tokenGen) return meMemo.p;
  const entry = { gen: tokenGen, p: fetchMe() };
  meMemo = entry;
  void entry.p.then((me) => {
    if (!me && meMemo === entry) meMemo = null;
  });
  return entry.p;
}

// ---- moderation / trust review (admin only) ----
export interface ReportItem {
  id: string;
  targetType: string;
  targetId: string;
  reason: string;
  status: string;
  createdAt: string;
  targetTitle: string | null;
  targetOwner: string | null;
  targetIsPublic: boolean | null;
  targetHasThumbnail: boolean;
}
export interface PhotoReviewItem {
  id: string;
  designId: string;
  designTitle: string | null;
  caption: string | null;
  createdAt: string;
}

export async function listReports(status = 'open'): Promise<ReportItem[]> {
  return (await expectOk(await fetch(`${API}/admin/reports?status=${status}`, { headers: authHeaders(false) }))) as ReportItem[];
}
export async function dismissReport(id: string): Promise<void> {
  await expectOk(await fetch(`${API}/admin/reports/${id}/dismiss`, { method: 'POST', headers: authHeaders(false) }));
}
export async function takedownDesign(id: string): Promise<void> {
  forgetDesign(id);
  await expectOk(await fetch(`${API}/admin/designs/${id}/takedown`, { method: 'POST', headers: authHeaders(false) }));
}
export async function listUnverifiedPhotos(): Promise<PhotoReviewItem[]> {
  return (await expectOk(await fetch(`${API}/admin/photos/unverified`, { headers: authHeaders(false) }))) as PhotoReviewItem[];
}
export async function verifyPhoto(photoId: string, verified: boolean): Promise<void> {
  await expectOk(
    await fetch(`${API}/admin/photos/${photoId}/verify`, {
      method: 'POST',
      headers: authHeaders(true),
      body: JSON.stringify({ verified }),
    }),
  );
}
export async function adminDeletePhoto(photoId: string): Promise<void> {
  await expectOk(await fetch(`${API}/admin/photos/${photoId}`, { method: 'DELETE', headers: authHeaders(false) }));
}

export const thumbnailUrl = (id: string): string => `${API}/designs/${id}/thumbnail.png`;

/** Request a server-rendered distribution PDF for the current (unsaved) design. */
export async function exportDistributionPdf(
  store: DesignStore,
  map: SeatMap,
  opts: { title: string; cardsPerBag: number; colorNames?: string[] },
): Promise<Blob> {
  const cellsGzB64 = toB64(await gzip(store.cells));
  const res = await fetch(`${API}/export/pdf`, {
    method: 'POST',
    headers: authHeaders(true),
    body: JSON.stringify({
      title: opts.title,
      templateId: map.templateRef.id,
      templateVersion: map.templateRef.version,
      palette: store.palette,
      cellsGzB64,
      cardsPerBag: opts.cardsPerBag,
      colorNames: opts.colorNames,
    }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({ error: res.statusText }))) as { error?: string };
    throw new Error(err.error ? await tErrLater(err.error) : `export failed (${res.status})`);
  }
  return res.blob();
}

// ============ social client ============

export interface PublicProfile {
  id: string;
  username: string;
  handle: string | null;
  followerCount: number;
  followingCount: number;
  designCount: number;
  isFollowing?: boolean;
}

export interface CommentItem {
  id: string;
  designId: string;
  authorId: string;
  authorName: string;
  /** The author holds a paid Pro pass (the Supporter crown). */
  authorSupporter?: boolean;
  parentId: string | null;
  body: string;
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  kind: string;
  actorId: string | null;
  actorName: string | null;
  designId: string | null;
  designTitle: string | null;
  commentId: string | null;
  readAt: string | null;
  createdAt: string;
}

/** Set a design's creator explanation + remix permission (owner only). */
export async function setPublishMeta(id: string, description: string | null, allowRemix: boolean): Promise<void> {
  forgetDesign(id);
  const res = await fetch(`${API}/designs/${id}/publish-meta`, {
    method: 'PUT',
    headers: authHeaders(true),
    body: JSON.stringify({ description, allowRemix }),
  });
  if (!res.ok) throw new Error(`could not save publish details (${res.status})`);
}

/**
 * Store the designer's answer to "Let TifoMaker feature this on its social
 * accounts" (owner only). Leaves the description and remix setting as they are.
 */
export async function setSocialFeature(id: string, socialFeature: boolean): Promise<void> {
  forgetDesign(id);
  const res = await fetch(`${API}/designs/${id}/publish-meta`, {
    method: 'PUT',
    headers: authHeaders(true),
    body: JSON.stringify({ socialFeature }),
  });
  if (!res.ok) throw new Error(`could not save the social feature answer (${res.status})`);
}

/** The stored answer to the social-feature box, or null when not yet agreed (or unknown). */
export async function fetchSocialFeature(id: string): Promise<boolean | null> {
  const data = await designJson(id);
  return typeof data.socialFeature === 'boolean' ? data.socialFeature : null;
}

/** Remix a public design into the caller's account; returns the new design id. */
export async function remixDesign(id: string, title?: string): Promise<{ id: string }> {
  const res = await fetch(`${API}/designs/${id}/remix`, {
    method: 'POST',
    headers: authHeaders(true),
    body: JSON.stringify({ title }),
  });
  if (!res.ok) {
    const e = (await res.json().catch(() => ({ error: res.statusText }))) as { error?: string };
    throw new Error(e.error ? await tErrLater(e.error) : `remix failed (${res.status})`);
  }
  return res.json() as Promise<{ id: string }>;
}

export async function followUser(userId: string): Promise<void> {
  const res = await fetch(`${API}/users/${userId}/follow`, { method: 'POST', headers: authHeaders(false) });
  if (!res.ok) throw new Error(`follow failed (${res.status})`);
}
export async function unfollowUser(userId: string): Promise<void> {
  const res = await fetch(`${API}/users/${userId}/follow`, { method: 'DELETE', headers: authHeaders(false) });
  if (!res.ok) throw new Error(`unfollow failed (${res.status})`);
}

export async function searchUsers(q: string): Promise<PublicProfile[]> {
  // Signed-in only on the server (an open search listed every account), so the
  // token goes with it; without one this always answered 401 and the creator
  // search on /community never found anyone.
  const res = await fetch(`${API}/users/search?q=${encodeURIComponent(q)}`, { headers: authHeaders(false) });
  if (!res.ok) return [];
  return res.json() as Promise<PublicProfile[]>;
}

export async function listComments(designId: string): Promise<CommentItem[]> {
  const res = await fetch(`${API}/designs/${designId}/comments`);
  if (!res.ok) return [];
  return res.json() as Promise<CommentItem[]>;
}
export async function addComment(designId: string, body: string, parentId: string | null): Promise<CommentItem> {
  const res = await fetch(`${API}/designs/${designId}/comments`, {
    method: 'POST',
    headers: authHeaders(true),
    body: JSON.stringify({ body, parentId }),
  });
  if (!res.ok) {
    const e = (await res.json().catch(() => ({ error: res.statusText }))) as { error?: string };
    throw new Error(e.error ? await tErrLater(e.error) : `comment failed (${res.status})`);
  }
  return res.json() as Promise<CommentItem>;
}
export async function deleteComment(commentId: string): Promise<void> {
  const res = await fetch(`${API}/comments/${commentId}`, { method: 'DELETE', headers: authHeaders(false) });
  if (!res.ok) throw new Error(`delete failed (${res.status})`);
}

export async function listNotifications(): Promise<{ unread: number; items: NotificationItem[] }> {
  const res = await fetch(`${API}/notifications`, { headers: authHeaders(false) });
  if (!res.ok) return { unread: 0, items: [] };
  return res.json() as Promise<{ unread: number; items: NotificationItem[] }>;
}
/**
 * The bell's unread count, for the 60 s poll (performance plan P2.16).
 *
 * GET /api/notifications/unread answers `{ unread }` alone, so a poll no longer
 * downloads the whole list (two queries and about 15 KB) only to read one
 * number; the list is fetched when the bell is opened. A server without the
 * route yet answers 404: the full list is asked for instead, as before, and
 * for the rest of this page so the poll does not knock twice every minute.
 */
let unreadRoute = true;
export async function unreadNotifications(): Promise<number> {
  if (unreadRoute) {
    const res = await fetch(`${API}/notifications/unread`, { headers: authHeaders(false) });
    if (res.ok) {
      const body = (await res.json().catch(() => null)) as { unread?: unknown } | null;
      return typeof body?.unread === 'number' && Number.isFinite(body.unread) && body.unread > 0 ? body.unread : 0;
    }
    if (res.status !== 404) return 0;
    unreadRoute = false;
  }
  return (await listNotifications()).unread;
}
export async function markNotificationsRead(id?: string): Promise<void> {
  await drained(fetch(`${API}/notifications/read`, {
    method: 'POST',
    headers: authHeaders(true),
    body: JSON.stringify({ id }),
  }));
}

// ============ B2B leads ============

export interface LeadInput {
  name: string;
  email: string;
  organization?: string;
  orgType?: string;
  message?: string;
}

/** Submit a B2B lead from the For Clubs page. */
export async function submitLead(lead: LeadInput): Promise<{ ok: boolean; id?: string }> {
  const res = await fetch(`${API}/leads`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(lead),
  });
  if (!res.ok) {
    const e = (await res.json().catch(() => ({ error: res.statusText }))) as { error?: string };
    throw new Error(e.error ? await tErrLater(e.error) : `submission failed (${res.status})`);
  }
  return res.json() as Promise<{ ok: boolean; id?: string }>;
}

// ---------- AI Tifo Designer ----------

const AI_UNLOCK_KEY = 'tifo_ai_unlock_v1';

/** The admin AI-unlock token (opaque, server-signed). Persists across sessions. */
export function aiUnlockToken(): string | null {
  try {
    return localStorage.getItem(AI_UNLOCK_KEY);
  } catch {
    return null;
  }
}
function setAiUnlockToken(t: string | null): void {
  try {
    if (t) localStorage.setItem(AI_UNLOCK_KEY, t);
    else localStorage.removeItem(AI_UNLOCK_KEY);
  } catch {
    /* storage unavailable */
  }
}

/** Auth headers, plus the AI admin-unlock token when present. */
function aiHeaders(json: boolean): Record<string, string> {
  const h = authHeaders(json);
  const tok = aiUnlockToken();
  if (tok) h['x-ai-unlock'] = tok;
  return h;
}

/** Exchange the admin password for a signed unlock token (stored locally). */
export async function unlockAi(password: string): Promise<boolean> {
  const res = await fetch(`${API}/ai/unlock`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) return false;
  const data = (await res.json().catch(() => null)) as { token?: string } | null;
  if (!data?.token) return false;
  setAiUnlockToken(data.token);
  return true;
}

export interface AiQuota {
  used: number;
  limit: number;
  remaining: number;
  provider?: string;
  /** True when the caller has admin access. */
  admin?: boolean;
  /** True when the caller has unlimited use (admin or paid). */
  unlimited?: boolean;
  /** Seconds until the hourly quota resets (for the "resets in …" UI). */
  resetInSec?: number;
  /** Pro's allowances are on for this account (server/src/proPlan.ts). */
  live?: boolean;
  /** With live: which allowance these numbers are, its window and when it comes back. */
  kind?: AllowanceKind;
  period?: 'day' | 'week' | 'month';
  resetAt?: string;
  plan?: ProPlan;
  /** From GET /api/ai/quota, with live: every allowance at once. */
  allowances?: Record<AllowanceKind, Allowance>;
  /**
   * AI Critique's own counters, for every signed-in account whether or not
   * Pro is on for it. Null: not counted (an admin session).
   */
  review?: ReviewQuota | null;
  /** What each plan gives, so a panel can say it before anything is spent. */
  limits?: AiLimits;
}

/** A review and a chat message each have a counter; neither draws from the AI designs'. */
export interface ReviewQuota {
  plan: ProPlan;
  critique: Allowance;
  chat: Allowance;
}
type LimitWindows = { period: 'day' | 'week' | 'month'; limit: number }[];
export interface AiLimits {
  free: { std: LimitWindows; critique: LimitWindows; chat: LimitWindows };
  pro: { std: LimitWindows; critique: LimitWindows; chat: LimitWindows };
}

export interface AiGenerateResult {
  spec: TifoSpec;
  quota: AiQuota;
  source: 'model' | 'offline' | 'quick';
  /** Server-side diagnostics (image-gen failures) for the UI. */
  notes?: string[];
  /** Structured result: full or degraded, and whether it cost a design. */
  outcome?: AiOutcome;
}

/**
 * Returned by generate when premium can't deliver right now (busy, or hourly cap
 * reached): the client offers a choice — use the free Quick Designer, or wait + retry.
 */
/**
 * What the caller actually received. 'degraded' means the design rendered but
 * is missing part of what a premium call promises — a hero picture the image
 * provider would not produce — and `charged` says whether it cost a design.
 */
export interface AiOutcome {
  kind: 'full' | 'degraded';
  /** How many pictures never arrived. A count, so the UI can translate it. */
  missingCount?: number;
  of?: number;
  charged: boolean;
}

/**
 * Why premium could not deliver, as the one vendor-free word the server sends
 * (server/src/aiFailure.ts → publicCause). The panel turns it into a
 * translated sentence with a next step; the provider's own text is recorded
 * for /admin → AI and never reaches the editor.
 */
export type AiCause = 'busy' | 'resting' | 'slow' | 'content' | 'garbled' | 'unavailable';
const AI_CAUSES: readonly AiCause[] = ['busy', 'resting', 'slow', 'content', 'garbled', 'unavailable'];
const asCause = (v: unknown): AiCause | undefined => (AI_CAUSES as readonly unknown[]).includes(v) ? (v as AiCause) : undefined;

export interface AiChoice {
  needsChoice: true;
  reason: 'busy' | 'quota' | 'premium_off';
  retryAfterSec: number;
  quota: AiQuota;
  /** Present when reason is 'busy'. */
  cause?: AiCause;
  /** With Pro on: which allowance ran out, and on which plan. */
  kind?: AllowanceKind;
  plan?: ProPlan;
}

/** Error thrown by the AI calls; `status` 403 with `locked` = admin-only. */
export interface AiError extends Error {
  status?: number;
  quota?: AiQuota;
  locked?: boolean;
  /** Why access was denied: 'signin', 'verify' (email), or 'quota' (limit reached). */
  reason?: 'signin' | 'verify' | 'quota';
  /** With a refused quota: what an account would get (the panel says it while signed out). */
  limits?: AiLimits;
}

/**
 * Ask the server to design a tifo from a prompt. Returns a validated TifoSpec
 * (the client compiles it to seats). On failure throws an AiError whose `status`
 * distinguishes 403 (locked, admin-only), 401 (sign in), 402 (out of credits).
 */
export async function generateAiTifo(
  prompt: string,
  opts: { mode?: 'super'; stadium?: string; engine?: 'offline'; signal?: AbortSignal; kit?: { name: string; colours: string[]; font?: string } } = {},
): Promise<AiGenerateResult | AiChoice> {
  const res = await fetch(`${API}/ai/generate`, {
    method: 'POST',
    headers: aiHeaders(true),
    signal: opts.signal,
    body: JSON.stringify({
      prompt,
      ...(opts.mode ? { mode: opts.mode } : {}),
      ...(opts.stadium ? { stadium: opts.stadium } : {}),
      ...(opts.engine ? { engine: opts.engine } : {}),
      // The club kit in use in this project (ui/kitActive.ts): its colours and font for the designer.
      ...(opts.kit ? { kit: opts.kit } : {}),
    }),
  });
  const data = (await res.json().catch(() => null)) as
    | ({ needsChoice?: boolean; reason?: string; retryAfterSec?: number; quota?: AiQuota; error?: string; locked?: boolean; cause?: unknown } & Partial<AiGenerateResult>)
    | null;
  if (!res.ok) {
    const err = new Error(data?.error ? await tErrLater(data.error) : `generation failed (${res.status})`) as AiError;
    err.status = res.status;
    err.quota = data?.quota;
    err.locked = data?.locked;
    err.reason = data?.reason as AiError['reason'];
    throw err;
  }
  if (data?.needsChoice) {
    const extra = data as { kind?: unknown; plan?: unknown };
    return {
      needsChoice: true,
      reason: (data.reason ?? 'busy') as AiChoice['reason'],
      retryAfterSec: data.retryAfterSec ?? 90,
      quota: data.quota as AiQuota,
      ...(asCause(data.cause) ? { cause: asCause(data.cause) } : {}),
      ...(isKind(extra.kind) ? { kind: extra.kind } : {}),
      ...(isPlan(extra.plan) ? { plan: extra.plan } : {}),
    };
  }
  return data as AiGenerateResult;
}

/** Read AI access/quota. Throws an AiError (status 403, locked) when admin-only. */
export async function fetchAiQuota(): Promise<AiQuota> {
  const res = await fetch(`${API}/ai/quota`, { headers: aiHeaders(false) });
  const data = (await res.json().catch(() => null)) as (AiQuota & { error?: string; locked?: boolean; reason?: AiError['reason'] }) | null;
  if (!res.ok) {
    const err = new Error(data?.error ? await tErrLater(data.error) : `request failed (${res.status})`) as AiError;
    err.status = res.status;
    err.locked = data?.locked;
    err.reason = data?.reason;
    err.limits = data?.limits;
    throw err;
  }
  return data as AiQuota;
}

// ------------------------------------------------------- AI Critique ---
// A review of the design in hand and follow-up messages about it
// (server/src/aiReview.ts). The server answers with typed fixes; this file
// only carries them. Each is checked again against the live design before it
// is applied (core/fixOps.ts).

/** One fix as the server sent it: `op` is checked with parseFixOp before use. */
export interface ReviewFixWire { id: string; why: string; op: unknown }
export interface ReviewAnswer {
  intent: { summary: string; sure: boolean; question: string | null };
  reply: string | null;
  fixes: ReviewFixWire[];
  ideas: { text: string; brief: string }[];
  /** Whether this used one of the account's reviews or messages. */
  counted?: boolean;
  review?: ReviewQuota | null;
}
/** Why a review did not come, in terms the panel acts on. */
export interface ReviewRefusal {
  ok: false;
  status: number;
  /** 'signin' | 'verify' (who may ask), 'quota' (used up), 'blocked' (the prompt screen), 'busy' (try again), 'offline'. */
  reason: 'signin' | 'verify' | 'quota' | 'blocked' | 'busy' | 'offline' | 'failed';
  cause?: AiCause;
  message?: string;
  review?: ReviewQuota | null;
}
export type ReviewResult = ({ ok: true } & ReviewAnswer) | ReviewRefusal;

export interface ReviewRequest {
  design: string;
  lang: 'en' | 'ar';
  ctx: unknown;
  intent?: string;
  image?: string;
}

async function postReview(path: string, body: unknown, signal?: AbortSignal): Promise<ReviewResult> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, { method: 'POST', headers: aiHeaders(true), body: JSON.stringify(body), signal });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    return { ok: false, status: 0, reason: 'offline' };
  }
  const data = (await res.json().catch(() => null)) as (ReviewAnswer & { error?: string; reason?: string; cause?: AiCause }) | null;
  if (res.ok && data && Array.isArray(data.fixes) && Array.isArray(data.ideas) && data.intent) return { ok: true, ...data };
  const r = data?.reason;
  const reason: ReviewRefusal['reason'] =
    r === 'signin' || res.status === 401 ? 'signin'
      : r === 'verify' ? 'verify'
        : r === 'quota' || res.status === 429 ? 'quota'
          : r === 'blocked' ? 'blocked'
            : r === 'busy' || res.status === 503 ? 'busy' : 'failed';
  return {
    ok: false, status: res.status, reason, cause: data?.cause, review: data?.review,
    ...(reason === 'blocked' && data?.error ? { message: await tErrLater(data.error) } : {}),
  };
}

/** Ask for a review of the design in hand. */
export function reviewAiTifo(req: ReviewRequest, signal?: AbortSignal): Promise<ReviewResult> {
  return postReview('/ai/review', req, signal);
}

/** One follow-up message about the same design. */
export function chatAiTifo(req: ReviewRequest & { message: string; history: { role: 'user' | 'ai'; text: string }[]; fixes?: string }, signal?: AbortSignal): Promise<ReviewResult> {
  return postReview('/ai/review/chat', req, signal);
}


// ---------------------------------------------------------------- Pro ---
// Everything here only DISPLAYS what the server decided (server/src/pro.ts).
// Nothing a page sends can change a plan, a limit or the gift.

/** 'std' is an AI design: every design is the one whole-stadium pipeline, so there is no Super allowance. */
export type AllowanceKind = 'std' | 'polish' | 'photo' | 'cutout' | 'critique' | 'chat';
/** One paid plan, a month of Pro; and the 7-day gift. */
export type ProPlan = 'free' | 'monthly' | 'gift';
const KINDS: readonly AllowanceKind[] = ['std', 'polish', 'photo', 'cutout', 'critique', 'chat'];
const PLANS: readonly ProPlan[] = ['free', 'monthly', 'gift'];
const isKind = (v: unknown): v is AllowanceKind => (KINDS as readonly unknown[]).includes(v);
const isPlan = (v: unknown): v is ProPlan => (PLANS as readonly unknown[]).includes(v);

export interface Allowance {
  kind: AllowanceKind;
  used: number;
  limit: number;
  remaining: number;
  period: 'day' | 'week' | 'month';
  resetAt: string;
}

/** The gift never expires unclaimed: an offer waits until it is started. */
export type GiftState =
  | { state: 'none' }
  | { state: 'offered'; days: number }
  /** `auto`: it started by itself; `welcome`: its holder has not been shown that Pro is on; `offersOk`: they asked for Pro's offers by email. */
  | { state: 'active'; endsAt: string; days: number; auto?: true; welcome?: true; offersOk?: boolean }
  /** `endCard`: the card that says it ended has not been shown; `made`: what they did with Pro while it ran. */
  | { state: 'used'; endedAt: string | null; auto?: true; endCard?: true; made?: { items: Record<string, number>; ai: number } };

export type PlanLimits = Record<AllowanceKind, { period: 'day' | 'week' | 'month'; limit: number }[]>;

/** What an order buys: 30 days of Pro, the match pass, or the year (server/src/proPlan.ts Product). All three are the same Pro. */
export type ProProduct = 'monthly' | 'match' | 'year';
export const asProProduct = (v: unknown): ProProduct => (v === 'match' || v === 'year' ? v : 'monthly');

export interface ProOffer {
  /** What Free and Pro allow, from the server's settings (for the Pro page's table). */
  limits?: { free: PlanLimits; pro: PlanLimits };
  /** Kinds Pro gives more of that the page and the sheets do not list (server/src/proPlan.ts UNLISTED). */
  unlisted?: AllowanceKind[];
  currency: string;
  /** The one plan: a month of Pro. */
  monthly: { price: number; days: number };
  gift: { days: number };
  paymentsOpen: boolean;
  /** Present ('form') when Pro is paid on Moyasar's form on /pro rather than its hosted page (payments v2). */
  checkout?: 'form';
  /** "Keep Pro on" (auto-renew) is offered at checkout (payments v2). */
  autoRenew?: boolean;
  /** What every renewal costs: the regular price, whatever the first month costs. */
  renewPrice?: number;
  /**
   * The launch price is what `monthly.price` is now (server/src/proLaunch.ts):
   * the regular price it gives way to, and the instant it does. 'strike' shows
   * the regular price crossed out, which the server only says with a discount
   * licence number to print; 'plain' never shows a crossed-out price.
   */
  launch?: { regular: number; until: string; display: 'plain' | 'strike'; licence?: string };
  /** The match pass, while it is sold to this visitor: its price, and its length in days and in hours. */
  match?: { price: number; days: number; hours: number };
  /** The year, while it is sold to this visitor: its price, its length, and a twelfth of the price as "a month" of it (server: PRO_YEAR). */
  year?: { price: number; days: number; perMonth: number };
  /** /pro is the three-plan page and the sheets name every plan on sale (server: PRO_THREE_PLANS). */
  plans?: boolean;
  /** Pro's versions and the account offer show on Post it and share (server: PRO_POST_OFFERS). */
  post?: boolean;
  /** On Post it, Pro's row starts open with the fan's own film playing (server: PRO_POST_OPEN). */
  postOpen?: boolean;
  /** A new account with a verified email gets the 7 days by itself (server: PRO_AUTO_GIFT). */
  autoGift?: boolean;
  /** No new 7 days are given for now (server: PRO_GIFT_PAUSE): nothing on the site promises them. */
  giftPaused?: boolean;
}

/**
 * The founders offer as this account sees it (server/src/proLaunch.ts): still
 * open to it (pay by `until` and the first month is `total` days), or taken
 * with its first purchase.
 */
export interface FounderState {
  state: 'open' | 'used';
  until: string;
  bonusDays: number;
  total: number;
  order?: string;
}

/**
 * The coming-soon plans /pro shows to everyone (server/src/proRoutes
 * soonOffer): the allowances and the gift, and no price.
 */
export interface ProSoon {
  limits: { free: PlanLimits; pro: PlanLimits };
  /** Kinds the page does not list (server/src/proPlan.ts UNLISTED). */
  unlisted?: AllowanceKind[];
  monthly: { days: number };
  gift: { days: number };
}

export interface ProState {
  /** Pro is on for this visitor. False: show nothing about Pro but the /pro page's coming-soon plans. */
  live: boolean;
  signedIn: boolean;
  emailVerified?: boolean;
  plan?: ProPlan;
  pass?: { plan: ProPlan; startsAt: string; endsAt: string } | null;
  supporter?: boolean;
  /** This account has (or had) auto-renew: the account page shows it (payments v2). */
  renewal?: boolean;
  /** This account bought something: the account page lists it (server/src/payRoutes.ts /api/pro/purchases). */
  purchases?: boolean;
  /** A refund this account has not been shown on the site yet: said once, then marked seen. */
  refundNotice?: { order: string; amount: number; at: string; test: boolean };
  /** Only for a founder, after Pro has gone on sale: nobody else is told anything. */
  founder?: FounderState;
  allowances?: Record<AllowanceKind, Allowance>;
  gift?: GiftState;
  /** This account's Pro has ended and it has not said what it rates it: ask, once (server: PRO_RATINGS). */
  rate?: { plan: ProPlan };
  /** Pro is running and the server counts what it is used for (PRO_USE_LOG): an export names its Pro items (ui/proUse.ts). */
  useLog?: boolean;
  notified?: boolean;
  offer?: ProOffer;
  soon?: ProSoon;
  now?: string;
}

const PRO_MEMO_MS = 20_000;
let proMemo: { gen: number; at: number; p: Promise<ProState> } | null = null;

/**
 * Pro as the server sees this visitor. Kept for a few seconds per session, so
 * the header chip, the gift card and the panel on one page ask once.
 */
export function fetchPro(fresh = false): Promise<ProState> {
  if (!fresh && proMemo && proMemo.gen === tokenGen && Date.now() - proMemo.at < PRO_MEMO_MS) return proMemo.p;
  const p = fetch(`${API}/pro`, { headers: authHeaders(false) })
    .then(async (r) => (r.ok ? ((await r.json()) as ProState) : { live: false, signedIn: isSignedIn() }))
    .catch(() => ({ live: false, signedIn: isSignedIn() }) as ProState);
  proMemo = { gen: tokenGen, at: Date.now(), p };
  return p;
}

/** Something about this account's Pro changed (the gift was accepted, say). */
export function forgetPro(): void {
  proMemo = null;
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('tifo:pro'));
}

/**
 * The gift offer was shown on this page (the card on My projects, the gift
 * sheet). Sent once per page load; the server keeps the first time only. It
 * changes nothing for the fan: it is how /admin knows who saw the offer.
 */
let giftSeenSent = false;
export function markGiftSeen(): void {
  if (giftSeenSent) return;
  giftSeenSent = true;
  // The answer is read to its end: a response left unread keeps the request open.
  void fetch(`${API}/pro/gift/seen`, { method: 'POST', headers: authHeaders(true), body: '{}' })
    .then((res) => res.text())
    .catch(() => {
      giftSeenSent = false;
    });
}

/** A small POST to one of the gift's routes; the answer is read to its end and thrown away. Never throws. */
function giftPost(path: string, body: unknown): Promise<boolean> {
  return fetch(`${API}/pro/gift/${path}`, { method: 'POST', headers: authHeaders(true), body: JSON.stringify(body) })
    .then(async (res) => {
      await res.text().catch(() => '');
      return res.ok;
    })
    .catch(() => false);
}

/**
 * The welcome ("Pro is on for 7 days") was shown. `offers` is the box on it:
 * whether the fan wants Pro's news and offers by email (only ever their own tick).
 */
export async function giftWelcomed(offers: boolean): Promise<void> {
  await giftPost('welcomed', { offers });
  proMemo = null;
}

/** The card that says the gift ended was shown: once per gift. */
export async function giftEndSeen(): Promise<void> {
  await giftPost('end-seen', {});
  proMemo = null;
}

/** The rating question was shown: the server does not ask again about this pass. */
export async function proRatingAsked(): Promise<void> {
  await fetch(`${API}/pro/rating/asked`, { method: 'POST', headers: authHeaders(true), body: '{}' })
    .then((res) => res.text())
    .catch(() => '');
  proMemo = null;
}

/** Send what this account rates Pro: stars, its own words if any, and whether those words may be shown with its name. */
export async function sendProRating(r: { stars: number; comment: string; show: boolean; lang: 'en' | 'ar' }): Promise<boolean> {
  const ok = await fetch(`${API}/pro/rating`, { method: 'POST', headers: authHeaders(true), body: JSON.stringify(r) })
    .then(async (res) => {
      await res.text().catch(() => '');
      return res.ok;
    })
    .catch(() => false);
  proMemo = null;
  return ok;
}

/** What the site shows of Pro's ratings (server/src/pro.ts ratingsShown). `show` false: nothing is shown. */
export interface ProRatings {
  show: boolean;
  count?: number;
  average?: number;
  quotes?: { stars: number; comment: string; username: string; lang: 'en' | 'ar' | null }[];
}

export function fetchProRatings(): Promise<(ProRatings & { count: number; average: number; quotes: NonNullable<ProRatings['quotes']> }) | null> {
  return fetch(`${API}/pro/ratings`)
    .then(async (r) => (r.ok ? ((await r.json()) as ProRatings) : null))
    .then((d) => (d?.show && typeof d.count === 'number' && typeof d.average === 'number' ? { show: true, count: d.count, average: d.average, quotes: d.quotes ?? [] } : null))
    .catch(() => null);
}

/** An export carrying these Pro items left the site while the gift ran (ui/proUse.ts): kept for the end card. */
export function giftUsed(items: string[]): void {
  if (items.length) void giftPost('used', { items });
}

/**
 * An export carrying these Pro items left the site while Pro was running, by
 * each item's short word (ui/proUse.ts perksOf): counted per account for
 * /admin, only where the server said it counts (ProState.useLog). The answer
 * is read and dropped: nothing waits on it.
 */
export function proUsed(perks: string[]): void {
  if (!perks.length) return;
  void fetch(`${API}/pro/use`, { method: 'POST', headers: authHeaders(true), body: JSON.stringify({ perks }) })
    .then((res) => res.text())
    .catch(() => '');
}

export async function acceptProGift(): Promise<{ ok: true; endsAt: string } | { ok: false; reason: string; status: number }> {
  try {
    const res = await fetch(`${API}/pro/gift/accept`, { method: 'POST', headers: authHeaders(true), body: '{}' });
    const data = (await res.json().catch(() => null)) as { endsAt?: string; reason?: string } | null;
    forgetPro();
    if (res.ok && data?.endsAt) return { ok: true, endsAt: data.endsAt };
    return { ok: false, reason: data?.reason ?? 'failed', status: res.status };
  } catch {
    return { ok: false, reason: 'offline', status: 0 };
  }
}

// ------------------------------------------------------- buying Pro ---
// Payments v1 (server/src/payments.ts): a month of Pro paid on Moyasar's own
// page. Nothing here sees a card: "Get Pro" asks the server for the page's
// address and the browser goes there; coming back, the page asks whether the
// order is paid, and the server asks Moyasar.

export type CheckoutRefusal = 'off' | 'verify' | 'held' | 'busy' | 'unavailable' | 'signin' | 'offline';

/**
 * What Moyasar's payment form needs for an order (server/src/payments.ts
 * FormConfig). The publishable key is public by design; the amount shown here
 * is only what the form displays and asks for: the server gives Pro for the
 * order's own amount, read back from Moyasar, whatever a browser sends.
 */
export interface CheckoutForm {
  publishableKey: string;
  amount: number;
  currency: 'SAR';
  description: string;
  callbackUrl: string;
  givenId: string;
  methods: ('creditcard' | 'applepay' | 'stcpay' | 'samsungpay')[];
  networks: string[];
  applePay: { label: string; country: string } | null;
  samsungPay: { serviceId: string; orderNumber: string } | null;
  /** `price` is what each renewal charges (the regular price); `nextAt` the first renewal's date. */
  renew: { price: number; days: number; nextAt: string; methods: string[]; mada: boolean } | null;
  /** The founders offer on this order: paid by `until`, it buys `total` days. */
  founder?: { until: string; bonusDays: number; total: number } | null;
  /** What the order buys (30 days of Pro, or the match pass) and for how many days. */
  product?: ProProduct;
  days?: number;
}

export type CheckoutStart =
  | { ok: true; url: string; order: string }
  | { ok: true; form: CheckoutForm; order: string }
  | { ok: false; reason: CheckoutRefusal; endsAt?: string };

export async function startCheckout(lang: 'en' | 'ar', what: { product?: ProProduct; src?: string | null } = {}): Promise<CheckoutStart> {
  try {
    // The product is named here; its price and its length are the server's. `src` is where the offer was seen, for /admin's counts.
    const body = { lang, ...(what.product && what.product !== 'monthly' ? { product: what.product } : {}), ...(what.src ? { src: what.src } : {}) };
    const res = await fetch(`${API}/pro/pay/checkout`, { method: 'POST', headers: authHeaders(true), body: JSON.stringify(body) });
    const data = (await res.json().catch(() => null)) as { url?: string; form?: CheckoutForm; order?: string; reason?: CheckoutRefusal; endsAt?: string } | null;
    // The address is Moyasar's page as our server got it from Moyasar's API; never anything but https.
    if (res.ok && data?.url && data.order && /^https:\/\//i.test(data.url)) return { ok: true, url: data.url, order: data.order };
    // Or the order to open Moyasar's form for, here on the page.
    if (res.ok && data?.form && data.order && /^pk_(test|live)_/.test(data.form.publishableKey ?? '')) return { ok: true, form: data.form, order: data.order };
    if (res.status === 401) return { ok: false, reason: 'signin' };
    return { ok: false, reason: data?.reason ?? (res.status === 404 ? 'off' : 'unavailable'), endsAt: data?.endsAt };
  } catch {
    return { ok: false, reason: 'offline' };
  }
}

/**
 * Read a response to its end and throw it away. A fetch whose body is never
 * read stays open in the browser (the page never goes quiet, and a connection
 * is held); every call below that only wants the status does this.
 */
const drain = (res: Response): Promise<unknown> => res.arrayBuffer().catch(() => null);

export type OrderStatus = 'pending' | 'paid' | 'refunded' | 'failed' | 'expired';

/** Why a payment did not go through, as the server sorted it (server/src/moyasar.ts FailKind). */
export type PayFail = 'auth' | 'cancelled' | 'unavailable' | 'rejected' | 'error' | 'funds' | 'expired_card' | 'declined';

export interface OrderView {
  status: OrderStatus;
  endsAt: string | null;
  why: PayFail | null;
  /** "Keep Pro on" was ticked with this order, and whether it took (some methods cannot renew). */
  kept: boolean;
  renews: boolean;
  /** The founders bonus this order's pass was given, with the days it bought. */
  bonusDays?: number;
  days?: number;
  /** What it bought: 30 days of Pro, or the match pass. */
  product?: ProProduct;
}

/** "Stop these emails", from the founders email's link. True when it worked. */
export async function stopProMail(token: string): Promise<boolean> {
  try {
    const res = await fetch(`${API}/pro/mail/stop`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ t: token }) });
    await drain(res);
    return res.ok;
  } catch {
    return false;
  }
}

/** Whether an order of this account's is paid yet (the server reads it from Moyasar). Null: not ours, or no answer. */
export async function fetchOrder(id: string): Promise<OrderView | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  try {
    const res = await fetch(`${API}/pro/pay/order/${id}`, { headers: authHeaders(false) });
    if (!res.ok) {
      await drain(res);
      return null;
    }
    const data = (await res.json()) as Partial<OrderView>;
    if (!data.status) return null;
    return {
      status: data.status, endsAt: data.endsAt ?? null, why: data.why ?? null, kept: data.kept === true, renews: data.renews === true,
      // The founders bonus and the product ride along when the server says them: the page's "paid" words follow them.
      ...(typeof data.bonusDays === 'number' && typeof data.days === 'number' ? { bonusDays: data.bonusDays, days: data.days } : {}),
      product: asProProduct(data.product),
    };
  } catch {
    return null;
  }
}

/** "Keep Pro on", ticked or unticked on an open order. True only when the server recorded it. */
export async function setKeepPro(order: string, keep: boolean): Promise<boolean> {
  try {
    const res = await fetch(`${API}/pro/pay/keep`, { method: 'POST', headers: authHeaders(true), body: JSON.stringify({ order, keep }) });
    await drain(res);
    return res.ok;
  } catch {
    return false;
  }
}

/** The form sent a payment for this order. Best effort: it only stops the order being offered again. */
export async function markPayAttempt(order: string): Promise<void> {
  try {
    await drain(await fetch(`${API}/pro/pay/attempt`, { method: 'POST', headers: authHeaders(true), body: JSON.stringify({ order }), keepalive: true }));
  } catch {
    /* the server finds out from Moyasar anyway */
  }
}

/** Auto-renew as its account sees it (server/src/payRoutes.ts subView). */
export interface RenewalView {
  status: 'active' | 'failing' | 'cancelled' | 'ended';
  amount: number;
  days: number;
  nextAt: string | null;
  method: string | null;
  brand: string | null;
  lastFour: string | null;
  since: string;
  stoppedAt: string | null;
}

/** This account's auto-renew. Null when there is nothing to show (never had it, or signed out). */
export async function fetchRenewal(): Promise<{ offered: boolean; paused: boolean; sub: RenewalView | null } | null> {
  try {
    const res = await fetch(`${API}/pro/renew`, { headers: authHeaders(false) });
    if (!res.ok) {
      await drain(res);
      return null;
    }
    return (await res.json()) as { offered: boolean; paused: boolean; sub: RenewalView | null };
  } catch {
    return null;
  }
}

/** Turn auto-renew off (the account page). The Pro already paid for stays. */
export async function cancelRenewal(): Promise<{ sub: RenewalView | null } | null> {
  try {
    const res = await fetch(`${API}/pro/renew/cancel`, { method: 'POST', headers: authHeaders(true), body: '{}' });
    if (!res.ok) {
      await drain(res);
      return null;
    }
    return (await res.json()) as { sub: RenewalView | null };
  } catch {
    return null;
  }
}

/** Turn auto-renew off with the link from an email. No sign-in: the link can do nothing else. */
export async function stopRenewalByLink(t: string): Promise<{ endsAt: string | null } | null> {
  if (!/^[A-Za-z0-9_-]{24,64}$/.test(t)) return null;
  try {
    const res = await fetch(`${API}/pro/renew/stop`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ t }) });
    if (!res.ok) {
      await drain(res);
      return null;
    }
    const data = (await res.json()) as { endsAt?: string | null };
    return { endsAt: data.endsAt ?? null };
  } catch {
    return null;
  }
}

/** Whether a refund can still be asked for (server/src/payments.ts RefundState). */
export type RefundState = 'open' | 'late' | 'requested' | 'declined' | 'refunded' | 'none';

/** An order as the account page lists it (server/src/payRoutes.ts purchaseView). */
export interface PurchaseView {
  id: string;
  reference: string;
  status: 'paid' | 'refunded' | 'failed' | 'checking' | 'pending' | 'expired';
  amount: number;
  days: number;
  /** What it bought: 30 days of Pro, or the match pass. */
  product?: ProProduct;
  /** Extra days the order's pass was given: the founders bonus. */
  bonusDays?: number;
  /** 'creditcard', 'applepay', 'stcpay', ... and the card's scheme ('mada', 'visa', 'master') when known. */
  method: string | null;
  brand: string | null;
  test: boolean;
  renewal: boolean;
  createdAt: string;
  paidAt: string | null;
  endsAt: string | null;
  refundedAt: string | null;
  refunded: number;
  refund: { state: RefundState; until: string | null; used: boolean | null; reason: string | null; askedAt: string | null };
}

/** What this account bought. Null when there is nothing to show, or no answer. */
export async function fetchPurchases(): Promise<{ refundDays: number; orders: PurchaseView[] } | null> {
  try {
    const res = await fetch(`${API}/pro/purchases`, { headers: authHeaders(false) });
    if (!res.ok) {
      await drain(res);
      return null;
    }
    const data = (await res.json()) as { refundDays?: number; orders?: PurchaseView[] };
    return { refundDays: data.refundDays ?? 7, orders: Array.isArray(data.orders) ? data.orders : [] };
  } catch {
    return null;
  }
}

/** Ask for a refund of one of this account's orders. The server decides whether it still qualifies. */
export async function requestRefund(order: string, note: string): Promise<{ ok: true; state: 'requested' | 'refunded' } | { ok: false; reason: string }> {
  try {
    const res = await fetch(`${API}/pro/purchases/refund`, { method: 'POST', headers: authHeaders(true), body: JSON.stringify({ order, note: note.slice(0, 500) }) });
    const data = (await res.json().catch(() => null)) as { state?: 'requested' | 'refunded'; reason?: string } | null;
    if (res.ok && data?.state) {
      forgetPro();
      return { ok: true, state: data.state };
    }
    return { ok: false, reason: data?.reason ?? 'failed' };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

/** Send an order's receipt to the account's email again. */
export async function resendReceipt(order: string): Promise<'sent' | 'wait' | 'no_email' | 'failed'> {
  try {
    const res = await fetch(`${API}/pro/purchases/receipt`, { method: 'POST', headers: authHeaders(true), body: JSON.stringify({ order }) });
    const data = (await res.json().catch(() => null)) as { reason?: string } | null;
    if (res.ok) return 'sent';
    return data?.reason === 'wait' ? 'wait' : data?.reason === 'no_email' ? 'no_email' : 'failed';
  } catch {
    return 'failed';
  }
}

/** The one-time refund notice was shown: the server does not offer it again. */
export async function seenRefundNotice(order: string): Promise<void> {
  try {
    await drain(await fetch(`${API}/pro/refund-notice/seen`, { method: 'POST', headers: authHeaders(true), body: JSON.stringify({ order }), keepalive: true }));
    forgetPro();
  } catch {
    /* it shows once more on the next visit, which is harmless */
  }
}

/** "Tell me when Pro opens". True when it is recorded (now or before). */
export async function notifyPro(): Promise<boolean> {
  try {
    const res = await fetch(`${API}/pro/notify`, { method: 'POST', headers: authHeaders(true), body: '{}' });
    if (res.ok) forgetPro();
    return res.ok;
  } catch {
    return false;
  }
}

// ------------------------------------------------- the price question ---

export type PriceCurrency = 'SAR' | 'USD';
export interface PriceAnswer {
  amount: number;
  currency: PriceCurrency;
  comment: string | null;
  /** "Not for me": would not pay for Pro at all. */
  wontPay: boolean;
}

const PRICE_KEY = 'tifo_price_key_v1';
let priceKeyHere: string | null = null;

/**
 * This browser's own key for the price question, made the first time a
 * signed-out visitor answers: random, kept in localStorage, so they answer
 * once and can change their answer. The server keeps only its hash. Without
 * storage (a private window) it lasts as long as the page.
 */
function priceKey(): string {
  if (priceKeyHere) return priceKeyHere;
  try {
    const kept = localStorage.getItem(PRICE_KEY);
    if (kept && /^[A-Za-z0-9_-]{22,64}$/.test(kept)) return (priceKeyHere = kept);
  } catch { /* no storage: a key for this page only */ }
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  priceKeyHere = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  try { localStorage.setItem(PRICE_KEY, priceKeyHere); } catch { /* kept for this page only */ }
  return priceKeyHere;
}

/** The key, only when this browser has one already (reading never makes one). */
function priceKeyKept(): string | null {
  if (priceKeyHere) return priceKeyHere;
  try {
    const kept = localStorage.getItem(PRICE_KEY);
    return kept && /^[A-Za-z0-9_-]{22,64}$/.test(kept) ? kept : null;
  } catch {
    return null;
  }
}

/**
 * This visitor's answer so far (their account's, or this browser's), or
 * null; and how many answers there are altogether. Null when the server
 * cannot be asked, so a caller can tell "not answered" from "don't know".
 */
export async function fetchPriceAnswer(): Promise<{ answer: PriceAnswer | null; answered: number } | null> {
  const key = priceKeyKept();
  try {
    const res = await fetch(`${API}/pro/price`, { headers: { ...authHeaders(false), ...(key ? { 'x-price-device': key } : {}) } });
    if (!res.ok) return null;
    const d = (await res.json()) as { answer: PriceAnswer | null; answered?: number };
    return { answer: d.answer, answered: typeof d.answered === 'number' ? d.answered : 0 };
  } catch {
    return null;
  }
}

/** Send (or change) the answer. 'pace': too many from this address today; 'full': no more are taken. */
export async function sendPriceAnswer(
  a: PriceAnswer & { lang: 'en' | 'ar'; source: 'page' | 'editor' },
): Promise<{ ok: true; answer: PriceAnswer; told: boolean } | { ok: false; reason: 'pace' | 'full' | 'failed' }> {
  try {
    const res = await fetch(`${API}/pro/price`, {
      method: 'POST',
      headers: authHeaders(true),
      // Signed in, the account is who answers; a key this browser already has
      // goes along so an answer it gave signed out becomes the account's.
      body: JSON.stringify({
        amount: a.amount, currency: a.currency, comment: a.comment, wontPay: a.wontPay, lang: a.lang, source: a.source,
        device: token ? priceKeyKept() : priceKey(),
      }),
    });
    const data = (await res.json().catch(() => null)) as { answer?: PriceAnswer; told?: boolean; reason?: string } | null;
    if (res.ok && data?.answer) return { ok: true, answer: data.answer, told: data.told === true };
    const reason = res.status === 429 ? 'pace' : data?.reason === 'full' ? 'full' : 'failed';
    return { ok: false, reason };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

export interface CameraReadError extends Error {
  status: number;
  reason: 'pro' | 'quota' | 'busy' | 'signin' | 'verify' | 'failed';
}

/**
 * "Can the camera read it?": send one small picture of the tifo (PNG or JPEG
 * data URL, at most 600 KB), get back the words the cards spell ('' for none),
 * whether every letter was clear, and how many checks are left today. The
 * server checks and counts everything; this only carries the answer.
 */
export async function cameraRead(image: string, signal?: AbortSignal): Promise<{ text: string; sure: boolean; left: number | null }> {
  const res = await fetch(`${API}/ai/read`, { method: 'POST', headers: aiHeaders(true), body: JSON.stringify({ image }), signal });
  const data = (await res.json().catch(() => null)) as { text?: unknown; sure?: unknown; left?: unknown; reason?: string; error?: string } | null;
  if (res.ok && data && typeof data.text === 'string') {
    return { text: data.text.slice(0, 80), sure: data.sure === true, left: typeof data.left === 'number' ? data.left : null };
  }
  const err = new Error(data?.error ?? `camera check failed (${res.status})`) as CameraReadError;
  err.status = res.status;
  const r = data?.reason;
  err.reason = r === 'pro' || res.status === 404 ? 'pro' : r === 'quota' ? 'quota' : r === 'signin' || res.status === 401 ? 'signin' : r === 'verify' ? 'verify' : r === 'busy' ? 'busy' : 'failed';
  throw err;
}

export interface CutoutError extends Error {
  status: number;
  reason: 'quota' | 'refused' | 'busy' | 'unavailable' | 'signin' | 'verify' | 'failed';
  quota?: AiQuota;
}

/**
 * Smart cut-out: send a picture (PNG or JPEG data URL, at most 1,536 px), get
 * a transparent PNG back. The server checks and counts everything; this only
 * carries the answer.
 */
export async function smartCutout(image: string, signal?: AbortSignal): Promise<{ image: string; quota: AiQuota | null }> {
  const res = await fetch(`${API}/ai/cutout`, { method: 'POST', headers: aiHeaders(true), body: JSON.stringify({ image }), signal });
  const data = (await res.json().catch(() => null)) as { image?: string; quota?: AiQuota | null; reason?: string; error?: string } | null;
  if (res.ok && data?.image && /^data:image\/png;base64,/.test(data.image)) {
    forgetPro();
    return { image: data.image, quota: data.quota ?? null };
  }
  const err = new Error(data?.error ?? `cut-out failed (${res.status})`) as CutoutError;
  err.status = res.status;
  const r = data?.reason;
  err.reason =
    r === 'quota' ? 'quota'
      : r === 'refused' ? 'refused'
        : r === 'unavailable' ? 'unavailable'
          : r === 'signin' || res.status === 401 ? 'signin'
            : r === 'verify' ? 'verify'
              : r === 'busy' ? 'busy'
                : 'failed';
  if (data?.quota) err.quota = data.quota;
  throw err;
}

// ---------------------------------------------------------- tifo events ---
// Themed contests (server/src/eventRoutes.ts). With no event made, every call
// here answers "none".

export type EventStage = 'announced' | 'open' | 'voting' | 'closed' | 'result';

export interface TifoEventInfo {
  slug: string;
  titleEn: string;
  titleAr: string;
  lineEn: string;
  lineAr: string;
  announceAt: string;
  openAt: string;
  voteAt: string;
  closeAt: string;
  prizeDays: number;
  stage: EventStage;
  /** When the stage it is in ends; null when nothing more is timed. */
  stageEnds: string | null;
}

export interface EventCard {
  designId: string;
  title: string;
  titleAr: string | null;
  ownerId: string | null;
  ownerName: string;
  hasThumbnail: boolean;
  remixedFromName: string | null;
  /** Only once the result is confirmed. */
  votes?: number;
  place?: number;
  /** Only on an entry the organisers took out. */
  reason?: string;
}

export interface EventPage {
  event: TifoEventInfo;
  entries: EventCard[];
  out: EventCard[];
  podium: EventCard[];
  me: { signedIn: boolean; emailVerified: boolean; entry: string | null; votes: string[] };
}

/** The event the home and community pages speak of, or null (also when the request fails). */
export async function fetchCurrentEvent(): Promise<(TifoEventInfo & { winner: EventCard | null }) | null> {
  try {
    const res = await fetch(`${API}/events/current`);
    if (!res.ok) return null;
    return ((await res.json()) as { event: (TifoEventInfo & { winner: EventCard | null }) | null }).event;
  } catch {
    return null;
  }
}

export async function listEvents(): Promise<TifoEventInfo[]> {
  try {
    const res = await fetch(`${API}/events`);
    if (!res.ok) return [];
    return ((await res.json()) as { events: TifoEventInfo[] }).events;
  } catch {
    return [];
  }
}

/** One event as the caller sees it; null when there is no such event. */
export async function fetchEventPage(slug: string): Promise<EventPage | null> {
  const res = await fetch(`${API}/events/${encodeURIComponent(slug)}`, { headers: authHeaders(false) });
  if (res.status === 404) {
    // Read to the end, so the connection is not left holding an unread answer.
    await res.text().catch(() => '');
    return null;
  }
  return (await expectOk(res)) as EventPage;
}

/** The caller's tifos that can be entered, and how many published ones are too old. */
export async function fetchEventMine(slug: string): Promise<{ designs: { id: string; title: string }[]; older: number }> {
  return (await expectOk(await fetch(`${API}/events/${encodeURIComponent(slug)}/mine`, { headers: authHeaders(false) }))) as {
    designs: { id: string; title: string }[];
    older: number;
  };
}

/** What an event action came back with: done, or the server's short reason (`code`). */
export type EventAnswer = { ok: true } | { ok: false; code: string };

async function eventAnswer(res: Response): Promise<EventAnswer> {
  if (res.ok) return { ok: true };
  const body = (await res.json().catch(() => null)) as { code?: string } | null;
  return { ok: false, code: body?.code ?? (res.status === 401 ? 'signin' : 'fail') };
}

export async function enterEvent(slug: string, designId: string): Promise<EventAnswer> {
  return eventAnswer(await fetch(`${API}/events/${encodeURIComponent(slug)}/enter`, { method: 'POST', headers: authHeaders(true), body: JSON.stringify({ designId }) }));
}

export async function leaveEvent(slug: string): Promise<EventAnswer> {
  return eventAnswer(await fetch(`${API}/events/${encodeURIComponent(slug)}/enter`, { method: 'DELETE', headers: authHeaders(false) }));
}

export async function voteEvent(slug: string, designId: string, on: boolean): Promise<EventAnswer> {
  return eventAnswer(await fetch(`${API}/events/${encodeURIComponent(slug)}/vote`, { method: 'POST', headers: authHeaders(true), body: JSON.stringify({ designId, on }) }));
}
