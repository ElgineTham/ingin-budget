// @vitest-environment happy-dom
// @vitest-environment-options {"url": "http://localhost:3000/"}
import { describe, it, expect, afterEach } from "vitest";
import { Ledger } from "../src/ledger";
import {
  FakeApi,
  A1,
  cloneL,
  ok,
  settle,
  boot,
  cleanupSync,
  fireVisibility,
  memStore,
  mount,
  cleanup,
  seed15,
  base,
  eq,
  q,
  text,
  attr,
  click,
  go,
  rowText,
  must,
  fillExpense,
} from "./sync-helpers";

afterEach(cleanupSync);

/** seed15 (Elgine p1, Celine p2, Bob p3) plus a Bob-paid expense and two settlements. */
function rich(): Ledger {
  // Same data (ids, dates, amounts) as before netting. With netting the settlements must be recorded
  // while the payer still owes on net, so they are created right after e1 and before the Concert (e2).
  const L = base(true);
  L.addExpense(eq()); // e1, as in seed15
  L.addSettlement({ from: "p3", to: "p1", amountCents: 500, date: "2024-03-08" } as any); // s1
  L.addSettlement({ from: "p2", to: "p1", amountCents: 1000, date: "2024-03-09" } as any); // s2
  L.addExpense({
    description: "Concert",
    amountCents: 12000,
    paidBy: "p2",
    date: "2024-03-06",
    split: { type: "exact", shares: { p1: 7000, p2: 5000 } },
  } as any); // e2, as in seed15
  L.addExpense({
    description: "Bob lunch",
    amountCents: 2000,
    paidBy: "p3",
    date: "2024-03-07",
    split: { type: "equal", participants: ["p1", "p3"] },
  } as any); // e3
  return L;
}

/** Bob p1, Elgine p2, Celine p3. */
function shifted(): Ledger {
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
  } as any);
  return L;
}

function expectCards(elgine: string, celine: string) {
  expect(attr("person-card-" + elgine, "data-person")).toBe("elgine");
  expect(attr("person-card-" + elgine, "data-initial")).toBe("E");
  expect(attr("person-card-" + celine, "data-person")).toBe("celine");
  expect(attr("person-card-" + celine, "data-initial")).toBe("C");
}

function expectRichRows() {
  // netted: Celine appears only once for Elgine (under pay)
  expect(attr("request-row-p1-p3", "data-person")).toBe("other");
  expect(attr("pay-row-p1-p2", "data-person")).toBe("celine");
  expect(q("request-row-p1-p2")).toBeNull();
}

function expandBoth() {
  for (const id of ["p1", "p2"]) {
    if (!q("person-details-" + id)) click("person-toggle-" + id);
  }
}

describe("AC-1 seeded cards", () => {
  it("AC-1 seeded p1 is elgine/E and p2 is celine/C", () => {
    mount(memStore(), "");
    expectCards("p1", "p2");
  });
  it("AC-1 attributes do not alter card text", () => {
    mount(memStore(), "");
    expect(text("person-toggle-p1")).toBe("Elgine");
    expect(text("person-toggle-p2")).toBe("Celine");
    expect(text("person-balance-p1")).toBe("$0.00");
    expect(text("person-balance-p2")).toBe("$0.00");
  });
});

describe("AC-2 matched by name, not id", () => {
  it("AC-2 Bob p1, Elgine p2, Celine p3", () => {
    mount(memStore(shifted()), "");
    expect(q("person-card-p1")).toBeNull();
    expectCards("p2", "p3");
  });
  it("AC-2 matching is case-insensitive (lowercase names)", () => {
    const L = new Ledger();
    L.addPerson("elgine");
    L.addPerson("celine");
    mount(memStore(L), "");
    expectCards("p1", "p2");
  });
  it("AC-2 shifted ledger rows follow names", () => {
    mount(memStore(shifted()), "");
    click("person-toggle-p2");
    expect(attr("request-row-p2-p3", "data-person")).toBe("celine");
    click("person-toggle-p3");
    expect(attr("pay-row-p3-p2", "data-person")).toBe("elgine");
  });
});

describe("AC-3 pay/request rows", () => {
  it("AC-3 Elgine expanded then Celine expanded", () => {
    mount(memStore(seed15()), "");
    click("person-toggle-p1");
    expectRichRows();
    click("person-toggle-p2");
    expect(attr("request-row-p2-p1", "data-person")).toBe("elgine"); // netted: Elgine owes Celine
    expect(q("pay-row-p2-p1")).toBeNull();
  });
  it("AC-3 texts of rows unchanged", () => {
    mount(memStore(seed15()), "");
    click("person-toggle-p1");
    expect(rowText("pay-row-p1-p2", "row-name")).toBe("Celine");
    expect(rowText("pay-row-p1-p2", "row-amount")).toBe("$40.00"); // netted 70 - 30
    expect(q("request-row-p1-p2")).toBeNull();
    expect(rowText("request-row-p1-p3", "row-name")).toBe("Bob");
    expect(rowText("request-row-p1-p3", "row-amount")).toBe("$30.00");
    expect(attr("pay-row-p1-p2", "href")).toBe("#/breakdown/p1/p2?as=p1");
    expect(attr("request-row-p1-p3", "href")).toBe("#/breakdown/p3/p1?as=p1");
  });
});

describe("AC-4 breakdown creditor", () => {
  // rich(): netted Elgine owes Celine 50.00, Bob owes Elgine 15.00. A net-negative URL renders swapped.
  it("AC-4 creditor Elgine (Bob owes Elgine)", () => {
    mount(memStore(rich()), "#/breakdown/p3/p1");
    expect(attr("breakdown-total", "data-creditor")).toBe("elgine");
  });
  it("AC-4 creditor Celine", () => {
    mount(memStore(rich()), "#/breakdown/p1/p2");
    expect(attr("breakdown-total", "data-creditor")).toBe("celine");
  });
  it("AC-4 reversed URL renders the actual creditor (netting)", () => {
    mount(memStore(rich()), "#/breakdown/p2/p1");
    expect(attr("breakdown-total", "data-creditor")).toBe("celine");
  });
  it("AC-4 creditor Bob is other", () => {
    const L = base(true);
    L.addExpense(eq({ paidBy: "p3", split: { type: "equal", participants: ["p1", "p3"] } }));
    mount(memStore(L), "#/breakdown/p1/p3");
    expect(attr("breakdown-total", "data-creditor")).toBe("other");
  });
  it("AC-4 creditor attribute follows name with shifted ids", () => {
    mount(memStore(shifted()), "#/breakdown/p3/p2");
    expect(attr("breakdown-total", "data-creditor")).toBe("elgine");
    go("#/breakdown/p2/p3"); // net negative: renders as p3/p2, so the creditor is still Elgine
    expect(attr("breakdown-total", "data-creditor")).toBe("elgine");
    go("#/breakdown/p2/p1");
    expect(attr("breakdown-total", "data-creditor")).toBe("other");
  });
  it("AC-4 text of total unchanged", () => {
    mount(memStore(seed15()), "#/breakdown/p1/p2");
    expect(text("breakdown-total")).toBe("$40.00"); // netted 70 - 30
    expect(text("breakdown-title")).toBe("Elgine owes Celine");
  });
});

describe("AC-5 history rows", () => {
  it("AC-5 expense payers and settlement senders", () => {
    mount(memStore(rich()), "#/history");
    expect(attr("history-row-e1", "data-person")).toBe("elgine");
    expect(attr("history-row-e2", "data-person")).toBe("celine");
    expect(attr("history-row-e3", "data-person")).toBe("other");
    expect(attr("history-row-s1", "data-person")).toBe("other"); // Bob -> Elgine
    expect(attr("history-row-s2", "data-person")).toBe("celine"); // Celine -> Elgine
  });
  it("AC-5 settlement sent by Elgine", () => {
    const L = base(true);
    L.addExpense({
      description: "Loan",
      amountCents: 5000,
      paidBy: "p2",
      date: "2024-03-01",
      split: { type: "exact", shares: { p1: 5000 } },
    } as any);
    L.addSettlement({ from: "p1", to: "p2", amountCents: 1000, date: "2024-03-02" } as any);
    mount(memStore(L), "#/history");
    expect(attr("history-row-e1", "data-person")).toBe("celine");
    expect(attr("history-row-s1", "data-person")).toBe("elgine");
  });
  it("AC-5 texts unchanged", () => {
    mount(memStore(rich()), "#/history");
    expect(rowText("history-row-s1", "row-label")).toBe("Payment: Bob → Elgine");
    expect(rowText("history-row-s1", "row-amount")).toBe("$5.00");
    expect(rowText("history-row-e2", "row-label")).toBe("Concert");
    expect(rowText("history-row-e2", "row-amount")).toBe("$120.00");
  });
  it("AC-5 history person follows names with shifted ids", () => {
    mount(memStore(shifted()), "#/history");
    expect(attr("history-row-e1", "data-person")).toBe("elgine");
  });
});

describe("AC-6 data-sign and re-render", () => {
  it("AC-6 negative, positive and zero", () => {
    mount(memStore(seed15()), "");
    expect(text("person-balance-p1")).toBe("-$10.00");
    expect(attr("person-balance-p1", "data-sign")).toBe("negative");
    expect(text("person-balance-p2")).toBe("+$40.00");
    expect(attr("person-balance-p2", "data-sign")).toBe("positive");
    cleanup();
    mount(memStore(), "");
    expect(text("person-balance-p1")).toBe("$0.00");
    expect(attr("person-balance-p1", "data-sign")).toBe("zero");
    expect(attr("person-balance-p2", "data-sign")).toBe("zero");
  });
  it("AC-6 attributes survive a duplicate hashchange on the dashboard", () => {
    mount(memStore(rich()), "");
    expandBoth();
    go("#/");
    expandBoth();
    expectCards("p1", "p2");
    expectRichRows();
    expect(attr("request-row-p2-p1", "data-person")).toBe("elgine"); // netted: Elgine owes Celine
    expect(attr("person-balance-p1", "data-sign")).toBe("negative");
    expect(attr("person-balance-p2", "data-sign")).toBe("positive");
  });
  it("AC-6 attributes survive a duplicate hashchange on breakdown and history", () => {
    mount(memStore(rich()), "#/breakdown/p3/p1");
    go("#/breakdown/p3/p1");
    expect(attr("breakdown-total", "data-creditor")).toBe("elgine");
    go("#/history");
    go("#/history");
    expect(attr("history-row-e2", "data-person")).toBe("celine");
    expect(attr("history-row-s1", "data-person")).toBe("other");
  });
  it("AC-6 sync mode: attributes present after boot and after a load refresh", async () => {
    const api = new FakeApi();
    await boot(api, A1(), "");
    expectCards("p1", "p2");
    expect(attr("person-balance-p1", "data-sign")).toBe("positive");
    click("person-toggle-p1");
    expect(attr("request-row-p1-p2", "data-person")).toBe("celine");
    expect(q("request-row-p1-p3")).toBeNull();

    fireVisibility("visible");
    api.resolveLoad(ok(2, cloneL(rich())));
    await settle();
    expectCards("p1", "p2");
    expect(attr("person-balance-p1", "data-sign")).toBe("negative");
    expect(attr("person-balance-p2", "data-sign")).toBe("positive");
    expect(q("person-details-p1")).not.toBeNull();
    expectRichRows();
  });
  it("AC-6 sync mode: history and breakdown attributes after a load refresh", async () => {
    const api = new FakeApi();
    await boot(api, A1(), "#/history");
    expect(attr("history-row-e1", "data-person")).toBe("elgine");
    fireVisibility("visible");
    api.resolveLoad(ok(2, cloneL(rich())));
    await settle();
    expect(attr("history-row-e2", "data-person")).toBe("celine");
    expect(attr("history-row-e3", "data-person")).toBe("other");
    expect(attr("history-row-s1", "data-person")).toBe("other");
    go("#/breakdown/p3/p1");
    expect(attr("breakdown-total", "data-creditor")).toBe("elgine");
  });
  it("AC-6 sync mode: shifted ledger by name after refresh", async () => {
    const api = new FakeApi();
    await boot(api, A1(), "");
    fireVisibility("visible");
    api.resolveLoad(ok(2, shifted()));
    await settle();
    expect(q("person-card-p1")).toBeNull();
    expectCards("p2", "p3");
  });
});

describe("AC-7 initials and text", () => {
  it("AC-7 lowercase name gets uppercased initial, text unchanged", () => {
    const L = new Ledger();
    L.addPerson("elgine");
    L.addPerson("celine");
    mount(memStore(L), "");
    expect(attr("person-card-p1", "data-initial")).toBe("E");
    expect(attr("person-card-p2", "data-initial")).toBe("C");
    expect(text("person-toggle-p1")).toBe("elgine");
    expect(text("person-toggle-p2")).toBe("celine");
  });
  it("AC-7 name élodie: no card, rows are other with exact name", () => {
    const L = new Ledger();
    L.addPerson("Elgine");
    L.addPerson("Celine");
    L.addPerson("élodie");
    L.addExpense(eq({ paidBy: "p3", split: { type: "equal", participants: ["p1", "p3"] } }));
    mount(memStore(L), "");
    expect(q("person-card-p3")).toBeNull();
    click("person-toggle-p1");
    expect(rowText("pay-row-p1-p3", "row-name")).toBe("élodie");
    expect(attr("pay-row-p1-p3", "data-person")).toBe("other");
  });
  it("AC-7 attributes never change checked element text", () => {
    mount(memStore(seed15()), "");
    expect(text("person-toggle-p1")).toBe("Elgine");
    expect(text("person-toggle-p2")).toBe("Celine");
    expect(text("person-balance-p1")).toBe("-$10.00");
    expect(text("person-balance-p2")).toBe("+$40.00");
    click("person-toggle-p1");
    expect(rowText("request-row-p1-p3", "row-name")).toBe("Bob");
  });
});

/** Lowercase members: elgine p1, celine p2, Bob p3, with rich-like activity. */
function lowerRich(): Ledger {
  const L = new Ledger();
  L.addPerson("elgine");
  L.addPerson("celine");
  L.addPerson("Bob");
  L.addExpense(eq()); // e1 paid by p1, equal over p1,p2,p3
  // netting: settlements first (same ids/dates as before), while p2 and p3 still owe Elgine on net
  L.addSettlement({ from: "p3", to: "p1", amountCents: 500, date: "2024-03-08" } as any);
  L.addSettlement({ from: "p2", to: "p1", amountCents: 1000, date: "2024-03-09" } as any);
  L.addExpense({
    description: "Concert",
    amountCents: 12000,
    paidBy: "p2",
    date: "2024-03-06",
    split: { type: "exact", shares: { p1: 7000, p2: 5000 } },
  } as any);
  L.addExpense({
    description: "Bob lunch",
    amountCents: 2000,
    paidBy: "p3",
    date: "2024-03-07",
    split: { type: "equal", participants: ["p1", "p3"] },
  } as any);
  return L;
}

function bigLedger(cents: number): Ledger {
  const L = base();
  L.addExpense({
    description: "Big",
    amountCents: cents,
    paidBy: "p2",
    date: "2024-03-01",
    split: { type: "exact", shares: { p1: cents } },
  } as any);
  return L;
}

describe("AC-17 data-len", () => {
  it("AC-17 zero balance is length 5", () => {
    mount(memStore(), "");
    expect(text("person-balance-p1")).toBe("$0.00");
    expect(attr("person-balance-p1", "data-len")).toBe("5");
    expect(text("person-balance-p2")).toBe("$0.00");
    expect(attr("person-balance-p2", "data-len")).toBe("5");
  });
  it("AC-17 +$250.00 / -$250.00 are length 8", () => {
    const L = base();
    L.addExpense({
      description: "Big",
      amountCents: 50000,
      paidBy: "p2",
      date: "2024-03-01",
      split: { type: "equal", participants: ["p1", "p2"] },
    } as any);
    mount(memStore(L), "");
    expect(text("person-balance-p2")).toBe("+$250.00");
    expect(attr("person-balance-p2", "data-len")).toBe("8");
    expect(text("person-balance-p1")).toBe("-$250.00");
    expect(attr("person-balance-p1", "data-len")).toBe("8");
  });
  it("AC-17 -$1,000,000.00 is length 14", () => {
    mount(memStore(bigLedger(100000000)), "");
    expect(text("person-balance-p1")).toBe("-$1,000,000.00");
    expect(attr("person-balance-p1", "data-len")).toBe("14");
    expect(text("person-balance-p2")).toBe("+$1,000,000.00");
    expect(attr("person-balance-p2", "data-len")).toBe("14");
  });
  it("AC-17 seeded 7-char balance is length 7", () => {
    mount(memStore(seed15()), "");
    expect(text("person-balance-p1")).toBe("-$10.00");
    expect(attr("person-balance-p1", "data-len")).toBe("7");
  });
  it("AC-17 updates after the balance changes (sync refresh)", async () => {
    const sync = new FakeApi();
    await boot(sync, base(), "");
    expect(text("person-balance-p1")).toBe("$0.00");
    expect(attr("person-balance-p1", "data-len")).toBe("5");
    fireVisibility("visible");
    sync.resolveLoad(ok(2, bigLedger(100000000)));
    await settle();
    expect(text("person-balance-p1")).toBe("-$1,000,000.00");
    expect(attr("person-balance-p1", "data-len")).toBe("14");
    expect(text("person-balance-p2")).toBe("+$1,000,000.00");
    expect(attr("person-balance-p2", "data-len")).toBe("14");
    fireVisibility("visible");
    sync.resolveLoad(ok(3, bigLedger(50000)));
    await settle();
    expect(text("person-balance-p1")).toBe("-$500.00");
    expect(attr("person-balance-p1", "data-len")).toBe("8");
  });
  it("AC-17 updates after adding an expense in local mode", () => {
    mount(memStore(), "#/expense/new");
    fillExpense({ description: "Small", amount: "10" });
    click("form-submit");
    expect(text("person-balance-p1")).toBe("+$5.00");
    expect(attr("person-balance-p1", "data-len")).toBe("6");
    go("#/expense/new");
    fillExpense({ description: "Large", amount: "900" });
    click("form-submit");
    expect(text("person-balance-p1")).toBe("+$455.00");
    expect(attr("person-balance-p1", "data-len")).toBe("8");
  });
});

describe("AC-18 data-enter", () => {
  const enter = (id: string) => must("person-details-" + id).hasAttribute("data-enter");

  it("AC-18 expanding p1 gives data-enter", () => {
    mount(memStore(seed15()), "");
    expect(q("person-details-p1")).toBeNull();
    click("person-toggle-p1");
    expect(enter("p1")).toBe(true);
    expect(attr("person-details-p1", "data-enter")).toBe("");
  });
  it("AC-18 duplicate hashchange removes data-enter", () => {
    mount(memStore(seed15()), "");
    click("person-toggle-p1");
    expect(enter("p1")).toBe(true);
    go("#/");
    expect(q("person-details-p1")).not.toBeNull();
    expect(enter("p1")).toBe(false);
  });
  it("AC-18 expanding p2 removes it from p1 and gives it to p2", () => {
    mount(memStore(seed15()), "");
    click("person-toggle-p1");
    click("person-toggle-p2");
    expect(q("person-details-p1")).not.toBeNull();
    expect(enter("p1")).toBe(false);
    expect(enter("p2")).toBe(true);
  });
  it("AC-18 sync refresh keeps card expanded without data-enter", async () => {
    const sync = new FakeApi();
    await boot(sync, A1(), "");
    click("person-toggle-p1");
    expect(enter("p1")).toBe(true);
    fireVisibility("visible");
    sync.resolveLoad(ok(2, cloneL(rich())));
    await settle();
    expect(q("person-details-p1")).not.toBeNull();
    expect(enter("p1")).toBe(false);
  });
  it("AC-18 collapse then re-expand gives data-enter again", () => {
    mount(memStore(seed15()), "");
    click("person-toggle-p1");
    expect(enter("p1")).toBe(true);
    click("person-toggle-p1");
    expect(q("person-details-p1")).toBeNull();
    click("person-toggle-p1");
    expect(enter("p1")).toBe(true);
  });
  it("AC-18 re-expand after an intermediate re-render still enters", () => {
    mount(memStore(seed15()), "");
    click("person-toggle-p1");
    go("#/");
    expect(enter("p1")).toBe(false);
    click("person-toggle-p1");
    click("person-toggle-p1");
    expect(enter("p1")).toBe(true);
  });
});

describe("review gaps: lowercase names and shifted refresh", () => {
  it("lowercase members: pay/request rows, breakdown total, history rows", () => {
    mount(memStore(lowerRich()), "");
    click("person-toggle-p1");
    expect(attr("request-row-p1-p3", "data-person")).toBe("other");
    expect(attr("pay-row-p1-p2", "data-person")).toBe("celine");
    expect(q("request-row-p1-p2")).toBeNull();
    click("person-toggle-p2");
    expect(attr("request-row-p2-p1", "data-person")).toBe("elgine");
    go("#/breakdown/p2/p1"); // net negative: renders as p1/p2, creditor Celine
    expect(attr("breakdown-total", "data-creditor")).toBe("celine");
    go("#/breakdown/p1/p2");
    expect(attr("breakdown-total", "data-creditor")).toBe("celine");
    go("#/breakdown/p3/p1");
    expect(attr("breakdown-total", "data-creditor")).toBe("elgine");
    go("#/history");
    expect(attr("history-row-e1", "data-person")).toBe("elgine");
    expect(attr("history-row-e2", "data-person")).toBe("celine");
    expect(attr("history-row-e3", "data-person")).toBe("other");
    expect(attr("history-row-s1", "data-person")).toBe("other");
    expect(attr("history-row-s2", "data-person")).toBe("celine");
  });
  it("sync refresh to a shifted ledger: row and history data-person follow names", async () => {
    const sync = new FakeApi();
    await boot(sync, A1(), "");
    click("person-toggle-p1");
    fireVisibility("visible");
    sync.resolveLoad(ok(2, shifted()));
    await settle();
    expectCards("p2", "p3");
    click("person-toggle-p2");
    expect(attr("request-row-p2-p3", "data-person")).toBe("celine");
    click("person-toggle-p3");
    expect(attr("pay-row-p3-p2", "data-person")).toBe("elgine");
    go("#/breakdown/p3/p2");
    expect(attr("breakdown-total", "data-creditor")).toBe("elgine");
    go("#/history");
    expect(attr("history-row-e1", "data-person")).toBe("elgine");
  });
});
