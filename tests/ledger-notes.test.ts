// Spec: specs/notes-and-payment-color.md, Part 1 (ledger). AC-1..7, 13..16, 19, 21.
import { describe, it, expect } from "vitest";
import { Ledger, LedgerError } from "../src/ledger";
import { setup, exp, expectLedgerError, D } from "./helpers";

const EQ2 = { type: "equal", participants: ["p1", "p2"] };
const dinner = (over: Record<string, any> = {}) =>
  exp({ description: "Dinner", amountCents: 3000, paidBy: "p1", split: EQ2, ...over });

const plain = (x: unknown): any => JSON.parse(JSON.stringify(x));

/** Locate expense records structurally (toJSON shape is implementation-defined). */
function expenseRecords(data: any): any[] {
  const out: any[] = [];
  const walk = (o: any) => {
    if (Array.isArray(o)) o.forEach(walk);
    else if (o && typeof o === "object") {
      if ("paidBy" in o && "amountCents" in o && !("from" in o)) out.push(o);
      Object.values(o).forEach(walk);
    }
  };
  walk(data);
  return out;
}

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(LedgerError);
    return (e as LedgerError).code;
  }
  return "NO_ERROR";
}

describe("Expense notes: ledger", () => {
  it("AC-1: note is trimmed, returned, and visible via getExpense and listExpenses", () => {
    const L = setup();
    const e = L.addExpense(dinner({ note: "  Celine's birthday  " }));
    expect(e.note).toBe("Celine's birthday");
    expect(L.getExpense("e1").note).toBe("Celine's birthday");
    expect(L.listExpenses()[0].note).toBe("Celine's birthday");
  });

  it("AC-1: full expense shape includes note", () => {
    const L = setup();
    expect(L.addExpense(dinner({ note: "hi" }))).toEqual({
      id: "e1",
      description: "Dinner",
      amountCents: 3000,
      paidBy: "p1",
      date: D,
      splitType: "equal",
      shares: { p1: 1500, p2: 1500 },
      receiptUrl: null,
      note: "hi",
    });
  });

  it("AC-2: missing key, null and whitespace-only all store null", () => {
    const L = setup();
    expect(L.addExpense(dinner()).note).toBeNull();
    expect(L.addExpense(dinner({ note: null })).note).toBeNull();
    expect(L.addExpense(dinner({ note: "   " })).note).toBeNull();
    expect(L.addExpense(dinner({ note: undefined })).note).toBeNull();
    expect(L.addExpense(dinner({ note: "" })).note).toBeNull();
    for (const e of L.listExpenses()) {
      expect(e.note).toBeNull();
      expect(Object.prototype.hasOwnProperty.call(e, "note")).toBe(true);
    }
  });

  it("AC-3: exactly 200 chars accepted unchanged; 200 with surrounding spaces trimmed; 199 ok; 201 rejected", () => {
    const L = setup();
    const n200 = "x".repeat(200);
    expect(L.addExpense(dinner({ note: n200 })).note).toBe(n200);
    expect(L.addExpense(dinner({ note: "  " + n200 + "  " })).note).toBe(n200);
    expect(L.addExpense(dinner({ note: "x".repeat(199) })).note).toBe("x".repeat(199));
    expectLedgerError(L, () => L.addExpense(dinner({ note: "x".repeat(201) })), "INVALID_NOTE");
    expectLedgerError(L, () => L.addExpense(dinner({ note: " " + "x".repeat(201) + " " })), "INVALID_NOTE");
  });

  it("AC-4: updateExpense sets the note, and a following update without note clears it", () => {
    const L = setup();
    L.addExpense(dinner({ note: "first" }));
    const u = L.updateExpense("e1", dinner({ note: "changed" }));
    expect(u.note).toBe("changed");
    expect(L.getExpense("e1").note).toBe("changed");
    const u2 = L.updateExpense("e1", dinner());
    expect(u2.note).toBeNull();
    expect(L.getExpense("e1").note).toBeNull();
    L.updateExpense("e1", dinner({ note: "again" }));
    L.updateExpense("e1", dinner({ note: null }));
    expect(L.getExpense("e1").note).toBeNull();
    L.updateExpense("e1", dinner({ note: "  trimmed " }));
    expect(L.getExpense("e1").note).toBe("trimmed");
    L.updateExpense("e1", dinner({ note: "   " }));
    expect(L.getExpense("e1").note).toBeNull();
  });

  it("AC-5: breakdown expense items carry the note (or null)", () => {
    const L = setup();
    L.addExpense(dinner({ note: "  Celine's birthday  " }));
    L.addExpense(dinner({ description: "Lunch", date: "2024-03-02" }));
    const items = L.getBreakdown("p2", "p1").items as any[];
    expect(items).toHaveLength(2);
    const e1 = items.find((i) => i.expenseId === "e1");
    const e2 = items.find((i) => i.expenseId === "e2");
    expect(e1.note).toBe("Celine's birthday");
    expect(e2.note).toBeNull();
    expect(Object.prototype.hasOwnProperty.call(e2, "note")).toBe(true);
    expect(e1).toEqual({
      kind: "expense",
      expenseId: "e1",
      date: D,
      description: "Dinner",
      expenseAmountCents: 3000,
      shareCents: 1500,
      receiptUrl: null,
      note: "Celine's birthday",
      paidBy: "p1",
      effectCents: 1500,
    });
  });

  it("AC-5: breakdown note follows an update", () => {
    const L = setup();
    L.addExpense(dinner({ note: "a" }));
    L.updateExpense("e1", dinner({ note: "b" }));
    expect((L.getBreakdown("p2", "p1").items[0] as any).note).toBe("b");
    L.updateExpense("e1", dinner());
    expect((L.getBreakdown("p2", "p1").items[0] as any).note).toBeNull();
  });

  it("AC-6: toJSON has note on every expense record and fromJSON round-trips notes exactly", () => {
    const L = setup();
    L.addExpense(dinner({ note: "  Celine's birthday  " }));
    L.addExpense(dinner({ description: "Lunch" }));
    L.addExpense(dinner({ description: "Long", note: "y".repeat(200) }));
    const data = plain(L.toJSON());
    const recs = expenseRecords(data);
    expect(recs).toHaveLength(3);
    for (const r of recs) expect(Object.prototype.hasOwnProperty.call(r, "note")).toBe(true);
    expect(recs.map((r) => r.note).sort()).toEqual([null, "Celine's birthday", "y".repeat(200)].sort());
    expect(data.version).toBe(1);
    const L2 = Ledger.fromJSON(data);
    expect(L2.listExpenses()).toEqual(L.listExpenses());
    expect(L2.getExpense("e1").note).toBe("Celine's birthday");
    expect(L2.getExpense("e2").note).toBeNull();
    expect(L2.getExpense("e3").note).toBe("y".repeat(200));
    expect(plain(L2.toJSON())).toEqual(data);
    expect(Ledger.fromJSON(L.toJSON()).listExpenses()).toEqual(L.listExpenses());
  });

  it("AC-7: old-format data (no note keys) loads with note null and unchanged balances", () => {
    const L = setup();
    L.addExpense(dinner());
    // netting: the payment must be recorded while Celine still owes Elgine on net, i.e. before Rent
    L.addSettlement({ from: "p2", to: "p1", amountCents: 500, date: D, note: "venmo" });
    L.addExpense(
      dinner({
        description: "Rent",
        amountCents: 9000,
        paidBy: "p2",
        split: { type: "equal", participants: ["p1", "p2", "p3"] },
      }),
    );
    const old = plain(L.toJSON());
    const recs = expenseRecords(old);
    expect(recs).toHaveLength(2);
    for (const r of recs) delete r.note;
    for (const r of expenseRecords(old)) expect("note" in r).toBe(false);
    const L2 = Ledger.fromJSON(old);
    expect(L2.listExpenses().map((e) => e.note)).toEqual([null, null]);
    for (const a of ["p1", "p2", "p3"]) {
      expect(L2.getSummary(a)).toEqual(L.getSummary(a));
      for (const b of ["p1", "p2", "p3"]) if (a !== b) expect(L2.amountOwed(a, b)).toBe(L.amountOwed(a, b));
    }
    expect(L2.listSettlements()).toEqual(L.listSettlements());
    for (const r of expenseRecords(plain(L2.toJSON()))) expect(r.note).toBeNull();
    expect(L2.addExpense(dinner()).id).toBe("e3");
  });

  it("AC-7: a mix of records with and without note keys loads", () => {
    const L = setup();
    L.addExpense(dinner({ note: "kept" }));
    L.addExpense(dinner({ description: "Two" }));
    const d = plain(L.toJSON());
    const second = expenseRecords(d).find((r) => r.description === "Two");
    delete second.note;
    const L2 = Ledger.fromJSON(d);
    expect(L2.getExpense("e1").note).toBe("kept");
    expect(L2.getExpense("e2").note).toBeNull();
  });

  it("AC-13: INVALID_NOTE for 201 chars and non-strings; no id consumed", () => {
    const L = setup();
    L.addExpense(dinner());
    for (const bad of ["x".repeat(201), 5, {}, [], true, 0]) {
      expectLedgerError(L, () => L.addExpense(dinner({ note: bad })), "INVALID_NOTE");
    }
    expect(L.addExpense(dinner()).id).toBe("e2");
    expect(L.listExpenses()).toHaveLength(2);
  });

  it("AC-14: existing errors take priority over INVALID_NOTE", () => {
    const L = setup();
    const bad = "x".repeat(201);
    expectLedgerError(L, () => L.addExpense(dinner({ amountCents: 0, note: bad })), "INVALID_AMOUNT");
    expectLedgerError(L, () => L.addExpense(dinner({ split: { type: "percent" }, note: bad })), "INVALID_SPLIT");
    expectLedgerError(L, () => L.addExpense(dinner({ paidBy: "p99", note: bad })), "UNKNOWN_PERSON");
    expectLedgerError(L, () => L.addExpense(dinner({ description: "", note: 5 })), "INVALID_DESCRIPTION");
    expectLedgerError(L, () => L.addExpense(dinner({ date: "bad", note: 5 })), "INVALID_DATE");
    expectLedgerError(L, () => L.addExpense(dinner({ receiptUrl: "nope", note: 5 })), "INVALID_URL");
  });

  it("AC-14: same priority on updateExpense", () => {
    const L = setup();
    L.addExpense(dinner({ note: "orig" }));
    const bad = "x".repeat(201);
    expectLedgerError(L, () => L.updateExpense("e1", dinner({ amountCents: 0, note: bad })), "INVALID_AMOUNT");
    expectLedgerError(L, () => L.updateExpense("e1", dinner({ split: { type: "percent" }, note: bad })), "INVALID_SPLIT");
    expectLedgerError(L, () => L.updateExpense("e1", dinner({ paidBy: "p99", note: bad })), "UNKNOWN_PERSON");
    expectLedgerError(L, () => L.updateExpense("e99", dinner({ note: bad })), "UNKNOWN_EXPENSE");
  });

  it("AC-14 (netting): updateExpense no longer has an OVERPAYMENT check, so INVALID_NOTE is reported; expense unchanged", () => {
    const L = setup();
    L.addExpense(dinner({ note: "orig" }));
    L.addSettlement({ from: "p2", to: "p1", amountCents: 1500, date: D });
    const before = L.getExpense("e1");
    expectLedgerError(
      L,
      () =>
        L.updateExpense(
          "e1",
          dinner({ split: { type: "exact", shares: { p1: 2000, p2: 1000 } }, note: "x".repeat(201) }),
        ),
      "INVALID_NOTE",
    );
    expect(L.getExpense("e1")).toEqual(before);
    expect(L.getExpense("e1").note).toBe("orig");
  });

  it("AC-15: updateExpense with 201-char note fails and keeps old values including old note", () => {
    const L = setup();
    L.addExpense(dinner({ note: "orig" }));
    const before = L.getExpense("e1");
    expectLedgerError(
      L,
      () => L.updateExpense("e1", dinner({ description: "Changed", amountCents: 6000, note: "x".repeat(201) })),
      "INVALID_NOTE",
    );
    expect(L.getExpense("e1")).toEqual(before);
    expect(L.getExpense("e1").note).toBe("orig");
    expectLedgerError(L, () => L.updateExpense("e1", dinner({ note: 5 })), "INVALID_NOTE");
    expect(L.getExpense("e1").note).toBe("orig");
  });

  it("AC-16: fromJSON rejects non-normalized or invalid note values", () => {
    const L = setup();
    L.addExpense(dinner({ note: "fine" }));
    for (const bad of [" padded ", "", "x".repeat(201), 5, "trailing ", " leading", "\n", {}, []]) {
      const d = plain(L.toJSON());
      for (const r of expenseRecords(d)) r.note = bad;
      expect(codeOf(() => Ledger.fromJSON(d)), JSON.stringify(bad)).toBe("INVALID_DATA");
    }
  });

  it("AC-16: fromJSON accepts boundary values (1 char, 200 chars, null)", () => {
    const L = setup();
    L.addExpense(dinner({ note: "fine" }));
    for (const ok of ["a", "x".repeat(200), null, "two words"]) {
      const d = plain(L.toJSON());
      for (const r of expenseRecords(d)) r.note = ok;
      expect(Ledger.fromJSON(d).getExpense("e1").note).toBe(ok);
    }
  });

  it("AC-19: unicode note stored, round-tripped, shown in breakdown unchanged", () => {
    const L = setup();
    const n = "Café ☕ 🎂";
    L.addExpense(dinner({ note: n }));
    expect(L.getExpense("e1").note).toBe(n);
    const L2 = Ledger.fromJSON(plain(L.toJSON()));
    expect(L2.getExpense("e1").note).toBe(n);
    expect((L2.getBreakdown("p2", "p1").items[0] as any).note).toBe(n);
  });

  it("AC-19: length is JavaScript string length (surrogate pairs count 2)", () => {
    const L = setup();
    const ok = "🎂".repeat(100);
    expect(ok.length).toBe(200);
    expect(L.addExpense(dinner({ note: ok })).note).toBe(ok);
    const over = "🎂".repeat(100) + "a";
    expectLedgerError(L, () => L.addExpense(dinner({ note: over })), "INVALID_NOTE");
  });

  it("AC-21: a 1-character note is accepted; whitespace/newline-only becomes null", () => {
    const L = setup();
    expect(L.addExpense(dinner({ note: "a" })).note).toBe("a");
    expect(L.addExpense(dinner({ note: " \n\t \r\n " })).note).toBeNull();
    expect(L.addExpense(dinner({ note: "\n" })).note).toBeNull();
    expect(L.addExpense(dinner({ note: " \n a \n " })).note).toBe("a");
  });

  it("contract: input object is not mutated and returned note does not alias ledger state", () => {
    const L = setup();
    const input = dinner({ note: "  keep  " });
    const copy = plain(input);
    L.addExpense(input);
    expect(plain(input)).toEqual(copy);
    const e = L.getExpense("e1");
    (e as any).note = "mutated";
    expect(L.getExpense("e1").note).toBe("keep");
  });

  it("contract: ExpenseInput note is optional (existing inputs without it still work)", () => {
    const L = setup();
    expect(L.addExpense(exp()).note).toBeNull();
  });
});
