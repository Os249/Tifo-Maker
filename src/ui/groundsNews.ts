import { t } from './i18n';

/**
 * "Two new stadiums": told once, to everyone who opens the editor, after
 * Aramco Stadium (Khobar) and the Hail stadium went in, December 2026.
 *
 * The same manners as the other news cards (leaguesNews.ts, whatsNew.ts): a
 * card beside the work, not a dialog in front of it; it waits behind the
 * onboarding dialog, the tour and Match Day; it goes when it is answered or
 * when the view changes. Each ground is its picture and its name, and opens
 * the stadium list on the Saudi league, where both are: picking one is the
 * fan's own tap, since it changes the ground their tifo sits in.
 *
 * One news card per visit, in main.ts: the leagues card first (whoever sees
 * that one has these two in its Saudi tile, and is not told twice), then
 * this, then "Banners are here".
 */

const FLAG = 'tifo_news_grounds_v1';
const LEAGUE = 'saudi-pro-league';

/** The grounds told about: the name's string and a Match Day picture. */
const GROUNDS: { id: string; key: string; picture: string }[] = [
  { id: 'aramco-stadium-47k', key: 'stad.aramco', picture: '/news/grounds-aramco.webp' },
  { id: 'hail-stadium-12k', key: 'stad.hail', picture: '/news/grounds-hail.webp' },
];

export function groundsNewsSeen(): boolean {
  try {
    return localStorage.getItem(FLAG) === '1';
  } catch {
    return true; // storage blocked → it would come back on every load
  }
}
/** Also for main.ts: the leagues card, when shown, has told this already. */
export function markGroundsNewsSeen(): void {
  try {
    localStorage.setItem(FLAG, '1');
  } catch {
    /* ignore */
  }
}

/** Something else has the screen, and this can wait for it. */
function screenBusy(): boolean {
  return !!document.querySelector('.tour-overlay, .mds-overlay, .dlg-backdrop, #news-card');
}

export interface GroundsNewsOptions {
  /** Open the stadium list on one league (a tag from LEAGUES). */
  openStadiums: (league: string | null) => void;
}

export function offerGroundsNews(opts: GroundsNewsOptions): void {
  if (groundsNewsSeen()) return;
  let waited = 0;
  const wait = (): void => {
    if (groundsNewsSeen()) return;
    if (screenBusy()) {
      waited += 700;
      if (waited < 120000) window.setTimeout(wait, 700);
      return;
    }
    show(opts);
  };
  window.setTimeout(wait, 1200);
}

function show(opts: GroundsNewsOptions): void {
  if (document.getElementById('news-card')) return;
  const card = document.createElement('div');
  card.id = 'news-card';
  card.className = 'news-card news-leagues news-grounds';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'false');
  card.setAttribute('aria-labelledby', 'news-title');
  card.innerHTML =
    '<button type="button" class="news-x" id="news-x"><i class="ti ti-x" aria-hidden="true"></i></button>' +
    '<div class="news-head"><span class="news-tag"></span><i class="ti ti-building-stadium news-icon" aria-hidden="true"></i></div>' +
    '<h3 class="news-title" id="news-title"></h3>' +
    '<p class="news-body"></p>' +
    '<div class="news-leagues-row"></div>' +
    '<div class="news-actions">' +
    '<button type="button" class="news-later" id="news-later"></button>' +
    '<button type="button" class="news-try primary" id="news-try"><i class="ti ti-arrow-right news-go" aria-hidden="true"></i></button>' +
    '</div>';
  const q = <T extends HTMLElement>(s: string): T => card.querySelector(s) as T;
  q('.news-tag').textContent = t('news.tag');
  q('.news-title').textContent = t('newsg.title');
  q('.news-body').textContent = t('newsg.body');
  q('#news-later').textContent = t('news.later');
  q('#news-try').prepend(document.createTextNode(t('newsg.try') + ' '));
  q('#news-x').setAttribute('aria-label', t('news.close'));

  let open = true;
  const close = (): void => {
    if (!open) return;
    open = false;
    markGroundsNewsSeen();
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('tifo:view', close);
    document.removeEventListener('tifo:news-close', close);
    card.classList.add('out');
    window.setTimeout(() => card.remove(), 160);
  };
  const go = (): void => {
    close();
    opts.openStadiums(LEAGUE);
  };

  const row = q('.news-leagues-row');
  for (const g of GROUNDS) {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'news-league';
    tile.dataset.ground = g.id;
    const img = document.createElement('img');
    img.src = g.picture;
    img.alt = '';
    img.width = 480;
    img.height = 300;
    img.decoding = 'async';
    const name = document.createElement('span');
    name.className = 'news-league-name';
    name.textContent = t(g.key);
    tile.append(img, name);
    tile.addEventListener('click', go);
    row.appendChild(tile);
  }
  document.body.appendChild(card);

  function onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape' && !document.querySelector('.tour-overlay, .mds-overlay, .dlg-backdrop')) close();
  }
  q('#news-x').addEventListener('click', close);
  q('#news-later').addEventListener('click', close);
  q('#news-try').addEventListener('click', go);
  document.addEventListener('keydown', onKey);
  // A change of view means it was passed over; the editor's views all fire this.
  document.addEventListener('tifo:view', close);
  document.addEventListener('tifo:news-close', close);
}
