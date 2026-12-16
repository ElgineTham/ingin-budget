# Spec: Pairwise netting

## Goal
Between any two people, combine both directions into one amount, so "Celine owes Elgine $30" and "Elgine owes Celine $10" become "Celine owes Elgine $20". Recording that one net payment then settles the pair completely. Every pair is netted on its own (Elgine–Celine, Elgine–Katrina, Celine–Bob, ...); debts are never moved between people. The breakdown still lists every expense and payment from both sides, so the net number is always explained. Stored data does not change; only how amounts are calculated.

**Supersedes** the "no netting" rule of `specs/ledger-core.md`. All other earlier specs stay valid except where listed under Supersedes.

## Interface Contract

### Files
- **Developer-owned:** `src/ledger.ts`, `src/ui/app.ts`, `src/style.css` (any file under `src/` if needed). No change to `server/` or `api/` is expected.
- **Tester-owned:** `tests/`. New files such as `tests/ledger-netting.test.ts`, `tests/ui-netting.test.ts`. The independent reference model in `tests/logic/` must be updated to the new rule.
- **Existing tests:** keep passing except those that check behavior listed under Supersedes. The tester may update only those, and must list each changed or deleted test with the reason.
- **Test command:** `npm test`. Also `npx tsc --noEmit` and `npm run build` must exit 0.

### Part 1: Ledger (`src/ledger.ts`)

#### Definitions (for distinct known people `a`, `b`)
- `shareOf(a, b)` = sum of `shares[a]` over all expenses with `paidBy == b` (what `a` owes `b` from `b`'s bills).
- `paid(a, b)` = sum of `amountCents` over settlements with `from == a` and `to == b`.
- `net(a, b)` = `shareOf(a, b) − shareOf(b, a) − paid(a, b) + paid(b, a)`. Always `net(a, b) == −net(b, a)`.

#### Changed methods
- `amountOwed(debtorId, creditorId)` = `max(0, net(debtorId, creditorId))`. At most one of `amountOwed(a,b)` and `amountOwed(b,a)` is non-zero. Errors unchanged (`UNKNOWN_PERSON`, `SAME_PERSON`).
- `getSummary(personId)`: `pay` and `request` use the new `amountOwed`, so each other person appears in **at most one** of the two lists. Sorting, totals and errors unchanged.
  - **Invariant:** `balanceCents` for every person is exactly the same as under the old rule (netting only moves amounts between `pay` and `request` of the same pair).
- `addSettlement(input)`: validation order unchanged; the last check is now `amountCents <= amountOwed(from, to)` with the netted `amountOwed`, else `OVERPAYMENT`.
- `updateExpense` and `deleteExpense`: **the `OVERPAYMENT` check (rule 7 of expense validation) is removed.** A change that makes past payments larger than what's now owed is allowed; the difference simply shows up as the other person owing it back. All other validation unchanged.
- `deleteSettlement`: unchanged (only `UNKNOWN_SETTLEMENT`).
- `Ledger.fromJSON`: no longer rejects data because payments exceed debts (any otherwise-valid data loads). All other checks unchanged; data format and `version` unchanged.

#### Breakdown
`BreakdownItem` gains fields (existing fields keep their meaning):
```ts
export type BreakdownItem =
  | { kind: "expense"; expenseId: string; date: string; description: string;
      expenseAmountCents: number; shareCents: number; receiptUrl: string | null; note: string | null;
      paidBy: string;        // who paid this expense: the creditor or the debtor of the breakdown
      effectCents: number }  // +shareCents if paidBy == creditorId, −shareCents if paidBy == debtorId
  | { kind: "settlement"; settlementId: string; date: string; amountCents: number; note: string | null;
      from: string; to: string;
      effectCents: number }; // −amountCents if from == debtorId, +amountCents if from == creditorId
```
`getBreakdown(debtorId, creditorId)` (errors unchanged):
- `items`, sorted as before (date ascending, ties by global creation order):
  - an expense item for every expense paid by the **creditor** with the debtor in its shares (`shareCents = shares[debtorId]`);
  - an expense item for every expense paid by the **debtor** with the creditor in its shares (`shareCents = shares[creditorId]`);
  - a settlement item for every settlement between the two, in **either** direction.
- `totalCents = net(debtorId, creditorId)` = sum of all `effectCents`. **It may be negative** (when the creditor actually owes the debtor). It equals `amountOwed(debtorId, creditorId)` whenever that is greater than 0.
- Expenses paid by a third person, and settlements with anyone else, never appear.

### Part 2: UI (`src/ui/app.ts`, `src/style.css`)

#### Dashboard
No new elements. Pay and Request rows come from `getSummary` as before, so each pair now shows in only one column, with the net amount.

#### Breakdown screen (`#/breakdown/<d>/<c>`)
- **Direction:** if `getBreakdown(d, c).totalCents < 0`, the screen renders exactly as `#/breakdown/<c>/<d>` would (title, total, items, pay link), without changing the URL hash. So the title always names the person who actually owes, and the total is never negative.
- `breakdown-explain` (**supersedes** the old text): `Plus is in <Debtor>'s favor, minus is in <Creditor>'s favor. Together they make what <Debtor> owes.`
- `breakdown-settled` (new): a `<p>` directly after `breakdown-explain`, present only when `totalCents == 0` **and** there is at least one item. Text: `All settled.`
- Every `breakdown-item-<id>` gets `data-effect="plus"` (when `effectCents > 0`) or `data-effect="minus"` (when `effectCents < 0`). `data-effect` follows the ledger's `effectCents` (effect on what the debtor owes); the **displayed sign is the opposite** (revised after the user's review): an item that increases what the debtor owes is shown with `-`, an item that reduces it is shown with `+`. So the displayed amounts add up to minus the total, from the debtor's point of view.
- **Expense items** (**supersedes** the round-1 texts):
  - `item-detail` is always `Share of <formatCents(expenseAmountCents)>, paid by <Payer name>`.
  - Paid by the creditor (`effectCents > 0`): `item-amount` is `"-" + formatCents(shareCents)`.
  - Paid by the debtor (`effectCents < 0`): `item-amount` is `"+" + formatCents(shareCents)`.
- **Settlement items:**
  - From the debtor to the creditor: `item-label` is `Payment`, `item-amount` is `"+" + formatCents(amountCents)`.
  - From the creditor to the debtor: `item-label` is `Payment from <Creditor>`, `item-amount` is `"-" + formatCents(amountCents)`.
- **Style:**
  - All expense amounts use the normal text color (Ink); the round-1 Muted rule for minus items is removed.
  - Settlement items keep the `--payment` color.
  - No new colors.
- `breakdown-pay-link`: unchanged rule (present only when the displayed total is greater than 0, with the displayed debtor, creditor and amount).

#### Payment form
`payment-hint` keeps its texts; it uses the netted `amountOwed`, so it shows the net amount.

## Acceptance Criteria
Setup unless stated: `p1` Elgine, `p2` Celine, `p3` Katrina, all dates `2024-03-01`.
- e1 is 6000, paid by p1, equal split [p1, p2].
- e2 is 2000, paid by p2, equal split [p1, p2].

### Correct behavior
- AC-1: `amountOwed("p2","p1") === 2000` and `amountOwed("p1","p2") === 0`.
- AC-2: `getSummary("p1")` gives `request` `[{p2, 2000}]`, `pay` `[]`, and `balanceCents` 2000. `getSummary("p2")` gives `pay` `[{p1, 2000}]`, `request` `[]`, and `balanceCents` −2000.
- AC-3: `getBreakdown("p2","p1")` has `totalCents` 2000 and items in this order:
  - e1: `shareCents` 3000, `paidBy` p1, `effectCents` +3000;
  - e2: `shareCents` 1000, `paidBy` p2, `effectCents` −1000.

  All other fields are as before (including `note` and `receiptUrl`).
- AC-4: `getBreakdown("p1","p2")` has `totalCents` −2000, the same two items, and `effectCents` −3000 for e1 and +1000 for e2.
- AC-5: `addSettlement({from:"p2", to:"p1", amountCents:2000})` succeeds.
  - Both `amountOwed` directions are then 0, and neither person appears in the other's `pay` or `request`.
  - `getBreakdown("p2","p1")` has `totalCents` 0 and three items. The settlement item has `from` p2, `to` p1 and `effectCents` −2000.
- AC-6: **Pairs stay separate.** Add these:
  - e3: 3000, paid by p1, equal [p1, p3];
  - e4: 1000, paid by p3, equal [p1, p3].

  Then:
  - `amountOwed("p3","p1") === 1000` and `amountOwed("p1","p3") === 0`.
  - The p1–p2 amounts are unchanged at 2000.
  - `getBreakdown("p2","p1")` contains no e3 or e4.
  - `getSummary("p1").request` is `[{p2,2000},{p3,1000}]`.
- AC-7: **Third-party expense.** Add e5: 900, paid by p3, equal [p1, p2, p3].
  - p1 and p2 each owe p3 300, so `amountOwed("p1","p3") == 0` and `amountOwed("p3","p1") == 700` (with AC-6 data).
  - The p1–p2 net is unaffected.
  - e5 is not in `getBreakdown("p2","p1")`.
- AC-8: **Balance invariant.** For the full scenario in `specs/app-logic-verification.md` (Scenario A), replayed in the order people, e1, s1, e2, e3, e4, e5, s2 (same ids, dates and data; s1 must come before e2..e5 because under netting Celine no longer owes Elgine anything after the rent, so the original order would reject s1 with OVERPAYMENT), every person's `balanceCents` is exactly the same as before this change: Elgine −33500, Celine +42165, Bob −5332, Dana −3333. For every pair, at most one direction is non-zero, and `amountOwed(a,b) − amountOwed(b,a) == net(a,b)` computed by the definitions.
- AC-9: **Edits that flip a pair.** From AC-5 (p2 paid p1 2000), `deleteExpense("e1")` succeeds with no OVERPAYMENT.
  - Afterwards `amountOwed("p1","p2") === 3000` (Elgine owes Celine e2's 1000 plus the 2000 Celine paid).
  - `amountOwed("p2","p1") === 0`.
  - `getBreakdown("p1","p2").totalCents === 3000`.
- AC-10: **Partial payment.** From the base setup, `addSettlement({from:"p2", to:"p1", amountCents:500})` leaves `amountOwed("p2","p1") === 1500`.
- AC-11: **fromJSON:** `Ledger.fromJSON(L.toJSON())` after AC-9 loads and gives identical results. Data saved before this change, in the old format, loads unchanged.
- AC-12: **UI dashboard.** With the base setup in local mode, expanding Elgine shows `request-row-p1-p2` with `$20.00` and no `pay-row-p1-p2`. Expanding Celine shows `pay-row-p2-p1` with `$20.00` and no `request-row-p2-p1`.
- AC-13: **UI breakdown.** `#/breakdown/p2/p1` shows:
  - title `Celine owes Elgine`, total `$20.00`;
  - `breakdown-explain` reading `Plus is in Celine's favor, minus is in Elgine's favor. Together they make what Celine owes.`;
  - `breakdown-item-e1`: `data-effect="plus"`, amount `-$30.00`, detail `Share of $60.00, paid by Elgine`;
  - `breakdown-item-e2`: `data-effect="minus"`, amount `+$10.00`, detail `Share of $20.00, paid by Celine`;
  - `breakdown-pay-link` with href `#/payment/new?from=p2&to=p1&amount=2000`.
- AC-14: **Reversed URL.** `#/breakdown/p1/p2` (net negative) renders the same title, total, items and pay link as `#/breakdown/p2/p1`, and the hash stays `#/breakdown/p1/p2`.
- AC-15: **Settled.** After paying the net (AC-5, done through the payment form or the store), `#/breakdown/p2/p1`:
  - shows total `$0.00` and `breakdown-settled` with `All settled.`;
  - has no `breakdown-pay-link`;
  - lists the three items, and the payment item has label `Payment`, amount `+$20.00` and `data-effect="minus"`.

  The dashboard shows neither p2 under Elgine nor p1 under Celine.
- AC-16: **Partial payment in the UI.** After the AC-10 settlement (p2→p1 500), expanding Elgine shows `request-row-p1-p2` `$15.00`, and `#/breakdown/p2/p1` shows total `$15.00` with the payment item `+$5.00` and no `breakdown-settled`.
- AC-17: **Payment hint.** With the base setup, the payment form (default from Celine to Elgine) shows `Celine owes Elgine $20.00 right now.`. Switching to from Elgine to Celine shows `Elgine doesn't owe Celine anything right now.`

### Invalid input / error behavior
- AC-18: With the base setup, `addSettlement` p2→p1 for 2001 gives `OVERPAYMENT`, and 2000 succeeds (boundary).
- AC-19: With the base setup, `addSettlement` p1→p2 for 1 gives `OVERPAYMENT`, because the netted `amountOwed("p1","p2")` is 0. The ledger is unchanged and no id is consumed.
- AC-20: `amountOwed` and `getBreakdown` errors are unchanged: unknown id gives `UNKNOWN_PERSON`, and the same id gives `SAME_PERSON`.

### Edge cases
- AC-21: **Creditor→debtor payment item.** Data: e1 (p2 owes p1 3000), then settlement p2→p1 3000, then e2 (p1 owes p2 1000).
  - Net is Elgine owes Celine 1000.
  - `#/breakdown/p1/p2` shows total `$10.00` and items e1, s1, e2 in date and creation order:
    - e1: `data-effect="minus"`, amount `+$30.00`, detail `Share of $60.00, paid by Elgine`;
    - s1: label `Payment from Celine`, amount `-$30.00`, `data-effect="plus"`;
    - e2: `data-effect="plus"`, amount `-$10.00`, detail `Share of $20.00, paid by Celine`.
- AC-22: **Exactly equal both ways.** e1 is 2000 paid by p1 equal [p1,p2], and e2 is 2000 paid by p2 equal [p1,p2]. Both `amountOwed` directions are 0, and neither appears in `pay` or `request`. `#/breakdown/p2/p1` shows `$0.00` and `All settled.`
- AC-26: **User's example (revised display).** Chipotle 2000 paid by p1 equal [p1,p2]; Aroy Mak 4000 paid by p2 equal [p1,p2]. `#/breakdown/p1/p2` shows title `Elgine owes Celine`, total `$10.00`; Chipotle amount `+$10.00`, detail `Share of $20.00, paid by Elgine`; Aroy Mak amount `-$20.00`, detail `Share of $40.00, paid by Celine`.
- AC-23: **No history.** A pair with no shared items shows total `$0.00`, `breakdown-empty`, and no `breakdown-settled`.
- AC-24: **Randomized check.** Over the existing seeded random ledgers (`tests/logic`), check after every operation:
  - `amountOwed` matches the reference model's netted rule;
  - `net(a,b) == −net(b,a)`;
  - balances are equal to the old-rule balances;
  - for every pair, the breakdown's `effectCents` sum equals `totalCents`.
- AC-25: `updateExpense` that lowers a share below what has already been paid succeeds, and the pair's direction flips accordingly. Everything that previously gave `OVERPAYMENT` on edit or delete now succeeds.

### Layout (reviewer, headless Chrome at 375px light and dark)
- L-1: All expense amounts are Ink (no Muted amounts). Payment items keep `--payment`. `breakdown-settled` uses the hint style. There is no horizontal overflow at 320px with long names in the "paid by" detail.

## Supersedes
- `specs/ledger-core.md`:
  - the "Debt semantics (no netting)" section;
  - expense validation rule 7 (OVERPAYMENT on update and delete), and AC tests for it;
  - the `fromJSON` overpayment rejection;
  - the exact `BreakdownItem` shape (new fields), and the AC-13/AC-14 expected items (add the new fields; netted totals);
  - any AC asserting independent amounts in both directions, or a person in both `pay` and `request`.
- `specs/dashboard-ui.md`: AC-16/AC-17-style expectations where the same pair appears in both columns, or with gross amounts.
- `specs/app-logic-verification.md`: pairwise `amountOwed`, summaries and breakdown totals for Scenario A, which become netted. Balances stay the same.
- `specs/ui-clarity.md`: the `breakdown-explain` text.
- `specs/dashboard-ui.md` and later UI specs (revised display): breakdown `item-amount` signs and the `item-detail` text (`Share of $X` becomes `Share of $X, paid by <Payer>`; creditor-paid shares now show `-`; payments from the debtor now show `+`).
- Server tests that expect OVERPAYMENT on `updateExpense` or `deleteExpense`.

## Out of scope
- Moving debts between people ("simplify debts" across more than two people).
- Marking individual expenses as paid.
- Allowing payments larger than the net amount.
