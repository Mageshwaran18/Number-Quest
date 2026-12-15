# UI design

Number Quest is a three-screen game with a dark and a light theme. This document describes what each screen holds, the colours and how they were measured, how the layout adapts, how motion and accessibility are handled, and where the page departs from the brief. The earlier "Sumi Ink" design and its three-panel layout no longer exist (decisions D20 and D22 are marked as superseded in [decisions.md](decisions.md)).

## Principles

- **One clear action per screen.** Welcome asks for a name, Home offers **Play**, Play asks for a number.
- **Friendly, never sarcastic.** Wording varies, and a miss is explained, not mocked.
- **Nothing depends on colour alone.** Every outcome pairs colour with an arrow, mark, shape or word. The win/loss bars differ by pattern as well as colour.
- **Same quality in both themes.** Every colour pair that carries text or a control boundary is measured (see Contrast).
- **Motion is decoration.** Nothing needs animation to be understood, and everything stills under `prefers-reduced-motion`.
- **Self-contained.** No web fonts, images from elsewhere, icon packs or chart libraries. Avatars, hearts, icons and charts are inline SVG built by the client; the welcome background and the confetti are two small canvases. The Content-Security-Policy stays same-origin only.

## Screens

### Welcome (`#/`)

| Element | Notes |
| --- | --- |
| Backdrop | A canvas of soft glowing digits and bokeh drifting over a gradient. It pauses when the tab is hidden and is a still picture under reduced motion |
| Name field | Required, 2 to 20 characters. The reason for a refusal appears under the field when the field loses focus, while typing once it has been touched, and when **Let's play** is pressed (`role="alert"`, `aria-describedby`, `aria-invalid`). The field is pre-filled with the last player on this browser |
| Avatar picker | Nine radios drawn as SVG faces: a neutral "Starter" (the default) and fox, owl, cat, bear, robot, alien, astronaut and dino. The choice is remembered for each name |
| Theme switch | The sun/moon button sits in the top-right corner of the page, and above the card on phones (under 600px wide) so that it never covers the title |
| **Let's play** | Finds or creates the player, then shows a 3-2-1-GO countdown with "Nice to meet you, Aiko!" or "Welcome back, Aiko!". A tap, a click or Enter skips it, and reduced motion removes it. If the server cannot be reached, the banner's **Retry** repeats the sign-in and carries on to the countdown |

### Home (`#/home`)

| Element | Notes |
| --- | --- |
| Header | Logo, avatar and name, the sun/moon theme switch and a logout button. The icon buttons have a tooltip (hover and keyboard focus) and an `aria-label` |
| Hero | A greeting ("Welcome, Aiko!" the first time, "Welcome back, Aiko!" after) and the **Play** button. Until the first game is finished the tiles and charts are replaced by a card: "Your story starts with one guess" |
| Six stat tiles | Points, games, wins, win rate, current streak, best streak. Numbers count up when the screen appears |
| Points chart | Bars for the last 15 games. Wins are solid with a tick, losses hatched with a cross. Hover or tap shows a tooltip |
| Win/loss ring | An animated ring with the win rate in the middle, plus tooltips. The wins are a solid arc and the losses a hatched one, the same two looks as in the legend and the points chart |
| Recent games | Five per page, with **Newer** and **Older**. Each row shows result, secret, attempts, hints, points and time |
| Screen readers | The two charts are hidden from them. Each has a one-sentence summary and a data table instead |

### Play (`#/play`)

| Element | Notes |
| --- | --- |
| Top row | **Home** (asks first when the round has a guess), five heart icons with "N lives left", the round-log button and the lightbulb hint button with a badge for the hints still unused |
| Range | A bar with the guesses marked on it, and text such as "Between 11 and 30". When one number is left it says "It must be 14!" and that tile pulses |
| Reaction card | The answer to the last guess, with an arrow and a variety of wordings. A wrong guess within three gets a "warm" chip beside the headline: "Warm: within 3!", or just "Warm" on a phone, where there is no room for the rest (the spoken announcement always says "You are within 3 of the number."). A missed clue gets its own card (see Wording). On a phone the card is never shorter than 88px, the height of its longest wording, so the board stays where it is from one guess to the next |
| Board | Tiles 1 to 30. Six columns by five rows on screens 560px wide or more, five by six on phones. Tapping a tile selects it, and tapping it again or pressing **Guess** sends it. Tiles the clues ruled out are faded and struck through but still work. Guessed tiles carry a ↑ or ↓ marker. A suggested tile has an amber outline. After a lost round the tile for the number is dashed green with a ★ ("14, the number it was"). In the light theme every tile has a thin lavender edge, so the tiles stand out from the page |
| Display | "Your guess" and the selected number, which is also what typing shows. The "Try 20" chip of a suggestion sits at the right end of the same strip, so it adds no height |
| Hint sheet | A popover growing out of the lightbulb on wide screens, a bottom sheet on phones. Three cards flip to show their answer, and **Suggest next guess** sits below them. A suggestion closes the sheet and leaves a "Try 20" chip beside "Your guess", with an amber outline on that tile. The sheet is modal, so the page banner is out of reach behind it; if a request fails while it is open, the message and a **Retry** button appear inside the sheet (`role="alert"`) |
| Result | Replaces the clue area. A win shows the number, a short confetti burst (about 1.5 s), the points counting up with each line of the breakdown, and the streak. A loss reveals the number gently, says "This is what you'd have needed" and the range the clues had left. Both end with **Play again** and **Back to home**. A win on the fifth guess says "Won on the last life" beside the hearts, not "No lives left" |
| Dialogs | Native `<dialog>` elements: the leave-round question and the round log (the event log, paged eight to a page) |
| Banner | A floating bar under the header when the server cannot be reached. It has **Retry** and a close button, and leaves the round untouched |

Keyboard on the Play screen: digits build the number (31 and over, or a third digit, start again from the key pressed), Backspace deletes, Escape clears, Enter sends. With a tile focused, the arrow keys, Home and End move between tiles, and Enter or Space selects (or sends, for the selected tile). Typing a digit takes the focus off whichever button had it (a tile, the lightbulb, the round log), so that Enter sends the typed number instead of pressing that button. Where focus goes afterwards: after **Guess** was pressed from the keyboard it moves to the guessed tile (or back to **Guess** when the request failed), because a disabled button cannot keep it; after **Play again** it moves to the Play heading, as after any change of screen.

## Layout

| Width | Layout |
| --- | --- |
| 320 to 359px | Narrowest phones. Card padding tightens so five avatars still fit a row at 44px or more |
| to 559px | **Phone layout**: header 52px high, five-column board, single column, stat tiles in two columns, the **Guess** button stuck to the bottom edge within thumb reach. On a phone 740px high or more (checked at 360 × 740 and 390 × 844) the whole Play screen fits without scrolling in every state (a suggestion showing, the "Warm" chip, the longest answer) and the board does not move between guesses. Shorter phones, such as 375 × 667, scroll |
| 560px and up | Six-column board (largest 520px wide), three stat tiles per row, result buttons side by side |
| 760px and up | Home charts side by side (points two thirds, ring one third) |
| 900px and up | Play screen in two columns (range, reaction and display on the left, the board on the right, 980px wide at most). Six stat tiles in a row. The result panel takes the clue column |
| 900px and up, 860px high or less | Laptop screens: the result panel is compacted (smaller title, number and score rows) so both buttons stay on screen without scrolling |
| 800px high or less | Welcome: a tighter card (smaller title, gaps and avatars) so the whole form fits above the fold on a 1366 × 768 or 1280 × 720 laptop |
| 480px high or less, landscape | A short landscape phone gets a compact variant |

The page is at most 1120px wide and centred. The header is 60px high (52px on phones). Every button, link, field and tile is at least 44 by 44 pixels (`--touch`); the bars and arcs of the charts are smaller, but they are only a hover and tap extra (see Accessibility). `body` has `overflow-x: hidden` as a safety net only; the layout check measures every element's edges, so a real overflow cannot hide behind it. Windows high-contrast mode (`forced-colors`) gets system colours with visible outlines.

## Palette

The brief's colours are the base tokens. Both themes are CSS custom properties on `:root`, with `[data-theme='dark']` or `[data-theme='light']` set on `<html>`.

| Token | Dark | Light | Used for |
| --- | --- | --- | --- |
| `--bg` | `#0E1124` | `#F6F5FF` | Page |
| `--surface` | `#171B36` | `#FFFFFF` | Cards |
| `--raised` | `#20264A` | `#EFECFF` | Tiles, raised panels |
| `--primary` | `#7C5CFF` | `#5B3FE0` | Violet accents, active tiles, focus-adjacent controls |
| `--accent` | `#FFB547` | `#E08A00` | Amber button fill and decoration |
| `--success` | `#34D399` | `#0E9F6E` | Wins |
| `--error` | `#FF6B6B` | `#D64545` | Losses, errors |
| `--text` | `#EEF0FF` | `#17192E` | Body text |
| `--muted` | `#A3A8C9` | `#5A5F7A` | Secondary text |

Derived tokens exist because a base colour fails WCAG AA for one particular use:

| Token | Dark | Light | Why it exists |
| --- | --- | --- | --- |
| `--primary-fill` (and `-hover`, `-press`) | `#6E50F5` | `#5B3FE0` | White text on `#7C5CFF` is 4.35:1, under 4.5:1. The filled button is slightly darker in the dark theme |
| `--primary-text` | `#B3A6FF` | `#5B3FE0` | Violet text and links, which `#7C5CFF` cannot be on the dark page at text size |
| `--accent-text` | `#FFB547` | `#8F5200` | Amber text. `#E08A00` is too light as text on a light background |
| `--accent-edge` | `#FFB547` | `#A85F00` | A 2px edge on amber controls. The light amber fill is 2.5:1 against the page, under the 3:1 needed to see a control's boundary |
| `--danger-fill`, `--on-danger` | `#FF6B6B`, `#17192E` | `#C53030`, `#FFFFFF` | The red **Leave round** button. Dark text on `#D64545` was about 4:1 |
| `--success-text`, `--error-text` | as base | `#0A7A54`, `#B83232` | Text versions of the success and error colours |
| `--cool`, `--warm` | `#6BB5FF`, `#FF9A6B` | `#1F6FD6`, `#C2410C` | "Too low" (blue, moving up) and "too high" (orange, moving down). Always paired with an arrow |
| `--cool-text`, `--warm-text` | as base | `#1A62BD`, `#B03A0A` | The same two as text on a light card, darker so that they reach 4.5:1 |
| `--heart` | `#FF5D73` | `#E0334D` | Lives |
| `--focus` | `#FFD58A` | `#5B3FE0` | The 3px focus ring |

Without JavaScript the head script cannot set the theme, so a `prefers-color-scheme: light` rule in the stylesheet applies the main light tokens.

## Contrast

`npm run check:contrast` (`scripts/contrast-check.mjs`) does two things, with the WCAG 2.x formula: text needs 4.5:1 and the boundary of a control or a graphic needs 3:1.

1. **Token pairs.** A table of the pairs the stylesheet uses, 48 per theme.
2. **Painted text.** A browser run that opens the screens and states in both themes and measures every visible piece of text against its actual background.

The command exits with 1 if anything fails. The first table below is the dark theme, the second the light theme.

#### Dark theme

| Pair | Used for | Ratio | Needs | Result |
| --- | --- | --- | --- | --- |
| `text` #eef0ff on `bg` #0e1124 | body text on the page | 16.49:1 | 4.5:1 | Pass |
| `text` #eef0ff on `surface` #171b36 | body text on cards | 14.88:1 | 4.5:1 | Pass |
| `text` #eef0ff on `raised` #20264a | body text on raised areas | 12.90:1 | 4.5:1 | Pass |
| `muted` #a3a8c9 on `bg` #0e1124 | secondary text on the page | 8.01:1 | 4.5:1 | Pass |
| `muted` #a3a8c9 on `surface` #171b36 | secondary text on cards | 7.22:1 | 4.5:1 | Pass |
| `muted` #a3a8c9 on `raised` #20264a | secondary text on raised areas | 6.26:1 | 4.5:1 | Pass |
| `primary-text` #b3a6ff on `bg` #0e1124 | violet text and links on the page | 8.73:1 | 4.5:1 | Pass |
| `primary-text` #b3a6ff on `surface` #171b36 | violet text and links on cards | 7.87:1 | 4.5:1 | Pass |
| `primary-text` #b3a6ff on `raised` #20264a | violet text on raised areas | 6.83:1 | 4.5:1 | Pass |
| `on-primary` #ffffff on `primary-fill` #6e50f5 | white text on a primary button | 5.09:1 | 4.5:1 | Pass |
| `on-primary` #ffffff on `primary-fill-hover` #6243ea | white text on a hovered primary button | 5.98:1 | 4.5:1 | Pass |
| `on-primary` #ffffff on `primary-fill-press` #5538d6 | white text on a pressed primary button | 7.18:1 | 4.5:1 | Pass |
| `on-accent` #0e1124 on `accent` #ffb547 | dark text on the amber button | 10.63:1 | 4.5:1 | Pass |
| `on-accent` #0e1124 on `accent-hover` #ffc46b | dark text on the hovered amber button | 11.88:1 | 4.5:1 | Pass |
| `on-accent` #0e1124 on `accent-press` #f5a22b | dark text on the pressed amber button | 8.97:1 | 4.5:1 | Pass |
| `on-danger` #17192e on `danger-fill` #ff6b6b | text on the red "Leave round" button | 6.23:1 | 4.5:1 | Pass |
| `accent-text` #ffb547 on `bg` #0e1124 | amber text on the page | 10.63:1 | 4.5:1 | Pass |
| `accent-text` #ffb547 on `surface` #171b36 | amber text on cards | 9.59:1 | 4.5:1 | Pass |
| `accent-text` #ffb547 on `raised` #20264a | amber text on raised areas | 8.31:1 | 4.5:1 | Pass |
| `success-text` #34d399 on `surface` #171b36 | success text on cards | 8.76:1 | 4.5:1 | Pass |
| `success-text` #34d399 on `raised` #20264a | success text on raised areas | 7.60:1 | 4.5:1 | Pass |
| `error-text` #ff6b6b on `surface` #171b36 | error text on cards | 6.07:1 | 4.5:1 | Pass |
| `error-text` #ff6b6b on `raised` #20264a | error text on raised areas | 5.26:1 | 4.5:1 | Pass |
| `warning-text` #ffb547 on `surface` #171b36 | warning text on cards | 9.59:1 | 4.5:1 | Pass |
| `warning-text` #ffb547 on `raised` #20264a | warning text on raised areas | 8.31:1 | 4.5:1 | Pass |
| `cool-text` #6bb5ff on `surface` #171b36 | "too low" text on cards | 7.76:1 | 4.5:1 | Pass |
| `cool-text` #6bb5ff on `raised` #20264a | "too low" text on raised areas | 6.73:1 | 4.5:1 | Pass |
| `warm-text` #ff9a6b on `surface` #171b36 | "too high" text on cards | 8.09:1 | 4.5:1 | Pass |
| `warm-text` #ff9a6b on `raised` #20264a | "too high" text on raised areas | 7.02:1 | 4.5:1 | Pass |
| `bg` #0e1124 on `text` #eef0ff | tooltip text (page colour on text colour) | 16.49:1 | 4.5:1 | Pass |
| `border-strong` #6a72a8 on `bg` #0e1124 | input and button outlines on the page | 4.08:1 | 3:1 | Pass |
| `border-strong` #6a72a8 on `surface` #171b36 | input and button outlines on cards | 3.68:1 | 3:1 | Pass |
| `border-strong` #6a72a8 on `raised` #20264a | outlines on raised areas | 3.19:1 | 3:1 | Pass |
| `primary` #7c5cff on `bg` #0e1124 | violet controls on the page | 4.30:1 | 3:1 | Pass |
| `primary` #7c5cff on `surface` #171b36 | violet controls on cards | 3.88:1 | 3:1 | Pass |
| `primary-fill` #6e50f5 on `bg` #0e1124 | primary button against the page | 3.67:1 | 3:1 | Pass |
| `accent-edge` #ffb547 on `bg` #0e1124 | amber button edge against the page | 10.63:1 | 3:1 | Pass |
| `accent-edge` #ffb547 on `surface` #171b36 | amber control edges on cards | 9.59:1 | 3:1 | Pass |
| `accent-edge` #ffb547 on `raised` #20264a | amber control edges on raised areas | 8.31:1 | 3:1 | Pass |
| `danger-fill` #ff6b6b on `surface` #171b36 | red button against cards | 6.07:1 | 3:1 | Pass |
| `success` #34d399 on `surface` #171b36 | win bars and ring on cards | 8.76:1 | 3:1 | Pass |
| `error` #ff6b6b on `surface` #171b36 | loss bars and ring on cards | 6.07:1 | 3:1 | Pass |
| `cool` #6bb5ff on `surface` #171b36 | "too low" marks on cards | 7.76:1 | 3:1 | Pass |
| `warm` #ff9a6b on `surface` #171b36 | "too high" marks on cards | 8.09:1 | 3:1 | Pass |
| `heart` #ff5d73 on `surface` #171b36 | hearts on cards | 5.67:1 | 3:1 | Pass |
| `heart` #ff5d73 on `bg` #0e1124 | hearts on the page | 6.28:1 | 3:1 | Pass |
| `focus` #ffd58a on `bg` #0e1124 | focus ring on the page | 13.46:1 | 3:1 | Pass |
| `focus` #ffd58a on `surface` #171b36 | focus ring on cards | 12.14:1 | 3:1 | Pass |

#### Light theme

| Pair | Used for | Ratio | Needs | Result |
| --- | --- | --- | --- | --- |
| `text` #17192e on `bg` #f6f5ff | body text on the page | 15.99:1 | 4.5:1 | Pass |
| `text` #17192e on `surface` #ffffff | body text on cards | 17.28:1 | 4.5:1 | Pass |
| `text` #17192e on `raised` #efecff | body text on raised areas | 14.91:1 | 4.5:1 | Pass |
| `muted` #5a5f7a on `bg` #f6f5ff | secondary text on the page | 5.79:1 | 4.5:1 | Pass |
| `muted` #5a5f7a on `surface` #ffffff | secondary text on cards | 6.26:1 | 4.5:1 | Pass |
| `muted` #5a5f7a on `raised` #efecff | secondary text on raised areas | 5.40:1 | 4.5:1 | Pass |
| `primary-text` #5b3fe0 on `bg` #f6f5ff | violet text and links on the page | 6.01:1 | 4.5:1 | Pass |
| `primary-text` #5b3fe0 on `surface` #ffffff | violet text and links on cards | 6.50:1 | 4.5:1 | Pass |
| `primary-text` #5b3fe0 on `raised` #efecff | violet text on raised areas | 5.60:1 | 4.5:1 | Pass |
| `on-primary` #ffffff on `primary-fill` #5b3fe0 | white text on a primary button | 6.50:1 | 4.5:1 | Pass |
| `on-primary` #ffffff on `primary-fill-hover` #4c31cc | white text on a hovered primary button | 8.02:1 | 4.5:1 | Pass |
| `on-primary` #ffffff on `primary-fill-press` #4027b0 | white text on a pressed primary button | 9.84:1 | 4.5:1 | Pass |
| `on-accent` #17192e on `accent` #e08a00 | dark text on the amber button | 6.42:1 | 4.5:1 | Pass |
| `on-accent` #17192e on `accent-hover` #eb9a14 | dark text on the hovered amber button | 7.54:1 | 4.5:1 | Pass |
| `on-accent` #17192e on `accent-press` #c97c00 | dark text on the pressed amber button | 5.24:1 | 4.5:1 | Pass |
| `on-danger` #ffffff on `danger-fill` #c53030 | text on the red "Leave round" button | 5.47:1 | 4.5:1 | Pass |
| `accent-text` #8f5200 on `bg` #f6f5ff | amber text on the page | 5.76:1 | 4.5:1 | Pass |
| `accent-text` #8f5200 on `surface` #ffffff | amber text on cards | 6.22:1 | 4.5:1 | Pass |
| `accent-text` #8f5200 on `raised` #efecff | amber text on raised areas | 5.37:1 | 4.5:1 | Pass |
| `success-text` #0a7a54 on `surface` #ffffff | success text on cards | 5.35:1 | 4.5:1 | Pass |
| `success-text` #0a7a54 on `raised` #efecff | success text on raised areas | 4.61:1 | 4.5:1 | Pass |
| `error-text` #b83232 on `surface` #ffffff | error text on cards | 5.93:1 | 4.5:1 | Pass |
| `error-text` #b83232 on `raised` #efecff | error text on raised areas | 5.12:1 | 4.5:1 | Pass |
| `warning-text` #8f5200 on `surface` #ffffff | warning text on cards | 6.22:1 | 4.5:1 | Pass |
| `warning-text` #8f5200 on `raised` #efecff | warning text on raised areas | 5.37:1 | 4.5:1 | Pass |
| `cool-text` #1a62bd on `surface` #ffffff | "too low" text on cards | 5.96:1 | 4.5:1 | Pass |
| `cool-text` #1a62bd on `raised` #efecff | "too low" text on raised areas | 5.14:1 | 4.5:1 | Pass |
| `warm-text` #b03a0a on `surface` #ffffff | "too high" text on cards | 6.08:1 | 4.5:1 | Pass |
| `warm-text` #b03a0a on `raised` #efecff | "too high" text on raised areas | 5.24:1 | 4.5:1 | Pass |
| `bg` #f6f5ff on `text` #17192e | tooltip text (page colour on text colour) | 15.99:1 | 4.5:1 | Pass |
| `border-strong` #7b7fa0 on `bg` #f6f5ff | input and button outlines on the page | 3.61:1 | 3:1 | Pass |
| `border-strong` #7b7fa0 on `surface` #ffffff | input and button outlines on cards | 3.90:1 | 3:1 | Pass |
| `border-strong` #7b7fa0 on `raised` #efecff | outlines on raised areas | 3.36:1 | 3:1 | Pass |
| `primary` #5b3fe0 on `bg` #f6f5ff | violet controls on the page | 6.01:1 | 3:1 | Pass |
| `primary` #5b3fe0 on `surface` #ffffff | violet controls on cards | 6.50:1 | 3:1 | Pass |
| `primary-fill` #5b3fe0 on `bg` #f6f5ff | primary button against the page | 6.01:1 | 3:1 | Pass |
| `accent-edge` #a85f00 on `bg` #f6f5ff | amber button edge against the page | 4.52:1 | 3:1 | Pass |
| `accent-edge` #a85f00 on `surface` #ffffff | amber control edges on cards | 4.88:1 | 3:1 | Pass |
| `accent-edge` #a85f00 on `raised` #efecff | amber control edges on raised areas | 4.21:1 | 3:1 | Pass |
| `danger-fill` #c53030 on `surface` #ffffff | red button against cards | 5.47:1 | 3:1 | Pass |
| `success` #0e9f6e on `surface` #ffffff | win bars and ring on cards | 3.39:1 | 3:1 | Pass |
| `error` #d64545 on `surface` #ffffff | loss bars and ring on cards | 4.38:1 | 3:1 | Pass |
| `cool` #1f6fd6 on `surface` #ffffff | "too low" marks on cards | 4.88:1 | 3:1 | Pass |
| `warm` #c2410c on `surface` #ffffff | "too high" marks on cards | 5.18:1 | 3:1 | Pass |
| `heart` #e0334d on `surface` #ffffff | hearts on cards | 4.42:1 | 3:1 | Pass |
| `heart` #e0334d on `bg` #f6f5ff | hearts on the page | 4.09:1 | 3:1 | Pass |
| `focus` #5b3fe0 on `bg` #f6f5ff | focus ring on the page | 6.01:1 | 3:1 | Pass |
| `focus` #5b3fe0 on `surface` #ffffff | focus ring on cards | 6.50:1 | 3:1 | Pass |

Lowest text ratio: 5.09:1 in the dark theme (white on the primary button) and 4.61:1 in the light theme (success text on a raised area). Lowest control boundary: 3.19:1 (dark) and 3.36:1 (light).

Painted text, final run: 1,203 pieces of text in each theme, in 32 states (16 screens and states, each at 390 × 844 and at 1366 × 768), none below its limit. Disabled controls are exempt, as WCAG allows. The output is in [logs/contrast-check.txt](logs/contrast-check.txt).

## Typography and shape

The font is the system stack `ui-rounded, 'SF Pro Rounded', system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif`, with a monospace stack for numbers that need fixed width. Nothing is downloaded, so the page works offline and under the same-origin CSP. Body text is 1rem with a 1.5 line height; headings use a 1.15 line height and slightly tight letter-spacing. Sizes for the title, the secret number and the score use `clamp()` so they scale between 320 and 1920px.

Spacing follows a 4/8px scale (`--s-1` to `--s-12`). Corner radii are 10px (small), 16px (medium), 20px (large) and a pill. Cards carry a soft shadow in three levels (`--shadow-1` to `--shadow-3`) and, in the dark theme, a faint top sheen.

## Motion

| Where | What | Under reduced motion |
| --- | --- | --- |
| Welcome backdrop | Drifting digits and bokeh on a canvas; pauses when the tab is hidden | A still picture |
| Countdown | 3-2-1-GO with a pop on each step | Skipped; the player goes straight to Home |
| Stat tiles, score | Numbers count up (about 0.9 s, ease-out) | The final number appears at once |
| Charts | Bars and ring grow in (800 ms) | Drawn in their final state |
| Tiles | A small lift when selected; a pop when guessed | No movement |
| Reaction card | Slides up for "too low", down for "too high", shakes for a mistake | No movement |
| Hint cards | Flip over | The answer face replaces the question face |
| Hint sheet, dialogs | Grow in and out | Open and close at once |
| Win | Confetti burst on a canvas (about 1.5 s) and a result pop | No confetti |
| Suggested and only-choice tiles | A soft pulse | A fixed outline |

The stylesheet's `prefers-reduced-motion` rule cuts every animation and transition to 0.01 ms, and the scripts check `prefersReducedMotion()` before animating. The only thing allowed to keep turning is the loading spinner, since it signals that work is going on. Browser tests check the reduced-motion paths.

## Wording

| Moment | Example text |
| --- | --- |
| Start | "Pick a number from 1 to 30" / "You have 5 lives. Tap a tile or type a number." |
| Too low | "Too low!" · "Aim higher!" · "Climb a little!" · "Up we go!", with a line such as "The number is above 12." |
| Too high | "Too high!" · "Come down a bit!" · "Aim lower!" · "Down we go!" |
| Warm | A "warm" chip beside the headline on any wrong guess within three: "Warm: within 3!" ("Warm" on a phone). The spoken version adds "You are within 3 of the number." |
| Missed clue | "Hold on!" · "Wait a moment!" · "Oops, you knew that one!" with "You already learned it's higher than 10 — 3 can't be it. That one cost a heart." |
| Repeated guess | "Already tried!" with "You tried 7 already. It was too low. No heart lost." The guess is refused and no life is spent |
| One number left | "It must be 14!" |
| Win | "You got it!" · "Nailed it!" · "That's the one!" · "Brilliant!" with the points and breakdown |
| Loss | A gentle reveal, then "This is what you'd have needed: 14. Your clues had narrowed it down to between 11 and 15." |
| Streak | "Streak: 3 wins in a row" after a win, "Streak reset. Next win starts a new one." after a loss |
| Leaving a round | "Leave this round?" / "Your current round won't be saved." with **Leave round** and **Keep playing** |
| Server unreachable | "Could not reach the game server… Your round is safe on screen." with **Retry** |
| Empty history | "Your story starts with one guess" |

A wording is chosen at random from several, never the same one twice in a row. Tests check roles, states and test IDs rather than exact sentences wherever the wording varies.

## Accessibility checklist

| Item | How |
| --- | --- |
| Landmarks | A skip link, a header, one `<main>` that takes focus after a screen change, and live regions outside it |
| Headings | One `<h1>` per screen. After navigating, focus moves to the screen's heading (the title on Welcome, the greeting on Home, the heading on Play) so a screen reader announces the change. The field is not focused on Welcome, because on a phone that would open the keyboard before the player is ready |
| Labels | Every field has a `<label>`. Error and help text is linked with `aria-describedby`; an invalid field has `aria-invalid` |
| Keyboard | Everything works without a mouse. The board is one tab stop (roving tab index) with arrow keys, Home and End. Digits, Backspace, Escape and Enter work from anywhere on the Play screen that is not a text field |
| Focus | A 3px ring with a 2px gap on everything focusable, and visible in both themes. Dialogs trap focus and give it back to what opened them. When the control that had focus goes away or is switched off (Guess after sending, **Play again** after the new round starts, the banner's **Retry** and **Dismiss**, a paging button on its last page), focus is moved on, never left on the page itself. Alt, Ctrl, Shift and Meta with the arrow keys are left to the browser, so Alt+Left is still Back |
| Live regions | A polite one announces a selection ("14 selected. Press Guess to confirm."), each answer with the lives left, hints, suggestions and theme changes (the hint sheet also has its own status line, because the page behind a modal dialog is inert and its announcements may not be spoken; this was checked in the page, not with a real screen reader). An assertive one announces the end of a round ("You won! The number was 14. 100 points.") |
| Tiles | Each tile is a button whose accessible name says its state, for example "12, guessed, too low, the number is higher", "7, ruled out by your clues" or "14, the only number left, selected" |
| Charts | Hidden from assistive technology. A one-sentence summary and a data table carry the same information. The summary reads "Points for your last 15 games, oldest first: 12 won and 3 lost. Best game: 160 points." (for one game: "Your only game was a win, worth 160 points."), and the ring says, for example, "2 wins and 1 loss: a 67% win rate." |
| Tooltips | On the icon buttons they appear on hover and on keyboard focus, and the button also has an `aria-label`. On the chart bars and arcs they appear on a mouse hover or a tap only: the marks are not focusable, because the charts are hidden from assistive technology and the summary sentence and the data table carry the same numbers |
| Not colour alone | Arrows, ticks, crosses, hatching, strike-through and words accompany colour |
| Touch | 44 by 44 pixels or more for every button, link, field and tile, checked at seven sizes. The chart marks are the one exception (see Tooltips) |
| Motion | Reduced motion is honoured throughout (see Motion) |
| Narrow screens | The page reflows to a single column, and the layout check finds no horizontal scrolling at 320px |
| Forced colours | System colours and visible outlines |

## Front-end structure

`public/index.html` holds only the empty shell: the skip link, header and banner slots, `<main>` with a loading message, the two live regions and the two scripts (the theme script in `<head>` and `main.js`). Screens and components are built by the client. The modules are listed in [architecture.md](architecture.md#browser-srcclient). `public/styles.css` is one file, in eight numbered sections: tokens, base, shell, controls, welcome, home, play, motion.

## Deviations from the brief

1. **Primary buttons use `--primary-fill`.** In the dark theme the fill is `#6E50F5`, not `#7C5CFF`, because white text on `#7C5CFF` measures 4.35:1. `#7C5CFF` is still the brand colour for the ring, active tiles and decoration.
2. **Light amber needs an edge.** `#E08A00` is only 2.5:1 against the light page, so amber controls get a 2px `#A85F00` border, and amber text uses `#8F5200`.
3. **The red button is darker in the light theme** (`#C53030` with white text) so its label reaches 4.5:1.
4. **Lives are called lives.** The brief's "attempts" appear in the code, the API and the history table; the Play screen says "lives".
5. **"Starter" avatar.** The neutral default is labelled "Starter" because the other eight are named after what they show.
6. **Countdown skipping.** Reduced motion removes the countdown altogether, which is stricter than a skip button, and Enter or a tap skips it otherwise.
7. **The .NET backend lacks the new rules.** The page is written to work against it but would show no missed-clue markers (trying it in a browser through .NET is **Yet to Finish**); see [dotnet.md](dotnet.md#what-the-net-backend-does-not-have).

## Checks and screenshots

| Command | What it checks |
| --- | --- |
| `npm run check:contrast` | The token pairs and every painted piece of text in both themes (see Contrast) |
| `npm run check:layout` | Seven sizes (320 × 568 up to 1920 × 1080), both themes, sixteen states (224 checks): no sideways scroll, nothing past an edge, every control 44px or more, the phone Play screen inside the viewport, result buttons on screen on laptops |
| `npm run check:runtime` | The container file layout without Docker, and a server stopped mid-round |
| `npm run screenshots` | A matrix of screenshots into `docs/screenshots/matrix`: every screen and state at 360 × 740, 390 × 844, 768 × 1024, 1366 × 768 and 1920 × 1080 in both themes. `--reduced-motion` renders the reduced-motion version |
| `node scripts/capture-evidence.mjs` | The numbered evidence screenshots in `docs/screenshots` |
