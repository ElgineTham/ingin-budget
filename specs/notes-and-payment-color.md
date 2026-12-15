# Spec: Expense notes, notes in History, and a payment color

## Goal
Expenses can carry an optional note (like payments already do), and History shows the note of every record that has one, so the reason behind each line is visible without opening it. Payments get their own color so they stand apart from expenses at a glance, instead of borrowing the payer's person color.

Builds on all earlier specs in `specs/`; they stay valid except where this spec says **Supersedes**.

## Interface Contract

### Files
- **Developer-owned:** `src/ledger.ts`, `src/ui/app.ts`, `src/style.css` (and any other file under `src/` if needed). No server changes are expected; `server/` and `api/` stay as they are unless needed to compile.
- **Tester-owned:** `tests/`. New files such as `tests/ledger-notes.test.ts`, `tests/ui-notes.test.ts`.
- **Existing tests** must keep passing, except those that deep-equal `Expense` objects, expense `BreakdownItem`s, or `toJSON()` output, which now include `note: null` (see Supersedes). The tester may update only those, adding `note: null` (or the note) and nothing else, and must list every changed test.
- **Test command:** `npm test`. Also `npx tsc --noEmit` and `npm run build` must exit 0.

### Part 1: Ledger (`src/ledger.ts`)
- `ExpenseInput` gains `note?: string | null`.
- `Expense` gains `note: string | null` (always present).
- The expense variant of `BreakdownItem` gains `note: string | null`, copied from the expense.
- **Normalization** (same rule as settlement notes): `undefined`, `null`, or empty after trim → `null`; otherwise the trimmed string, which must be at most 200 characters. A non-string, or a trimmed string longer than 200, → `LedgerError` `INVALID_NOTE`.
- **Validation order:** `addExpense` and `updateExpense` check the note **after** all existing checks, so every existing error keeps priority over `INVALID_NOTE`. On error nothing changes (atomic, as before).
- `updateExpense(id, input)` replaces the note like every other field: an omitted or `null` note clears it to `null`.
- **Serialization:**
  - `toJSON()` includes `note` on every expense record (`null` when none).
  - `Ledger.fromJSON` accepts expense records **with or without** a `note` key. Missing → `null`. Present → it must equal its normalized value (a string 1-200 chars with no leading or trailing whitespace, or `null`); otherwise `INVALID_DATA`. This keeps all existing saved data and cloud backups loadable.
  - The data format `version` stays the same.

### Part 2: UI

#### Expense form (new and edit)
- A new `field-note` input (`<input type="text">`) on the expense form, directly after the `field-receipt` field and before `field-split-type`. Label `Note (optional)`, placeholder `e.g. Paid with the joint card`, `autocomplete="off"`, `enterkeyhint` the same as the other text inputs on that form, Enter submits like the other inputs.
- When the field's value is exactly `""`, the `ExpenseInput` has **no `note` key at all** (so the input, including the sync `act` input, is identical to what it was before this spec). Otherwise it is sent as `note` exactly as typed (the ledger trims; whitespace-only stores `null`).
- On edit (`#/expense/<id>/edit`) it is prefilled with the stored note (`""` when `null`).
- A note longer than 200 characters after trim shows `form-error` with `messageFor("INVALID_NOTE")` (`Note must be at most 200 characters.`) and saves nothing, in local and sync mode.

#### History rows
- Every row whose record has a non-null note gets a `row-note` element inside it, after `row-label`, with the note as its text content (rendered as text, never HTML). Rows without a note have no `row-note`.
- This applies to both expense and payment rows.
- Each `history-row-<id>` gets `data-kind="expense"` or `data-kind="payment"`.

#### Breakdown items
- An expense item whose expense has a note shows `item-note` with that note, placed like the existing settlement `item-note` (after `item-label`). Items without a note have none.

#### Payment color
- New design token `--payment`: light `#0F7B5F`, dark `#5DD6A8` (contrast: 4.88 on Paper and 5.23 on Surface in light; 10.26 and 9.28 in dark).
- **Supersedes** the person color on payment rows: a History row with `data-kind="payment"` uses `--payment` for its left bar and for its `row-amount` text, regardless of who paid. Expense rows keep the payer's person color.
- Breakdown settlement items use `--payment` for any accent that currently uses a person color, and for their amount text.
- `row-note` and `item-note`: 14px, Muted, at most 3 lines shown and then cut off with an ellipsis (`-webkit-line-clamp: 3` plus a fallback max-height); long words break so there's no horizontal overflow.
- Spacing (the `specs/ui-clarity.md` system): the note sits 4px below the label, and the row's actions stay 12px below the last text. In the breakdown, an expense `item-note` also has 4px before the `item-detail` line below it.

## Acceptance Criteria

### Correct behavior
- AC-1: `addExpense({ description:"Dinner", amountCents:3000, paidBy:"p1", date:"2024-03-01", split:{type:"equal", participants:["p1","p2"]}, note:"  Celine's birthday  " })` returns an expense with `note: "Celine's birthday"`; `getExpense` and `listExpenses` show the same.
- AC-2: Without a `note` key, with `note: null`, and with `note: "   "`, the stored note is `null`.
- AC-3: A note of exactly 200 characters (after trim) is accepted unchanged; 200 characters plus surrounding spaces is accepted and trimmed.
- AC-4: `updateExpense("e1", {...same fields, note:"changed"})` sets the note; a following update without `note` clears it to `null`.
- AC-5: `getBreakdown("p2","p1")` for that expense has an expense item with `note: "Celine's birthday"`; for an expense without a note, `note: null`.
- AC-6: `Ledger.fromJSON(ledger.toJSON())` round-trips notes exactly, and `toJSON()` contains `note` on every expense record.
- AC-7: **Old data:** a JSON document whose expense records have no `note` key (exactly the current format) loads with `note: null` for every expense, and the balances are unchanged.
- AC-8: **Form:** a new expense with `field-note` `Paid with the joint card` is saved with that note (local mode and sync mode, where it's in the `act` input). On edit, `field-note` is prefilled; clearing it and saving stores `null`.
- AC-9: `field-note` on the expense form comes after `field-receipt` and before `field-split-type` in document order, with label text `Note (optional)` and the placeholder above. All other test-id elements on the form keep their relative order.
- AC-10: **History notes:** an expense with a note and a payment with note `venmo` each show `row-note` with exactly that text, inside their row and after `row-label`; a row without a note has no `row-note`.
- AC-11: History rows have `data-kind="expense"` for expenses and `data-kind="payment"` for payments.
- AC-12: Breakdown `#/breakdown/p2/p1` shows `item-note` on the expense item with a note, and none on one without.

### Invalid input / error behavior
- AC-13: `addExpense` with `note: "x".repeat(201)` → `INVALID_NOTE`; `note: 5`, `note: {}`, `note: []` → `INVALID_NOTE`; the ledger is unchanged (no new id consumed: the next successful add still gets the next id in sequence).
- AC-14: Priority: an input with both a bad amount and a bad note → `INVALID_AMOUNT`; a bad split and a bad note → `INVALID_SPLIT`; an unknown payer and a bad note → `UNKNOWN_PERSON`.
- AC-15: `updateExpense` with a 201-character note → `INVALID_NOTE`, and the expense keeps its old values, including its old note.
- AC-16: `fromJSON` with an expense `note` of `" padded "`, `""`, `"x".repeat(201)`, or `5` → `INVALID_DATA`.
- AC-17: **Form:** a 201-character note shows `form-error` `Note must be at most 200 characters.`, nothing is saved, and the hash doesn't change.
- AC-18: A note `<img src=x onerror=alert(1)>` is shown as literal text in History and the breakdown, and no `img` element is created.

### Edge cases
- AC-19: Unicode notes (`Café ☕ 🎂`) are stored, round-tripped and shown unchanged. Length is counted in JavaScript string length, as for settlement notes.
- AC-20: A cloud backup snapshot or a server-stored ledger in the old format (no note keys) still loads through `GET /api/ledger` and `restoreBackup` (existing server tests keep passing; one new server test with an old-format stored document).
- AC-21: A note of 1 character is accepted; a note of only whitespace and newlines becomes `null`.

### Layout (reviewer, headless Chrome at 320, 375, 480px, light and dark)
- L-1: Payment rows in History use the `--payment` color for the bar and the amount; expense rows keep person colors. The payment green is clearly different from both person colors in both themes.
- L-2: `row-note` and `item-note` are 14px Muted, 4px below the label, at most 3 visible lines, with no horizontal overflow at 320px even for a 200-character note with no spaces.
- L-3: The expense form's `field-note` follows the form's field spacing; nothing is hidden behind the form dock when scrolled to the end.
- L-4: All earlier quality rules hold: contrast at least 4.5:1, 44px tap targets, 16px inputs, built CSS at most 16 kB.

## Supersedes
- `specs/ledger-core.md`: the exact shape of `Expense`, the expense `BreakdownItem`, and `toJSON` expense records (they now include `note`). Tests asserting those shapes may add `note: null`, and nothing else.
- `specs/ui-lively.md` / `specs/ui-clarity.md`: the person-color bar on payment rows in History.
- Nothing else.

## Out of scope
- Notes on people; editing a payment's note (payments still can't be edited).
- Searching or filtering History by note.
- Showing notes on the dashboard.
- Changing the backup snapshot labels to include notes.
