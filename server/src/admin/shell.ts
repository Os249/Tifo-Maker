/**
 * The page /admin answers with: the sign-in form, and the empty frame that the
 * dashboard's script fills.
 *
 * `unlocked` decides whether the page names the dashboard's script at all. It
 * used to always name it, so /admin.js, with every /api/admin/* endpoint in
 * it, could be read by anyone who typed the address. Every one of those is
 * gated, so it was a map and not a key, but there is no reason to hand out
 * the map. The unlock script is always there: the password form has to work
 * before there is anything to prove.
 */
import { ADMIN_CSS } from './css';

export function adminHtml(unlocked: boolean): string {
  return HEAD + (unlocked ? '<script type="module" src="/admin.js"></script>\n' : '') + TAIL;
}

const HEAD = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex,nofollow">
<meta name="theme-color" content="#0B1120">
<title>TifoMaker: Admin</title>
<style>${ADMIN_CSS}</style>
</head>
<body>
<div id="login" class="login-wrap">
  <form class="login" id="login-form">
    <h1>Admin sign in</h1>
    <p>Enter the admin password, the <code>AI_ADMIN_PASSWORD</code> set on the server.</p>
    <label for="p">Admin password</label>
    <input id="p" type="password" autocomplete="current-password">
    <button class="primary" type="submit">Sign in</button>
    <div class="msg" id="msg" role="alert"></div>
  </form>
</div>

<div class="shell" id="shell">
  <div class="side" id="ctrls" style="display:none">
    <div class="brand">TIFO<b>MAKER</b> <span>Admin</span></div>
    <nav id="tabs" class="tabs" style="display:none" aria-label="Dashboard screens"></nav>
    <div class="foot">
      <span id="mode" class="badge"></span>
      <button type="button" class="quiet" id="logout">Sign out</button>
    </div>
  </div>
  <main id="dash" style="display:none">
    <div id="page-head"></div>
    <div id="dash-body"></div>
    <p class="note" id="generated"></p>
  </main>
  <nav id="bar" class="bar" style="display:none" aria-label="Main screens"></nav>
</div>
<div id="tip" hidden></div>

`;

// The unlock module runs AFTER the dashboard module, so that on an unlocked page
// it can see __tifoAdminLoaded and stand down. Module scripts execute in
// document order, so this ordering is the whole mechanism: reversed, both
// modules attach a submit handler to the same form and the login screen flashes
// up on every admin page load.
const TAIL = `<script type="module" src="/admin-unlock.js"></script>
</body>
</html>`;
