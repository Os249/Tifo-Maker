# Aramco Stadium (Khobar) and the Hail stadium, December 2026

Two Saudi grounds added in `src/core/saudiGrounds2026.ts`, each in its real
blocks from the start. Engine frame: main stand south (-z), ends east (+x)
and west (-x).

## Sources

| ground | source | used for |
|---|---|---|
| Aramco | X, first-match announcement, interior from the top of a corner, 4,096 x 2,730 (`pbs.twimg.com/media/HYoZD1pWgAAagG7`) | tiers, blocks, vomitories, tunnel, screens, seat colours |
| Aramco | aramcostadium.com stadium-tour photograph (from the west boxes, 2,560 px) | box levels, east stand, tunnel corner |
| Aramco | aramcostadium.com wallpapers and premium-hospitality page | exterior, west = main stand (Gold Lounge, level 2, halfway line) |
| Aramco | Wikipedia | 47,000, pitch area 125 x 85 m, opened 11 December 2026, Populous |
| Aramco | OSM way 1466500236 (pitch) | centre 26.365353, 50.180719; pitch axis 167.5 deg; main stand bearing 257.5 deg |
| Hail | X, @stadiumscorner drone photograph, September 2025, 2,048 x 1,536 (`pbs.twimg.com/media/G1doEUdX0AAkPB3`) | every count below |
| Hail | Google Images thumbnails (front-on main stand, under the canopy, two other aerials) | canopy, VIP box, scoreboard |
| Hail | OSM ways 324540800 (pitch), 1128428104 (main stand), 1128428105 (horseshoe) | all lengths and offsets |

WeBook lists Aramco Stadium only for 2027 Asian Cup hospitality packages so
far: no seat map with block numbers yet.

## Survey: Aramco Stadium

| item | reading | confidence |
|---|---|---|
| shape | one continuous bowl, corners filled | sure |
| lower tier | on a grey wall about 2.5 m high; a stairway about every 12.5 m (9 to 11 blocks a side, 5 between an end's corners) | blocks fair, rows estimated |
| lower tier rows | 24 (about 15 below a cross-walk seen at the near end, about 9 above) | estimated |
| box levels | two floors all round, padded seats in front, LED ribbons | sure; drawn as 3 rows + a box band |
| upper tier | 22 rows, a concrete vomitory box about a third of the way up every second stair | rows estimated |
| tunnel | corner between the far end and the stand opposite the main stand | sure of the corner as photographed; which real end is "far" is not confirmed |
| screens | one over each corner on the louvred back wall | three seen, fourth assumed |
| seats | burgundy and red with amber and a little cream, scattered | sure |
| roof and outside | eighteen white sails, wall and roof in one, swirling out from an oval opening; a podium | hand-built in `simulator/aramco.ts` (round 2, below) |

Capacity: 18,901 + 2,584 + 22,520 = 44,005 against 47,000 published (-6.4%).
The plan's exponent went from 5 to 7 in round 2: at 5 a corner seat was 3.6 m
from the corner flag.
The boxes' own seats are not drawn. Suspect: the lower tier's row count.

## Survey: Hail

| item | reading | source |
|---|---|---|
| track | red, 8 lanes | drone |
| main stand | 150.7 m long, front row 52 m from the centre line, seats 17 m deep | OSM |
| main stand rows | 6, a walkway, 14 | drone, 2x crop |
| main stand blocks | 13 (stair every 11.5 m); the middle two white; front band's end blocks white | drone |
| vomitories | behind the walkway, under every second stair | drone |
| horseshoe | 8 rows; front row 50.8 m to the side; tails end 17 m short of the centre line; blocks about 10.5 m | OSM + drone |
| canopy | tan concrete, over the rows behind the walkway | front-on thumbnails |
| scoreboard | on legs behind the tail at the end on the main stand's right | drone |
| masts | four concrete poles | drone |

The mapped horseshoe is 85.8 m out behind the goals; an 8-lane track needs
89.5 with its kerb, so the plan is a = 89.6.

Capacity: 5,508 + 4,091 = 9,599 at a 0.48 m seat against 12,000 published
(-19%). The seat width is not countable in a 2,048 px photograph.

## Registered

`coreGrounds.ts` (spread into the built-ins), `clubGrounds.ts` (Al-Qadsiah
now at Aramco), `i18n/maps.ts` and `strings.ts` (`stad.aramco`, `stad.hail`),
`scripts/site-raw/{aramco,hail}.json` and `simulator/sites/`, `verify.mts`
(FROZEN `44005:9e82fb9200f1bf1f`, `9599:e842f2e94c94341c`; capacity rows),
`e2e-saudi.mjs` rows, `e2e-projects.mjs` ground count 91, the stadium index
and the seat table. `verify-stadiumfit.mts` and the two panel notes quote
the new rates: tiers 49 of 91, lighting 68 of 91.

## Round 2: the outside (12 December 2026)

Osamh looked at the first build in the app: the outside of Aramco "doesn't
look like it at all". It was a plain white drum under a flat ring.

Evidence added: the opening-day drone pair (Instagram, via Google Images:
one straight above, one from over the park) and the stadium's own pictures
(aramcostadium.com wallpapers 6 and 8).

| read off the photographs | value | built |
|---|---|---|
| sails | 18, each lying over the next, the raised edge a few metres clear | N = 18, lift 2.6 m |
| swing | a seam leaves the opening almost along its edge and swings about 35 degrees anticlockwise (from above) on its way down | 0.62 rad, most of it near the opening |
| seams | dark stepped lines from above | a stepped dark strip beside each seam; glazing under the raised edge; a steel fin inside |
| opening | oval; clears the goal lines by ~12 m and the touchlines by ~20 m (scaled on the pitch markings) | half-axes a + 1.5 and b + 11.5 (64 x 54 m) |
| overall size | about 2.25 times the opening each way | half-axes a + 82 and b + 84 (144.5 x 126.5 m) |
| section | nearly flat by the opening, steep sides, widest a third of the way up, tucked in at the foot | superellipse n = 3, opening at 54 m, widest at 24 m, tuck 7 m |
| feet | rounded; pointed glazed openings between them; dark glass behind | each sail stops 21% short at its edges; a glass drum 9 m inside |
| podium | a deck wider than the shell, shaded colonnade under its edge | deck at 8.6 m, 15 m beyond the shell, 96 columns |

`simulator/aramco.ts` (new) builds it; `simulator/index.ts` (Match Day) and
`render/stadiumShell.ts` (Stadium view) add it for `aramco-stadium-47k`. The
template lost its `roofs` run and its white skin; the lamps ride the
opening (`lighting.mount`), and a grey back wall stands behind the top rows.
Shell only: it moves no seat.

Hail, against the same drone photograph: seats a deeper crimson; the way in
through the side opposite the main stand (a 6 m gap one stair past halfway,
towards the scoreboard end, +/- 10 m); the two tan concrete pylons behind
the main stand. The main stand's roof was checked against two ground-level
photographs and left as it was.

## Still open

- Aramco: a straight-on photograph of each stand and a close-up of one block
  would settle the rows and the seats across a block. The shell's heights
  (opening 54 m, widest at 24 m) are read off oblique photographs, not
  published; the number of sails (18) is counted on a 400 px picture.
- Hail: a close-up of one main-stand block gives the seat width, which
  decides whether the ground holds 9,700 or 12,000. Whether the horseshoe
  has more rows on the side opposite the main stand is not visible.
- "New Hail stadium" was read as this ground, re-seated. A design proposal
  for rebuilding it without the track is circulating (Instagram, December
  2026); it is not built and is not what was modelled.

## Full check pass (12 December 2026, Windows PC, no Postgres, no ffmpeg)

| check | result |
|---|---|
| `tsc`, `npm run verify` (LF copy), `npm run verify:stadiumfit`, `npm run build` | pass |
| secret scan (tracked files, and the new untracked files in a throwaway folder) | pass |
| `npm audit --omit=dev --audit-level=high` | pass |
| server suites (19) | pass; `security.test.mts` only from a patched copy (its Windows-only path line 6626) |
| `e2e-world` / `e2e-premier` / `e2e-laliga` | 302 / 242 / 242 passed, 0 failed |
| other browser suites (62) | 59 pass in place |
| `e2e-leagues-news` | failed on the Saudi count (14); test updated to 16, passes |
| `e2e-admin-review`, `e2e-signup-verify` | fail in place on the Windows path import; 24 of 24 and 54 of 54 from patched copies |
| `e2e-stadium-build` | 17 of 18, twice: Jewel built in 19 slices, the test wants 20 (timing count, known) |
| `e2e-pro-video` | 47 of 48: video playback, no ffmpeg on this PC; not re-run alone |
