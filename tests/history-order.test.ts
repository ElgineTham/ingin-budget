// @vitest-environment happy-dom
// @vitest-environment-options {"url": "http://localhost:3000/"}
// specs/history-order-and-pov.md, Parts 1 and 2 (AC-1 .. AC-5): listRecords() and History order.
import { describe, it, expect, afterEach } from "vitest";
import { Ledger } from "../src/ledger";
import { memStore, stored, base, mount, cleanup, q, text, ids, click } from "./ui-helpers";

afterEach(cleanup);

const EQ12 = { type: "equal", participants: ["p1", "p2"] };
const exp = (over: Record<string, any> = {}) => ({
  description: "X",
  amountCents: 6000,
  paidBy: "p1",
  date: "2024-03-05",
  split: EQ12,
  ...over,
});

/** AC-1 data: e1 (03-05), s1 (03-01), e2 (03-03) recorded in this order. */
function ac1(): Ledger {
  const L = base();
  L.addExpense(exp({ description: "E1", amountCents: 6000, paidBy: "p1", date: "2024-03-05" }));
  L.addSettlement({ from: "p2", to: "p1", amountCents: 1000, date: "2024-03-01" });
  L.addExpense(exp({ description: "E2", amountCents: 2000, paidBy: "p2", date: "2024-03-03" }));
  return L;
}

const keys = (L: Ledger) => L.listRecords().map((r) => (r.kind === "expense" ? r.expense.id : r.settlement.id));
const kinds = (L: Ledger) => L.listRecords().map((r) => r.kind);

describe("listRecords (Part 1)", () => {
  it("AC-1: recording order, oldest first, regardless of dates", () => {
    const L = ac1();
    expect(typeof L.listRecords).toBe("function");
    expect(keys(L)).toEqual(["e1", "s1", "e2"]);
    expect(kinds(L)).toEqual(["expense", "settlement", "expense"]);
  });

  it("AC-1: elements equal getExpense / listSettlements", () => {
    const L = ac1();
    const recs = L.listRecords();
    expect(recs[0]).toEqual({ kind: "expense", expense: L.getExpense("e1") });
    expect(recs[1]).toEqual({ kind: "settlement", settlement: L.listSettlements()[0] });
    expect(recs[2]).toEqual({ kind: "expense", expense: L.getExpense("e2") });
  });

  it("AC-1: dates do not decide order across kinds and ids", () => {
    const L = base();
    L.addExpense(exp({ date: "2024-03-09" }));
    L.addSettlement({ from: "p2", to: "p1", amountCents: 100, date: "2024-03-08" });
    L.addExpense(exp({ date: "2024-01-01" }));
    L.addSettlement({ from: "p2", to: "p1", amountCents: 100, date: "2024-02-01" });
    expect(keys(L)).toEqual(["e1", "s1", "e2", "s2"]);
  });

  it("AC-2: an updated expense keeps its place", () => {
    const L = ac1();
    L.updateExpense("e1", exp({ description: "E1b", date: "2024-12-31" }));
    expect(L.getExpense("e1").date).toBe("2024-12-31");
    expect(keys(L)).toEqual(["e1", "s1", "e2"]);
  });

  it("AC-2: deleted records are absent", () => {
    const L = ac1();
    L.deleteSettlement("s1");
    expect(keys(L)).toEqual(["e1", "e2"]);
    L.deleteExpense("e1");
    expect(keys(L)).toEqual(["e2"]);
  });

  it("AC-3: toJSON / fromJSON preserves the order (also through a JSON string, and twice)", () => {
    const L = ac1();
    const L2 = Ledger.fromJSON(JSON.parse(JSON.stringify(L.toJSON())));
    expect(L2.listRecords()).toEqual(L.listRecords());
    expect(keys(L2)).toEqual(["e1", "s1", "e2"]);
    const L3 = Ledger.fromJSON(JSON.parse(JSON.stringify(L2.toJSON())));
    expect(keys(L3)).toEqual(["e1", "s1", "e2"]);
    expect(Ledger.fromJSON(L.toJSON()).listRecords()).toEqual(L.listRecords());
  });

  it("AC-3: order survives deletes and updates through persistence, and later records go last", () => {
    const L = ac1();
    L.updateExpense("e1", exp({ date: "2025-01-01" }));
    L.deleteSettlement("s1");
    const L2 = Ledger.fromJSON(JSON.parse(JSON.stringify(L.toJSON())));
    expect(keys(L2)).toEqual(["e1", "e2"]);
    L2.addSettlement({ from: "p2", to: "p1", amountCents: 100, date: "2020-01-01" });
    L2.addExpense(exp({ date: "2020-01-01" }));
    expect(keys(L2)).toEqual(["e1", "e2", "s2", "e3"]);
  });

  it("AC-3: no data-format change (same top-level keys as a fresh ledger)", () => {
    const empty = Object.keys(new Ledger().toJSON() as any).sort();
    expect(Object.keys(ac1().toJSON() as any).sort()).toEqual(empty);
  });

  it("AC-4: returns fresh copies, no aliasing", () => {
    const L = ac1();
    const first = L.listRecords();
    const e = (first[0] as any).expense;
    e.description = "HACKED";
    e.amountCents = 1;
    (first[1] as any).settlement.amountCents = 5;
    first.pop();
    expect(L.getExpense("e1").description).toBe("E1");
    expect(L.getExpense("e1").amountCents).toBe(6000);
    expect(L.listSettlements()[0].amountCents).toBe(1000);
    expect(L.listRecords()).toHaveLength(3);
    expect(L.listRecords()).not.toBe(L.listRecords());
    expect((L.listRecords()[0] as any).expense).not.toBe((L.listRecords()[0] as any).expense);
  });

  it("AC-4: listRecords has no side effects", () => {
    const L = ac1();
    const before = JSON.stringify(L.toJSON());
    L.listRecords();
    L.listRecords();
    expect(JSON.stringify(L.toJSON())).toBe(before);
    expect(L.amountOwed("p2", "p1")).toBe(1000);
  });

  it("AC-5: an empty ledger gives []", () => {
    expect(new Ledger().listRecords()).toEqual([]);
    expect(base().listRecords()).toEqual([]);
  });
});

describe("History order (Part 2)", () => {
  it("AC-1: History reads e2, s1, e1 (reverse of recording order, dates ignored)", () => {
    mount(memStore(ac1()), "#/history");
    expect(ids("history-row-")).toEqual(["history-row-e2", "history-row-s1", "history-row-e1"]);
  });

  it("AC-1: row content is unchanged (labels, dates, amounts)", () => {
    mount(memStore(ac1()), "#/history");
    expect(text("history-row-s1").includes("Payment: Celine → Elgine")).toBe(true);
    expect(text("history-row-e1").includes("$60.00")).toBe(true);
    expect(text("history-row-e1").includes("Mar 5, 2024")).toBe(true);
  });

  it("AC-2: editing an expense's date does not move it in History", () => {
    const L = ac1();
    L.updateExpense("e1", exp({ date: "2024-12-31" }));
    mount(memStore(L), "#/history");
    expect(ids("history-row-")).toEqual(["history-row-e2", "history-row-s1", "history-row-e1"]);
  });

  it("AC-2: after deleting s1, History shows e2 then e1 (through the UI)", () => {
    const store = memStore(ac1());
    mount(store, "#/history");
    click("history-delete-s1");
    click("history-confirm-yes-s1");
    expect(ids("history-row-")).toEqual(["history-row-e2", "history-row-e1"]);
    expect(stored(store).listRecords().map((r) => r.kind)).toEqual(["expense", "expense"]);
  });

  it("AC-2: a record added later appears at the top regardless of its date", () => {
    const L = ac1();
    L.addExpense(exp({ description: "Old", date: "2000-01-01" }));
    mount(memStore(L), "#/history");
    expect(ids("history-row-")).toEqual(["history-row-e3", "history-row-e2", "history-row-s1", "history-row-e1"]);
  });

  it("AC-3: History after a save/load round trip keeps the order", () => {
    const L = Ledger.fromJSON(JSON.parse(JSON.stringify(ac1().toJSON())));
    mount(memStore(L), "#/history");
    expect(ids("history-row-")).toEqual(["history-row-e2", "history-row-s1", "history-row-e1"]);
  });

  it("AC-5: an empty ledger shows history-empty and no rows", () => {
    mount(memStore(base()), "#/history");
    expect(q("history-empty")).not.toBeNull();
    expect(ids("history-row-")).toEqual([]);
  });
});
