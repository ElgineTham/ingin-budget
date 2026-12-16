// @vitest-environment happy-dom
// @vitest-environment-options {"url": "http://localhost:3000/"}
// specs/history-order-and-pov.md, Part 3 (AC-6 .. AC-18): breakdown route, links and point of view.
import { describe, it, expect, afterEach } from "vitest";
import { Ledger } from "../src/ledger";
import { parseRoute } from "../src/ui/routes";
import { memStore, base, mount, cleanup, q, must, text, attr, ids, inRow, rowText, click, go, hash } from "./ui-helpers";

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

/** Setup: e1 6000 paid by p1, e2 2000 paid by p2, equal [p1,p2]. Celine owes Elgine 20.00. */
function setup(withBob = false): Ledger {
  const L = base(withBob);
  L.addExpense(e({ description: "Groceries", amountCents: 6000, paidBy: "p1" }));
  L.addExpense(e({ description: "Pizza", amountCents: 2000, paidBy: "p2" }));
  return L;
}

const ELG = "Plus is in Elgine's favor, minus is in Celine's favor. Together they make what Elgine is owed.";
const CEL = "Plus is in Celine's favor, minus is in Elgine's favor. Together they make what Celine owes.";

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

/** Fresh mount at hash h, returns everything visible. */
function shot(L: () => Ledger, h: string) {
  cleanup();
  mount(memStore(L()), h);
  return screen();
}

const route = (debtorId: string, creditorId: string, viewerId: string | null) => ({
  name: "breakdown",
  debtorId,
  creditorId,
  viewerId,
});

describe("routes", () => {
  it("AC-6: parseRoute with and without as", () => {
    expect(parseRoute("#/breakdown/p2/p1?as=p1")).toEqual(route("p2", "p1", "p1"));
    expect(parseRoute("#/breakdown/p2/p1")).toEqual(route("p2", "p1", null));
    expect(parseRoute("#/breakdown/p2/p1?")).toEqual(route("p2", "p1", null));
    expect(parseRoute("#/breakdown/p2/p1?x=1&as=p2")).toEqual(route("p2", "p1", "p2"));
    expect(parseRoute("#/breakdown/p2/p1?as=")).toEqual(route("p2", "p1", null));
  });

  it("AC-6: the first as pair with a non-empty value wins; other keys are ignored", () => {
    const v = (h: string) => (parseRoute(h) as any).viewerId;
    expect(v("#/breakdown/p2/p1?as=&as=p2")).toBe("p2");
    expect(v("#/breakdown/p2/p1?as=p1&as=p2")).toBe("p1");
    expect(v("#/breakdown/p2/p1?x=1&y=2")).toBeNull();
    expect(v("#/breakdown/p2/p1?bs=p1")).toBeNull();
    expect(v("#/breakdown/p2/p1?as=p1&x=1")).toBe("p1");
  });

  it("AC-18: as is URI-decoded", () => {
    expect(parseRoute("#/breakdown/p2/p1?as=p%31")).toEqual(route("p2", "p1", "p1"));
  });

  it("AC-16: invalid breakdown shapes and other routes with a query stay not-found", () => {
    for (const h of [
      "#/breakdown/p1?as=p1",
      "#/breakdown?as=p1",
      "#/history?as=p1",
      "#/backup?as=p1",
      "#/expense/new?as=p1",
      "#/?as=p1",
    ]) {
      expect(parseRoute(h), h).toEqual({ name: "not-found" });
    }
  });
});

describe("dashboard links", () => {
  it("AC-7: request and pay row hrefs carry ?as=<card owner>", () => {
    mount(memStore(setup()), "");
    click("person-toggle-p1");
    expect(attr("request-row-p1-p2", "href")).toBe("#/breakdown/p2/p1?as=p1");
    click("person-toggle-p2");
    expect(attr("pay-row-p2-p1", "href")).toBe("#/breakdown/p2/p1?as=p2");
    expect(rowText("pay-row-p2-p1", "row-amount")).toBe("$20.00");
  });

  it("AC-7: a pay row on the debtor's card goes debtor/creditor?as=debtor", () => {
    const L = base();
    L.addExpense(e({ amountCents: 4000, paidBy: "p2" }));
    mount(memStore(L), "");
    click("person-toggle-p1");
    expect(attr("pay-row-p1-p2", "href")).toBe("#/breakdown/p1/p2?as=p1");
    click("person-toggle-p2");
    expect(attr("request-row-p2-p1", "href")).toBe("#/breakdown/p1/p2?as=p2");
  });

  it("AC-17: third-party pair, Bob owes Elgine, links to p3/p1?as=p1 and shows Elgine's view", () => {
    const L = base(true);
    const EQ13 = { type: "equal", participants: ["p1", "p3"] };
    L.addExpense(e({ description: "Lunch", amountCents: 6000, paidBy: "p1", split: EQ13 }));
    L.addExpense(e({ description: "Snack", amountCents: 2000, paidBy: "p3", split: EQ13 }));
    mount(memStore(L), "");
    click("person-toggle-p1");
    const href = attr("request-row-p1-p3", "href")!;
    expect(href).toBe("#/breakdown/p3/p1?as=p1");
    go(href);
    expect(text("breakdown-title")).toBe("Bob owes Elgine");
    expect(text("breakdown-total")).toBe("$20.00");
    expect(text("breakdown-explain")).toBe(
      "Plus is in Elgine's favor, minus is in Bob's favor. Together they make what Elgine is owed.",
    );
    expect(rowText("breakdown-item-e1", "item-amount")).toBe("+$30.00");
    expect(rowText("breakdown-item-e2", "item-amount")).toBe("-$10.00");
  });
});

describe("point of view", () => {
  it("AC-8: Elgine's point of view", () => {
    mount(memStore(setup()), "#/breakdown/p2/p1?as=p1");
    expect(text("breakdown-title")).toBe("Celine owes Elgine");
    expect(text("breakdown-total")).toBe("$20.00");
    expect(text("breakdown-explain")).toBe(ELG);
    expect(ids("breakdown-item-")).toEqual(["breakdown-item-e1", "breakdown-item-e2"]);
    expect(rowText("breakdown-item-e1", "item-amount")).toBe("+$30.00");
    expect(rowText("breakdown-item-e1", "item-detail")).toBe("Share of $60.00, paid by Elgine");
    expect(rowText("breakdown-item-e2", "item-amount")).toBe("-$10.00");
    expect(rowText("breakdown-item-e2", "item-detail")).toBe("Share of $20.00, paid by Celine");
  });

  it("AC-8: data-effect, pay link and settled/empty elements are unchanged by the viewer", () => {
    mount(memStore(setup()), "#/breakdown/p2/p1?as=p1");
    expect(attr("breakdown-item-e1", "data-effect")).toBe("plus");
    expect(attr("breakdown-item-e2", "data-effect")).toBe("minus");
    expect(attr("breakdown-pay-link", "href")).toBe("#/payment/new?from=p2&to=p1&amount=2000");
    expect(q("breakdown-settled")).toBeNull();
    expect(q("breakdown-empty")).toBeNull();
    expect(must("breakdown-total").nextElementSibling).toBe(must("breakdown-explain"));
  });

  it("AC-9: Celine's point of view", () => {
    mount(memStore(setup()), "#/breakdown/p2/p1?as=p2");
    expect(text("breakdown-title")).toBe("Celine owes Elgine");
    expect(text("breakdown-total")).toBe("$20.00");
    expect(text("breakdown-explain")).toBe(CEL);
    expect(rowText("breakdown-item-e1", "item-amount")).toBe("-$30.00");
    expect(rowText("breakdown-item-e2", "item-amount")).toBe("+$10.00");
    expect(attr("breakdown-item-e1", "data-effect")).toBe("plus");
    expect(attr("breakdown-item-e2", "data-effect")).toBe("minus");
    expect(attr("breakdown-pay-link", "href")).toBe("#/payment/new?from=p2&to=p1&amount=2000");
  });

  it("AC-10: no as renders exactly like AC-9", () => {
    const none = shot(setup, "#/breakdown/p2/p1");
    expect(none).toEqual(shot(setup, "#/breakdown/p2/p1?as=p2"));
    expect(none.explain).toBe(CEL);
    expect(none.items.map((i) => i.amount)).toEqual(["-$30.00", "+$10.00"]);
  });

  it("AC-10: a bare ? and an empty as also use the displayed debtor's view", () => {
    const none = shot(setup, "#/breakdown/p2/p1");
    expect(shot(setup, "#/breakdown/p2/p1?")).toEqual(none);
    expect(shot(setup, "#/breakdown/p2/p1?as=")).toEqual(none);
    expect(shot(setup, "#/breakdown/p2/p1?x=1")).toEqual(none);
  });

  it("AC-11: the reversed URL renders like the right one, for each viewer, and keeps its hash", () => {
    const elg = shot(setup, "#/breakdown/p2/p1?as=p1");
    expect(shot(setup, "#/breakdown/p1/p2?as=p1")).toEqual(elg);
    expect(hash()).toBe("#/breakdown/p1/p2?as=p1");
    const cel = shot(setup, "#/breakdown/p2/p1?as=p2");
    expect(shot(setup, "#/breakdown/p1/p2?as=p2")).toEqual(cel);
    expect(hash()).toBe("#/breakdown/p1/p2?as=p2");
    expect(elg.title).toBe("Celine owes Elgine");
    expect(elg.explain).toBe(ELG);
    expect(cel.explain).toBe(CEL);
    expect(elg.payLink).toBe("#/payment/new?from=p2&to=p1&amount=2000");
  });

  it("AC-11: navigating (not just mounting) to the reversed URL does not rewrite the hash", () => {
    mount(memStore(setup()), "");
    go("#/breakdown/p1/p2?as=p1");
    expect(hash()).toBe("#/breakdown/p1/p2?as=p1");
    expect(text("breakdown-explain")).toBe(ELG);
    go("#/breakdown/p1/p2?as=p2");
    expect(hash()).toBe("#/breakdown/p1/p2?as=p2");
    expect(text("breakdown-explain")).toBe(CEL);
  });

  it("AC-12: a payment from Celine, 500, from each point of view", () => {
    const L = () => {
      const x = setup();
      x.addSettlement({ from: "p2", to: "p1", amountCents: 500, date: "2024-03-02" });
      return x;
    };
    const elg = shot(L, "#/breakdown/p2/p1?as=p1");
    expect(elg.total).toBe("$15.00");
    expect(elg.items.find((i) => i.id === "breakdown-item-s1")).toMatchObject({
      label: "Payment from Celine",
      amount: "-$5.00",
      effect: "minus",
    });
    expect(elg.explain).toBe(ELG);
    const cel = shot(L, "#/breakdown/p2/p1?as=p2");
    expect(cel.total).toBe("$15.00");
    expect(cel.items.find((i) => i.id === "breakdown-item-s1")).toMatchObject({
      label: "Payment from Celine",
      amount: "+$5.00",
      effect: "minus",
    });
    expect(cel.payLink).toBe("#/payment/new?from=p2&to=p1&amount=1500");
  });

  it("AC-12: creditor-to-debtor payment (swapped net) on #/breakdown/p1/p2, label Payment from Elgine", () => {
    const L = () => {
      const x = base();
      x.addExpense(e({ description: "Groceries", amountCents: 6000, paidBy: "p1" }));
      x.addSettlement({ from: "p2", to: "p1", amountCents: 3000, date: D });
      x.addExpense(e({ description: "Pizza", amountCents: 2000, paidBy: "p2" }));
      x.addSettlement({ from: "p1", to: "p2", amountCents: 300, date: D });
      return x;
    };
    const elg = shot(L, "#/breakdown/p1/p2?as=p1");
    const cel = shot(L, "#/breakdown/p1/p2?as=p2");
    expect(elg.title).toBe("Elgine owes Celine");
    expect(elg.items.find((i) => i.id === "breakdown-item-s2")).toMatchObject({
      label: "Payment from Elgine",
      amount: "+$3.00",
    });
    expect(cel.items.find((i) => i.id === "breakdown-item-s2")).toMatchObject({
      label: "Payment from Elgine",
      amount: "-$3.00",
    });
    expect(elg.items.find((i) => i.id === "breakdown-item-s1")).toMatchObject({
      label: "Payment from Celine",
      amount: "-$30.00",
    });
    expect(cel.items.find((i) => i.id === "breakdown-item-s1")).toMatchObject({
      label: "Payment from Celine",
      amount: "+$30.00",
    });
    expect(elg.explain).toBe(
      "Plus is in Elgine's favor, minus is in Celine's favor. Together they make what Elgine owes.",
    );
    expect(cel.explain).toBe(
      "Plus is in Celine's favor, minus is in Elgine's favor. Together they make what Celine is owed.",
    );
  });

  it("AC-12: every payment label reads Payment from <payer>, in both directions, for every viewer form", () => {
    const L = () => {
      const x = setup();
      x.addSettlement({ from: "p2", to: "p1", amountCents: 500, date: D });
      x.addExpense(e({ description: "Big", amountCents: 6000, paidBy: "p2" }));
      x.addSettlement({ from: "p1", to: "p2", amountCents: 100, date: D });
      return x;
    };
    for (const h of ["#/breakdown/p2/p1", "#/breakdown/p2/p1?as=p1", "#/breakdown/p2/p1?as=p2"]) {
      const s = shot(L, h);
      expect(s.items.find((i) => i.id === "breakdown-item-s1")!.label, h).toBe("Payment from Celine");
      expect(s.items.find((i) => i.id === "breakdown-item-s2")!.label, h).toBe("Payment from Elgine");
    }
  });

  it("AC-13: settled pair, payment of the whole net", () => {
    const L = () => {
      const x = setup();
      x.addSettlement({ from: "p2", to: "p1", amountCents: 2000, date: "2024-03-02" });
      return x;
    };
    const elg = shot(L, "#/breakdown/p2/p1?as=p1");
    expect(elg.settled).toBe("All settled.");
    expect(elg.total).toBe("$0.00");
    expect(elg.payLink).toBeNull();
    expect(elg.items.find((i) => i.id === "breakdown-item-s1")!.amount).toBe("-$20.00");
    expect(elg.explain).toBe(ELG);
    const cel = shot(L, "#/breakdown/p2/p1?as=p2");
    expect(cel.settled).toBe("All settled.");
    expect(cel.items.find((i) => i.id === "breakdown-item-s1")!.amount).toBe("+$20.00");
    expect(cel.explain).toBe(CEL);
  });

  it("AC-14: the user's example, from each card", () => {
    const L = () => {
      const x = base();
      x.addExpense(e({ description: "Chipotle", amountCents: 2000, paidBy: "p1" }));
      x.addExpense(e({ description: "Aroy Mak", amountCents: 4000, paidBy: "p2" }));
      return x;
    };
    mount(memStore(L()), "");
    click("person-toggle-p1");
    const hrefP1 = attr("pay-row-p1-p2", "href")!;
    expect(hrefP1).toBe("#/breakdown/p1/p2?as=p1");
    go(hrefP1);
    expect(text("breakdown-title")).toBe("Elgine owes Celine");
    expect(text("breakdown-total")).toBe("$10.00");
    expect(rowText("breakdown-item-e1", "item-label")).toBe("Chipotle");
    expect(rowText("breakdown-item-e1", "item-amount")).toBe("+$10.00");
    expect(rowText("breakdown-item-e2", "item-label")).toBe("Aroy Mak");
    expect(rowText("breakdown-item-e2", "item-amount")).toBe("-$20.00");
    expect(text("breakdown-explain").endsWith("what Elgine owes.")).toBe(true);
    expect(text("breakdown-explain")).toBe(
      "Plus is in Elgine's favor, minus is in Celine's favor. Together they make what Elgine owes.",
    );

    cleanup();
    mount(memStore(L()), "");
    click("person-toggle-p2");
    const hrefP2 = attr("request-row-p2-p1", "href")!;
    expect(hrefP2).toBe("#/breakdown/p1/p2?as=p2");
    go(hrefP2);
    expect(rowText("breakdown-item-e1", "item-amount")).toBe("-$10.00");
    expect(rowText("breakdown-item-e2", "item-amount")).toBe("+$20.00");
    expect(text("breakdown-explain").endsWith("what Celine is owed.")).toBe(true);
    expect(text("breakdown-explain")).toBe(
      "Plus is in Celine's favor, minus is in Elgine's favor. Together they make what Celine is owed.",
    );
  });

  it("AC-8/AC-9: signs are exact opposites between the two viewers for every item", () => {
    const L = () => {
      const x = setup();
      x.addSettlement({ from: "p2", to: "p1", amountCents: 700, date: "2024-03-02" });
      x.addExpense(e({ description: "Back", amountCents: 500, paidBy: "p2", split: { type: "exact", shares: { p1: 500 } } }));
      return x;
    };
    const a = shot(L, "#/breakdown/p2/p1?as=p1").items;
    const b = shot(L, "#/breakdown/p2/p1?as=p2").items;
    expect(a.map((i) => i.id)).toEqual(b.map((i) => i.id));
    for (let i = 0; i < a.length; i++) {
      expect(a[i].amount.slice(1)).toBe(b[i].amount.slice(1));
      expect(["+", "-"]).toContain(a[i].amount[0]);
      expect(a[i].amount[0] === "+").toBe(b[i].amount[0] === "-");
    }
    // Celine paid 500 for Elgine's share: in Celine's favor, so Elgine's view shows "-".
    expect(a.find((i) => i.id === "breakdown-item-e3")!.amount).toBe("-$5.00");
    expect(b.find((i) => i.id === "breakdown-item-e3")!.amount).toBe("+$5.00");
  });
});

describe("invalid viewer and not-found", () => {
  it("AC-15: a third person as viewer renders like no as", () => {
    const none = shot(() => setup(true), "#/breakdown/p2/p1");
    const third = shot(() => setup(true), "#/breakdown/p2/p1?as=p3");
    expect(third).toEqual(none);
    expect(third.explain).toBe(CEL);
    expect(q("not-found")).toBeNull();
  });

  it("AC-15: an unknown viewer renders like no as", () => {
    const none = shot(setup, "#/breakdown/p2/p1");
    const unk = shot(setup, "#/breakdown/p2/p1?as=p99");
    expect(unk).toEqual(none);
    expect(q("not-found")).toBeNull();
    expect(shot(setup, "#/breakdown/p1/p2?as=p99")).toEqual(none);
  });

  it("AC-16: invalid pairs with a query are still not-found", () => {
    for (const h of ["#/breakdown/p1/p1?as=p1", "#/breakdown/p1/p99?as=p1", "#/breakdown/p1?as=p1", "#/history?as=p1"]) {
      cleanup();
      mount(memStore(setup()), h);
      expect(text("not-found"), h).toBe("Page not found");
      expect(q("breakdown-title"), h).toBeNull();
    }
  });

  it("AC-16: navigating to an invalid-with-query route renders not-found", () => {
    mount(memStore(setup()), "");
    go("#/history?as=p1");
    expect(text("not-found")).toBe("Page not found");
    go("#/breakdown/p1/p99?as=p1");
    expect(text("not-found")).toBe("Page not found");
  });

  it("AC-18: an encoded as value selects the viewer (p%31 is p1)", () => {
    const enc = shot(setup, "#/breakdown/p2/p1?as=p%31");
    expect(enc).toEqual(shot(setup, "#/breakdown/p2/p1?as=p1"));
    expect(enc.explain).toBe(ELG);
  });

  it("AC-6 (UI): a first empty as then a real one picks the real one", () => {
    expect(shot(setup, "#/breakdown/p2/p1?as=&as=p1").explain).toBe(ELG);
  });
});

describe("back link and history rows unchanged", () => {
  it("back link goes to #/", () => {
    mount(memStore(setup()), "#/breakdown/p2/p1?as=p1");
    expect(attr("back-link", "href")).toBe("#/");
  });

  it("history payment rows still read Payment: <From> → <To>", () => {
    const L = setup();
    L.addSettlement({ from: "p2", to: "p1", amountCents: 500, date: D });
    mount(memStore(L), "#/history");
    expect(rowText("history-row-s1", "row-label")).toBe("Payment: Celine → Elgine");
  });
});
