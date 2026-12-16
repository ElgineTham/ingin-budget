// @vitest-environment happy-dom
// @vitest-environment-options {"url": "http://localhost:3000/"}
// Scenario A through the local-mode UI (AC-28 .. AC-36), bad input (AC-42 .. AC-45), edge cases (AC-46 .. AC-48).
import { describe, it, expect, afterEach } from "vitest";
import { Ledger } from "../../src/ledger";
import { formatCents } from "../../src/ui/money";
import { buildScenarioA } from "./scenario";
import { KEY, memStore, stored, fmt, go, hash, mountLocal, cleanup, scope } from "./dom";
import type { FakeStore } from "./dom";

afterEach(cleanup);

const D = () => scope(document);
const MSG = {
  SPLIT: "Split doesn't add up. Check the people and amounts.",
  URL: "Receipt link must start with http:// or https://.",
  FORMAT: "Enter an amount like 12.50.",
  DECIMALS: "Use at most 2 decimal places.",
  ZERO: "Amount must be more than $0.00.",
};

function mountA(h = "") {
  const store = memStore(buildScenarioA());
  return { store, ...mountLocal(store, h) };
}

function fillExpense(o: {
  description?: string;
  amount?: string;
  receipt?: string;
  paidBy?: string;
  exact?: Record<string, string>;
  check?: Record<string, boolean>;
}) {
  const ui = D();
  if (o.description !== undefined) ui.set("field-description", o.description);
  if (o.amount !== undefined) ui.set("field-amount", o.amount);
  if (o.receipt !== undefined) ui.set("field-receipt", o.receipt);
  if (o.paidBy !== undefined) ui.select("field-paid-by", o.paidBy);
  if (o.exact) {
    ui.select("field-split-type", "exact");
    for (const [id, v] of Object.entries(o.exact)) ui.set(`field-share-${id}`, v);
  }
  if (o.check) for (const [id, v] of Object.entries(o.check)) ui.setChecked(`field-participant-${id}`, v);
}
function submit() {
  D().click("form-submit");
}
function snap(store: FakeStore) {
  return { value: store.map.get(KEY), writes: store.writes.length, hash: hash() };
}

describe("Scenario A on the dashboard", () => {
  it("AC-28 balances and exactly two person cards", () => {
    mountA("");
    const ui = D();
    expect(ui.text("person-balance-p1")).toBe("-$335.00");
    expect(ui.text("person-balance-p2")).toBe("+$421.65");
    expect(ui.ids("person-card-")).toEqual(["person-card-p1", "person-card-p2"]);
    expect(ui.text("person-toggle-p1")).toBe("Elgine");
    expect(ui.text("person-toggle-p2")).toBe("Celine");
    expect(ui.q("person-card-p3")).toBeNull();
    expect(ui.q("person-card-p4")).toBeNull();
  });

  it("AC-29 Elgine's pay and request rows (netted: Celine appears only under pay)", () => {
    mountA("");
    const ui = D();
    ui.click("person-toggle-p1");
    expect(ui.ids("pay-row-p1-")).toEqual(["pay-row-p1-p2"]);
    expect(ui.childText("pay-row-p1-p2", "row-name")).toBe("Celine");
    expect(ui.childText("pay-row-p1-p2", "row-amount")).toBe("$426.66");
    expect(ui.attr("pay-row-p1-p2", "href")).toBe("#/breakdown/p1/p2?as=p1");

    expect(ui.ids("request-row-p1-")).toEqual(["request-row-p1-p3", "request-row-p1-p4"]);
    expect([ui.childText("request-row-p1-p3", "row-name"), ui.childText("request-row-p1-p3", "row-amount")]).toEqual(["Bob", "$58.33"]);
    expect([ui.childText("request-row-p1-p4", "row-name"), ui.childText("request-row-p1-p4", "row-amount")]).toEqual(["Dana", "$33.33"]);
    expect(ui.attr("request-row-p1-p3", "href")).toBe("#/breakdown/p3/p1?as=p1");
    expect(ui.attr("request-row-p1-p4", "href")).toBe("#/breakdown/p4/p1?as=p1");
  });

  it("AC-30 Celine's pay and request rows (netted)", () => {
    mountA("");
    const ui = D();
    ui.click("person-toggle-p2");
    expect(ui.ids("pay-row-p2-")).toEqual(["pay-row-p2-p3"]);
    expect([ui.childText("pay-row-p2-p3", "row-name"), ui.childText("pay-row-p2-p3", "row-amount")]).toEqual(["Bob", "$5.01"]);
    expect(ui.ids("request-row-p2-")).toEqual(["request-row-p2-p1"]);
    expect([ui.childText("request-row-p2-p1", "row-name"), ui.childText("request-row-p2-p1", "row-amount")]).toEqual(["Elgine", "$426.66"]);
  });
});

describe("Scenario A breakdown screens", () => {
  it("AC-31 breakdown p2/p1 is net negative, so it renders as Elgine owes Celine $426.66 with all six items", () => {
    mountA("#/breakdown/p2/p1");
    const ui = D();
    expect(hash()).toBe("#/breakdown/p2/p1");
    expect(ui.text("breakdown-title")).toBe("Elgine owes Celine");
    expect(ui.text("breakdown-total")).toBe("$426.66");
    expect(ui.ids("breakdown-item-")).toEqual([
      "breakdown-item-e1",
      "breakdown-item-e2",
      "breakdown-item-e4",
      "breakdown-item-e5",
      "breakdown-item-s1",
      "breakdown-item-s2",
    ]);
    // e1: paid by Elgine (the displayed debtor): shown "+"
    expect(ui.childText("breakdown-item-e1", "item-amount")).toBe("+$30.00");
    expect(ui.childText("breakdown-item-e1", "item-detail")).toBe("Share of $90.01, paid by Elgine");
    expect(ui.child("breakdown-item-e1", "item-receipt")!.getAttribute("href")).toBe("https://example.com/r1");
    // e2: paid by Celine (the displayed creditor): shown "-"
    expect(ui.childText("breakdown-item-e2", "item-amount")).toBe("-$70.00");
    expect(ui.childText("breakdown-item-e2", "item-detail")).toBe("Share of $120.00, paid by Celine");
    expect(ui.childText("breakdown-item-e4", "item-amount")).toBe("+$33.34");
    expect(ui.childText("breakdown-item-e4", "item-detail")).toBe("Share of $100.00, paid by Elgine");
    expect(ui.child("breakdown-item-e4", "item-receipt")!.getAttribute("href")).toBe("https://example.com/r4");
    expect(ui.childText("breakdown-item-e5", "item-amount")).toBe("-$500.00");
    // s1: Celine -> Elgine (creditor -> debtor in the displayed view)
    expect(ui.childText("breakdown-item-s1", "item-label")).toBe("Payment from Celine");
    expect(ui.childText("breakdown-item-s1", "item-amount")).toBe("-$20.00");
    expect(ui.childText("breakdown-item-s1", "item-note")).toBe("venmo");
    // s2: Elgine -> Celine
    expect(ui.childText("breakdown-item-s2", "item-label")).toBe("Payment from Elgine");
    expect(ui.childText("breakdown-item-s2", "item-amount")).toBe("+$100.00");
    expect(ui.attr("breakdown-pay-link", "href")).toBe("#/payment/new?from=p1&to=p2&amount=42666");
  });

  it("AC-32 every receipt link is safe and exact; no-receipt expenses have none", () => {
    const { store } = mountA("");
    const L = stored(store);
    const ui = D();
    let linksSeen = 0;
    for (const d of ["p1", "p2", "p3", "p4"])
      for (const c of ["p1", "p2", "p3", "p4"]) {
        if (d === c) continue;
        go(`#/breakdown/${d}/${c}`);
        for (const item of L.getBreakdown(d, c).items as any[]) {
          if (item.kind !== "expense") continue;
          const rowId = `breakdown-item-${item.expenseId}`;
          const link = ui.child(rowId, "item-receipt");
          const url = L.getExpense(item.expenseId).receiptUrl;
          if (url === null) {
            expect(link, `${d}>${c} ${rowId}`).toBeNull();
          } else {
            linksSeen++;
            expect(link, `${d}>${c} ${rowId}`).not.toBeNull();
            expect(link!.getAttribute("target")).toBe("_blank");
            expect(link!.getAttribute("rel")).toBe("noopener noreferrer");
            expect(link!.textContent!.trim()).toBe("Receipt");
            expect(link!.getAttribute("href")).toBe(url);
          }
        }
      }
    expect(linksSeen).toBe(14); // both directions of each pair now list the same items: e1: p1-p2,p1-p3 (4) + e3: p3-p1,p3-p2 (4) + e4: p1-p2,p1-p3,p1-p4 (6)
  });

  it("AC-33 receipts reach every debtor of the expense", () => {
    mountA("");
    const ui = D();
    for (const d of ["p3", "p4"]) {
      go(`#/breakdown/${d}/p1`);
      expect(ui.child("breakdown-item-e4", "item-receipt")!.getAttribute("href")).toBe("https://example.com/r4");
    }
    for (const d of ["p1", "p2"]) {
      go(`#/breakdown/${d}/p3`);
      expect(ui.child("breakdown-item-e3", "item-receipt")!.getAttribute("href")).toBe("https://example.com/r3");
    }
  });
});

describe("built only through the forms", () => {
  function buildThroughForms() {
    const store = memStore();
    mountLocal(store, "#/expense/new");
    const ui = D();
    // add Bob in the expense form
    ui.set("add-person-name", "Bob");
    ui.click("add-person-submit");
    expect(ui.q("field-participant-p3")).not.toBeNull();
    // Groceries
    fillExpense({ description: "Groceries", amount: "90.01", receipt: " https://example.com/g ", check: { p3: true } });
    submit();
    expect(hash()).toBe("#/");
    // payment Celine -> Elgine 20 (recorded before the Concert: with netting Celine only owes Elgine until then)
    go("#/payment/new");
    ui.set("field-amount", "20");
    ui.set("field-note", "venmo");
    ui.click("form-submit");
    expect(hash()).toBe("#/");
    // Concert
    go("#/expense/new");
    fillExpense({ description: "Concert", amount: "120", paidBy: "p2", exact: { p1: "70", p2: "50" } });
    submit();
    expect(hash()).toBe("#/");
    return { store, ui };
  }

  it("AC-34 balances, ordered rows and the receipt link after building via forms", () => {
    const { store, ui } = buildThroughForms();
    expect(ui.text("person-balance-p1")).toBe("-$30.00");
    expect(ui.text("person-balance-p2")).toBe("+$60.00");
    ui.click("person-toggle-p1");
    expect(ui.ids("request-row-p1-")).toEqual(["request-row-p1-p3"]);
    expect(ui.childText("request-row-p1-p3", "row-name")).toBe("Bob");
    expect(ui.childText("request-row-p1-p3", "row-amount")).toBe("$30.00");
    expect(ui.ids("pay-row-p1-")).toEqual(["pay-row-p1-p2"]);
    expect(ui.childText("pay-row-p1-p2", "row-name")).toBe("Celine");
    expect(ui.childText("pay-row-p1-p2", "row-amount")).toBe("$60.00"); // 70 - (30 - 20)
    go("#/breakdown/p2/p1"); // net negative: renders as Elgine owes Celine
    expect(ui.text("breakdown-title")).toBe("Elgine owes Celine");
    expect(ui.text("breakdown-total")).toBe("$60.00");
    go("#/breakdown/p3/p1");
    expect(ui.text("breakdown-total")).toBe("$30.00");
    expect(ui.childText("breakdown-item-e1", "item-amount")).toBe("-$30.00");
    expect(ui.child("breakdown-item-e1", "item-receipt")!.getAttribute("href")).toBe("https://example.com/g");
    // stored receipt is trimmed, shares as expected
    const L = stored(store);
    expect(L.getExpense("e1").receiptUrl).toBe("https://example.com/g");
    expect(L.getExpense("e1").shares).toEqual({ p1: 3001, p2: 3000, p3: 3000 });
  });

  it("AC-35 editing through the form changes shares, totals and receipts in every breakdown", () => {
    const { ui } = buildThroughForms();
    go("#/expense/e1/edit");
    ui.set("field-amount", "90.03");
    submit();
    expect(hash()).toBe("#/history");

    go("#/breakdown/p2/p1"); // net negative: renders as Elgine owes Celine; e1 was paid by Elgine
    expect(ui.childText("breakdown-item-e1", "item-amount")).toBe("+$30.01");
    expect(ui.text("breakdown-total")).toBe("$59.99"); // 70 - (30.01 - 20)
    go("#/breakdown/p3/p1");
    expect(ui.childText("breakdown-item-e1", "item-amount")).toBe("-$30.01");
    expect(ui.text("breakdown-total")).toBe("$30.01");
    go("#/");
    expect(ui.text("person-balance-p1")).toBe("-$29.98");
    expect(ui.text("person-balance-p2")).toBe("+$59.99");
    // Elgine -2998 + Celine 5999 + Bob (-3001, the Bob -> Elgine total) = 0
    expect(-2998 + 5999 - 3001).toBe(0);

    go("#/expense/e1/edit");
    ui.set("field-receipt", "https://example.com/g2");
    submit();
    for (const d of ["p2", "p3"]) {
      go(`#/breakdown/${d}/p1`);
      expect(ui.child("breakdown-item-e1", "item-receipt")!.getAttribute("href")).toBe("https://example.com/g2");
    }
    go("#/expense/e1/edit");
    ui.set("field-receipt", "");
    submit();
    for (const d of ["p2", "p3"]) {
      go(`#/breakdown/${d}/p1`);
      expect(ui.q("breakdown-item-e1")).not.toBeNull();
      expect(ui.child("breakdown-item-e1", "item-receipt")).toBeNull();
    }
  });

  it("AC-36 bad receipt links are rejected with the typed values kept; an injection-looking URL stays inert", () => {
    const store = memStore();
    mountLocal(store, "#/expense/new");
    const ui = D();
    const base = snap(store);
    for (const bad of ["javascript:alert(1)", "ftp://x.test/r", "not a url"]) {
      fillExpense({ description: "Taxi", amount: "10", receipt: bad });
      submit();
      expect(ui.text("form-error"), bad).toBe(MSG.URL);
      expect(snap(store), bad).toEqual(base);
      expect(ui.val("field-description")).toBe("Taxi");
      expect(ui.val("field-amount")).toBe("10");
      expect(ui.val("field-receipt")).toBe(bad);
    }
    const evil = 'https://example.com/?q="><img src=x onerror=alert(1)>';
    fillExpense({ description: "Taxi", amount: "10", receipt: evil });
    submit();
    expect(hash()).toBe("#/");
    go("#/breakdown/p2/p1");
    const link = ui.child("breakdown-item-e1", "item-receipt")!;
    expect(link.getAttribute("href")).toBe(evil);
    expect(document.querySelector("img")).toBeNull();
    go("#/history");
    expect(document.querySelector("img")).toBeNull();
  });
});

describe("bad input, UI numbers", () => {
  it("AC-42 amount text: valid forms give 10 cents; invalid forms are rejected with the right message and save nothing", () => {
    for (const text of ["0.1", "0.10", "$0.10"]) {
      cleanup();
      const store = memStore();
      mountLocal(store, "#/expense/new");
      fillExpense({ description: "Candy", amount: text });
      submit();
      expect(hash(), text).toBe("#/");
      expect(stored(store).getExpense("e1").amountCents, text).toBe(10);
    }
    const bad: [string, string][] = [
      ["1e2", MSG.FORMAT],
      ["1,000", MSG.FORMAT],
      ["-5", MSG.FORMAT],
      ["12.345", MSG.DECIMALS],
      [".5", MSG.FORMAT],
      ["5.", MSG.FORMAT],
      ["0", MSG.ZERO],
      ["0.00", MSG.ZERO],
    ];
    for (const [text, msg] of bad) {
      for (const screen of ["expense", "payment"]) {
        cleanup();
        const store = memStore();
        mountLocal(store, screen === "expense" ? "#/expense/new" : "#/payment/new");
        const base = snap(store);
        const ui = D();
        if (screen === "expense") fillExpense({ description: "Candy", amount: text });
        else ui.set("field-amount", text);
        submit();
        expect(ui.text("form-error"), `${screen} ${text}`).toBe(msg);
        expect(snap(store), `${screen} ${text}`).toEqual(base);
      }
    }
  });

  it("AC-43 cent-exact money: equal split between Elgine and Celine, no float noise", () => {
    const cases: [string, number][] = [
      ["0.29", 29],
      ["1.10", 110],
      ["19.99", 1999],
      ["100.01", 10001],
      ["999999.99", 99999999],
    ];
    for (const [text, cents] of cases) {
      cleanup();
      const store = memStore();
      mountLocal(store, "#/expense/new");
      fillExpense({ description: "Split", amount: text });
      submit();
      const L = stored(store);
      const celine = Math.floor(cents / 2);
      expect(L.getExpense("e1").amountCents, text).toBe(cents);
      expect(L.getExpense("e1").shares, text).toEqual({ p1: cents - celine, p2: celine });
      expect(L.amountOwed("p2", "p1"), text).toBe(celine);
      const ui = D();
      ui.click("person-toggle-p1");
      expect(ui.childText("request-row-p1-p2", "row-amount"), text).toBe(fmt(celine));
      expect(ui.childText("request-row-p1-p2", "row-amount"), text).toBe(formatCents(celine));
      expect(ui.text("person-balance-p1"), text).toBe("+" + fmt(celine));
      expect(ui.text("person-balance-p2"), text).toBe("-" + fmt(celine));
      expect(document.body.textContent!, text).not.toMatch(/\d\.\d{3,}/);
      expect(document.body.textContent!).not.toContain("0.29000000000000004");
      go("#/breakdown/p2/p1");
      expect(ui.childText("breakdown-item-e1", "item-amount"), text).toBe("-" + fmt(celine));
      expect(ui.childText("breakdown-item-e1", "item-detail"), text).toBe("Share of " + fmt(cents) + ", paid by Elgine");
    }
  });

  it("AC-44 exact split one cent more or less than the amount is rejected and nothing is saved", () => {
    for (const p2share of ["29.99", "30.01"]) {
      cleanup();
      const store = memStore();
      mountLocal(store, "#/expense/new");
      const base = snap(store);
      fillExpense({ description: "Concert", amount: "90", exact: { p1: "60", p2: p2share } });
      submit();
      expect(D().text("form-error"), p2share).toBe(MSG.SPLIT);
      expect(snap(store), p2share).toEqual(base);
    }
    // sanity: the exact amount is accepted
    cleanup();
    const store = memStore();
    mountLocal(store, "#/expense/new");
    fillExpense({ description: "Concert", amount: "90", exact: { p1: "60", p2: "30" } });
    submit();
    expect(stored(store).getExpense("e1").shares).toEqual({ p1: 6000, p2: 3000 });
  });

  it("AC-45 equal split excluding the payer: first participants in people-list order get the extra cents", () => {
    const store = memStore();
    mountLocal(store, "#/expense/new");
    const ui = D();
    ui.set("add-person-name", "Bob");
    ui.click("add-person-submit");
    fillExpense({ description: "Dinner", amount: "10.01", paidBy: "p3" });
    expect(ui.q("field-participant-p3")).not.toBeNull();
    submit();
    expect(hash()).toBe("#/");
    const L = stored(store);
    expect(L.getExpense("e1").shares).toEqual({ p1: 501, p2: 500 });
    expect(L.amountOwed("p1", "p3")).toBe(501);
    expect(L.amountOwed("p2", "p3")).toBe(500);
    expect(L.amountOwed("p3", "p1")).toBe(0);
    ui.click("person-toggle-p1");
    ui.click("person-toggle-p2");
    expect(ui.childText("pay-row-p1-p3", "row-amount")).toBe("$5.01");
    expect(ui.childText("pay-row-p2-p3", "row-amount")).toBe("$5.00");
    expect(ui.childText("pay-row-p1-p3", "row-name")).toBe("Bob");
  });
});

describe("edge cases in the UI", () => {
  it("AC-46 big and small: one million dollars", () => {
    const L = new Ledger();
    L.addPerson("Elgine");
    L.addPerson("Celine");
    L.addExpense({ description: "Big", amountCents: 100000000, paidBy: "p1", date: "2024-03-01", split: { type: "exact", shares: { p2: 100000000 } } });
    expect(L.getSummary("p1").balanceCents).toBe(100000000);
    expect(L.getSummary("p2").balanceCents).toBe(-100000000);
    mountLocal(memStore(L), "");
    const ui = D();
    expect(ui.text("person-balance-p1")).toBe("+$1,000,000.00");
    expect(ui.text("person-balance-p2")).toBe("-$1,000,000.00");
  });

  it("AC-47 payer-only, debtor-only and fully settled people", () => {
    const L = new Ledger();
    L.addPerson("Elgine");
    L.addPerson("Celine");
    L.addExpense({ description: "Lunch", amountCents: 1000, paidBy: "p1", date: "2024-03-01", split: { type: "exact", shares: { p2: 1000 } } });
    const store = memStore(L);
    mountLocal(store, "");
    const ui = D();
    ui.click("person-toggle-p1");
    ui.click("person-toggle-p2");
    expect(ui.ids("pay-row-p1-")).toEqual([]);
    expect(ui.text("pay-empty-p1")).toBe("Nothing to pay");
    expect(ui.ids("request-row-p1-")).toEqual(["request-row-p1-p2"]);
    expect(ui.ids("pay-row-p2-")).toEqual(["pay-row-p2-p1"]);
    expect(ui.ids("request-row-p2-")).toEqual([]);
    expect(ui.text("request-empty-p2")).toBe("Nothing to request");
    expect(ui.text("person-balance-p1")).toBe("+$10.00");
    expect(ui.text("person-balance-p2")).toBe("-$10.00");

    // settle through the payment form
    go("#/breakdown/p2/p1");
    expect(ui.attr("breakdown-pay-link", "href")).toBe("#/payment/new?from=p2&to=p1&amount=1000");
    go("#/payment/new?from=p2&to=p1&amount=1000");
    ui.click("form-submit");
    expect(hash()).toBe("#/");
    expect(ui.text("person-balance-p1")).toBe("$0.00");
    expect(ui.text("person-balance-p2")).toBe("$0.00");
    ui.click("person-toggle-p1");
    ui.click("person-toggle-p2");
    expect(ui.ids("pay-row-p1-")).toEqual([]);
    expect(ui.ids("request-row-p1-")).toEqual([]);
    expect(ui.ids("pay-row-p2-")).toEqual([]);
    expect(ui.ids("request-row-p2-")).toEqual([]);
    go("#/breakdown/p2/p1");
    expect(ui.text("breakdown-total")).toBe("$0.00");
    expect(ui.ids("breakdown-item-")).toEqual(["breakdown-item-e1", "breakdown-item-s1"]);
    expect(ui.q("breakdown-pay-link")).toBeNull();
  });

  it("AC-48 unicode names, descriptions and receipt links survive the UI unchanged", () => {
    const store = memStore();
    mountLocal(store, "#/expense/new");
    const ui = D();
    const url = "https://bücher.example/%E6%94%B6%E6%8D%AE?id=1&x=%20";
    ui.set("add-person-name", "Céline 💕");
    ui.click("add-person-submit");
    expect(Array.from(ui.must("field-paid-by").querySelectorAll("option")).map((o) => o.textContent!.trim())).toContain("Céline 💕");
    fillExpense({ description: "Bánh mì 🍜", amount: "10.01", receipt: url, check: { p2: false, p3: true } });
    submit();
    expect(hash()).toBe("#/");
    const L = stored(store);
    expect(L.getPerson("p3").name).toBe("Céline 💕");
    expect(L.getExpense("e1").description).toBe("Bánh mì 🍜");
    expect(L.getExpense("e1").receiptUrl).toBe(url);
    ui.click("person-toggle-p1");
    expect(ui.childText("request-row-p1-p3", "row-name")).toBe("Céline 💕");
    go("#/breakdown/p3/p1");
    expect(ui.text("breakdown-title")).toBe("Céline 💕 owes Elgine");
    expect(ui.childText("breakdown-item-e1", "item-label")).toBe("Bánh mì 🍜");
    expect(ui.child("breakdown-item-e1", "item-receipt")!.getAttribute("href")).toBe(url);
    go("#/history");
    expect(ui.childText("history-row-e1", "row-label")).toBe("Bánh mì 🍜");
  });
});
