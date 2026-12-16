import { expect } from "vitest";
import { Ledger, LedgerError } from "../src/ledger";

export const D = "2024-03-01";

export function setup(withDana = false): Ledger {
  const L = new Ledger();
  L.addPerson("Elgine");
  L.addPerson("Celine");
  L.addPerson("Bob");
  if (withDana) L.addPerson("Dana");
  return L;
}

export function exp(over: Record<string, any> = {}): any {
  return {
    description: "Groceries",
    amountCents: 9000,
    paidBy: "p1",
    date: D,
    split: { type: "equal", participants: ["p1", "p2", "p3"] },
    ...over,
  };
}

/** Full observable state of a ledger (all queries). */
export function snapshot(L: Ledger): unknown {
  const people = L.listPeople();
  const pairs: unknown[] = [];
  const summaries: unknown[] = [];
  const breakdowns: unknown[] = [];
  for (const a of people) {
    summaries.push(L.getSummary(a.id));
    for (const b of people) {
      if (a.id === b.id) continue;
      pairs.push([a.id, b.id, L.amountOwed(a.id, b.id)]);
      breakdowns.push(L.getBreakdown(a.id, b.id));
    }
  }
  return {
    people,
    expenses: L.listExpenses(),
    settlements: L.listSettlements(),
    summaries,
    pairs,
    breakdowns,
    json: JSON.parse(JSON.stringify(L.toJSON())),
  };
}

/** Next ids that would be issued, probed on a clone so L is untouched. */
export function nextIds(L: Ledger): { p: string; e: string; s: string } {
  const c = Ledger.fromJSON(JSON.parse(JSON.stringify(L.toJSON())));
  const p = c.addPerson("zz probe person").id;
  const e = c.addExpense({
    description: "probe",
    amountCents: 1,
    paidBy: "p1",
    date: D,
    split: { type: "exact", shares: { p2: 1 } },
  }).id;
  // With pairwise netting a payment is only valid in the direction that is actually owed,
  // so pick that direction (adding one more probe expense on the clone if the pair is square).
  if (c.amountOwed("p2", "p1") < 1 && c.amountOwed("p1", "p2") < 1) {
    c.addExpense({
      description: "probe 2",
      amountCents: 1,
      paidBy: "p1",
      date: D,
      split: { type: "exact", shares: { p2: 1 } },
    });
  }
  const [from, to] = c.amountOwed("p2", "p1") >= 1 ? ["p2", "p1"] : ["p1", "p2"];
  const s = c.addSettlement({ from, to, amountCents: 1, date: D }).id;
  return { p, e, s };
}

export function expectLedgerError(L: Ledger, fn: () => unknown, code: string): void {
  const before = snapshot(L);
  const ids = nextIds(L);
  let err: unknown;
  try {
    fn();
  } catch (e) {
    err = e;
  }
  expect(err, `expected throw with ${code}`).toBeDefined();
  expect(err).toBeInstanceOf(LedgerError);
  expect(err).toBeInstanceOf(Error);
  expect((err as LedgerError).code).toBe(code);
  expect(snapshot(L)).toEqual(before);
  expect(nextIds(L)).toEqual(ids);
}
