# Spec: Clarity and spacing pass

## Goal
Make every screen easier to understand at a glance and easier to tap with one thumb, keeping the "two of us" look from `specs/ui-lively.md`. Three changes do most of the work: a consistent spacing system with clear separation between buttons, the main actions moved into thumb reach, and a few short plain-language lines that say what numbers mean before the user has to guess (what a `+` balance means, how a bill will split, how much is owed before recording a payment).

Design direction comes from the frontend-design skill: name things by what users understand, explain emptiness and errors as directions, keep the boldness on the person cards and make everything else calm and well spaced.

## Design plan

**Primary job (unchanged):** see who owes whom, and add an expense in seconds, one-handed, standing at a till.

**What is unclear today, and the fix:**

| Today | Problem | Fix |
|---|---|---|
| `+$421.65` under Celine | Plus/minus meaning has to be guessed | A short status line under each balance: `is owed in total`, `owes in total`, `all square` |
| Four equal links in one row | Backup sits at the same level as daily actions; the main action is far from the thumb | A bottom dock with the two daily actions; History and Backup as quieter links |
| Amount field opens a text keyboard | Slow on a phone | `inputmode="decimal"` on every money field |
| No preview of the split | You only find out how it split after saving | Live per-person share preview (equal split) and a "left to assign" line (exact split) |
| Payment form gives no context | Easy to overpay and hit an error | A line saying how much is owed right now |
| Edit and Delete side by side | Easy to hit Delete by mistake | Delete separated and placed last, with more space |
| Empty dashboard shows two `$0.00` cards and nothing else | No direction on first use | A one-line invitation to add the first expense |

**Spacing system (8-point):** `4, 8, 12, 16, 24, 32, 48`. Rules:
- 24px between sections of a screen (title block, cards, lists, actions).
- 12px between items inside a group (fields, rows' content, stacked buttons).
- At least 12px between any two adjacent buttons (horizontal or vertical); at least 24px between a destructive button (Delete, Yes delete, Yes erase, Yes replace, Lock) and any non-destructive button next to it.
- Every tappable thing at least 44px tall; primary actions 52px.
- Field label 6px above its input; helper text 6px below.

**Layout:**
```
Dashboard (375px)
+-----------------------------------+
| Ingin Budget                      |
|                                   |   24
| +-------------+ +-------------+   |
| | (E) Elgine >| | (C) Celine >|   |
| | -$335.00    | | +$421.65    |   |
| | owes in     | | is owed in  |   |
| | total       | | total       |   |
| +-------------+ +-------------+   |
|                                   |   24
|  History              Backup      |   quiet text links, 44px tall
|                                   |
|                                   |
|===================================|  sticky dock (paper bg, top hairline)
| [Record payment] [ Add expense  ] |  12px gap, 52px, primary on the right
+-----------------------------------+

Add expense form
+-----------------------------------+
| < Back                            |
| Add expense                       |
| Description  [What was it for?  ] |
| Amount       [0.00              ] |  decimal keypad
| Paid by      [Elgine          v ] |
| Date         [2024-03-15        ] |
| Receipt      [Link to a photo...] |
| Split        [Equal           v ] |
|  Tick everyone who shared it.     |  split-hint
|  [x] Elgine              $22.75   |  share-preview
|  [x] Celine              $22.75   |
|  [ ] Bob                          |
|  [New person      ] [Add person]  |
|===================================|  sticky dock
| Cancel           [ Save expense ] |
+-----------------------------------+

History row
+-----------------------------------+
| Mar 5, 2024                       |
| Groceries                  $90.01 |
| Edit                      Delete  |  Edit left, Delete far right
+-----------------------------------+
```

**Principles:** say what a number means right next to it; keep the thumb's job at the bottom; separate anything destructive; keep copy short, sentence case, active voice, no apologies.

## Interface Contract

### Files
- **Developer-owned:** `src/ui/app.ts`, `src/style.css`, `index.html` (`<head>` only, if needed).
- **Tester-owned:** `tests/` — new file `tests/ui-clarity.test.ts`; existing test files stay unchanged.
- **Test command:** `npm test`. Build: `npm run build`.

### What may change (rules)
1. **Existing elements:** every element that has a `data-testid` today keeps its `data-testid`, tag, text content, `href`, `type`, `id`, `value`, `download`, `target`, `rel`, `enterkeyhint`, and its order relative to the other existing test-id elements. All attributes from `specs/ui-lively.md` (`data-person`, `data-initial`, `data-len`, `data-sign`, `data-creditor`, `data-enter`) stay as specified.
2. **New elements** are allowed only where listed below (each with its own `data-testid`), plus wrapper or spacer elements without a `data-testid` that do not change the order of existing test-id elements.
3. **New attributes** allowed on existing elements: `class`, `data-*` (not `data-testid`), `aria-*`, `placeholder`, `inputmode`, `autocomplete`.
4. **No behavior changes** to saving, validation, navigation, sync or storage. The new elements are read-only displays computed from the ledger and the current form values.
5. All existing tests (`npm test`, currently 532 passing) must pass **unchanged**.

### New attributes on inputs
- `field-amount` (expense and payment forms) and every `field-share-<id>`: `inputmode="decimal"`, `autocomplete="off"`, `placeholder="0.00"`.
- `field-description`: `placeholder="What was it for?"`.
- `field-receipt`: `placeholder="Paste a link to a photo or PDF"`.
- `field-note`: `placeholder="e.g. Venmo or cash"`.
- `add-person-name`: keeps its existing placeholder (`New person`).

### New elements (exact text; ASCII apostrophes; `<Name>` means the person's name as stored)

**Dashboard**
- `person-status-<id>`: inside the person card, immediately after `person-balance-<id>`. Text by the card's `summary.balanceCents`: `> 0` → `is owed in total`; `< 0` → `owes in total`; `0` → `all square`. Has the same `data-sign` value as the balance.
- `dashboard-hint`: present only when the ledger has no expenses and no settlements; placed after the two cards. Text: `Add your first expense to see who owes whom.`

**Breakdown**
- `breakdown-explain`: directly after `breakdown-total`. Text: `<Debtor>'s share of what <Creditor> paid, minus payments back.`

**Expense form (new and edit)**
- `split-hint`: directly after `field-split-type`'s field. Text: equal → `Tick everyone who shared it. It's split evenly.`; exact → `Enter each person's share.`. Updates when the split type changes.
- `share-preview-<id>` (equal mode only): one per person, inside that person's participant row, after the name. Text: `formatCents(share)` for every **checked** person when the amount field parses (`parseAmount`) and the number of checked people is at least 1 and at most the amount in cents, **and** the paid-by person is not the only one checked; otherwise empty `""` for everyone. Shares use exactly the ledger's equal-split rule (`specs/ledger-core.md`: payer in the split takes the remainder; otherwise the first participants in people-list order get the extra cents). Unchecked people always show `""`.
- `split-remaining` (exact mode only): one element after the share inputs. Let `A` = parsed amount and `S` = sum of parsed non-blank shares. Text: empty `""` if the amount doesn't parse or any non-blank share doesn't parse; otherwise `A - S > 0` → `formatCents(A - S) + " left to assign"`; `A - S < 0` → `formatCents(S - A) + " too much"`; `A - S == 0` → `Adds up`. It carries `data-state` = `left`, `over`, `ok` or `empty` respectively.
- Recalculation: the preview and the remaining line update on `input` events from `field-amount` and `field-share-<id>`, and on `change` events from participant checkboxes, `field-paid-by` and `field-split-type`; and they are correct on first render (including edit prefill). Updating them never re-renders the form, never moves focus and never changes any input's value.

**Payment form**
- `payment-hint`: directly after the `field-to` field. Text, using `owed = amountOwed(from, to)`: `from == to` → `""`; `owed > 0` → `<From> owes <To> <formatCents(owed)> right now.`; `owed == 0` → `<From> doesn't owe <To> anything right now.`. Updates on `change` events from `field-from` and `field-to`, and is correct on first render (including query prefill).

### Layout rules (CSS, verified by the reviewer in a headless browser)
1. **Dashboard dock:** `nav-add-expense` (primary, right) and `nav-record-payment` (secondary outlined, left) sit side by side in a dock fixed to the bottom of the viewport (`position: sticky` or `fixed`), with Paper background, a 1px Line top border, 12px gap, 52px tall buttons, and bottom padding that includes `env(safe-area-inset-bottom)`. `nav-history` and `nav-backup` are quiet text links (Ink, 15px, weight 500, 44px tall) above the dock, below the cards, History on the left and Backup on the right. The page's last content is never hidden behind the dock (reserve space equal to the dock height).
2. **Form dock:** on the expense and payment forms, `form-submit` (primary) and `form-cancel` (text link) sit in the same kind of bottom dock: Cancel on the left, Save on the right taking at least 60% of the width, 12px gap.
3. **History row:** date (13px Muted) on top; label and amount on one line; actions on their own line with Edit at the left and Delete at the far right (at least 24px apart). The confirmation row puts `Yes, delete` at the right and the other button at the left with at least 24px between them.
4. **Spacing:** sections 24px apart, items within a group 12px, adjacent buttons at least 12px apart, destructive buttons at least 24px from any other button, field label 6px above inputs, helper texts (`split-hint`, `split-remaining`, `payment-hint`, `breakdown-explain`, `person-status-<id>`) 13-15px Muted, 6px below what they describe.
5. **Status line:** `person-status-<id>` is 13px, Muted, one or two lines, directly under the balance; it never pushes the balance out of the card.
6. **Share previews:** right-aligned in the participant row, 15px, tabular figures, `var(--person)` of that participant when available, otherwise Ink.
7. **`split-remaining`:** `left` Muted, `over` Alert color, `ok` Ink with weight 600.
8. **Round-2 fixes from screenshots and review** (all CSS unless noted):
   - The page title (`h1`) is followed by 24px before the first content on every screen except the breakdown title, which keeps 12px to its total.
   - Placeholders use `color: var(--muted); opacity: 1` (contrast at least 4.5:1 in both themes).
   - `person-toggle-<id>` is at least 44px tall.
   - Person names never break inside a word for names up to 10 characters at 320px (for example `Elgine`, `Celine`); make room by shrinking the initial circle to 28px and the card-head gaps below 360px width. Only a single word longer than the whole line may break.
   - The dashboard dock labels stay on one line at 320px (`Record payment` must not wrap); use equal columns or a 15px label size below 360px.
   - On the dashboard in sync mode, `sync-refresh` is a quiet text button in the same row as History and Backup (History left, Refresh centre, Backup right, all 44px tall, Ink 15px weight 500, no border); without `sync-refresh` the row has History left and Backup right. The row sits 24px below the cards (or below `dashboard-hint`).
9. All previous quality rules stay: 16px inputs, 44px minimum tap targets, no horizontal overflow at 320px, contrast at least 4.5:1, no shadows, gradients, uppercase or external URLs, reduced motion respected, built CSS at most 16 kB.

## Acceptance Criteria

### Correct behavior (tester)
- AC-1: Seeded dashboard (`$0.00` both): `person-status-p1` and `person-status-p2` read `all square`, `data-sign="zero"`; `dashboard-hint` reads `Add your first expense to see who owes whom.`
- AC-2: With Scenario-style data where Elgine is `-$10.00` and Celine `+$40.00` (or any negative/positive pair): Elgine's status `owes in total` (`data-sign="negative"`), Celine's `is owed in total` (`positive`); `dashboard-hint` is absent once any expense or settlement exists.
- AC-3: `person-status-<id>` comes immediately after `person-balance-<id>` in document order, and the order of all pre-existing test-id elements on the dashboard is unchanged.
- AC-4: `#/breakdown/p2/p1` shows `breakdown-explain` = `Celine's share of what Elgine paid, minus payments back.`, directly after `breakdown-total`.
- AC-5: Expense form attributes: `field-amount` has `inputmode="decimal"`, `autocomplete="off"`, `placeholder="0.00"`; `field-description` placeholder `What was it for?`; `field-receipt` placeholder `Paste a link to a photo or PDF`; in exact mode every `field-share-<id>` has `inputmode="decimal"` and `placeholder="0.00"`. Payment form: `field-amount` `inputmode="decimal"`, `field-note` placeholder `e.g. Venmo or cash`.
- AC-6: `split-hint` reads `Tick everyone who shared it. It's split evenly.` in equal mode and `Enter each person's share.` after switching to exact (with a `change` event), and back again.
- AC-7 (equal preview): new expense, paid by Elgine, Elgine and Celine checked: typing `45.50` (set value + `input` event) gives `share-preview-p1` `$22.75` and `share-preview-p2` `$22.75`. Amount `90.01` with Bob added and checked: Elgine `$30.01`, Celine `$30.00`, Bob `$30.00` (payer takes the extra cent). Paid by Bob with only Elgine and Celine checked and amount `10.01`: Elgine `$5.01`, Celine `$5.00`, Bob `""`.
- AC-8 (preview updates): unchecking Celine (`change`) with only Elgine (the payer) left checked makes every preview `""`; changing `field-paid-by` to Celine (`change`) with both checked and amount `90.01` gives Celine `$45.01`, Elgine `$45.00`; an unparseable amount (`abc`, `12.345`, `""`) makes every preview `""`.
- AC-9 (exact remaining): amount `90`, share Elgine `60` → `$30.00 left to assign` (`data-state="left"`); add Celine `30` → `Adds up` (`ok`); Celine `40` → `$10.00 too much` (`over`); a share of `abc` → `""` (`empty`); amount blank → `""` (`empty`).
- AC-10 (edit prefill): `#/expense/e1/edit` for an equal expense of 9000 among p1/p2/p3 paid by p1 shows previews `$30.00` for all three on first render; for an exact expense the remaining line reads `Adds up` on first render.
- AC-11 (no interference): while typing in `field-amount`, the same `field-amount` element stays in the DOM (no re-render), keeps focus, and other fields keep their values; saving still sends/stores exactly the same expense as before this spec (one representative add with equal and one with exact split, compared to stored data).
- AC-12 (payment hint): with Celine owing Elgine 3000, `#/payment/new` (defaults from Celine to Elgine) shows `Celine owes Elgine $30.00 right now.`; switching `field-from` to Elgine and `field-to` to Celine (`change`) shows `Elgine doesn't owe Celine anything right now.`; from = to shows `""`; `#/payment/new?from=p2&to=p1&amount=3000` shows the owed line on first render.
- AC-13 (sync mode): the new elements also appear and update in sync mode after a load (e.g. `dashboard-hint` disappears and statuses change when a refreshed ledger has expenses).

### Invalid input / error behavior (tester)
- AC-14: Previews and hints never block or alter validation: submitting with amount `""` still shows `Enter an amount.`; with exact shares summing wrong still shows the INVALID_SPLIT message; nothing is saved in either case; the `split-remaining` text is irrelevant to whether saving is allowed.
- AC-15: Script-like text in names and descriptions stays text: a person `<b>Bob</b>` appears in `payment-hint` and `breakdown-explain` exactly as text, and no `b` element exists under the root.

### Edge cases (tester)
- AC-16: Equal preview when the amount is smaller than the number of checked people (`0.02` among three) shows `""` for everyone; `0.03` among three shows `$0.01` each.
- AC-17: Large amount `1000000.00` split equally between Elgine and Celine previews `$500,000.00` each.
- AC-18: Exact split with three people where only one share is filled: remaining reflects only that share; clearing it returns to the full amount `left to assign`.

### Layout and spacing (reviewer, measured in headless Chrome at 320, 375 and 480px, light theme)
- AC-19: The dashboard dock is pinned to the bottom of the viewport, `nav-add-expense` is to the right of `nav-record-payment`, both are at least 52px tall with at least 12px between them, and the last dashboard content is fully visible above the dock when scrolled to the end. History and Backup links are at least 44px tall.
- AC-20: On the expense and payment forms the Save button is in a bottom dock, right of Cancel, at least 60% of the dock width, at least 52px tall; no form field is hidden behind the dock when scrolled to the end.
- AC-21: Adjacent buttons anywhere are at least 12px apart; History `Delete` is at least 24px from `Edit`; confirmation `Yes, delete`, `Yes, erase` and `Yes, replace` are at least 24px from the neighboring button.
- AC-22: Sections are separated by 24px (+/- 2px) and grouped items by 12px (+/- 2px) on the dashboard, forms and history, measured between bounding boxes.
- AC-23: No horizontal overflow at 320px on any screen; all tap targets at least 44px tall; inputs 16px; balance still fits its card (AC-15 of `specs/ui-lively.md` still holds with the status line added).
- AC-24: Contrast of all new text (Muted on Paper/Surface, Alert on Paper, person colors on Surface for previews) at least 4.5:1 in both themes; no new colors outside the existing tokens.
- AC-25: `npm test` passes with all pre-existing tests unchanged; `npm run build` exits 0; built CSS at most 16 kB; `npx tsc --noEmit` exits 0.

## Out of scope
- Changing any existing text, testid, route or flow; new screens; onboarding tours.
- Changing what "Pay" and "Request" are called (the user chose these names).
- Showing previews in history or breakdown; currency formatting changes.
