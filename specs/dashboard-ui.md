# Spec: Phone dashboard UI (Vite + plain TypeScript, browser storage)

## Goal
A phone-first single-page web app on top of the existing ledger (`src/ledger.ts`, spec `specs/ledger-core.md`). The dashboard always shows Elgine's and Celine's balances. Tapping a name shows their **Pay** and **Request** lists. Tapping a row opens the breakdown behind that amount, including receipt links. The app also lets you add, edit and delete expenses, record and delete payments, add other people (e.g. Bob), and export/import a JSON backup. Data is saved to the browser's `localStorage` on this one device.

## Interface Contract

### Tooling
- TypeScript ES modules, Vite, no UI framework. The ledger module `src/ledger.ts` is used as-is (its public API must not change; all ledger tests must keep passing).
- `package.json` (developer-owned) adds devDependencies `vite` and `happy-dom`, and scripts `"dev": "vite"`, `"build": "vite build"`, `"test": "vitest run"` (unchanged).
- **Test command:** `npm test`.
- DOM test files run in happy-dom by starting with these two lines (no vitest config file required):
  ```ts
  // @vitest-environment happy-dom
  // @vitest-environment-options {"url": "http://localhost:3000/"}
  ```
- **File layout:**
  - Developer-owned: `src/` (existing `src/ledger.ts`, new `src/ui/*.ts`, `src/main.ts`, optional `src/style.css`), `index.html`, `package.json`, `package-lock.json`, `tsconfig.json`, `vite.config.ts` (optional), `.gitignore`.
  - Tester-owned: `tests/` (existing ledger tests plus new UI tests).
  - No overlap.

### Shared constants (both exported from `src/ui/storage.ts`)
- `MEMBERS = ["Elgine", "Celine"] as const`. These are the two dashboard people. They are always looked up by name with `ledger.findPersonByName`, never by hard-coded id.
- `STORAGE_KEY = "ingin-budget:ledger:v1"`.

### Module `src/ui/money.ts`
- `formatCents(cents: number): string`: `$` with comma thousands separators and exactly 2 decimals. Negatives get a leading `-`. Examples: `0 → "$0.00"`, `5 → "$0.05"`, `1250 → "$12.50"`, `123456 → "$1,234.56"`, `100000000 → "$1,000,000.00"`, `-500 → "-$5.00"`. It must not use `toLocaleString` or `Intl`, so the output is the same in every environment.
- `formatSignedCents(cents: number): string`: `> 0` gives `"+" + formatCents`, `< 0` gives `formatCents` (already has `-`), and `0` gives `"$0.00"`.
- `centsToInput(cents: number): string`: plain decimal with 2 places, no `$`, no commas. Examples: `1250 → "12.50"`, `5 → "0.05"`, `100000000 → "1000000.00"`.
- `parseAmount(text: string): { ok: true; cents: number } | { ok: false; code: AmountErrorCode }`, with `type AmountErrorCode = "EMPTY" | "INVALID_FORMAT" | "TOO_MANY_DECIMALS" | "ZERO" | "TOO_LARGE"`.
  - Trim the text, then strip one optional leading `$`.
  - If the result is empty, return `EMPTY`.
  - If it matches `^\d+\.\d{3,}$`, return `TOO_MANY_DECIMALS`.
  - If it does not match `^\d+(\.\d{1,2})?$`, return `INVALID_FORMAT` (this covers negatives, commas, letters, `.5`, `5.`, and multiple dots).
  - Convert exactly with string math, not float multiplication: `"12.5" → 1250`, `"0.07" → 7`, `"007" → 700`.
  - A value of 0 returns `ZERO`. A value above `100_000_000` cents returns `TOO_LARGE`.
- Never throws.

### Module `src/ui/dates.ts`
- `todayLocal(now: Date): string`: `"YYYY-MM-DD"` from the **local** year, month and day of `now`.
- `formatDate(iso: string): string`: `"Mon D, YYYY"` with fixed English month abbreviations `Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec` and no leading zero on the day. Example: `"2024-03-05" → "Mar 5, 2024"`. The input is assumed to be a valid `YYYY-MM-DD` string. No timezone conversion.

### Module `src/ui/messages.ts`
- `messageFor(code: MessageCode): string`, where `MessageCode = LedgerErrorCode | AmountErrorCode | "INVALID_JSON" | "MISSING_MEMBERS" | "SAVE_FAILED"`. It returns exactly:

| code | message |
|---|---|
| INVALID_NAME | `Name must be 1-50 characters.` |
| DUPLICATE_NAME | `That name already exists.` |
| UNKNOWN_PERSON | `Unknown person.` |
| SAME_PERSON | `Choose two different people.` |
| INVALID_DESCRIPTION | `Description must be 1-200 characters.` |
| INVALID_AMOUNT | `Amount must be between $0.01 and $1,000,000.00.` |
| INVALID_DATE | `Enter a valid date.` |
| INVALID_URL | `Receipt link must start with http:// or https://.` |
| INVALID_SPLIT | `Split doesn't add up. Check the people and amounts.` |
| INVALID_NOTE | `Note must be at most 200 characters.` |
| OVERPAYMENT | `That would make payments exceed what's owed.` |
| UNKNOWN_EXPENSE | `That expense no longer exists.` |
| UNKNOWN_SETTLEMENT | `That payment no longer exists.` |
| INVALID_DATA | `That backup isn't valid.` |
| INVALID_JSON | `That backup isn't valid.` |
| MISSING_MEMBERS | `Backup must include Elgine and Celine.` |
| SAVE_FAILED | `Couldn't save on this device. Export a backup now.` |
| EMPTY | `Enter an amount.` |
| INVALID_FORMAT | `Enter an amount like 12.50.` |
| TOO_MANY_DECIMALS | `Use at most 2 decimal places.` |
| ZERO | `Amount must be more than $0.00.` |
| TOO_LARGE | `Amount must be at most $1,000,000.00.` |

(The hyphens in "1-50" and "1-200" are plain ASCII `-`.)

### Module `src/ui/routes.ts`
`parseRoute(hash: string): Route`, where
```ts
type Route =
  | { name: "dashboard" }
  | { name: "breakdown"; debtorId: string; creditorId: string }
  | { name: "history" }
  | { name: "expense-new" }
  | { name: "expense-edit"; expenseId: string }
  | { name: "payment-new"; from: string | null; to: string | null; amountCents: number | null }
  | { name: "backup" }
  | { name: "not-found" };
```
- `""`, `"#"`, `"#/"` → dashboard.
- `"#/breakdown/<d>/<c>"` → breakdown, where `<d>` and `<c>` are non-empty and contain no `/`.
- `"#/history"` → history.
- `"#/expense/new"` → expense-new.
- `"#/expense/<id>/edit"` → expense-edit.
- `"#/payment/new"` with an optional `?from=<id>&to=<id>&amount=<cents>` query in any order, all keys optional → payment-new. A missing key gives `null`. `amount` must be a positive integer string, otherwise it becomes `null`.
- `"#/backup"` → backup.
- Anything else, including trailing slashes like `"#/history/"`, → not-found.
- It is pure, never throws, and does not check whether ids exist.

### Module `src/ui/storage.ts`
`type KeyValueStore = Pick<Storage, "getItem" | "setItem" | "removeItem">`.
- `loadLedger(store): { status: "ok"; ledger: Ledger; seeded: boolean } | { status: "corrupt"; raw: string }`.
  - If the key is absent (`getItem` returns `null`), return a new ledger with `addPerson("Elgine")` (p1) then `addPerson("Celine")` (p2), save it under `STORAGE_KEY`, and set `seeded: true`.
  - If the stored text is not valid JSON, fails `Ledger.fromJSON`, or lacks a person named Elgine or Celine (case-insensitive), return `corrupt` with the raw stored string. It **must not** write to the store in this case.
  - Otherwise return `ok` with `seeded: false`.
- `saveLedger(store, ledger): boolean`: calls `setItem(STORAGE_KEY, JSON.stringify(ledger.toJSON()))`. Returns `true`, or `false` if `setItem` throws. Never throws.
- `parseBackup(text: string): { ok: true; ledger: Ledger } | { ok: false; code: "INVALID_JSON" | "INVALID_DATA" | "MISSING_MEMBERS" }`.
  - Bad JSON returns `INVALID_JSON`.
  - A `fromJSON` failure returns `INVALID_DATA`.
  - If Elgine or Celine is missing, it returns `MISSING_MEMBERS`.
- `exportText(ledger): string` = `JSON.stringify(ledger.toJSON(), null, 2)`.
- `exportFilename(now: Date): string` = `"ingin-budget-backup-" + todayLocal(now) + ".json"`.

### Module `src/ui/app.ts`: `mountApp`
`mountApp(root: HTMLElement, deps: { store: KeyValueStore; now: () => Date }): { unmount(): void }`
- On mount, it loads the ledger with `loadLedger(deps.store)` and synchronously renders the screen for the current `window.location.hash`. It re-renders on the window `hashchange` event.
- `unmount()` removes its listeners and empties `root`.
- **Synchronous rendering:** every handled click, `change` or `submit` updates the DOM before the handler returns. Any in-app navigation sets `window.location.hash` **and** renders the target screen synchronously. A later `hashchange` for the same hash re-renders harmlessly, and UI state is preserved where specified below.
- **Form reading:** values are read from the DOM inputs at submit time (`.value` and `.checked`). Tests set these properties directly and then click a button, without dispatching `input` events.
- **Persistence:** after every successful mutation (add/update/delete expense, add/delete payment, add person, import), the app calls `saveLedger`. If that returns `false`, it shows the banner `[data-testid="save-error"]` with the text `messageFor("SAVE_FAILED")` on every screen until a later save succeeds. The in-memory change is kept either way.
- **Safety:** all user-provided text (names, descriptions, notes, URLs) is inserted as text (`textContent` / attributes), never as HTML.
- **Element lookup:** tests find elements only by the `data-testid` values below. Where a testid contains `<id>`, it is the ledger's person, expense or settlement id. A "text" assertion means the element's trimmed `textContent` equals the stated string exactly. Elements not listed may be structured freely.

#### Corrupt-storage screen (shown instead of all routes when `loadLedger` returns corrupt)
- `storage-error` contains the text `messageFor("INVALID_DATA")`.
- `storage-raw` is a `<textarea readonly>` whose `.value` is the raw stored string.
- `storage-reset` is a button. Clicking it shows `storage-reset-confirm` with the buttons `storage-reset-yes` and `storage-reset-no`.
  - **Yes** removes the key, re-runs `loadLedger` (which seeds fresh data), sets the hash to `#/`, and renders the dashboard.
  - **No** hides the confirmation.
- Until **Yes** is clicked, the store is never written.

#### Dashboard (`#/`)
- Two cards, Elgine first and then Celine, with testid `person-card-<id>`.
- Inside each card:
  - `person-toggle-<id>`: a `<button>` with the text of the person's name and `aria-expanded` set to `"false"` or `"true"`.
  - `person-balance-<id>`: text `formatSignedCents(summary.balanceCents)`.
- Both cards start collapsed. When collapsed, `person-details-<id>` is **absent** from the DOM. Clicking the toggle expands that card, and clicking again collapses it. Each card toggles independently. Expanded state survives a re-render of the same route (such as a duplicate `hashchange`) but is reset to collapsed when navigating to another route and back.
- `person-details-<id>` contains `pay-list-<id>` and `request-list-<id>`.
  - **Pay rows:** one per entry of `getSummary(id).pay`, in that order. Each row is an `<a>` with testid `pay-row-<id>-<otherId>` and `href="#/breakdown/<id>/<otherId>"`. It contains `row-name` (the other person's name) and `row-amount` (`formatCents(amount)`).
  - **Request rows:** one per entry of `.request`. Each is an `<a>` with testid `request-row-<id>-<otherId>` and `href="#/breakdown/<otherId>/<id>"`, with the same children.
  - **Empty lists:** an empty pay list shows `pay-empty-<id>` with the text `Nothing to pay`. An empty request list shows `request-empty-<id>` with the text `Nothing to request`.
- Navigation links (`<a>`) on the dashboard:

| testid | href |
|---|---|
| `nav-add-expense` | `#/expense/new` |
| `nav-record-payment` | `#/payment/new` |
| `nav-history` | `#/history` |
| `nav-backup` | `#/backup` |

- Other people (e.g. Bob) never get a card. They appear only as rows.

#### Breakdown (`#/breakdown/<debtorId>/<creditorId>`)
- Not-found cases: if either id is unknown or the ids are equal, the not-found screen is rendered.
- Header elements:
  - `breakdown-title`: text `<DebtorName> owes <CreditorName>`.
  - `breakdown-total`: text `formatCents(totalCents)`.
- Items: one `breakdown-item-<expenseId|settlementId>` per item, in `getBreakdown` order.
  - **Expense item** children:
    - `item-date`: `formatDate(date)`.
    - `item-label`: the description.
    - `item-amount`: `formatCents(shareCents)`.
    - `item-detail`: `Share of ` + `formatCents(expenseAmountCents)`.
    - `item-receipt`: present only if `receiptUrl` is non-null. It is an `<a>` with `href` equal to the receipt URL, `target="_blank"`, `rel="noopener noreferrer"` and text `Receipt`.
  - **Settlement item** children:
    - `item-date`.
    - `item-label`: text `Payment`.
    - `item-amount`: `"-" + formatCents(amountCents)`.
    - `item-note`: the note text, present only if the note is non-null.
- `breakdown-empty` (text `No history yet`) is shown when there are no items.
- `breakdown-pay-link` is present only when `totalCents > 0`. It is an `<a>` with `href="#/payment/new?from=<debtorId>&to=<creditorId>&amount=<totalCents>"`.
- `back-link` is an `<a href="#/">`.

#### History (`#/history`)
- One row per expense and per settlement:
  - Expenses: `history-row-<expenseId>`.
  - Settlements: `history-row-<settlementId>`.
- **Order:**
  - Sort by date descending.
  - On the same date, expenses come before settlements.
  - Within each kind, higher id number comes first (`e10` before `e9`).
- Row children:
  - `row-date`: `formatDate(date)`.
  - `row-label`: the expense description, or for a settlement `Payment: <FromName> → <ToName>` (U+2192 arrow, single spaces).
  - `row-amount`: `formatCents(amountCents)`.
- Expense rows also have `history-edit-<id>`, an `<a href="#/expense/<id>/edit">`.
- Every row has `history-delete-<id>`, a `<button>`.
- **Deleting a row:**
  - Clicking the delete button shows `history-confirm-<id>`, which contains `history-confirm-yes-<id>` and `history-confirm-no-<id>`.
  - **Yes** calls `deleteExpense` / `deleteSettlement`, saves, and re-renders history without that row.
  - **No** hides the confirmation.
  - If the ledger throws, the row stays, `form-error` shows `messageFor(err.code)`, and nothing is saved.
- `history-empty` (text `No expenses or payments yet`) is shown when both lists are empty.
- `back-link` is an `<a href="#/">`.

#### Expense form (`#/expense/new` and `#/expense/<id>/edit`)
- **Fields** (all present on both screens):
  - `field-description`: `<input>`.
  - `field-amount`: `<input>`.
  - `field-paid-by`: `<select>` with one `<option value="<personId>">` per person in `listPeople()` order, showing the name.
  - `field-date`: `<input type="date">`.
  - `field-receipt`: `<input>`.
  - `field-split-type`: `<select>` with options `equal` and `exact`.
  - When split type is `equal`: one checkbox `field-participant-<id>` per person, in `listPeople()` order.
  - When split type is `exact`: one `<input>` `field-share-<id>` per person, in `listPeople()` order.
  - Changing `field-split-type` and dispatching a `change` event swaps the participant/share controls synchronously. All other field values are kept.
- **Defaults for a new expense:**
  - description, amount and receipt are `""`.
  - paid-by is Elgine's id.
  - date is `todayLocal(deps.now())`.
  - split type is `equal`.
  - Only Elgine and Celine are checked.
  - Share inputs are `""`.
- **Edit prefill:**
  - Fields come from `getExpense(id)`: description, `centsToInput(amountCents)`, paidBy, date, and receipt (or `""`).
  - The split type is the expense's `splitType`.
  - **Equal:** exactly the people in `shares` are checked.
  - **Exact:** each person in `shares` has `centsToInput(share)` and everyone else `""`.
- **`form-submit` button.** Checks run in this order, and the first failure shows `form-error` with its message and changes nothing:
  1. `parseAmount(field-amount)` must succeed. Otherwise show `messageFor(code)`.
  2. **Exact only:** every non-blank share field (after trim), in `listPeople()` order, must parse. Otherwise show `messageFor(code)` of the first failure. If all share fields are blank, show `messageFor("INVALID_SPLIT")`.
  3. Call `addExpense` / `updateExpense` with:
     - the description as typed;
     - the parsed cents;
     - paidBy;
     - the date value;
     - the receipt as typed;
     - the split: equal uses the checked ids in `listPeople()` order, and exact uses a map of the non-blank shares.

     A `LedgerError` shows `messageFor(err.code)`.
- **On success:** save. A new expense navigates to `#/`, and an edit navigates to `#/history`.
- **Edit screen for an unknown id:** the not-found screen.
- **Adding a person:** `add-person-name` (`<input>`) and `add-person-submit` (`<button>`).
  - Clicking the button calls `addPerson(value)`.
  - **On success:** save, add the new person as an option in `field-paid-by`, add their unchecked participant checkbox (or blank share input), and clear `add-person-name`. All other field values and checkbox states are kept.
  - **On `LedgerError`:** `form-error` shows `messageFor(code)`.
- `form-cancel`: an `<a href="#/">`.

#### Payment form (`#/payment/new`)
- **Fields:**
  - `field-from` and `field-to`: `<select>`s of all people (`value` = person id).
  - `field-amount`: `<input>`.
  - `field-date`: `<input type="date">`.
  - `field-note`: `<input>`.
- **Defaults:**
  - from is Celine's id and to is Elgine's id.
  - amount is `""`.
  - date is `todayLocal(now())`.
  - note is `""`.
- **Query prefill:**
  - A query `from` or `to` that is a known person id overrides the default.
  - Unknown ids are ignored.
  - A non-null `amountCents` prefills `centsToInput(amountCents)`.
- **`form-submit`:**
  1. `parseAmount` must succeed. Otherwise `form-error` shows `messageFor(code)`.
  2. Call `addSettlement({from, to, amountCents, date, note})`. A `LedgerError` shows `messageFor(err.code)`.
- **On success:** save and navigate to `#/`.
- `form-cancel`: an `<a href="#/">`.

#### Backup (`#/backup`)
- **Export:**
  - `export-text`: a `<textarea readonly>` whose `.value` equals `exportText(ledger)`.
  - `export-download`: an `<a>` with `download` = `exportFilename(deps.now())` and `href` = `"data:application/json;charset=utf-8," + encodeURIComponent(exportText(ledger))`.
- **Import inputs:**
  - `import-file`: `<input type="file" accept="application/json,.json">`. On `change`, the first selected file's `await file.text()` is placed into `import-text`. This is asynchronous and is the one exception to synchronous rendering.
  - `import-text`: a `<textarea>`.
- **`import-submit`** runs `parseBackup(import-text.value)`:
  - **Failure:** `form-error` shows `messageFor(code)` and nothing changes.
  - **Success:** show `import-confirm` containing the text `Replace all current data?`, with the buttons `import-confirm-yes` and `import-confirm-no`.
    - **Yes** replaces the in-memory ledger with the parsed one, saves, and navigates to `#/`.
    - **No** hides the confirmation and changes nothing.
- `back-link` is an `<a href="#/">`.

#### Not found
- `not-found` with the text `Page not found`, plus a `back-link` `<a href="#/">`.

#### `src/main.ts` and `index.html`
- `index.html` has `<meta name="viewport" content="width=device-width, initial-scale=1">` and `<div id="app"></div>`, and loads `/src/main.ts` as a module.
- `src/main.ts` calls `mountApp(document.getElementById("app")!, { store: window.localStorage, now: () => new Date() })`.
- The UI is usable at 375px width (phone-first layout). This is checked visually by the orchestrator, not by tests.

### Side effects (summary)
- Only `deps.store` (the key `STORAGE_KEY`) and `window.location.hash` are written.
- There are no network requests, no `alert`, `confirm` or `prompt`, and no timers needed for rendering.

## Acceptance Criteria

Unless stated otherwise, the DOM ACs use a fresh in-memory `KeyValueStore` fake, `now = () => new Date(2024, 2, 15, 10, 0)` (local Mar 15, 2024), a new `root` div appended to `document.body`, and `window.location.hash` set before `mountApp`. In a seeded store, Elgine = p1 and Celine = p2.

### Correct behavior: pure modules
- AC-1: `formatCents` gives `0→"$0.00"`, `5→"$0.05"`, `99→"$0.99"`, `100→"$1.00"`, `1250→"$12.50"`, `99999→"$999.99"`, `100000→"$1,000.00"`, `123456→"$1,234.56"`, `100000000→"$1,000,000.00"`, `-500→"-$5.00"`, and `-123456→"-$1,234.56"`.
- AC-2: `formatSignedCents` gives `1000→"+$10.00"`, `-500→"-$5.00"`, and `0→"$0.00"`.
- AC-3: `centsToInput` gives `1250→"12.50"`, `5→"0.05"`, `100→"1.00"`, and `100000000→"1000000.00"`.
- AC-4: `parseAmount` gives:
  - `"12"→1200`.
  - `"12.5"→1250`, `"12.50"→1250`, `"$12.50"→1250`, `" 12.50 "→1250`.
  - `"0.07"→7`, `"0.01"→1`, `"007"→700`.
  - `"1000000"→100000000`, `"1000000.00"→100000000`.
  - `"0.29"→29` (exact, no float error), `"1.10"→110`.

  Each returns `{ok:true, cents}`.
- AC-5: `todayLocal(new Date(2024, 0, 5, 23, 59))` gives `"2024-01-05"`, and `todayLocal(new Date(2024, 11, 31, 0, 0))` gives `"2024-12-31"`.
- AC-6: `formatDate` gives `"2024-03-05"→"Mar 5, 2024"`, `"2024-12-31"→"Dec 31, 2024"`, and `"2024-01-01"→"Jan 1, 2024"`.
- AC-7: `messageFor` returns exactly the table's string for every one of the 22 codes.
- AC-8: `parseRoute`:
  - `""`, `"#"` and `"#/"` give dashboard.
  - `"#/breakdown/p2/p1"` gives `{name:"breakdown", debtorId:"p2", creditorId:"p1"}`.
  - `"#/history"` gives history, and `"#/expense/new"` gives expense-new.
  - `"#/expense/e3/edit"` gives `{name:"expense-edit", expenseId:"e3"}`.
  - `"#/payment/new"` gives `{name:"payment-new", from:null, to:null, amountCents:null}`.
  - `"#/payment/new?to=p1&amount=3000&from=p2"` gives `{name:"payment-new", from:"p2", to:"p1", amountCents:3000}`.
  - `"#/backup"` gives backup.
- AC-9: `loadLedger` on an empty store returns `status:"ok"` and `seeded:true`, with people `[{p1,"Elgine"},{p2,"Celine"}]`, and the store now holds valid JSON under `STORAGE_KEY`. Calling it again returns `seeded:false` with the same people.
- AC-10: After adding an expense and calling `saveLedger`, `loadLedger` on the same store returns a ledger whose `listExpenses()` deep-equals the original. `saveLedger` returns `true`.
- AC-11: `parseBackup(exportText(L))` returns `ok:true`, and its ledger's `toJSON()` deep-equals `L.toJSON()`. `exportFilename(new Date(2024, 2, 15))` gives `"ingin-budget-backup-2024-03-15.json"`.

### Correct behavior: app
- AC-12: Mounting with an empty store at hash `""` renders `person-card-p1` before `person-card-p2` in document order. The toggles have the texts `Elgine` and `Celine`, both balances read `$0.00`, both `aria-expanded="false"`, and `person-details-p1` is absent.
- AC-13: The four `nav-*` links have the hrefs given in the contract.
- AC-14: Clicking `person-toggle-p1` makes `person-details-p1` present and sets `aria-expanded="true"`, while `person-details-p2` stays absent. Clicking it again removes `person-details-p1`.
- AC-15: Seed the store with Bob p3 and these entries:
  - Groceries 9000 paid by p1, equal p1/p2/p3.
  - Concert 12000 paid by p2, exact `{p1:7000, p2:5000}`.

  Then:
  - p1's balance reads `-$10.00`, because request is 3000+3000 and pay is 7000.
  - Expanded p1 has `pay-row-p1-p2` with href `#/breakdown/p1/p2`, `row-name` `Celine` and `row-amount` `$70.00`.
  - p1's request rows are `request-row-p1-p2` (`$30.00`) and then `request-row-p1-p3` (`$30.00`, `Bob`), in that order. Their hrefs are `#/breakdown/p2/p1` and `#/breakdown/p3/p1`.
  - There is no `person-card-p3`.
- AC-16: With no activity, expanded p1 shows `pay-empty-p1` with the text `Nothing to pay` and `request-empty-p1` with the text `Nothing to request`.
- AC-17: Breakdown at `#/breakdown/p2/p1`, with this data:
  - Groceries 9000 by p1 equal p1/p2/p3, date 2024-03-05, receipt `https://example.com/r1`.
  - Loan 5000 by p1 exact `{p2:5000}`, 2024-03-01.
  - A p2→p1 settlement of 2000 on 2024-03-10, note `venmo`.

  It shows:
  - Title `Celine owes Elgine` and total `$60.00`.
  - Items in the order `breakdown-item-e2`, `breakdown-item-e1`, `breakdown-item-s1`.
  - e2: `item-date` `Mar 1, 2024`, `item-label` `Loan`, `item-amount` `$50.00`, `item-detail` `Share of $50.00`, and no `item-receipt`.
  - e1: `item-receipt` href `https://example.com/r1`, target `_blank`, rel `noopener noreferrer`, text `Receipt`, plus `item-amount` `$30.00`.
  - s1: `item-label` `Payment`, `item-amount` `-$20.00`, `item-note` `venmo`.
  - `breakdown-pay-link` href `#/payment/new?from=p2&to=p1&amount=6000`, and `back-link` href `#/`.
- AC-18: A breakdown with no history (`#/breakdown/p1/p2` on a fresh ledger) shows total `$0.00` and `breakdown-empty` (`No history yet`), with no `breakdown-pay-link`.
- AC-19: **New expense, defaults and success.**
  - At `#/expense/new`, the fields default to: description `""`, paid-by `p1`, date `2024-03-15`, split `equal`, `field-participant-p1` and `-p2` checked.
  - Fill in description `Dinner` and amount `45.50`, then click `form-submit`.
  - Hash becomes `#/`, the dashboard is rendered, and p1's balance is `+$22.75`.
  - The store's JSON, loaded with `loadLedger`, has one expense with amount 4550 and shares `{p1:2275, p2:2275}`.
- AC-20: An exact split via the form: split `exact`, paid by p2, amount `90`, `field-share-p1` = `60`, `field-share-p2` = `30`. After submitting, `amountOwed("p1","p2")` in the stored ledger is 6000.
- AC-21: **Editing an expense.**
  - At `#/expense/e1/edit` for Groceries (9000 equal p1/p2/p3, receipt r1), the form shows description `Groceries`, amount `90.00`, paid-by `p1`, date as stored, receipt `https://example.com/r1`, and participants p1, p2 and p3 checked.
  - Change the amount to `60` and submit. The hash becomes `#/history`, and the stored expense e1 has amount 6000.
  - Editing an exact expense prefills `field-share-<id>` with `centsToInput` values and leaves non-participants `""`.
- AC-22: **Payment form.**
  - At `#/payment/new`, the defaults are from `p2`, to `p1`, amount `""`, date `2024-03-15`.
  - At `#/payment/new?from=p2&to=p1&amount=3000`, the amount field is `30.00`.
  - After an expense where p2 owes p1 3000, submitting the prefilled form navigates to `#/`. p2's balance becomes `$0.00`, and the stored ledger has a settlement p2→p1 of 3000.
- AC-23: **History.**
  - Data: e1 on 2024-03-05, e2 on 2024-03-01, s1 on 2024-03-05, e3 on 2024-03-05.
  - Row order is e3, e1, s1, e2.
  - The s1 row label is `Payment: Celine → Elgine`.
  - `history-edit-e1` has href `#/expense/e1/edit`, and there is no `history-edit-s1`.
- AC-24: In history, clicking `history-delete-e2` and then `history-confirm-yes-e2` removes `history-row-e2`. The stored ledger no longer has e2.
- AC-25: Clicking `history-delete-e2` and then `history-confirm-no-e2` leaves the row in place, removes `history-confirm-e2`, and leaves the stored data unchanged.
- AC-26: **Add person in the expense form.**
  - Type `Bob` in `add-person-name` with description `Taxi` already typed and `field-participant-p2` unchecked, then click `add-person-submit`.
  - `field-paid-by` now has an option `p3` with the text `Bob`.
  - `field-participant-p3` exists and is unchecked.
  - Description is still `Taxi`, `field-participant-p2` is still unchecked, and `add-person-name` is `""`.
  - The store contains Bob.
  - Bob does not get a dashboard card.
- AC-27: Switching `field-split-type` to `exact` (with `change`) shows `field-share-p1` and `field-share-p2` and removes the participant checkboxes, with description and amount kept. Switching back restores the checkboxes.
- AC-28: **Backup export.** `export-text.value` equals `exportText(ledger)`. `export-download` has `download` set to `ingin-budget-backup-2024-03-15.json`, and an `href` that starts with `data:application/json;charset=utf-8,`. `decodeURIComponent` of the remainder of the href equals `export-text.value`.
- AC-29: **Backup import.**
  - Paste a valid backup that has an extra expense into `import-text` and click `import-submit`.
  - `import-confirm` appears with the text `Replace all current data?`.
  - Click `import-confirm-yes`. The hash becomes `#/`, the dashboard reflects the imported data, and the store holds the imported ledger.
- AC-30: For `import-file`, a file with valid backup JSON is selected and `change` is dispatched. Once settled (tests may await), `import-text.value` equals the file content.
- AC-31: Data persists across mounts. Add an expense via the form, `unmount()`, then `mountApp` again with the same store. The dashboard shows the same balances.
- AC-32: `unmount()` empties `root`. A later `hashchange` doesn't render anything into it.
- AC-33: Clicking a dashboard row link's target (setting the hash to that href and dispatching `hashchange`) renders the breakdown screen.

### Invalid input / error behavior
- AC-34: `parseAmount` returns:
  - `""` and `"   "` → `EMPTY`.
  - `"$"` → `EMPTY`.
  - `"12.345"` and `"0.001"` → `TOO_MANY_DECIMALS`.
  - `"-5"`, `"1,000"`, `"abc"`, `".5"`, `"5."`, `"1.2.3"`, `"$$5"`, `"5$"` and `"1e3"` → `INVALID_FORMAT`.
  - `"0"`, `"0.00"` and `"$0"` → `ZERO`.
  - `"1000000.01"` → `TOO_LARGE`.
- AC-35: Submitting the new-expense form with amount `""` shows `form-error` with the text `Enter an amount.`. The hash stays `#/expense/new`, the store is unchanged, and there is no expense.
- AC-36: Valid amount, empty description → `form-error` reads `Description must be 1-200 characters.`, and nothing is saved.
- AC-37: A receipt of `javascript:alert(1)` → `Receipt link must start with http:// or https://.`.
- AC-38: An equal split with only the payer checked → `Split doesn't add up. Check the people and amounts.`.
- AC-39: Exact split errors:
  - All share fields blank → the INVALID_SPLIT message.
  - A share field of `abc` → `Enter an amount like 12.50.`.
  - Shares summing to 89.99 for amount 90 → the INVALID_SPLIT message.
- AC-40: Payment errors:
  - A payment form with from = to = p1 → `Choose two different people.`.
  - An amount exceeding what's owed → `That would make payments exceed what's owed.`.
  - Amount `12.345` → `Use at most 2 decimal places.`.
  - In every case nothing is saved and the hash is unchanged.
- AC-41: In history, deleting an expense whose debt was already settled (confirm yes) leaves the row in place. `form-error` reads `That would make payments exceed what's owed.`, and the store is unchanged.
- AC-42: Adding a person:
  - An empty name shows `Name must be 1-50 characters.`.
  - `elgine` shows `That name already exists.`.
  - In both cases no person is added.
- AC-43: Import rejects bad input without changing anything (no `import-confirm`, store and dashboard unchanged):
  - `not json` → `form-error` `That backup isn't valid.`.
  - `{"version":2}` → `That backup isn't valid.`.
  - A valid ledger JSON containing only `Bob` → `Backup must include Elgine and Celine.`.
- AC-44: Import followed by `import-confirm-no` hides the confirmation and leaves the store and in-memory data unchanged.
- AC-45: The not-found screen is shown for:
  - `#/nope`;
  - `#/history/`;
  - `#/breakdown/p1/p1`;
  - `#/breakdown/p1/p99`;
  - `#/expense/e99/edit`.

  Each shows `not-found` with the text `Page not found` and a `back-link` with href `#/`.
- AC-46: **Corrupt storage.**
  - Setting `STORAGE_KEY` to `{broken` and mounting shows `storage-error` with the text `That backup isn't valid.`. `storage-raw.value` is `{broken`, and the store value is still exactly `{broken` after mounting and after navigating (hashchange).
  - `storage-reset` followed by `storage-reset-no` leaves it unchanged.
  - `storage-reset` followed by `storage-reset-yes` reseeds and renders a dashboard with both cards at `$0.00`.
  - `loadLedger` also returns `corrupt`, without writing, for valid ledger JSON lacking Celine.
- AC-47: **Save failure.** Use a store whose `setItem` throws, but whose `getItem` returns a valid seeded ledger. Adding an expense via the form still navigates to `#/` and updates the in-memory balance, and `save-error` is shown with the text `Couldn't save on this device. Export a backup now.`. `saveLedger` with that store returns `false` and does not throw.

### Edge cases
- AC-48: **Script injection.** Add an expense with description `<img src=x onerror=alert(1)>` and person `<b>Bob</b>`. In breakdown and history, `item-label` / `row-label` have exactly that text, `row-name` reads `<b>Bob</b>`, and no `img` or `b` element exists inside `root`.
- AC-49: Amount boundaries via the form:
  - `0.01` passes amount parsing, but with the default equal split between p1 and p2 the ledger rejects it, so `form-error` shows the INVALID_SPLIT message (1 cent < 2 participants).
  - `0.01` with an exact split `field-share-p2` = `0.01`, paid by p1, is saved.
  - `0.02` with the default equal split is saved with shares of 1 cent each.
  - `1000000.00` is accepted.
  - `1000000.01` shows `Amount must be at most $1,000,000.00.`.
- AC-50: Description boundaries: 200 characters are accepted and 201 are rejected with the description message.
- AC-51: A large figure is shown correctly: one expense of 100000000 paid by p1, exact `{p2:100000000}`, gives p1's balance `+$1,000,000.00` and p2's balance `-$1,000,000.00`.
- AC-52: Unicode is shown unchanged: a person `Céline 💕` added via the form appears unchanged as option text, and a description `Bánh mì 🍜` appears unchanged in history.
- AC-53: Re-rendering preserves expansion. After expanding p1, dispatching `hashchange` with the hash still `#/` keeps `person-details-p1` present. Navigating to `#/history` and back to `#/` collapses it.
- AC-54: An imported backup where Elgine and Celine are not p1/p2 (for example, Bob created first so that Elgine = p2 and Celine = p3) shows the dashboard cards `person-card-p2` (Elgine) and then `person-card-p3` (Celine).
- AC-55: `breakdown-pay-link` is absent when the pair is fully settled (total `$0.00` with history present).
- AC-56: The receipt URL is stored trimmed. Entering `  https://example.com/x  ` gives an `item-receipt` href of `https://example.com/x`.

### Build checks (verified by test-reviewer by running commands, not by the tester)
- B-1: `npm run build` exits 0 and produces `dist/index.html`.
- B-2: `npx tsc --noEmit` exits 0.
- B-3: `index.html` contains the viewport meta tag and `<div id="app">`.
- B-4: The ledger test suite still passes unchanged.

## Out of scope
- Sync across devices, a backend, accounts/login, and Vercel deployment (next stage).
- Uploading or hosting receipt images (links only).
- Renaming or deleting people. Editing payments (delete and re-add instead).
- Visual design beyond a usable phone layout. Dark mode. Animations.
- Offline/PWA install support (the "Add to Home Screen" tip is optional text, not tested).
- Netting, other currencies, and percentage splits (same as the ledger spec).
- Browser end-to-end tests (Playwright). The orchestrator does one manual visual check in Chrome.
