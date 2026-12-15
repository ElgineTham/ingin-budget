// Spec: specs/notes-and-payment-color.md AC-20: old-format stored documents (no note keys) still load.
import { describe, it, expect } from "vitest";
import { Ledger } from "../src/ledger";
import { handleRequest } from "../server/handler";
import type { BackupMeta, ServerDeps } from "../server/handler";
import { FakeLedgerStore } from "./server-fake";
import { FakeBackupStore } from "./backup-fake";

const PASS = "correct-horse-battery";
const NOW_ISO = "2024-03-15T14:07:00.000Z";
const plain = (x: unknown): any => JSON.parse(JSON.stringify(x));

function oldFormatDoc(): { ledger: Ledger; data: any } {
  const L = new Ledger();
  L.addPerson("Elgine");
  L.addPerson("Celine");
  L.addExpense({
    description: "Old dinner",
    amountCents: 9001,
    paidBy: "p1",
    date: "2024-03-15",
    split: { type: "equal", participants: ["p1", "p2"] },
  });
  L.addSettlement({ from: "p2", to: "p1", amountCents: 100, date: "2024-03-16", note: "venmo" });
  const data = plain(L.toJSON());
  let stripped = 0;
  const walk = (o: any) => {
    if (Array.isArray(o)) o.forEach(walk);
    else if (o && typeof o === "object") {
      if ("paidBy" in o && "amountCents" in o && !("from" in o)) {
        delete o.note;
        stripped++;
      }
      Object.values(o).forEach(walk);
    }
  };
  walk(data);
  expect(stripped).toBe(1);
  return { ledger: L, data };
}

function meta(id: string): BackupMeta {
  return {
    id,
    savedAt: "2024-03-10T08:00:00.000Z",
    version: 3,
    label: "Added \"X\"",
    expenseCount: 1,
    paymentCount: 1,
  };
}

async function call(store: FakeLedgerStore, backups: FakeBackupStore | undefined, method: string, body?: unknown) {
  const req = new Request("https://example.test/api/ledger", {
    method,
    headers: { Authorization: "Bearer " + PASS },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const deps: ServerDeps = { store, passcode: PASS, backups, now: () => new Date(NOW_ISO) };
  const res = await handleRequest(req, deps);
  const t = await res.text();
  let json: any;
  try {
    json = JSON.parse(t);
  } catch {
    json = undefined;
  }
  return { status: res.status, json };
}

describe("AC-20: old-format data (no note keys) on the server", () => {
  it("AC-20: GET returns the stored old-format document and it loads into a Ledger with note null", async () => {
    const { ledger, data } = oldFormatDoc();
    const store = new FakeLedgerStore({ version: 4, data });
    const out = await call(store, undefined, "GET");
    expect(out.status).toBe(200);
    expect(out.json.version).toBe(4);
    const L = Ledger.fromJSON(out.json.data);
    expect(L.getExpense("e1").note).toBeNull();
    expect(L.getSummary("p1")).toEqual(ledger.getSummary("p1"));
    expect(L.amountOwed("p2", "p1")).toBe(ledger.amountOwed("p2", "p1"));
  });

  it("AC-20: a mutation on an old-format document works and the saved result is loadable", async () => {
    const { data } = oldFormatDoc();
    const store = new FakeLedgerStore({ version: 4, data });
    const out = await call(store, undefined, "POST", {
      action: "addExpense",
      input: {
        description: "New",
        amountCents: 1000,
        paidBy: "p2",
        date: "2024-03-17",
        split: { type: "equal", participants: ["p1", "p2"] },
        note: "  fresh note ",
      },
    });
    expect(out.status).toBe(200);
    expect(out.json.version).toBe(5);
    const L = Ledger.fromJSON(out.json.data);
    expect(L.getExpense("e1").note).toBeNull();
    expect(L.getExpense("e2").note).toBe("fresh note");
    expect(Ledger.fromJSON(store.doc!.data).getExpense("e2").note).toBe("fresh note");
  });

  it("AC-20: addExpense with an over-long note is rejected by the server and nothing is stored", async () => {
    const { data } = oldFormatDoc();
    const store = new FakeLedgerStore({ version: 4, data });
    const before = plain(store.doc);
    const out = await call(store, undefined, "POST", {
      action: "addExpense",
      input: {
        description: "New",
        amountCents: 1000,
        paidBy: "p2",
        date: "2024-03-17",
        split: { type: "equal", participants: ["p1", "p2"] },
        note: "x".repeat(201),
      },
    });
    expect(out.status).toBe(422);
    expect(out.json).toEqual({ error: { code: "INVALID_NOTE" } });
    expect(plain(store.doc)).toEqual(before);
  });

  it("AC-20: restoreBackup from an old-format snapshot succeeds and the restored data loads", async () => {
    const { ledger, data } = oldFormatDoc();
    const backups = new FakeBackupStore();
    const m = meta("1710000000000-5");
    backups.seed(m, data);
    const store = new FakeLedgerStore({ version: 4, data: plain(new Ledger().toJSON()) });
    const out = await call(store, backups, "POST", { action: "restoreBackup", id: m.id });
    expect(out.status).toBe(200);
    expect(out.json.version).toBe(5);
    const L = Ledger.fromJSON(out.json.data);
    expect(L.getExpense("e1").note).toBeNull();
    expect(L.getSummary("p1")).toEqual(ledger.getSummary("p1"));
    expect(store.doc!.version).toBe(5);
    expect(Ledger.fromJSON(store.doc!.data).listExpenses()).toHaveLength(1);
  });

  it("AC-20: restoreBackup from a new-format snapshot with a note keeps the note", async () => {
    const L = new Ledger();
    L.addPerson("Elgine");
    L.addPerson("Celine");
    L.addExpense({
      description: "Dinner",
      amountCents: 3000,
      paidBy: "p1",
      date: "2024-03-15",
      split: { type: "equal", participants: ["p1", "p2"] },
      note: "Celine's birthday",
    });
    const backups = new FakeBackupStore();
    const m = meta("1710000000000-5");
    backups.seed(m, L.toJSON());
    const store = new FakeLedgerStore({ version: 4, data: plain(new Ledger().toJSON()) });
    const out = await call(store, backups, "POST", { action: "restoreBackup", id: m.id });
    expect(out.status).toBe(200);
    expect(Ledger.fromJSON(out.json.data).getExpense("e1").note).toBe("Celine's birthday");
  });
});
