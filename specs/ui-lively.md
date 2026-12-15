# Spec: Lively UI refresh ("the two of us")

## Goal
Make the app feel personal and alive while staying simple. The app is a shared tab between two people, Elgine and Celine, so the design is built around them. Each person gets their own color, their two cards sit side by side at the top with big rounded numbers, and small motions answer every tap. This supersedes the look in `specs/ui-design.md`. It is a **restyle**: behavior, text, `data-testid` values, tags and element order stay exactly as in `specs/dashboard-ui.md` and `specs/shared-storage.md`, and every existing test keeps passing unchanged.

Design direction was produced with the frontend-design skill. The previous design (warm off-white, near-black text, clay-orange accent, all-caps labels) matched a stock look that skill warns against, so this spec deliberately moves away from it.

## Design plan

**Subject and audience:** two people in a relationship sharing costs, checking on a phone, often in a hurry (at the till, splitting a taxi). The primary job: see at a glance who owes whom, and add an expense in seconds.

**One bold element:** the two person cards. Everything else is quiet and disciplined.

**Color** (light theme):

| name | hex | role |
|---|---|---|
| Paper | `#F6F7FB` | page background (cool, faintly blue white) |
| Surface | `#FFFFFF` | cards, inputs, lists |
| Ink | `#1A1D2E` | main text, primary button fill (deep navy, not black) |
| Muted | `#5B6075` | secondary text |
| Line | `#E2E4EE` | hairlines and borders |
| Elgine | `#3B5BDB` | Elgine's color (cobalt) |
| Celine | `#C2255C` | Celine's color (raspberry) |
| Other | `#5B6075` | anyone else (Bob, Dana), same as Muted |
| Alert | `#B42318` | errors and destructive buttons only |
| Alert tint | `#FDECEC` | error and banner background |

Dark theme: Paper `#12131C`, Surface `#1B1D2A`, Ink `#ECEDF5`, Muted `#A3A7BD`, Line `#2B2E40`, Elgine `#8EA6FF`, Celine `#FF8FB1`, Other `#A3A7BD`, Alert `#FF8A80`, Alert tint `#3A1E22`. Primary button text uses Paper on Ink in both themes.

Green and red are no longer used for "owed to you" and "you owe". Direction is carried by the `+`/`-` sign and the existing Pay/Request headings, and identity by the person colors. Red is kept only for errors and destructive actions.

**Type:**
- Numbers and names: `ui-rounded, "SF Pro Rounded", system-ui, sans-serif` (rounded on iPhone; falls back to the system font elsewhere), weight 700 for balances, 600 for names, always `font-variant-numeric: tabular-nums` for amounts.
- Everything else: `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`, weight 400/500.
- Scale: 13 / 15 / 17 / 22 / 34 px. Body 16px, line-height 1.45. Labels are sentence case (no all-caps, no tracked-out letter-spacing).
- No web fonts and no font files.

**Layout (dashboard, 375px wide):**
```
+-----------------------------------+
| (sync/save banner if any)         |
|                                   |
|  +--------------+ +--------------+|
|  | (E)          | | (C)          ||
|  | Elgine     > | | Celine     > ||
|  |              | |              ||
|  | -$335.00     | | +$421.65     ||
|  +--------------+ +--------------+|
|                                   |
|  [        Add expense          ]  |
|  [Record payment][History][Backup]|
+-----------------------------------+

Expanded (Elgine tapped): her card spans the full width
+-----------------------------------+
| (E) Elgine                     v  |
|     -$335.00                      |
|  Pay            Request           |
|  Celine $470.00 Bob     $63.33    |
|  Bob      $5.00 Celine  $43.34    |
|                 Dana    $33.33    |
+-----------------------------------+
| (C) Celine ...  (next row)        |
```
Content is left-aligned everywhere. The two cards sit in a two-column grid; an expanded card spans both columns.

**Principles:**
1. The people are the interface: color means "whose", never "good/bad".
2. Spend boldness only on the person cards; lists, forms and history stay plain.
3. Motion only answers a tap (expand, press, confirm) and shows what changed. Nothing animates on its own, so background refreshes never cause flicker.
4. Fewer boxes: only person cards are cards. Lists are plain rows on the page with hairlines.

## Interface Contract

### Files
- **Developer-owned:** `src/style.css` (rewrite), `index.html` (`<head>` only: update the two `theme-color` meta values to `#F6F7FB` light and `#12131C` dark), and `src/ui/app.ts` **only** for the attribute additions below.
- **Tester-owned:** `tests/` (new file `tests/ui-lively.test.ts` for the attribute ACs; existing tests unchanged).
- **Test command:** `npm test`. Build: `npm run build`.

### Allowed markup changes (strict, same as `specs/ui-design.md`)
- Add or change `class`, `data-*` (never `data-testid`) and `aria-*` attributes on existing elements.
- Never add, remove, move or re-tag elements; never change text, `data-testid`, `href`, `type`, `id`, `value`, `download`, `target`, `rel` or `enterkeyhint`.
- Decorations (initial circle, chevron, back glyph) are CSS pseudo-elements.

### New attributes (set by `src/ui/app.ts` on every render, in local and sync mode)
- `person-card-<id>`: `data-person="elgine"` for the person whose name is Elgine, `data-person="celine"` for Celine (matched case-insensitively by name, not by id).
- `person-card-<id>`: `data-initial` = the first character of the person's name, uppercased (`"E"`, `"C"`). Used by CSS `content: attr(data-initial)` for the initial circle.
- `person-balance-<id>`: keeps the existing `data-sign` (`positive` / `negative` / `zero`), and gets `data-len` = the number of characters in its text (for example `"+$421.65"` gives `"8"`, `"-$1,000,000.00"` gives `"14"`).
- `person-details-<id>`: gets `data-enter=""` only in the render that directly follows the user's click that expanded that card; in every other render (including the very next one) the attribute is absent.
- `pay-row-<id>-<otherId>` and `request-row-<id>-<otherId>`: `data-person` of the **other** person: `elgine`, `celine`, or `other` for anyone else.
- `breakdown-total`: `data-creditor` = `elgine`, `celine` or `other` (the creditor of the breakdown).
- `history-row-<id>`: `data-person` = the payer of the expense, or the sender (`from`) of a settlement: `elgine`, `celine` or `other`.

### Visual rules
1. **Tokens:** CSS custom properties on `:root` named `--paper`, `--surface`, `--ink`, `--muted`, `--line`, `--elgine`, `--celine`, `--other`, `--alert`, `--alert-tint`, with the exact hex values above, all redefined in `@media (prefers-color-scheme: dark)`. A `--person` variable is set per element from `data-person` (`[data-person="elgine"] { --person: var(--elgine) }`, and so on) so components use `var(--person)`.
2. **Person cards** (the bold element): two-column grid with a 12px gap; each card has `--surface` background, a 1px `--line` border, radius 20px, padding 12px, and a top 4px band in `var(--person)` (via border-top or `::before`). The initial circle is 36px, `var(--person)` background, Paper-colored letter from `data-initial`, 17px rounded 700. Name 17px rounded 600 in Ink. Balance rounded 700 tabular in `var(--person)`, never wrapping, with its sign, sized to fit its card (rule 2a). The whole card head is tappable (min height 64px); the chevron rotates 90 degrees when expanded. An expanded card spans both grid columns (use `:has([aria-expanded="true"])` or a class set on the card).
2a. **Balance sizing:** the balance's font size is the largest that fits the card's inner width, capped at 34px: `min(34px, 100cqw / (N * 0.62))` where `N` is the balance's character count from `data-len` (one CSS rule per length from 5 to 14) and the card head is a size container; without container-query support use 22px. Any balance from `$0.00` to `-$1,000,000.00` must fit inside its card without wrapping or overflowing at every width from 320px to 480px, collapsed or expanded; long values may go as small as 12px.
3. **Expand motion:** the details block enters with a 180ms fade plus 6px rise **only** when it carries `data-enter` (rule in New attributes), so it animates once right after the user's tap and never on a re-render (refresh, duplicate `hashchange`, expanding the other card). The chevron rotation uses 120ms ease-out. The pressed scale (0.98, 120ms ease-out) applies to the **whole card** while its toggle is pressed (for example `.card:has(.toggle:active)`), never to the toggle itself, so the toggle's full-card tap area stays intact. Nothing else animates. Everything is disabled under `prefers-reduced-motion: reduce`.
4. **Pay/Request inside an expanded card:** two columns (stacking under 340px), headings are the existing `<h3>` elements styled 13px Muted, weight 500, sentence case, no letter-spacing. Each row: a 8px dot in the other person's `var(--person)` color (`::before`), the name 15px, the amount 17px rounded 600 tabular in Ink, right-aligned; rows 48px minimum, hairline separators, pressed tint `color-mix(in srgb, var(--person) 10%, transparent)`.
5. **Dashboard actions:** "Add expense" is the only filled button (Ink background, Paper text, radius 14px, 52px tall, full width). The other three links are plain text buttons in a row (Ink text, 15px, weight 500, 44px tall, no border), separated by space only.
6. **Breakdown:** title 17px weight 600; total 34px rounded 700 tabular in the creditor's color (`data-creditor`). Items are plain rows on the page (no card), 16px label, 13px Muted date and detail, amount right-aligned tabular in Ink; settlement amounts in the creditor's color. The receipt link is a small pill: 13px, 1px `var(--line)` border, radius 999px, padding 4px 10px, Ink text, inside a 44px tap area. "Record payment" is an outlined button (1px Ink border).
7. **History:** plain rows; a 3px left bar in the payer's/sender's `var(--person)` color; Edit is a text button; Delete is an Alert-colored text button; the confirmation row has Alert tint background and enters with the same 180ms fade/rise.
8. **Forms:** inputs, selects and textareas 16px, min height 48px (textarea 96px), Surface background, 1px Line border, radius 12px; focus: 2px Ink outline, 2px offset, via `:focus-visible`. Primary submit as in rule 5. Cancel is a Muted text link. Checkbox accent color `var(--ink)` (`accent-color`).
9. **Messages:** `form-error`, `passcode-error`, `load-error`, `storage-error`: Alert tint background, Alert-colored 15px text, radius 12px, padding 12px; no border. `save-error` and `sync-banner`: Alert tint, Ink text, full width at the top.
10. **Passcode, loading, load-error screens:** vertically spaced from the top by 48px; the passcode input full width; loading text Muted.
11. **Backup screen:** textareas use `ui-monospace, SFMono-Regular, Menlo, monospace` at 16px (rule 8's minimum); Lock is an Alert text button.
12. **Quality floor:** page column max 480px, centered, 16px side padding plus `env(safe-area-inset-*)`; no horizontal overflow at 320px (`overflow-wrap: anywhere`, `min-width: 0` on grid/flex children); every tappable element at least 44px tall; disabled buttons at 45% opacity; no shadows anywhere; no gradients; no external URLs; built CSS at most 15 kB.

## Acceptance Criteria

### Correct behavior
- AC-1 (tester): On the seeded dashboard, `person-card-p1` has `data-person="elgine"` and `data-initial="E"`; `person-card-p2` has `data-person="celine"` and `data-initial="C"`.
- AC-2 (tester): With a ledger where Elgine and Celine are p2 and p3 (Bob p1, as in the import case), the cards carry `data-person` `elgine` and `celine` respectively (matched by name, not id), with initials `E` and `C`.
- AC-3 (tester): With Bob p3, after expanding Elgine: `request-row-p1-p3` has `data-person="other"`, `request-row-p1-p2` and `pay-row-p1-p2` have `data-person="celine"`; after expanding Celine, `pay-row-p2-p1` has `data-person="elgine"`.
- AC-4 (tester): `breakdown-total` on `#/breakdown/p2/p1` has `data-creditor="elgine"`, on `#/breakdown/p1/p2` `celine`, on `#/breakdown/p1/p3` (Bob the creditor) `other`.
- AC-5 (tester): In history, an expense paid by Celine has `data-person="celine"`, a settlement from Bob to Elgine has `data-person="other"`, an expense paid by Elgine has `data-person="elgine"`.
- AC-6 (tester): `data-sign` still behaves as before (`negative` for `-$335.00`, `positive` for `+$421.65`, `zero` for `$0.00`), and all attributes are correct again after a re-render (duplicate `hashchange`, sync-mode refresh).
- AC-7 (tester): The initial comes from the stored name, uppercased: a ledger whose members are stored as `elgine` and `celine` (lowercase) gives `data-initial` `E` and `C`. A third person named `élodie` gets no card (only Elgine and Celine have cards) and her rows carry `data-person="other"`. The attributes never change any element's text.
- AC-8 (reviewer): `src/style.css` defines all ten tokens with the exact hex values on `:root` and redefines all ten in the dark media query; `--person` is derived from `data-person` for `elgine`, `celine` and `other`.
- AC-9 (reviewer): Contrast is at least 4.5:1 in both themes for: Ink on Paper and Surface; Muted on Paper and Surface; Elgine and Celine on Surface (balances and totals); Paper on Elgine and Celine (initial letters); Paper on Ink (primary button); Alert on Alert tint; Ink on Alert tint. The reviewer computes and lists every ratio. If a value fails, the developer darkens (light) or lightens (dark) that color by the smallest amount that passes and reports the new hex; that is not a spec violation.
- AC-10 (reviewer): Rules exist for every visual rule 2-11, including the two-column card grid, the expanded card spanning both columns, the initial circle from `attr(data-initial)`, the 4px person band, the row dots, the person-colored total and history bar, the receipt pill, and the details/confirm entrance keyframes.

### Invalid input / error behavior
- AC-11 (reviewer): All existing tests pass unchanged (`npm test`), plus the new attribute tests.
- AC-12 (reviewer): The diff of `src/ui/app.ts` adds only `data-*` (not `data-testid`), `class` and `aria-*` attributes; no text, element, testid or order change. `src/ledger.ts`, `server/`, `api/` are untouched.
- AC-13 (reviewer): No `text-transform: uppercase`, no `letter-spacing` above 0.02em, no `box-shadow`, no `linear-gradient`/`radial-gradient`, no `url(` and no `@import` in `src/style.css`.

### Edge cases
- AC-14 (reviewer): Motion appears only in the details entrance, the confirmation entrance, the chevron, and pressed states; there are no `animation` rules on cards, lists or screens that run on every render; all transitions and animations are removed under `prefers-reduced-motion: reduce`.
- AC-15 (reviewer, measured in a real headless browser at 320, 375 and 480px): the two cards stay side by side; balances `$0.00`, `+$421.65`, `-$335.00` and `-$1,000,000.00` each fit inside their card's content box without wrapping or overflowing, collapsed and expanded; `+$421.65` renders at 24px or larger at 375px; a 50-character name wraps inside its card; no horizontal overflow on the page.
- AC-17 (tester): `data-len` on `person-balance-<id>` equals the length of its text: `5` for `$0.00`, `8` for `+$421.65`, `14` for `-$1,000,000.00`, and it updates after the balance changes.
- AC-18 (tester): clicking `person-toggle-p1` renders `person-details-p1` with `data-enter`; after a duplicate `hashchange`, a sync-mode refresh, or expanding `person-toggle-p2`, `person-details-p1` is present without `data-enter`, and `person-details-p2` (just expanded) has it.
- AC-19 (reviewer, measured in a headless browser): while a toggle is pressed (`:active`), the element at the balance's coordinates is still the toggle (the full-card tap area does not shrink), and the receipt link is drawn as a pill (1px Line border, radius 999px, padding 4px 10px) inside a tap area at least 44px tall.
- AC-16 (reviewer): `npm run build` exits 0, built CSS is at most 15 kB, and `grep -i http dist/assets/*.css` finds nothing.

## Out of scope
- New elements, screens, copy or icons; logos; illustrations; custom font files.
- Color choices for more than two named people (everyone else is "other").
- Page-load or idle animation.
- Screenshots by agents (no browser available to them); the user judges the result on a phone.
