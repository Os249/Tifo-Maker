/**
 * What fans rate Pro, on /pro and the home page (28 Nov 2026).
 *
 * Shows only what /api/pro/ratings sends, and nothing at all until the server
 * says to (PRO_RATINGS_SHOW, and enough answers to mean something): the
 * average of every rating, good or bad, how many there are, and the words
 * their writers ticked the box for and the owner let through. Every rating is
 * from an account that has had Pro. Nothing here is written by the site.
 */
import './proRated.css';
import { escapeHtml } from '../core/escape';
import { fetchProRatings } from '../net/api';
import { localPath, onLangChange, t, tv } from './i18n';
import { STAR_SVG } from './star';

const one = (n: number): string => n.toFixed(1);

/** Five stars, the first `value` of them gold (a part of one too). Said once, in words, for a screen reader. */
function starsHtml(value: number): string {
  const row = STAR_SVG.repeat(5);
  return `<span class="pro-stars" role="img" aria-label="${escapeHtml(tv('rd.avg', { avg: one(value) }))}" data-fill="${Math.round((value / 5) * 100)}">` +
    `<span class="pro-stars-off">${row}</span><span class="pro-stars-on">${row}</span></span>`;
}

/**
 * Put the ratings in `host` and show it; leave it hidden when there is nothing
 * to show. 'page' is /pro's block with the fans' words; 'line' is the home
 * page's one row, which leads to /pro.
 */
export async function mountProRated(host: HTMLElement, kind: 'page' | 'line'): Promise<void> {
  const data = await fetchProRatings();
  if (!data || !data.count) return;
  const paint = (): void => {
    const head =
      `<div class="pr-score">${starsHtml(data.average)}` +
      `<b class="pr-avg">${escapeHtml(tv('rd.avg', { avg: one(data.average) }))}</b>` +
      `<span class="pr-count">${escapeHtml(tv('rd.count', { n: new Intl.NumberFormat('en').format(data.count) }))}</span></div>`;
    if (kind === 'line') {
      host.innerHTML = `<a class="pr-line" href="${escapeHtml(localPath('/pro'))}"><span class="pr-line-title">${escapeHtml(t('rd.title'))}</span>${head}</a>`;
    } else {
      const quotes = data.quotes.slice(0, 6).map((q) =>
        `<figure class="pr-quote">${starsHtml(q.stars)}` +
        `<blockquote dir="auto">${escapeHtml(q.comment)}</blockquote>` +
        `<figcaption dir="ltr" translate="no">@${escapeHtml(q.username)}</figcaption></figure>`).join('');
      host.innerHTML = `<h2 id="pp-rated-h">${escapeHtml(t('rd.title'))}</h2>${head}` + (quotes ? `<div class="pr-quotes">${quotes}</div>` : '');
    }
    // The gold part's width is a number from the server, set as a property (no inline style in the markup).
    host.querySelectorAll<HTMLElement>('.pro-stars').forEach((el) => el.style.setProperty('--pr-fill', `${el.dataset.fill}%`));
  };
  paint();
  host.hidden = false;
  onLangChange(paint);
}
