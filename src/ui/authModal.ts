import { partDown } from '../net/outage';
import { availableProviders, login, register, registrationEmailWasSent, requestPasswordReset, resendVerification, startProviderSignIn, verifyEmailCode } from '../net/api';
import { PASSWORD_MIN } from '../core/password';
import { deriveUsername } from '../core/handle';
import { enhancePasswordField } from './passwordField';
import { localPath, t, tErr, tv, getLang } from './i18n';
import { containDialog } from './dialogFocus';

/**
 * Sign in / sign up modal. Replaces the window.prompt() auth with a proper
 * tabbed dialog: client-side validation matching the server's rules, inline
 * errors, and a single resolve when the user is authenticated. Styled with the
 * Floodlight tokens injected by theme.ts.
 *
 * Resolves with the signed-in username, or null if the user dismisses.
 *
 * An email sign-up does not end at "account created". The same dialog turns
 * into the verify step (October 2026): the email that just went out carries a
 * 6-digit code and says "type it on the site", and the only place that took
 * it was /account, which nothing pointed to. The step takes the code where the
 * person already is, with Send a new code and Later. They are signed in from
 * the moment the account exists, so every way out of the step (Later, the
 * close button, Escape) resolves with their name, never null. Verifying here
 * goes through the same session-bound endpoints, limits and tries as the
 * account page; nothing about what an unverified account may do changes.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Bump when Terms/Privacy change materially; recorded with each signup acceptance. */
export const POLICY_VERSION = '2026-06-27';

/** Google's G, inline. No script and no image request to anyone else. */
const GOOGLE_MARK =
  '<svg viewBox="0 0 18 18" width="17" height="17" aria-hidden="true">' +
  '<path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62Z"/>' +
  '<path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18Z"/>' +
  '<path fill="#FBBC05" d="M3.97 10.72a5.4 5.4 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3.01-2.33Z"/>' +
  '<path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.46.9 11.43 0 9 0A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58Z"/>' +
  '</svg>';

/** An envelope with a tick: the verify step's one picture, drawn in the page's own colours. */
const MAIL_MARK =
  '<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
  '<rect x="6" y="11" width="36" height="26" rx="4"/><path d="M7 14l17 12 17-12"/>' +
  '<circle cx="37" cy="35" r="8" fill="var(--auth-verify-dot, #1C6FE0)" stroke="none"/><path d="M33.5 35.2l2.4 2.4 4.6-4.8" stroke="#fff"/>' +
  '</svg>';

/**
 * Is this page inside an app's own browser?
 *
 * Google answers `403 disallowed_useragent` to OAuth started from an embedded
 * webview, which is not a bug we can work around — it is the policy. A large
 * share of this site's arrivals come from TikTok and X links, and both open
 * pages inside their own browser, so the button has to say so rather than lead
 * someone to a Google error page they cannot read.
 *
 * Deliberately a short list of the ones that actually send us traffic. A UA
 * sniff that tries to be exhaustive ends up hiding the button from people whose
 * browser was fine.
 */
export function inAppBrowser(): boolean {
  const ua = navigator.userAgent;
  return /\b(FBAN|FBAV|FB_IAB|Instagram|TikTok|musical_ly|Line\/|Snapchat|Twitter|MicroMessenger)\b/i.test(ua);
}

/** Register, retrying with a different handle when the derived one is taken. */
async function registerWithDerivedName(email: string, password: string): Promise<string> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await register(deriveUsername(email, attempt), password, email, POLICY_VERSION);
    } catch (err) {
      lastErr = err;
      const m = (err as Error).message;
      // Only a collision is worth retrying. The server answers one generic
      // "username or email taken" for both (telling them apart would reveal
      // which addresses have accounts), so that one is retried with another
      // handle: a taken email fails every attempt and is reported at the end.
      // It used to stop at the word "email", so a derived handle that was
      // taken, or reserved for an admin, ended sign-up with no second try.
      if (/email/i.test(m) && !/username/i.test(m)) throw err;
      if (!/taken|exists|409/i.test(m)) throw err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('could not create an account');
}

/** The dialog on screen now, if there is one. */
let openNow: Promise<string | null> | null = null;

/**
 * The sign-in dialog.
 *
 * `claimOnReturn` matters only for a provider: that path leaves the page, so the
 * promise this returns never resolves and the caller's "now claim the draft"
 * line never runs. The intent is recorded before the redirect and picked up
 * again on the way back in. See `takeClaimIntent` in net/api.
 */
export function openAuthModal(claimOnReturn = false, startOn: 'signin' | 'signup' = 'signin', forgotOnOpen = false): Promise<string | null> {
  // One dialog at a time: a second call while it is up gets the same answer.
  // A double tap on Like stacked a second dialog under the first, still asking
  // them to sign up after they had (and, now, verified) in the one on top.
  if (openNow) return openNow;
  const shown = showAuthModal(claimOnReturn, startOn, forgotOnOpen);
  openNow = shown;
  void shown.finally(() => {
    if (openNow === shown) openNow = null;
  });
  return shown;
}

function showAuthModal(claimOnReturn: boolean, startOn: 'signin' | 'signup', forgotOnOpen: boolean): Promise<string | null> {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'auth-backdrop';
    backdrop.innerHTML = `
      <div class="auth-modal" role="dialog" aria-modal="true" aria-label="${t('auth.signin')}" dir="${getLang() === 'ar' ? 'rtl' : 'ltr'}">
        <button class="auth-close" aria-label="${t('auth.close')}">&times;</button>
        <div class="auth-brand">TIFO<b>MAKER</b></div>
        <div class="auth-tabs">
          <button class="auth-tab active" data-mode="signin">${t('auth.signin')}</button>
          <button class="auth-tab" data-mode="signup">${t('auth.signup')}</button>
        </div>
        <div class="auth-providers" hidden>
          <button type="button" class="auth-provider" data-provider="google">
            ${GOOGLE_MARK}<span>${t('auth.google')}</span>
          </button>
          <p class="auth-inapp" hidden>${t('auth.inApp')}</p>
          <div class="auth-or"><span>${t('auth.or')}</span></div>
        </div>
        <form class="auth-form" novalidate>
          <label class="auth-field">
            <span class="auth-id-label">${t('auth.identity')}</span>
            <input type="text" name="identity" autocomplete="username" autocapitalize="off"
                   spellcheck="false" placeholder="${t('auth.identityPh')}" />
          </label>
          <label class="auth-field">
            <span>${t('auth.password')}</span>
            <input type="password" name="password" autocomplete="current-password"
                   placeholder="${tv('auth.passwordPh', { min: PASSWORD_MIN })}" />
          </label>
          <label class="auth-field auth-confirm" hidden>
            <span>${t('pw.confirm')}</span>
            <input type="password" name="confirm" autocomplete="new-password" />
          </label>
          <div class="auth-error" role="alert" hidden></div>
          <button type="submit" class="auth-submit primary">${t('auth.signin')}</button>
          <p class="auth-terms" hidden>${t('auth.termsInline')}
            <a href="${localPath('/legal#terms')}" target="_blank" rel="noopener">${t('auth.termsLink')}</a>
            ${t('auth.and')}
            <a href="${localPath('/legal#privacy')}" target="_blank" rel="noopener">${t('auth.privacyLink')}</a>.</p>
        </form>
        <button type="button" class="auth-forgot-link">${t('auth.forgot')}</button>
        <form class="auth-forgot" hidden novalidate>
          <label class="auth-field">
            <span>${t('auth.email')}</span>
            <input type="email" name="femail" autocomplete="email" autocapitalize="off"
                   spellcheck="false" placeholder="${t('auth.emailPh')}" />
          </label>
          <div class="auth-forgot-msg" role="status" hidden></div>
          <button type="submit" class="auth-submit primary">${t('auth.sendReset')}</button>
          <button type="button" class="auth-back">${t('auth.backToSignin')}</button>
        </form>
        <section class="auth-verify" hidden aria-labelledby="auth-verify-h">
          <div class="auth-verify-mark" aria-hidden="true">${MAIL_MARK}</div>
          <h2 class="auth-verify-h" id="auth-verify-h">${t('auth.v.title')}</h2>
          <p class="auth-verify-to"><span>${t('auth.v.sentTo')}</span> <bdi class="auth-verify-email"></bdi>. <span>${t('auth.v.typeIt')}</span></p>
          <form class="auth-verify-form" novalidate>
            <label class="auth-field">
              <span>${t('ac.verify.codeLabel')}</span>
              <input type="text" name="vcode" class="auth-code" inputmode="numeric" autocomplete="one-time-code"
                     maxlength="6" spellcheck="false" dir="ltr" placeholder="000000" />
            </label>
            <div class="auth-verify-msg" role="status" aria-live="polite" hidden></div>
            <button type="submit" class="auth-submit primary">${t('ac.verify.submit')}</button>
          </form>
          <p class="auth-verify-why">${t('auth.v.why')}</p>
          <div class="auth-verify-more">
            <button type="button" class="auth-resend">${t('ac.verify.resend')}</button>
            <button type="button" class="auth-later">${t('auth.v.later')}</button>
          </div>
          <p class="auth-verify-help">${t('auth.v.help')}</p>
        </section>
        <p class="auth-note">${t('auth.note')}</p>
      </div>
    `;
    const opener = document.activeElement as HTMLElement | null;
    document.body.appendChild(backdrop);

    let mode: 'signin' | 'signup' = 'signin';
    const modal = backdrop.querySelector('.auth-modal')!;
    const form = backdrop.querySelector('.auth-form') as HTMLFormElement;
    const errorEl = backdrop.querySelector('.auth-error') as HTMLElement;
    const submit = backdrop.querySelector('.auth-submit') as HTMLButtonElement;
    const tabs = Array.from(backdrop.querySelectorAll('.auth-tab')) as HTMLButtonElement[];
    const identityInput = form.identity as HTMLInputElement;
    const passwordInput = form.password as HTMLInputElement;
    const confirmInput = form.confirm as HTMLInputElement;
    const confirmRow = backdrop.querySelector('.auth-confirm') as HTMLElement;
    const idLabel = backdrop.querySelector('.auth-id-label') as HTMLElement;
    const termsRow = backdrop.querySelector('.auth-terms') as HTMLElement;
    const tabsRow = backdrop.querySelector('.auth-tabs') as HTMLElement;
    const note = backdrop.querySelector('.auth-note') as HTMLElement;
    const providersRow = backdrop.querySelector('.auth-providers') as HTMLElement;
    const inAppNote = backdrop.querySelector('.auth-inapp') as HTMLElement;
    const forgotLink = backdrop.querySelector('.auth-forgot-link') as HTMLButtonElement;
    const forgotForm = backdrop.querySelector('.auth-forgot') as HTMLFormElement;
    const femailInput = forgotForm.femail as HTMLInputElement;
    const forgotMsg = backdrop.querySelector('.auth-forgot-msg') as HTMLElement;
    const forgotSubmit = forgotForm.querySelector('.auth-submit') as HTMLButtonElement;
    const backBtn = backdrop.querySelector('.auth-back') as HTMLButtonElement;

    // The provider row appears only once the server has confirmed it has
    // credentials for something. A button that cannot work is worse than no
    // button, and that is also why an in-app browser gets the note instead.
    let providersOn = false;
    void availableProviders().then((list) => {
      if (!list.includes('google') || !document.contains(backdrop)) return;
      providersOn = true;
      // Not over the reset-link form: "Continue with Google" there reads as a
      // second way to reset a password, which it is not.
      // Nor over the verify step, if sign-up finished before this answer came.
      providersRow.hidden = !forgotForm.hidden || !backdrop.querySelector('.auth-verify')?.hasAttribute('hidden');
      if (inAppBrowser()) {
        inAppNote.hidden = false;
        (providersRow.querySelector('.auth-provider') as HTMLButtonElement).disabled = true;
      }
    });
    providersRow.querySelector('.auth-provider')!.addEventListener('click', () => {
      // Whichever tab they are on, this is the same door — and if they are here
      // from the save flow, the draft has to follow them through it.
      startProviderSignIn('google', { claim: claimOnReturn, policy: POLICY_VERSION });
    });

    // The strength bar, the reveal button and the suggester. Off to begin with:
    // the modal opens on the sign-in tab, where an account older than this
    // policy is entitled to its old password.
    const passwordField = enhancePasswordField({
      input: passwordInput,
      confirm: confirmInput,
      suggest: true,
      // Read at check time, not now — on the sign-up tab the email above is
      // still being typed when the password field is first touched.
      context: () => (mode === 'signup' ? { email: identityInput.value.trim() } : {}),
    });
    passwordField.setActive(false);

    /** Set once an email sign-up has made the account: from then on they are signed in. */
    let signedUpAs: string | null = null;
    const close = (result: string | null): void => {
      result = result ?? signedUpAs;
      release();
      backdrop.remove();
      // Return focus to whatever opened the dialog. Without this a keyboard user
      // who opens it, changes their mind and presses Escape is dropped at the top
      // of the document and has to tab through the whole header to get back.
      if (opener && document.contains(opener)) opener.focus();
      document.removeEventListener('keydown', onKey);
      resolve(result);
    };
    const release = containDialog(backdrop, () => close(null));
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close(null);
    };
    document.addEventListener('keydown', onKey);
    backdrop.addEventListener('mousedown', (e) => {
      if (e.target === backdrop) close(null);
    });
    backdrop.querySelector('.auth-close')!.addEventListener('click', () => close(null));

    const showError = (msg: string): void => {
      errorEl.textContent = msg;
      errorEl.hidden = false;
    };
    const clearError = (): void => {
      errorEl.hidden = true;
    };

    const setMode = (next: 'signin' | 'signup'): void => {
      mode = next;
      tabs.forEach((tab) => tab.classList.toggle('active', tab.dataset.mode === next));
      tabs.forEach((tab) => tab.setAttribute('aria-pressed', String(tab.dataset.mode === next)));
      submit.textContent = next === 'signin' ? t('auth.signin') : t('auth.signup');
      passwordInput.autocomplete = next === 'signin' ? 'current-password' : 'new-password';
      // Signing up asks only for an email. Signing in accepts either, because
      // accounts created here never had to choose a username.
      idLabel.textContent = next === 'signin' ? t('auth.identity') : t('auth.email');
      identityInput.placeholder = next === 'signin' ? t('auth.identityPh') : t('auth.emailPh');
      identityInput.type = next === 'signup' ? 'email' : 'text';
      identityInput.autocomplete = next === 'signup' ? 'email' : 'username';
      termsRow.hidden = next !== 'signup';
      forgotLink.hidden = next !== 'signin';
      confirmRow.hidden = next !== 'signup';
      if (next !== 'signup') confirmInput.value = '';
      passwordField.setActive(next === 'signup');
      // The dialog is named for what it is doing; it was always "Sign in".
      modal.setAttribute('aria-label', next === 'signin' ? t('auth.signin') : t('auth.signup'));
      clearError();
    };
    tabs.forEach((tab) => tab.addEventListener('click', () => setMode(tab.dataset.mode as 'signin' | 'signup')));
    // "Sign up" opens on Create account. It used to open on Sign in, which is
    // the one tab a person pressing "Sign up" has no use for.
    if (startOn === 'signup') setMode('signup');

    // Forgot-password sub-view (sign-in only).
    const showForgot = (on: boolean): void => {
      modal.setAttribute('aria-label', t(on ? 'auth.forgot' : mode === 'signin' ? 'auth.signin' : 'auth.signup'));
      forgotForm.hidden = !on;
      form.hidden = on;
      tabsRow.hidden = on;
      note.hidden = on;
      providersRow.hidden = on || !providersOn;
      forgotLink.hidden = on || mode !== 'signin';
      if (on) setTimeout(() => femailInput.focus(), 0);
    };
    forgotLink.addEventListener('click', () => {
      clearError();
      forgotMsg.hidden = true;
      femailInput.disabled = false;
      femailInput.value = '';
      forgotSubmit.hidden = false;
      forgotSubmit.disabled = false;
      forgotSubmit.textContent = t('auth.sendReset');
      showForgot(true);
    });
    backBtn.addEventListener('click', () => showForgot(false));
    forgotForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = femailInput.value.trim();
      if (!EMAIL_RE.test(email)) {
        forgotMsg.hidden = false;
        forgotMsg.textContent = t('auth.errEmail');
        return;
      }
      forgotSubmit.disabled = true;
      forgotSubmit.textContent = t('auth.sending');
      try {
        await requestPasswordReset(email);
      } catch {
        /* never reveal whether the email exists */
      }
      forgotMsg.hidden = false;
      forgotMsg.textContent = t('auth.forgotSent');
      if (partDown('email')) void import('./outageStrip').then((m) => m.emailNote(forgotForm)).catch(() => {});
      femailInput.disabled = true;
      forgotSubmit.hidden = true;
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearError();
      const identity = identityInput.value.trim();
      const password = passwordInput.value;
      if (mode === 'signup' && !EMAIL_RE.test(identity)) {
        showError(t('auth.errEmail'));
        identityInput.focus();
        return;
      }
      if (mode === 'signin' && identity.length < 3) {
        showError(t('auth.errIdentity'));
        identityInput.focus();
        return;
      }
      // On sign-up this is the whole policy — length, blocklist, the email
      // above, and the confirm field. On sign-in it only insists that something
      // was typed, because the rules below apply to passwords being CHOSEN, and
      // an account created before them still has to be able to get in.
      const complaint = passwordField.validate();
      if (complaint) {
        showError(complaint.message);
        complaint.field.focus();
        return;
      }
      submit.disabled = true;
      submit.textContent = mode === 'signin' ? t('auth.signingIn') : t('auth.creating');
      try {
        let name: string;
        if (mode === 'signin') {
          name = await login(identity, password);
        } else {
          // The API still needs a username; nobody should have to invent one to
          // keep a drawing. Derive it, and step aside if that handle is taken.
          name = await registerWithDerivedName(identity, password);
          signedUpAs = name;
          showVerify(identity, registrationEmailWasSent());
          return;
        }
        close(name);
      } catch (err) {
        const m = (err as Error).message;
        // Friendlier copy for the common cases.
        if (mode === 'signin' && /invalid/i.test(m)) {
          showError(t('auth.errInvalid'));
        } else if (mode === 'signup' && /taken/i.test(m)) {
          showError(t('auth.errTaken'));
        } else {
          showError(m);
        }
        submit.disabled = false;
        submit.textContent = mode === 'signin' ? t('auth.signin') : t('auth.signup');
      }
    });

    // ---- the verify step (after an email sign-up) ----
    const verifySec = backdrop.querySelector('.auth-verify') as HTMLElement;
    const verifyForm = backdrop.querySelector('.auth-verify-form') as HTMLFormElement;
    const codeInput = verifyForm.vcode as HTMLInputElement;
    const verifyMsg = backdrop.querySelector('.auth-verify-msg') as HTMLElement;
    const verifySubmit = verifyForm.querySelector('.auth-submit') as HTMLButtonElement;
    const resendBtn = backdrop.querySelector('.auth-resend') as HTMLButtonElement;
    const laterBtn = backdrop.querySelector('.auth-later') as HTMLButtonElement;
    const sentLine = backdrop.querySelector('.auth-verify-to') as HTMLElement;
    let verifying = false;
    const say = (text: string, tone: 'info' | 'ok' | 'bad'): void => {
      verifyMsg.textContent = text;
      verifyMsg.dataset.tone = tone;
      verifyMsg.hidden = false;
    };
    /** Email known to be late: said where a code or a link is being waited for. */
    const mailNote = (host: HTMLElement): void => {
      if (partDown('email')) void import('./outageStrip').then((m) => m.emailNote(host)).catch(() => {});
    };
    function showVerify(email: string, sent: boolean): void {
      mailNote(verifySec);
      // The address is what they typed: text, never markup.
      (backdrop.querySelector('.auth-verify-email') as HTMLElement).textContent = email;
      for (const el of [tabsRow, providersRow, form, forgotLink, forgotForm, note]) el.hidden = true;
      verifySec.hidden = false;
      modal.setAttribute('aria-label', t('auth.v.title'));
      sentLine.hidden = !sent;
      if (!sent) say(t('auth.v.notSent'), 'bad');
      passwordField.setActive(false);
      setTimeout(() => { if (backdrop.isConnected) codeInput.focus(); }, 0);
    }
    const verifyNow = async (): Promise<void> => {
      if (verifying) return;
      const code = codeInput.value.replace(/\D/g, '');
      if (code.length !== 6) { say(t('ac.verify.sixDigits'), 'bad'); codeInput.focus(); return; }
      verifying = true;
      verifySubmit.disabled = true;
      say(t('ac.verify.checking'), 'info');
      try {
        const res = await verifyEmailCode(code);
        if (res.ok) {
          say(t('ac.verify.done'), 'ok');
          codeInput.disabled = true;
          resendBtn.disabled = true;
          // A moment to read it, then on with whatever they came to do.
          setTimeout(() => { if (backdrop.isConnected) close(signedUpAs); }, 1400);
          return;
        }
        codeInput.select();
        say(
          res.triesLeft === undefined
            ? /too many attempts/i.test(res.error ?? '') ? t('ac.verify.exhausted') : t('ac.verify.wrong')
            : res.triesLeft > 0
              ? tv('ac.verify.wrongLeft', { n: res.triesLeft })
              : t('ac.verify.exhausted'),
          'bad',
        );
      } catch {
        say(t('ac.verify.wrong'), 'bad');
      } finally {
        verifying = false;
        verifySubmit.disabled = codeInput.disabled;
      }
    };
    verifyForm.addEventListener('submit', (e) => { e.preventDefault(); void verifyNow(); });
    // Digits only, and it checks itself once six are in: the code is pasted far
    // more often than it is typed (the same as the account page).
    codeInput.addEventListener('input', () => {
      const clean = codeInput.value.replace(/\D/g, '').slice(0, 6);
      if (clean !== codeInput.value) codeInput.value = clean;
      if (clean.length === 6) void verifyNow();
    });
    resendBtn.addEventListener('click', async () => {
      resendBtn.disabled = true;
      say(t('auth.sending'), 'info');
      try {
        const res = await resendVerification();
        if (res.ok && res.alreadyVerified) {
          say(t('ac.verify.done'), 'ok');
          codeInput.disabled = true;
          verifySubmit.disabled = true;
          setTimeout(() => { if (backdrop.isConnected) close(signedUpAs); }, 1400);
          return;
        }
        if (res.ok) {
          sentLine.hidden = false;
          say(tv('ac.verify.resent', { email: (backdrop.querySelector('.auth-verify-email') as HTMLElement).textContent ?? '' }), 'ok');
        } else if (res.status === 429 && res.error === 'too many verification emails today') {
          say(tErr(res.error), 'info');
        } else if (res.status === 429 && res.retryInSeconds) {
          // The first message is still on its way; a new one would stop its code working.
          say(tv('ac.verify.cooldown', { n: res.retryInSeconds }), 'info');
        } else {
          say(res.status === 502 ? t('ac.verify.sendRefused') : t('ac.verify.resendFailed'), 'bad');
        }
      } catch {
        say(t('ac.verify.resendFailed'), 'bad');
      } finally {
        resendBtn.disabled = codeInput.disabled; // stays off once verified
      }
    });
    laterBtn.addEventListener('click', () => close(signedUpAs));

    // Focus the first field once mounted.
    if (forgotOnOpen) forgotLink.click();
    else setTimeout(() => { if (backdrop.isConnected) identityInput.focus(); }, 0);
    void modal;
  });
}
