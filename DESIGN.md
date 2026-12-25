---
# Design tokens. Guides below refer to these by name, e.g. {colors.night.accent}.
name: Krikbuzz Live
themes: [day, night]   # day is the default; the fan picks Light, Dark or Auto (by time of day)
colors:
  day:                     # "Daylight blue", colorhunt.co/palette/f6f1f119a7ce146c94000000
    canvas: "#F5F6F8"      # page background, cool paper
    surface: "#FFFFFF"     # cards, tab bar, sheets
    surface-2: "#ECEEF2"   # pressed rows, inputs, skeletons, plain chips
    hairline: "#DDE0E6"    # dividers, input borders
    ink: "#10141A"         # primary text
    muted: "#545B66"       # secondary text, captions
    faint: "#8A909A"       # disabled, decorative only, never body text
    accent: "#146C94"      # deep sea blue: the one action colour, filled tab, selection
    accent-ink: "#146C94"
    on-accent: "#FFFFFF"
    on-outcome: "#FFFFFF"  # text on four, six and wicket fills
    wicket: "#C8102E"      # wickets and the Live dot only
    four: "#0B7A4B"        # fours only
    six: "#8A5A00"         # sixes only (amber, never the accent's blue)
  night:                   # "Black & ocean", colorhunt.co/palette/0000000b60b040a2d8f0edcf
    canvas: "#0A0B0D"
    surface: "#121418"
    surface-2: "#1B1E23"
    hairline: "#262A31"
    ink: "#EEF0F3"
    muted: "#9AA2AD"
    faint: "#6D7580"
    accent: "#40A2D8"      # ocean blue
    accent-ink: "#5CB4E6"
    on-accent: "#04121C"
    on-outcome: "#0A0B0D"
    wicket: "#FF5A4F"
    four: "#3CCF8E"
    six: "#F2C14E"
  team:                    # the score card while that side bats, white text on each
    MUM: "#1652B8"         # Mumbai Monsoons
    KOL: "#9C3508"         # Kolkata Comets
    other: "#2B3240"
typography:
  family: "Archivo, system-ui, -apple-system, 'Segoe UI', sans-serif"   # variable, wdth 62–125
  numerals: "font-variant-numeric: tabular-nums lining-nums"            # on every number
  score:    { size: 44px, weight: 600, wdth: 75, line-height: 1.0,  tracking: -0.02em }
  hero:     { size: 40-64px, weight: 500, wdth: 80, line-height: 1.0, tracking: -0.02em }
  display:  { size: 28px, weight: 500, wdth: 85, line-height: 1.1,  tracking: -0.015em }
  title:    { size: 18px, weight: 500, wdth: 100, line-height: 1.3, tracking: -0.005em }
  body:     { size: 15px, weight: 420, wdth: 100, line-height: 1.5, tracking: 0 }
  small:    { size: 13px, weight: 450, wdth: 100, line-height: 1.4, tracking: 0 }
  label:    { size: 12px, weight: 500, wdth: 100, line-height: 1.2, tracking: 0.01em, case: sentence }
rounded:
  chip: 8px
  control: 12px
  card: 16px
  sheet: 24px
  full: 9999px
spacing: [2, 4, 8, 12, 16, 20, 24, 32, 48, 64]
motion:
  quick: 120ms
  base: 220ms
  slow: 420ms
  ease-out: "cubic-bezier(0.2, 0.8, 0.2, 1)"
  ease-in-out: "cubic-bezier(0.65, 0, 0.35, 1)"
---

# How Krikbuzz Live is designed

## Overview

Krikbuzz Live is a phone in your hand at a night match: a dark, quiet stadium where the only
light falls on what matters right now: the score, the ball just bowled and the next over you can
call. The look borrows from two physical things every cricket fan knows, the **floodlit
scoreboard** (big condensed numerals, chalk on black) and the **scorebook** (a tidy row of
deliveries, one mark per ball). It should feel like a broadcast graphic you can touch, not a
dashboard and not a betting app.

Key characteristics:

- Dark, warm, near-black canvas with chalk-white text. A light "day match" theme follows the system setting.
- **One** action colour, floodlight yellow, used for the single main action on a screen and the active tab. Nothing else is yellow.
- Three outcome colours (wicket red, four green, six blue) that appear **only** on delivery chips and their moments. They are information, not decoration.
- Big condensed tabular numerals for the score; a calm, readable sans for everything else. One variable family, Archivo, used at different widths.
- Flat surfaces separated by tone and hairlines. No gradients, no glow, no glass.
- Motion is reserved for cricket events: a ball arriving, the score ticking, a wicket. The rest of the UI holds still.

The product's signature is the **over strip**: six pips under the score that fill as legal balls
are bowled, with extras squeezed in as small marks between them. If a screen shows only one
thing besides the score, it shows this.

## Colors

Two themes, each built from a popular Color Hunt palette: neutral surfaces and one accent, with
the colour spent on content (the team's score card, 4s, 6s and wickets) rather than on chrome.
**Light ("Daylight blue") is the default.** The header menu offers Light, Dark ("Black & ocean")
and Auto, which follows the fan's clock: light from 6 am to 6 pm, dark in the evening, so a
morning match is light and an evening match dark. The choice is kept on the device
(`lib/theme.ts`) and applied before the first paint.

| Token | Day | Night | Use |
|---|---|---|---|
| canvas | #F5F6F8 | #0A0B0D | Page background |
| surface | #FFFFFF | #121418 | Tab bar, cards, sheets |
| surface-2 | #ECEEF2 | #1B1E23 | Inputs, pressed rows, skeletons, plain chips |
| hairline | #DDE0E6 | #262A31 | 1px dividers, input borders, chip outlines |
| ink | #10141A | #EEF0F3 | Headings, body |
| muted | #545B66 | #9AA2AD | Secondary text, timestamps |
| faint | #8A909A | #6D7580 | Disabled controls, empty pips. Never for text you must read |
| accent | #146C94 | #40A2D8 | Primary button, the open tab's pill, selected prediction, focus ring |
| accent-ink | #146C94 | #5CB4E6 | Accent used as text |
| on-accent | #FFFFFF | #04121C | Text on accent fills |
| on-outcome | #FFFFFF | #0A0B0D | Text on four, six and wicket fills |
| wicket | #C8102E | #FF5A4F | Wicket chip and row, wicket moment, the Live dot |
| four | #0B7A4B | #3CCF8E | Four chip and row |
| six | #8A5A00 | #F2C14E | Six chip and row |
| team MUM / KOL | #1652B8 / #9C3508 | same | The score card while that side bats |
| chart MUM / KOL | #1652B8 / #9C3508 | #5B8FF0 / #E0773F | Team series in the graphs, forecast bar and result dots |

**Colour fills** (`styles/fills.css`): colour covers whole areas, solid, never as a gradient or a glow.

- The score card is the batting team's colour with white text, and changes when the innings does.
- The open tab is a filled accent pill.
- A 4, 6 or wicket tints its whole feed row (14%); the solid colour stays on its chip. No edge bars.
- Each prediction range is its own tile (accent, four, six); the pick fills solid.

**Rules**

- **Accent budget: one per screen** outside the fills above. The accent marks the thing to do next.
- Outcome colours never leave the cricket. No green "success" toasts, no red "delete" buttons borrowed from the wicket colour.
- Dots, singles, twos and threes are ink on surface-2 chips. Extras are outlined chips. Colour is earned by a boundary or a wicket.
- A six is never the accent's hue, so the eye never confuses "a six" with "tap here".
- All text pairs meet WCAG AA in both themes, also under the wicket tint and on both team colours.

## Typography

One family, **Archivo** (Omnibus-Type, SIL Open Font License, Google Fonts), loaded as a variable
font with the width axis. Width does the work other products use a second font for: condensed for
numerals, normal for reading, slightly expanded for labels. Self-host the woff2 with
`font-display: swap` and preload it; fall back to system-ui.

| Token | Size / line | Weight | Width | Tracking | Use |
|---|---|---|---|---|---|
| score | 44 / 1.0 | 600 | 75 | -0.02em | `141/4` in the header. One per screen |
| hero | 40–64 / 1.0 | 500 | 80 | -0.02em | The landing headline and the live card's score. One per screen |
| display | 28 / 1.1 | 500 | 85 | -0.015em | Page titles, innings-summary headline, result toasts ("+10") |
| title | 18 / 1.3 | 500 | 100 | -0.005em | Card titles, player names in the header, section heads |
| body | 15 / 1.5 | 420 | 100 | 0 | Commentary, chat, answers |
| small | 13 / 1.4 | 450 | 100 | 0 | Figures (`3-0-24-1`), timestamps, helper text |
| label | 12 / 1.2 | 500 | 100 | 0.01em | Chip text, "Run rate", "Target", status pill, table heads |

- **Every number is tabular** (`tabular-nums lining-nums`) so scores, overs and leaderboard points never jiggle as they change.
- Score numerals sit on their own; the overs (`16.3 ov`) sit beside them at title size in muted, baseline-aligned.
- Commentary is body text, sentence case, never italic, never in quotes.
- Sentence case everywhere, labels included; no uppercase tracked labels. Weights stay at 600 or below (headings 500, only the header score 600): hierarchy comes from size and colour.
- Minimum readable size is 13px; 12px labels are one or two words.

## Layout

Designed at **360–390px first**, then allowed to breathe.

- Side padding: 16px on phones, 24px from 600px.
- Spacing scale: 2, 4, 8, 12, 16, 20, 24, 32, 48, 64px. Use 8 within a component, 16 between components, 24–32 between groups.
- Content column: 560px max for the match centre on tablet and desktop, centred. The match centre is a phone layout that never stretches into a wide dashboard.
- Desktop (≥ 1024px): the match column stays 560px; chat moves into a 360px right rail so you can read the feed and chat together. Nothing else becomes a sidebar.
- Touch targets: 44 × 44px minimum, 48px for prediction buttons and the send button.
- Bottom-of-screen content gets `env(safe-area-inset-bottom)` padding.

**Match centre structure, top to bottom:**

1. Sticky scoreboard header (surface, collapses on scroll, see Components).
2. Tab bar: Live · Scorecard · Predict · Chat · Ask. Sticks directly under the header.
3. Tab content, scrolling under both.

## Elevation and depth

Depth comes from **tone**, not shadow. Three levels:

| Level | Surface | Separation | Used for |
|---|---|---|---|
| 0 | canvas | — | Page, feed background |
| 1 | surface | 1px hairline on the edge that meets canvas | Header, tab bar, cards, composer |
| 2 | surface + `0 8px 24px rgb(0 0 0 / 0.35)` night, `0 8px 24px rgb(22 21 15 / 0.12)` day | — | Bottom sheets, toasts, the wicket moment card. Nothing else |

- Feed rows are not cards. They sit on canvas, separated by a hairline.
- Never stack a card inside a card.
- No blur, no translucency, no inner shadows. The sticky header is an opaque surface so text never sits on moving content.

## Shapes

- Delivery chips: 8px radius, 28 × 28px square (wide variant 28px tall, auto width for `wd`, `nb+4`).
- Buttons, inputs, segmented controls: 12px.
- Cards and the innings-summary card: 16px.
- Bottom sheets: 24px on the top corners only.
- Pills (status pill, suggestion chips, filter tags): full.
- Over pips: 4px tall bars with 2px radius.
- Avatars: none. Fans are shown by name with a 2-letter monogram on surface-2 at most. No stock illustrations, no 3D mascots.

## Icons

Icons help people scan: each one sits beside its word (a tab label, a heading, a menu item) so
the page reads faster at a glance. The word always stays; an icon never replaces a label except
on the few icon-only buttons below. Decided 24 Dec 2026, replacing the earlier eight-icon rule.

- **One set:** [Phosphor Icons](https://phosphoricons.com) (MIT), **Regular** weight only, imported per icon from `@phosphor-icons/react` (no full-pack import). Never mix in another set, emoji or hand-drawn SVGs.
- **One size:** 20px in a 44px hit area. 16px only inside chips, the status pill and the password Show/Hide toggle.
- **Colour:** `currentColor` by default. Beside headings and menu items icons are `muted`; the landing page's feature titles use `accent`; tab icons follow their label. The send icon takes on-accent when its button is filled.
- **No icon backgrounds:** no circles, tinted squares or badges behind icons.

**The whole set.** Every icon lives in `components/ui/Icon.tsx`; ESLint blocks Phosphor imports
anywhere else. A new one goes in this table and that file together, with a reason.

| Icon | Phosphor name | Where |
|---|---|---|
| Send | `PaperPlaneRight` | Chat composer |
| Mic | `Microphone` | Ask input (voice) |
| Check | `Check` | Selected prediction, confirmed states |
| Retry | `ArrowClockwise` | Error states, next to the word "Retry" |
| Wicket alerts | `Bell` / `BellSlash` | "Notify me of wickets" toggle |
| Menu | `List` | Header menu (theme, announce every ball, sign out) |
| Back | `CaretLeft` | Sub-pages (admin, login) |
| Close | `X` | Sheets and toasts |
| Live | `Broadcast` | Live tab |
| Scorecard | `Table` | Scorecard tab |
| Predict | `Target` | Predict tab; landing "Call the next over" |
| Chat | `ChatsCircle` | Chat tab (unread count sits on the icon); landing "Talk it through" |
| Ask | `Question` | Ask tab; landing "Ask the scorebook" |
| Theme | `Palette` | Header menu |
| Announce | `SpeakerHigh` | Header menu "Announce every ball" |
| Account | `UserCircle` | Header menu "Account settings"; account "Sign-in" section |
| Sign out | `SignOut` | Header menu; account "Sign out everywhere" |
| Name | `User` | Account "Display name" |
| Password | `Key` | Account "Password" |
| Two-step | `ShieldCheck` | Account "Two-step sign-in" |
| Delete | `Trash` | Account "Delete account" |
| Play / Pause | `Play` / `Pause` | Admin "Run" heading, Resume and Pause buttons |
| Speed | `Gauge` | Admin "Speed" |
| New game | `ArrowsClockwise` | Admin "New game" |
| Users | `Users` | Admin "Users" |
| Show / Hide | `Eye` / `EyeSlash` | Password fields |
| Copy / Download | `Copy` / `DownloadSimple` | Recovery codes |
| Emoji | `Smiley` | Chat composer emoji picker |

**Rules**

- Icons only where the table says. Not on primary calls to action ("Sign in", "Create account", "Watch live", "Lock in"), and not in empty states.
- The tab bar shows the icon above the label in a 52px rounded tile; the active tile fills with the accent and its icon and label turn on-accent.
- Cricket events use **text chips**, never icons: no bat, ball, stump or trophy pictograms.
- AI features get no icon at all. No sparkles, wands, robots or brains.
- Icon-only buttons always carry an `aria-label` ("Send message", "Ask by voice") and a visible tooltip on pointer devices.
- Phosphor's mic and bell icons are outline drawings; they never switch to the Fill weight to show an "active" state. Show active with text or the accent underline instead.

**Logo.** Three stumps of different heights that double as a runs-per-over chart, with the red
ball in flight above the shortest: live cricket, told in numbers. A 96-unit square with 24-unit
corners; stumps 11 wide with round ends at heights 34, 44 and 26; the ball an 8-unit-radius
circle.

- In the app (`components/ui/Logo.tsx`) it is drawn from tokens: tile `accent`, stumps `on-accent`,
  ball `brand-ball` (#FF5A4F in both themes). So it is sea blue with white stumps by day and ocean
  blue with dark stumps at night.
- Shown at 32px in the landing top bar and 20px beside "Krikbuzz Live" in the page header of
  sign-in, sign-up, account, admin and privacy. Always next to the wordmark and decorative
  (`aria-hidden`); the text names the link.
- App icons (`public/icons/`) are rendered from `public/brand/logo.svg`, the day version: rounded
  tile for the 192 and 512 icons, full-bleed square for the Apple touch icon, and the mark scaled to
  78% inside the safe zone for the maskable icon.
- On the link preview card it is reversed: white tile, sea-blue stumps, red ball.
- Never recolour it, add a gradient or shadow, or put it on the team-coloured score card.

**Brand-mark exception.** "Continue with Google" shows Google's four-colour G, as Google's sign-in
branding rules require: drawn in `components/auth/GoogleButton.tsx` from the
`--brand-google-blue/green/yellow/red` tokens, which are used nowhere else. It is the only
multicolour mark in the app and isn't an icon of ours: it never appears outside that button.

**Sign-in and security forms**

- New-password fields (sign-up, change password) show a four-step strength bar ("Strength: Weak … Strong"), Show/Hide (`aria-pressed`), a Caps Lock note, and, when the password is in known breaches, a `six`-bordered warning with the count. None of these block submitting.
- The two-step code step replaces the sign-in form in place: heading "Two-step sign-in", one numeric `one-time-code` field, "Use a recovery code" and "Back" as text links.
- The authenticator QR code is always dark on light (`--qr-dark` on `--qr-light`, both themes) with a 4-module quiet zone, so any camera can read it; the setup key shows beside it under "Can't scan it?". Recovery codes show once, in a monospace list, with Copy and Download.

## Motion

Motion is the engagement layer, and it only fires on cricket.

| Event | What moves | Duration |
|---|---|---|
| New ball arrives | Row slides down 8px and fades in at the top of the feed; newest chip enters the over strip from the right | base, ease-out |
| Runs scored | Score numerals roll (each changed digit, matched from the right, enters from 100% below its clipped slot), in the header and on the landing live card | base |
| Four / six | Chip scales 0.85 → 1, and a 2px rule in the outcome colour sweeps across the bottom of the header once | slow |
| Wicket | Header background crossfades to wicket at 16% mix for 1.2s, "WICKET" label + dismissal line appear under the score, optional `navigator.vibrate(60)` | slow in, slow out |
| Big moment (wicket, four, six) | A 64px tile in the outcome colour with a large W, 4 or 6 rises (12px, scale 0.6 → 1) and fades in on the right of the score card beside the batters, holds, then fades as it grows to 1.08. Never over the score, target or over strip; full header only, hidden from screen readers | 1.2s, ease-out |
| Boundary rain (four, six) | 24 small tiles (22–40px) with the same 4 or 6, filled in the four, six, accent and both team colours, fall once from above the screen to below it, each drifting a little and turning up to 35°, staggered over 0.45s. Taps pass through; hidden from screen readers; not shown at all under reduced motion | about 1.7s each, 2.6s in all |
| Wicket walk | The out batter, a small drawn figure (helmet, white kit, bat dragging, a frown and falling tears), walks once along the top of the over track from left to right, bobbing with each step. Out for 0 (a duck), a duck in a helmet and pads, bat under its wing, waddles the track instead. Figure colours are the `--figure-*` tokens, the same in both themes. Taps pass through; hidden from screen readers; not shown at all under reduced motion | 3.2s, linear |
| Umpire's signal (wide, no-ball) | An umpire (white coat, wide-brimmed hat) rises over the middle of the over track and swings an arm up to the signal: one arm straight out for a no-ball, both arms out for a wide, with a small "No ball" or "Wide" label, then sinks away. `--figure-*` colours; taps pass through; hidden from screen readers; not shown under reduced motion | 2.4s |
| Commentary ready | Skeleton line crossfades to text | base |
| Over ends | Pips flash once to ink, then reset to empty; over-end row appears with runs in the over | slow |
| Prediction locks | The countdown bar on the Predict card empties and the buttons dim to locked state | linear to lock |
| Leaderboard change | Every row that changed rank slides to its new place (FLIP, transform only); rank and points roll. Switching scope swaps the list without sliding | slow, ease-in-out |
| Tab change | The new panel fades in and rises 4px | base, ease-out |
| Press | Buttons, tabs and send scale to 0.94–0.98 while pressed | quick |

- **`prefers-reduced-motion: reduce`** turns every row above into an instant swap. The wicket moment keeps its colour change (it carries meaning) but drops the crossfade and vibration; the big W, 4 or 6 tile shows still for the 1.2s moment.
- Nothing loops. No pulsing buttons, no shimmer that runs forever: skeletons pulse at most 3 times, then hold.
- The LIVE dot is the only ambient animation: a 2s opacity breath between 1 and 0.4, disabled under reduced motion.

## Components

### Landing page (`/`)

- Top bar: the logo (32px) beside the "Krikbuzz Live" wordmark, and a Sign in button, or the fan's name.
- Hero, split on wide screens and stacked on phones: the headline "Every ball, live. Call the next over.", one line of copy, a primary **Watch live** and a secondary **Create an account** button. Beside it the live card: the current match in the batting team's colour (as the scoreboard header), score, overs, chase or run rate, both batters, the bowler and the last six delivery chips, refreshed every 4 s while the tab is visible.
- "Three ways to play along": a large predictions tile with the one preview (the three run ranges, one picked in the accent), and one smaller panel with chat and Ask as text rows split by a hairline.
- "Top predictors this game": the top three, softly tinted gold, green and blue, only when someone has points.
- The match list appears only with more than one match (or when it couldn't load on the server); with one, the live card is the list.
- Footer: "Signed in as…" with Account, Admin and Sign out, and one line about the simulated match.
- Buttons use the control radius (12px); only small chips are fully round. No side bars or tinted boxes behind previews.

### Scoreboard header

The most important component. Sticky, filled with the batting team's colour (white text), so the side at the crease is clear at a glance.

- **Row 1:** batting team short name (label) · connection pill on the right.
- **Row 2:** score in `score` style (`141/4`), overs beside it in title/muted (`16.3 ov`). Right side: `Run rate 8.54` in small; in the 2nd innings `Target 178` and `Need 11.10` stack here instead.
- **Row 3:** two batter lines and the bowler line, small: `Arjun Rao* 48 (31)` / `Dev Iyer 12 (9)` / `Kabir Sen 3-0-24-1`. The striker's asterisk is accent-coloured, the only accent in the header.
- **Row 4: the over strip.** Six pips (faint when empty, ink when bowled, outcome colour when the ball was a 4/6/W) and, beneath them, the last six delivery chips.
- **Collapsed state** (after 80px of scroll): one 56px row: `141/4 · 16.3 ov` + last three chips + pill. Transition at base speed.

### Delivery chip

| Outcome | Look | Text |
|---|---|---|
| Dot | surface-2 fill, muted | `•` with accessible name "Dot ball" |
| 1 / 2 / 3 | surface-2 fill, ink | `1` `2` `3` |
| Four | four fill; on-accent text in night, white text in day | `4` |
| Six | six fill; on-accent text in night, white text in day | `6` |
| Wicket | wicket fill; on-accent text in night, white text in day | `W` |
| Wide / no-ball / bye / leg bye | transparent, hairline border, muted | `wd` `nb` `b` `lb`, plus runs (`nb+4`) |

Each chip has an `aria-label` in words ("Four", "Wicket, caught"). Colour is never the only signal.

### Feed row (Live tab)

- Left column 44px: `16.3` in small/muted, tabular.
- Chip.
- Commentary in body. While pending: one skeleton line (surface-2, 60% width, 3 pulses max).
- Wicket rows add a second line in small: dismissal (`c Mehta b Sen 48 (31)`).
- **Over-end row:** full-width hairline-bounded band, label style: `END OF OVER 16 · 11 RUNS · 141/4`. Reads like a scorebook ruling.
- **Key stats strip** (top of the Live tab): three equal cells split by hairlines, label style title over a title-size tabular figure and a small/muted note. Partnership (`33 (22)`, the two surnames), Last 5 ov (`43/3`, runs an over), then Projected (innings 1, at the current rate) or To win (innings 2, `41 off 30`). All computed in `packages/shared/src/scoring/stats.ts` from the same balls the feed shows; a skeleton until the game's history has loaded.
- **Innings-summary card:** surface, 16px radius, display headline, three highlights as a numbered list, "AI summary · as of 20.0 overs" in small/muted.

### Connection pill

Full radius, label style, 24px tall.

- **Live:** wicket-red dot (breathing) + "LIVE" in ink.
- **Reconnecting:** faint spinner (static ring under reduced motion) + "RECONNECTING" in ink.
- **Caught up:** "CAUGHT UP 14 BALLS" for 3s, then back to Live.
- **Offline:** outlined, ink, "OFFLINE · 16.3 OV".
- Every state's text is ink, never muted: on the team-coloured score card, muted text on the pill's tint falls below 4.5:1.

### Tabs

Five equal tabs under the header, each an icon above a small label. Active tab: a filled accent tile, 52px tall with 14px corners, on-accent icon and text. Inactive: muted. Arrow keys move between tabs, `aria-selected` set. Chat shows its unread count in a small accent pill on the corner of its icon; nothing else gets a badge.

### Predict card

The most "engaging" surface, and still calm.

- Title: "Over 17" in display; under it, small/muted: "Locks when the first ball is bowled".
- Countdown bar: 4px, full width, accent fill emptying over the window (shown only when the window length is known).
- One joined scale of three segments, low to high, side by side at every width: one surface-2 track with the card radius and a hairline edge, segments split by hairlines, 80px tall. Each segment centres the range (22px semibold, `0–5`, `6–10`, `11+`) over its small/muted label (Quiet, Steady, Big over). No per-range colours, edge stripes or separate tiles.
- **Selected:** accent fill, on-accent text, a check icon. This is the screen's one accent.
- **Locked:** buttons at faint, "Locked. Over 17 is underway." Your pick stays outlined in accent.
- **Result toast:** level 2, display size `+10` or `+3` (ink), small line "Over 17 went for 12". Zero points shows "0 · Over 17 went for 4", no sad faces.

### Fan forecast

Top of the Predict tab, above the leaderboard. Title "Fan forecast: who wins?", with "Open" or "Closed" in small/muted at the right.

- Two team buttons side by side, 64px tall, card radius: team dot, short name, vote count in small/muted, the team's share at 22px semibold on the right. The fan's pick is the accent fill with on-accent text and "Your pick". Disabled (no hover) when signed out or closed.
- A 8px split bar in the two team chart colours under them, then one sentence in small/muted: "62% of 140 fans back MUM.", "1 fan backs KOL.", "No votes yet. Be the first to call it."
- Every figure is a count of real votes. Never a modelled win probability, never seeded numbers.
- Signed out: "Join as a guest to back a team." (the guest link).

### Graphs (Scorecard tab)

Under the innings tables, for the innings shown. Two SVG charts on one 340 × 150 frame, recessive hairline grid, small/muted axis labels, one y-axis each.

- **Runs per over (Manhattan):** one bar per over, 4px rounded tops anchored to the baseline, 2px surface gap; an over in progress is the same colour at 45% opacity. Wickets are 8px wicket-red dots with a 2px surface ring above the bar. Hover or tap shows "Over 7: 12 runs, 1 wicket".
- **Worm:** each innings' running total as a 2px line in its batting team's chart colour, wicket dots on the line, a crosshair with the over and both totals on hover. A legend with swatch and short name (identity is never colour alone).
- "Show as table" (a `<details>`) gives every over's runs, wickets and total.
- Team chart colours are tokens (`--chart-mum`, `--chart-kol`), their own steps per theme, checked with the dataviz palette validator against both surfaces.

### Earlier games (Scorecard tab)

Below the graphs: the last five finished games, newest first, as 224px cards in a row that scrolls sideways with snap. Each card: "GAME 265" in label style, one line per innings (team dot, short name, `192/8 (20.0)` tabular), the result in small accent ink ("KOL won by 52 runs"), and "Full scorecard ›" top right (the card's visible text is its accessible name). Hidden when there is no finished game or the page is offline.

Each card is a button that opens that game's **full scorecard** in a modal dialog: full screen on a phone, 640px wide and 90% tall with the card radius on larger screens, over a dimmed backdrop. Header: "Game 265" in title, the result in small accent ink, and a close button (44px, `close` icon). Body: the same innings toggle, batting and bowling tables, fall of wickets and graphs as the Scorecard tab, built from the game's balls with the same shared scorer. Escape, the close button or a tap on the backdrop closes it, and focus goes back to the card.

### Leaderboard

Rows 48px: rank (title, tabular, muted for 4+), name, points right-aligned (title, tabular). Top three ranks get no medals or trophies; rank 1 is ink, the rest muted. **Your row** is pinned to the bottom of the list when off-screen, surface fill with a 2px accent left rule. Toggle "All games / This game" as a segmented control.

### Chat

- Messages are left-aligned plain rows, not bubbles: name in small/ink weight 650, text in body, time in small/faint on the right. Your own messages get a 2px accent left rule, no different fill.
- Composer: sticky at the bottom, surface, input 44px with 12px radius, counter `214/280` in small/muted (wicket colour past 270), an emoji button and the send icon button, both 48px; send has accent fill only when the input has text.
- Emoji picker: the `Smiley` button opens a 6 × 4 grid of 24 emoji suited to cricket chat (`lib/emoji.ts`), above the composer on surface with a hairline. A tap inserts at the cursor and the panel stays open; arrow keys move through the grid, Escape or a tap outside closes it and returns focus to the button. Each emoji is one code point, so it counts as one character, and each has a spoken label ("clapping hands").
- 429: inline line under the composer, muted: "Slow down, try again in 4 s" with a live countdown.
- 422: inline line with the 2px wicket-colour rule: "Message blocked: abusive language". The text stays in the input to edit.
- A removed message collapses to "Message removed by moderation" in small/faint italic. That is the only italic in the product.

### Ask

- Input with a mic icon button (hidden when Speech Recognition is missing).
- Empty state: three suggestion pills (full radius, hairline): "Top scorer?", "Run rate?", "Last over?".
- Answer block: body text, then `As of 14.3 overs` in small/muted. A refusal looks the same as an answer, calm, no warning icon.
- Thinking: three dots in muted, 3 cycles then static "Working on it…".

### Buttons

- **Primary:** accent fill, on-accent text, 48px tall, 12px radius, 20px horizontal padding, title weight 650. Hover (pointer devices): 6% ink overlay. Pressed: scale 0.98. Disabled: surface-2 fill, faint text.
- **Secondary:** transparent, 1px hairline border, ink text. Same sizes.
- **Quiet:** text only, ink, underline on hover. For "Retry", "See all".
- Focus ring on everything: 2px accent outline, 2px offset, visible in both themes.

### Forms (login, signup, admin)

Labels above inputs in small/ink. Inputs 48px, surface-2 fill, 1px hairline, 12px radius; focus swaps the border to accent. Errors in small with the wicket-colour 2px left rule, linked by `aria-describedby`. Password fields have a show/hide text button, not an icon only.

### Empty, loading and error states

| Panel | Loading | Empty | Error |
|---|---|---|---|
| Feed | 4 skeleton rows | "First ball coming up." | "Can't reach the match. Retrying…" + Retry |
| Scorecard | Skeleton table | "Innings not started." | Last cached card + "Offline, as of 16.3 ov" |
| Predict | Disabled buttons | Signed out: the three ranges shown disabled in their colours, "Join to predict the next over: one tap, no form. An exact call scores 10 points, the range next to it 3.", Try as a guest (primary) and an "or sign in" link | Server message in place of the countdown |
| Leaderboard | Skeleton rows | "No predictions yet. Be first." | Retry |
| Chat | Skeleton rows | "Say hi to the fans." Signed out: "Join as a guest or sign in to chat." in place of the composer | Inline 422 / 429 / network line |
| Ask | Thinking dots | Suggestion pills. Signed out: "Ask the scorebook", one line on what it answers from, four example questions in hairline rows, "Join to ask your own: one tap, no form." with Try as a guest (primary) and an "or sign in" link | "Couldn't answer right now." |

Empty states are one sentence of ink text plus at most one action. No illustrations.

To see any column of this table, add `?state=loading`, `?state=empty` or `?state=error` to the match page URL: every panel shows that state at once (`apps/web/lib/forced-state.ts`).

## Voice and copy

- Speak like a good scorer, not a hype man: short, specific, cricket-literate. "Over 17 went for 12", not "Wow, what an over! 🔥".
- Emoji only in fans' own chat messages and the chat emoji picker; never in the app's own text, buttons, notifications or AI output. No exclamation marks except in commentary that earned one.
- Numbers as numerals: "3 wickets", "over 5". Overs always as `16.3`.
- Errors say what happened and what to do: "Slow down, try again in 4 s."
- Button labels are verbs: "Predict", "Send", "Ask", "Notify me of wickets".

## Accessibility

- One `aria-live="polite"` region announces wickets, boundaries and over ends; a setting in the header menu announces every ball.
- Chips, pips and pills carry text names; colour is never the only signal.
- Visible accent focus ring on every interactive element; tab order follows the visual order.
- Landmarks: `header` (scoreboard), `nav` (tabs), `main` (tab panel), `form` (composer).
- `prefers-reduced-motion` as described in Motion; `forced-colors` mode keeps chip borders and focus rings via `CanvasText`.
- Target: axe violations 0, Lighthouse accessibility 100 on a 390px viewport.

## Responsive behaviour

| Width | Change |
|---|---|
| < 360px | Header row 3 hides the non-striker; chips shrink to 24px |
| 360–599px | Default phone layout |
| 600–1023px | 24px side padding; match column 560px centred; prediction buttons go side by side (3 columns) |
| ≥ 1024px | Chat leaves the tab bar and becomes a 360px right rail; the tab bar keeps four tabs |

The score size never scales up past 44px on large screens; the header grows wider, not louder.

## Do's and don'ts

**Do**

- Let the score be the biggest thing on every match screen.
- Spend the accent on one action per screen.
- Use outcome colours only for 4, 6 and W.
- Use tabular numerals for every number.
- Animate cricket events; keep the chrome still.
- Write copy like a scorer: short, factual, numeric.

**Don't**

- Add gradients, glows, neon shadows, glassmorphism or blurred blobs.
- Use purple, teal-to-pink or any "AI" gradient, or sparkle ✨ icons for AI features. AI commentary is marked only by a small "AI" label in muted when the user opens a row's detail.
- Use emoji, trophies, confetti, flames or fake urgency ("Hurry!") to drive engagement. The exceptions are the boundary rain, the wicket walk and the umpire's signal (Motion): each is made of the cricket moment itself, fires only when that moment arrives live, plays once and is skipped under reduced motion.
- Put cards inside cards, or turn feed rows into cards.
- Use more than one font family, or mono fonts for scores.
- Use icons outside the eight in the Icons section, coloured icons, or icons in tabs, headings and empty states.
- Use stock photos, 3D illustrations or player headshots (the players are fictional).
- Use the wicket red for errors or destructive buttons in a way that could be read as a dismissal.
- Centre-align body text or long lists.

## Notes for coding agents

- Implement tokens as CSS custom properties on `:root[data-theme="night"]` and `:root[data-theme="day"]`, then map them into the Tailwind theme (`colors.canvas`, `colors.accent`, `fontFamily.sans`, `borderRadius.chip` …). Never hard-code hex values in components.
- Load Archivo once via `next/font/local` (variable woff2, `wdth` and `wght` axes); set `font-variation-settings` through utility classes such as `.num-score { font-variation-settings: "wdth" 75; font-weight: 800; }`.
- Put `font-variant-numeric: tabular-nums` on `body` so it is never forgotten.
- Build in this order: tokens → typography utilities → delivery chip → scoreboard header with over strip → feed row → tabs → predict card → chat → ask → states.
- Match an existing component before inventing a new one. If a value is missing, use the nearest token. When unsure, pick the quieter option.
