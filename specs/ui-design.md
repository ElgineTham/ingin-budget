# Spec: Minimal visual design for the phone UI

## Goal
Make the app look calm, clear and modern on a phone with a small, restrained design: warm off-white, near-black text, one green for money you are owed, one orange-red for money you owe, generous spacing, no decoration. This is a **restyle only**: behavior, text, `data-testid` values, tags and structure stay exactly as specified in `specs/dashboard-ui.md` and `specs/shared-storage.md`, and every existing test must keep passing unchanged.

Inspiration (checked online): Splitwise's convention of green for "you are owed" and orange-red for "you owe"; Monzo's warm off-white background; Cash App's near-monochrome look with a single accent; iOS Settings' simple rows with hairline dividers.

## Interface Contract

### Files
- **Developer-owned:** `src/style.css` (main work), `index.html` (head meta only), and `src/ui/app.ts` / `src/main.ts` **only** for the allowed markup changes below.
- **Tester:** no new tests (visual design is checked by the test-reviewer with static checks and the existing suite). The tester does not touch anything for this spec.
- **Test command:** `npm test`. Build command: `npm run build`.

### Allowed markup changes (strict)
- Add or change `class` attributes, `data-*` attributes (other than `data-testid`), and `aria-*` attributes on existing elements.
- Do **not** add, remove, move or re-tag any element; do not change any `data-testid`, text content, `href`, `type`, `id`, `value`, `download`, `target`, `rel` or `enterkeyhint`; do not change the order of elements.
- Labels such as "Pay" and "Request" above the two lists, section headings and the chevron on a person card are drawn with CSS (`::before` / `::after` on existing elements), not new elements. These labels are decoration only; if a label's text is not available in the DOM, that is expected.
- In `index.html` only the `<head>` may change: add `<meta name="color-scheme" content="light dark">`, `<meta name="theme-color" content="#faf9f7" media="(prefers-color-scheme: light)">`, `<meta name="theme-color" content="#121211" media="(prefers-color-scheme: dark)">`, and set `<title>` to `Ingin Budget`. The viewport meta tag and `<div id="app">` stay.

### Design tokens (CSS custom properties on `:root`, overridden in `@media (prefers-color-scheme: dark)`)

| token | light | dark |
|---|---|---|
| `--bg` | `#faf9f7` | `#121211` |
| `--surface` | `#ffffff` | `#1b1a19` |
| `--ink` | `#1c1b19` | `#f3f1ee` |
| `--muted` | `#6b6963` | `#a39f98` |
| `--line` | `#e8e5df` | `#2e2c29` |
| `--positive` | `#0b7a62` | `#3ddbb5` |
| `--negative` | `#b93815` | `#ff8a65` |
| `--accent-fg` (text on primary buttons) | `#ffffff` | `#121211` |
| `--primary` (primary button fill) | `#1c1b19` | `#f3f1ee` |
| `--warn-bg` (banner tint) | `#fff4e5` | `#2d2418` |

Other tokens: spacing scale `--s1: 4px; --s2: 8px; --s3: 12px; --s4: 16px; --s5: 24px; --s6: 32px`; radii `--r-card: 14px`, `--r-input: 10px`; font stack `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif` (system fonts only); type sizes 13px (meta), 15px (secondary), 16px (body, inputs), 17px (names/labels), 24px (balance), 32px (breakdown total).
All number displays (balances, amounts, totals) use `font-variant-numeric: tabular-nums`.

### Layout and component rules
1. **Page:** content column `max-width: 480px`, centered, `padding: var(--s4)` with `env(safe-area-inset-*)` added to the left, right and bottom padding; background `--bg`; text `--ink`; body font 16px, line-height 1.4. No horizontal scrolling at 320px width: long descriptions, names and URLs wrap (`overflow-wrap: anywhere`) and grid/flex children set `min-width: 0`.
2. **Dashboard person cards:** each card is a `--surface` block with a 1px `--line` border, `--r-card` radius, no shadow, spaced `--s3` apart. The toggle button spans the full card width (the whole row is tappable), minimum height 64px, name left (17px, weight 600), balance right (24px, weight 600, tabular), and a small chevron after the name drawn with CSS that rotates 90 degrees when `aria-expanded="true"`. The balance text is colored by sign: `--positive` for `+`, `--negative` for `-`, `--muted` for `$0.00` (set with a `data-sign` attribute of `positive`, `negative` or `zero` on the balance element).
3. **Expanded details:** a hairline `--line` divider above; the Pay list and Request list sit side by side in two equal columns (CSS grid) with a small uppercase label (13px, `--muted`, letter-spacing) above each, made by styling the existing `<h3>Pay</h3>` and `<h3>Request</h3>` headings (do not add a second label with `::before`); below 340px width they stack. Each row shows the other person's name (15px) with the amount underneath (17px, weight 600, tabular); Pay amounts use `--negative`, Request amounts use `--positive`. Rows are links with a minimum height of 56px, a `--line` bottom hairline, and a visible pressed state (background tint). Empty-list messages are `--muted`, 15px.
4. **Navigation links on the dashboard:** the "Add expense" link is a primary button (filled `--primary`, text `--accent-fg`, full width, 48px tall). The other three links are secondary: transparent, 1px `--line` border, `--ink` text, 44px tall, laid out in a row of three equal columns (stacking below 340px).
5. **Back links** are plain text links (15px, `--muted`), minimum 44px tap height, with a "<" glyph via `::before`.
6. **Breakdown:** title 17px weight 600; total 32px weight 600 tabular, directly under it. Items form one `--surface` card with `--line` hairlines between rows. Each item: date (13px `--muted`) and label (16px) on the left, amount right-aligned (16px tabular); the "Share of ..." detail and note are 13px `--muted`; the Receipt link is 13px `--ink`, underlined, minimum tap height 44px via padding. Expense amounts use `--ink`; settlement amounts (shown with a minus sign) use `--positive`. The "Record payment" link is a secondary button.
7. **History:** same row style as breakdown items; Edit is a secondary small button (36px minimum visual, 44px tap area), Delete is a text button in `--negative`; the confirmation is a row with a tinted `--warn-bg` background, and its Yes button uses `--negative` fill with white text and No is secondary.
8. **Forms:** inputs, selects and textareas: height 44px minimum (textarea min-height 96px), 1px `--line` border, `--surface` background, `--r-input` radius, padding `0 var(--s3)`, **font-size 16px or larger** (prevents iOS zoom), full width; focus shows a 2px `--ink` outline with 2px offset (visible on keyboard focus via `:focus-visible`). Checkboxes at least 24px with 44px tap areas. Each field is spaced `--s4` apart. The submit button is the primary button style, full width, 48px tall; cancel is a plain text link. The add-person row puts the input and its button on one line (input fills, button fixed).
9. **Messages:** `form-error` has a left 3px `--negative` border, `--warn-bg` background, 15px text, `--s3` padding, `--r-input` radius. `save-error` and `sync-banner` use `--warn-bg` with 15px `--ink` text, full column width, sitting at the top of the page above the content. `sync-banner` is not sticky.
10. **Passcode, loading and load-error screens:** centered in the column with generous top space (`--s6` or more); the passcode input is full width; `loading` text is `--muted`; `load-retry` is a secondary button.
11. **Backup screen:** the two `textarea`s use a monospace font stack (`ui-monospace, SFMono-Regular, Menlo, monospace`) at 13px-or-larger on a `--surface` background; the download link is a secondary button; `lock-button` is a text button in `--negative`.
12. **Buttons overall:** every interactive element (buttons, links acting as buttons, row links, toggles, checkboxes' tap area) has a minimum 44px tap height; disabled buttons are at 50% opacity with `cursor: not-allowed`. Hover styles are not required on touch, but `:active` pressed feedback is.
13. **Motion:** only `color`, `background-color`, `border-color` and `transform` may animate, at 120ms `ease-out`; all motion is removed under `@media (prefers-reduced-motion: reduce)`.
14. **No external requests:** no web fonts, no `@import url(http...)`, no images, no icon fonts or CDN. Icons (chevron, "<") are CSS-drawn shapes or Unicode characters.
15. **Size:** the built CSS (`dist/assets/*.css`) is at most 15 kB before compression.

## Acceptance Criteria

### Correct behavior (verified by the test-reviewer by inspection and commands)
- AC-1: `src/style.css` defines every token in the table above on `:root`, and redefines the colored tokens (all color tokens) inside `@media (prefers-color-scheme: dark)`.
- AC-2: Text/background pairs meet WCAG AA contrast (>= 4.5:1) in both themes for: `--ink` on `--bg` and on `--surface`; `--muted` on `--bg` and on `--surface`; `--positive` and `--negative` on `--surface`; `--accent-fg` on `--primary`. The reviewer computes the ratios and reports them.
- AC-3: The CSS has rules for each component in rules 2-11 (person card with chevron, two-column details grid with `Pay` and `Request` labels, primary and secondary buttons, breakdown rows, history rows with confirmation, form controls, message banners, passcode/loading screens, monospace backup areas).
- AC-4: Balance coloring by sign works from a `data-sign` attribute set in the app (`positive`, `negative`, `zero`) on `person-balance-<id>` elements, updated whenever the balance is re-rendered; with Scenario-style data (Elgine `-$335.00`, Celine `+$421.65`) the attribute values are `negative` and `positive`, and `$0.00` gives `zero`.
- AC-5: `index.html` has the head additions listed above, the existing viewport meta and `<div id="app">`, and is otherwise unchanged.
- AC-6: Inputs, selects and textareas have `font-size` of at least 16px; interactive elements have a `min-height` of at least 44px (36px visual allowed for small buttons only when a 44px tap area is provided with padding or a pseudo-element); `:focus-visible` has a visible outline rule; `prefers-reduced-motion` removes transitions.
- AC-7: The page has no horizontal overflow at a 320px viewport: long unbroken strings (a 200-character description, a 2000-character URL in a receipt link) are wrapped by CSS (`overflow-wrap: anywhere` or equivalent), and grid/flex children set `min-width: 0`.

### Invalid input / error behavior
- AC-8: No DOM-structure changes: with the restyle applied, **all existing tests pass unchanged** (`npm test`: the 258 original tests, the shared-storage tests and the logic tests). A single failure means the restyle changed behavior or markup beyond what is allowed.
- AC-9: A diff of `src/ui/app.ts` and `src/main.ts` shows only `class` / `data-*` (not `data-testid`) / `aria-*` additions; no changed strings, no new elements.
- AC-10: Nothing outside the files listed is modified; `src/ledger.ts`, `server/`, `api/` and `tests/` are untouched.

### Edge cases
- AC-11: With a very long name (50 characters) or a large balance (`+$1,000,000.00`), the card keeps name and balance on one row without overlap at 320px (the name wraps or truncates with ellipsis before the balance does; the balance never wraps).
- AC-12: Both themes are complete: switching `prefers-color-scheme` does not leave any hard-coded light-only color (`#fff`, `#000` or other literal colors outside the token definitions and the pressed-state tint, which uses `color-mix` or token-based alpha).
- AC-13: Built output: `npm run build` exits 0; the built CSS is <= 15 kB; `grep -ri "http" dist/assets/*.css` finds no external URL references (the `http://www.w3.org/2000/svg` namespace in an inline data URI would still be a failure, so none is used).

## Out of scope
- New screens, new copy, animations beyond the chevron and pressed states, illustrations or icons, a logo, a PWA manifest.
- Layout changes that need new DOM elements; if the developer finds a rule that cannot be met without one, it is listed in the report instead of done.
- Browser screenshots by the agents (no browser tooling is available to them); the user judges the visual result on a phone and reports changes.
