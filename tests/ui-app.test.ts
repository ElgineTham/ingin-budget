// @vitest-environment happy-dom
// @vitest-environment-options {"url": "http://localhost:3000/"}
import { describe, it, expect, afterEach, vi } from "vitest";
import { Ledger } from "../src/ledger";
import { exportText, loadLedger } from "../src/ui/storage";
import {
  KEY,
  memStore,
  throwingStore,
  stored,
  base,
  eq,
  seed15,
  seed17,
  mount,
  cleanup,
  q,
  must,
  text,
  val,
  checked,
  attr,
  ids,
  inRow,
  rowText,
  click,
  set,
  setChecked,
  select,
  go,
  hash,
  optionList,
  fillExpense,
  state,
  expectUnsaved,
} from "./ui-helpers";

afterEach(cleanup);

const MSG = {
  SPLIT: "Split doesn't add up. Check the people and amounts.",
  SAVE: "Couldn't save on this device. Export a backup now.",
  OVER: "That would make payments exceed what's owed.",
  INVALID_BACKUP: "That backup isn't valid.",
};

function follows(a: Element, b: Element): boolean {
  return !!(a.compareDocumentPosition(b) & 4); // DOCUMENT_POSITION_FOLLOWING
}

describe("dashboard", () => {
  it("AC-12 fresh mount renders both cards in order, collapsed, $0.00", () => {
    const { root } = mount(memStore(), "");
    const c1 = must("person-card-p1");
    const c2 = must("person-card-p2");
    expect(root.contains(c1)).toBe(true);
    expect(follows(c1, c2)).toBe(true);
    expect(text("person-toggle-p1")).toBe("Elgine");
    expect(text("person-toggle-p2")).toBe("Celine");
    expect(text("person-balance-p1")).toBe("$0.00");
    expect(text("person-balance-p2")).toBe("$0.00");
    expect(attr("person-toggle-p1", "aria-expanded")).toBe("false");
    expect(attr("person-toggle-p2", "aria-expanded")).toBe("false");
    expect(q("person-details-p1")).toBeNull();
    expect(q("person-details-p2")).toBeNull();
    expect(must("person-toggle-p1").tagName).toBe("BUTTON");
  });

  it("AC-12 mount at '#/' and '#' also render dashboard", () => {
    mount(memStore(), "#/");
    expect(q("person-card-p1")).not.toBeNull();
    cleanup();
    mount(memStore(), "#");
    expect(q("person-card-p1")).not.toBeNull();
  });

  it("AC-13 nav links", () => {
    mount(memStore(), "");
    expect(attr("nav-add-expense", "href")).toBe("#/expense/new");
    expect(attr("nav-record-payment", "href")).toBe("#/payment/new");
    expect(attr("nav-history", "href")).toBe("#/history");
    expect(attr("nav-backup", "href")).toBe("#/backup");
    for (const id of ["nav-add-expense", "nav-record-payment", "nav-history", "nav-backup"]) {
      expect(must(id).tagName).toBe("A");
    }
  });

  it("AC-14 toggle expands and collapses independently", () => {
    mount(memStore(), "");
    click("person-toggle-p1");
    expect(q("person-details-p1")).not.toBeNull();
    expect(attr("person-toggle-p1", "aria-expanded")).toBe("true");
    expect(q("person-details-p2")).toBeNull();
    expect(attr("person-toggle-p2", "aria-expanded")).toBe("false");
    click("person-toggle-p2");
    expect(q("person-details-p1")).not.toBeNull();
    expect(q("person-details-p2")).not.toBeNull();
    click("person-toggle-p1");
    expect(q("person-details-p1")).toBeNull();
    expect(attr("person-toggle-p1", "aria-expanded")).toBe("false");
    expect(q("person-details-p2")).not.toBeNull();
  });

  it("AC-15 balances, pay and request rows", () => {
    mount(memStore(seed15()), "");
    expect(text("person-balance-p1")).toBe("-$10.00");
    expect(text("person-balance-p2")).toBe("+$40.00");
    click("person-toggle-p1");
    expect(q("pay-list-p1")).not.toBeNull();
    expect(q("request-list-p1")).not.toBeNull();
    expect(ids("pay-row-p1-")).toEqual(["pay-row-p1-p2"]);
    expect(attr("pay-row-p1-p2", "href")).toBe("#/breakdown/p1/p2");
    expect(must("pay-row-p1-p2").tagName).toBe("A");
    expect(rowText("pay-row-p1-p2", "row-name")).toBe("Celine");
    expect(rowText("pay-row-p1-p2", "row-amount")).toBe("$70.00");
    expect(ids("request-row-p1-")).toEqual(["request-row-p1-p2", "request-row-p1-p3"]);
    expect(rowText("request-row-p1-p2", "row-name")).toBe("Celine");
    expect(rowText("request-row-p1-p2", "row-amount")).toBe("$30.00");
    expect(rowText("request-row-p1-p3", "row-name")).toBe("Bob");
    expect(rowText("request-row-p1-p3", "row-amount")).toBe("$30.00");
    expect(attr("request-row-p1-p2", "href")).toBe("#/breakdown/p2/p1");
    expect(attr("request-row-p1-p3", "href")).toBe("#/breakdown/p3/p1");
    expect(q("pay-empty-p1")).toBeNull();
    expect(q("request-empty-p1")).toBeNull();
    expect(q("person-card-p3")).toBeNull();
    expect(q("person-toggle-p3")).toBeNull();
  });

  it("AC-15 rows for p2 mirror p1 (pay to Elgine none, request from Elgine)", () => {
    mount(memStore(seed15()), "");
    click("person-toggle-p2");
    expect(ids("pay-row-p2-")).toEqual(["pay-row-p2-p1"]);
    expect(rowText("pay-row-p2-p1", "row-amount")).toBe("$30.00");
    expect(ids("request-row-p2-")).toEqual(["request-row-p2-p1"]);
    expect(rowText("request-row-p2-p1", "row-amount")).toBe("$70.00");
    expect(attr("request-row-p2-p1", "href")).toBe("#/breakdown/p1/p2");
  });

  it("AC-16 empty lists", () => {
    mount(memStore(), "");
    click("person-toggle-p1");
    expect(text("pay-empty-p1")).toBe("Nothing to pay");
    expect(text("request-empty-p1")).toBe("Nothing to request");
    expect(ids("pay-row-")).toEqual([]);
    expect(ids("request-row-")).toEqual([]);
  });

  it("AC-53 expansion survives same-hash re-render, resets after navigating away and back", () => {
    mount(memStore(), "");
    click("person-toggle-p1");
    window.dispatchEvent(new window.HashChangeEvent("hashchange"));
    expect(q("person-details-p1")).not.toBeNull();
    expect(attr("person-toggle-p1", "aria-expanded")).toBe("true");
    go("#/");
    expect(q("person-details-p1")).not.toBeNull();
    go("#/history");
    expect(q("person-card-p1")).toBeNull();
    go("#/");
    expect(q("person-card-p1")).not.toBeNull();
    expect(q("person-details-p1")).toBeNull();
    expect(attr("person-toggle-p1", "aria-expanded")).toBe("false");
  });

  it("AC-51 large amounts", () => {
    const L = base();
    L.addExpense({
      description: "Big",
      amountCents: 100000000,
      paidBy: "p1",
      date: "2024-03-01",
      split: { type: "exact", shares: { p2: 100000000 } },
    });
    mount(memStore(L), "");
    expect(text("person-balance-p1")).toBe("+$1,000,000.00");
    expect(text("person-balance-p2")).toBe("-$1,000,000.00");
  });

  it("AC-33 following a row link renders the breakdown", () => {
    mount(memStore(seed15()), "");
    click("person-toggle-p1");
    const href = attr("pay-row-p1-p2", "href")!;
    go(href);
    expect(q("person-card-p1")).toBeNull();
    expect(text("breakdown-title")).toBe("Elgine owes Celine");
    expect(text("breakdown-total")).toBe("$70.00");
  });
});

describe("breakdown", () => {
  it("AC-17 items, receipt, payment link", () => {
    mount(memStore(seed17()), "#/breakdown/p2/p1");
    expect(text("breakdown-title")).toBe("Celine owes Elgine");
    expect(text("breakdown-total")).toBe("$60.00");
    expect(ids("breakdown-item-")).toEqual(["breakdown-item-e2", "breakdown-item-e1", "breakdown-item-s1"]);

    expect(rowText("breakdown-item-e2", "item-date")).toBe("Mar 1, 2024");
    expect(rowText("breakdown-item-e2", "item-label")).toBe("Loan");
    expect(rowText("breakdown-item-e2", "item-amount")).toBe("$50.00");
    expect(rowText("breakdown-item-e2", "item-detail")).toBe("Share of $50.00");
    expect(inRow("breakdown-item-e2", "item-receipt")).toBeNull();

    expect(rowText("breakdown-item-e1", "item-date")).toBe("Mar 5, 2024");
    expect(rowText("breakdown-item-e1", "item-label")).toBe("Groceries");
    expect(rowText("breakdown-item-e1", "item-amount")).toBe("$30.00");
    expect(rowText("breakdown-item-e1", "item-detail")).toBe("Share of $90.00");
    const r = inRow("breakdown-item-e1", "item-receipt")!;
    expect(r.tagName).toBe("A");
    expect(r.getAttribute("href")).toBe("https://example.com/r1");
    expect(r.getAttribute("target")).toBe("_blank");
    expect(r.getAttribute("rel")).toBe("noopener noreferrer");
    expect(r.textContent!.trim()).toBe("Receipt");

    expect(rowText("breakdown-item-s1", "item-date")).toBe("Mar 10, 2024");
    expect(rowText("breakdown-item-s1", "item-label")).toBe("Payment");
    expect(rowText("breakdown-item-s1", "item-amount")).toBe("-$20.00");
    expect(rowText("breakdown-item-s1", "item-note")).toBe("venmo");
    expect(inRow("breakdown-item-s1", "item-receipt")).toBeNull();

    expect(q("breakdown-empty")).toBeNull();
    expect(attr("breakdown-pay-link", "href")).toBe("#/payment/new?from=p2&to=p1&amount=6000");
    expect(must("breakdown-pay-link").tagName).toBe("A");
    expect(attr("back-link", "href")).toBe("#/");
  });

  it("AC-17 settlement without a note has no item-note", () => {
    const L = base();
    L.addExpense(eq({ split: { type: "equal", participants: ["p1", "p2"] } }));
    L.addSettlement({ from: "p2", to: "p1", amountCents: 100, date: "2024-03-06" });
    mount(memStore(L), "#/breakdown/p2/p1");
    expect(inRow("breakdown-item-s1", "item-note")).toBeNull();
    expect(rowText("breakdown-item-s1", "item-amount")).toBe("-$1.00");
  });

  it("AC-18 no history", () => {
    mount(memStore(), "#/breakdown/p1/p2");
    expect(text("breakdown-title")).toBe("Elgine owes Celine");
    expect(text("breakdown-total")).toBe("$0.00");
    expect(text("breakdown-empty")).toBe("No history yet");
    expect(q("breakdown-pay-link")).toBeNull();
    expect(ids("breakdown-item-")).toEqual([]);
    expect(attr("back-link", "href")).toBe("#/");
  });

  it("AC-55 fully settled pair has history but no pay link", () => {
    const L = base();
    L.addExpense(eq({ split: { type: "equal", participants: ["p1", "p2"] } }));
    L.addSettlement({ from: "p2", to: "p1", amountCents: 4500, date: "2024-03-06" });
    mount(memStore(L), "#/breakdown/p2/p1");
    expect(text("breakdown-total")).toBe("$0.00");
    expect(ids("breakdown-item-")).toEqual(["breakdown-item-e1", "breakdown-item-s1"]);
    expect(q("breakdown-empty")).toBeNull();
    expect(q("breakdown-pay-link")).toBeNull();
  });

  it("AC-56 receipt URL stored trimmed", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    fillExpense({ description: "Lunch", amount: "10", receipt: "  https://example.com/x  " });
    click("form-submit");
    expect(hash()).toBe("#/");
    expect(stored(store).getExpense("e1").receiptUrl).toBe("https://example.com/x");
    go("#/breakdown/p2/p1");
    expect(attr("item-receipt", "href")).toBe("https://example.com/x");
  });
});

describe("history", () => {
  function seed23(): Ledger {
    const L = base(true);
    L.addExpense(eq({ description: "E1", date: "2024-03-05", split: { type: "equal", participants: ["p1", "p2"] } }));
    L.addExpense(eq({ description: "E2", date: "2024-03-01", split: { type: "equal", participants: ["p1", "p2"] } }));
    L.addSettlement({ from: "p2", to: "p1", amountCents: 1000, date: "2024-03-05" });
    L.addExpense(eq({ description: "E3", date: "2024-03-05", split: { type: "equal", participants: ["p1", "p2"] } }));
    return L;
  }

  it("AC-23 order, labels, edit links", () => {
    mount(memStore(seed23()), "#/history");
    expect(ids("history-row-")).toEqual(["history-row-e3", "history-row-e1", "history-row-s1", "history-row-e2"]);
    expect(rowText("history-row-s1", "row-label")).toBe("Payment: Celine → Elgine");
    expect(rowText("history-row-s1", "row-date")).toBe("Mar 5, 2024");
    expect(rowText("history-row-s1", "row-amount")).toBe("$10.00");
    expect(rowText("history-row-e2", "row-label")).toBe("E2");
    expect(rowText("history-row-e2", "row-date")).toBe("Mar 1, 2024");
    expect(rowText("history-row-e2", "row-amount")).toBe("$90.00");
    expect(attr("history-edit-e1", "href")).toBe("#/expense/e1/edit");
    expect(must("history-edit-e1").tagName).toBe("A");
    expect(q("history-edit-s1")).toBeNull();
    expect(must("history-delete-e1").tagName).toBe("BUTTON");
    expect(must("history-delete-s1").tagName).toBe("BUTTON");
    expect(q("history-empty")).toBeNull();
    expect(attr("back-link", "href")).toBe("#/");
  });

  it("AC-23 same-date ordering: expenses before settlements, higher id first (e10 before e9)", () => {
    const L = base();
    for (let i = 0; i < 10; i++) {
      L.addExpense(eq({ description: `X${i}`, split: { type: "equal", participants: ["p1", "p2"] } }));
    }
    for (let i = 0; i < 10; i++) {
      L.addSettlement({ from: "p2", to: "p1", amountCents: 100, date: "2024-03-05" });
    }
    mount(memStore(L), "#/history");
    const exps = Array.from({ length: 10 }, (_, i) => `history-row-e${10 - i}`);
    const sets = Array.from({ length: 10 }, (_, i) => `history-row-s${10 - i}`);
    expect(ids("history-row-")).toEqual([...exps, ...sets]);
  });

  it("AC-23 later date first even when created earlier", () => {
    const L = base();
    L.addExpense(eq({ date: "2024-04-01", split: { type: "equal", participants: ["p1", "p2"] } }));
    L.addExpense(eq({ date: "2024-03-31", split: { type: "equal", participants: ["p1", "p2"] } }));
    L.addSettlement({ from: "p2", to: "p1", amountCents: 100, date: "2024-04-02" });
    mount(memStore(L), "#/history");
    expect(ids("history-row-")).toEqual(["history-row-s1", "history-row-e1", "history-row-e2"]);
  });

  it("history-empty when nothing exists", () => {
    mount(memStore(), "#/history");
    expect(text("history-empty")).toBe("No expenses or payments yet");
    expect(ids("history-row-")).toEqual([]);
  });

  function seed24(): Ledger {
    const L = base(true);
    for (const d of ["2024-03-03", "2024-03-02", "2024-03-01"]) {
      L.addExpense(eq({ description: "D" + d, date: d, split: { type: "equal", participants: ["p1", "p2"] } }));
    }
    return L;
  }

  it("AC-24 delete with confirm yes", () => {
    const store = memStore(seed24());
    mount(store, "#/history");
    expect(q("history-confirm-e2")).toBeNull();
    click("history-delete-e2");
    expect(q("history-confirm-e2")).not.toBeNull();
    expect(q("history-confirm-yes-e2")).not.toBeNull();
    expect(q("history-confirm-no-e2")).not.toBeNull();
    expect(q("history-row-e2")).not.toBeNull();
    expect(state(store).writes).toBe(0);
    click("history-confirm-yes-e2");
    expect(q("history-row-e2")).toBeNull();
    expect(ids("history-row-")).toEqual(["history-row-e1", "history-row-e3"]);
    expect(stored(store).listExpenses().map((e) => e.id).sort()).toEqual(["e1", "e3"]);
    expect(store.writes.length).toBe(1);
  });

  it("AC-24 delete a settlement", () => {
    const L = base();
    L.addExpense(eq({ split: { type: "equal", participants: ["p1", "p2"] } }));
    L.addSettlement({ from: "p2", to: "p1", amountCents: 100, date: "2024-03-06" });
    const store = memStore(L);
    mount(store, "#/history");
    click("history-delete-s1");
    click("history-confirm-yes-s1");
    expect(q("history-row-s1")).toBeNull();
    expect(q("history-row-e1")).not.toBeNull();
    expect(stored(store).listSettlements()).toEqual([]);
  });

  it("AC-24 deleting the last row shows history-empty", () => {
    const L = base();
    L.addExpense(eq({ split: { type: "equal", participants: ["p1", "p2"] } }));
    mount(memStore(L), "#/history");
    click("history-delete-e1");
    click("history-confirm-yes-e1");
    expect(text("history-empty")).toBe("No expenses or payments yet");
  });

  it("AC-25 delete with confirm no", () => {
    const store = memStore(seed24());
    mount(store, "#/history");
    const before = state(store);
    click("history-delete-e2");
    click("history-confirm-no-e2");
    expect(q("history-row-e2")).not.toBeNull();
    expect(q("history-confirm-e2")).toBeNull();
    expectUnsaved(store, before);
  });

  it("AC-41 deleting an expense whose debt was settled fails", () => {
    const L = base();
    L.addExpense(eq({ split: { type: "equal", participants: ["p1", "p2"] } }));
    L.addSettlement({ from: "p2", to: "p1", amountCents: 4500, date: "2024-03-06" });
    const store = memStore(L);
    mount(store, "#/history");
    const before = state(store);
    click("history-delete-e1");
    click("history-confirm-yes-e1");
    expect(q("history-row-e1")).not.toBeNull();
    expect(text("form-error")).toBe(MSG.OVER);
    expectUnsaved(store, before);
    expect(hash()).toBe("#/history");
  });
});

describe("expense form", () => {
  it("AC-19 defaults on new expense form", () => {
    mount(memStore(base(true)), "#/expense/new");
    expect(val("field-description")).toBe("");
    expect(val("field-amount")).toBe("");
    expect(val("field-receipt")).toBe("");
    expect(val("field-paid-by")).toBe("p1");
    expect(val("field-date")).toBe("2024-03-15");
    expect(attr("field-date", "type")).toBe("date");
    expect(val("field-split-type")).toBe("equal");
    expect(checked("field-participant-p1")).toBe(true);
    expect(checked("field-participant-p2")).toBe(true);
    expect(checked("field-participant-p3")).toBe(false);
    expect(q("field-share-p1")).toBeNull();
    expect(optionList("field-paid-by")).toEqual([
      { value: "p1", text: "Elgine" },
      { value: "p2", text: "Celine" },
      { value: "p3", text: "Bob" },
    ]);
    expect(optionList("field-split-type").map((o) => o.value)).toEqual(["equal", "exact"]);
    expect(attr("form-cancel", "href")).toBe("#/");
    expect(must("form-cancel").tagName).toBe("A");
    expect(q("form-error")).toBeNull();
  });

  it("AC-19 submit new equal expense", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    fillExpense({ description: "Dinner", amount: "45.50" });
    click("form-submit");
    expect(hash()).toBe("#/");
    expect(q("person-card-p1")).not.toBeNull();
    expect(q("field-description")).toBeNull();
    expect(text("person-balance-p1")).toBe("+$22.75");
    expect(text("person-balance-p2")).toBe("-$22.75");
    const ex = stored(store).listExpenses();
    expect(ex).toHaveLength(1);
    expect(ex[0].amountCents).toBe(4550);
    expect(ex[0].description).toBe("Dinner");
    expect(ex[0].shares).toEqual({ p1: 2275, p2: 2275 });
    expect(ex[0].paidBy).toBe("p1");
    expect(ex[0].date).toBe("2024-03-15");
    expect(ex[0].receiptUrl).toBeNull();
  });

  it("AC-20 exact split via form", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    select("field-split-type", "exact");
    select("field-paid-by", "p2");
    fillExpense({ description: "Concert", amount: "90" });
    set("field-share-p1", "60");
    set("field-share-p2", "30");
    click("form-submit");
    expect(hash()).toBe("#/");
    const L = stored(store);
    expect(L.amountOwed("p1", "p2")).toBe(6000);
    expect(L.amountOwed("p2", "p1")).toBe(0);
    expect(L.listExpenses()[0].splitType).toBe("exact");
    expect(L.listExpenses()[0].shares).toEqual({ p1: 6000, p2: 3000 });
  });

  it("AC-20 exact split: blank shares are omitted", () => {
    const store = memStore(base(true));
    mount(store, "#/expense/new");
    select("field-split-type", "exact");
    fillExpense({ description: "Loan", amount: "50" });
    set("field-share-p2", "  50 ");
    click("form-submit");
    expect(hash()).toBe("#/");
    expect(stored(store).listExpenses()[0].shares).toEqual({ p2: 5000 });
  });

  function seed21(): Ledger {
    const L = base(true);
    L.addExpense(eq({ receiptUrl: "https://example.com/r1" }));
    L.addExpense({
      description: "Concert",
      amountCents: 9000,
      paidBy: "p2",
      date: "2024-03-07",
      split: { type: "exact", shares: { p1: 6000, p3: 3000 } },
    });
    L.addExpense(eq({ description: "Pair", date: "2024-03-08", split: { type: "equal", participants: ["p1", "p3"] } }));
    return L;
  }

  it("AC-21 edit prefill (equal)", () => {
    mount(memStore(seed21()), "#/expense/e1/edit");
    expect(val("field-description")).toBe("Groceries");
    expect(val("field-amount")).toBe("90.00");
    expect(val("field-paid-by")).toBe("p1");
    expect(val("field-date")).toBe("2024-03-05");
    expect(val("field-receipt")).toBe("https://example.com/r1");
    expect(val("field-split-type")).toBe("equal");
    expect(checked("field-participant-p1")).toBe(true);
    expect(checked("field-participant-p2")).toBe(true);
    expect(checked("field-participant-p3")).toBe(true);
    expect(q("add-person-name")).not.toBeNull();
    expect(attr("form-cancel", "href")).toBe("#/");
  });

  it("AC-21 edit prefill equal with a subset of participants and no receipt", () => {
    mount(memStore(seed21()), "#/expense/e3/edit");
    expect(val("field-receipt")).toBe("");
    expect(checked("field-participant-p1")).toBe(true);
    expect(checked("field-participant-p2")).toBe(false);
    expect(checked("field-participant-p3")).toBe(true);
  });

  it("AC-21 edit prefill (exact)", () => {
    mount(memStore(seed21()), "#/expense/e2/edit");
    expect(val("field-split-type")).toBe("exact");
    expect(val("field-paid-by")).toBe("p2");
    expect(val("field-amount")).toBe("90.00");
    expect(val("field-share-p1")).toBe("60.00");
    expect(val("field-share-p2")).toBe("");
    expect(val("field-share-p3")).toBe("30.00");
    expect(q("field-participant-p1")).toBeNull();
  });

  it("AC-21 edit submit updates and navigates to history", () => {
    const store = memStore(seed21());
    mount(store, "#/expense/e1/edit");
    set("field-amount", "60");
    click("form-submit");
    expect(hash()).toBe("#/history");
    expect(q("history-row-e1")).not.toBeNull();
    const e = stored(store).getExpense("e1");
    expect(e.amountCents).toBe(6000);
    expect(e.shares).toEqual({ p1: 2000, p2: 2000, p3: 2000 });
    expect(e.receiptUrl).toBe("https://example.com/r1");
    expect(stored(store).listExpenses()).toHaveLength(3);
  });

  it("AC-21 edit with clearing receipt stores null", () => {
    const store = memStore(seed21());
    mount(store, "#/expense/e1/edit");
    set("field-receipt", "");
    click("form-submit");
    expect(stored(store).getExpense("e1").receiptUrl).toBeNull();
  });

  it("AC-26 add person keeps other fields", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    set("field-description", "Taxi");
    setChecked("field-participant-p2", false);
    set("add-person-name", "Bob");
    click("add-person-submit");
    const opts = optionList("field-paid-by");
    expect(opts).toContainEqual({ value: "p3", text: "Bob" });
    expect(opts.map((o) => o.value)).toEqual(["p1", "p2", "p3"]);
    expect(q("field-participant-p3")).not.toBeNull();
    expect(checked("field-participant-p3")).toBe(false);
    expect(val("field-description")).toBe("Taxi");
    expect(checked("field-participant-p2")).toBe(false);
    expect(checked("field-participant-p1")).toBe(true);
    expect(val("add-person-name")).toBe("");
    expect(hash()).toBe("#/expense/new");
    expect(stored(store).findPersonByName("Bob")).not.toBeNull();
    go("#/");
    expect(q("person-card-p3")).toBeNull();
  });

  it("AC-26 add person in exact mode adds a blank share input and keeps entries", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    select("field-split-type", "exact");
    set("field-share-p1", "5");
    set("field-amount", "12");
    set("add-person-name", "Bob");
    click("add-person-submit");
    expect(val("field-share-p3")).toBe("");
    expect(val("field-share-p1")).toBe("5");
    expect(val("field-amount")).toBe("12");
    expect(val("field-split-type")).toBe("exact");
    expect(optionList("field-paid-by").map((o) => o.value)).toEqual(["p1", "p2", "p3"]);
  });

  it("AC-26 new person can be used in the expense", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    set("add-person-name", "Bob");
    click("add-person-submit");
    setChecked("field-participant-p3", true);
    fillExpense({ description: "Taxi", amount: "30" });
    click("form-submit");
    expect(stored(store).listExpenses()[0].shares).toEqual({ p1: 1000, p2: 1000, p3: 1000 });
  });

  it("AC-27 switching split type swaps controls and keeps values", () => {
    mount(memStore(), "#/expense/new");
    fillExpense({ description: "Dinner", amount: "20" });
    select("field-split-type", "exact");
    expect(q("field-share-p1")).not.toBeNull();
    expect(q("field-share-p2")).not.toBeNull();
    expect(q("field-participant-p1")).toBeNull();
    expect(q("field-participant-p2")).toBeNull();
    expect(val("field-description")).toBe("Dinner");
    expect(val("field-amount")).toBe("20");
    expect(val("field-split-type")).toBe("exact");
    select("field-split-type", "equal");
    expect(q("field-participant-p1")).not.toBeNull();
    expect(q("field-participant-p2")).not.toBeNull();
    expect(q("field-share-p1")).toBeNull();
    expect(val("field-description")).toBe("Dinner");
    expect(val("field-amount")).toBe("20");
  });

  it("AC-35 opening forms saves nothing", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    const before = state(store);
    go("#/payment/new");
    go("#/expense/new");
    expectUnsaved(store, before);
  });
});

describe("expense form errors", () => {
  function open() {
    const store = memStore();
    mount(store, "#/expense/new");
    return { store, before: state(store) };
  }
  function failed(store: ReturnType<typeof memStore>, before: ReturnType<typeof state>, msg: string) {
    expect(text("form-error")).toBe(msg);
    expect(hash()).toBe("#/expense/new");
    expectUnsaved(store, before);
    expect(stored(store).listExpenses()).toEqual([]);
    expect(q("field-description")).not.toBeNull();
  }

  it("AC-35 empty amount", () => {
    const { store, before } = open();
    fillExpense({ description: "Dinner", amount: "" });
    click("form-submit");
    failed(store, before, "Enter an amount.");
  });

  it("AC-35 amount errors map to messages (amount checked before anything else)", () => {
    const cases: [string, string][] = [
      ["abc", "Enter an amount like 12.50."],
      ["1.234", "Use at most 2 decimal places."],
      ["0", "Amount must be more than $0.00."],
      ["1000000.01", "Amount must be at most $1,000,000.00."],
    ];
    for (const [amt, msg] of cases) {
      const { store, before } = open();
      fillExpense({ description: "", amount: amt }); // empty description too: amount error wins
      click("form-submit");
      failed(store, before, msg);
      cleanup();
    }
  });

  it("AC-36 empty description", () => {
    const { store, before } = open();
    fillExpense({ description: "", amount: "10" });
    click("form-submit");
    failed(store, before, "Description must be 1-200 characters.");
  });

  it("AC-37 bad receipt link", () => {
    const { store, before } = open();
    fillExpense({ description: "Dinner", amount: "10", receipt: "javascript:alert(1)" });
    click("form-submit");
    failed(store, before, "Receipt link must start with http:// or https://.");
  });

  it("AC-38 equal split with only the payer checked", () => {
    const { store, before } = open();
    fillExpense({ description: "Dinner", amount: "10" });
    setChecked("field-participant-p2", false);
    click("form-submit");
    failed(store, before, MSG.SPLIT);
  });

  it("AC-38 equal split with nobody checked", () => {
    const { store, before } = open();
    fillExpense({ description: "Dinner", amount: "10" });
    setChecked("field-participant-p1", false);
    setChecked("field-participant-p2", false);
    click("form-submit");
    failed(store, before, MSG.SPLIT);
  });

  it("AC-39 exact: all shares blank", () => {
    const { store, before } = open();
    select("field-split-type", "exact");
    fillExpense({ description: "Dinner", amount: "10" });
    click("form-submit");
    failed(store, before, MSG.SPLIT);
  });

  it("AC-39 exact: whitespace-only shares count as blank", () => {
    const { store, before } = open();
    select("field-split-type", "exact");
    fillExpense({ description: "Dinner", amount: "10" });
    set("field-share-p1", "   ");
    click("form-submit");
    failed(store, before, MSG.SPLIT);
  });

  it("AC-39 exact: unparseable share", () => {
    const { store, before } = open();
    select("field-split-type", "exact");
    fillExpense({ description: "Dinner", amount: "10" });
    set("field-share-p1", "abc");
    set("field-share-p2", "10");
    click("form-submit");
    failed(store, before, "Enter an amount like 12.50.");
  });

  it("AC-39 exact: first failing share in listPeople order wins", () => {
    const { store, before } = open();
    select("field-split-type", "exact");
    fillExpense({ description: "Dinner", amount: "10" });
    set("field-share-p1", "1.234");
    set("field-share-p2", "abc");
    click("form-submit");
    failed(store, before, "Use at most 2 decimal places.");
  });

  it("AC-39 exact: sum 89.99 for 90", () => {
    const { store, before } = open();
    select("field-split-type", "exact");
    fillExpense({ description: "Dinner", amount: "90" });
    set("field-share-p1", "60");
    set("field-share-p2", "29.99");
    click("form-submit");
    failed(store, before, MSG.SPLIT);
  });

  it("AC-39 exact: amount error comes before share errors", () => {
    const { store, before } = open();
    select("field-split-type", "exact");
    fillExpense({ description: "Dinner", amount: "" });
    set("field-share-p1", "abc");
    click("form-submit");
    failed(store, before, "Enter an amount.");
  });

  it("AC-42 add person: empty name", () => {
    const { store, before } = open();
    set("add-person-name", "");
    click("add-person-submit");
    expect(text("form-error")).toBe("Name must be 1-50 characters.");
    expect(optionList("field-paid-by").map((o) => o.value)).toEqual(["p1", "p2"]);
    expect(q("field-participant-p3")).toBeNull();
    expectUnsaved(store, before);
    expect(stored(store).listPeople()).toHaveLength(2);
  });

  it("AC-42 add person: duplicate name case-insensitive", () => {
    const { store, before } = open();
    set("add-person-name", "elgine");
    click("add-person-submit");
    expect(text("form-error")).toBe("That name already exists.");
    expect(optionList("field-paid-by").map((o) => o.value)).toEqual(["p1", "p2"]);
    expectUnsaved(store, before);
    expect(stored(store).listPeople()).toHaveLength(2);
  });
});

describe("expense amount and description boundaries", () => {
  it("AC-49 0.01 with default equal split is rejected", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    const before = state(store);
    fillExpense({ description: "Tiny", amount: "0.01" });
    click("form-submit");
    expect(text("form-error")).toBe(MSG.SPLIT);
    expect(hash()).toBe("#/expense/new");
    expectUnsaved(store, before);
  });

  it("AC-49 0.01 exact to p2 is saved", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    select("field-split-type", "exact");
    fillExpense({ description: "Tiny", amount: "0.01" });
    set("field-share-p2", "0.01");
    click("form-submit");
    expect(hash()).toBe("#/");
    const e = stored(store).listExpenses()[0];
    expect(e.amountCents).toBe(1);
    expect(e.shares).toEqual({ p2: 1 });
  });

  it("AC-49 0.02 equal gives 1 cent each", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    fillExpense({ description: "Tiny", amount: "0.02" });
    click("form-submit");
    expect(hash()).toBe("#/");
    expect(stored(store).listExpenses()[0].shares).toEqual({ p1: 1, p2: 1 });
  });

  it("AC-49 1000000.00 accepted", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    fillExpense({ description: "Huge", amount: "1000000.00" });
    click("form-submit");
    expect(hash()).toBe("#/");
    expect(stored(store).listExpenses()[0].amountCents).toBe(100000000);
  });

  it("AC-49 1000000.01 rejected as too large", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    const before = state(store);
    fillExpense({ description: "Huge", amount: "1000000.01" });
    click("form-submit");
    expect(text("form-error")).toBe("Amount must be at most $1,000,000.00.");
    expect(hash()).toBe("#/expense/new");
    expectUnsaved(store, before);
  });

  it("AC-50 description 200 accepted", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    const d = "d".repeat(200);
    fillExpense({ description: d, amount: "10" });
    click("form-submit");
    expect(hash()).toBe("#/");
    expect(stored(store).listExpenses()[0].description).toBe(d);
  });

  it("AC-50 description 201 rejected", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    const before = state(store);
    fillExpense({ description: "d".repeat(201), amount: "10" });
    click("form-submit");
    expect(text("form-error")).toBe("Description must be 1-200 characters.");
    expect(hash()).toBe("#/expense/new");
    expectUnsaved(store, before);
  });
});

describe("payment form", () => {
  it("AC-22 defaults", () => {
    mount(memStore(), "#/payment/new");
    expect(val("field-from")).toBe("p2");
    expect(val("field-to")).toBe("p1");
    expect(val("field-amount")).toBe("");
    expect(val("field-date")).toBe("2024-03-15");
    expect(attr("field-date", "type")).toBe("date");
    expect(val("field-note")).toBe("");
    expect(optionList("field-from")).toEqual([
      { value: "p1", text: "Elgine" },
      { value: "p2", text: "Celine" },
    ]);
    expect(optionList("field-to").map((o) => o.value)).toEqual(["p1", "p2"]);
    expect(attr("form-cancel", "href")).toBe("#/");
  });

  it("AC-22 query prefill", () => {
    mount(memStore(), "#/payment/new?from=p2&to=p1&amount=3000");
    expect(val("field-amount")).toBe("30.00");
    expect(val("field-from")).toBe("p2");
    expect(val("field-to")).toBe("p1");
  });

  it("AC-22 known ids override, unknown ids ignored", () => {
    mount(memStore(base(true)), "#/payment/new?from=p3&to=p2");
    expect(val("field-from")).toBe("p3");
    expect(val("field-to")).toBe("p2");
    cleanup();
    mount(memStore(), "#/payment/new?from=p99&to=p98");
    expect(val("field-from")).toBe("p2");
    expect(val("field-to")).toBe("p1");
    cleanup();
    mount(memStore(), "#/payment/new?from=p1");
    expect(val("field-from")).toBe("p1");
    expect(val("field-to")).toBe("p1");
  });

  it("AC-22 submit prefilled payment settles debt", () => {
    const L = base();
    L.addExpense(eq({ amountCents: 3000, split: { type: "exact", shares: { p2: 3000 } } }));
    const store = memStore(L);
    mount(store, "#/payment/new?from=p2&to=p1&amount=3000");
    set("field-note", "cash");
    click("form-submit");
    expect(hash()).toBe("#/");
    expect(text("person-balance-p2")).toBe("$0.00");
    expect(text("person-balance-p1")).toBe("$0.00");
    const s = stored(store).listSettlements();
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ from: "p2", to: "p1", amountCents: 3000, date: "2024-03-15", note: "cash" });
  });

  it("AC-22 payment with empty note stores null note", () => {
    const L = base();
    L.addExpense(eq({ amountCents: 3000, split: { type: "exact", shares: { p2: 3000 } } }));
    const store = memStore(L);
    mount(store, "#/payment/new");
    set("field-amount", "10.5");
    click("form-submit");
    expect(hash()).toBe("#/");
    expect(stored(store).listSettlements()[0]).toMatchObject({ amountCents: 1050 });
    expect(stored(store).listSettlements()[0].note).toBeNull();
    cleanup();
    const store2 = memStore(L);
    mount(store2, "#/payment/new");
    set("field-amount", "10");
    set("field-note", "   ");
    click("form-submit");
    expect(stored(store2).listSettlements()[0].note).toBeNull();
  });

  function failedPayment(store: ReturnType<typeof memStore>, before: ReturnType<typeof state>, msg: string) {
    expect(text("form-error")).toBe(msg);
    expect(hash()).toBe("#/payment/new");
    expectUnsaved(store, before);
    expect(stored(store).listSettlements()).toEqual([]);
  }

  it("AC-40 same person", () => {
    const store = memStore();
    mount(store, "#/payment/new");
    const before = state(store);
    select("field-from", "p1");
    select("field-to", "p1");
    set("field-amount", "10");
    click("form-submit");
    failedPayment(store, before, "Choose two different people.");
  });

  it("AC-40 overpayment", () => {
    const store = memStore();
    mount(store, "#/payment/new");
    const before = state(store);
    set("field-amount", "10");
    click("form-submit");
    failedPayment(store, before, MSG.OVER);
  });

  it("AC-40 overpayment by one cent, exact amount ok", () => {
    const L = base();
    L.addExpense(eq({ amountCents: 3000, split: { type: "exact", shares: { p2: 3000 } } }));
    const store = memStore(L);
    mount(store, "#/payment/new");
    const before = state(store);
    set("field-amount", "30.01");
    click("form-submit");
    expect(text("form-error")).toBe(MSG.OVER);
    expect(hash()).toBe("#/payment/new");
    expectUnsaved(store, before);
    set("field-amount", "30.00");
    click("form-submit");
    expect(hash()).toBe("#/");
    expect(stored(store).listSettlements()).toHaveLength(1);
  });

  it("AC-40 too many decimals", () => {
    const store = memStore();
    mount(store, "#/payment/new");
    const before = state(store);
    set("field-amount", "12.345");
    click("form-submit");
    failedPayment(store, before, "Use at most 2 decimal places.");
  });

  it("AC-40 empty amount", () => {
    const store = memStore();
    mount(store, "#/payment/new");
    const before = state(store);
    click("form-submit");
    failedPayment(store, before, "Enter an amount.");
  });
});

describe("backup", () => {
  function extra(): Ledger {
    const L = base(true);
    L.addExpense(eq({ description: "Imported", split: { type: "equal", participants: ["p1", "p2"] } }));
    return L;
  }

  it("AC-28 export text and download link", () => {
    const store = memStore(seed17());
    mount(store, "#/backup");
    const L = stored(store);
    const expected = exportText(L);
    const ta = must("export-text") as HTMLTextAreaElement;
    expect(ta.tagName).toBe("TEXTAREA");
    expect(ta.hasAttribute("readonly")).toBe(true);
    expect(ta.value).toBe(expected);
    const a = must("export-download");
    expect(a.tagName).toBe("A");
    expect(a.getAttribute("download")).toBe("ingin-budget-backup-2024-03-15.json");
    const href = a.getAttribute("href")!;
    const prefix = "data:application/json;charset=utf-8,";
    expect(href.startsWith(prefix)).toBe(true);
    expect(decodeURIComponent(href.slice(prefix.length))).toBe(ta.value);
    expect(href).toBe(prefix + encodeURIComponent(expected));
    expect(attr("back-link", "href")).toBe("#/");
  });

  it("AC-28 import inputs have the contracted shape", () => {
    mount(memStore(), "#/backup");
    expect(must("import-file").tagName).toBe("INPUT");
    expect(attr("import-file", "type")).toBe("file");
    expect(attr("import-file", "accept")).toBe("application/json,.json");
    expect(must("import-text").tagName).toBe("TEXTAREA");
    expect(q("import-confirm")).toBeNull();
  });

  it("AC-29 import with confirm yes", () => {
    const store = memStore();
    mount(store, "#/backup");
    const L = extra();
    set("import-text", exportText(L));
    const before = state(store);
    click("import-submit");
    expect(text("import-confirm")).toContain("Replace all current data?");
    expect(q("import-confirm-yes")).not.toBeNull();
    expect(q("import-confirm-no")).not.toBeNull();
    expectUnsaved(store, before);
    click("import-confirm-yes");
    expect(hash()).toBe("#/");
    expect(q("person-card-p1")).not.toBeNull();
    expect(text("person-balance-p1")).toBe("+$45.00");
    expect(text("person-balance-p2")).toBe("-$45.00");
    expect(stored(store).toJSON()).toEqual(L.toJSON());
  });

  it("AC-44 import then confirm no changes nothing", () => {
    const store = memStore();
    mount(store, "#/backup");
    const before = state(store);
    set("import-text", exportText(extra()));
    click("import-submit");
    expect(q("import-confirm")).not.toBeNull();
    click("import-confirm-no");
    expect(q("import-confirm")).toBeNull();
    expect(hash()).toBe("#/backup");
    expectUnsaved(store, before);
    go("#/");
    expect(text("person-balance-p1")).toBe("$0.00");
  });

  const badCases = (): [string, string, string][] => {
    const bobOnly = new Ledger();
    bobOnly.addPerson("Bob");
    return [
      ["not json", "not json", MSG.INVALID_BACKUP],
      ["version 2", '{"version":2}', MSG.INVALID_BACKUP],
      ["missing members", JSON.stringify(bobOnly.toJSON()), "Backup must include Elgine and Celine."],
      ["empty", "", MSG.INVALID_BACKUP],
    ];
  };
  for (const [name, content, msg] of badCases()) {
    it(`AC-43 bad import rejected: ${name}`, () => {
      const store = memStore(seed17());
      mount(store, "#/backup");
      const before = state(store);
      set("import-text", content);
      click("import-submit");
      expect(text("form-error")).toBe(msg);
      expect(q("import-confirm")).toBeNull();
      expect(hash()).toBe("#/backup");
      expectUnsaved(store, before);
      go("#/");
      expect(text("person-balance-p1")).toBe("+$90.00");
    });
  }

  it("AC-30 import-file loads file text into import-text", async () => {
    mount(memStore(), "#/backup");
    const content = exportText(extra());
    const file = { name: "b.json", type: "application/json", text: async () => content };
    const input = must("import-file");
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    input.dispatchEvent(new window.Event("change", { bubbles: true }));
    await vi.waitFor(() => expect(val("import-text")).toBe(content));
  });

  it("AC-54 imported backup where Elgine/Celine are not p1/p2", () => {
    const L = new Ledger();
    L.addPerson("Bob");
    L.addPerson("Elgine");
    L.addPerson("Celine");
    L.addExpense({
      description: "Odd",
      amountCents: 1000,
      paidBy: "p2",
      date: "2024-03-01",
      split: { type: "equal", participants: ["p2", "p3"] },
    });
    const store = memStore();
    mount(store, "#/backup");
    set("import-text", exportText(L));
    click("import-submit");
    click("import-confirm-yes");
    expect(hash()).toBe("#/");
    const c2 = must("person-card-p2");
    const c3 = must("person-card-p3");
    expect(follows(c2, c3)).toBe(true);
    expect(q("person-card-p1")).toBeNull();
    expect(q("person-card-p4")).toBeNull();
    expect(text("person-toggle-p2")).toBe("Elgine");
    expect(text("person-toggle-p3")).toBe("Celine");
    expect(text("person-balance-p2")).toBe("+$5.00");
    expect(text("person-balance-p3")).toBe("-$5.00");
    expect(ids("person-card-")).toEqual(["person-card-p2", "person-card-p3"]);
  });

  it("AC-54 same layout loads from storage on mount", () => {
    const L = new Ledger();
    L.addPerson("Bob");
    L.addPerson("Elgine");
    L.addPerson("Celine");
    mount(memStore(L), "");
    expect(ids("person-card-")).toEqual(["person-card-p2", "person-card-p3"]);
  });
});

describe("lifecycle and persistence", () => {
  it("AC-31 data persists across mounts", () => {
    const store = memStore();
    const first = mount(store, "#/expense/new");
    fillExpense({ description: "Dinner", amount: "45.50" });
    click("form-submit");
    expect(text("person-balance-p1")).toBe("+$22.75");
    first.app.unmount();
    mount(store, "");
    expect(text("person-balance-p1")).toBe("+$22.75");
    expect(text("person-balance-p2")).toBe("-$22.75");
  });

  it("AC-32 unmount empties root and ignores later hashchange", () => {
    const { root, app } = mount(memStore(), "");
    expect(root.innerHTML).not.toBe("");
    app.unmount();
    expect(root.innerHTML).toBe("");
    expect(root.childNodes.length).toBe(0);
    go("#/history");
    expect(root.innerHTML).toBe("");
    go("#/nope");
    expect(root.innerHTML).toBe("");
  });

  it("AC-31 seeding on first mount writes to the store", () => {
    const store = memStore();
    mount(store, "");
    const L = stored(store);
    expect(L.listPeople()).toEqual([
      { id: "p1", name: "Elgine" },
      { id: "p2", name: "Celine" },
    ]);
  });

  it("AC-47 save failure shows banner but keeps in-memory change", () => {
    const store = throwingStore(base());
    mount(store, "#/expense/new");
    expect(q("save-error")).toBeNull();
    fillExpense({ description: "Dinner", amount: "45.50" });
    click("form-submit");
    expect(hash()).toBe("#/");
    expect(text("person-balance-p1")).toBe("+$22.75");
    expect(text("save-error")).toBe(MSG.SAVE);
    go("#/history");
    expect(q("history-row-e1")).not.toBeNull();
    expect(text("save-error")).toBe(MSG.SAVE);
    go("#/backup");
    expect(text("save-error")).toBe(MSG.SAVE);
  });

  it("AC-47 banner clears after a later successful save", () => {
    const store = throwingStore(base());
    mount(store, "#/expense/new");
    fillExpense({ description: "Dinner", amount: "45.50" });
    click("form-submit");
    expect(q("save-error")).not.toBeNull();
    store.setItem = (k: string, v: string) => {
      store.writes.push(k);
      store.map.set(k, v);
    };
    go("#/expense/new");
    fillExpense({ description: "Lunch", amount: "10" });
    click("form-submit");
    expect(q("save-error")).toBeNull();
    expect(stored(store).listExpenses()).toHaveLength(2);
  });
});

describe("not found and corrupt storage", () => {
  for (const h of ["#/nope", "#/history/", "#/breakdown/p1/p1", "#/breakdown/p1/p99", "#/expense/e99/edit"]) {
    it(`AC-45 not-found for ${h}`, () => {
      mount(memStore(), h);
      expect(text("not-found")).toBe("Page not found");
      expect(attr("back-link", "href")).toBe("#/");
      expect(must("back-link").tagName).toBe("A");
      expect(q("person-card-p1")).toBeNull();
    });
  }

  it("AC-45 navigating to an unknown route renders not-found", () => {
    mount(memStore(), "");
    go("#/whatever");
    expect(text("not-found")).toBe("Page not found");
    go("#/");
    expect(q("not-found")).toBeNull();
    expect(q("person-card-p1")).not.toBeNull();
  });

  it("AC-46 corrupt storage screen leaves the store untouched", () => {
    const store = memStore("{broken");
    mount(store, "");
    expect(text("storage-error")).toBe(MSG.INVALID_BACKUP);
    const raw = must("storage-raw") as HTMLTextAreaElement;
    expect(raw.tagName).toBe("TEXTAREA");
    expect(raw.hasAttribute("readonly")).toBe(true);
    expect(raw.value).toBe("{broken");
    expect(q("person-card-p1")).toBeNull();
    expect(store.map.get(KEY)).toBe("{broken");
    go("#/history");
    expect(q("storage-error")).not.toBeNull();
    expect(q("history-empty")).toBeNull();
    go("#/expense/new");
    expect(q("storage-error")).not.toBeNull();
    expect(q("field-description")).toBeNull();
    expect(store.map.get(KEY)).toBe("{broken");
    expect(store.writes).toEqual([]);
  });

  it("AC-46 corrupt: valid JSON lacking Celine is corrupt too", () => {
    const L = new Ledger();
    L.addPerson("Elgine");
    const raw = JSON.stringify(L.toJSON());
    const store = memStore(raw);
    mount(store, "");
    expect(q("storage-error")).not.toBeNull();
    expect((must("storage-raw") as HTMLTextAreaElement).value).toBe(raw);
    expect(store.writes).toEqual([]);
  });

  it("AC-46 reset then no leaves everything unchanged", () => {
    const store = memStore("{broken");
    mount(store, "");
    expect(q("storage-reset-confirm")).toBeNull();
    click("storage-reset");
    expect(q("storage-reset-confirm")).not.toBeNull();
    expect(q("storage-reset-yes")).not.toBeNull();
    expect(q("storage-reset-no")).not.toBeNull();
    expect(store.map.get(KEY)).toBe("{broken");
    click("storage-reset-no");
    expect(q("storage-reset-confirm")).toBeNull();
    expect(q("storage-error")).not.toBeNull();
    expect(store.map.get(KEY)).toBe("{broken");
    expect(store.writes).toEqual([]);
  });

  it("AC-46 reset then yes reseeds and shows the dashboard", () => {
    const store = memStore("{broken");
    mount(store, "#/history");
    click("storage-reset");
    click("storage-reset-yes");
    expect(hash()).toBe("#/");
    expect(q("storage-error")).toBeNull();
    expect(text("person-balance-p1")).toBe("$0.00");
    expect(text("person-balance-p2")).toBe("$0.00");
    expect(text("person-toggle-p1")).toBe("Elgine");
    expect(text("person-toggle-p2")).toBe("Celine");
    const r = loadLedger(store as any);
    expect(r.status).toBe("ok");
    expect(stored(store).listPeople()).toEqual([
      { id: "p1", name: "Elgine" },
      { id: "p2", name: "Celine" },
    ]);
  });
});

describe("safety and unicode", () => {
  it("AC-48 user text is inserted as text, never as HTML", () => {
    const store = memStore();
    const { root } = mount(store, "#/expense/new");
    const evil = "<img src=x onerror=alert(1)>";
    set("add-person-name", "<b>Bob</b>");
    click("add-person-submit");
    expect(optionList("field-paid-by")).toContainEqual({ value: "p3", text: "<b>Bob</b>" });
    setChecked("field-participant-p3", true);
    fillExpense({ description: evil, amount: "30" });
    click("form-submit");
    expect(hash()).toBe("#/");
    expect(stored(store).listExpenses()[0].description).toBe(evil);

    const noHtml = () => {
      expect(root.querySelector("img")).toBeNull();
      expect(root.querySelector("b")).toBeNull();
    };
    noHtml();
    click("person-toggle-p1");
    expect(rowText("request-row-p1-p3", "row-name")).toBe("<b>Bob</b>");
    noHtml();
    go("#/breakdown/p3/p1");
    expect(text("breakdown-title")).toBe("<b>Bob</b> owes Elgine");
    expect(rowText("breakdown-item-e1", "item-label")).toBe(evil);
    noHtml();
    go("#/history");
    expect(rowText("history-row-e1", "row-label")).toBe(evil);
    noHtml();
    go("#/expense/e1/edit");
    expect(val("field-description")).toBe(evil);
    expect(optionList("field-paid-by")).toContainEqual({ value: "p3", text: "<b>Bob</b>" });
    noHtml();
  });

  it("AC-48 receipt URL and note are attributes/text only", () => {
    const L = base();
    L.addExpense(
      eq({
        description: "x",
        receiptUrl: 'https://example.com/"><img src=x>',
        split: { type: "equal", participants: ["p1", "p2"] },
      }),
    );
    L.addSettlement({ from: "p2", to: "p1", amountCents: 100, date: "2024-03-06", note: "<i>n</i>" });
    const { root } = mount(memStore(L), "#/breakdown/p2/p1");
    expect(root.querySelector("img")).toBeNull();
    expect(root.querySelector("i")).toBeNull();
    expect(rowText("breakdown-item-s1", "item-note")).toBe("<i>n</i>");
    expect(attr("item-receipt", "href")).toBe('https://example.com/"><img src=x>');
  });

  it("AC-52 unicode person and description shown unchanged", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    set("add-person-name", "Céline 💕");
    click("add-person-submit");
    expect(optionList("field-paid-by")).toContainEqual({ value: "p3", text: "Céline 💕" });
    fillExpense({ description: "Bánh mì 🍜", amount: "10" });
    click("form-submit");
    go("#/history");
    expect(rowText("history-row-e1", "row-label")).toBe("Bánh mì 🍜");
    expect(stored(store).findPersonByName("Céline 💕")).not.toBeNull();
  });
});

describe("AC-47 save failure on every screen and mutation path", () => {
  const BANNER = "Couldn't save on this device. Export a backup now.";

  function owing(): Ledger {
    const L = base();
    L.addExpense(eq({ split: { type: "equal", participants: ["p1", "p2"] } }));
    return L;
  }

  it("AC-47 banner shows on every screen after a failed save", () => {
    const store = throwingStore(base());
    mount(store, "#/expense/new");
    fillExpense({ description: "Dinner", amount: "45.50" });
    click("form-submit");
    expect(text("save-error")).toBe(BANNER);
    for (const h of [
      "#/expense/new",
      "#/payment/new",
      "#/breakdown/p1/p2",
      "#/history",
      "#/backup",
      "#/nope",
      "#/",
    ]) {
      go(h);
      expect(q("save-error"), h).not.toBeNull();
      expect(text("save-error"), h).toBe(BANNER);
    }
  });

  it("AC-47 history delete of expense keeps change and shows banner", () => {
    const store = throwingStore(owing());
    mount(store, "#/history");
    expect(q("save-error")).toBeNull();
    click("history-delete-e1");
    click("history-confirm-yes-e1");
    expect(q("history-row-e1")).toBeNull();
    expect(text("history-empty")).toBe("No expenses or payments yet");
    expect(text("save-error")).toBe(BANNER);
  });

  it("AC-47 history delete of settlement keeps change and shows banner", () => {
    const L = owing();
    L.addSettlement({ from: "p2", to: "p1", amountCents: 100, date: "2024-03-06" });
    const store = throwingStore(L);
    mount(store, "#/history");
    click("history-delete-s1");
    click("history-confirm-yes-s1");
    expect(q("history-row-s1")).toBeNull();
    expect(q("history-row-e1")).not.toBeNull();
    expect(text("save-error")).toBe(BANNER);
  });

  it("AC-47 add person keeps change and shows banner", () => {
    const store = throwingStore(base());
    mount(store, "#/expense/new");
    expect(q("save-error")).toBeNull();
    set("add-person-name", "Bob");
    click("add-person-submit");
    expect(optionList("field-paid-by")).toContainEqual({ value: "p3", text: "Bob" });
    expect(text("save-error")).toBe(BANNER);
  });

  it("AC-47 backup import keeps change and shows banner", () => {
    const store = throwingStore(base());
    mount(store, "#/backup");
    expect(q("save-error")).toBeNull();
    set("import-text", exportText(owing()));
    click("import-submit");
    click("import-confirm-yes");
    expect(hash()).toBe("#/");
    expect(text("person-balance-p1")).toBe("+$45.00");
    expect(text("person-balance-p2")).toBe("-$45.00");
    expect(text("save-error")).toBe(BANNER);
  });

  it("AC-47 payment submit keeps change and shows banner", () => {
    const store = throwingStore(owing());
    mount(store, "#/payment/new?from=p2&to=p1&amount=4500");
    expect(q("save-error")).toBeNull();
    click("form-submit");
    expect(hash()).toBe("#/");
    expect(text("person-balance-p1")).toBe("$0.00");
    expect(text("person-balance-p2")).toBe("$0.00");
    expect(text("save-error")).toBe(BANNER);
  });

  it("AC-47 expense edit submit keeps change and shows banner", () => {
    const store = throwingStore(owing());
    mount(store, "#/expense/e1/edit");
    expect(q("save-error")).toBeNull();
    set("field-amount", "60");
    click("form-submit");
    expect(hash()).toBe("#/history");
    expect(q("history-row-e1")).not.toBeNull();
    expect(text("save-error")).toBe(BANNER);
    go("#/");
    expect(text("person-balance-p1")).toBe("+$30.00");
    expect(text("person-balance-p2")).toBe("-$30.00");
  });
});
