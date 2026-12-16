# Spec: History in recording order, and breakdown from the tapped person's point of view

## Goal
Two fixes from the user's review:
- History lists records in the order they were recorded, newest first, regardless of the date typed on them.
- A breakdown opened from a person's card is shown from that person's point of view: `+` is in their favor and `-` is in the other person's favor.

Builds on all earlier specs, including the uncommitted `specs/pairwise-netting.md`. They stay valid except where this spec says **Supersedes**.

## Interface Contract

### Files
- **Developer-owned:** `src/ledger.ts`, `src/ui/routes.ts`, `src/ui/app.ts` (and other `src/` files if needed).
- **Tester-owned:** `tests/`. New files `tests/history-order.test.ts` and `tests/ui-pov.test.ts`.
- **Existing tests:** they keep passing except where they check superseded behavior (listed below). The tester may update only those, and lists each change.
- **Test command:** `npm test`. `npx tsc --noEmit` and `npm run build` must exit 0.

### Part 1: Ledger, new method
```ts
export type LedgerRecord =
  | { kind: "expense"; expense: Expense }
  | { kind: "settlement"; settlement: Settlement };
listRecords(): LedgerRecord[]
```
- Returns every expense and settlement in **recording order, oldest first**. This is the single creation sequence shared by expenses and settlements, and it is already used to break date ties in `getBreakdown`.
- An updated expense keeps its original place. Deleted records are absent.
- Each `expense` / `settlement` is equal to what `getExpense` / `listSettlements` return for it, as fresh copies (no aliasing). No side effects.
- The order survives `toJSON` / `fromJSON`, including data saved before this change. No data-format change.

### Part 2: History order
**Supersedes** the date-based history order (`specs/dashboard-ui.md`).
- History rows appear in the **reverse** of `listRecords()`, so the most recently recorded is first.
- The expense date shown on each row does not affect the order.
- Row content, test ids and actions are unchanged.

### Part 3: Breakdown point of view

#### Route
- `#/breakdown/<d>/<c>?as=<id>` is now valid. **Supersedes** "a query on a breakdown route is not-found".
- `Route` for breakdown becomes `{ name: "breakdown"; debtorId: string; creditorId: string; viewerId: string | null }`.
- **Parsing the query:**
  - It is split on `&` into `key=value` pairs, and values are URI-decoded.
  - `viewerId` is the value of the first `as` pair with a non-empty value, otherwise `null`.
  - Other keys are ignored. A bare `?` gives `viewerId: null`.
- Paths with no query parse as before, with `viewerId: null`.

#### Dashboard links
**Supersedes** the row hrefs.
- On person `<id>`'s card:
  - `pay-row-<id>-<other>` links to `#/breakdown/<id>/<other>?as=<id>`.
  - `request-row-<id>-<other>` links to `#/breakdown/<other>/<id>?as=<id>`.
- Text and test ids are unchanged.

#### Viewer
- The viewer `V` is `viewerId` if it is one of the two people in the URL. Otherwise (`null`, unknown, or a third person) `V` is the displayed debtor, which is the pairwise-netting behavior.
- The direction swap from `specs/pairwise-netting.md` (when the net is negative) still decides the title, the total and the pay link. `V` names a person, so the swap does not change who the viewer is.

#### Signs
**Supersedes** the pairwise-netting display-sign rule. The ledger `effectCents` and `data-effect` are unchanged.
- For each item, the displayed sign is `+` when the item is in `V`'s favor and `-` otherwise. Every amount shows a sign.
- In terms of `effectCents`, which is the effect on what the displayed debtor owes:
  - If `V` is the displayed debtor, the sign is `+` when `effectCents < 0` and `-` when `effectCents > 0`.
  - If `V` is the displayed creditor, the sign is `+` when `effectCents > 0` and `-` when `effectCents < 0`.
- What counts as in a person's favor:
  - An expense the person paid.
  - A payment the person made.
- What counts as in the other person's favor:
  - An expense the other person paid.
  - A payment the other person made.

#### Explain text
**Supersedes** the explain text.
- `breakdown-explain` reads `Plus is in <V>'s favor, minus is in <Other>'s favor. Together they make what <V> owes.` when `V` is the displayed debtor.
- When `V` is the displayed creditor, it ends `... Together they make what <V> is owed.` instead.

#### Labels and other elements
- **Payment labels** (**supersedes** both earlier label forms): every settlement item's `item-label` is `Payment from <Payer name>`.
- **Unchanged:**
  - `item-detail`: `Share of $X, paid by <Payer>`.
  - The title (`<displayed debtor> owes <displayed creditor>`) and the total.
  - The `breakdown-settled` text.
  - The pay link.
  - The colors.
- **Back link:** it goes to `#/`, as before.

#### History payment rows
Unchanged: `Payment: <From> → <To>`.

## Acceptance Criteria
**Setup unless stated:** `p1` Elgine, `p2` Celine.
- e1: 6000, paid by p1, equal split [p1, p2].
- e2: 2000, paid by p2, equal split [p1, p2].
- Net: Celine owes Elgine $20.00.

### History order
- AC-1: Record these, in this order:
  - e1, dated `2024-03-05`;
  - s1 (p2→p1, 1000), dated `2024-03-01`;
  - e2, dated `2024-03-03`.

  `listRecords()` gives `[e1, s1, e2]` (kinds and ids). History rows read `history-row-e2`, then `history-row-s1`, then `history-row-e1`.
- AC-2: After `updateExpense("e1", ...)` with a new date of `2024-12-31`, the order is unchanged. After deleting s1, `listRecords()` is `[e1, e2]`, and History shows e2 then e1.
- AC-3: `fromJSON(toJSON())` preserves the `listRecords()` order. Data in the format saved before this change loads with its recording order intact.
- AC-4: `listRecords()` returns fresh copies. Mutating a returned expense does not change `getExpense`.
- AC-5: An empty ledger gives `listRecords()` `[]`, and History still shows `history-empty`.

### Routes and links
- AC-6:
  - `parseRoute("#/breakdown/p2/p1?as=p1")` is `{name:"breakdown", debtorId:"p2", creditorId:"p1", viewerId:"p1"}`.
  - `"#/breakdown/p2/p1"` gives `viewerId: null`.
  - `"#/breakdown/p2/p1?"` gives `viewerId: null`.
  - `"#/breakdown/p2/p1?x=1&as=p2"` gives `viewerId:"p2"`.
  - `"#/breakdown/p2/p1?as="` gives `viewerId: null`.
- AC-7: With the setup, Elgine's card has `request-row-p1-p2` with href `#/breakdown/p2/p1?as=p1`, and Celine's card has `pay-row-p2-p1` with href `#/breakdown/p2/p1?as=p2`.

### Point of view
- AC-8 (Elgine's POV), at `#/breakdown/p2/p1?as=p1`:
  - The title is `Celine owes Elgine` and the total is `$20.00`.
  - `breakdown-explain` reads `Plus is in Elgine's favor, minus is in Celine's favor. Together they make what Elgine is owed.`
  - e1 is `+$30.00` with `Share of $60.00, paid by Elgine`.
  - e2 is `-$10.00` with `Share of $20.00, paid by Celine`.
- AC-9 (Celine's POV), at `#/breakdown/p2/p1?as=p2`:
  - Same title and total.
  - The explain text reads `Plus is in Celine's favor, minus is in Elgine's favor. Together they make what Celine owes.`
  - e1 is `-$30.00` and e2 is `+$10.00`.
- AC-10: `#/breakdown/p2/p1` (no `as`) renders exactly like AC-9: the displayed debtor's point of view.
- AC-11: `#/breakdown/p1/p2?as=p1` (reversed URL, so the net is swapped) renders exactly like AC-8. `#/breakdown/p1/p2?as=p2` renders exactly like AC-9. The hash is not changed in either case.
- AC-12: **Payments**, with s1 (p2→p1, 500) added to the setup:
  - With `?as=p1` the payment item has label `Payment from Celine`, amount `-$5.00`, and the total is `$15.00`.
  - With `?as=p2` the same item reads `+$5.00`.
  - Separately, record e1, then s1 (p2→p1, 3000), then e2, which leaves Elgine owing Celine 1000. Then s2 (p1→p2, 300): its label is `Payment from Elgine`, shown `+$3.00` with `?as=p1` and `-$3.00` with `?as=p2` (on `#/breakdown/p1/p2`).
- AC-13: **Settled.** With the setup plus s1 (p2→p1, 2000):
  - `?as=p1`: `All settled.`, and the payment is `-$20.00`.
  - `?as=p2`: the payment is `+$20.00`.
  - The explain text follows the viewer in both cases.
- AC-14: **The user's example.** Chipotle is 2000 paid by p1 and Aroy Mak is 4000 paid by p2, both split equally between p1 and p2. Elgine's card shows `pay-row-p1-p2`, which links to `?as=p1`. There:
  - Chipotle is `+$10.00`.
  - Aroy Mak is `-$20.00`.
  - The text ends `what Elgine owes.`

  Celine's card shows `request-row-p2-p1`, which links to `#/breakdown/p1/p2?as=p2`. There:
  - Chipotle is `-$10.00`.
  - Aroy Mak is `+$20.00`.
  - The text ends `what Celine is owed.`

### Invalid input / edge cases
- AC-15: `?as=p3`, where p3 Bob exists but is not in the pair, renders like no `as`. So does `?as=p99` (unknown). Neither is not-found.
- AC-16: Routes that were invalid before are still not-found: `#/breakdown/p1/p1?as=p1`, `#/breakdown/p1/p99?as=p1`, `#/breakdown/p1?as=p1`. Other routes with a query (for example `#/history?as=p1`) are still not-found.
- AC-17: **Third-party pairs.** On Elgine's card, a request row for Bob (Bob owes Elgine) links to `#/breakdown/p3/p1?as=p1`, and its items are shown from Elgine's point of view.
- AC-18: `as` values are URI-decoded, so `?as=p%31` gives `viewerId:"p1"`.

## Supersedes
- `specs/dashboard-ui.md`:
  - the History order (date-based);
  - the `pay-row` / `request-row` hrefs (they gain `?as=<id>`);
  - the breakdown `Route` shape (it gains `viewerId`);
  - the rule that a breakdown route with a query is not-found.
- `specs/pairwise-netting.md`:
  - the display-sign rule (it now depends on the viewer);
  - the explain text;
  - the settlement labels, which become `Payment from <Payer>` for both directions.
- Nothing else.

## Out of scope
- Showing the time of day on History rows.
- Moving an edited expense to the top.
- Changing the breakdown title wording.
