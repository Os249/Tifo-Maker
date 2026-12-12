/**
 * Two more Saudi grounds, December 2026, each laid out in its real blocks
 * from the start (so neither has an earlier even layout):
 *
 *   - Aramco Stadium, Khobar: opened 11 December 2026, Al-Qadsiah's new home;
 *   - Prince Abdulaziz bin Musa'ed Sports City Stadium, Hail: the ground of
 *     the Hail derby (Al-Tai and Al-Jabalain), re-seated in red.
 *
 * Surveyed from photographs before anything was laid out (see
 * docs/aramco-hail-grounds-2026-12.md for the tables and their sources). The
 * engine's frame, as everywhere: the main stand south (-z), the stand
 * opposite north (+z), the ends east (+x) and west (-x).
 */

import type { StadiumEntry } from './stadiumCatalog';
import type { StadiumTemplate, TierSpec } from './types';
import { lazyEntry } from './lazyEntry';
import { atStairs, ringStairs } from './realBlocks';

const SPL = 'saudi-pro-league';

export const SAUDI_2026: StadiumEntry[] = [
  lazyEntry('aramco-stadium-47k', { name: 'Aramco Stadium (Khobar)', source: 'builtin', country: 'Middle East', capacity: 47000, type: 'Bowl', inspiredBy: 'Aramco Stadium, Khobar - home of Al-Qadsiah', tags: ['aramco', 'khobar', 'al-khobar', 'al-qadsiah', 'qadsiah', 'eastern-province', 'saudi', 'bowl', 'large', 'world-cup-2034', 'asian-cup-2027', 'roshn', SPL] }, () => {
    // Aramco Stadium, Khobar (Populous, 2024-26; opened 11 December 2026):
    // one continuous bowl under a ring roof with an oval opening, wrapped in
    // white overlapping sails. The main stand is the real west (-z here).
    //
    // Counted off the 4,096 px interior photograph taken from the top of a
    // corner before the opening (X, the first-match announcement) and the
    // ground's own stadium-tour photograph from the west boxes:
    //   - a lower tier on a grey wall some 2.5 m high, a stairway about every
    //     12.5 m (nine to eleven blocks along a side, five between the corners
    //     of an end), emptying at the back onto the concourse;
    //   - two floors of boxes all the way round, a few rows of padded seats
    //     in front of them, an LED ribbon on each floor's edge;
    //   - an upper tier with a concrete vomitory box about a third of the way
    //     up every second stairway;
    //   - a louvred back wall under the roof with a screen over each corner;
    //   - the players' tunnel in the corner between the far end and the stand
    //     opposite the main stand; the dugouts on the main stand's side;
    //   - the seats a scattered mosaic of burgundy and red with amber and a
    //     little cream.
    // The rows are not countable at that distance: 24 below, 3 on the box
    // level and 22 above are read off the stands' depths against a block's
    // width, and together hold about 45,000 against the 47,000 published
    // (the boxes' own seats are not drawn).
    // p = 7: square to the touchlines with a tight chamfer at the corners
    // (p = 5 put a corner seat 3.6 m from the corner flag).
    const plan = { a: 62.5, b: 42.5, exponent: 7 };
    const lo: TierSpec = { rows: 24, rowDepth: 0.8, rakeDeg: 24, baseElevation: 2.6, baseOffset: 0, seatPitch: 0.5 };
    const club: TierSpec = { rows: 3, rowDepth: 0.9, rakeDeg: 20, baseElevation: 12.4, baseOffset: 20.2, seatPitch: 0.55 };
    const up: TierSpec = { rows: 22, rowDepth: 0.8, rakeDeg: 33, baseElevation: 19.6, baseOffset: 24.2, seatPitch: 0.5 };
    const base: StadiumTemplate = { id: 'aramco-stadium-47k', name: 'Aramco Stadium (Khobar)', version: 1, plan, tiers: [lo, club, up], aisles: { count: 48, widthMeters: 1.1 }, sectionsPerTier: 48 };
    const STEP = 12.5;
    const upStairs = ringStairs(base, up, { step: STEP, centred: true });
    // A vomitory at every second stairway of the upper tier.
    let nth = 0;
    const upVoms = atStairs(upStairs, { width: 3.2, rows: [5, 7], kind: 'vomitory' }, () => nth++ % 2 === 1);
    return {
      ...base,
      levels: 3,
      evenRows: true,
      tiers: [
        { ...lo, blocks: { width: 1.1, aisles: ringStairs(base, lo, { step: STEP, centred: true }) } },
        { ...club, blocks: { width: 1.1, aisles: ringStairs(base, club, { step: STEP, centred: true }) } },
        { ...up, blocks: { width: 1.1, aisles: upStairs, openings: upVoms } },
      ],
      // The sails, the oval opening and the podium are hand-built
      // (simulator/aramco.ts): wall and roof are one shell there.
      roof: { coverage: 'none' },
      // The lamps ride the ring round the opening.
      lighting: { style: 'roof-rim', kelvin: 5700, mount: { offset: 5, y: 51 } },
      finish: { concrete: 0xa9abad, walls: 0xc3c5c7 },
      runoff: { color: 0x2f7a3a, a: 62.5, b: 42.5, exponent: 7 },
      seatLook: {
        colors: [{ c: '#6f1d2a', w: 5 }, { c: '#c22f37', w: 3.2 }, { c: '#e8a33a', w: 1.2 }, { c: '#efe9df', w: 0.5 }],
        grain: { along: 0.9, rows: 1 },
      },
      details: {
        ribbons: { color: 0x10224a, tiers: [1, 2] },
        // The players' tunnel, in the corner between the far end and the stand opposite the main stand.
        lanes: [{ corner: 'north-east', widthM: 6, tier: 0, rows: 12 }],
        zones: [{ kind: 'vip', centerU: 0.75, halfU: 0.02, tiers: [1], noTifo: true }],
        boxes: [{ centerU: 0, halfU: 0.5, underTier: 2, count: 140 }],
        // One screen over each corner, on the louvred wall under the roof.
        screens: [
          { centerU: 0.125, widthM: 22, heightM: 9 },
          { centerU: 0.375, widthM: 22, heightM: 9 },
          { centerU: 0.625, widthM: 22, heightM: 9 },
          { centerU: 0.875, widthM: 22, heightM: 9 },
        ],
        // The back wall of the bowl, behind the top rows and under the sails.
        skins: [{ offset: 46, y0: 5, y1: 38, color: 0xd9d8d3, pattern: 'solid' }],
      },
      // Northern Khobar round it, from OpenStreetMap.
      site: { key: 'aramco', horizon: 'city', ground: 0xcfc2a2 },
      pitchside: { dugouts: 'south', tunnel: false },
    };
  }),

  lazyEntry('hail-stadium-12k', { name: "Prince Abdulaziz bin Musa'ed Stadium (Hail)", source: 'builtin', country: 'Middle East', capacity: 12000, type: 'Oval', inspiredBy: "Prince Abdulaziz bin Musa'ed Sports City Stadium, Hail - home of Al-Tai and Al-Jabalain", tags: ['hail', "ha'il", 'al-tai', 'tai', 'al-jabalain', 'jabalain', 'saudi', 'track', 'horseshoe', 'roshn', SPL] }, () => {
    // Prince Abdulaziz bin Musa'ed Sports City Stadium, Hail: a red 8-lane
    // track; the main stand (real west, -z here) straight along one side
    // under a short tan concrete canopy; and round the rest of the track one
    // low horseshoe of red seats on a pale blue terrace, stopping short of
    // the main stand at both ends.
    //
    // Counted off the drone photograph of September 2025 (@stadiumscorner on
    // X, 2,048 px) and measured on the OpenStreetMap outlines:
    //   - the main stand is 150 m long, its front row 52 m from the centre
    //     line and its seats 17 m deep: six rows, a walkway with the
    //     vomitories coming up behind it under every second stairway, then
    //     fourteen rows; thirteen blocks, the two in the middle white (the
    //     VIP seats, a glazed box behind them), the tunnel under them; the
    //     front band's end blocks white;
    //   - the horseshoe is eight rows, its front row just outside the track
    //     behind the goals and 50.8 m from the centre spot to the side, in blocks about
    //     11 m apart, its tails ending 17 m short of the centre line;
    //   - the scoreboard on legs behind the tail at the end on the right of
    //     the main stand; four concrete masts.
    // Seat widths are not countable in the photographs; at 0.48 m the
    // ground holds about 9,700 against the 12,000 published.
    // The mapped outline puts the horseshoe 85.8 m out behind the goals; the
    // eight lanes in the photograph need 88.5 and a metre of kerb, so it stands just outside them.
    const A = 89.6;
    const B = 50.8;
    const P = 3.2;
    const MAIN_HL = 75;
    const MAIN_OFF = 52 - B;
    const STEP = 11.5;
    const stairs = [-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6].map((k) => k * STEP);
    const main: TierSpec = {
      rows: 21, rowDepth: 0.8, rakeDeg: 26, baseElevation: 1.6, baseOffset: MAIN_OFF, seatPitch: 0.48, straight: true,
      stands: [{ side: 'south', halfLength: MAIN_HL }],
      blocks: {
        width: 1.1,
        aisles: [{ side: 'south', at: stairs }],
        walkways: [{ row: 6, side: 'south', from: -MAIN_HL - 1, to: MAIN_HL + 1 }],
        openings: [
          // The vomitories behind the walkway, under every second stairway.
          { side: 'south', at: [-5, -3, -1, 1, 3, 5].map((k) => k * STEP), width: 3.4, rows: [7, 9], kind: 'vomitory' },
          // The players' tunnel under the VIP seats.
          { side: 'south', at: [0], width: 5, rows: [0, 5], kind: 'tunnel' },
        ],
      },
    };
    const ring: TierSpec = {
      rows: 8, rowDepth: 0.8, rakeDeg: 22, baseElevation: 1.5, baseOffset: 0, seatPitch: 0.48,
      // The way in through the side opposite the main stand: a gap one stair
      // past halfway, towards the scoreboard end.
      omit: [{ side: 'south', from: -400, to: 400 }, { side: 'east', from: -400, to: -17 }, { side: 'west', from: -400, to: -17 }, { side: 'north', from: 10.5, to: 16.5 }],
    };
    const base: StadiumTemplate = { id: 'hail-stadium-12k', name: "Prince Abdulaziz bin Musa'ed Stadium (Hail)", version: 1, plan: { a: A, b: B, exponent: P }, tiers: [main, ring], aisles: { count: 52, widthMeters: 1.1 }, sectionsPerTier: 26 };
    const RED = '#b21e2b';
    const WHITE = '#e9e9e5';
    const TRACK = 0xb5563f;
    return {
      ...base,
      levels: 1,
      evenRows: true,
      // The main stand first: a tier after the horseshoe would be given a
      // concourse over the horseshoe's back row on its side of the ground.
      tiers: [main, { ...ring, blocks: { width: 1.3, aisles: ringStairs(base, ring, { step: 11, centred: true, sides: ['north', 'east', 'west'] }) } }],
      track: { lanes: 8, surface: TRACK },
      roof: { coverage: 'none' },
      roofs: [
        // The main stand's canopy: a tan concrete slab on fins, out over the rows behind the walkway.
        { style: 'slab', side: 'south', straight: true, from: -(MAIN_HL + 1), to: MAIN_HL + 1, back: MAIN_OFF + 19.5, front: MAIN_OFF + 6, backY: 15.2, frontY: 14.4, depth: 1.3, bay: STEP, color: 0xdccfb0, underColor: 0xcfc19f, columns: { every: STEP, color: 0xdccfb0, offset: MAIN_OFF + 17.6 } },
      ],
      lighting: { style: 'corner-masts', kelvin: 5200, masts: { at: [[78, 66]], height: 46, style: 'pole', head: 'rect' } },
      finish: { concrete: 0xb3c0cb, walls: 0xdcd2ba },
      runoff: { color: TRACK, a: A, b: B, exponent: P },
      seatLook: {
        colors: [{ c: RED, w: 0.9 }, { c: '#9d1a25', w: 0.1 }],
        regions: [
          // The VIP blocks in the middle of the main stand, and the front band's end blocks.
          { tiers: [0], side: 'south', from: -STEP, to: STEP, colors: [WHITE] },
          { tiers: [0], side: 'south', from: -MAIN_HL - 1, to: -5 * STEP, rows: [0, 5], colors: [WHITE] },
          { tiers: [0], side: 'south', from: 5 * STEP, to: MAIN_HL + 1, rows: [0, 5], colors: [WHITE] },
        ],
      },
      details: {
        zones: [{ kind: 'vip', centerU: 0.75, halfU: 0.012, tiers: [0], noTifo: true }],
        // The scoreboard, on legs behind the horseshoe's tail at the end on the main stand's right.
        screens: [{ centerU: 0.95, widthM: 10, heightM: 6, at: [93, -30], post: { y: 9 } }],
        buildings: [
          // The stand's own building behind it, the glazed VIP box in its middle.
          { side: 'south', straight: true, halfLength: MAIN_HL, front: MAIN_OFF + 17.2, depth: 10, y0: 0, y1: 11.2, color: 0xdcd2ba, fascia: 0xcbbd9c },
          { side: 'south', straight: true, halfLength: STEP, front: MAIN_OFF + 16.9, depth: 0.5, y0: 10.2, y1: 12.6, glassFloors: 1, color: 0x7d8f9c, fascia: 0xdcd2ba },
          // The two tan concrete pylons behind the stand, towards the end away from the scoreboard.
          { side: 'south', straight: true, center: -45, halfLength: 1.9, front: MAIN_OFF + 44, depth: 3, y0: 0, y1: 30, color: 0xd8c9a6, fascia: 0xcbbd9c },
          { side: 'south', straight: true, center: -68, halfLength: 1.9, front: MAIN_OFF + 52, depth: 3, y0: 0, y1: 30, color: 0xd8c9a6, fascia: 0xcbbd9c },
        ],
      },
      // The sports city and the streets of Hail round it, from OpenStreetMap; the Aja mountains beyond.
      site: { key: 'hail', horizon: 'mountains', ground: 0xc9b891 },
      pitchside: { dugouts: 'south', tunnel: false },
    };
  }),
];
