// Scenario A at ledger level (AC-13 .. AC-26) plus ledger parts of AC-46, AC-47, AC-48.
import { describe, it, expect } from "vitest";
import { Ledger, LedgerError } from "../../src/ledger";
import { buildScenarioA, E1, E2, E3, E4, E5, snapshot, owedMatrix, expectedMatrix, AC14 } from "./scenario";

const exp = (
  id: string,
  date: string,
  description: string,
  amt: number,
  share: number,
  receiptUrl: string | null,
  paidBy: string,
  effect: number,
) => ({
  kind: "expense",
  expenseId: id,
  date,
  description,
  expenseAmountCents: amt,
  shareCents: share,
  receiptUrl,
  note: null,
  paidBy,
  effectCents: effect,
});

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(LedgerError);
    return (e as LedgerError).code;
  }
  return "NO_ERROR";
}

const restore = (L: Ledger) => Ledger.fromJSON(JSON.parse(JSON.stringify(L.toJSON())));
const sumBalances = (L: Ledger) => ["p1", "p2", "p3", "p4"].reduce((s, id) => s + L.getSummary(id).balanceCents, 0);

describe("Scenario A: shares and debts", () => {
  it("AC-13 shares of e1..e5 and stored receipts", () => {
    const L = buildScenarioA();
    expect(L.getExpense("e1").shares).toEqual({ p1: 3001, p2: 3000, p3: 3000 });
    expect(L.getExpense("e2").shares).toEqual({ p1: 7000, p2: 5000 });
    expect(L.getExpense("e3").shares).toEqual({ p2: 501, p1: 500 });
    expect(L.getExpense("e4").shares).toEqual({ p2: 3334, p3: 3333, p4: 3333 });
    expect(L.getExpense("e5").shares).toEqual({ p1: 50000, p2: 50000 });
    expect(L.getExpense("e4").receiptUrl).toBe("https://example.com/r4");
    expect(L.getExpense("e2").receiptUrl).toBeNull();
    expect(L.getExpense("e5").receiptUrl).toBeNull();
    expect(L.getExpense("e1").receiptUrl).toBe("https://example.com/r1");
    expect(L.getExpense("e3").receiptUrl).toBe("https://example.com/r3");
    expect(L.listPeople().map((p) => p.id + ":" + p.name)).toEqual(["p1:Elgine", "p2:Celine", "p3:Bob", "p4:Dana"]);
  });

  it("AC-14 who owes whom, every ordered pair", () => {
    expect(owedMatrix(buildScenarioA())).toEqual(expectedMatrix());
  });

  it("AC-15 netting: the two directions combine into one amount (was: both directions side by side)", () => {
    const L = buildScenarioA();
    expect(L.amountOwed("p1", "p2")).toBe(42666); // 47000 - 4334
    expect(L.amountOwed("p2", "p1")).toBe(0);
    const s = L.getSummary("p1");
    expect(s.pay.find((x) => x.personId === "p2")).toEqual({ personId: "p2", amountCents: 42666 });
    expect(s.request.find((x) => x.personId === "p2")).toBeUndefined();
  });

  it("AC-16 Elgine summary", () => {
    expect(buildScenarioA().getSummary("p1")).toEqual({
      pay: [{ personId: "p2", amountCents: 42666 }],
      request: [
        { personId: "p3", amountCents: 5833 },
        { personId: "p4", amountCents: 3333 },
      ],
      payTotalCents: 42666,
      requestTotalCents: 9166,
      balanceCents: -33500,
    });
  });

  it("AC-17 Celine summary", () => {
    expect(buildScenarioA().getSummary("p2")).toEqual({
      pay: [{ personId: "p3", amountCents: 501 }],
      request: [{ personId: "p1", amountCents: 42666 }],
      payTotalCents: 501,
      requestTotalCents: 42666,
      balanceCents: 42165,
    });
  });

  it("AC-18 Bob and Dana summaries; the four balances add up to 0", () => {
    const L = buildScenarioA();
    expect(L.getSummary("p3")).toEqual({
      pay: [{ personId: "p1", amountCents: 5833 }],
      request: [{ personId: "p2", amountCents: 501 }],
      payTotalCents: 5833,
      requestTotalCents: 501,
      balanceCents: -5332,
    });
    const d = L.getSummary("p4");
    expect(d.pay).toEqual([{ personId: "p1", amountCents: 3333 }]);
    expect(d.request).toEqual([]);
    expect(d.balanceCents).toBe(-3333);
    expect(sumBalances(L)).toBe(0);
  });
});

describe("Scenario A: breakdowns", () => {
  const settlement = (id: string, date: string, amt: number, note: string | null, from: string, to: string, effect: number) => ({
    kind: "settlement",
    settlementId: id,
    date,
    amountCents: amt,
    note,
    from,
    to,
    effectCents: effect,
  });
  const R1 = "https://example.com/r1";
  const R3 = "https://example.com/r3";
  const R4 = "https://example.com/r4";

  it("AC-19 breakdown p2 -> p1 is negative: Elgine actually owes Celine 42666", () => {
    expect(buildScenarioA().getBreakdown("p2", "p1")).toEqual({
      debtorId: "p2",
      creditorId: "p1",
      totalCents: -42666,
      items: [
        exp("e1", "2024-03-01", "Groceries", 9001, 3000, R1, "p1", 3000),
        exp("e2", "2024-03-02", "Concert", 12000, 7000, null, "p2", -7000),
        exp("e4", "2024-03-04", "Gift", 10000, 3334, R4, "p1", 3334),
        exp("e5", "2024-03-05", "Rent", 100000, 50000, null, "p2", -50000),
        settlement("s1", "2024-03-06", 2000, "venmo", "p2", "p1", -2000),
        settlement("s2", "2024-03-07", 10000, null, "p1", "p2", 10000),
      ],
    });
  });

  it("AC-20 more breakdowns", () => {
    const L = buildScenarioA();
    expect(L.getBreakdown("p1", "p2")).toEqual({
      debtorId: "p1",
      creditorId: "p2",
      totalCents: 42666,
      items: [
        exp("e1", "2024-03-01", "Groceries", 9001, 3000, R1, "p1", -3000),
        exp("e2", "2024-03-02", "Concert", 12000, 7000, null, "p2", 7000),
        exp("e4", "2024-03-04", "Gift", 10000, 3334, R4, "p1", -3334),
        exp("e5", "2024-03-05", "Rent", 100000, 50000, null, "p2", 50000),
        settlement("s1", "2024-03-06", 2000, "venmo", "p2", "p1", 2000),
        settlement("s2", "2024-03-07", 10000, null, "p1", "p2", -10000),
      ],
    });
    expect(L.getBreakdown("p3", "p1")).toEqual({
      debtorId: "p3",
      creditorId: "p1",
      totalCents: 5833,
      items: [
        exp("e1", "2024-03-01", "Groceries", 9001, 3000, R1, "p1", 3000),
        exp("e3", "2024-03-03", "Taxi", 1001, 500, R3, "p3", -500),
        exp("e4", "2024-03-04", "Gift", 10000, 3333, R4, "p1", 3333),
      ],
    });
    expect(L.getBreakdown("p4", "p1")).toEqual({
      debtorId: "p4",
      creditorId: "p1",
      totalCents: 3333,
      items: [exp("e4", "2024-03-04", "Gift", 10000, 3333, R4, "p1", 3333)],
    });
    expect(L.getBreakdown("p1", "p3")).toEqual({
      debtorId: "p1",
      creditorId: "p3",
      totalCents: -5833,
      items: [
        exp("e1", "2024-03-01", "Groceries", 9001, 3000, R1, "p1", -3000),
        exp("e3", "2024-03-03", "Taxi", 1001, 500, R3, "p3", 500),
        exp("e4", "2024-03-04", "Gift", 10000, 3333, R4, "p1", -3333),
      ],
    });
    expect(L.getBreakdown("p2", "p3")).toEqual({
      debtorId: "p2",
      creditorId: "p3",
      totalCents: 501,
      items: [exp("e3", "2024-03-03", "Taxi", 1001, 501, R3, "p3", 501)],
    });
    expect(L.getBreakdown("p3", "p2")).toEqual({
      debtorId: "p3",
      creditorId: "p2",
      totalCents: -501,
      items: [exp("e3", "2024-03-03", "Taxi", 1001, 501, R3, "p3", -501)],
    });
    expect(L.getBreakdown("p1", "p4")).toEqual({
      debtorId: "p1",
      creditorId: "p4",
      totalCents: -3333,
      items: [exp("e4", "2024-03-04", "Gift", 10000, 3333, R4, "p1", -3333)],
    });
    expect(L.getBreakdown("p4", "p2")).toEqual({ debtorId: "p4", creditorId: "p2", totalCents: 0, items: [] });
  });
});

describe("Scenario A: edits", () => {
  it("AC-21 updating e1 to 9003 changes debts", () => {
    const L = buildScenarioA();
    const e = L.updateExpense("e1", { ...E1, amountCents: 9003 } as any);
    expect(e.shares).toEqual({ p1: 3001, p2: 3001, p3: 3001 });
    // Gross p2>p1 is 3001 (e1) + 3334 (e4) - 2000 (s1) = 4335 and p1>p2 is 47000; netted: p1 owes p2 42665.
    // (p3>p1 gross 3001 + 3333 = 6334, p1>p3 500, netted 5834.)
    expect(L.amountOwed("p2", "p1")).toBe(0);
    expect(L.amountOwed("p1", "p2")).toBe(42665);
    expect(L.amountOwed("p3", "p1")).toBe(5834);
    expect(sumBalances(L)).toBe(0);
  });

  it("AC-22a updating e1 to 9002 gives p1 share 3002 and leaves every debt unchanged", () => {
    const L = buildScenarioA();
    const e = L.updateExpense("e1", { ...E1, amountCents: 9002 } as any);
    expect(e.shares).toEqual({ p1: 3002, p2: 3000, p3: 3000 });
    expect(owedMatrix(L)).toEqual(expectedMatrix(AC14));
  });

  it("AC-22b (netting) deleting e5 now succeeds (no OVERPAYMENT) and the pair flips; same after deleting s2 first", () => {
    const L = buildScenarioA();
    expect(codeOf(() => L.deleteExpense("e5"))).toBe("NO_ERROR");
    // net(p2,p1) = (3000+3334) - 7000 - 2000 + 10000 = 7334
    expect(L.amountOwed("p2", "p1")).toBe(7334);
    expect(L.amountOwed("p1", "p2")).toBe(0);
    expect(sumBalances(L)).toBe(0);
    const M = buildScenarioA();
    M.deleteSettlement("s2");
    M.deleteExpense("e5");
    // net(p1,p2) = 7000 - (3000 + 3334) + 2000 = 2666 (gross p1>p2 was 7000)
    expect(M.amountOwed("p1", "p2")).toBe(2666);
    expect(M.amountOwed("p2", "p1")).toBe(0);
  });

  it("AC-22c deleting e4", () => {
    const L = buildScenarioA();
    L.deleteExpense("e4");
    // netted: p2>p1 gross 1000 vs p1>p2 47000 -> p1 owes p2 46000; p3>p1 3000 vs p1>p3 500 -> 2500
    expect(L.amountOwed("p2", "p1")).toBe(0);
    expect(L.amountOwed("p1", "p2")).toBe(46000);
    expect(L.amountOwed("p3", "p1")).toBe(2500);
    expect(L.amountOwed("p4", "p1")).toBe(0);
    expect(L.getSummary("p4").pay).toEqual([]);
  });

  it("AC-22d changing e1's payer to p3", () => {
    const L = buildScenarioA();
    const e = L.updateExpense("e1", { ...E1, paidBy: "p3" } as any);
    expect(e.shares).toEqual({ p1: 3000, p2: 3000, p3: 3001 });
    // gross: p1>p3 3500, p3>p1 3333 -> netted p1 owes p3 167; p2>p3 3501; p2>p1 1334 vs p1>p2 47000 -> p1 owes p2 45666
    expect(L.amountOwed("p1", "p3")).toBe(167);
    expect(L.amountOwed("p3", "p1")).toBe(0);
    expect(L.amountOwed("p2", "p3")).toBe(3501);
    expect(L.amountOwed("p2", "p1")).toBe(0);
    expect(L.amountOwed("p1", "p2")).toBe(45666);
    expect(sumBalances(L)).toBe(0);
  });
});

describe("receipt links at ledger level", () => {
  it("AC-23 receipts survive toJSON / JSON / fromJSON and breakdowns still show them", () => {
    const L = buildScenarioA();
    const R = restore(L);
    for (const id of ["e1", "e2", "e3", "e4", "e5"]) {
      expect(R.getExpense(id).receiptUrl).toBe(L.getExpense(id).receiptUrl);
    }
    expect(R.getExpense("e4").receiptUrl).toBe("https://example.com/r4");
    for (const d of ["p1", "p2", "p3", "p4"])
      for (const c of ["p1", "p2", "p3", "p4"]) {
        if (d === c) continue;
        expect(R.getBreakdown(d, c)).toEqual(L.getBreakdown(d, c));
        for (const it of R.getBreakdown(d, c).items) {
          if (it.kind === "expense") expect(it.receiptUrl).toBe(L.getExpense(it.expenseId).receiptUrl);
        }
      }
  });

  const longOk = "https://example.com/" + "a".repeat(2028);
  const accepted = [
    "https://example.com/r",
    "http://localhost:3000/r",
    "HTTP://EXAMPLE.COM/R",
    "https://bücher.example/收据?id=1&x=%20",
    longOk,
  ];
  it("AC-24 accepted URLs are returned character for character after trimming", () => {
    expect(longOk.length).toBe(2048);
    for (const url of accepted) {
      for (const padded of [url, `  ${url}  `]) {
        const L = buildScenarioA();
        const e = L.addExpense({ ...E5, description: "R", amountCents: 100, receiptUrl: padded } as any);
        expect(e.receiptUrl).toBe(url);
        expect(L.getExpense(e.id).receiptUrl).toBe(url);
        const item = L.getBreakdown("p1", "p2").items.find((i: any) => i.expenseId === e.id) as any;
        expect(item.receiptUrl).toBe(url);
        expect(restore(L).getExpense(e.id).receiptUrl).toBe(url);
      }
    }
  });

  const rejected: any[] = [
    "javascript:alert(1)",
    "data:text/html,hi",
    "file:///etc/passwd",
    "ftp://example.com/x",
    "//example.com/r",
    "example.com/r",
    "https://",
    "https://exa mple.com",
    "https://example.com/" + "a".repeat(2029),
    42,
  ];
  it("AC-25 rejected URLs throw INVALID_URL and change nothing (add and update)", () => {
    expect(("https://example.com/" + "a".repeat(2029)).length).toBe(2049);
    const L = buildScenarioA();
    const before = snapshot(L);
    for (const url of rejected) {
      expect(codeOf(() => L.addExpense({ ...E5, receiptUrl: url } as any)), String(url)).toBe("INVALID_URL");
      expect(snapshot(L), String(url)).toBe(before);
      expect(codeOf(() => L.updateExpense("e1", { ...E1, receiptUrl: url } as any)), String(url)).toBe("INVALID_URL");
      expect(snapshot(L), String(url)).toBe(before);
    }
  });

  it("AC-26 a receipt belongs to the expense: all debtors share it; update and clear propagate; settlements never show one", () => {
    const L = buildScenarioA();
    const debtorPairs = [["p2", "p1"], ["p3", "p1"], ["p4", "p1"]];
    const e4Link = (d: string) => (L.getBreakdown(d, "p1").items.find((i: any) => i.expenseId === "e4") as any).receiptUrl;
    for (const [d] of debtorPairs) expect(e4Link(d)).toBe("https://example.com/r4");

    const others = () => {
      const out: Record<string, unknown> = {};
      for (const d of ["p1", "p2", "p3", "p4"])
        for (const c of ["p1", "p2", "p3", "p4"]) {
          if (d === c) continue;
          const items = (L.getBreakdown(d, c).items as any[]).filter((i) => i.expenseId !== "e4");
          out[`${d}>${c}`] = items;
        }
      return out;
    };
    const untouched = JSON.stringify(others());

    L.updateExpense("e4", { ...E4, receiptUrl: "https://example.com/new" } as any);
    for (const [d] of debtorPairs) expect(e4Link(d)).toBe("https://example.com/new");
    expect(JSON.stringify(others())).toBe(untouched);
    expect((L.getBreakdown("p3", "p1").items.find((i: any) => i.expenseId === "e1") as any).receiptUrl).toBe("https://example.com/r1");

    L.updateExpense("e4", { ...E4, receiptUrl: "" } as any);
    for (const [d] of debtorPairs) expect(e4Link(d)).toBeNull();
    expect(JSON.stringify(others())).toBe(untouched);

    for (const d of ["p1", "p2", "p3", "p4"])
      for (const c of ["p1", "p2", "p3", "p4"]) {
        if (d === c) continue;
        for (const it of L.getBreakdown(d, c).items as any[]) {
          if (it.kind === "settlement") expect("receiptUrl" in it).toBe(false);
        }
      }
  });
});

describe("edge cases at ledger level", () => {
  it("AC-46 big amount: 100000000 cents exact to p2", () => {
    const L = new Ledger();
    L.addPerson("Elgine");
    L.addPerson("Celine");
    L.addExpense({ description: "Big", amountCents: 100000000, paidBy: "p1", date: "2024-03-01", split: { type: "exact", shares: { p2: 100000000 } } });
    expect(L.getSummary("p1").balanceCents).toBe(100000000);
    expect(L.getSummary("p2").balanceCents).toBe(-100000000);
    expect(L.amountOwed("p2", "p1")).toBe(100000000);
  });

  it("AC-47 payer-only person has request rows only; debtor-only has pay rows only; settled person has empty lists and keeps history", () => {
    const L = new Ledger();
    L.addPerson("Elgine");
    L.addPerson("Celine");
    L.addExpense({ description: "Lunch", amountCents: 1000, paidBy: "p1", date: "2024-03-01", split: { type: "exact", shares: { p2: 1000 } } });
    expect(L.getSummary("p1")).toEqual({ pay: [], request: [{ personId: "p2", amountCents: 1000 }], payTotalCents: 0, requestTotalCents: 1000, balanceCents: 1000 });
    expect(L.getSummary("p2")).toEqual({ pay: [{ personId: "p1", amountCents: 1000 }], request: [], payTotalCents: 1000, requestTotalCents: 0, balanceCents: -1000 });
    L.addSettlement({ from: "p2", to: "p1", amountCents: 1000, date: "2024-03-02" });
    for (const id of ["p1", "p2"]) {
      expect(L.getSummary(id)).toEqual({ pay: [], request: [], payTotalCents: 0, requestTotalCents: 0, balanceCents: 0 });
    }
    const b = L.getBreakdown("p2", "p1");
    expect(b.totalCents).toBe(0);
    expect(b.items.map((i: any) => i.expenseId ?? i.settlementId)).toEqual(["e1", "s1"]);
  });

  it("AC-48 unicode names, descriptions and receipts survive a ledger JSON round trip unchanged", () => {
    const L = new Ledger();
    L.addPerson("Elgine");
    L.addPerson("Céline 💕");
    const url = "https://bücher.example/%E6%94%B6%E6%8D%AE?id=1&x=%20";
    L.addExpense({ description: "Bánh mì 🍜", amountCents: 1001, paidBy: "p1", date: "2024-03-01", split: { type: "equal", participants: ["p1", "p2"] }, receiptUrl: url });
    const R = restore(L);
    expect(R.listPeople()).toEqual([
      { id: "p1", name: "Elgine" },
      { id: "p2", name: "Céline 💕" },
    ]);
    expect(R.getExpense("e1").description).toBe("Bánh mì 🍜");
    expect(R.getExpense("e1").receiptUrl).toBe(url);
    expect((R.getBreakdown("p2", "p1").items[0] as any).receiptUrl).toBe(url);
    expect(R.findPersonByName("céline 💕")).toEqual({ id: "p2", name: "Céline 💕" });
  });
});

// Keep shared fixtures referenced so unused-import lint does not hide mistakes.
void E2;
void E3;
