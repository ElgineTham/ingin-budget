// @vitest-environment happy-dom
// @vitest-environment-options {"url": "http://localhost:3000/"}
// specs/pairwise-netting.md, UI part (AC-12 .. AC-17, AC-21 .. AC-23). Local mode.
// Base setup: p1 Elgine, p2 Celine, all dates 2024-03-01.
//   e1 = 6000 paid by p1, equal [p1, p2]; e2 = 2000 paid by p2, equal [p1, p2]   (Celine owes Elgine 20.00 net)
import { describe, it, expect, afterEach } from "vitest";
import { Ledger } from "../src/ledger";
import {
  memStore,
  stored,
  base,
  mount,
  cleanup,
  q,
  must,
  text,
  attr,
  ids,
  inRow,
  rowText,
  click,
  set,
  select,
  go,
  hash,
} from "./ui-helpers";

afterEach(cleanup);

const D = "2024-03-01";
const EQ12 = { type: "equal", participants: ["p1", "p2"] };
const e = (over: Record<string, any>) => ({
  description: "X",
  amountCents: 1000,
  paidBy: "p1",
  date: D,
  split: EQ12,
  ...over,
});

function baseLedger(): Ledger {
  const L = base();
  L.addExpense(e({ description: "Groceries", amountCents: 6000, paidBy: "p1" }));
  L.addExpense(e({ description: "Pizza", amountCents: 2000, paidBy: "p2" }));
  return L;
}

const EXPLAIN = "Plus is in Celine's favor, minus is in Elgine's favor. Together they make what Celine owes.";

/** Everything visible on the breakdown screen, for comparing two renderings. */
function screen() {
  const items = ids("breakdown-item-").map((id) => ({
    id,
    effect: attr(id, "data-effect"),
    label: rowText(id, "item-label"),
    amount: rowText(id, "item-amount"),
    detail: inRow(id, "item-detail") ? rowText(id, "item-detail") : null,
  }));
  return {
    title: text("breakdown-title"),
    total: text("breakdown-total"),
    explain: text("breakdown-explain"),
    items,
    payLink: q("breakdown-pay-link") ? attr("breakdown-pay-link", "href") : null,
    settled: q("breakdown-settled") ? text("breakdown-settled") : null,
    empty: q("breakdown-empty") ? text("breakdown-empty") : null,
  };
}

describe("dashboard", () => {
  it("AC-12: each pair shows in one column only, with the net amount", () => {
    mount(memStore(baseLedger()), "");
    click("person-toggle-p1");
    expect(ids("request-row-p1-")).toEqual(["request-row-p1-p2"]);
    expect(rowText("request-row-p1-p2", "row-amount")).toBe("$20.00");
    expect(q("pay-row-p1-p2")).toBeNull();
    click("person-toggle-p2");
    expect(ids("pay-row-p2-")).toEqual(["pay-row-p2-p1"]);
    expect(rowText("pay-row-p2-p1", "row-amount")).toBe("$20.00");
    expect(q("request-row-p2-p1")).toBeNull();
    expect(text("person-balance-p1")).toBe("+$20.00");
    expect(text("person-balance-p2")).toBe("-$20.00");
  });

  it("AC-6 (UI): other pairs stay separate and keep their own rows", () => {
    const L = base(true);
    L.addExpense(e({ description: "Groceries", amountCents: 6000, paidBy: "p1" }));
    L.addExpense(e({ description: "Pizza", amountCents: 2000, paidBy: "p2" }));
    L.addExpense(e({ description: "E3", amountCents: 3000, paidBy: "p1", split: { type: "equal", participants: ["p1", "p3"] } }));
    L.addExpense(e({ description: "E4", amountCents: 1000, paidBy: "p3", split: { type: "equal", participants: ["p1", "p3"] } }));
    mount(memStore(L), "");
    click("person-toggle-p1");
    expect(ids("request-row-p1-")).toEqual(["request-row-p1-p2", "request-row-p1-p3"]);
    expect(rowText("request-row-p1-p2", "row-amount")).toBe("$20.00");
    expect(rowText("request-row-p1-p3", "row-amount")).toBe("$10.00");
    expect(ids("pay-row-p1-")).toEqual([]);
    go("#/breakdown/p2/p1");
    expect(ids("breakdown-item-")).toEqual(["breakdown-item-e1", "breakdown-item-e2"]);
    expect(text("breakdown-total")).toBe("$20.00");
  });

  it("AC-22 (UI): exactly equal both ways leaves no rows for the pair", () => {
    const L = base();
    L.addExpense(e({ description: "A", amountCents: 2000, paidBy: "p1" }));
    L.addExpense(e({ description: "B", amountCents: 2000, paidBy: "p2" }));
    mount(memStore(L), "");
    click("person-toggle-p1");
    click("person-toggle-p2");
    expect(ids("pay-row-")).toEqual([]);
    expect(ids("request-row-")).toEqual([]);
    expect(text("person-balance-p1")).toBe("$0.00");
  });
});

describe("breakdown screen", () => {
  it("AC-13: #/breakdown/p2/p1", () => {
    mount(memStore(baseLedger()), "#/breakdown/p2/p1");
    expect(text("breakdown-title")).toBe("Celine owes Elgine");
    expect(text("breakdown-total")).toBe("$20.00");
    expect(text("breakdown-explain")).toBe(EXPLAIN);
    expect(must("breakdown-total").nextElementSibling).toBe(must("breakdown-explain"));
    expect(ids("breakdown-item-")).toEqual(["breakdown-item-e1", "breakdown-item-e2"]);

    expect(attr("breakdown-item-e1", "data-effect")).toBe("plus");
    expect(rowText("breakdown-item-e1", "item-amount")).toBe("-$30.00");
    expect(rowText("breakdown-item-e1", "item-detail")).toBe("Share of $60.00, paid by Elgine");

    expect(attr("breakdown-item-e2", "data-effect")).toBe("minus");
    expect(rowText("breakdown-item-e2", "item-amount")).toBe("+$10.00");
    expect(rowText("breakdown-item-e2", "item-detail")).toBe("Share of $20.00, paid by Celine");

    expect(attr("breakdown-pay-link", "href")).toBe("#/payment/new?from=p2&to=p1&amount=2000");
    expect(q("breakdown-settled")).toBeNull();
    expect(q("breakdown-empty")).toBeNull();
  });

  it("AC-14: the reversed URL renders exactly like the right one and keeps its hash", () => {
    mount(memStore(baseLedger()), "#/breakdown/p2/p1");
    const right = screen();
    cleanup();
    mount(memStore(baseLedger()), "#/breakdown/p1/p2");
    const reversed = screen();
    expect(reversed).toEqual(right);
    expect(hash()).toBe("#/breakdown/p1/p2");
    expect(reversed.title).toBe("Celine owes Elgine");
    expect(reversed.total).toBe("$20.00");
    expect(reversed.explain).toBe(EXPLAIN);
    expect(reversed.payLink).toBe("#/payment/new?from=p2&to=p1&amount=2000");
    expect(reversed.items.map((i) => i.amount)).toEqual(["-$30.00", "+$10.00"]);
    expect(q("back-link")).not.toBeNull();
  });

  it("AC-14: navigating to the reversed URL also does not rewrite the hash", () => {
    mount(memStore(baseLedger()), "");
    go("#/breakdown/p1/p2");
    expect(hash()).toBe("#/breakdown/p1/p2");
    expect(text("breakdown-title")).toBe("Celine owes Elgine");
    expect(text("breakdown-total")).toBe("$20.00");
  });

  it("AC-15: after paying the net through the payment form the pair is settled", () => {
    const store = memStore(baseLedger());
    mount(store, "#/payment/new");
    set("field-amount", "20");
    click("form-submit");
    expect(hash()).toBe("#/");
    expect(stored(store).listSettlements()).toHaveLength(1);
    expect(stored(store).amountOwed("p2", "p1")).toBe(0);
    expect(stored(store).amountOwed("p1", "p2")).toBe(0);

    click("person-toggle-p1");
    click("person-toggle-p2");
    expect(ids("pay-row-")).toEqual([]);
    expect(ids("request-row-")).toEqual([]);

    go("#/breakdown/p2/p1");
    expect(text("breakdown-total")).toBe("$0.00");
    expect(text("breakdown-settled")).toBe("All settled.");
    expect(must("breakdown-settled").tagName).toBe("P");
    expect(must("breakdown-explain").nextElementSibling).toBe(must("breakdown-settled"));
    expect(q("breakdown-pay-link")).toBeNull();
    expect(q("breakdown-empty")).toBeNull();
    expect(ids("breakdown-item-")).toEqual(["breakdown-item-e1", "breakdown-item-e2", "breakdown-item-s1"]);
    expect(rowText("breakdown-item-s1", "item-label")).toBe("Payment from Celine");
    expect(rowText("breakdown-item-s1", "item-amount")).toBe("+$20.00");
    expect(attr("breakdown-item-s1", "data-effect")).toBe("minus");
  });

  it("AC-15: settled through the store gives the same screen from the other URL, too", () => {
    const L = baseLedger();
    L.addSettlement({ from: "p2", to: "p1", amountCents: 2000, date: "2024-03-02" });
    mount(memStore(L), "#/breakdown/p1/p2");
    expect(text("breakdown-total")).toBe("$0.00");
    expect(text("breakdown-settled")).toBe("All settled.");
    expect(q("breakdown-pay-link")).toBeNull();
    expect(ids("breakdown-item-")).toHaveLength(3);
  });

  it("AC-16: partial payment of 500 leaves $15.00 in the dashboard and the breakdown", () => {
    const L = baseLedger();
    L.addSettlement({ from: "p2", to: "p1", amountCents: 500, date: "2024-03-02" });
    mount(memStore(L), "");
    click("person-toggle-p1");
    expect(rowText("request-row-p1-p2", "row-amount")).toBe("$15.00");
    expect(q("pay-row-p1-p2")).toBeNull();
    go("#/breakdown/p2/p1");
    expect(text("breakdown-total")).toBe("$15.00");
    expect(rowText("breakdown-item-s1", "item-amount")).toBe("+$5.00");
    expect(rowText("breakdown-item-s1", "item-label")).toBe("Payment from Celine");
    expect(q("breakdown-settled")).toBeNull();
    expect(attr("breakdown-pay-link", "href")).toBe("#/payment/new?from=p2&to=p1&amount=1500");
  });

  it("AC-21: creditor -> debtor payment item, shown on #/breakdown/p1/p2", () => {
    const L = base();
    L.addExpense(e({ description: "Groceries", amountCents: 6000, paidBy: "p1" }));
    L.addSettlement({ from: "p2", to: "p1", amountCents: 3000, date: D });
    L.addExpense(e({ description: "Pizza", amountCents: 2000, paidBy: "p2" }));
    mount(memStore(L), "#/breakdown/p1/p2");
    expect(text("breakdown-title")).toBe("Elgine owes Celine");
    expect(text("breakdown-total")).toBe("$10.00");
    expect(ids("breakdown-item-")).toEqual(["breakdown-item-e1", "breakdown-item-s1", "breakdown-item-e2"]);

    expect(attr("breakdown-item-e1", "data-effect")).toBe("minus");
    expect(rowText("breakdown-item-e1", "item-amount")).toBe("+$30.00");
    expect(rowText("breakdown-item-e1", "item-detail")).toBe("Share of $60.00, paid by Elgine");

    expect(rowText("breakdown-item-s1", "item-label")).toBe("Payment from Celine");
    expect(rowText("breakdown-item-s1", "item-amount")).toBe("-$30.00");
    expect(attr("breakdown-item-s1", "data-effect")).toBe("plus");

    expect(attr("breakdown-item-e2", "data-effect")).toBe("plus");
    expect(rowText("breakdown-item-e2", "item-amount")).toBe("-$10.00");
    expect(rowText("breakdown-item-e2", "item-detail")).toBe("Share of $20.00, paid by Celine");

    expect(attr("breakdown-pay-link", "href")).toBe("#/payment/new?from=p1&to=p2&amount=1000");
    expect(q("breakdown-settled")).toBeNull();
    expect(text("breakdown-explain")).toBe(
      "Plus is in Elgine's favor, minus is in Celine's favor. Together they make what Elgine owes.",
    );
  });

  it("AC-26: the user's example (Chipotle / Aroy Mak)", () => {
    const L = base();
    L.addExpense(e({ description: "Chipotle", amountCents: 2000, paidBy: "p1" }));
    L.addExpense(e({ description: "Aroy Mak", amountCents: 4000, paidBy: "p2" }));
    mount(memStore(L), "#/breakdown/p1/p2");
    expect(text("breakdown-title")).toBe("Elgine owes Celine");
    expect(text("breakdown-total")).toBe("$10.00");
    expect(rowText("breakdown-item-e1", "item-amount")).toBe("+$10.00");
    expect(rowText("breakdown-item-e1", "item-detail")).toBe("Share of $20.00, paid by Elgine");
    expect(rowText("breakdown-item-e2", "item-amount")).toBe("-$20.00");
    expect(rowText("breakdown-item-e2", "item-detail")).toBe("Share of $40.00, paid by Celine");
  });

  it("AC-22: exactly equal both ways shows $0.00 and All settled.", () => {
    const L = base();
    L.addExpense(e({ description: "A", amountCents: 2000, paidBy: "p1" }));
    L.addExpense(e({ description: "B", amountCents: 2000, paidBy: "p2" }));
    mount(memStore(L), "#/breakdown/p2/p1");
    expect(text("breakdown-title")).toBe("Celine owes Elgine");
    expect(text("breakdown-total")).toBe("$0.00");
    expect(text("breakdown-settled")).toBe("All settled.");
    expect(q("breakdown-pay-link")).toBeNull();
    expect(q("breakdown-empty")).toBeNull();
    expect(ids("breakdown-item-")).toEqual(["breakdown-item-e1", "breakdown-item-e2"]);
    expect(attr("breakdown-item-e1", "data-effect")).toBe("plus");
    expect(attr("breakdown-item-e2", "data-effect")).toBe("minus");
  });

  it("AC-23: a pair with no history has total $0.00, breakdown-empty and no breakdown-settled", () => {
    const L = base(true);
    L.addExpense(e({ description: "Groceries", amountCents: 6000, paidBy: "p1" }));
    mount(memStore(L), "#/breakdown/p3/p1");
    expect(text("breakdown-title")).toBe("Bob owes Elgine");
    expect(text("breakdown-total")).toBe("$0.00");
    expect(text("breakdown-empty")).toBe("No history yet");
    expect(q("breakdown-settled")).toBeNull();
    expect(q("breakdown-pay-link")).toBeNull();
    expect(ids("breakdown-item-")).toEqual([]);
    go("#/breakdown/p1/p3");
    expect(q("breakdown-settled")).toBeNull();
    expect(text("breakdown-empty")).toBe("No history yet");
  });

  it("breakdown-settled is absent while something is still owed (and on a fresh ledger)", () => {
    mount(memStore(baseLedger()), "#/breakdown/p2/p1");
    expect(q("breakdown-settled")).toBeNull();
    cleanup();
    mount(memStore(), "#/breakdown/p2/p1");
    expect(q("breakdown-settled")).toBeNull();
    expect(text("breakdown-total")).toBe("$0.00");
  });

  it("every item carries data-effect plus or minus matching the sign of its amount", () => {
    const L = baseLedger();
    L.addSettlement({ from: "p2", to: "p1", amountCents: 700, date: "2024-03-02" });
    L.addExpense(e({ description: "Back", amountCents: 500, paidBy: "p2", split: { type: "exact", shares: { p1: 500 } }, date: "2024-03-03" }));
    mount(memStore(L), "#/breakdown/p2/p1");
    const items = screen().items;
    expect(items.map((i) => i.id)).toEqual(["breakdown-item-e1", "breakdown-item-e2", "breakdown-item-s1", "breakdown-item-e3"]);
    for (const i of items) {
      expect(["plus", "minus"]).toContain(i.effect);
      // displayed sign is the opposite of the effect
      expect(i.effect === "minus").toBe(i.amount.startsWith("+"));
    }
    expect(items.map((i) => i.effect)).toEqual(["plus", "minus", "minus", "minus"]);
    expect(text("breakdown-total")).toBe("$8.00");
  });

  it("settlement notes and expense notes still show on both kinds of item", () => {
    const L = base();
    L.addExpense(e({ description: "Groceries", amountCents: 6000, paidBy: "p1", note: "mine", receiptUrl: "https://example.com/g" }));
    L.addExpense(e({ description: "Pizza", amountCents: 2000, paidBy: "p2", note: "yours", receiptUrl: "https://example.com/p" }));
    L.addSettlement({ from: "p2", to: "p1", amountCents: 500, date: "2024-03-02", note: "cash" });
    mount(memStore(L), "#/breakdown/p2/p1");
    expect(rowText("breakdown-item-e1", "item-note")).toBe("mine");
    expect(rowText("breakdown-item-e2", "item-note")).toBe("yours");
    expect(rowText("breakdown-item-s1", "item-note")).toBe("cash");
    expect(inRow("breakdown-item-e1", "item-receipt")!.getAttribute("href")).toBe("https://example.com/g");
    expect(inRow("breakdown-item-e2", "item-receipt")!.getAttribute("href")).toBe("https://example.com/p");
  });

  it("user text in the paid-by detail is inserted as text", () => {
    const L = base();
    L.addPerson("<b>Bob</b>");
    const EQ13 = { type: "equal", participants: ["p1", "p3"] };
    L.addExpense(e({ description: "E1", amountCents: 6000, paidBy: "p1", split: EQ13 }));
    L.addExpense(e({ description: "E2", amountCents: 2000, paidBy: "p3", split: EQ13 }));
    const { root } = mount(memStore(L), "#/breakdown/p3/p1");
    expect(text("breakdown-title")).toBe("<b>Bob</b> owes Elgine");
    expect(rowText("breakdown-item-e2", "item-detail")).toBe("Share of $20.00, paid by <b>Bob</b>");
    expect(root.querySelector("b")).toBeNull();
  });
});

describe("payment form", () => {
  it("AC-17: the hint shows the net amount and respects direction", () => {
    mount(memStore(baseLedger()), "#/payment/new");
    expect(text("payment-hint")).toBe("Celine owes Elgine $20.00 right now.");
    select("field-from", "p1");
    select("field-to", "p2");
    expect(text("payment-hint")).toBe("Elgine doesn't owe Celine anything right now.");
    select("field-from", "p2");
    select("field-to", "p1");
    expect(text("payment-hint")).toBe("Celine owes Elgine $20.00 right now.");
  });

  it("AC-17/AC-19 (UI): paying in the direction nothing is owed is rejected and nothing is saved", () => {
    const store = memStore(baseLedger());
    mount(store, "#/payment/new?from=p1&to=p2");
    const before = store.map.get("ingin-budget:ledger:v1");
    const writes = store.writes.length;
    set("field-amount", "0.01");
    click("form-submit");
    expect(text("form-error")).toBe("That would make payments exceed what's owed.");
    expect(hash()).toBe("#/payment/new?from=p1&to=p2");
    expect(store.map.get("ingin-budget:ledger:v1")).toBe(before);
    expect(store.writes.length).toBe(writes);
  });

  it("AC-18 (UI): 20.01 is rejected, 20.00 is accepted", () => {
    const store = memStore(baseLedger());
    mount(store, "#/payment/new");
    set("field-amount", "20.01");
    click("form-submit");
    expect(text("form-error")).toBe("That would make payments exceed what's owed.");
    expect(stored(store).listSettlements()).toEqual([]);
    set("field-amount", "20.00");
    click("form-submit");
    expect(hash()).toBe("#/");
    expect(stored(store).listSettlements()).toHaveLength(1);
  });

  it("AC-25 (UI): deleting an expense from History after payment succeeds and flips the dashboard", () => {
    const L = baseLedger();
    L.addSettlement({ from: "p2", to: "p1", amountCents: 2000, date: "2024-03-02" });
    const store = memStore(L);
    mount(store, "#/history");
    click("history-delete-e1");
    click("history-confirm-yes-e1");
    expect(q("history-row-e1")).toBeNull();
    expect(q("form-error")).toBeNull();
    expect(stored(store).amountOwed("p1", "p2")).toBe(3000);
    go("#/");
    click("person-toggle-p1");
    expect(ids("pay-row-p1-")).toEqual(["pay-row-p1-p2"]);
    expect(rowText("pay-row-p1-p2", "row-amount")).toBe("$30.00");
    expect(ids("request-row-p1-")).toEqual([]);
  });
});
