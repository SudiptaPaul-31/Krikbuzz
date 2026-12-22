---
# Design tokens. Guides below refer to these by name, e.g. {colors.night.accent}.
name: Krikbuzz Live
themes: [night, day]   # night is the default; day follows prefers-color-scheme: light
colors:
  night:
    canvas: "#0C0E0C"      # page background, warm pitch-black
    surface: "#151815"     # cards, sticky header, tab bar
    surface-2: "#1E221E"   # pressed rows, inputs, skeletons
    hairline: "#2A2F2A"    # dividers, input borders
    ink: "#F2F0E8"         # primary text (chalk)
    muted: "#9AA096"       # secondary text, captions
    faint: "#6B7168"       # disabled, decorative only, never body text
    accent: "#FFC83D"      # floodlight: the one action colour
    on-accent: "#14120A"
    wicket: "#FF4A3D"      # leather red: wickets and the LIVE dot only
    four: "#3DD68C"        # turf green: fours only
    six: "#4FB3FF"         # sky blue: sixes only
  day:
    canvas: "#F5F2EA"      # scorebook paper
    surface: "#FFFFFF"
    surface-2: "#ECE8DD"
    hairline: "#DDD7C8"
    ink: "#16150F"
    muted: "#5E5B50"
    faint: "#9C978A"
    accent: "#FFC83D"      # fills only in day; use accent-ink for accent text
    accent-ink: "#8A6200"
    on-accent: "#14120A"
    wicket: "#D92D20"
    four: "#12865A"
    six: "#1F6FD1"
typography:
  family: "Archivo, system-ui, -apple-system, 'Segoe UI', sans-serif"   # variable, wdth 62–125
  numerals: "font-variant-numeric: tabular-nums lining-nums"            # on every number
  score:    { size: 44px, weight: 800, wdth: 75, line-height: 1.0,  tracking: -0.02em }
  display:  { size: 28px, weight: 750, wdth: 85, line-height: 1.1,  tracking: -0.015em }
  title:    { size: 18px, weight: 650, wdth: 100, line-height: 1.3, tracking: -0.005em }
  body:     { size: 15px, weight: 420, wdth: 100, line-height: 1.5, tracking: 0 }
  small:    { size: 13px, weight: 450, wdth: 100, line-height: 1.4, tracking: 0 }
  label:    { size: 11px, weight: 650, wdth: 110, line-height: 1.2, tracking: 0.08em, case: uppercase }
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

| Token | Night | Day | Use |
|---|---|---|---|
| canvas | #0C0E0C | #F5F2EA | Page background |
| surface | #151815 | #FFFFFF | Sticky header, cards, tab bar, sheets |
| surface-2 | #1E221E | #ECE8DD | Inputs, pressed rows, skeleton blocks |
| hairline | #2A2F2A | #DDD7C8 | 1px dividers, input borders, chip outlines |
| ink | #F2F0E8 | #16150F | Headings, body, score numerals |
| muted | #9AA096 | #5E5B50 | Secondary text, timestamps, "as of" tags |
| faint | #6B7168 | #9C978A | Disabled controls, empty pips. Never for text you must read |
| accent | #FFC83D | #FFC83D | Primary button fill, active tab underline, selected prediction, focus ring |
| accent-ink | — | #8A6200 | Accent used as text on day canvas (links, "Live" pill text) |
| on-accent | #14120A | #14120A | Text and icons on accent fills |
| wicket | #FF4A3D | #D92D20 | Wicket chip, wicket moment, the LIVE dot |
| four | #3DD68C | #12865A | Four chip and its moment |
| six | #4FB3FF | #1F6FD1 | Six chip and its moment |

**Rules**

- **Accent budget: one per screen.** The accent marks the thing to do next: "Predict over 17", "Send", "Sign in". If two things want it, one of them is secondary.
- Outcome colours never leave the cricket. No green "success" toasts, no red "delete" buttons borrowed from the wicket colour. System feedback uses ink on surface with an icon; errors use the wicket colour only as a 2px left rule plus text, so nobody mistakes an error for a dismissal.
- Dots, singles, twos and threes are **ink on surface-2** chips. Wides, no-balls, byes and leg byes are **outlined** chips (hairline border, muted text). Colour is earned by a boundary or a wicket.
- Night is the default because most cricket is watched in the evening and the scoreboard reads best light-on-dark. Both themes ship; neither is an afterthought.
- Never put accent text on day canvas (fails contrast); use accent-ink.
- All text pairs meet WCAG AA; ink and muted on canvas and surface meet AAA in night.

## Typography

One family, **Archivo** (Omnibus-Type, SIL Open Font License, Google Fonts), loaded as a variable
font with the width axis. Width does the work other products use a second font for: condensed for
numerals, normal for reading, slightly expanded for labels. Self-host the woff2 with
`font-display: swap` and preload it; fall back to system-ui.

| Token | Size / line | Weight | Width | Tracking | Use |
|---|---|---|---|---|---|
| score | 44 / 1.0 | 800 | 75 | -0.02em | `141/4` in the header. One per screen |
| display | 28 / 1.1 | 750 | 85 | -0.015em | Page titles, innings-summary headline, result toasts ("+10") |
| title | 18 / 1.3 | 650 | 100 | -0.005em | Card titles, player names in the header, section heads |
| body | 15 / 1.5 | 420 | 100 | 0 | Commentary, chat, answers |
| small | 13 / 1.4 | 450 | 100 | 0 | Figures (`3-0-24-1`), timestamps, helper text |
| label | 11 / 1.2 | 650 | 110 | 0.08em, uppercase | Tab names, chip text, "CRR", "TARGET", status pill |

- **Every number is tabular** (`tabular-nums lining-nums`) so scores, overs and leaderboard points never jiggle as they change.
- Score numerals sit on their own; the overs (`16.3 ov`) sit beside them at title size in muted, baseline-aligned.
- Commentary is body text, sentence case, never italic, never in quotes.
- Uppercase is for labels only. Headlines and buttons are sentence case.
- Minimum readable size is 13px. 11px labels must be uppercase, bold and short (one or two words).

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

Icons are rare here. Words do the work wherever a label fits; an icon appears only where a word
won't fit or a symbol is universal.

- **One set:** [Phosphor Icons](https://phosphoricons.com) (MIT), **Regular** weight only, imported per icon from `@phosphor-icons/react` (no full-pack import). Never mix in another set, emoji or hand-drawn SVGs.
- **One size:** 20px in a 44px hit area. 16px only inside chips and the status pill.
- **One colour:** `currentColor`, so icons inherit ink or muted from their text. The only exception is the send icon, which takes on-accent when its button is filled.
- **No icon backgrounds:** no circles, tinted squares or badges behind icons.

**The whole set (8 icons). Adding a ninth needs a reason:**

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

**Rules**

- No icons in the tab bar, next to headings, in buttons that already have a label (except Check and Retry above), or in empty states.
- Cricket events use **text chips**, never icons: no bat, ball, stump or trophy pictograms.
- AI features get no icon at all. No sparkles, wands, robots or brains.
- Icon-only buttons always carry an `aria-label` ("Send message", "Ask by voice") and a visible tooltip on pointer devices.
- Phosphor's mic and bell icons are outline drawings; they never switch to the Fill weight to show an "active" state. Show active with text or the accent underline instead.

## Motion

Motion is the engagement layer, and it only fires on cricket.

| Event | What moves | Duration |
|---|---|---|
| New ball arrives | Row slides down 8px and fades in at the top of the feed; newest chip enters the over strip from the right | base, ease-out |
| Runs scored | Score numerals roll (each changed digit translates up 100% and is replaced) | base |
| Four / six | Chip scales 0.85 → 1, and a 2px rule in the outcome colour sweeps across the bottom of the header once | slow |
| Wicket | Header background crossfades to wicket at 16% mix for 1.2s, "WICKET" label + dismissal line appear under the score, optional `navigator.vibrate(60)` | slow in, slow out |
| Commentary ready | Skeleton line crossfades to text | base |
| Over ends | Pips flash once to ink, then reset to empty; over-end row appears with runs in the over | slow |
| Prediction locks | The countdown bar on the Predict card empties and the buttons dim to locked state | linear to lock |
| Leaderboard change | Your row moves to its new rank with a vertical translate; rank number rolls | slow, ease-in-out |

- **`prefers-reduced-motion: reduce`** turns every row above into an instant swap. The wicket moment keeps its colour change (it carries meaning) but drops the crossfade and vibration.
- Nothing loops. No pulsing buttons, no shimmer that runs forever: skeletons pulse at most 3 times, then hold.
- The LIVE dot is the only ambient animation: a 2s opacity breath between 1 and 0.4, disabled under reduced motion.

## Components

### Scoreboard header

The most important component. Opaque surface, hairline bottom, sticky.

- **Row 1:** batting team short name (label) · connection pill on the right.
- **Row 2:** score in `score` style (`141/4`), overs beside it in title/muted (`16.3 ov`). Right side: `CRR 8.54` in small; in the 2nd innings `TARGET 178` and `RRR 11.10` stack here instead.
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
- **Innings-summary card:** surface, 16px radius, display headline, three highlights as a numbered list, "AI summary · as of 20.0 overs" in small/muted.

### Connection pill

Full radius, label style, 24px tall.

- **Live:** wicket-red dot (breathing) + "LIVE" in ink.
- **Reconnecting:** faint spinner (static ring under reduced motion) + "RECONNECTING".
- **Caught up:** "CAUGHT UP 14 BALLS" for 3s, then back to Live.
- **Offline:** outlined, muted, "OFFLINE · 16.3 OV".

### Tabs

Five equal tabs under the header, label style, 44px tall. Active tab: ink text + 2px accent underline. Inactive: muted. Arrow keys move between tabs, `aria-selected` set. Chat shows an unread count in a small surface-2 pill; nothing else gets a badge.

### Predict card

The most "engaging" surface, and still calm.

- Title: "Over 17" in display; under it, small/muted: "Locks when the first ball is bowled".
- Countdown bar: 4px, full width, accent fill emptying over the window (shown only when the window length is known).
- Three buttons, stacked full-width on phones, 56px tall, 12px radius, surface-2 fill, label + range in title (`0–5`, `6–10`, `11+`).
- **Selected:** accent fill, on-accent text, a check icon. This is the screen's one accent.
- **Locked:** buttons at faint, "Locked. Over 17 is underway." Your pick stays outlined in accent.
- **Result toast:** level 2, display size `+10` or `+3` (ink), small line "Over 17 went for 12". Zero points shows "0 · Over 17 went for 4", no sad faces.

### Leaderboard

Rows 48px: rank (title, tabular, muted for 4+), name, points right-aligned (title, tabular). Top three ranks get no medals or trophies; rank 1 is ink, the rest muted. **Your row** is pinned to the bottom of the list when off-screen, surface fill with a 2px accent left rule. Toggle "All games / This game" as a segmented control.

### Chat

- Messages are left-aligned plain rows, not bubbles: name in small/ink weight 650, text in body, time in small/faint on the right. Your own messages get a 2px accent left rule, no different fill.
- Composer: sticky at the bottom, surface, input 44px with 12px radius, counter `214/280` in small/muted (wicket colour past 270), send icon button 48px with accent fill only when the input has text.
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
| Predict | Disabled buttons | "Sign in to predict the next over." + Sign in (primary) | Server message in place of the countdown |
| Leaderboard | Skeleton rows | "No predictions yet. Be first." | Retry |
| Chat | Skeleton rows | "Say hi to the fans." | Inline 422 / 429 / network line |
| Ask | Thinking dots | Suggestion pills | "Couldn't answer right now." |

Empty states are one sentence of ink text plus at most one action. No illustrations.

To see any column of this table, add `?state=loading`, `?state=empty` or `?state=error` to the match page URL: every panel shows that state at once (`apps/web/lib/forced-state.ts`).

## Voice and copy

- Speak like a good scorer, not a hype man: short, specific, cricket-literate. "Over 17 went for 12", not "Wow, what an over! 🔥".
- No emoji anywhere in the UI. No exclamation marks except in commentary that earned one.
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
- Use emoji, trophies, confetti, flames or fake urgency ("Hurry!") to drive engagement.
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
