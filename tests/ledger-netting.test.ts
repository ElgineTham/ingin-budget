// specs/pairwise-netting.md, ledger part (AC-1 .. AC-11, AC-18 .. AC-23, AC-25; AC-24 is in tests/logic/ledger-properties.test.ts).
// Setup unless stated: p1 Elgine, p2 Celine, p3 Bob (helpers.setup), all dates 2024-03-01.
//   e1 = 6000 paid by p1, equal [p1, p2]   (Celine owes Elgine 3000)
//   e2 = 2000 paid by p2, equal [p1, p2]   (Elgine owes Celine 1000)
import { describe, it, expect } from "vitest";
import { Ledger, LedgerError } from "../src/ledger";
import { D, setup, exp, expectLedgerError, snapshot } from "./helpers";
import { buildScenarioA } from "./logic/scenario";

const EQ12 = { type: "equal", participants: ["p1", "p2"] };

function base(): Ledger {
  const L = setup();
  L.addExpense(exp({ description: "E1", amountCents: 6000, paidBy: "p1", split: EQ12 }));
  L.addExpense(exp({ description: "E2", amountCents: 2000, paidBy: "p2", split: EQ12 }));
  return L;
}

const itemIds = (L: Ledger, d: string, c: string) =>
  L.getBreakdown(d, c).items.map((i: any) => i.expenseId ?? i.settlementId);

const E1_ITEM_FOR_P2 = {
  kind: "expense",
  expenseId: "e1",
  date: D,
  description: "E1",
  expenseAmountCents: 6000,
  shareCents: 3000,
  receiptUrl: null,
  note: null,
  paidBy: "p1",
  effectCents: 3000,
};
const E2_ITEM_FOR_P2 = {
  kind: "expense",
  expenseId: "e2",
  date: D,
  description: "E2",
  expenseAmountCents: 2000,
  shareCents: 1000,
  receiptUrl: null,
  note: null,
  paidBy: "p2",
  effectCents: -1000,
};

describe("contract", () => {
  it("amountOwed returns a plain non-negative integer number", () => {
    const L = base();
    for (const [a, b] of [["p2", "p1"], ["p1", "p2"], ["p3", "p1"]]) {
      const v = L.amountOwed(a, b);
      expect(typeof v).toBe("number");
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
    }
  });

  it("queries do not change state and are deterministic", () => {
    const L = base();
    const before = snapshot(L);
    L.getBreakdown("p2", "p1");
    L.getBreakdown("p1", "p2");
    L.getSummary("p1");
    L.amountOwed("p2", "p1");
    expect(snapshot(L)).toEqual(before);
    expect(L.getBreakdown("p2", "p1")).toEqual(L.getBreakdown("p2", "p1"));
  });

  it("returned breakdown items are not aliased to ledger state", () => {
    const L = base();
    const before = snapshot(L);
    const b = L.getBreakdown("p2", "p1");
    (b.items[0] as any).effectCents = 999999;
    (b as any).totalCents = 5;
    b.items.length = 0;
    expect(snapshot(L)).toEqual(before);
    expect(L.getBreakdown("p2", "p1").totalCents).toBe(2000);
  });

  it("addSettlement input is not mutated", () => {
    const L = base();
    const input = { from: "p2", to: "p1", amountCents: 500, date: D, note: " n " };
    const copy = { ...input };
    L.addSettlement(input);
    expect(input).toEqual(copy);
  });
});

describe("correct behavior", () => {
  it("AC-1: netted amountOwed", () => {
    const L = base();
    expect(L.amountOwed("p2", "p1")).toBe(2000);
    expect(L.amountOwed("p1", "p2")).toBe(0);
  });

  it("AC-2: summaries show each pair in one list only", () => {
    const L = base();
    expect(L.getSummary("p1")).toEqual({
      pay: [],
      request: [{ personId: "p2", amountCents: 2000 }],
      payTotalCents: 0,
      requestTotalCents: 2000,
      balanceCents: 2000,
    });
    expect(L.getSummary("p2")).toEqual({
      pay: [{ personId: "p1", amountCents: 2000 }],
      request: [],
      payTotalCents: 2000,
      requestTotalCents: 0,
      balanceCents: -2000,
    });
  });

  it("AC-3: getBreakdown(p2,p1) has netted total and both-direction items", () => {
    const L = base();
    expect(L.getBreakdown("p2", "p1")).toEqual({
      debtorId: "p2",
      creditorId: "p1",
      totalCents: 2000,
      items: [E1_ITEM_FOR_P2, E2_ITEM_FOR_P2],
    });
  });

  it("AC-3: note and receiptUrl are carried on both kinds of expense item", () => {
    const L = setup();
    L.addExpense(exp({ description: "E1", amountCents: 6000, split: EQ12, receiptUrl: "https://example.com/r1", note: "first" }));
    L.addExpense(exp({ description: "E2", amountCents: 2000, paidBy: "p2", split: EQ12, receiptUrl: "https://example.com/r2", note: "second" }));
    const items = L.getBreakdown("p2", "p1").items as any[];
    expect(items.map((i) => [i.expenseId, i.receiptUrl, i.note])).toEqual([
      ["e1", "https://example.com/r1", "first"],
      ["e2", "https://example.com/r2", "second"],
    ]);
  });

  it("AC-4: getBreakdown(p1,p2) is negative with the same items and negated effects", () => {
    const L = base();
    expect(L.getBreakdown("p1", "p2")).toEqual({
      debtorId: "p1",
      creditorId: "p2",
      totalCents: -2000,
      items: [
        { ...E1_ITEM_FOR_P2, paidBy: "p1", effectCents: -3000 },
        { ...E2_ITEM_FOR_P2, paidBy: "p2", effectCents: 1000 },
      ],
    });
  });

  it("AC-5: paying the net settles the pair completely", () => {
    const L = base();
    const s = L.addSettlement({ from: "p2", to: "p1", amountCents: 2000, date: D });
    expect(s).toEqual({ id: "s1", from: "p2", to: "p1", amountCents: 2000, date: D, note: null });
    expect(L.amountOwed("p2", "p1")).toBe(0);
    expect(L.amountOwed("p1", "p2")).toBe(0);
    for (const id of ["p1", "p2"]) {
      expect(L.getSummary(id)).toEqual({ pay: [], request: [], payTotalCents: 0, requestTotalCents: 0, balanceCents: 0 });
    }
    const b = L.getBreakdown("p2", "p1");
    expect(b.totalCents).toBe(0);
    expect(b.items).toHaveLength(3);
    expect(itemIds(L, "p2", "p1")).toEqual(["e1", "e2", "s1"]);
    expect(b.items[2]).toEqual({
      kind: "settlement",
      settlementId: "s1",
      date: D,
      amountCents: 2000,
      note: null,
      from: "p2",
      to: "p1",
      effectCents: -2000,
    });
  });

  function withBob(): Ledger {
    const L = base();
    L.addExpense(exp({ description: "E3", amountCents: 3000, paidBy: "p1", split: { type: "equal", participants: ["p1", "p3"] } }));
    L.addExpense(exp({ description: "E4", amountCents: 1000, paidBy: "p3", split: { type: "equal", participants: ["p1", "p3"] } }));
    return L;
  }

  it("AC-6: pairs stay separate", () => {
    const L = withBob();
    expect(L.amountOwed("p3", "p1")).toBe(1000); // 1500 - 500
    expect(L.amountOwed("p1", "p3")).toBe(0);
    expect(L.amountOwed("p2", "p1")).toBe(2000);
    expect(L.amountOwed("p1", "p2")).toBe(0);
    expect(itemIds(L, "p2", "p1")).not.toContain("e3");
    expect(itemIds(L, "p2", "p1")).not.toContain("e4");
    expect(itemIds(L, "p2", "p1")).toEqual(["e1", "e2"]);
    expect(L.getSummary("p1").request).toEqual([
      { personId: "p2", amountCents: 2000 },
      { personId: "p3", amountCents: 1000 },
    ]);
    expect(L.getSummary("p1").pay).toEqual([]);
  });

  it("AC-7: a third person's expense does not touch the p1-p2 net", () => {
    const L = withBob();
    L.addExpense(exp({ description: "E5", amountCents: 900, paidBy: "p3", split: { type: "equal", participants: ["p1", "p2", "p3"] } }));
    expect(L.getExpense("e5").shares).toEqual({ p1: 300, p2: 300, p3: 300 });
    expect(L.amountOwed("p1", "p3")).toBe(0);
    expect(L.amountOwed("p3", "p1")).toBe(700); // 1500 - 500 - 300
    expect(L.amountOwed("p2", "p3")).toBe(300);
    expect(L.amountOwed("p3", "p2")).toBe(0);
    expect(L.amountOwed("p2", "p1")).toBe(2000);
    expect(L.amountOwed("p1", "p2")).toBe(0);
    expect(itemIds(L, "p2", "p1")).not.toContain("e5");
    expect(L.getBreakdown("p2", "p1").totalCents).toBe(2000);
  });
});

describe("AC-7 settlements with a third person", () => {
  it("do not appear in the p1-p2 breakdown and do not change its total", () => {
    const L = base();
    L.addExpense(exp({ description: "E3", amountCents: 3000, paidBy: "p1", split: { type: "equal", participants: ["p1", "p3"] } }));
    L.addSettlement({ from: "p3", to: "p1", amountCents: 400, date: D }); // s1
    expect(L.amountOwed("p3", "p1")).toBe(1100);
    expect(itemIds(L, "p2", "p1")).toEqual(["e1", "e2"]);
    expect(itemIds(L, "p1", "p2")).toEqual(["e1", "e2"]);
    expect(L.getBreakdown("p2", "p1").totalCents).toBe(2000);
    expect(itemIds(L, "p3", "p1")).toEqual(["e3", "s1"]);
  });
});

describe("AC-8 balance invariant and definitions (Scenario A)", () => {
  // Definitions straight from the spec, computed from the public lists only.
  function def(L: Ledger) {
    const expenses = L.listExpenses();
    const settlements = L.listSettlements();
    const shareOf = (a: string, b: string) =>
      expenses.filter((e) => e.paidBy === b).reduce((s, e) => s + (e.shares[a] ?? 0), 0);
    const paid = (a: string, b: string) =>
      settlements.filter((s) => s.from === a && s.to === b).reduce((t, s) => t + s.amountCents, 0);
    const net = (a: string, b: string) => shareOf(a, b) - shareOf(b, a) - paid(a, b) + paid(b, a);
    return { net };
  }

  it("AC-8: balances are exactly the pre-netting balances", () => {
    const L = buildScenarioA();
    expect(L.getSummary("p1").balanceCents).toBe(-33500);
    expect(L.getSummary("p2").balanceCents).toBe(42165);
    expect(L.getSummary("p3").balanceCents).toBe(-5332);
    expect(L.getSummary("p4").balanceCents).toBe(-3333);
  });

  it("AC-8: at most one direction is non-zero and amountOwed(a,b) - amountOwed(b,a) == net(a,b) for every pair", () => {
    const L = buildScenarioA();
    const { net } = def(L);
    const ids = L.listPeople().map((p) => p.id);
    expect(ids).toEqual(["p1", "p2", "p3", "p4"]);
    for (const a of ids)
      for (const b of ids) {
        if (a === b) continue;
        expect(L.amountOwed(a, b) === 0 || L.amountOwed(b, a) === 0, `${a}/${b}`).toBe(true);
        expect(L.amountOwed(a, b) - L.amountOwed(b, a), `${a}-${b}`).toBe(net(a, b));
        expect(L.amountOwed(a, b), `${a}>${b}`).toBe(Math.max(0, net(a, b)));
        expect(net(a, b) + net(b, a)).toBe(0);
        expect(L.getBreakdown(a, b).totalCents, `breakdown ${a}>${b}`).toBe(net(a, b));
      }
  });

  it("AC-8: the netted Scenario A amounts", () => {
    const L = buildScenarioA();
    expect(L.amountOwed("p1", "p2")).toBe(42666);
    expect(L.amountOwed("p2", "p1")).toBe(0);
    expect(L.amountOwed("p3", "p1")).toBe(5833);
    expect(L.amountOwed("p1", "p3")).toBe(0);
    expect(L.amountOwed("p2", "p3")).toBe(501);
    expect(L.amountOwed("p4", "p1")).toBe(3333);
  });
});

describe("edits that flip a pair (AC-9, AC-11, AC-25)", () => {
  function paid(): Ledger {
    const L = base();
    L.addSettlement({ from: "p2", to: "p1", amountCents: 2000, date: D });
    return L;
  }

  it("AC-9: deleting e1 after the net was paid succeeds and flips the pair", () => {
    const L = paid();
    expect(L.deleteExpense("e1")).toBeUndefined();
    expect(L.amountOwed("p1", "p2")).toBe(3000); // e2's 1000 plus the 2000 Celine paid
    expect(L.amountOwed("p2", "p1")).toBe(0);
    expect(L.getBreakdown("p1", "p2").totalCents).toBe(3000);
    expect(L.getBreakdown("p2", "p1").totalCents).toBe(-3000);
  });

  it("AC-11: toJSON/fromJSON after AC-9 gives identical results", () => {
    const L = paid();
    L.deleteExpense("e1");
    const L2 = Ledger.fromJSON(JSON.parse(JSON.stringify(L.toJSON())));
    expect(snapshot(L2)).toEqual(snapshot(L));
    expect(L2.amountOwed("p1", "p2")).toBe(3000);
    expect(L2.getBreakdown("p1", "p2")).toEqual(L.getBreakdown("p1", "p2"));
    expect(L2.addExpense(exp()).id).toBe("e3");
  });

  it("AC-11: data from a ledger that never overpaid (old data) loads unchanged, version stays 1", () => {
    const L = paid();
    const data = JSON.parse(JSON.stringify(L.toJSON()));
    expect(data.version).toBe(1);
    const L2 = Ledger.fromJSON(data);
    expect(snapshot(L2)).toEqual(snapshot(L));
    expect(JSON.parse(JSON.stringify(L2.toJSON()))).toEqual(data);
  });

  it("AC-11: data whose payments exceed the debts now loads", () => {
    const L = paid();
    L.deleteExpense("e1"); // payments now exceed what was owed in the old sense
    const L2 = Ledger.fromJSON(JSON.parse(JSON.stringify(L.toJSON())));
    expect(L2.amountOwed("p1", "p2")).toBe(3000);
  });

  it("AC-25: updateExpense lowering a share below what was paid succeeds and the direction flips", () => {
    const L = base();
    L.addSettlement({ from: "p2", to: "p1", amountCents: 2000, date: D });
    // e1 6000 -> 2000: Celine's share 1000, Elgine's share of e2 is 1000
    const e = L.updateExpense("e1", exp({ description: "E1", amountCents: 2000, paidBy: "p1", split: EQ12 }));
    expect(e.shares).toEqual({ p1: 1000, p2: 1000 });
    // net(p2,p1) = 1000 - 1000 - 2000 = -2000
    expect(L.amountOwed("p2", "p1")).toBe(0);
    expect(L.amountOwed("p1", "p2")).toBe(2000);
    expect(L.getBreakdown("p2", "p1").totalCents).toBe(-2000);
  });

  it("AC-25: changing the payer, which used to be OVERPAYMENT, succeeds", () => {
    const L = base();
    L.addSettlement({ from: "p2", to: "p1", amountCents: 2000, date: D });
    L.updateExpense("e1", exp({ description: "E1", amountCents: 6000, paidBy: "p3", split: EQ12 }));
    // p1 and p2 now each owe p3 3000; p2 -> p1 2000 payment stands; e2: p1 owes p2 1000
    expect(L.amountOwed("p1", "p3")).toBe(3000);
    expect(L.amountOwed("p2", "p3")).toBe(3000);
    expect(L.amountOwed("p1", "p2")).toBe(3000); // 1000 (e2) + 2000 paid
    expect(L.amountOwed("p2", "p1")).toBe(0);
  });

  it("AC-25: updating and deleting never throw OVERPAYMENT, however much was paid", () => {
    const L = setup();
    L.addExpense(exp({ amountCents: 9000, split: { type: "equal", participants: ["p1", "p2", "p3"] } }));
    L.addSettlement({ from: "p2", to: "p1", amountCents: 3000, date: D });
    L.addSettlement({ from: "p3", to: "p1", amountCents: 3000, date: D });
    expect(() => L.updateExpense("e1", exp({ amountCents: 3, split: { type: "equal", participants: ["p1", "p2", "p3"] } }))).not.toThrow();
    expect(L.amountOwed("p1", "p2")).toBe(2999);
    expect(L.amountOwed("p1", "p3")).toBe(2999);
    expect(() => L.deleteExpense("e1")).not.toThrow();
    expect(L.amountOwed("p1", "p2")).toBe(3000);
    expect(L.amountOwed("p1", "p3")).toBe(3000);
    expect(() => L.deleteSettlement("s1")).not.toThrow();
  });

  it("AC-25: the other update validations still apply (unknown expense, invalid amount)", () => {
    const L = paid();
    expectLedgerError(L, () => L.updateExpense("e99", exp()), "UNKNOWN_EXPENSE");
    expectLedgerError(L, () => L.deleteExpense("e99"), "UNKNOWN_EXPENSE");
    expectLedgerError(L, () => L.updateExpense("e1", exp({ amountCents: 0 })), "INVALID_AMOUNT");
  });

  it("deleteSettlement only fails with UNKNOWN_SETTLEMENT", () => {
    const L = paid();
    expectLedgerError(L, () => L.deleteSettlement("s99"), "UNKNOWN_SETTLEMENT");
    L.deleteSettlement("s1");
    expect(L.amountOwed("p2", "p1")).toBe(2000);
  });
});

describe("AC-10 partial payment", () => {
  it("AC-10: 500 of 2000 leaves 1500", () => {
    const L = base();
    L.addSettlement({ from: "p2", to: "p1", amountCents: 500, date: D });
    expect(L.amountOwed("p2", "p1")).toBe(1500);
    expect(L.amountOwed("p1", "p2")).toBe(0);
    expect(L.getBreakdown("p2", "p1").totalCents).toBe(1500);
    expect(L.getSummary("p1").request).toEqual([{ personId: "p2", amountCents: 1500 }]);
  });

  it("paying from the creditor side to the debtor is rejected even by 1 cent, then allowed once the net flips", () => {
    const L = base();
    expectLedgerError(L, () => L.addSettlement({ from: "p1", to: "p2", amountCents: 1, date: D }), "OVERPAYMENT");
    L.addSettlement({ from: "p2", to: "p1", amountCents: 2000, date: D });
    L.deleteExpense("e1"); // flips: Elgine now owes Celine 3000
    expect(() => L.addSettlement({ from: "p1", to: "p2", amountCents: 3000, date: D })).not.toThrow();
    expect(L.amountOwed("p1", "p2")).toBe(0);
  });
});

describe("invalid input and errors", () => {
  it("AC-18: 2001 is OVERPAYMENT, 2000 succeeds", () => {
    const L = base();
    expectLedgerError(L, () => L.addSettlement({ from: "p2", to: "p1", amountCents: 2001, date: D }), "OVERPAYMENT");
    expect(L.addSettlement({ from: "p2", to: "p1", amountCents: 2000, date: D }).id).toBe("s1");
    expect(L.amountOwed("p2", "p1")).toBe(0);
  });

  it("AC-19: p1 -> p2 for 1 is OVERPAYMENT; ledger unchanged and no id consumed", () => {
    const L = base();
    expectLedgerError(L, () => L.addSettlement({ from: "p1", to: "p2", amountCents: 1, date: D }), "OVERPAYMENT");
    expect(L.addSettlement({ from: "p2", to: "p1", amountCents: 1, date: D }).id).toBe("s1");
  });

  it("AC-19: a pair that is exactly square rejects payments both ways", () => {
    const L = setup();
    L.addExpense(exp({ amountCents: 2000, paidBy: "p1", split: EQ12 }));
    L.addExpense(exp({ amountCents: 2000, paidBy: "p2", split: EQ12 }));
    expectLedgerError(L, () => L.addSettlement({ from: "p1", to: "p2", amountCents: 1, date: D }), "OVERPAYMENT");
    expectLedgerError(L, () => L.addSettlement({ from: "p2", to: "p1", amountCents: 1, date: D }), "OVERPAYMENT");
  });

  it("AC-18/AC-37: settlement validation order is unchanged, OVERPAYMENT is last", () => {
    const L = base();
    const bad = { from: "p99", to: "p99", amountCents: 999999, date: "bad", note: 5 as any };
    expectLedgerError(L, () => L.addSettlement(bad), "UNKNOWN_PERSON");
    expectLedgerError(L, () => L.addSettlement({ ...bad, from: "p1", to: "p1" }), "SAME_PERSON");
    expectLedgerError(L, () => L.addSettlement({ ...bad, from: "p2", to: "p1", amountCents: 0 }), "INVALID_AMOUNT");
    expectLedgerError(L, () => L.addSettlement({ ...bad, from: "p2", to: "p1" }), "INVALID_DATE");
    expectLedgerError(L, () => L.addSettlement({ ...bad, from: "p2", to: "p1", date: D }), "INVALID_NOTE");
    expectLedgerError(L, () => L.addSettlement({ from: "p2", to: "p1", amountCents: 999999, date: D }), "OVERPAYMENT");
  });

  it("AC-20: amountOwed and getBreakdown errors", () => {
    const L = base();
    expectLedgerError(L, () => L.amountOwed("p99", "p1"), "UNKNOWN_PERSON");
    expectLedgerError(L, () => L.amountOwed("p1", "p99"), "UNKNOWN_PERSON");
    expectLedgerError(L, () => L.amountOwed("p1", "p1"), "SAME_PERSON");
    expectLedgerError(L, () => L.getBreakdown("p99", "p1"), "UNKNOWN_PERSON");
    expectLedgerError(L, () => L.getBreakdown("p1", "p99"), "UNKNOWN_PERSON");
    expectLedgerError(L, () => L.getBreakdown("p2", "p2"), "SAME_PERSON");
    expectLedgerError(L, () => L.getSummary("p99"), "UNKNOWN_PERSON");
    try {
      L.amountOwed("p1", "p1");
    } catch (e) {
      expect(e).toBeInstanceOf(LedgerError);
    }
  });
});

describe("edge cases", () => {
  it("AC-21: creditor -> debtor payment item, ordered e1, s1, e2", () => {
    const L = setup();
    L.addExpense(exp({ description: "E1", amountCents: 6000, paidBy: "p1", split: EQ12 }));
    L.addSettlement({ from: "p2", to: "p1", amountCents: 3000, date: D });
    L.addExpense(exp({ description: "E2", amountCents: 2000, paidBy: "p2", split: EQ12 }));
    expect(L.amountOwed("p1", "p2")).toBe(1000);
    expect(L.amountOwed("p2", "p1")).toBe(0);
    const b = L.getBreakdown("p1", "p2");
    expect(b.totalCents).toBe(1000);
    expect(b.items).toEqual([
      { ...E1_ITEM_FOR_P2, paidBy: "p1", shareCents: 3000, effectCents: -3000 },
      { kind: "settlement", settlementId: "s1", date: D, amountCents: 3000, note: null, from: "p2", to: "p1", effectCents: 3000 },
      { ...E2_ITEM_FOR_P2, paidBy: "p2", shareCents: 1000, effectCents: 1000 },
    ]);
    // the opposite view lists the same items with negated effects
    const r = L.getBreakdown("p2", "p1");
    expect(r.totalCents).toBe(-1000);
    expect(r.items.map((i: any) => i.effectCents)).toEqual([3000, -3000, -1000]);
    expect((r.items[1] as any).from).toBe("p2");
  });

  it("AC-21: date order wins over creation order across item kinds and directions", () => {
    const L = setup();
    L.addExpense(exp({ description: "late", amountCents: 6000, paidBy: "p1", split: EQ12, date: "2024-03-09" })); // e1
    L.addExpense(exp({ description: "early", amountCents: 2000, paidBy: "p2", split: EQ12, date: "2024-03-01" })); // e2
    L.addSettlement({ from: "p2", to: "p1", amountCents: 500, date: "2024-03-05" }); // s1
    L.addSettlement({ from: "p2", to: "p1", amountCents: 100, date: "2024-03-05" }); // s2 same date: creation order
    expect(itemIds(L, "p2", "p1")).toEqual(["e2", "s1", "s2", "e1"]);
    expect(itemIds(L, "p1", "p2")).toEqual(["e2", "s1", "s2", "e1"]);
  });

  it("AC-22: exactly equal both ways gives zero in both directions and empty lists", () => {
    const L = setup();
    L.addExpense(exp({ description: "E1", amountCents: 2000, paidBy: "p1", split: EQ12 }));
    L.addExpense(exp({ description: "E2", amountCents: 2000, paidBy: "p2", split: EQ12 }));
    expect(L.amountOwed("p1", "p2")).toBe(0);
    expect(L.amountOwed("p2", "p1")).toBe(0);
    for (const id of ["p1", "p2"]) {
      const s = L.getSummary(id);
      expect(s.pay).toEqual([]);
      expect(s.request).toEqual([]);
      expect(s.balanceCents).toBe(0);
    }
    const b = L.getBreakdown("p2", "p1");
    expect(b.totalCents).toBe(0);
    expect(itemIds(L, "p2", "p1")).toEqual(["e1", "e2"]);
    expect(b.items.map((i: any) => i.effectCents)).toEqual([1000, -1000]);
  });

  it("AC-23: a pair with no shared items has total 0 and no items", () => {
    const L = base();
    expect(L.getBreakdown("p3", "p1")).toEqual({ debtorId: "p3", creditorId: "p1", totalCents: 0, items: [] });
    expect(L.getBreakdown("p1", "p3")).toEqual({ debtorId: "p1", creditorId: "p3", totalCents: 0, items: [] });
    expect(L.amountOwed("p3", "p1")).toBe(0);
  });

  it("an expense where the payer is not in the split still shows only the pair's own shares", () => {
    const L = setup();
    L.addExpense(exp({ description: "X", amountCents: 1001, paidBy: "p3", split: { type: "equal", participants: ["p1", "p2"] } }));
    expect(L.getExpense("e1").shares).toEqual({ p1: 501, p2: 500 });
    expect(L.getBreakdown("p1", "p3").items).toHaveLength(1);
    expect(L.getBreakdown("p1", "p2").items).toEqual([]);
    expect(L.getBreakdown("p1", "p3").totalCents).toBe(501);
    expect(L.getBreakdown("p3", "p1").totalCents).toBe(-501);
  });

  it("effect signs: settlement from the debtor is negative, from the creditor positive", () => {
    const L = setup();
    L.addExpense(exp({ description: "E1", amountCents: 6000, paidBy: "p1", split: EQ12 }));
    L.addSettlement({ from: "p2", to: "p1", amountCents: 1000, date: D });
    expect((L.getBreakdown("p2", "p1").items[1] as any).effectCents).toBe(-1000);
    expect((L.getBreakdown("p1", "p2").items[1] as any).effectCents).toBe(1000);
  });

  it("effects sum to totalCents, and totalCents equals amountOwed when that is > 0", () => {
    const L = base();
    L.addSettlement({ from: "p2", to: "p1", amountCents: 700, date: D });
    L.addExpense(exp({ description: "E3", amountCents: 500, paidBy: "p2", split: { type: "exact", shares: { p1: 500 } } }));
    for (const [d, c] of [["p2", "p1"], ["p1", "p2"]]) {
      const b = L.getBreakdown(d, c);
      expect(b.items.reduce((s: number, i: any) => s + i.effectCents, 0)).toBe(b.totalCents);
      if (L.amountOwed(d, c) > 0) expect(b.totalCents).toBe(L.amountOwed(d, c));
    }
    expect(L.getBreakdown("p2", "p1").totalCents).toBe(800); // 3000 - 1000 - 500 - 700
  });
});
