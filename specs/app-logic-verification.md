# Spec: App logic verification (bill splitting, balances, receipt links)

## Goal
An independent, end-to-end test layer that proves the app's money logic is right: bills are split correctly, balances and Pay/Request lists are assigned to the right people, and receipt links reach the right breakdown rows unchanged. It cross-checks the ledger, the UI (local mode and sync mode) and the server against a **reference model written separately inside the tests**, using fixed worked examples and seeded random sequences. No new product features: this spec adds tests, and the developer only fixes bugs these tests expose.

## Interface Contract

### What is being tested (existing public surface; read these specs)
- `specs/ledger-core.md`: `Ledger` from `src/ledger.ts`.
- `specs/dashboard-ui.md`: `mountApp` in local mode (`src/ui/app.ts`), `formatCents`, storage helpers.
- `specs/shared-storage.md`: `handleRequest` (`server/handler.ts`), `createApi` (`src/ui/api.ts`), `mountApp` in sync mode.

### Test command and layout
- **Test command:** `npm test`.
- **Tester-owned:** `tests/logic/` only (new). Suggested files: `reference-model.ts` (no tests, the oracle), `rng.ts`, `ledger-properties.test.ts`, `scenario-ledger.test.ts`, `scenario-ui.test.ts`, `scenario-server.test.ts`, `scenario-two-phones.test.ts`. Existing files under `tests/` are not modified.
- **Developer-owned:** no new files. The developer edits existing implementation files only to fix a bug that these tests prove, and never edits tests.
- DOM test files start with the two `@vitest-environment` lines used in `specs/dashboard-ui.md`. Ledger, server and client-API tests run in plain Node.
- Total added runtime must stay under 15 seconds.

### Reference model (the oracle; the tester implements it from these rules without reading `src/`)
State: people list, expenses (id, paidBy, amountCents, shares map, receiptUrl, date, creation order), settlements (from, to, amountCents, date).
- **Equal split** of `amount` among `participants` (array order matters): `base = floor(amount / n)`, `r = amount % n`. If the payer is among the participants: payer gets `base + r`, all others `base`. Otherwise the first `r` participants in array order get `base + 1` and the rest `base`.
- **Exact split:** shares as given; they must sum to `amount`.
- **Debt:** every participant `x` other than the payer owes the payer `shares[x]`.
- `owed(d, c)` = sum of `shares[d]` over expenses paid by `c`, minus sum of settlements `d → c`. A change (add settlement, update or delete expense) that would make any `owed(a, b)` negative is rejected.
- **Summary of person `p`:** `pay` = every `q` with `owed(p, q) > 0`; `request` = every `q` with `owed(q, p) > 0`; each list sorted by amount descending then by `q`'s creation order; totals are sums; `balance = requestTotal - payTotal`. Debts are never netted.
- **Breakdown(d, c):** one expense item per expense paid by `c` whose shares include `d`, one settlement item per settlement `d → c`; sorted by date ascending, ties by creation order (expenses and settlements share one counter, an edited expense keeps its original position); total = `owed(d, c)`.
- **Receipt:** an expense stores its receipt URL trimmed (`null` if blank). Every expense item in a breakdown carries exactly that expense's receipt URL. Settlement items carry none.

### Random sequences (property tests)
- Deterministic PRNG (`mulberry32`) with seeds `1..300`; each seed builds a sequence of 5-40 operations on a ledger with 2-6 people. A failure message must include the seed.
- Operations drawn at random: add person; add equal-split expense (random payer, random participants with the payer in or out, random order, amounts biased toward remainder cases such as `n*k+1`, `n*k+n-1`, and amounts equal to the participant count); add exact-split expense; update a random expense (new amount/payer/participants/receipt); delete a random expense; add a settlement of a random amount in `1..owed`; delete a random settlement. Receipts are randomly absent, `"  https://example.com/<n>  "` or `"http://localhost:3000/<n>"`.
- After **every** operation the tester applies the same operation to the reference model. If the model says it must be rejected (an overpayment), the real ledger must throw `OVERPAYMENT` and stay byte-identical.

## Acceptance Criteria

### Invariants over random sequences (checked after every operation, AC-1 to AC-12)
- AC-1 (share conservation): for every expense, the sum of `shares` equals `amountCents` and every share is an integer >= 1.
- AC-2 (equal-split rule): for every equal-split expense, shares match the reference model's rule exactly: payer in the split gets `base + r` and the others `base`; payer outside gets `+1` for the first `r` participants in array order; the largest and smallest share differ by at most 1, except the payer-in case where the payer's share exceeds the others' by exactly `r`.
- AC-3 (debt matrix equals oracle): `amountOwed(a, b)` equals the model's `owed(a, b)` for every ordered pair of distinct people, and is never negative.
- AC-4 (money is conserved): the sum of `balanceCents` over all people is exactly 0.
- AC-5 (pair symmetry): for every pair `a != b`, `a`'s `pay` entry for `b` has the same amount as `b`'s `request` entry for `a`, and one is absent exactly when the other is.
- AC-6 (summary equals oracle): each person's `pay` and `request` lists, order included, totals and `balanceCents` equal the model's summary; `balanceCents === requestTotalCents - payTotalCents`.
- AC-7 (breakdown equals oracle): for every ordered pair, `getBreakdown` has the model's items in the model's order, `totalCents` equal to `amountOwed`, and no expense or settlement appears twice or is missing.
- AC-8 (receipts reach breakdown rows): for every expense item in every breakdown, `receiptUrl` equals `getExpense(expenseId).receiptUrl`; blank receipts are `null`; stored receipts have no leading or trailing whitespace; settlement items have no `receiptUrl` property.
- AC-9 (failed operations change nothing): after each rejected or deliberately invalid operation (random invalid amounts, unknown ids, overpayments, bad dates, bad URLs, bad splits), `JSON.stringify(ledger.toJSON())` is identical to before and the next id of each kind is unchanged.
- AC-10 (persistence mid-sequence): at random points, replacing the ledger with `Ledger.fromJSON(JSON.parse(JSON.stringify(ledger.toJSON())))` and continuing the same remaining operations produces identical results (including ids) to the ledger that was not restored.
- AC-11 (order independence): for a set of expenses only (no settlements), adding them in any order gives the same `amountOwed` matrix.
- AC-12 (undo): adding an expense and then deleting it, or adding a settlement and then deleting it, returns `toJSON()` data identical apart from the id counters, and an identical `amountOwed` matrix and summaries.

### Fixed worked example, ledger level (Scenario A, AC-13 to AC-22)
Build in this order with people `Elgine`=p1, `Celine`=p2, `Bob`=p3, `Dana`=p4:

| id | description | amount | paid by | split | date | receipt |
|---|---|---|---|---|---|---|
| e1 | Groceries | 9001 | p1 | equal `[p1,p2,p3]` | 2024-03-01 | `https://example.com/r1` |
| e2 | Concert | 12000 | p2 | exact `{p1:7000, p2:5000}` | 2024-03-02 | none |
| e3 | Taxi | 1001 | p3 | equal `[p2,p1]` | 2024-03-03 | `https://example.com/r3` |
| e4 | Gift | 10000 | p1 | equal `[p2,p3,p4]` | 2024-03-04 | `"  https://example.com/r4  "` |
| e5 | Rent | 100000 | p2 | equal `[p1,p2]` | 2024-03-05 | none |

Then settlements: `s1` = p2 → p1, 2000, 2024-03-06, note `"venmo"`; `s2` = p1 → p2, 10000, 2024-03-07, no note.

- AC-13 (shares): e1 `{p1:3001,p2:3000,p3:3000}`; e2 `{p1:7000,p2:5000}`; e3 `{p2:501,p1:500}` (payer outside, first in array gets the extra cent); e4 `{p2:3334,p3:3333,p4:3333}` (payer outside, first in array gets the extra cent); e5 `{p1:50000,p2:50000}`. e4's stored `receiptUrl` is `"https://example.com/r4"`; e2's and e5's are `null`.
- AC-14 (who owes whom, in cents): `amountOwed(p1,p2)=47000`, `(p2,p1)=4334`, `(p1,p3)=500`, `(p3,p1)=6333`, `(p2,p3)=501`, `(p4,p1)=3333`; every other ordered pair is 0.
- AC-15 (no netting): `(p1,p2)=47000` and `(p2,p1)=4334` both exist side by side; p1's `pay` has an entry for p2 and p1's `request` has an entry for p2.
- AC-16 (Elgine p1): `pay = [{p2,47000},{p3,500}]`, `request = [{p3,6333},{p2,4334},{p4,3333}]`, `payTotal 47500`, `requestTotal 14000`, `balance -33500`.
- AC-17 (Celine p2): `pay = [{p1,4334},{p3,501}]`, `request = [{p1,47000}]`, `payTotal 4835`, `requestTotal 47000`, `balance 42165`.
- AC-18 (Bob p3 and Dana p4): Bob `pay = [{p1,6333}]`, `request = [{p2,501},{p1,500}]`, `payTotal 6333`, `requestTotal 1001`, `balance -5332`. Dana `pay = [{p1,3333}]`, `request = []`, `balance -3333`. The four balances add up to 0.
- AC-19 (breakdown p2 owes p1): `totalCents 4334` and items in this order: expense e1 (`shareCents 3000`, `expenseAmountCents 9001`, receipt `https://example.com/r1`), expense e4 (`shareCents 3334`, `expenseAmountCents 10000`, receipt `https://example.com/r4`), settlement s1 (`amountCents 2000`, note `venmo`).
- AC-20 (more breakdowns): `(p1,p2)`: total 47000, items e2 (7000, no receipt), e5 (50000, no receipt), s2 (10000, note `null`). `(p3,p1)`: total 6333, items e1 (3000, r1), e4 (3333, r4). `(p4,p1)`: total 3333, item e4 (3333, r4). `(p1,p3)`: total 500, item e3 (500, `https://example.com/r3`). `(p2,p3)`: total 501, item e3 (501, r3). `(p3,p2)` and `(p1,p4)`: total 0, no items.
- AC-21 (edits that change debts): updating e1 to amount 9003 (same payer, participants, date, receipt) gives shares `{p1:3001,p2:3001,p3:3001}`, `amountOwed(p2,p1)=4335` (3001 + 3334 - 2000), `amountOwed(p3,p1)=6334`, and the sum of all balances stays 0.
- AC-22 (edits that must not change debts, and blocked edits):
  - Updating e1 to amount 9002 gives `p1` share 3002 and leaves every `amountOwed` identical to AC-14 (the payer's own extra cents never create a debt).
  - `deleteExpense("e5")` throws `OVERPAYMENT` (p1 would owe p2 less than the 10000 already paid) and changes nothing. After `deleteSettlement("s2")`, deleting e5 succeeds and `amountOwed(p1,p2)=7000`.
  - Deleting e4 succeeds: `amountOwed(p2,p1)=1000`, `(p3,p1)=3000`, `(p4,p1)=0`, and Dana's `pay` is empty.
  - Changing e1's payer to p3 (same amount and participants) gives shares `{p1:3000,p2:3000,p3:3001}`, `amountOwed(p1,p3)=3500`, `(p2,p3)=3501`, `(p3,p1)=3333`, and `(p2,p1)=1334`.

### Receipt links, ledger and server level (AC-23 to AC-27)
- AC-23: A receipt survives `toJSON`, `JSON.stringify`, `JSON.parse` and `fromJSON` unchanged, for every expense of Scenario A, and `getBreakdown` after restore still shows each expense's link.
- AC-24 (accepted): `https://example.com/r`, `http://localhost:3000/r`, `HTTP://EXAMPLE.COM/R` (stored exactly as typed), `https://bücher.example/收据?id=1&x=%20` and a 2048-character URL are accepted and returned character-for-character after trimming surrounding spaces.
- AC-25 (rejected, nothing changes): `javascript:alert(1)`, `data:text/html,hi`, `file:///etc/passwd`, `ftp://example.com/x`, `//example.com/r`, `example.com/r`, `https://`, `https://exa mple.com`, a 2049-character URL, and the number 42 throw `INVALID_URL` and leave `toJSON()` identical.
- AC-26 (receipt belongs to the expense, not the people): all debtors of one expense show the same link in their breakdowns; updating the receipt changes it in every one of those breakdowns and no others; clearing it (`""`) removes it everywhere; a settlement never shows a link.
- AC-27 (through the server): replaying Scenario A through `handleRequest` (`POST` actions against an in-memory store, passcode `correct-horse-battery`) yields final data deep-equal to the local Scenario A ledger's `toJSON()`, with versions increasing by exactly 1 per successful call; the stored e4 receipt is the trimmed `https://example.com/r4`; `POST addExpense` with receipt `javascript:alert(1)` returns 422 `INVALID_URL` and the version does not change.

### UI, local mode (AC-28 to AC-36)
Mount `mountApp` without `api`, with a store preloaded with Scenario A's `toJSON()` under the storage key (`now = () => new Date(2024, 2, 15, 10, 0)`).
- AC-28 (balances on the dashboard): `person-balance-p1` reads `-$335.00` and `person-balance-p2` reads `+$421.65`; there are exactly two person cards (Elgine, then Celine) and none for Bob or Dana.
- AC-29 (Elgine's lists): after expanding p1: rows `pay-row-p1-p2` (`Celine`, `$470.00`, href `#/breakdown/p1/p2`) and `pay-row-p1-p3` (`Bob`, `$5.00`); request rows in this order: `request-row-p1-p3` (`Bob`, `$63.33`, href `#/breakdown/p3/p1`), `request-row-p1-p2` (`Celine`, `$43.34`), `request-row-p1-p4` (`Dana`, `$33.33`).
- AC-30 (Celine's lists): after expanding p2: `pay-row-p2-p1` (`Elgine`, `$43.34`), `pay-row-p2-p3` (`Bob`, `$5.01`); `request-row-p2-p1` (`Elgine`, `$470.00`); no other rows.
- AC-31 (breakdown screen): `#/breakdown/p2/p1` shows title `Celine owes Elgine`, total `$43.34`; items `breakdown-item-e1` (`$30.00`, detail `Share of $90.01`, receipt href `https://example.com/r1`), `breakdown-item-e4` (`$33.34`, `Share of $100.00`, receipt href `https://example.com/r4`), `breakdown-item-s1` (`-$20.00`, note `venmo`), in that order; `breakdown-pay-link` href is `#/payment/new?from=p2&to=p1&amount=4334`.
- AC-32 (receipt links are safe and exact): every `item-receipt` has `target="_blank"`, `rel="noopener noreferrer"`, text `Receipt`, and `getAttribute("href")` exactly equal to the stored URL; expense items with no receipt (e2, e5) have no `item-receipt`.
- AC-33 (receipts reach every debtor): `#/breakdown/p3/p1` and `#/breakdown/p4/p1` both show the e4 link `https://example.com/r4`; `#/breakdown/p1/p3` and `#/breakdown/p2/p3` both show the e3 link `https://example.com/r3`.
- AC-34 (built only through the forms): starting from an empty seeded store, the tester drives the UI only: add Bob in the expense form; add expense `Groceries`, amount `90.01`, paid by Elgine, equal Elgine/Celine/Bob, receipt `" https://example.com/g "`; add expense `Concert`, amount `120`, paid by Celine, exact Elgine `70` and Celine `50`, no receipt; add a payment Celine → Elgine `20`, note `venmo`. Then: Elgine's balance reads `-$30.00` and Celine's `+$60.00`; Elgine's request rows are `$10.00` (Celine) and `$30.00` (Bob) in the order Bob `$30.00`, then Celine `$10.00`; Elgine's pay row for Celine is `$70.00`; the breakdown Celine → Elgine totals `$10.00`; Bob → Elgine shows the same receipt link `https://example.com/g` with `$30.00`.
- AC-35 (editing through the form): editing Groceries to amount `90.03` (shares 3001 each) changes Celine → Elgine's breakdown share to `$30.01` and total to `$10.01`, and Bob → Elgine's to `$30.01`; the dashboard shows Elgine `-$29.98` and Celine `+$59.99`, and Bob's debt of `$30.01` (the Bob → Elgine breakdown total) brings the three people's balances (`-$29.98`, `+$59.99`, `-$30.01`) to a sum of `$0.00`. Changing its receipt to `https://example.com/g2` updates both breakdowns; clearing it removes both links.
- AC-36 (rejected receipts in the form): entering `javascript:alert(1)`, `ftp://x.test/r` or `not a url` shows `Receipt link must start with http:// or https://.`, saves nothing and keeps the typed values. A receipt of `https://example.com/?q="><img src=x onerror=alert(1)>` is accepted, `getAttribute("href")` on the breakdown link equals it exactly, and no `img` element exists anywhere under the root.

### Client + server together, "two phones" (AC-37 to AC-41)
Wire two sync-mode apps (`root A`, `root B`, each with its own `localStorage` fake and its own `createApi`) to one in-memory `LedgerStore` through `handleRequest`: the `fetch` given to `createApi` builds `new Request("https://example.test" + url, init)` and returns `handleRequest(...)`. Passcode `correct-horse-battery` entered on both.
- AC-37: Both phones start at `$0.00` for Elgine and Celine.
- AC-38: On phone A add `Groceries`, `90.01`, paid by Elgine, equal Elgine/Celine, receipt `https://example.com/g`. Phone A then shows Elgine `+$45.00` and Celine `-$45.00` (shares 4501 / 4500, Celine owes 4500). Phone B still shows `$0.00` until it refreshes.
- AC-39: Phone B clicks `sync-refresh`: it shows `+$45.00` / `-$45.00`, and its breakdown Celine → Elgine shows the Groceries row with receipt href `https://example.com/g` and total `$45.00`.
- AC-40: Phone B records a payment Celine → Elgine of `20.00` (note `cash`): B shows `+$25.00` / `-$25.00`. Phone A, after a `visibilitychange` to visible, shows the same.
- AC-41 (no lost update): with both phones holding the same data, phone A submits `Taxi` `10.00` paid by Celine equal Elgine/Celine (Elgine owes Celine 500) and phone B submits `Coffee` `6.00` paid by Elgine equal Elgine/Celine (Celine owes Elgine 300) **before either response is awaited**; after both finish and both phones refresh, the stored ledger contains both new expenses (one each of those descriptions), and both phones show Elgine `+$23.00` and Celine `-$23.00` (Celine owes Elgine `$28.00`, Elgine owes Celine `$5.00`, not netted in the lists).

### Bad input, UI numbers (AC-42 to AC-45)
- AC-42: Amount text through the forms: `0.1`, `0.10`, `$0.10` all give 10 cents; `1e2`, `1,000`, `-5`, `12.345`, `.5`, `5.`, `0`, `0.00` are rejected with the messages in `specs/dashboard-ui.md` and nothing is saved.
- AC-43 (cent-exact money): amounts `0.29`, `1.10`, `19.99`, `100.01`, `999999.99` entered through the expense form and split equally between Elgine and Celine (paid by Elgine) give Celine a debt of `floor(cents / 2)` and Elgine the extra cent; displayed amounts equal `formatCents` of the stored cents and never show floating-point noise such as `0.29000000000000004`.
- AC-44: An exact split whose shares add up to one cent more or less than the amount is rejected (`Split doesn't add up. Check the people and amounts.`) and nothing is saved.
- AC-45: An equal split among a person set that excludes the payer works (payer owes nothing, participants owe the shares, first participants in the order of the people list get the extra cents); it is verified through the form with Bob as payer (amount `10.01` among Elgine and Celine: Elgine owes Bob `$5.01`, Celine owes Bob `$5.00`, because the form passes participants in the people-list order).

### Edge cases
- AC-46: Big and small: one expense of 100000000 cents paid by p1, exact `{p2:100000000}` gives Elgine `+$1,000,000.00` and Celine `-$1,000,000.00` in the UI, with the ledger summary at exactly 100000000 / -100000000.
- AC-47: A person who is only a payer of one expense and a debtor of nothing appears with only `request` rows; a person who only owes appears with only `pay` rows; a person fully settled shows both lists empty with balance `$0.00`, and their breakdown still lists history with total `$0.00` and no `breakdown-pay-link`.
- AC-48: Unicode names and descriptions (`Céline 💕`, `Bánh mì 🍜`) and receipts with percent-encoding or non-ASCII hosts survive ledger, UI and server round trips unchanged.

### Build checks (by the test-reviewer, not the tester)
- B-1: All earlier tests (258 plus the shared-storage tests) and the new `tests/logic/` tests pass with `npm test`.
- B-2: The reference model in `tests/logic/` does not import anything from `src/` or `server/` (so it is independent), and contains its own implementation of the rules above.
- B-3: Mutation checks show the logic tests detect at least: remainder given to the wrong person, a payer's own share counted as a debt, netting, summary sort-order change, balance sign flipped, breakdown total off by one, receipt of another expense shown, receipt not trimmed, receipt dropped on update, settlement subtracted from the wrong pair, lost update in the server retry loop.

## Out of scope
- New features, UI changes, other currencies, percentage splits.
- Real Redis or network access (the in-memory store and `handleRequest` stand in).
- Visual layout (covered by the design spec).
