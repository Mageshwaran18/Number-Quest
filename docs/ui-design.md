# UI design: Sumi Ink theme

The page was restyled on 2026-12-11 following the "Number Quest UI/UX Redesign" brief. The look is calm Japanese minimalism: paper background, ink text, plenty of space and one red accent. Game rules, hints, the API, the SQLite history and the TypeScript game logic were not changed. The redesign was a restyle and restructure of the existing page, not a rewrite. No framework was added, and the client is still plain TypeScript and CSS.

Later the same day the page was rearranged into three fixed panels with no scrolling, following the user's hand-drawn layout and the "Number Quest Layout Redesign" brief. The **Layout** section below describes the current arrangement.

## Principles

- **Ma (space):** one main card with generous padding. The guess input and **Submit Guess** sit in the middle and are the largest controls.
- **Shibui (quiet):** ink on paper, thin sand borders and soft shadows. No gradients, neon or decorative symbols.
- **Wabi-sabi (natural):** warm off-white and stone tones instead of pure grey. Small, plain marks: a ✓ in a circle for a win and a dash for a loss.

## Palette

| Role | Colour | Used for |
| --- | --- | --- |
| Paper White | `#F5F3EE` | Page background, stat tiles, used hint cards |
| Ink Black | `#252B2D` | Headings, body text, primary buttons, remaining-attempt dots |
| Stone Grey | `#9B9C98` | Used-attempt dots, input borders, list markers. **Not used for text** (see below) |
| Vermilion Red | `#B44C46` | Focus ring, invalid-input border, hint-result accent, next-player prompt bar |
| Sand Beige | `#D8D1C5` | Card and table borders, dividers |
| Pure White | `#FFFFFF` | Cards and inputs |

Shades derived from the palette, added so that text stays readable:

| Token | Colour | Why |
| --- | --- | --- |
| `--ink-soft` | `#5E615E` | Secondary text. Stone Grey is only 2.76:1 on white and 2.49:1 on paper, below the 4.5:1 that WCAG AA requires for text |
| `--vermilion-dark` / `--vermilion-tint` | `#9A3D38` / `#FAF1EF` | Error text and backgrounds (validation notice, banner, loss feedback) |
| `--moss` / `--moss-dark` / `--moss-tint` | `#3D6B4F` / `#2F5A40` / `#EEF3EE` | Success: win feedback, correct-guess badge, win mark, "✓ Win" in history. The brief asks for an accessible success colour; a muted green fits the palette |
| `--sand-soft` | `#EBE6DD` | Disabled input fill, quiet dividers |

### Contrast (WCAG 2.x), measured

Calculated with the WCAG relative-luminance formula; the output is in `test-results/logs/contrast.txt`.

| Pair | Ratio | Needed |
| --- | --- | --- |
| Ink on paper / on white | 12.95 / 14.36 | 4.5 |
| White on ink (primary button) | 14.36 | 4.5 |
| Secondary text `#5E615E` on white / on paper | 6.27 / 5.66 | 4.5 |
| Vermilion on white / on paper | 5.17 / 4.66 | 4.5 (text), 3 (focus ring) |
| Vermilion-dark on vermilion tint | 6.10 | 4.5 |
| Moss on white | 6.15 | 4.5 |
| Moss-dark on moss tint | 7.03 | 4.5 |
| Ink on sand | 9.47 | 4.5 |
| Remaining dot (ink) vs used dot (stone) | 5.20 | 3 (non-text) |
| Stone on white / on paper | 2.76 / 2.49 | fails for text, so Stone Grey is not used for text |

The attempt dots are decorative (`aria-hidden`). The number of attempts left is always written out as text.

## Typography and shape

- Font stack: `Inter, "Segoe UI", Arial, sans-serif`. Inter is used where it is installed. It is **not** downloaded: the page's Content Security Policy allows only same-origin files, and the game is meant to work offline. On Windows without Inter, Segoe UI is used.
- Sizes: main heading 30px (28px on phones), section headings 22px, body and buttons 16px, secondary text 14px.
- Cards have a 14px radius, buttons and inputs 10px. Shadows are soft. Cards are not nested: guess badges, stat tiles and result details are tinted blocks, not cards inside cards.
- Main controls are at least 44px tall; a browser test checks this.

## Layout

The user's drawing is the source of truth. The page is exactly one viewport tall: the header on top, then three panels.

```text
+---------------------------------------------------------------+
| Number Quest            [Playing as NAME] [Game History] [New Game] |  header (unchanged)
+------------------------------+--------------------------------+
| 1  Play                      | 2  Hints                       |
|   Guess the Hidden Number    |   [Even or odd][Prime][Divis.] |
|   range | attempts+dots | hints  |   name, state, description,    |
|   feedback                   |   result (space reserved),     |
|   [ 16 ] [Submit Guess]      |   Use Hint                     |
|   notice                     +--------------------------------+
|   (result replaces the form) | 3  My Game History  ‹ 1–3 of 8 › |
|   Your guesses: badges       |   played | wins | losses | rate |
|                   Event log  |   recent games (one page)      |
+------------------------------+--------------------------------+
```

- **Grid:** two columns (play slightly wider, about 51%). On the right, hints sit above history at about 60/40, as drawn, on screens at least 820px tall and 1000px wide. On shorter or narrower screens, the hints row takes only the height its cards need, and history gets the rest.
- **Section 1 (Play):** the welcome text and name form before a round, then the round. When the round ends, the result (title, number, attempts used, hints used, **Play Again**) takes the place of the guess form and the feedback line. The form is disabled by then, and the feedback line said the same thing as the result heading. The panel therefore never grows. The guess input and **Submit Guess** sit side by side.
- **Section 2 (Hints):** three cards side by side when the panel is at least 34rem wide; otherwise one compact row per hint (a container query, so it depends on the panel's width, not the window's). Two lines are always reserved for the hint result, so revealing a result never changes the panel's height. Before a round starts, the cards show "Start a game to use". The **Suggest Next Guess** button sits in the title row of this panel. A suggestion appears as one bold line in place of the helper sentence under the title ("Suggested guess: 15"), and it is replaced again by that sentence after the next guess. Because it takes the sentence's place, showing a suggestion never makes the panel taller. A first version with its own row made the 768 × 1024 layout scroll, which the layout check caught.
- **Section 3 (History):** totals and win rate in compact tiles, then the most recent games, **one page at a time**. The number of games per page is not fixed. After each render the client measures whether the panel overflows and drops rows until it fits (1 to 10 per page), so it adapts to any window size, zoom level and row wrapping. **Newer** and **Older** move between pages, with a "1–3 of 8" status. On panels narrower than 48rem, each game is a two-line labelled block instead of a six-column table. Before a name is known, a short placeholder explains what will appear.
- **Event log:** opened by the **Event log** button in section 1, in a modal `<dialog>` showing 8 events per page (it opens on the latest page). It takes no layout space and closes with **Close** or Escape.
- **Error banner:** floats at the bottom of the screen (`position: fixed`), so a connection error never pushes the panels off screen.
- **No hidden overflow.** Nothing uses `overflow: hidden` to make content fit, and the body can still scroll as a last resort if a window is smaller than anything listed below. The automated checks fail if that ever happens at a tested size.

### Small screens (700px wide or less)

All three panels at a readable size do not fit on a phone, so, as the brief allows, the page uses a compact tab layout: a **Play / Hints / History** tab bar below the header, and one panel at a time filling the rest of the screen. The tabs follow the ARIA tabs pattern (`role="tab"`, `aria-selected`, arrow keys, Home and End), and the panels get `role="tabpanel"` only while tabs are shown. **Start Game** opens Play, **View my history** opens History, and the header's **Game History** link switches to the History tab. The header keeps its elements and order. It uses two rows on a phone, and the "Playing as" prefix is visually hidden but still read out, so the name fits.

### Checked sizes

| Size | Arrangement | Result |
| --- | --- | --- |
| 1920 × 1080 | Three panels; larger numbers in the play area | No scrolling in any state |
| 1366 × 768 | Three panels; tighter spacing (height ≤ 820px) | No scrolling in any state |
| 1280 × 720 | Three panels; tighter spacing | No scrolling in any state |
| 768 × 1024 | Three panels; hint rows and two-line history entries | No scrolling in any state |
| 390 × 844 | Tabs | No scrolling on any tab, in any state |

"Any state" means: welcome; a round with four guesses, all three hints used and a rejected guess showing its notice; the same round with a suggestion showing, and with the "Suggestions are not available right now." message showing; a win with eight games stored; history page 2; a loss; and the event log open. See `docs/testing.md` for the commands and results.

## Wording

| Moment | Text |
| --- | --- |
| Too low | ↑ Too Low: Try a higher number. |
| Too high | ↓ Too High: Try a lower number. |
| Win (feedback) | ✓ Correct: Congratulations! You found the number. |
| Loss (feedback) | ✗ Game Over: The number was 14. |
| Invalid input | Invalid input: *reason from the server*. No attempt was used. |
| Win card | Congratulations! You Won! · The number was 14. You found it in 3 guesses. · Attempts used 3 of 5 · Hints used 1 |
| Lose card | Game Over · The number was 14. Have another go? · Attempts used 5 of 5 |

Every message pairs colour with an arrow, mark or word, so nothing depends on colour alone. The invalid-input reason still comes from the server (for example "Choose a number from 1 to 30."), so it always matches the rule that was actually checked.

## Behaviour added by the redesign

- **Header New Game:** the same fresh start as **Play Again**. The page reloads and asks for the next player's name. If the current round has at least one guess, the browser first asks: "Start a new game? This round is not finished, so it will not be saved to your history." Cancel keeps the round. Unfinished rounds were never saved to history, so nothing about storage changed.
- **Game History link:** moves focus to the My Game History section, or switches to the History tab on a phone. It is shown only once that section has content.
- **Hint buttons:** every card shows **Use Hint**. The accessible name is "Use Hint: Even or odd", which starts with the visible words, so screen-reader and voice-control users can tell the buttons apart.

## Motion

Transitions and entry animations last 180–220 ms: button hover and press, card entry, feedback fade, guess badges, hint result reveal and the win mark. Under `prefers-reduced-motion: reduce`, all animations and transitions are cut to about 0 ms; a browser test checks this. Motion never carries information.

## Accessibility checklist

| Item | How |
| --- | --- |
| Labels | Every input has a `<label>`; help and error text is linked with `aria-describedby` |
| Keyboard | Natural tab order; Enter submits the name and the guess; skip link to the game |
| Focus | 3px vermilion outline with a 3px gap on all interactive elements. The result and history sections receive focus by script (so the change is announced) but are not interactive, so they draw no ring |
| Errors | Shown directly under the field, `aria-invalid` set, announced through `role="status"` |
| Screen readers | Feedback, notices and history status are live regions; result and history headings name their regions |
| Contrast | All text ≥ 4.5:1 (table above) |
| Disabled states | Dimmed **and** explained in text ("Used", "Unavailable — round over", "Start a game to use") |
| Tabs (phones) | ARIA tabs pattern with arrow keys; one tab stop for the tab bar |
| Paging | Newer and Older buttons are disabled at the ends; the page status is a live region |
| Event log | Native modal `<dialog>`: focus moves into it and Escape closes it |
| Not colour alone | Arrows, ✓/✗ and words on every outcome |
| History table | Explicit ARIA table roles, because the phone layout restyles rows as blocks, which can drop native table semantics in some browsers |

## Front-end structure

| File | Role |
| --- | --- |
| `public/index.html` | Markup: header, tab bar, the three panels (`#panel-play`, `#panel-hints`, `#panel-history`) and the event-log dialog |
| `public/styles.css` | Theme tokens (`:root`), the viewport grid, container queries for the hint and history panels, height and width breakpoints, motion and reduced-motion rules |
| `src/client/present.ts` | Display text (including the suggestion wording and the check that a suggestion still fits the game): `describeGame` (description from config), `describeView`/`describeAccepted` (feedback), `resultSummary` (title, text, details), `feedbackLabel`, `HISTORY_COLUMNS` |
| `src/client/main.ts` | DOM: hint cards, attempt dots, guess badges, result details, header state (`updateHeader`), `newGame()` confirmation, tabs (`selectTab`, `applyLayoutMode`), history paging (`fitHistoryPage`), event-log dialog paging |

The IDs the client and tests rely on (`#attempts`, `#range`, `#hints-left`, `#feedback`, `#notice`, `#result-text`, `#hint-*-result`, `#my-history-rows` and so on) were kept.

## Deviations from the brief

1. **1–30 and five attempts, not 1–20 and six.** The brief's description, error example and "six attempt indicators" describe the original contract. The user had already changed the game to 1–30 with five attempts (decision D13). The description and the number of dots are therefore generated from the config, and would follow any future change.
2. **"Find the hidden number", not "Find the secret number".** An existing security test checks that the word "secret" never appears in the page while a round is in play, to catch the secret leaking into the DOM. The copy was changed instead of weakening that test.
3. **Hint names stay "Even or odd", "Prime check", "Divisibility".** They come from the server's config, which the API contract and tests share. The brief's "Even or Odd" and "Prime Number" are close; they were not changed, to keep the API untouched.
4. **Inter is not bundled** (see Typography).
5. **Layout brief: five attempts, not "six-attempt limit".** The layout brief lists a six-attempt limit under "do not modify". The game has five attempts at the user's earlier request (D13), and this frontend-only change left it as it was.
6. **Layout brief: the header's width.** The header's elements and order are unchanged. Its content width now matches the wider three-panel layout, so the title lines up with the panels.
7. **Layout brief: the event log is a dialog.** It is not one of the three sections and grows with every action, so it opens on demand rather than taking layout space.

## Screenshots

`node scripts/layout-check.mjs` checks the layout at all five sizes above, in every state, and writes a screenshot of each to `test-results/screenshots/layout/`.

`node scripts/screenshots.mjs` writes desktop (1280 × 900) and Pixel 7 screenshots to `test-results/screenshots/`: `1-welcome`, `2-playing` (with a rejected duplicate guess), `3-won`, `4-next-player` and `5-history` (after a loss, at a 50% win rate). Screenshots from before the Sumi Ink redesign are in `test-results/screenshots/pre-redesign/`, and from before the three-panel layout in `test-results/screenshots/pre-layout/`. The folder is not committed; run the script to regenerate it.
