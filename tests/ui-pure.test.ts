import { describe, it, expect } from "vitest";
import { Ledger } from "../src/ledger";
import { formatCents, formatSignedCents, centsToInput, parseAmount } from "../src/ui/money";
import { todayLocal, formatDate } from "../src/ui/dates";
import { messageFor } from "../src/ui/messages";
import { parseRoute } from "../src/ui/routes";
import {
  loadLedger,
  saveLedger,
  parseBackup,
  exportText,
  exportFilename,
  STORAGE_KEY,
  MEMBERS,
} from "../src/ui/storage";
import { setup, exp } from "./helpers";
import { KEY, memStore, throwingStore } from "./ui-store";

describe("money", () => {
  it("AC-1 formatCents", () => {
    const cases: [number, string][] = [
      [0, "$0.00"],
      [5, "$0.05"],
      [99, "$0.99"],
      [100, "$1.00"],
      [1250, "$12.50"],
      [99999, "$999.99"],
      [100000, "$1,000.00"],
      [123456, "$1,234.56"],
      [100000000, "$1,000,000.00"],
      [-500, "-$5.00"],
      [-123456, "-$1,234.56"],
      [-5, "-$0.05"],
    ];
    for (const [c, s] of cases) expect(formatCents(c)).toBe(s);
  });

  it("AC-1 formatCents does not depend on toLocaleString", () => {
    const orig = Number.prototype.toLocaleString;
    Number.prototype.toLocaleString = function () {
      return "LOCALE";
    };
    try {
      expect(formatCents(123456)).toBe("$1,234.56");
    } finally {
      Number.prototype.toLocaleString = orig;
    }
  });

  it("AC-2 formatSignedCents", () => {
    expect(formatSignedCents(1000)).toBe("+$10.00");
    expect(formatSignedCents(-500)).toBe("-$5.00");
    expect(formatSignedCents(0)).toBe("$0.00");
    expect(formatSignedCents(100000000)).toBe("+$1,000,000.00");
    expect(formatSignedCents(1)).toBe("+$0.01");
  });

  it("AC-3 centsToInput", () => {
    expect(centsToInput(1250)).toBe("12.50");
    expect(centsToInput(5)).toBe("0.05");
    expect(centsToInput(100)).toBe("1.00");
    expect(centsToInput(100000000)).toBe("1000000.00");
  });

  it("AC-4 parseAmount valid", () => {
    const cases: [string, number][] = [
      ["12", 1200],
      ["12.5", 1250],
      ["12.50", 1250],
      ["$12.50", 1250],
      [" 12.50 ", 1250],
      ["0.07", 7],
      ["0.01", 1],
      ["007", 700],
      ["1000000", 100000000],
      ["1000000.00", 100000000],
      ["0.29", 29],
      ["1.10", 110],
      ["999999.99", 99999999],
    ];
    for (const [t, c] of cases) expect(parseAmount(t), t).toEqual({ ok: true, cents: c });
  });

  it("AC-34 parseAmount errors", () => {
    const cases: [string, string][] = [
      ["", "EMPTY"],
      ["   ", "EMPTY"],
      ["$", "EMPTY"],
      ["12.345", "TOO_MANY_DECIMALS"],
      ["0.001", "TOO_MANY_DECIMALS"],
      ["0.000", "TOO_MANY_DECIMALS"],
      ["5.000", "TOO_MANY_DECIMALS"],
      ["-5", "INVALID_FORMAT"],
      ["1,000", "INVALID_FORMAT"],
      ["abc", "INVALID_FORMAT"],
      [".5", "INVALID_FORMAT"],
      ["5.", "INVALID_FORMAT"],
      ["1.2.3", "INVALID_FORMAT"],
      ["$$5", "INVALID_FORMAT"],
      ["5$", "INVALID_FORMAT"],
      ["1e3", "INVALID_FORMAT"],
      ["-0.001", "INVALID_FORMAT"],
      ["0", "ZERO"],
      ["0.00", "ZERO"],
      ["$0", "ZERO"],
      ["1000000.01", "TOO_LARGE"],
      ["1000001", "TOO_LARGE"],
    ];
    for (const [t, code] of cases) expect(parseAmount(t), JSON.stringify(t)).toEqual({ ok: false, code });
  });

  it("parseAmount never throws", () => {
    for (const t of ["\u0000", "💕", "9".repeat(400), "\n\t", "1".repeat(400) + ".99"]) {
      expect(() => parseAmount(t)).not.toThrow();
    }
  });
});

describe("dates", () => {
  it("AC-5 todayLocal uses local fields", () => {
    expect(todayLocal(new Date(2024, 0, 5, 23, 59))).toBe("2024-01-05");
    expect(todayLocal(new Date(2024, 11, 31, 0, 0))).toBe("2024-12-31");
    expect(todayLocal(new Date(2024, 2, 5, 12, 0))).toBe("2024-03-05");
  });

  it("AC-6 formatDate", () => {
    expect(formatDate("2024-03-05")).toBe("Mar 5, 2024");
    expect(formatDate("2024-12-31")).toBe("Dec 31, 2024");
    expect(formatDate("2024-01-01")).toBe("Jan 1, 2024");
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    months.forEach((m, i) => {
      const mm = String(i + 1).padStart(2, "0");
      expect(formatDate(`2023-${mm}-10`)).toBe(`${m} 10, 2023`);
    });
  });
});

describe("messages", () => {
  it("AC-7 messageFor exact strings for all 22 codes", () => {
    const table: Record<string, string> = {
      INVALID_NAME: "Name must be 1-50 characters.",
      DUPLICATE_NAME: "That name already exists.",
      UNKNOWN_PERSON: "Unknown person.",
      SAME_PERSON: "Choose two different people.",
      INVALID_DESCRIPTION: "Description must be 1-200 characters.",
      INVALID_AMOUNT: "Amount must be between $0.01 and $1,000,000.00.",
      INVALID_DATE: "Enter a valid date.",
      INVALID_URL: "Receipt link must start with http:// or https://.",
      INVALID_SPLIT: "Split doesn't add up. Check the people and amounts.",
      INVALID_NOTE: "Note must be at most 200 characters.",
      OVERPAYMENT: "That would make payments exceed what's owed.",
      UNKNOWN_EXPENSE: "That expense no longer exists.",
      UNKNOWN_SETTLEMENT: "That payment no longer exists.",
      INVALID_DATA: "That backup isn't valid.",
      INVALID_JSON: "That backup isn't valid.",
      MISSING_MEMBERS: "Backup must include Elgine and Celine.",
      SAVE_FAILED: "Couldn't save on this device.",
      EMPTY: "Enter an amount.",
      INVALID_FORMAT: "Enter an amount like 12.50.",
      TOO_MANY_DECIMALS: "Use at most 2 decimal places.",
      ZERO: "Amount must be more than $0.00.",
      TOO_LARGE: "Amount must be at most $1,000,000.00.",
    };
    expect(Object.keys(table)).toHaveLength(22);
    for (const [code, msg] of Object.entries(table)) expect(messageFor(code as any), code).toBe(msg);
  });
});

describe("routes", () => {
  it("AC-8 dashboard", () => {
    for (const h of ["", "#", "#/"]) expect(parseRoute(h), h).toEqual({ name: "dashboard" });
  });
  it("AC-8 simple routes", () => {
    expect(parseRoute("#/breakdown/p2/p1")).toEqual({ name: "breakdown", debtorId: "p2", creditorId: "p1", viewerId: null });
    expect(parseRoute("#/history")).toEqual({ name: "history" });
    expect(parseRoute("#/expense/new")).toEqual({ name: "expense-new" });
    expect(parseRoute("#/expense/e3/edit")).toEqual({ name: "expense-edit", expenseId: "e3" });
    expect(parseRoute("#/backup")).toEqual({ name: "backup" });
  });
  it("AC-8 payment-new with and without query", () => {
    expect(parseRoute("#/payment/new")).toEqual({ name: "payment-new", from: null, to: null, amountCents: null });
    expect(parseRoute("#/payment/new?to=p1&amount=3000&from=p2")).toEqual({
      name: "payment-new",
      from: "p2",
      to: "p1",
      amountCents: 3000,
    });
    expect(parseRoute("#/payment/new?from=p2")).toEqual({
      name: "payment-new",
      from: "p2",
      to: null,
      amountCents: null,
    });
    expect(parseRoute("#/payment/new?amount=50")).toEqual({
      name: "payment-new",
      from: null,
      to: null,
      amountCents: 50,
    });
  });
  it("payment amount must be a positive integer string else null", () => {
    for (const a of ["0", "-5", "abc", "1.5", "", "1e3"]) {
      expect(parseRoute(`#/payment/new?from=p2&to=p1&amount=${a}`), a).toEqual({
        name: "payment-new",
        from: "p2",
        to: "p1",
        amountCents: null,
      });
    }
  });
  it("anything else is not-found (incl. trailing slashes)", () => {
    for (const h of [
      "#/history/",
      "#/backup/",
      "#/nope",
      "#/expense/new/",
      "#/expense/e1",
      "#/expense//edit",
      "#/expense/e1/edit/",
      "#/breakdown",
      "#/breakdown/p1",
      "#/breakdown//p1",
      "#/breakdown/p1/",
      "#/breakdown/p1/p2/p3",
      "#/payment/new/",
      "#/payment",
      "#/History",
    ]) {
      expect(parseRoute(h), h).toEqual({ name: "not-found" });
    }
  });
  it("never throws and does not check ids exist", () => {
    for (const h of ["#/%E0%A4%A", "#/payment/new?%", "#/payment/new?&&=&", "#/\u0000", "💕"]) {
      expect(() => parseRoute(h), h).not.toThrow();
      expect(typeof parseRoute(h).name).toBe("string");
    }
    expect(parseRoute("#/breakdown/zzz/yyy")).toEqual({ name: "breakdown", debtorId: "zzz", creditorId: "yyy", viewerId: null });
  });
});

describe("storage", () => {
  it("AC-9 loadLedger seeds an empty store", () => {
    const store = memStore();
    const r = loadLedger(store as any);
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.seeded).toBe(true);
    expect(r.ledger.listPeople()).toEqual([
      { id: "p1", name: "Elgine" },
      { id: "p2", name: "Celine" },
    ]);
    const raw = store.map.get(KEY);
    expect(typeof raw).toBe("string");
    const L2 = Ledger.fromJSON(JSON.parse(raw!));
    expect(L2.listPeople()).toEqual(r.ledger.listPeople());

    const r2 = loadLedger(store as any);
    expect(r2.status).toBe("ok");
    if (r2.status !== "ok") return;
    expect(r2.seeded).toBe(false);
    expect(r2.ledger.listPeople()).toEqual(r.ledger.listPeople());
  });

  it("AC-10 saveLedger then loadLedger round-trips expenses", () => {
    const L = setup();
    L.addExpense(exp({ receiptUrl: "https://example.com/r" }));
    const store = memStore();
    expect(saveLedger(store as any, L)).toBe(true);
    expect(store.map.get(KEY)).toBe(JSON.stringify(L.toJSON()));
    const r = loadLedger(store as any);
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.seeded).toBe(false);
    expect(r.ledger.listExpenses()).toEqual(L.listExpenses());
    expect(r.ledger.listExpenses()).toHaveLength(1);
  });

  it("saveLedger returns false and does not throw when setItem throws", () => {
    const store = throwingStore(setup());
    let res: boolean | undefined;
    expect(() => {
      res = saveLedger(store as any, setup());
    }).not.toThrow();
    expect(res).toBe(false);
  });

  it("AC-46 loadLedger corrupt cases return raw and never write", () => {
    const noCeline = new Ledger();
    noCeline.addPerson("Elgine");
    noCeline.addPerson("Bob");
    const noElgine = new Ledger();
    noElgine.addPerson("Celine");
    const cases = [
      "{broken",
      "not json",
      '{"version":2}',
      "null",
      JSON.stringify(noCeline.toJSON()),
      JSON.stringify(noElgine.toJSON()),
    ];
    for (const raw of cases) {
      const store = memStore(raw);
      const r = loadLedger(store as any);
      expect(r, raw).toEqual({ status: "corrupt", raw });
      expect(store.writes, raw).toEqual([]);
      expect(store.map.get(KEY)).toBe(raw);
    }
  });

  it("loadLedger matches Elgine/Celine case-insensitively", () => {
    const L = new Ledger();
    L.addPerson("bob");
    L.addPerson("ELGINE");
    L.addPerson("celine");
    const store = memStore(L);
    const r = loadLedger(store as any);
    expect(r.status).toBe("ok");
    if (r.status === "ok") expect(r.seeded).toBe(false);
    expect(store.writes).toEqual([]);
  });

  it("AC-11 export/parseBackup round trip and filename", () => {
    const L = setup();
    L.addExpense(exp());
    L.addSettlement({ from: "p2", to: "p1", amountCents: 1000, date: "2024-03-02", note: "x" });
    expect(exportText(L)).toBe(JSON.stringify(L.toJSON(), null, 2));
    const r = parseBackup(exportText(L));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.ledger.toJSON()).toEqual(L.toJSON());
    expect(exportFilename(new Date(2024, 2, 15))).toBe("ingin-budget-backup-2024-03-15.json");
  });

  it("parseBackup error codes", () => {
    expect(parseBackup("not json")).toEqual({ ok: false, code: "INVALID_JSON" });
    expect(parseBackup("")).toEqual({ ok: false, code: "INVALID_JSON" });
    expect(parseBackup('{"version":2}')).toEqual({ ok: false, code: "INVALID_DATA" });
    expect(parseBackup("null")).toEqual({ ok: false, code: "INVALID_DATA" });
    const bobOnly = new Ledger();
    bobOnly.addPerson("Bob");
    expect(parseBackup(JSON.stringify(bobOnly.toJSON()))).toEqual({ ok: false, code: "MISSING_MEMBERS" });
    const noCeline = new Ledger();
    noCeline.addPerson("Elgine");
    expect(parseBackup(JSON.stringify(noCeline.toJSON()))).toEqual({ ok: false, code: "MISSING_MEMBERS" });
  });
});

describe("storage contract constants", () => {
  it("STORAGE_KEY equals the specified key", () => {
    expect(STORAGE_KEY).toBe("ingin-budget:ledger:v1");
  });
  it("MEMBERS deep-equals Elgine and Celine", () => {
    expect([...MEMBERS]).toEqual(["Elgine", "Celine"]);
  });
});
