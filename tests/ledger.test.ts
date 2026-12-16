import { describe, it, expect } from "vitest";
import { Ledger, LedgerError, MAX_AMOUNT_CENTS } from "../src/ledger";
import { D, setup, exp, expectLedgerError, snapshot } from "./helpers";

const withAc3 = (): Ledger => {
  const L = setup();
  L.addExpense(exp());
  return L;
};

const ids = (L: Ledger) =>
  L.getBreakdown("p2", "p1").items.map((i: any) => i.expenseId ?? i.settlementId);

describe("contract", () => {
  it("exports MAX_AMOUNT_CENTS = 100_000_000", () => {
    expect(MAX_AMOUNT_CENTS).toBe(100_000_000);
  });
  it("LedgerError is an Error with a code", () => {
    const L = new Ledger();
    let err: any;
    try {
      L.getPerson("p1");
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(LedgerError);
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe("UNKNOWN_PERSON");
  });
  it("new Ledger() starts empty", () => {
    const L = new Ledger();
    expect(L.listPeople()).toEqual([]);
    expect(L.listExpenses()).toEqual([]);
    expect(L.listSettlements()).toEqual([]);
  });
  it("IDs are never reused after delete", () => {
    const L = setup();
    L.addExpense(exp());
    L.addExpense(exp());
    L.deleteExpense("e2");
    expect(L.addExpense(exp()).id).toBe("e3");
  });
  it("determinism: same calls give same outputs", () => {
    const a = setup();
    const b = setup();
    expect(a.addExpense(exp())).toEqual(b.addExpense(exp()));
    expect(a.toJSON()).toEqual(b.toJSON());
  });
  it("findPersonByName never throws on non-string", () => {
    const L = setup();
    expect(L.findPersonByName(42 as any)).toBeNull();
    expect(L.findPersonByName(null as any)).toBeNull();
    expect(L.findPersonByName(undefined as any)).toBeNull();
  });
});

describe("correct behavior", () => {
  it("AC-1: people ids, order, getPerson", () => {
    const L = new Ledger();
    expect(L.addPerson("Elgine")).toEqual({ id: "p1", name: "Elgine" });
    expect(L.addPerson("Celine")).toEqual({ id: "p2", name: "Celine" });
    expect(L.listPeople()).toEqual([
      { id: "p1", name: "Elgine" },
      { id: "p2", name: "Celine" },
    ]);
    expect(L.getPerson("p2")).toEqual({ id: "p2", name: "Celine" });
  });

  it("AC-2: trim and findPersonByName", () => {
    const L = new Ledger();
    L.addPerson("Elgine");
    L.addPerson("Celine");
    expect(L.addPerson("  Dana  ")).toEqual({ id: "p3", name: "Dana" });
    expect(L.findPersonByName(" celine ")).toEqual({ id: "p2", name: "Celine" });
    expect(L.findPersonByName("Zed")).toBeNull();
  });

  it("AC-3: equal split, payer participates", () => {
    const L = setup();
    expect(L.addExpense(exp())).toEqual({
      id: "e1",
      description: "Groceries",
      amountCents: 9000,
      paidBy: "p1",
      date: "2024-03-01",
      splitType: "equal",
      shares: { p1: 3000, p2: 3000, p3: 3000 },
      receiptUrl: null,
      note: null,
    });
    expect(L.amountOwed("p2", "p1")).toBe(3000);
    expect(L.amountOwed("p3", "p1")).toBe(3000);
    expect(L.amountOwed("p1", "p2")).toBe(0);
  });

  it("AC-4: remainder goes to participating payer", () => {
    const L = setup();
    const e = L.addExpense(
      exp({ amountCents: 1001, split: { type: "equal", participants: ["p1", "p2"] } }),
    );
    expect(e.shares).toEqual({ p1: 501, p2: 500 });
    expect(L.amountOwed("p2", "p1")).toBe(500);
  });

  it("AC-4b: payer listed last still gets all of the remainder", () => {
    const L = setup(true);
    const e = L.addExpense(
      exp({ amountCents: 1003, split: { type: "equal", participants: ["p2", "p3", "p4", "p1"] } }),
    );
    expect(e.shares).toEqual({ p1: 253, p2: 250, p3: 250, p4: 250 });
    const e2 = L.addExpense(
      exp({ amountCents: 1001, split: { type: "equal", participants: ["p2", "p1"] } }),
    );
    expect(e2.shares).toEqual({ p1: 501, p2: 500 });
  });

  it("AC-5: payer not a participant, remainder in array order", () => {
    const L = setup(true);
    const e = L.addExpense(
      exp({ amountCents: 1001, split: { type: "equal", participants: ["p3", "p2"] } }),
    );
    expect(e.shares).toEqual({ p3: 501, p2: 500 });
    const e2 = L.addExpense(
      exp({ amountCents: 1000, split: { type: "equal", participants: ["p2", "p3", "p4"] } }),
    );
    expect(e2.shares).toEqual({ p2: 334, p3: 333, p4: 333 });
    const e3 = L.addExpense(
      exp({ amountCents: 11, split: { type: "equal", participants: ["p4", "p3", "p2"] } }),
    );
    expect(e3.shares).toEqual({ p4: 4, p3: 4, p2: 3 });
    for (const x of [e, e2, e3]) {
      expect(Object.values(x.shares).reduce((a, b) => a + b, 0)).toBe(x.amountCents);
    }
  });

  it("AC-6: exact split", () => {
    const L = setup();
    const e = L.addExpense(
      exp({ paidBy: "p2", split: { type: "exact", shares: { p1: 6000, p2: 3000 } } }),
    );
    expect(e.splitType).toBe("exact");
    expect(e.shares).toEqual({ p1: 6000, p2: 3000 });
    expect(L.amountOwed("p1", "p2")).toBe(6000);
    expect(L.amountOwed("p2", "p1")).toBe(0);
  });

  it("AC-7: exact split without payer", () => {
    const L = setup();
    L.addExpense(exp({ amountCents: 5000, split: { type: "exact", shares: { p2: 5000 } } }));
    expect(L.amountOwed("p2", "p1")).toBe(5000);
  });

  it("AC-8: netting (supersedes 'no netting'): both directions combine into one amount", () => {
    const L = setup();
    L.addExpense(exp({ amountCents: 2000, split: { type: "equal", participants: ["p1", "p3"] } }));
    L.addExpense(
      exp({ amountCents: 3000, paidBy: "p3", split: { type: "equal", participants: ["p1", "p3"] } }),
    );
    expect(L.amountOwed("p3", "p1")).toBe(0);
    expect(L.amountOwed("p1", "p3")).toBe(500);
    expect(L.getSummary("p1")).toEqual({
      pay: [{ personId: "p3", amountCents: 500 }],
      request: [],
      payTotalCents: 500,
      requestTotalCents: 0,
      balanceCents: -500,
    });
  });

  it("AC-9: summary ordering", () => {
    const L = withAc3();
    expect(L.getSummary("p1").request).toEqual([
      { personId: "p2", amountCents: 3000 },
      { personId: "p3", amountCents: 3000 },
    ]);
    L.addExpense(exp({ amountCents: 5000, split: { type: "exact", shares: { p3: 5000 } } }));
    const s = L.getSummary("p1");
    expect(s.request).toEqual([
      { personId: "p3", amountCents: 8000 },
      { personId: "p2", amountCents: 3000 },
    ]);
    expect(s.pay).toEqual([]);
    expect(s.requestTotalCents).toBe(11000);
    expect(s.payTotalCents).toBe(0);
    expect(s.balanceCents).toBe(11000);
    expect(L.getSummary("p2")).toEqual({
      pay: [{ personId: "p1", amountCents: 3000 }],
      request: [],
      payTotalCents: 3000,
      requestTotalCents: 0,
      balanceCents: -3000,
    });
  });

  it("AC-9b: pay list sorted desc, ties by creation order", () => {
    const L = setup();
    L.addExpense(exp({ paidBy: "p3", amountCents: 500, split: { type: "exact", shares: { p1: 500 } } }));
    L.addExpense(exp({ paidBy: "p2", amountCents: 500, split: { type: "exact", shares: { p1: 500 } } }));
    expect(L.getSummary("p1").pay).toEqual([
      { personId: "p2", amountCents: 500 },
      { personId: "p3", amountCents: 500 },
    ]);
    L.addExpense(exp({ paidBy: "p3", amountCents: 100, split: { type: "exact", shares: { p1: 100 } } }));
    expect(L.getSummary("p1").pay).toEqual([
      { personId: "p3", amountCents: 600 },
      { personId: "p2", amountCents: 500 },
    ]);
  });

  it("AC-10: no activity summary", () => {
    expect(setup().getSummary("p3")).toEqual({
      pay: [],
      request: [],
      payTotalCents: 0,
      requestTotalCents: 0,
      balanceCents: 0,
    });
  });

  it("AC-11: settlement partial", () => {
    const L = withAc3();
    expect(L.addSettlement({ from: "p2", to: "p1", amountCents: 1000, date: "2024-03-02" })).toEqual({
      id: "s1",
      from: "p2",
      to: "p1",
      amountCents: 1000,
      date: "2024-03-02",
      note: null,
    });
    expect(L.amountOwed("p2", "p1")).toBe(2000);
    expect(L.getSummary("p2").pay).toEqual([{ personId: "p1", amountCents: 2000 }]);
  });

  it("AC-12: settle exactly", () => {
    const L = withAc3();
    L.addSettlement({ from: "p2", to: "p1", amountCents: 3000, date: "2024-03-02" });
    expect(L.amountOwed("p2", "p1")).toBe(0);
    expect(L.getSummary("p2").pay).toEqual([]);
    expect(L.getSummary("p1").request).toEqual([{ personId: "p3", amountCents: 3000 }]);
  });

  function ac13(): Ledger {
    const L = setup();
    L.addExpense(exp({ description: "Dinner", receiptUrl: "https://example.com/r1", date: "2024-03-05" }));
    L.addExpense(
      exp({
        description: "Loan",
        amountCents: 5000,
        date: "2024-03-01",
        split: { type: "exact", shares: { p2: 5000 } },
      }),
    );
    L.addSettlement({ from: "p2", to: "p1", amountCents: 2000, date: "2024-03-10", note: "venmo" });
    return L;
  }

  it("AC-13: breakdown", () => {
    const L = ac13();
    expect(L.getBreakdown("p2", "p1")).toEqual({
      debtorId: "p2",
      creditorId: "p1",
      totalCents: 6000,
      items: [
        {
          kind: "expense",
          expenseId: "e2",
          date: "2024-03-01",
          description: "Loan",
          expenseAmountCents: 5000,
          shareCents: 5000,
          receiptUrl: null,
          note: null,
          paidBy: "p1",
          effectCents: 5000,
        },
        {
          kind: "expense",
          expenseId: "e1",
          date: "2024-03-05",
          description: "Dinner",
          expenseAmountCents: 9000,
          shareCents: 3000,
          receiptUrl: "https://example.com/r1",
          note: null,
          paidBy: "p1",
          effectCents: 3000,
        },
        {
          kind: "settlement",
          settlementId: "s1",
          date: "2024-03-10",
          amountCents: 2000,
          note: "venmo",
          from: "p2",
          to: "p1",
          effectCents: -2000,
        },
      ],
    });
  });

  it("AC-14: other breakdowns", () => {
    const L = ac13();
    const b = L.getBreakdown("p3", "p1");
    expect(b.totalCents).toBe(3000);
    expect(b.items).toEqual([
      {
        kind: "expense",
        expenseId: "e1",
        date: "2024-03-05",
        description: "Dinner",
        expenseAmountCents: 9000,
        shareCents: 3000,
        receiptUrl: "https://example.com/r1",
        note: null,
        paidBy: "p1",
        effectCents: 3000,
      },
    ]);
    // Reverse direction now lists the same items with negated effects and a negative total.
    const r = L.getBreakdown("p1", "p2");
    expect(r.debtorId).toBe("p1");
    expect(r.creditorId).toBe("p2");
    expect(r.totalCents).toBe(-6000);
    expect(r.items.map((i: any) => i.expenseId ?? i.settlementId)).toEqual(["e2", "e1", "s1"]);
    expect(r.items.map((i: any) => i.effectCents)).toEqual([-5000, -3000, 2000]);
    expect(r.items.map((i: any) => i.paidBy ?? null)).toEqual(["p1", "p1", null]);
    expect(r.items[2]).toEqual({
      kind: "settlement",
      settlementId: "s1",
      date: "2024-03-10",
      amountCents: 2000,
      note: "venmo",
      from: "p2",
      to: "p1",
      effectCents: 2000,
    });
  });

  it("AC-15: tie order e1, s1, e2", () => {
    const L = setup();
    L.addExpense(exp({ amountCents: 3000 }));
    L.addSettlement({ from: "p2", to: "p1", amountCents: 100, date: D });
    L.addExpense(exp({ amountCents: 3000 }));
    expect(ids(L)).toEqual(["e1", "s1", "e2"]);
  });

  it("AC-15b: updated expense keeps original tie position", () => {
    const L = setup();
    L.addExpense(exp({ amountCents: 3000 }));
    L.addSettlement({ from: "p2", to: "p1", amountCents: 100, date: D });
    L.addExpense(exp({ amountCents: 3000 }));
    L.updateExpense("e1", exp({ amountCents: 6000 }));
    expect(ids(L)).toEqual(["e1", "s1", "e2"]);
  });

  it("AC-16: fully settled still shows history", () => {
    const L = withAc3();
    L.addSettlement({ from: "p2", to: "p1", amountCents: 3000, date: "2024-03-02" });
    const b = L.getBreakdown("p2", "p1");
    expect(b.totalCents).toBe(0);
    expect(b.items).toHaveLength(2);
    expect(b.items[0]).toMatchObject({ kind: "expense", expenseId: "e1" });
    expect(b.items[1]).toMatchObject({ kind: "settlement", settlementId: "s1" });
  });

  it("AC-17: update", () => {
    const L = withAc3();
    const e = L.updateExpense("e1", exp({ amountCents: 6000 }));
    expect(e.id).toBe("e1");
    expect(e.shares).toEqual({ p1: 2000, p2: 2000, p3: 2000 });
    expect(L.amountOwed("p2", "p1")).toBe(2000);
    expect(L.getExpense("e1").amountCents).toBe(6000);
  });

  it("AC-17b: update keeps creation-order position in listExpenses", () => {
    const L = setup();
    L.addExpense(exp());
    L.addExpense(exp());
    L.updateExpense("e1", exp({ description: "Changed" }));
    expect(L.listExpenses().map((e) => e.id)).toEqual(["e1", "e2"]);
    expect(L.listExpenses()[0].description).toBe("Changed");
  });

  it("AC-18: delete", () => {
    const L = withAc3();
    expect(L.deleteExpense("e1")).toBeUndefined();
    expect(L.listExpenses()).toEqual([]);
    expect(L.amountOwed("p2", "p1")).toBe(0);
    expect(L.addExpense(exp()).id).toBe("e2");
  });

  it("AC-19: deleteSettlement", () => {
    const L = withAc3();
    L.addSettlement({ from: "p2", to: "p1", amountCents: 1000, date: "2024-03-02" });
    expect(L.deleteSettlement("s1")).toBeUndefined();
    expect(L.amountOwed("p2", "p1")).toBe(3000);
    expect(L.listSettlements()).toEqual([]);
  });

  it("AC-19b: listSettlements sorted by date, ties by creation", () => {
    const L = withAc3();
    L.addSettlement({ from: "p2", to: "p1", amountCents: 100, date: "2024-03-09" });
    L.addSettlement({ from: "p2", to: "p1", amountCents: 100, date: "2024-03-02" });
    L.addSettlement({ from: "p3", to: "p1", amountCents: 100, date: "2024-03-09" });
    expect(L.listSettlements().map((s) => s.id)).toEqual(["s2", "s1", "s3"]);
  });

  it("AC-20: listExpenses order", () => {
    const L = setup();
    L.addExpense(exp({ date: "2024-03-05" }));
    L.addExpense(exp({ date: "2024-03-01" }));
    L.addExpense(exp({ date: "2024-03-05" }));
    expect(L.listExpenses().map((e) => e.id)).toEqual(["e2", "e1", "e3"]);
  });

  it("AC-21: receiptUrl normalization", () => {
    const L = setup();
    expect(L.addExpense(exp({ receiptUrl: "  https://example.com/r?id=1  " })).receiptUrl).toBe(
      "https://example.com/r?id=1",
    );
    for (const v of ["", "   ", null, undefined]) {
      expect(L.addExpense(exp({ receiptUrl: v })).receiptUrl).toBeNull();
    }
    const o = exp();
    delete o.receiptUrl;
    expect(L.addExpense(o).receiptUrl).toBeNull();
    expect(L.addExpense(exp({ receiptUrl: "http://example.com" })).receiptUrl).toBe("http://example.com");
    expect(L.addExpense(exp({ receiptUrl: "https://EXAMPLE.com" })).receiptUrl).toBe("https://EXAMPLE.com");
  });

  it("AC-22: persistence round trip", () => {
    const L = ac13();
    const data = L.toJSON() as any;
    expect(data.version).toBe(1);
    const L2 = Ledger.fromJSON(JSON.parse(JSON.stringify(data)));
    expect(L2.listPeople()).toEqual(L.listPeople());
    expect(L2.listExpenses()).toEqual(L.listExpenses());
    expect(L2.listSettlements()).toEqual(L.listSettlements());
    for (const p of L.listPeople()) expect(L2.getSummary(p.id)).toEqual(L.getSummary(p.id));
    expect(L2.getBreakdown("p2", "p1")).toEqual(L.getBreakdown("p2", "p1"));
    expect(snapshot(L2)).toEqual(snapshot(L));
    expect(L2.addPerson("Zed").id).toBe("p4");
    expect(L2.addExpense(exp()).id).toBe("e3");
    expect(L2.addSettlement({ from: "p3", to: "p1", amountCents: 100, date: D }).id).toBe("s2");
  });

  it("AC-22b: fromJSON accepts un-stringified toJSON output", () => {
    const L = ac13();
    expect(snapshot(Ledger.fromJSON(L.toJSON()))).toEqual(snapshot(L));
  });

  it("AC-22c: counters survive deletions through persistence", () => {
    const L = setup();
    L.addExpense(exp());
    L.addExpense(exp());
    L.deleteExpense("e2");
    L.addSettlement({ from: "p2", to: "p1", amountCents: 100, date: D });
    L.deleteSettlement("s1");
    const L2 = Ledger.fromJSON(JSON.parse(JSON.stringify(L.toJSON())));
    expect(L2.addExpense(exp()).id).toBe("e3");
    expect(L2.addSettlement({ from: "p2", to: "p1", amountCents: 100, date: D }).id).toBe("s2");
  });

  it("AC-22d: restored ledger is independent of the original", () => {
    const L = ac13();
    const L2 = Ledger.fromJSON(L.toJSON());
    L2.addPerson("Zed");
    expect(L.listPeople()).toHaveLength(3);
  });

  it("AC-23: no aliasing of returned values", () => {
    const L = setup();
    const e = L.addExpense(exp());
    const before = snapshot(L);
    e.shares.p1 = 1;
    (e as any).description = "hacked";
    L.getExpense("e1").shares.p2 = 5;
    L.listExpenses()[0].shares.p3 = 7;
    L.listExpenses().pop();
    L.listPeople().push({ id: "zz", name: "zz" });
    L.listPeople()[0].name = "Hacked";
    L.getPerson("p1").name = "Hacked";
    L.getSummary("p1").request[0].amountCents = 1;
    L.getSummary("p1").request.length = 0;
    L.getBreakdown("p2", "p1").items.length = 0;
    (L.toJSON() as any).version = 99;
    expect(snapshot(L)).toEqual(before);
    expect(L.getExpense("e1").shares).toEqual({ p1: 3000, p2: 3000, p3: 3000 });
    expect(L.getSummary("p1").request).toHaveLength(2);
  });

  it("AC-23b: addSettlement result not aliased", () => {
    const L = withAc3();
    const s = L.addSettlement({ from: "p2", to: "p1", amountCents: 100, date: D });
    s.amountCents = 99999;
    L.listSettlements()[0].amountCents = 5;
    expect(L.listSettlements()[0].amountCents).toBe(100);
    expect(L.amountOwed("p2", "p1")).toBe(2900);
  });

  it("AC-23c: input objects are not mutated", () => {
    const L = setup();
    const input = exp({ receiptUrl: "  https://example.com/x  ", description: "  Spaced  " });
    const copy = JSON.parse(JSON.stringify(input));
    L.addExpense(input);
    expect(input).toEqual(copy);
    const upd = exp({ amountCents: 6000 });
    const copy2 = JSON.parse(JSON.stringify(upd));
    L.updateExpense("e1", upd);
    expect(upd).toEqual(copy2);
    const exact = exp({ amountCents: 5000, split: { type: "exact", shares: { p2: 5000 } } });
    const copy3 = JSON.parse(JSON.stringify(exact));
    L.addExpense(exact);
    expect(exact).toEqual(copy3);
    const st = { from: "p2", to: "p1", amountCents: 100, date: D, note: " n " };
    const copy4 = { ...st };
    L.addSettlement(st);
    expect(st).toEqual(copy4);
  });

  it("AC-23d: mutating input after add does not affect ledger", () => {
    const L = setup();
    const input = exp();
    L.addExpense(input);
    input.split.participants.push("p9");
    input.amountCents = 1;
    expect(L.getExpense("e1").amountCents).toBe(9000);
    expect(L.getExpense("e1").shares).toEqual({ p1: 3000, p2: 3000, p3: 3000 });
    const exact = exp({ amountCents: 5000, split: { type: "exact", shares: { p2: 5000 } } });
    L.addExpense(exact);
    exact.split.shares.p2 = 1;
    expect(L.getExpense("e2").shares).toEqual({ p2: 5000 });
  });

  it("AC-24: instances independent", () => {
    const a = new Ledger();
    const b = new Ledger();
    a.addPerson("A1");
    a.addPerson("A2");
    expect(b.listPeople()).toEqual([]);
    expect(b.addPerson("B1").id).toBe("p1");
    expect(a.listPeople()).toHaveLength(2);
  });
});

describe("invalid input", () => {
  it.each([[""], ["   "], ["x".repeat(51)], [42], [null], [undefined], [{}]])(
    "AC-25: addPerson(%j) -> INVALID_NAME",
    (v) => {
      const L = setup();
      expectLedgerError(L, () => L.addPerson(v as any), "INVALID_NAME");
    },
  );

  it("AC-26: duplicate name", () => {
    const L = setup();
    expectLedgerError(L, () => L.addPerson("elgine "), "DUPLICATE_NAME");
    expectLedgerError(L, () => L.addPerson("ELGINE"), "DUPLICATE_NAME");
  });

  it("AC-27: getPerson unknown", () => {
    const L = setup();
    expectLedgerError(L, () => L.getPerson("p99"), "UNKNOWN_PERSON");
  });

  it.each([[""], ["   "], ["x".repeat(201)], [42], [null], [undefined]])(
    "AC-28: description %j -> INVALID_DESCRIPTION",
    (v) => {
      const L = setup();
      expectLedgerError(L, () => L.addExpense(exp({ description: v })), "INVALID_DESCRIPTION");
    },
  );

  it.each([[0], [-1], [10.5], [NaN], [Infinity], [-Infinity], [100_000_001], ["100"], [null], [undefined]])(
    "AC-29: amountCents %s -> INVALID_AMOUNT",
    (v) => {
      const L = setup();
      expectLedgerError(L, () => L.addExpense(exp({ amountCents: v })), "INVALID_AMOUNT");
    },
  );

  it.each([
    ["2024-02-30"],
    ["2023-02-29"],
    ["2024-13-01"],
    ["2024-00-10"],
    ["2024-1-5"],
    [""],
    ["2024/03/01"],
    [20240301],
    ["2024-03-01 "],
    ["2024-03-00"],
    ["2024-03-32"],
    [null],
    [undefined],
  ])("AC-30: date %j -> INVALID_DATE", (v) => {
    const L = setup();
    expectLedgerError(L, () => L.addExpense(exp({ date: v })), "INVALID_DATE");
  });

  it.each([
    ["javascript:alert(1)"],
    ["ftp://example.com/x"],
    ["not a url"],
    ["https://example.com/" + "a".repeat(2029)],
    [42],
  ])("AC-31: receiptUrl %j -> INVALID_URL", (v) => {
    const L = setup();
    expectLedgerError(L, () => L.addExpense(exp({ receiptUrl: v })), "INVALID_URL");
  });

  it("AC-32: unknown person in paidBy / equal / exact", () => {
    const L = setup();
    expectLedgerError(L, () => L.addExpense(exp({ paidBy: "p99" })), "UNKNOWN_PERSON");
    expectLedgerError(
      L,
      () => L.addExpense(exp({ split: { type: "equal", participants: ["p1", "p99"] } })),
      "UNKNOWN_PERSON",
    );
    expectLedgerError(
      L,
      () => L.addExpense(exp({ split: { type: "exact", shares: { p99: 9000 } } })),
      "UNKNOWN_PERSON",
    );
  });

  it.each([
    ["empty participants", { type: "equal", participants: [] }, 9000],
    ["duplicate participants", { type: "equal", participants: ["p1", "p2", "p2"] }, 9000],
    ["amount 2 among 3", { type: "equal", participants: ["p1", "p2", "p3"] }, 2],
    ["percent type", { type: "percent" }, 9000],
    ["null split", null, 9000],
    ["string split", "equal", 9000],
    ["participants not array", { type: "equal", participants: "p1" }, 9000],
    ["participants missing", { type: "equal" }, 9000],
    ["shares missing", { type: "exact" }, 9000],
    ["shares null", { type: "exact", shares: null }, 9000],
  ])("AC-33: %s -> INVALID_SPLIT", (_n, split, amt) => {
    const L = setup();
    expectLedgerError(L, () => L.addExpense(exp({ split, amountCents: amt })), "INVALID_SPLIT");
  });

  it.each([
    ["empty", {}, 9000],
    ["sum 8999", { p1: 4000, p2: 4999 }, 9000],
    ["sum 9001", { p1: 4000, p2: 5001 }, 9000],
    ["zero share", { p1: 9000, p2: 0 }, 9000],
    ["negative share", { p1: 9100, p2: -100 }, 9000],
    ["fractional share", { p1: 8989.5, p2: 10.5 }, 9000],
    ["string share", { p1: "4000", p2: 5000 }, 9000],
  ])("AC-34: exact %s -> INVALID_SPLIT", (_n, shares, amt) => {
    const L = setup();
    expectLedgerError(
      L,
      () => L.addExpense(exp({ amountCents: amt, split: { type: "exact", shares } })),
      "INVALID_SPLIT",
    );
  });

  it("AC-35: payer is only participant", () => {
    const L = setup();
    expectLedgerError(
      L,
      () => L.addExpense(exp({ split: { type: "equal", participants: ["p1"] } })),
      "INVALID_SPLIT",
    );
    expectLedgerError(
      L,
      () => L.addExpense(exp({ amountCents: 500, split: { type: "exact", shares: { p1: 500 } } })),
      "INVALID_SPLIT",
    );
  });

  it("AC-36: validation order", () => {
    const L = setup();
    expectLedgerError(L, () => L.addExpense(exp({ description: "", amountCents: 0 })), "INVALID_DESCRIPTION");
    expectLedgerError(L, () => L.addExpense(exp({ amountCents: 0, date: "bad" })), "INVALID_AMOUNT");
    expectLedgerError(L, () => L.addExpense(exp({ date: "bad", receiptUrl: "nope" })), "INVALID_DATE");
    expectLedgerError(L, () => L.addExpense(exp({ receiptUrl: "nope", paidBy: "p99" })), "INVALID_URL");
    expectLedgerError(L, () => L.addExpense(exp({ paidBy: "p99", split: null })), "UNKNOWN_PERSON");
  });

  it("AC-37: addSettlement errors", () => {
    const L = withAc3();
    const ok = { from: "p2", to: "p1", amountCents: 100, date: D };
    expectLedgerError(L, () => L.addSettlement({ ...ok, from: "p1", to: "p1" }), "SAME_PERSON");
    expectLedgerError(L, () => L.addSettlement({ ...ok, from: "p99" }), "UNKNOWN_PERSON");
    expectLedgerError(L, () => L.addSettlement({ ...ok, to: "p99" }), "UNKNOWN_PERSON");
    expectLedgerError(L, () => L.addSettlement({ ...ok, amountCents: 0 }), "INVALID_AMOUNT");
    expectLedgerError(L, () => L.addSettlement({ ...ok, amountCents: 10.5 }), "INVALID_AMOUNT");
    expectLedgerError(L, () => L.addSettlement({ ...ok, date: "2024-02-30" }), "INVALID_DATE");
    expectLedgerError(L, () => L.addSettlement({ ...ok, note: "x".repeat(201) }), "INVALID_NOTE");
    expectLedgerError(L, () => L.addSettlement({ ...ok, note: 5 as any }), "INVALID_NOTE");
  });

  it("AC-37b: settlement validation order", () => {
    const L = withAc3();
    const bad = { from: "p99", to: "p99", amountCents: 0, date: "bad", note: 5 as any };
    expectLedgerError(L, () => L.addSettlement(bad), "UNKNOWN_PERSON");
    expectLedgerError(L, () => L.addSettlement({ ...bad, from: "p1", to: "p1" }), "SAME_PERSON");
    expectLedgerError(L, () => L.addSettlement({ ...bad, from: "p2", to: "p1" }), "INVALID_AMOUNT");
    expectLedgerError(
      L,
      () => L.addSettlement({ ...bad, from: "p2", to: "p1", amountCents: 999999 }),
      "INVALID_DATE",
    );
    expectLedgerError(
      L,
      () => L.addSettlement({ ...bad, from: "p2", to: "p1", amountCents: 999999, date: D }),
      "INVALID_NOTE",
    );
  });

  it("AC-38: overpayment", () => {
    const L = withAc3();
    expectLedgerError(
      L,
      () => L.addSettlement({ from: "p2", to: "p1", amountCents: 3001, date: D }),
      "OVERPAYMENT",
    );
    expectLedgerError(
      L,
      () => L.addSettlement({ from: "p1", to: "p2", amountCents: 1, date: D }),
      "OVERPAYMENT",
    );
  });

  function settled(): Ledger {
    const L = withAc3();
    L.addSettlement({ from: "p2", to: "p1", amountCents: 3000, date: "2024-03-02" });
    return L;
  }

  it("AC-39 (netting): delete/update expense that makes payments exceed the debt now succeeds", () => {
    const L = settled();
    L.updateExpense("e1", exp({ amountCents: 6000 }));
    expect(L.getExpense("e1").shares).toEqual({ p1: 2000, p2: 2000, p3: 2000 });
    // p2 paid 3000, now owes 2000: the 1000 difference is owed back
    expect(L.amountOwed("p2", "p1")).toBe(0);
    expect(L.amountOwed("p1", "p2")).toBe(1000);
    expect(L.deleteExpense("e1")).toBeUndefined();
    expect(L.listExpenses()).toEqual([]);
    expect(L.amountOwed("p2", "p1")).toBe(0);
    expect(L.amountOwed("p1", "p2")).toBe(3000);
  });

  it("AC-39b (netting): update keeping owed >= settled succeeds; payer change succeeds too and flips the pair", () => {
    const L = settled();
    expect(L.updateExpense("e1", exp({ description: "Renamed" })).description).toBe("Renamed");
    L.updateExpense("e1", exp({ amountCents: 12000 }));
    expect(L.amountOwed("p2", "p1")).toBe(1000);
    const e = L.updateExpense("e1", exp({ paidBy: "p3" }));
    expect(e.paidBy).toBe("p3");
    // p2 now owes p3 3000 and p1 owes p3 3000; p2 paid p1 3000 which p1 now owes back
    expect(L.amountOwed("p2", "p3")).toBe(3000);
    expect(L.amountOwed("p1", "p3")).toBe(3000);
    expect(L.amountOwed("p1", "p2")).toBe(3000);
    expect(L.amountOwed("p2", "p1")).toBe(0);
  });

  it("AC-39c: deleting expense is fine once settlement is deleted", () => {
    const L = settled();
    L.deleteSettlement("s1");
    L.deleteExpense("e1");
    expect(L.listExpenses()).toEqual([]);
  });

  it("AC-39d (netting): deleting any expense is fine, covered by a payment or not", () => {
    const L = settled();
    L.addExpense(exp({ amountCents: 5000, split: { type: "exact", shares: { p2: 5000 } } }));
    L.deleteExpense("e2");
    expect(L.amountOwed("p2", "p1")).toBe(0);
    L.deleteExpense("e1");
    expect(L.listExpenses()).toEqual([]);
    expect(L.amountOwed("p1", "p2")).toBe(3000);
  });

  it("AC-40: unknown expense/settlement", () => {
    const L = withAc3();
    expectLedgerError(L, () => L.updateExpense("e99", exp()), "UNKNOWN_EXPENSE");
    expectLedgerError(L, () => L.updateExpense("e99", exp({ amountCents: 0 })), "UNKNOWN_EXPENSE");
    expectLedgerError(L, () => L.deleteExpense("e99"), "UNKNOWN_EXPENSE");
    expectLedgerError(L, () => L.getExpense("e99"), "UNKNOWN_EXPENSE");
    expectLedgerError(L, () => L.deleteSettlement("s99"), "UNKNOWN_SETTLEMENT");
  });

  it("AC-41: update with invalid input", () => {
    const L = withAc3();
    const e1 = L.getExpense("e1");
    expectLedgerError(L, () => L.updateExpense("e1", exp({ amountCents: 0 })), "INVALID_AMOUNT");
    expectLedgerError(L, () => L.updateExpense("e1", exp({ description: "" })), "INVALID_DESCRIPTION");
    expectLedgerError(
      L,
      () => L.updateExpense("e1", exp({ split: { type: "equal", participants: ["p1"] } })),
      "INVALID_SPLIT",
    );
    expect(L.getExpense("e1")).toEqual(e1);
  });

  it("AC-42: query errors", () => {
    const L = withAc3();
    expectLedgerError(L, () => L.getSummary("p99"), "UNKNOWN_PERSON");
    expectLedgerError(L, () => L.getBreakdown("p99", "p1"), "UNKNOWN_PERSON");
    expectLedgerError(L, () => L.getBreakdown("p1", "p99"), "UNKNOWN_PERSON");
    expectLedgerError(L, () => L.amountOwed("p1", "p99"), "UNKNOWN_PERSON");
    expectLedgerError(L, () => L.amountOwed("p99", "p1"), "UNKNOWN_PERSON");
    expectLedgerError(L, () => L.getBreakdown("p1", "p1"), "SAME_PERSON");
    expectLedgerError(L, () => L.amountOwed("p1", "p1"), "SAME_PERSON");
  });

  it("AC-43: fromJSON invalid", () => {
    const L = withAc3();
    const v2: any = JSON.parse(JSON.stringify(L.toJSON()));
    v2.version = 2;
    for (const bad of [null, "x", {}, { version: 2 }, undefined, 5, [], { version: 1 }, v2]) {
      let err: any;
      try {
        Ledger.fromJSON(bad as any);
      } catch (e) {
        err = e;
      }
      expect(err, JSON.stringify(bad)).toBeInstanceOf(LedgerError);
      expect(err).toBeInstanceOf(Error);
      expect(err.code).toBe("INVALID_DATA");
    }
  });

  // Shape of toJSON is implementation-defined, so corruptions are located structurally.
  it("AC-43b: fromJSON rejects data violating rules", () => {
    const L = withAc3();
    L.addSettlement({ from: "p2", to: "p1", amountCents: 1000, date: D });
    const walk = (o: any, fn: (k: string, parent: any) => void) => {
      if (o && typeof o === "object") {
        for (const k of Object.keys(o)) {
          fn(k, o);
          walk(o[k], fn);
        }
      }
    };
    const corruptions: [string, (k: string, p: any) => void][] = [
      ["expense amount 0", (k, p) => { if (k === "amountCents" && p.paidBy !== undefined) p[k] = 0; }],
      ["expense date invalid", (k, p) => { if (k === "date" && p.paidBy !== undefined) p[k] = "2024-02-30"; }],
      ["expense paidBy unknown", (k, p) => { if (k === "paidBy") p[k] = "p99"; }],
      ["settlement from == to", (k, p) => { if (k === "from") p.to = p.from; }],
      ["person name empty", (k, p) => { if (k === "name") p[k] = ""; }],
      ["receipt url invalid", (k, p) => { if (k === "receiptUrl" && p.paidBy !== undefined) p[k] = "javascript:x"; }],
    ];
    for (const [name, f] of corruptions) {
      const d: any = JSON.parse(JSON.stringify(L.toJSON()));
      walk(d, f);
      let err: any;
      try {
        Ledger.fromJSON(d);
      } catch (e) {
        err = e;
      }
      expect(err, name).toBeInstanceOf(LedgerError);
      expect(err.code, name).toBe("INVALID_DATA");
    }
  });

  it("AC-43c (netting): fromJSON no longer rejects data whose payments exceed debts", () => {
    const L = withAc3();
    L.addSettlement({ from: "p2", to: "p1", amountCents: 1000, date: D });
    const d: any = JSON.parse(JSON.stringify(L.toJSON()));
    const walk = (o: any) => {
      if (o && typeof o === "object") {
        for (const k of Object.keys(o)) {
          if (k === "amountCents" && o.from !== undefined) o[k] = 999999;
          else walk(o[k]);
        }
      }
    };
    walk(d);
    const L2 = Ledger.fromJSON(d);
    expect(L2.listSettlements()[0].amountCents).toBe(999999);
    expect(L2.amountOwed("p1", "p2")).toBe(999999 - 3000);
    expect(L2.amountOwed("p2", "p1")).toBe(0);
  });

  it("AC-44: failures consume no IDs", () => {
    const L = setup();
    expect(() => L.addExpense(exp({ amountCents: 0 }))).toThrow(LedgerError);
    expect(() => L.addPerson("")).toThrow(LedgerError);
    expect(() => L.addPerson("Bob")).toThrow(LedgerError);
    expect(L.addPerson("Dana").id).toBe("p4");
    expect(L.addExpense(exp()).id).toBe("e1");
    expect(() => L.addSettlement({ from: "p2", to: "p1", amountCents: 999999, date: D })).toThrow(LedgerError);
    expect(() => L.addSettlement({ from: "p2", to: "p2", amountCents: 1, date: D })).toThrow(LedgerError);
    expect(L.addSettlement({ from: "p2", to: "p1", amountCents: 100, date: D }).id).toBe("s1");
    expect(() => L.updateExpense("e1", exp({ amountCents: 0 }))).toThrow(LedgerError);
    expect(L.addExpense(exp()).id).toBe("e2");
  });
});

describe("edge cases", () => {
  it("AC-45: name boundaries and unicode", () => {
    const L = new Ledger();
    expect(L.addPerson("x".repeat(50)).name).toBe("x".repeat(50));
    const M = setup();
    expectLedgerError(M, () => M.addPerson("x".repeat(51)), "INVALID_NAME");
    const L2 = new Ledger();
    expect(L2.addPerson("Céline 💕")).toEqual({ id: "p1", name: "Céline 💕" });
    expect(L2.findPersonByName("céline 💕")).toEqual({ id: "p1", name: "Céline 💕" });
    expect(new Ledger().addPerson(" " + "x".repeat(50) + " ").name).toBe("x".repeat(50));
  });

  it("AC-46: amount boundaries", () => {
    const L = setup();
    const e1 = L.addExpense(exp({ amountCents: 1, split: { type: "exact", shares: { p2: 1 } } }));
    expect(e1.shares).toEqual({ p2: 1 });
    const e2 = L.addExpense(
      exp({ amountCents: 100_000_000, split: { type: "equal", participants: ["p1", "p2"] } }),
    );
    expect(e2.shares).toEqual({ p1: 50_000_000, p2: 50_000_000 });
    expectLedgerError(L, () => L.addExpense(exp({ amountCents: 100_000_001 })), "INVALID_AMOUNT");
  });

  it("AC-47: amount equals participant count", () => {
    const L = setup();
    expect(L.addExpense(exp({ amountCents: 3 })).shares).toEqual({ p1: 1, p2: 1, p3: 1 });
    expectLedgerError(L, () => L.addExpense(exp({ amountCents: 2 })), "INVALID_SPLIT");
  });

  it("AC-48: description boundary", () => {
    const L = setup();
    expect(L.addExpense(exp({ description: "x".repeat(200) })).description).toBe("x".repeat(200));
    expectLedgerError(L, () => L.addExpense(exp({ description: "x".repeat(201) })), "INVALID_DESCRIPTION");
    expect(L.addExpense(exp({ description: "  Rent  " })).description).toBe("Rent");
    expect(L.addExpense(exp({ description: " " + "x".repeat(200) + " " })).description).toBe("x".repeat(200));
  });

  it("AC-49: note boundary", () => {
    const L = withAc3();
    const mk = (note: any) => L.addSettlement({ from: "p2", to: "p1", amountCents: 1, date: D, note });
    expect(mk("x".repeat(200)).note).toBe("x".repeat(200));
    expect(mk("  venmo ").note).toBe("venmo");
    expect(mk("").note).toBeNull();
    expect(mk("   ").note).toBeNull();
    expect(mk(null).note).toBeNull();
    expect(mk(undefined).note).toBeNull();
    expectLedgerError(L, () => mk("x".repeat(201)), "INVALID_NOTE");
  });

  it("AC-50: date boundaries", () => {
    const L = setup();
    expect(L.addExpense(exp({ date: "2024-02-29" })).date).toBe("2024-02-29");
    expectLedgerError(L, () => L.addExpense(exp({ date: "2023-02-29" })), "INVALID_DATE");
    expect(L.addExpense(exp({ date: "2024-12-31" })).date).toBe("2024-12-31");
    expectLedgerError(L, () => L.addExpense(exp({ date: "2024-04-31" })), "INVALID_DATE");
    expect(L.addExpense(exp({ date: "2000-02-29" })).date).toBe("2000-02-29");
    expectLedgerError(L, () => L.addExpense(exp({ date: "1900-02-29" })), "INVALID_DATE");
    const S = withAc3();
    expectLedgerError(
      S,
      () => S.addSettlement({ from: "p2", to: "p1", amountCents: 1, date: "2023-02-29" }),
      "INVALID_DATE",
    );
    expect(S.addSettlement({ from: "p2", to: "p1", amountCents: 1, date: "2024-02-29" }).date).toBe(
      "2024-02-29",
    );
  });

  it("AC-51: URL length boundary", () => {
    const L = setup();
    const ok = "https://example.com/" + "a".repeat(2028);
    expect(ok.length).toBe(2048);
    expect(L.addExpense(exp({ receiptUrl: ok })).receiptUrl).toBe(ok);
    expectLedgerError(L, () => L.addExpense(exp({ receiptUrl: ok + "a" })), "INVALID_URL");
    expect(L.addExpense(exp({ receiptUrl: " " + ok + " " })).receiptUrl).toBe(ok);
  });

  it("AC-52: settlement boundaries", () => {
    const L = withAc3();
    L.addSettlement({ from: "p2", to: "p1", amountCents: 1000, date: D });
    L.addSettlement({ from: "p2", to: "p1", amountCents: 2000, date: D });
    expect(L.amountOwed("p2", "p1")).toBe(0);
    expectLedgerError(
      L,
      () => L.addSettlement({ from: "p2", to: "p1", amountCents: 1, date: D }),
      "OVERPAYMENT",
    );
    const N = withAc3();
    expectLedgerError(
      N,
      () => N.addSettlement({ from: "p2", to: "p1", amountCents: 3001, date: D }),
      "OVERPAYMENT",
    );
  });

  it("AC-52b (netting): overpayment check uses the netted amount", () => {
    const L = setup();
    L.addExpense(exp({ amountCents: 2000, split: { type: "equal", participants: ["p1", "p3"] } }));
    L.addExpense(
      exp({ amountCents: 3000, paidBy: "p3", split: { type: "equal", participants: ["p1", "p3"] } }),
    );
    // p3 owes p1 1000, p1 owes p3 1500: net p1 owes p3 500
    expectLedgerError(
      L,
      () => L.addSettlement({ from: "p3", to: "p1", amountCents: 1, date: D }),
      "OVERPAYMENT",
    );
    expectLedgerError(
      L,
      () => L.addSettlement({ from: "p1", to: "p3", amountCents: 501, date: D }),
      "OVERPAYMENT",
    );
    L.addSettlement({ from: "p1", to: "p3", amountCents: 500, date: D });
    expect(L.amountOwed("p1", "p3")).toBe(0);
    expect(L.amountOwed("p3", "p1")).toBe(0);
  });

  it("AC-53: scale", () => {
    const L = setup();
    for (let i = 0; i < 1000; i++) {
      L.addExpense(exp({ amountCents: 2, split: { type: "equal", participants: ["p1", "p2"] } }));
    }
    expect(L.amountOwed("p2", "p1")).toBe(1000);
    const b = L.getBreakdown("p2", "p1");
    expect(b.items.length).toBe(1000);
    expect(b.totalCents).toBe(1000);
    expect(L.listExpenses()).toHaveLength(1000);
    expect(L.listExpenses()[999].id).toBe("e1000");
  });

  it("AC-54 (netting): one list per person and balance identity", () => {
    const L = setup();
    L.addExpense(exp({ amountCents: 2000, split: { type: "equal", participants: ["p1", "p3"] } }));
    L.addExpense(
      exp({ amountCents: 3000, paidBy: "p3", split: { type: "equal", participants: ["p1", "p3"] } }),
    );
    L.addExpense(exp({ amountCents: 700, paidBy: "p2", split: { type: "exact", shares: { p1: 700 } } }));
    for (const p of L.listPeople()) {
      const s = L.getSummary(p.id);
      expect(s.balanceCents).toBe(s.requestTotalCents - s.payTotalCents);
      expect(s.payTotalCents).toBe(s.pay.reduce((a, x) => a + x.amountCents, 0));
      expect(s.requestTotalCents).toBe(s.request.reduce((a, x) => a + x.amountCents, 0));
      for (const x of s.pay) expect(s.request.map((y) => y.personId)).not.toContain(x.personId);
    }
    const s1 = L.getSummary("p1");
    expect(s1.pay).toEqual([
      { personId: "p2", amountCents: 700 },
      { personId: "p3", amountCents: 500 },
    ]);
    expect(s1.request).toEqual([]);
    expect(s1.balanceCents).toBe(1000 - (1500 + 700));
  });
});
