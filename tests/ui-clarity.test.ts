// @vitest-environment happy-dom
// @vitest-environment-options {"url": "http://localhost:3000/"}
import { describe, it, expect, afterEach } from "vitest";
import { Ledger } from "../src/ledger";
import {
  FakeApi,
  A,
  A1,
  cloneL,
  ok,
  settle,
  boot,
  cleanupSync,
  fireVisibility,
  memStore,
  mount,
  q,
  must,
  text,
  attr,
  set,
  setChecked,
  select,
  click,
  stored,
  base,
  eq,
  fillExpense,
  state,
  expectUnsaved,
  hash,
} from "./sync-helpers";

afterEach(cleanupSync);

const input = (id: string) => must(id).dispatchEvent(new Event("input", { bubbles: true }));
const change = (id: string) => must(id).dispatchEvent(new Event("change", { bubbles: true }));
/** Set value then dispatch `input`. */
function type(id: string, v: string) {
  set(id, v);
  input(id);
}
/** Set checked then dispatch `change`. */
function tick(id: string, v: boolean) {
  setChecked(id, v);
  change(id);
}
const pv = (id: string) => text("share-preview-" + id);
const rem = () => text("split-remaining");
const remState = () => attr("split-remaining", "data-state");
function val2(id: string): string {
  return (must(id) as HTMLInputElement).value;
}

/** Elgine p1, Celine p2, Bob p3, no expenses. */
const open3 = () => mount(memStore(base(true)), "#/expense/new");
/** Elgine paid 2000 shared with Celine: p1 +10.00, p2 -10.00. */
function withExpense(): Ledger {
  const L = base();
  L.addExpense(eq({ amountCents: 2000, split: { type: "equal", participants: ["p1", "p2"] } }));
  return L;
}

describe("AC-1 seeded dashboard", () => {
  it("AC-1 statuses read all square and hint present", () => {
    mount(memStore(), "");
    expect(text("person-status-p1")).toBe("all square");
    expect(text("person-status-p2")).toBe("all square");
    expect(attr("person-status-p1", "data-sign")).toBe("zero");
    expect(attr("person-status-p2", "data-sign")).toBe("zero");
    expect(text("dashboard-hint")).toBe("Add your first expense to see who owes whom.");
  });
  it("AC-1 person-status is inside its person card", () => {
    mount(memStore(), "");
    expect(must("person-card-p1").contains(must("person-status-p1"))).toBe(true);
    expect(must("person-card-p2").contains(must("person-status-p2"))).toBe(true);
  });
  it("AC-1 dashboard-hint comes after the two cards", () => {
    mount(memStore(), "");
    const hint = must("dashboard-hint");
    for (const c of ["person-card-p1", "person-card-p2"]) {
      expect(must(c).compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(must(c).contains(hint)).toBe(false);
    }
  });
});

describe("AC-2 status after data", () => {
  it("AC-2 negative / positive statuses and no hint (expense)", () => {
    mount(memStore(withExpense()), "");
    expect(text("person-balance-p1")).toBe("+$10.00");
    expect(text("person-status-p1")).toBe("is owed in total");
    expect(attr("person-status-p1", "data-sign")).toBe("positive");
    expect(text("person-status-p2")).toBe("owes in total");
    expect(attr("person-status-p2", "data-sign")).toBe("negative");
    expect(attr("person-status-p1", "data-sign")).toBe(attr("person-balance-p1", "data-sign"));
    expect(attr("person-status-p2", "data-sign")).toBe(attr("person-balance-p2", "data-sign"));
    expect(q("dashboard-hint")).toBeNull();
  });
  it("AC-2 reversed pair", () => {
    const L = base();
    L.addExpense(eq({ paidBy: "p2", amountCents: 8000, split: { type: "equal", participants: ["p1", "p2"] } }));
    mount(memStore(L), "");
    expect(text("person-status-p1")).toBe("owes in total");
    expect(attr("person-status-p1", "data-sign")).toBe("negative");
    expect(text("person-status-p2")).toBe("is owed in total");
    expect(attr("person-status-p2", "data-sign")).toBe("positive");
  });
  it("AC-2 hint absent when expense and settlement exist (all square)", () => {
    const L = withExpense();
    L.addSettlement({ from: "p2", to: "p1", amountCents: 1000, date: "2024-03-06" } as any);
    mount(memStore(L), "");
    expect(q("dashboard-hint")).toBeNull();
    expect(text("person-status-p1")).toBe("all square");
    expect(text("person-status-p2")).toBe("all square");
    expect(attr("person-status-p1", "data-sign")).toBe("zero");
  });
});

describe("AC-3 order", () => {
  it("AC-3 status immediately follows balance", () => {
    mount(memStore(withExpense()), "");
    for (const id of ["p1", "p2"]) {
      expect(must("person-balance-" + id).nextElementSibling).toBe(must("person-status-" + id));
    }
  });
  it("AC-3 existing test-id elements keep their relative order", () => {
    mount(memStore(), "");
    const all = Array.from(document.querySelectorAll("[data-testid]")).map((e) => e.getAttribute("data-testid")!);
    const old = all.filter((t) => !t.startsWith("person-status-") && t !== "dashboard-hint");
    expect(old).toEqual([
      "save-error-host",
      "person-card-p1",
      "person-toggle-p1",
      "person-balance-p1",
      "person-card-p2",
      "person-toggle-p2",
      "person-balance-p2",
      "nav-record-payment",
      "nav-add-expense",
      "tab-bar",
      "nav-home",
      "nav-history",
      "nav-backup",
    ]);
  });
  it("AC-3 order with details expanded", () => {
    mount(memStore(withExpense()), "");
    click("person-toggle-p1");
    const all = Array.from(document.querySelectorAll("[data-testid]")).map((e) => e.getAttribute("data-testid")!);
    const i = (t: string) => all.indexOf(t);
    expect(i("person-balance-p1")).toBeGreaterThan(-1);
    expect(i("person-status-p1")).toBe(i("person-balance-p1") + 1);
    expect(i("person-details-p1")).toBeGreaterThan(i("person-status-p1"));
  });
});

describe("AC-4 breakdown explain", () => {
  it("AC-4 text and position", () => {
    mount(memStore(withExpense()), "#/breakdown/p2/p1");
    expect(text("breakdown-explain")).toBe(
      "Plus is in Celine's favor, minus is in Elgine's favor. Together they make what Celine owes.",
    );
    expect(must("breakdown-total").nextElementSibling).toBe(must("breakdown-explain"));
  });
  it("AC-4 reversed direction (netting: net-negative URL renders as the actual debtor)", () => {
    mount(memStore(withExpense()), "#/breakdown/p1/p2");
    expect(text("breakdown-explain")).toBe(
      "Plus is in Celine's favor, minus is in Elgine's favor. Together they make what Celine owes.",
    );
  });
});

describe("AC-5 attributes", () => {
  it("AC-5 expense form equal mode", () => {
    mount(memStore(), "#/expense/new");
    expect(attr("field-amount", "inputmode")).toBe("decimal");
    expect(attr("field-amount", "autocomplete")).toBe("off");
    expect(attr("field-amount", "placeholder")).toBe("0.00");
    expect(attr("field-description", "placeholder")).toBe("What was it for?");
    expect(attr("field-receipt", "placeholder")).toBe("Paste a link to a photo or PDF");
    expect(attr("add-person-name", "placeholder")).toBe("New person");
  });
  it("AC-5 expense form exact shares", () => {
    mount(memStore(base(true)), "#/expense/new");
    select("field-split-type", "exact");
    for (const id of ["p1", "p2", "p3"]) {
      expect(attr("field-share-" + id, "inputmode")).toBe("decimal");
      expect(attr("field-share-" + id, "autocomplete")).toBe("off");
      expect(attr("field-share-" + id, "placeholder")).toBe("0.00");
    }
  });
  it("AC-5 payment form", () => {
    mount(memStore(), "#/payment/new");
    expect(attr("field-amount", "inputmode")).toBe("decimal");
    expect(attr("field-amount", "autocomplete")).toBe("off");
    expect(attr("field-amount", "placeholder")).toBe("0.00");
    expect(attr("field-note", "placeholder")).toBe("e.g. Venmo or cash");
  });
  it("AC-5 edit form carries the same attributes", () => {
    const L = base(true);
    L.addExpense(eq());
    mount(memStore(L), "#/expense/e1/edit");
    expect(attr("field-amount", "inputmode")).toBe("decimal");
    expect(attr("field-description", "placeholder")).toBe("What was it for?");
  });
});

describe("AC-6 split hint", () => {
  const EQ = "Tick everyone who shared it. It's split evenly.";
  const EX = "Enter each person's share.";
  it("AC-6 equal, exact, equal", () => {
    mount(memStore(), "#/expense/new");
    expect(text("split-hint")).toBe(EQ);
    select("field-split-type", "exact");
    expect(text("split-hint")).toBe(EX);
    select("field-split-type", "equal");
    expect(text("split-hint")).toBe(EQ);
  });
  it("AC-6 split-hint follows the split-type field", () => {
    mount(memStore(), "#/expense/new");
    const field = must("field-split-type").parentElement!;
    const hint = must("split-hint");
    expect(must("field-split-type").compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(field.contains(hint) || field.nextElementSibling === hint).toBe(true);
  });
  it("AC-6 edit of an exact expense shows the exact hint on first render", () => {
    const L = base(true);
    L.addExpense(eq({ split: { type: "exact", shares: { p1: 6000, p3: 3000 } } }));
    mount(memStore(L), "#/expense/e1/edit");
    expect(text("split-hint")).toBe(EX);
  });
});

describe("AC-7 equal preview", () => {
  it("AC-7 45.50 between Elgine and Celine", () => {
    mount(memStore(), "#/expense/new");
    type("field-amount", "45.50");
    expect(pv("p1")).toBe("$22.75");
    expect(pv("p2")).toBe("$22.75");
  });
  it("AC-7 90.01 with Bob: payer takes extra cent", () => {
    open3();
    tick("field-participant-p3", true);
    type("field-amount", "90.01");
    expect(pv("p1")).toBe("$30.01");
    expect(pv("p2")).toBe("$30.00");
    expect(pv("p3")).toBe("$30.00");
  });
  it("AC-7 paid by Bob (not in the split): first participants get the extra cent", () => {
    open3();
    select("field-paid-by", "p3");
    type("field-amount", "10.01");
    expect(pv("p1")).toBe("$5.01");
    expect(pv("p2")).toBe("$5.00");
    expect(pv("p3")).toBe("");
  });
  it("AC-7 preview element sits inside the participant row, after the name", () => {
    mount(memStore(), "#/expense/new");
    type("field-amount", "45.50");
    const cb = must("field-participant-p1");
    const row = cb.closest("label, li, div")!;
    expect(row.contains(must("share-preview-p1"))).toBe(true);
    expect(row.contains(must("share-preview-p2"))).toBe(false);
    expect(row.textContent).toContain("Elgine");
    expect(row.textContent!.lastIndexOf("$22.75")).toBeGreaterThan(row.textContent!.indexOf("Elgine"));
  });
  it("AC-7 exact mode has no share previews", () => {
    mount(memStore(), "#/expense/new");
    type("field-amount", "45.50");
    select("field-split-type", "exact");
    expect(q("share-preview-p1")).toBeNull();
    expect(q("share-preview-p2")).toBeNull();
  });
  it("AC-7 preview blank before any amount typed", () => {
    mount(memStore(), "#/expense/new");
    expect(pv("p1")).toBe("");
    expect(pv("p2")).toBe("");
  });
});

describe("AC-8 preview updates", () => {
  it("AC-8 only the payer checked gives all blanks", () => {
    open3();
    type("field-amount", "10.00");
    expect(pv("p1")).toBe("$5.00");
    tick("field-participant-p2", false);
    expect(pv("p1")).toBe("");
    expect(pv("p2")).toBe("");
    expect(pv("p3")).toBe("");
  });
  it("AC-8 re-checking restores previews", () => {
    mount(memStore(), "#/expense/new");
    type("field-amount", "10.00");
    tick("field-participant-p2", false);
    tick("field-participant-p2", true);
    expect(pv("p1")).toBe("$5.00");
    expect(pv("p2")).toBe("$5.00");
  });
  it("AC-8 changing paid-by to Celine moves the extra cent", () => {
    mount(memStore(), "#/expense/new");
    type("field-amount", "90.01");
    expect(pv("p1")).toBe("$45.01");
    expect(pv("p2")).toBe("$45.00");
    select("field-paid-by", "p2");
    expect(pv("p2")).toBe("$45.01");
    expect(pv("p1")).toBe("$45.00");
  });
  it("AC-8 unchecked people always blank", () => {
    open3();
    type("field-amount", "10.00");
    expect(pv("p3")).toBe("");
  });
  it.each([["abc"], ["12.345"], [""], ["0"], ["1000000.01"]])("AC-8 unparseable amount %j blanks everyone", (bad) => {
    mount(memStore(), "#/expense/new");
    type("field-amount", "45.50");
    expect(pv("p1")).toBe("$22.75");
    type("field-amount", bad);
    expect(pv("p1")).toBe("");
    expect(pv("p2")).toBe("");
  });
  it("AC-8 recovers after bad then good amount", () => {
    mount(memStore(), "#/expense/new");
    type("field-amount", "abc");
    type("field-amount", "20");
    expect(pv("p1")).toBe("$10.00");
  });
});

describe("AC-9 exact remaining", () => {
  function exact() {
    mount(memStore(), "#/expense/new");
    select("field-split-type", "exact");
  }
  it("AC-9 walk through all states", () => {
    exact();
    type("field-amount", "90");
    type("field-share-p1", "60");
    expect(rem()).toBe("$30.00 left to assign");
    expect(remState()).toBe("left");
    type("field-share-p2", "30");
    expect(rem()).toBe("Adds up");
    expect(remState()).toBe("ok");
    type("field-share-p2", "40");
    expect(rem()).toBe("$10.00 too much");
    expect(remState()).toBe("over");
    type("field-share-p2", "abc");
    expect(rem()).toBe("");
    expect(remState()).toBe("empty");
    type("field-share-p2", "30");
    expect(remState()).toBe("ok");
    type("field-amount", "");
    expect(rem()).toBe("");
    expect(remState()).toBe("empty");
  });
  it("AC-9 amount unparseable gives empty", () => {
    exact();
    type("field-share-p1", "60");
    type("field-amount", "12.345");
    expect(rem()).toBe("");
    expect(remState()).toBe("empty");
  });
  it("AC-9 blank shares only: full amount left", () => {
    exact();
    type("field-amount", "90");
    expect(rem()).toBe("$90.00 left to assign");
    expect(remState()).toBe("left");
  });
  it("AC-9 updates on amount input", () => {
    exact();
    type("field-share-p1", "60");
    type("field-share-p2", "30");
    type("field-amount", "90");
    expect(rem()).toBe("Adds up");
    type("field-amount", "100");
    expect(rem()).toBe("$10.00 left to assign");
  });
  it("AC-9 split-remaining follows the share inputs and is absent in equal mode", () => {
    exact();
    const rm = must("split-remaining");
    expect(must("field-share-p2").compareDocumentPosition(rm) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    select("field-split-type", "equal");
    expect(q("split-remaining")).toBeNull();
  });
  it("AC-9 whitespace-only share counts as blank", () => {
    exact();
    type("field-amount", "90");
    type("field-share-p1", "60");
    type("field-share-p2", "   ");
    expect(rem()).toBe("$30.00 left to assign");
  });
});

describe("AC-10 edit prefill", () => {
  it("AC-10 equal expense previews on first render", () => {
    const L = base(true);
    L.addExpense(eq());
    mount(memStore(L), "#/expense/e1/edit");
    expect(pv("p1")).toBe("$30.00");
    expect(pv("p2")).toBe("$30.00");
    expect(pv("p3")).toBe("$30.00");
  });
  it("AC-10 equal expense with a subset", () => {
    const L = base(true);
    L.addExpense(eq({ split: { type: "equal", participants: ["p1", "p3"] } }));
    mount(memStore(L), "#/expense/e1/edit");
    expect(pv("p1")).toBe("$45.00");
    expect(pv("p2")).toBe("");
    expect(pv("p3")).toBe("$45.00");
  });
  it("AC-10 exact expense reads Adds up on first render", () => {
    const L = base(true);
    L.addExpense(eq({ split: { type: "exact", shares: { p1: 6000, p3: 3000 } } }));
    mount(memStore(L), "#/expense/e1/edit");
    expect(rem()).toBe("Adds up");
    expect(remState()).toBe("ok");
  });
});

describe("AC-11 no interference", () => {
  it("AC-11 typing keeps the same node, focus and other values", () => {
    mount(memStore(), "#/expense/new");
    fillExpense({ description: "Dinner", receipt: "https://example.com/r" });
    set("field-date", "2024-03-01");
    const amount = must("field-amount") as HTMLInputElement;
    const desc = must("field-description") as HTMLInputElement;
    amount.focus();
    expect(document.activeElement).toBe(amount);
    for (const v of ["4", "45", "45.", "45.5", "45.50"]) {
      amount.value = v;
      amount.dispatchEvent(new Event("input", { bubbles: true }));
      expect(must("field-amount")).toBe(amount);
      expect(amount.isConnected).toBe(true);
      expect(document.activeElement).toBe(amount);
      expect(amount.value).toBe(v);
    }
    expect(must("field-description")).toBe(desc);
    expect(desc.value).toBe("Dinner");
    expect(val2("field-receipt")).toBe("https://example.com/r");
    expect(val2("field-date")).toBe("2024-03-01");
  });
  it("AC-11 changes keep values and elements (checkbox, paid-by)", () => {
    open3();
    type("field-amount", "30");
    const amount = must("field-amount");
    const desc = must("field-description") as HTMLInputElement;
    desc.value = "X";
    tick("field-participant-p3", true);
    select("field-paid-by", "p2");
    expect(must("field-amount")).toBe(amount);
    expect(must("field-description")).toBe(desc);
    expect(desc.value).toBe("X");
    expect(val2("field-amount")).toBe("30");
    expect(val2("field-paid-by")).toBe("p2");
  });
  it("AC-11 share typing keeps focus and node", () => {
    mount(memStore(), "#/expense/new");
    select("field-split-type", "exact");
    const sh = must("field-share-p1") as HTMLInputElement;
    sh.focus();
    sh.value = "6";
    sh.dispatchEvent(new Event("input", { bubbles: true }));
    expect(must("field-share-p1")).toBe(sh);
    expect(document.activeElement).toBe(sh);
    expect(sh.value).toBe("6");
  });
  it("AC-11 equal save stores exactly the expected expense", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    fillExpense({ description: "Dinner" });
    type("field-amount", "45.50");
    click("form-submit");
    expect(hash()).toBe("#/");
    const ex = stored(store).listExpenses();
    expect(ex).toHaveLength(1);
    expect(ex[0].description).toBe("Dinner");
    expect(ex[0].amountCents).toBe(4550);
    expect(ex[0].paidBy).toBe("p1");
    expect(ex[0].date).toBe("2024-03-15");
    expect(ex[0].receiptUrl).toBeNull();
    expect(ex[0].splitType).toBe("equal");
    expect(ex[0].shares).toEqual({ p1: 2275, p2: 2275 });
  });
  it("AC-11 exact save stores exactly the expected expense", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    select("field-split-type", "exact");
    select("field-paid-by", "p2");
    fillExpense({ description: "Concert" });
    type("field-amount", "90");
    type("field-share-p1", "60");
    type("field-share-p2", "30");
    click("form-submit");
    expect(hash()).toBe("#/");
    const ex = stored(store).listExpenses();
    expect(ex).toHaveLength(1);
    expect(ex[0].description).toBe("Concert");
    expect(ex[0].amountCents).toBe(9000);
    expect(ex[0].paidBy).toBe("p2");
    expect(ex[0].splitType).toBe("exact");
    expect(ex[0].shares).toEqual({ p1: 6000, p2: 3000 });
  });
  it("AC-11 payment save stores exactly the expected settlement", () => {
    const store = memStore(withExpense());
    mount(store, "#/payment/new");
    type("field-amount", "4.00");
    click("form-submit");
    expect(hash()).toBe("#/");
    const s = stored(store).listSettlements();
    expect(s).toHaveLength(1);
    expect(s[0].from).toBe("p2");
    expect(s[0].to).toBe("p1");
    expect(s[0].amountCents).toBe(400);
  });
});

describe("AC-12 payment hint", () => {
  function owing(): Ledger {
    const L = base();
    L.addExpense(eq({ amountCents: 6000, split: { type: "equal", participants: ["p1", "p2"] } }));
    return L;
  }
  it("AC-12 default direction and switching", () => {
    mount(memStore(owing()), "#/payment/new");
    expect(text("payment-hint")).toBe("Celine owes Elgine $30.00 right now.");
    select("field-from", "p1");
    select("field-to", "p2");
    expect(text("payment-hint")).toBe("Elgine doesn't owe Celine anything right now.");
    select("field-to", "p1");
    expect(text("payment-hint")).toBe("");
    select("field-from", "p2");
    expect(text("payment-hint")).toBe("Celine owes Elgine $30.00 right now.");
  });
  it("AC-12 hint directly follows the to field", () => {
    mount(memStore(owing()), "#/payment/new");
    const to = must("field-to");
    const hint = must("payment-hint");
    const wrap = to.parentElement!;
    expect(wrap.nextElementSibling === hint || to.nextElementSibling === hint).toBe(true);
  });
  it("AC-12 query prefill shows the owed line on first render", () => {
    mount(memStore(owing()), "#/payment/new?from=p2&to=p1&amount=3000");
    expect(text("payment-hint")).toBe("Celine owes Elgine $30.00 right now.");
  });
  it("AC-12 nothing owed on a fresh ledger", () => {
    mount(memStore(), "#/payment/new");
    expect(text("payment-hint")).toBe("Celine doesn't owe Elgine anything right now.");
  });
  it("AC-12 from = to on first render is empty", () => {
    mount(memStore(owing()), "#/payment/new?from=p1&to=p1");
    expect(text("payment-hint")).toBe("");
  });
  it("AC-12 hint reflects payments already made", () => {
    const L = owing();
    L.addSettlement({ from: "p2", to: "p1", amountCents: 1250, date: "2024-03-06" } as any);
    mount(memStore(L), "#/payment/new");
    expect(text("payment-hint")).toBe("Celine owes Elgine $17.50 right now.");
  });
});

describe("AC-13 sync mode", () => {
  it("AC-13 dashboard hint disappears and statuses change after a refresh", async () => {
    const api = new FakeApi();
    await boot(api, A(), "");
    expect(text("dashboard-hint")).toBe("Add your first expense to see who owes whom.");
    expect(text("person-status-p1")).toBe("all square");
    expect(attr("person-status-p1", "data-sign")).toBe("zero");
    fireVisibility("visible");
    api.resolveLoad(ok(2, cloneL(A1())));
    await settle();
    expect(q("dashboard-hint")).toBeNull();
    expect(text("person-status-p1")).toBe("is owed in total");
    expect(attr("person-status-p1", "data-sign")).toBe("positive");
    expect(text("person-status-p2")).toBe("owes in total");
    expect(attr("person-status-p2", "data-sign")).toBe("negative");
  });
  it("AC-13 expense form preview works after load", async () => {
    const api = new FakeApi();
    await boot(api, A1(), "#/expense/new");
    expect(text("split-hint")).toBe("Tick everyone who shared it. It's split evenly.");
    type("field-amount", "90.01");
    expect(pv("p1")).toBe("$45.01");
    expect(pv("p2")).toBe("$45.00");
    select("field-split-type", "exact");
    type("field-amount", "90.01");
    type("field-share-p1", "50");
    expect(rem()).toBe("$40.01 left to assign");
  });
  it("AC-13 payment hint and breakdown explain after load", async () => {
    const api = new FakeApi();
    await boot(api, A1(), "#/payment/new");
    expect(text("payment-hint")).toBe("Celine owes Elgine $22.75 right now.");
    select("field-from", "p1");
    select("field-to", "p2");
    expect(text("payment-hint")).toBe("Elgine doesn't owe Celine anything right now.");
    window.location.hash = "#/breakdown/p2/p1";
    window.dispatchEvent(new window.HashChangeEvent("hashchange"));
    expect(text("breakdown-explain")).toBe(
      "Plus is in Celine's favor, minus is in Elgine's favor. Together they make what Celine owes.",
    );
  });
});

describe("AC-14 validation unaffected", () => {
  it("AC-14 empty amount still errors, nothing saved", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    const before = state(store);
    fillExpense({ description: "Dinner", amount: "" });
    input("field-amount");
    click("form-submit");
    expect(text("form-error")).toBe("Enter an amount.");
    expect(hash()).toBe("#/expense/new");
    expectUnsaved(store, before);
    expect(stored(store).listExpenses()).toEqual([]);
  });
  it("AC-14 wrong exact shares still error, nothing saved", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    select("field-split-type", "exact");
    const before = state(store);
    fillExpense({ description: "Concert" });
    type("field-amount", "90");
    type("field-share-p1", "60");
    type("field-share-p2", "20");
    expect(rem()).toBe("$10.00 left to assign");
    click("form-submit");
    expect(text("form-error")).toBe("Split doesn't add up. Check the people and amounts.");
    expect(hash()).toBe("#/expense/new");
    expectUnsaved(store, before);
    expect(stored(store).listExpenses()).toEqual([]);
  });
  it("AC-14 over-assigned shares still error", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    select("field-split-type", "exact");
    const before = state(store);
    fillExpense({ description: "Concert" });
    type("field-amount", "90");
    type("field-share-p1", "60");
    type("field-share-p2", "40");
    expect(rem()).toBe("$10.00 too much");
    click("form-submit");
    expect(text("form-error")).toBe("Split doesn't add up. Check the people and amounts.");
    expectUnsaved(store, before);
  });
  it("AC-14 unparseable share still reports its parse error", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    select("field-split-type", "exact");
    const before = state(store);
    fillExpense({ description: "Concert" });
    type("field-amount", "90");
    type("field-share-p1", "abc");
    expect(rem()).toBe("");
    click("form-submit");
    expect(text("form-error")).toBe("Enter an amount like 12.50.");
    expectUnsaved(store, before);
  });
  it("AC-14 only payer checked still shows the split error", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    tick("field-participant-p2", false);
    const before = state(store);
    fillExpense({ description: "Dinner" });
    type("field-amount", "10");
    expect(pv("p1")).toBe("");
    click("form-submit");
    expect(text("form-error")).toBe("Split doesn't add up. Check the people and amounts.");
    expectUnsaved(store, before);
  });
  it("AC-14 payment form: empty amount still errors", () => {
    const store = memStore(withExpense());
    mount(store, "#/payment/new");
    const before = state(store);
    click("form-submit");
    expect(text("form-error")).toBe("Enter an amount.");
    expectUnsaved(store, before);
  });
});

describe("AC-15 script-like text stays text", () => {
  function bobLedger(): Ledger {
    const L = base();
    L.addPerson("<b>Bob</b>");
    L.addExpense(eq({ amountCents: 9000, split: { type: "equal", participants: ["p1", "p3"] } }));
    return L;
  }
  it("AC-15 payment-hint", () => {
    const { root } = mount(memStore(bobLedger()), "#/payment/new?from=p3&to=p1");
    expect(text("payment-hint")).toBe("<b>Bob</b> owes Elgine $45.00 right now.");
    expect(root.querySelector("b")).toBeNull();
  });
  it("AC-15 payment-hint in the other direction", () => {
    const { root } = mount(memStore(bobLedger()), "#/payment/new?from=p1&to=p3");
    expect(text("payment-hint")).toBe("Elgine doesn't owe <b>Bob</b> anything right now.");
    expect(root.querySelector("b")).toBeNull();
  });
  it("AC-15 breakdown-explain", () => {
    const { root } = mount(memStore(bobLedger()), "#/breakdown/p3/p1");
    expect(text("breakdown-explain")).toBe(
      "Plus is in <b>Bob</b>'s favor, minus is in Elgine's favor. Together they make what <b>Bob</b> owes.",
    );
    expect(root.querySelector("b")).toBeNull();
  });
  it("AC-15 the bad name as creditor", () => {
    const L = base();
    L.addPerson("<b>Bob</b>");
    L.addExpense(eq({ paidBy: "p3", amountCents: 9000, split: { type: "equal", participants: ["p1", "p3"] } }));
    const { root } = mount(memStore(L), "#/breakdown/p1/p3");
    expect(text("breakdown-explain")).toBe(
      "Plus is in Elgine's favor, minus is in <b>Bob</b>'s favor. Together they make what Elgine owes.",
    );
    expect(root.querySelector("b")).toBeNull();
  });
  it("AC-15 expense form with the bad name adds no elements", () => {
    const { root } = mount(memStore(bobLedger()), "#/expense/new");
    type("field-amount", "10");
    set("field-description", "<b>x</b>");
    input("field-description");
    expect(root.querySelector("b")).toBeNull();
  });
});

describe("AC-16 small amounts", () => {
  it("AC-16 0.02 among three shows blanks", () => {
    open3();
    tick("field-participant-p3", true);
    type("field-amount", "0.02");
    expect(pv("p1")).toBe("");
    expect(pv("p2")).toBe("");
    expect(pv("p3")).toBe("");
  });
  it("AC-16 0.03 among three shows 0.01 each", () => {
    open3();
    tick("field-participant-p3", true);
    type("field-amount", "0.03");
    expect(pv("p1")).toBe("$0.01");
    expect(pv("p2")).toBe("$0.01");
    expect(pv("p3")).toBe("$0.01");
  });
  it("AC-16 0.02 between two (exactly the boundary) shows 0.01 each; 0.01 blanks", () => {
    mount(memStore(), "#/expense/new");
    type("field-amount", "0.02");
    expect(pv("p1")).toBe("$0.01");
    expect(pv("p2")).toBe("$0.01");
    type("field-amount", "0.01");
    expect(pv("p1")).toBe("");
    expect(pv("p2")).toBe("");
  });
  it("AC-16 zero people checked is blank", () => {
    mount(memStore(), "#/expense/new");
    type("field-amount", "10");
    tick("field-participant-p1", false);
    tick("field-participant-p2", false);
    expect(pv("p1")).toBe("");
    expect(pv("p2")).toBe("");
  });
});

describe("AC-17 large amount", () => {
  it("AC-17 1000000.00 splits to $500,000.00 each", () => {
    mount(memStore(), "#/expense/new");
    type("field-amount", "1000000.00");
    expect(pv("p1")).toBe("$500,000.00");
    expect(pv("p2")).toBe("$500,000.00");
  });
});

describe("AC-18 partial exact shares", () => {
  it("AC-18 only one share filled, then cleared", () => {
    mount(memStore(base(true)), "#/expense/new");
    select("field-split-type", "exact");
    type("field-amount", "90");
    type("field-share-p3", "25");
    expect(rem()).toBe("$65.00 left to assign");
    expect(remState()).toBe("left");
    type("field-share-p3", "");
    expect(rem()).toBe("$90.00 left to assign");
    expect(remState()).toBe("left");
  });
  it("AC-18 three shares sum to the amount", () => {
    mount(memStore(base(true)), "#/expense/new");
    select("field-split-type", "exact");
    type("field-amount", "90");
    type("field-share-p1", "10");
    type("field-share-p2", "20");
    type("field-share-p3", "60");
    expect(rem()).toBe("Adds up");
    expect(remState()).toBe("ok");
  });
});
