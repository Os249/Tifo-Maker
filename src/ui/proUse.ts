/**
 * What a fan made with Pro (22 Nov 2026; per item for every Pro, 1 Dec 2026).
 *
 * Two records of the same moment, an export carrying Pro items leaving the
 * site while Pro is running:
 *
 *  - during the 7-day gift, the card that says the gift ended shows what they
 *    actually used: the vertical video, the picture without the mark, the 4K
 *    poster. The items are remembered on the server (api.ts giftUsed), by the
 *    interface's own key rather than by words, so the card reads right in
 *    either language later;
 *  - where the server counts what Pro is used for (PRO_USE_LOG, said by
 *    /api/pro as `useLog`), each item is also named by its short word
 *    ('vertical', 'font', 'kit'...) and counted on the pass, gift or paid, for
 *    /admin -> Members (api.ts proUsed). Counts only: nothing of the design.
 *
 * Loaded only when such an export happens or the card is shown (proGate.ts,
 * proSheets.ts), so its words are not in the editor's start.
 */
import { giftUsed, proUsed } from '../net/api';
import { activeKit } from './kitActive';
import { t } from './i18n';

/** The Pro items an export can carry, by key. An item with no key here is counted as 'other'. */
export const USE_KEYS = ['pexp.item.vertical', 'pexp.item.hd', 'pexp.item.poster', 'pro.mark.option', 'phase.item'] as const;
/** Everything else Pro puts in a design: a Pro font, a portrait style, the club kit, the credit line. */
export const USE_OTHER = 'gw.made.other';

/** An item's key from its name on the export sheet. */
function keyOf(label: string): string {
  return USE_KEYS.find((k) => t(k) === label) ?? USE_OTHER;
}

/**
 * Every Pro item by the word the server counts it under (server/src/pro.ts
 * PERK_KEYS), from the string key its name on the export sheet comes from.
 */
const PERK_OF: Record<string, string> = {
  'pexp.item.vertical': 'vertical',
  'pexp.item.hd': 'hd',
  'pexp.item.poster': 'poster',
  'pro.mark.option': 'nomark',
  'phase.item': 'flip',
  'pfont.label': 'font',
  'pstyle.item': 'portrait',
  'qk.credit': 'credit',
  'pack.item': 'pack',
  'prop.item': 'proposal',
  'reel.item': 'reel',
};
/**
 * Match Day names its own items from its own table (render/simulator/overlay.ts
 * STR: ledItem, ledFileItem), so those are matched by their words, in both
 * languages.
 */
const PERK_WORDS: Record<string, string> = {
  'LED board text': 'led',
  'نص اللوحات الإعلانية': 'led',
  'LED board file': 'ledfile',
  'ملف اللوحة الإعلانية': 'ledfile',
};

/** An item's word for the count, from its name on the export sheet. */
export function perkOf(label: string): string {
  if (PERK_WORDS[label]) return PERK_WORDS[label];
  for (const k of Object.keys(PERK_OF)) {
    const words = t(k);
    if (words && words === label) return PERK_OF[k];
  }
  return 'other';
}

/** The words an export is counted under: its items, and the club kit when one is in use. */
export function perksOf(items: string[]): string[] {
  const out = new Set(items.filter(Boolean).map(perkOf));
  if (activeKit.current) out.add('kit');
  return [...out];
}

/**
 * These Pro items just left the site in an export, while Pro was running.
 * `gift`: the Pro they hold is the 7-day gift (remembered for its end card).
 * `log`: the server counts what Pro is used for.
 */
export function noteProUse(items: string[], how: { gift: boolean; log: boolean } = { gift: true, log: false }): void {
  if (how.gift) giftUsed([...new Set(items.filter(Boolean).map(keyOf))]);
  if (how.log) proUsed(perksOf(items));
}

/** What was made, as the end card lists it: each item's name, most used first. */
export function madeList(items: Record<string, number>): string[] {
  const known = new Set<string>([...USE_KEYS, USE_OTHER]);
  return Object.entries(items)
    .filter(([k, n]) => known.has(k) && n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([k]) => t(k));
}
