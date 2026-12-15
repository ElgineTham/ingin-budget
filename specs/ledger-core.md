# Spec: Ledger core (shared-expense splitter, no netting)

## Goal
A pure, in-memory TypeScript ledger that records people, shared expenses (equal or exact splits, optional receipt link) and settle-up payments, and answers three questions for any person: whom they must pay and how much, who must pay them and how much, and the itemized breakdown (with receipt links) behind any single debtor→creditor amount. Debts are **not netted**: "A owes B" and "B owes A" are tracked independently. This module is the tested foundation for a later web UI (dashboard for Elgine and Celine) and later persistence/sync.

## Interface Contract

### Language, module, tooling
- TypeScript, ES modules. Node ≥ 18.
- Module: `src/ledger.ts`. Tests import with `import { Ledger, LedgerError } from "../src/ledger";` (exact named exports; types listed below are also exported).
- `package.json` (developer-owned) must contain `"type": "module"`, devDependencies `typescript` and `vitest`, and script `"test": "vitest run"`. No vitest config file is required; vitest's default discovery of `tests/**/*.test.ts` must work.
- **Test command:** `npm test` (from the project root, after `npm install`).
- **File layout:**
  - Developer-owned: `src/`, `package.json`, `package-lock.json`, `tsconfig.json`.
  - Tester-owned: `tests/` (all test files, fixtures, helpers).
  - No overlap. The tester must not create or modify any developer-owned file.

### Money and identifiers
- All money is **integer US cents** (`number`, safe integer). No floats, no currency field.
- `MAX_AMOUNT_CENTS = 100_000_000` ($1,000,000). Valid amount: integer `n` with `1 <= n <= 100_000_000`. Exported as a const.
- IDs are deterministic strings from three independent counters starting at 1: people `"p1","p2",…`, expenses `"e1","e2",…`, settlements `"s1","s2",…`. IDs are never reused (deleting `e2` does not free `"e2"`). A call that throws does **not** consume an ID.

### Types (exported)
```ts
export type LedgerErrorCode =
  | "INVALID_NAME" | "DUPLICATE_NAME" | "UNKNOWN_PERSON" | "SAME_PERSON"
  | "INVALID_DESCRIPTION" | "INVALID_AMOUNT" | "INVALID_DATE" | "INVALID_URL"
  | "INVALID_SPLIT" | "INVALID_NOTE" | "OVERPAYMENT"
  | "UNKNOWN_EXPENSE" | "UNKNOWN_SETTLEMENT" | "INVALID_DATA";

export class LedgerError extends Error {
  readonly code: LedgerErrorCode;
}
// `err instanceof LedgerError` and `err instanceof Error` must both be true.

export interface Person { id: string; name: string }

export type SplitInput =
  | { type: "equal"; participants: string[] }          // person ids
  | { type: "exact"; shares: Record<string, number> };  // person id -> cents

export interface ExpenseInput {
  description: string;
  amountCents: number;
  paidBy: string;            // person id
  date: string;              // "YYYY-MM-DD"
  split: SplitInput;
  receiptUrl?: string | null;
}

export interface Expense {
  id: string;
  description: string;       // trimmed
  amountCents: number;
  paidBy: string;
  date: string;
  splitType: "equal" | "exact";
  shares: Record<string, number>; // every participant's share in cents, INCLUDING the payer's own share if the payer participates; values sum to amountCents
  receiptUrl: string | null;
}

export interface SettlementInput {
  from: string;              // person id who pays (debtor)
  to: string;                // person id who receives (creditor)
  amountCents: number;
  date: string;              // "YYYY-MM-DD"
  note?: string | null;
}

export interface Settlement {
  id: string; from: string; to: string; amountCents: number; date: string; note: string | null;
}

export interface CounterpartyAmount { personId: string; amountCents: number }

export interface Summary {
  pay: CounterpartyAmount[];      // people this person owes, amount > 0 only
  request: CounterpartyAmount[];  // people who owe this person, amount > 0 only
  payTotalCents: number;          // sum of pay amounts
  requestTotalCents: number;      // sum of request amounts
  balanceCents: number;           // requestTotalCents - payTotalCents (may be negative)
}

export type BreakdownItem =
  | { kind: "expense"; expenseId: string; date: string; description: string;
      expenseAmountCents: number; shareCents: number; receiptUrl: string | null }
  | { kind: "settlement"; settlementId: string; date: string;
      amountCents: number; note: string | null };

export interface Breakdown {
  debtorId: string;
  creditorId: string;
  totalCents: number;        // == amountOwed(debtorId, creditorId)
  items: BreakdownItem[];
}
```

### Class `Ledger`
`new Ledger()` creates an empty ledger. All methods are synchronous.

**People**
- `addPerson(name: string): Person` — name is trimmed; trimmed length (JS `.length`, UTF-16 code units) must be 1–50. Names are unique case-insensitively (compare `trimmed.toLowerCase()`).
  - Errors: non-string, empty/whitespace-only, or > 50 after trim → `INVALID_NAME`; duplicate → `DUPLICATE_NAME`.
- `listPeople(): Person[]` — creation order.
- `getPerson(id: string): Person` — unknown id → `UNKNOWN_PERSON`.
- `findPersonByName(name: string): Person | null` — trimmed, case-insensitive match; no match (or non-string) → `null`. Never throws.

**Expenses**
- `addExpense(input: ExpenseInput): Expense`
- `updateExpense(id: string, input: ExpenseInput): Expense` — full replacement; keeps the same `id` and its original creation-order position. Unknown id → `UNKNOWN_EXPENSE` (checked first).
- `deleteExpense(id: string): void` — unknown id → `UNKNOWN_EXPENSE`.
- `getExpense(id: string): Expense` — unknown id → `UNKNOWN_EXPENSE`.
- `listExpenses(): Expense[]` — sorted by `date` ascending, ties by creation order.

Validation for `ExpenseInput`, checked **in this order** (first failure wins):
1. `description`: string, trimmed length 1–200, else `INVALID_DESCRIPTION`. Stored trimmed.
2. `amountCents`: valid amount (see above; non-number, NaN, ±Infinity, non-integer, ≤ 0, > max all fail) else `INVALID_AMOUNT`.
3. `date`: string matching `^\d{4}-\d{2}-\d{2}$` that is a real calendar date (leap years respected), else `INVALID_DATE`.
4. `receiptUrl`: `undefined`, `null`, or a string that is empty after trim → stored as `null`. Otherwise the trimmed string must be ≤ 2048 chars, parse with the WHATWG `new URL(...)`, and have protocol `http:` or `https:`; else `INVALID_URL`. Stored as the trimmed input string (not normalized).
5. `paidBy`: must be a known person id, else `UNKNOWN_PERSON`.
6. `split`:
   - Not an object, or `type` not `"equal"`/`"exact"` → `INVALID_SPLIT`.
   - **equal**: `participants` must be a non-empty array without duplicates (else `INVALID_SPLIT`); every id known (else `UNKNOWN_PERSON`); `amountCents >= participants.length` (else `INVALID_SPLIT`). Each share = `floor(amountCents / n)`; remainder `r = amountCents % n`. If the payer is a participant, the payer's share gets `+r`. Otherwise the first `r` participants **in array order** get `+1` each.
   - **exact**: `shares` must be a non-null object with ≥ 1 key (else `INVALID_SPLIT`); every key a known person id (else `UNKNOWN_PERSON`); every value an integer ≥ 1 (else `INVALID_SPLIT`); values must sum exactly to `amountCents` (else `INVALID_SPLIT`).
   - In both types, if the payer is the only participant (the expense creates no debt) → `INVALID_SPLIT`.
7. `updateExpense` / `deleteExpense` only: if the change would make any `amountOwed(a, b)` negative (i.e. existing settlements from `a` to `b` would exceed what `a` owes `b`), throw `OVERPAYMENT`.

**Debt semantics (no netting)**
- Each expense makes every participant `x ≠ paidBy` owe `paidBy` exactly `shares[x]`. The payer's own share creates no debt.
- `amountOwed(debtorId: string, creditorId: string): number` = (sum of `shares[debtorId]` over expenses where `paidBy == creditorId`) − (sum of settlements with `from == debtorId`, `to == creditorId`). Always ≥ 0. `amountOwed(a,b)` and `amountOwed(b,a)` are independent and never offset each other.
  - Errors: either id unknown → `UNKNOWN_PERSON`; same id → `SAME_PERSON`.

**Settlements**
- `addSettlement(input: SettlementInput): Settlement`. Validation order: `from` then `to` known (else `UNKNOWN_PERSON`); `from !== to` (else `SAME_PERSON`); `amountCents` valid (else `INVALID_AMOUNT`); `date` valid (else `INVALID_DATE`); `note` `undefined`/`null`/empty-after-trim → `null`, else trimmed, must be ≤ 200 chars (non-string or longer → `INVALID_NOTE`); `amountCents <= amountOwed(from, to)` (else `OVERPAYMENT`).
- `deleteSettlement(id: string): void` — unknown → `UNKNOWN_SETTLEMENT`.
- `listSettlements(): Settlement[]` — date ascending, ties by creation order.

**Queries**
- `getSummary(personId: string): Summary` — unknown → `UNKNOWN_PERSON`. `pay` = every other person `q` with `amountOwed(personId, q) > 0`; `request` = every `q` with `amountOwed(q, personId) > 0`. Each list sorted by `amountCents` descending, ties by person creation order. The same person may appear in both lists.
- `getBreakdown(debtorId: string, creditorId: string): Breakdown` — unknown → `UNKNOWN_PERSON`; same → `SAME_PERSON`. `items` contains one `expense` item for every expense with `paidBy == creditorId` and `debtorId` in its shares (`shareCents = shares[debtorId]`, `receiptUrl` copied from the expense), and one `settlement` item for every settlement `debtorId → creditorId`. Items sorted by `date` ascending, ties by global creation order (a single sequence shared by expenses and settlements; an updated expense keeps its original position). `totalCents` = Σ expense `shareCents` − Σ settlement `amountCents` = `amountOwed(debtorId, creditorId)`. Fully settled pairs still list their history (total may be 0). No history → `{ totalCents: 0, items: [] }`.

**Persistence**
- `toJSON(): LedgerData` — returns a plain JSON-serializable object with `version: 1` (rest of the shape is implementation-defined).
- `static fromJSON(data: unknown): Ledger` — accepts the output of `toJSON()` (also after `JSON.parse(JSON.stringify(...))`). The restored ledger returns identical results for every query and continues all ID counters where they left off. Any input that is not an object, lacks `version === 1`, is structurally malformed, or would violate any rule above → `INVALID_DATA`.

### Side effects and guarantees
- No I/O, network, timers, randomness or global state. Two `Ledger` instances are fully independent.
- **Atomicity:** any method that throws leaves the ledger completely unchanged (and consumes no IDs).
- **No aliasing:** inputs are never mutated; returned objects/arrays are fresh copies — mutating them does not affect the ledger.
- Deterministic: the same sequence of calls always produces the same outputs.
- Thrown errors for invalid input are always `LedgerError` with the listed `code` (never a bare `TypeError`).

## Acceptance Criteria

Setup used below unless stated: `L = new Ledger()`; `E = L.addPerson("Elgine")` → `p1`, `C = L.addPerson("Celine")` → `p2`, `B = L.addPerson("Bob")` → `p3`. Date `"2024-03-01"` unless stated.

### Correct behavior
- AC-1: On a fresh ledger, `addPerson("Elgine")` returns `{id:"p1", name:"Elgine"}`, then `addPerson("Celine")` returns `{id:"p2", name:"Celine"}`; `listPeople()` returns both in that order; `getPerson("p2")` returns `{id:"p2", name:"Celine"}`.
- AC-2: `addPerson("  Dana  ")` returns name `"Dana"`. `findPersonByName(" celine ")` returns `{id:"p2", name:"Celine"}`; `findPersonByName("Zed")` returns `null`.
- AC-3: `addExpense({description:"Groceries", amountCents:9000, paidBy:"p1", date, split:{type:"equal", participants:["p1","p2","p3"]}})` returns `{id:"e1", description:"Groceries", amountCents:9000, paidBy:"p1", date:"2024-03-01", splitType:"equal", shares:{p1:3000,p2:3000,p3:3000}, receiptUrl:null}`. Then `amountOwed("p2","p1") === 3000`, `amountOwed("p3","p1") === 3000`, `amountOwed("p1","p2") === 0`.
- AC-4: Equal split, payer participates, remainder: amount 1001 paid by p1 among `["p1","p2"]` → shares `{p1:501, p2:500}`; `amountOwed("p2","p1") === 500`.
- AC-5: Equal split, payer not a participant, remainder goes to array order: amount 1001 paid by p1 among `["p3","p2"]` → shares `{p3:501, p2:500}`. Amount 1000 paid by p1 among `["p2","p3","p4"]` (p4 = "Dana") → `{p2:334, p3:333, p4:333}`.
- AC-6: Exact split: amount 9000 paid by p2, shares `{p1:6000, p2:3000}` → `splitType:"exact"`, `amountOwed("p1","p2") === 6000`, `amountOwed("p2","p1") === 0`.
- AC-7: Exact split without the payer: amount 5000 paid by p1, shares `{p2:5000}` → `amountOwed("p2","p1") === 5000`.
- AC-8 (no netting): expense 2000 paid by p1 equal `["p1","p3"]`, then expense 3000 paid by p3 equal `["p1","p3"]` → `amountOwed("p3","p1") === 1000`, `amountOwed("p1","p3") === 1500`; `getSummary("p1")` returns `{pay:[{personId:"p3",amountCents:1500}], request:[{personId:"p3",amountCents:1000}], payTotalCents:1500, requestTotalCents:1000, balanceCents:-500}`.
- AC-9 (summary ordering): after AC-3's expense, `getSummary("p1").request` is `[{personId:"p2",amountCents:3000},{personId:"p3",amountCents:3000}]` (tie → creation order). After additionally adding 5000 paid by p1, exact `{p3:5000}`: `request` is `[{p3,8000},{p2,3000}]`, `requestTotalCents 11000`, `payTotalCents 0`, `balanceCents 11000`; `getSummary("p2")` is `{pay:[{p1,3000}], request:[], payTotalCents:3000, requestTotalCents:0, balanceCents:-3000}`.
- AC-10: A person with no activity: `getSummary("p3")` on the setup ledger → `{pay:[], request:[], payTotalCents:0, requestTotalCents:0, balanceCents:0}`.
- AC-11: After AC-3, `addSettlement({from:"p2", to:"p1", amountCents:1000, date:"2024-03-02"})` returns `{id:"s1", from:"p2", to:"p1", amountCents:1000, date:"2024-03-02", note:null}`; `amountOwed("p2","p1") === 2000`; `getSummary("p2").pay` is `[{p1,2000}]`.
- AC-12: After AC-3, settling exactly 3000 from p2 to p1 succeeds; `amountOwed("p2","p1") === 0`; `getSummary("p2").pay` is `[]`; `getSummary("p1").request` is `[{p3,3000}]`.
- AC-13 (breakdown): add e1 = 9000 paid by p1 equal `["p1","p2","p3"]`, date `"2024-03-05"`, receipt `"https://example.com/r1"`; e2 = 5000 paid by p1 exact `{p2:5000}`, date `"2024-03-01"`, no receipt; s1 = p2→p1 2000, date `"2024-03-10"`, note `"venmo"`. `getBreakdown("p2","p1")` equals:
  `{debtorId:"p2", creditorId:"p1", totalCents:6000, items:[
   {kind:"expense", expenseId:"e2", date:"2024-03-01", description:<e2 description>, expenseAmountCents:5000, shareCents:5000, receiptUrl:null},
   {kind:"expense", expenseId:"e1", date:"2024-03-05", description:<e1 description>, expenseAmountCents:9000, shareCents:3000, receiptUrl:"https://example.com/r1"},
   {kind:"settlement", settlementId:"s1", date:"2024-03-10", amountCents:2000, note:"venmo"}]}`.
- AC-14: Same data as AC-13: `getBreakdown("p3","p1")` has `totalCents 3000` and exactly one item (e1, shareCents 3000); `getBreakdown("p1","p2")` is `{debtorId:"p1", creditorId:"p2", totalCents:0, items:[]}`.
- AC-15 (tie order): expense e1 and settlement s1 on the same date, plus expense e2 created after s1 on the same date → breakdown items order is e1, s1, e2.
- AC-16: Fully settled pair still shows history: after AC-12, `getBreakdown("p2","p1")` has `totalCents 0` and 2 items (expense e1, settlement s1).
- AC-17 (update): after AC-3, `updateExpense("e1", {…same but amountCents:6000})` returns an expense with id `"e1"` and shares `{p1:2000,p2:2000,p3:2000}`; `amountOwed("p2","p1") === 2000`; `getExpense("e1").amountCents === 6000`.
- AC-18 (delete): after AC-3, `deleteExpense("e1")` → `listExpenses()` is `[]`, `amountOwed("p2","p1") === 0`; the next `addExpense` returns id `"e2"`.
- AC-19: `deleteSettlement("s1")` after AC-11 restores `amountOwed("p2","p1") === 3000`; `listSettlements()` is `[]`.
- AC-20: `listExpenses()` with expenses created dated `"2024-03-05"`, `"2024-03-01"`, `"2024-03-05"` returns ids in order `e2, e1, e3`.
- AC-21: `receiptUrl: "  https://example.com/r?id=1  "` is stored as `"https://example.com/r?id=1"`; `receiptUrl: ""`, `"   "`, `null` and omitted are all stored as `null`; `"http://example.com"` is accepted.
- AC-22 (persistence): build the AC-13 ledger; `L2 = Ledger.fromJSON(JSON.parse(JSON.stringify(L.toJSON())))`. `L2.listPeople()`, `listExpenses()`, `listSettlements()`, `getSummary(x)` for every person and `getBreakdown("p2","p1")` deep-equal the originals; `L.toJSON().version === 1`; `L2.addPerson("Zed").id === "p4"`, next expense id `"e3"`, next settlement id `"s2"`.
- AC-23 (no aliasing): mutating a returned `Expense.shares`, a `listPeople()` array, or a `Summary.pay` array does not change subsequent query results; the `ExpenseInput` object (including `split.participants`) passed to `addExpense` is not mutated.
- AC-24: Two `new Ledger()` instances are independent (adding a person to one doesn't affect the other's IDs or lists).

### Invalid input / error behavior
Every case below must throw a `LedgerError` (also `instanceof Error`) with the stated `code`, and leave the ledger unchanged (same query results; next ID unchanged).
- AC-25: `addPerson("")`, `addPerson("   ")`, `addPerson("x".repeat(51))`, `addPerson(42 as any)` → `INVALID_NAME`.
- AC-26: `addPerson("elgine ")` when "Elgine" exists → `DUPLICATE_NAME`.
- AC-27: `getPerson("p99")` → `UNKNOWN_PERSON`.
- AC-28: `addExpense` with description `""`, `"   "`, `"x".repeat(201)`, or non-string → `INVALID_DESCRIPTION`.
- AC-29: amountCents `0`, `-1`, `10.5`, `NaN`, `Infinity`, `100_000_001`, `"100"` → `INVALID_AMOUNT`.
- AC-30: date `"2024-02-30"`, `"2023-02-29"`, `"2024-13-01"`, `"2024-00-10"`, `"2024-1-5"`, `""`, `"2024/03/01"`, `20240301` → `INVALID_DATE`.
- AC-31: receiptUrl `"javascript:alert(1)"`, `"ftp://example.com/x"`, `"not a url"`, `"https://example.com/" + "a".repeat(2029)` (2049 chars), `42` → `INVALID_URL`.
- AC-32: `paidBy:"p99"` → `UNKNOWN_PERSON`; equal participants containing `"p99"` → `UNKNOWN_PERSON`; exact shares with key `"p99"` → `UNKNOWN_PERSON`.
- AC-33: equal split with `participants: []`, `["p1","p2","p2"]`, or amount 2 among 3 participants → `INVALID_SPLIT`; split `{type:"percent"}`, `null` → `INVALID_SPLIT`.
- AC-34: exact split with `{}`; `{p1:4000,p2:4999}` for 9000 (sum 8999); `{p1:4000,p2:5001}` for 9000 (sum 9001); a share of `0`, `-100`, or `10.5` → `INVALID_SPLIT`.
- AC-35: Payer is the only participant — equal `["p1"]` paid by p1, or exact `{p1:500}` paid by p1 → `INVALID_SPLIT`.
- AC-36 (validation order): an input with both an empty description and amount 0 → `INVALID_DESCRIPTION`; valid description with amount 0 and bad date → `INVALID_AMOUNT`.
- AC-37: `addSettlement` with `from:"p1", to:"p1"` → `SAME_PERSON`; unknown `from` or `to` → `UNKNOWN_PERSON`; amount `0` → `INVALID_AMOUNT`; bad date → `INVALID_DATE`; note `"x".repeat(201)` → `INVALID_NOTE`.
- AC-38 (overpayment): after AC-3, settlement p2→p1 of `3001` → `OVERPAYMENT`; settlement p1→p2 of `1` (p1 owes p2 nothing) → `OVERPAYMENT`.
- AC-39: after AC-3 and a p2→p1 settlement of 3000, `deleteExpense("e1")` → `OVERPAYMENT`, and `updateExpense("e1", …amountCents 6000)` (p2's share drops to 2000 < 3000 settled) → `OVERPAYMENT`; in both cases `getExpense("e1")` is unchanged and `amountOwed("p2","p1") === 0`.
- AC-40: `updateExpense("e99", validInput)`, `deleteExpense("e99")`, `getExpense("e99")` → `UNKNOWN_EXPENSE`; `deleteSettlement("s99")` → `UNKNOWN_SETTLEMENT`.
- AC-41: `updateExpense("e1", invalidInput)` (e.g. amount 0) → `INVALID_AMOUNT` and `getExpense("e1")` unchanged.
- AC-42: `getSummary("p99")`, `getBreakdown("p99","p1")`, `getBreakdown("p1","p99")`, `amountOwed("p1","p99")` → `UNKNOWN_PERSON`; `getBreakdown("p1","p1")`, `amountOwed("p1","p1")` → `SAME_PERSON`.
- AC-43: `Ledger.fromJSON(null)`, `fromJSON("x")`, `fromJSON({})`, `fromJSON({version:2})`, and a valid `toJSON()` output with `version` changed to `2` → `INVALID_DATA`.
- AC-44 (atomic, no ID consumed): after a failing `addExpense` and failing `addSettlement` and failing `addPerson`, the next successful calls return `"e1"`, `"s1"` and `"p4"` respectively (on the setup ledger with one valid expense added later for the settlement).

### Edge cases
- AC-45: Name boundary: `"x".repeat(50)` accepted; 51 rejected (AC-25). Unicode name `"Céline 💕"` accepted and returned unchanged; `findPersonByName("céline 💕")` finds it.
- AC-46: Amount boundaries: `1` accepted (exact `{p2:1}` paid by p1); `100_000_000` accepted (equal among `["p1","p2"]` → 50_000_000 each); `100_000_001` rejected (AC-29).
- AC-47: Equal split with `amountCents === participants.length` (3 cents among 3) → each share 1. One fewer → `INVALID_SPLIT` (AC-33).
- AC-48: Description boundary: 200 chars accepted, 201 rejected; description `"  Rent  "` stored as `"Rent"`.
- AC-49: Note boundary: 200 chars accepted; `"  venmo "` stored as `"venmo"`; `""` stored as `null`.
- AC-50: Date boundaries: `"2024-02-29"` (leap) accepted, `"2023-02-29"` rejected; `"2024-12-31"` accepted, `"2024-04-31"` rejected.
- AC-51: URL boundary: a 2048-char `https://` URL accepted; 2049 rejected (AC-31).
- AC-52: Settlement equal to the owed amount accepted (AC-12); owed + 1 rejected (AC-38). Two settlements 1000 + 2000 against 3000 owed both succeed; a third of 1 → `OVERPAYMENT`.
- AC-53: Scale: 1,000 expenses of 2 cents each paid by p1, equal `["p1","p2"]` → `amountOwed("p2","p1") === 1000`; `getBreakdown("p2","p1").items.length === 1000`.
- AC-54: Same person appears in both pay and request lists without offsetting (AC-8), and the summary `balanceCents` equals `requestTotalCents - payTotalCents`.

## Out of scope
- Netting / debt simplification across or within pairs.
- UI, dashboard, dropdowns (built later on top of `getSummary` / `getBreakdown`).
- Storage (localStorage, server, Vercel deploy, multi-device sync), auth.
- Uploading or hosting receipt images (only URLs stored).
- Currencies other than USD; percentage splits; multiple payers per expense.
- Renaming or deleting people; editing settlements (delete + re-add instead).
- Concurrency (single-threaded, synchronous, in-memory only).
