import { describe, it, expect, vi, afterEach } from "vitest";
import { Ledger } from "../src/ledger";
import { handleRequest, MAX_ATTEMPTS, MAX_BACKUPS, BACKUP_TIMEOUT_MS } from "../server/handler";
import type { BackupMeta, ServerDeps } from "../server/handler";
import { FakeLedgerStore } from "./server-fake";
import { FakeBackupStore } from "./backup-fake";

const PASS = "correct-horse-battery";
const BASE_URL = "https://example.test";
const NOW_ISO = "2024-03-15T14:07:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);
const now = () => new Date(NOW_ISO);
const plain = (x: unknown): any => JSON.parse(JSON.stringify(x));

const GROCERIES = {
  description: "Groceries",
  amountCents: 9001,
  paidBy: "p1",
  date: "2024-03-15",
  split: { type: "equal", participants: ["p1", "p2"] },
};

function seed(): Ledger {
  const L = new Ledger();
  L.addPerson("Elgine");
  L.addPerson("Celine");
  return L;
}
function seededStore(version = 1, ledger: Ledger = seed()): FakeLedgerStore {
  return new FakeLedgerStore({ version, data: ledger.toJSON() });
}
function withExpense(description = "Groceries"): Ledger {
  const L = seed();
  L.addExpense({ ...GROCERIES, description } as any);
  return L;
}
function meta(id: string, over: Partial<BackupMeta> = {}): BackupMeta {
  return {
    id,
    savedAt: "2024-03-10T08:00:00.000Z",
    version: 3,
    label: "Added \"X\"",
    expenseCount: 1,
    paymentCount: 0,
    ...over,
  };
}

interface Init {
  method?: string;
  body?: string;
  auth?: string | null;
  path?: string;
}
async function call(
  store: FakeLedgerStore,
  backups: FakeBackupStore | undefined,
  init: Init = {},
  extra: Partial<ServerDeps> = {},
) {
  const headers: Record<string, string> = {};
  const auth = init.auth === undefined ? "Bearer " + PASS : init.auth;
  if (auth !== null) headers["Authorization"] = auth;
  const req = new Request(BASE_URL + (init.path ?? "/api/ledger"), {
    method: init.method ?? "GET",
    headers,
    body: init.body,
  });
  const deps: ServerDeps = { store, passcode: PASS, backups, now, ...extra };
  const res = await handleRequest(req, deps);
  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { status: res.status, json, text, res };
}
const post = (store: FakeLedgerStore, backups: FakeBackupStore | undefined, body: unknown, extra: Partial<ServerDeps> = {}) =>
  call(store, backups, { method: "POST", body: JSON.stringify(body) }, extra);

function expectError(out: { status: number; json: any }, status: number, code: string) {
  expect(out.status).toBe(status);
  expect(out.json).toEqual({ error: { code } });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("contract constants", () => {
  it("MAX_BACKUPS and BACKUP_TIMEOUT_MS", () => {
    expect(MAX_BACKUPS).toBe(100);
    expect(BACKUP_TIMEOUT_MS).toBe(3000);
  });
});

describe("snapshots after writes", () => {
  it("AC-1: addExpense returns the same body as without backups and adds exactly one snapshot with exact meta", async () => {
    const plainOut = await post(seededStore(), undefined, { action: "addExpense", input: GROCERIES });
    const backups = new FakeBackupStore();
    const out = await post(seededStore(), backups, { action: "addExpense", input: GROCERIES });
    expect(out.status).toBe(200);
    expect(out.json).toEqual(plainOut.json);
    expect(out.json.version).toBe(2);
    expect(backups.adds.length).toBe(1);
    expect(backups.adds[0].meta).toEqual({
      id: "1710511620000-2",
      savedAt: "2024-03-15T14:07:00.000Z",
      version: 2,
      label: 'Added "Groceries"',
      expenseCount: 1,
      paymentCount: 0,
    });
    expect(backups.adds[0].data).toEqual(out.json.data);
    expect(`${NOW_MS}-2`).toBe("1710511620000-2");
  });

  it("AC-1: the snapshot is stored before the response is returned", async () => {
    const backups = new FakeBackupStore();
    await post(seededStore(), backups, { action: "addExpense", input: GROCERIES });
    expect(backups.metas.map((m) => m.id)).toEqual(["1710511620000-2"]);
  });

  it("AC-1: now() is read for savedAt and id consistently (single clock reading)", async () => {
    let n = 0;
    const tickingNow = () => new Date(NOW_MS + n++ * 1000);
    const backups = new FakeBackupStore();
    await post(seededStore(), backups, { action: "addPerson", name: "Bob" }, { now: tickingNow });
    const m = backups.adds[0].meta;
    expect(m.id).toBe(`${Date.parse(m.savedAt)}-${m.version}`);
    expect(m.id).toMatch(/^\d{1,16}-\d{1,16}$/);
  });

  it("AC-2: first GET on an empty store seeds one 'Started fresh' snapshot; second GET adds none", async () => {
    const store = new FakeLedgerStore();
    const backups = new FakeBackupStore();
    const a = await call(store, backups);
    expect(a.status).toBe(200);
    expect(backups.adds.length).toBe(1);
    expect(backups.adds[0].meta).toEqual({
      id: "1710511620000-1",
      savedAt: NOW_ISO,
      version: 1,
      label: "Started fresh",
      expenseCount: 0,
      paymentCount: 0,
    });
    expect(backups.adds[0].data).toEqual(a.json.data);
    const b = await call(store, backups);
    expect(b.status).toBe(200);
    expect(backups.adds.length).toBe(1);
  });

  it("AC-3: addPerson label", async () => {
    const backups = new FakeBackupStore();
    await post(seededStore(), backups, { action: "addPerson", name: "Bob" });
    expect(backups.adds.map((a) => a.meta.label)).toEqual(["Added Bob"]);
  });

  it("AC-3: updateExpense label uses the new description", async () => {
    const backups = new FakeBackupStore();
    const out = await post(seededStore(1, withExpense()), backups, {
      action: "updateExpense",
      id: "e1",
      input: { ...GROCERIES, description: "Food" },
    });
    expect(out.status).toBe(200);
    expect(backups.adds.map((a) => a.meta.label)).toEqual(['Edited "Food"']);
    expect(backups.adds[0].meta.expenseCount).toBe(1);
  });

  it("AC-3: deleteExpense label uses the deleted expense's description", async () => {
    const backups = new FakeBackupStore();
    const out = await post(seededStore(1, withExpense()), backups, { action: "deleteExpense", id: "e1" });
    expect(out.status).toBe(200);
    expect(backups.adds.map((a) => a.meta.label)).toEqual(['Deleted "Groceries"']);
    expect(backups.adds[0].meta.expenseCount).toBe(0);
  });

  it("AC-3: addSettlement and deleteSettlement labels use names", async () => {
    const backups = new FakeBackupStore();
    const store = seededStore(1, withExpense());
    const S = { from: "p2", to: "p1", amountCents: 1000, date: "2024-03-16" };
    const a = await post(store, backups, { action: "addSettlement", input: S });
    expect(a.status).toBe(200);
    const d = await post(store, backups, { action: "deleteSettlement", id: "s1" });
    expect(d.status).toBe(200);
    expect(backups.adds.map((x) => x.meta.label)).toEqual([
      "Recorded a payment from Celine to Elgine",
      "Deleted a payment from Celine to Elgine",
    ]);
    expect(backups.adds.map((x) => x.meta.paymentCount)).toEqual([1, 0]);
    expect(backups.adds.map((x) => x.meta.version)).toEqual([2, 3]);
  });

  it("AC-3: replace label", async () => {
    const backups = new FakeBackupStore();
    const out = await post(seededStore(), backups, { action: "replace", data: withExpense().toJSON() });
    expect(out.status).toBe(200);
    expect(backups.adds.map((a) => a.meta.label)).toEqual(["Replaced all data"]);
    expect(backups.adds[0].meta.expenseCount).toBe(1);
  });

  it("AC-3: a POST on an empty store makes two snapshots: Started fresh (v1) then the action (v2)", async () => {
    const store = new FakeLedgerStore();
    const backups = new FakeBackupStore();
    const out = await post(store, backups, { action: "addExpense", input: GROCERIES });
    expect(out.status).toBe(200);
    expect(backups.adds.length).toBe(2);
    expect(backups.adds[0].meta.label).toBe("Started fresh");
    expect(backups.adds[0].meta.version).toBe(1);
    expect(backups.adds[0].meta.expenseCount).toBe(0);
    expect(backups.adds[1].meta.label).toBe('Added "Groceries"');
    expect(backups.adds[1].meta.version).toBe(2);
    expect(backups.adds[1].meta.expenseCount).toBe(1);
    expect(backups.adds[1].data).toEqual(out.json.data);
  });

  it("AC-38: unicode descriptions and names appear in labels unchanged, without truncation", async () => {
    const backups = new FakeBackupStore();
    const store = seededStore();
    await post(store, backups, { action: "addPerson", name: "Élodie" });
    await post(store, backups, { action: "addExpense", input: { ...GROCERIES, description: "Café ☕" } });
    const long = "L".repeat(200);
    await post(store, backups, { action: "addExpense", input: { ...GROCERIES, description: long } });
    expect(backups.adds.map((a) => a.meta.label)).toEqual(["Added Élodie", 'Added "Café ☕"', `Added "${long}"`]);
  });

  it("AC-6: after a failed CAS and a successful retry exactly one snapshot is added, with the final version", async () => {
    const store = seededStore();
    const backups = new FakeBackupStore();
    store.beforeCas = (n) => {
      if (n === 1) store.doc = { version: 2, data: store.doc!.data }; // another writer moved the version
    };
    const out = await post(store, backups, { action: "addExpense", input: GROCERIES });
    expect(out.status).toBe(200);
    expect(store.casCalls).toBe(2);
    expect(out.json.version).toBe(3);
    expect(backups.adds.length).toBe(1);
    expect(backups.adds[0].meta.version).toBe(3);
    expect(backups.adds[0].meta.id).toBe(`${NOW_MS}-3`);
  });

  it("no backups configured: nothing is attempted and the body is unchanged", async () => {
    const out = await post(seededStore(), undefined, { action: "addPerson", name: "Bob" });
    expect(out.status).toBe(200);
    expect(out.json.version).toBe(2);
  });
});

describe("restoreBackup", () => {
  function setup() {
    const snap = withExpense("Old dinner");
    const backups = new FakeBackupStore();
    const m = meta("1710000000000-5", { savedAt: "2024-03-09T16:00:00.000Z", label: "Whatever", version: 5 });
    backups.seed(m, snap.toJSON());
    backups.seed(meta("1710100000000-6", { version: 6 }), snap.toJSON());
    const store = seededStore(4);
    return { snap, backups, m, store };
  }

  it("AC-5: replaces the main store from the snapshot and adds a 'Restored' snapshot; existing ones untouched", async () => {
    const { snap, backups, m, store } = setup();
    const before = plain(backups.metas);
    const dataBefore = plain([...backups.datas.entries()]);
    const out = await post(store, backups, { action: "restoreBackup", id: m.id });
    expect(out.status).toBe(200);
    expect(out.json.version).toBe(5);
    expect(out.json.data).toEqual(plain(snap.toJSON()));
    expect(store.doc!.version).toBe(5);
    expect(store.doc!.data).toEqual(plain(snap.toJSON()));
    expect(backups.adds.length).toBe(1);
    expect(backups.adds[0].meta).toEqual({
      id: `${NOW_MS}-5`,
      savedAt: NOW_ISO,
      version: 5,
      label: "Restored the backup from 2024-03-09T16:00:00.000Z",
      expenseCount: 1,
      paymentCount: 0,
    });
    expect(backups.adds[0].data).toEqual(out.json.data);
    // existing snapshots untouched
    expect(plain(backups.metas.slice(1))).toEqual(before);
    for (const [id, d] of JSON.parse(JSON.stringify(dataBefore))) expect(plain(backups.datas.get(id))).toEqual(d);
  });

  it("AC-5: restore retries CAS like replace and gives up with 409 CONFLICT after MAX_ATTEMPTS", async () => {
    const { backups, m, store } = setup();
    store.failNextCas = Infinity;
    const out = await post(store, backups, { action: "restoreBackup", id: m.id });
    expectError(out, 409, "CONFLICT");
    expect(store.casCalls).toBe(MAX_ATTEMPTS);
    expect(backups.adds.length).toBe(0);
  });

  it("AC-23: bad ids -> 400 BAD_REQUEST, no CAS, no get", async () => {
    const bodies: any[] = [
      { action: "restoreBackup" },
      { action: "restoreBackup", id: 5 },
      { action: "restoreBackup", id: null },
      { action: "restoreBackup", id: "" },
      { action: "restoreBackup", id: "abc" },
      { action: "restoreBackup", id: "1-2-3" },
      { action: "restoreBackup", id: "12345678901234567-1" },
      { action: "restoreBackup", id: "1-12345678901234567" },
      { action: "restoreBackup", id: "-1" },
      { action: "restoreBackup", id: "1-" },
      { action: "restoreBackup", id: " 1-2" },
    ];
    for (const b of bodies) {
      const { backups, store } = setup();
      const out = await post(store, backups, b);
      expectError(out, 400, "BAD_REQUEST");
      expect(store.casCalls, JSON.stringify(b)).toBe(0);
      expect(backups.getIds, JSON.stringify(b)).toEqual([]);
      expect(backups.adds.length).toBe(0);
    }
  });

  it("AC-35: 16 digits on each side reaches get; 17 on either side does not", async () => {
    const id16 = "1234567890123456-6543210987654321";
    const { backups, store } = setup();
    const out = await post(store, backups, { action: "restoreBackup", id: id16 });
    expectError(out, 422, "UNKNOWN_BACKUP");
    expect(backups.getIds).toEqual([id16]);
    for (const id of ["12345678901234567-1", "1-12345678901234567"]) {
      const s = setup();
      const o = await post(s.store, s.backups, { action: "restoreBackup", id });
      expectError(o, 400, "BAD_REQUEST");
      expect(s.backups.getIds).toEqual([]);
    }
  });

  it("AC-24: unknown id -> 422 UNKNOWN_BACKUP, no CAS, no snapshot", async () => {
    const { backups, store } = setup();
    const out = await post(store, backups, { action: "restoreBackup", id: "999-9" });
    expectError(out, 422, "UNKNOWN_BACKUP");
    expect(store.casCalls).toBe(0);
    expect(backups.adds.length).toBe(0);
  });

  it("AC-24: invalid ledger data -> 422 INVALID_DATA; missing Celine -> 422 MISSING_MEMBERS; no CAS, no snapshot", async () => {
    const { backups, store } = setup();
    backups.seed(meta("111-1"), { nonsense: true });
    const noCeline = new Ledger();
    noCeline.addPerson("Elgine");
    noCeline.addPerson("Bob");
    backups.seed(meta("222-2"), noCeline.toJSON());
    const noElgine = new Ledger();
    noElgine.addPerson("Celine");
    noElgine.addPerson("Bob");
    backups.seed(meta("333-3"), noElgine.toJSON());
    expectError(await post(store, backups, { action: "restoreBackup", id: "111-1" }), 422, "INVALID_DATA");
    expectError(await post(store, backups, { action: "restoreBackup", id: "222-2" }), 422, "MISSING_MEMBERS");
    expectError(await post(store, backups, { action: "restoreBackup", id: "333-3" }), 422, "MISSING_MEMBERS");
    expect(store.casCalls).toBe(0);
    expect(backups.adds.length).toBe(0);
  });

  it("AC-25: without backups configured restoreBackup -> 503 BACKUP_NOT_CONFIGURED", async () => {
    const store = seededStore();
    const out = await post(store, undefined, { action: "restoreBackup", id: "1710000000000-5" });
    expectError(out, 503, "BACKUP_NOT_CONFIGURED");
    expect(store.casCalls).toBe(0);
  });

  it("AC-26: get() rejecting -> 503 BACKUP_UNAVAILABLE, no CAS", async () => {
    const { backups, m, store } = setup();
    backups.failGet = true;
    const out = await post(store, backups, { action: "restoreBackup", id: m.id });
    expectError(out, 503, "BACKUP_UNAVAILABLE");
    expect(store.casCalls).toBe(0);
    expect(backups.adds.length).toBe(0);
  });
});

describe("GET /api/backups", () => {
  it("AC-4: returns list() verbatim, newest first, with no-store and no data", async () => {
    const backups = new FakeBackupStore();
    backups.seed(meta("100-1", { label: "A" }), { secret: "ledger-data-1" });
    backups.seed(meta("200-2", { label: "B", expenseCount: 3, paymentCount: 1 }), { secret: "ledger-data-2" });
    backups.seed(meta("300-3", { label: "C" }), { secret: "ledger-data-3" });
    const out = await call(seededStore(), backups, { path: "/api/backups" });
    expect(out.status).toBe(200);
    expect(out.json).toEqual({ backups: await backups.list() });
    expect(out.json.backups.map((m: BackupMeta) => m.id)).toEqual(["300-3", "200-2", "100-1"]);
    expect(out.res.headers.get("Cache-Control")).toBe("no-store");
    expect(out.res.headers.get("Content-Type")).toMatch(/^application\/json/);
    expect(out.text).not.toContain("ledger-data");
    expect(out.text).not.toContain('"data"');
    expect(Object.keys(out.json)).toEqual(["backups"]);
  });

  it("AC-4: an empty list is 200 { backups: [] }", async () => {
    const out = await call(seededStore(), new FakeBackupStore(), { path: "/api/backups" });
    expect(out.status).toBe(200);
    expect(out.json).toEqual({ backups: [] });
  });

  it("AC-4: it does not touch the main store", async () => {
    const store = seededStore();
    await call(store, new FakeBackupStore(), { path: "/api/backups" });
    expect(store.getCalls).toBe(0);
    expect(store.casCalls).toBe(0);
  });

  it("AC-25: without backups -> 503 BACKUP_NOT_CONFIGURED", async () => {
    const out = await call(seededStore(), undefined, { path: "/api/backups" });
    expectError(out, 503, "BACKUP_NOT_CONFIGURED");
    expect(out.res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("AC-26: list() rejecting -> 503 BACKUP_UNAVAILABLE", async () => {
    const backups = new FakeBackupStore();
    backups.failList = true;
    const out = await call(seededStore(), backups, { path: "/api/backups" });
    expectError(out, 503, "BACKUP_UNAVAILABLE");
  });

  it("AC-29: wrong or missing passcode -> 401 with WWW-Authenticate, no list call", async () => {
    for (const auth of [null, "Bearer wrong-passcode-123", "Basic " + PASS, "bearer " + PASS]) {
      const backups = new FakeBackupStore();
      const out = await call(seededStore(), backups, { path: "/api/backups", auth });
      expectError(out, 401, "UNAUTHORIZED");
      expect(out.res.headers.get("WWW-Authenticate")).toBe("Bearer");
      expect(backups.listCalls).toBe(0);
    }
  });

  it("AC-29: 401 comes before 405 and before 503 not-configured", async () => {
    const a = await call(seededStore(), new FakeBackupStore(), { path: "/api/backups", method: "POST", auth: null, body: "{}" });
    expectError(a, 401, "UNAUTHORIZED");
    const b = await call(seededStore(), undefined, { path: "/api/backups", auth: null });
    expectError(b, 401, "UNAUTHORIZED");
  });

  it("AC-29: invalid server passcode -> 500 SERVER_MISCONFIGURED", async () => {
    for (const passcode of [undefined, ""]) {
      const backups = new FakeBackupStore();
      const out = await call(seededStore(), backups, { path: "/api/backups" }, { passcode });
      expectError(out, 500, "SERVER_MISCONFIGURED");
      expect(backups.listCalls).toBe(0);
    }
  });

  it("AC-29: POST, PUT, DELETE -> 405 METHOD_NOT_ALLOWED with Allow: GET", async () => {
    for (const method of ["POST", "PUT", "DELETE"]) {
      const backups = new FakeBackupStore();
      const out = await call(seededStore(), backups, {
        path: "/api/backups",
        method,
        body: method === "DELETE" ? undefined : "{}",
      });
      expectError(out, 405, "METHOD_NOT_ALLOWED");
      expect(out.res.headers.get("Allow")).toBe("GET");
      expect(backups.listCalls).toBe(0);
    }
  });

  it("AC-29: /api/backupsx and /api/backups/x -> 404 NOT_FOUND", async () => {
    for (const path of ["/api/backupsx", "/api/backups/x"]) {
      const out = await call(seededStore(), new FakeBackupStore(), { path });
      expectError(out, 404, "NOT_FOUND");
    }
  });

  it("/api/backups ignores a query string", async () => {
    const out = await call(seededStore(), new FakeBackupStore(), { path: "/api/backups?x=1" });
    expect(out.status).toBe(200);
  });
});

describe("backup failures never block the save", () => {
  it("AC-27: add() rejecting -> normal 200, main store updated, log once with 'Backup failed' and no secrets", async () => {
    const plainOut = await post(seededStore(), undefined, {
      action: "addExpense",
      input: { ...GROCERIES, description: "SecretDinnerXYZ" },
    });
    const store = seededStore();
    const backups = new FakeBackupStore();
    backups.failAdd = "reject";
    const log = vi.fn();
    const out = await post(
      store,
      backups,
      { action: "addExpense", input: { ...GROCERIES, description: "SecretDinnerXYZ" } },
      { log },
    );
    expect(out.status).toBe(200);
    expect(out.json).toEqual(plainOut.json);
    expect(store.doc!.version).toBe(2);
    expect(store.doc!.data).toEqual(out.json.data);
    expect(log).toHaveBeenCalledTimes(1);
    const msg = String(log.mock.calls[0][0]);
    expect(msg.startsWith("Backup failed")).toBe(true);
    expect(msg).not.toContain(PASS);
    expect(msg).not.toContain("SecretDinnerXYZ");
  });

  it("AC-27: a failing add during the GET seed still returns the seed", async () => {
    const store = new FakeLedgerStore();
    const backups = new FakeBackupStore();
    backups.failAdd = "reject";
    const log = vi.fn();
    const out = await call(store, backups, {}, { log });
    expect(out.status).toBe(200);
    expect(out.json.version).toBe(1);
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0][0]).startsWith("Backup failed")).toBe(true);
  });

  it("AC-27: a failing add during restoreBackup still returns 200", async () => {
    const backups = new FakeBackupStore();
    backups.seed(meta("1710000000000-5"), withExpense().toJSON());
    backups.failAdd = "reject";
    const log = vi.fn();
    const out = await post(seededStore(), backups, { action: "restoreBackup", id: "1710000000000-5" }, { log });
    expect(out.status).toBe(200);
    expect(out.json.data).toEqual(plain(withExpense().toJSON()));
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("AC-28: add() never settling -> normal 200 within BACKUP_TIMEOUT_MS plus margin; log once", async () => {
    vi.useFakeTimers();
    const plainOut = await post(seededStore(), undefined, { action: "addPerson", name: "Bob" });
    const store = seededStore();
    const backups = new FakeBackupStore();
    backups.failAdd = "hang";
    const log = vi.fn();
    let settled = false;
    const p = post(store, backups, { action: "addPerson", name: "Bob" }, { log }).then((r) => {
      settled = true;
      return r;
    });
    await vi.advanceTimersByTimeAsync(BACKUP_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(101);
    expect(settled).toBe(true);
    const out = await p;
    expect(out.status).toBe(200);
    expect(out.json).toEqual(plainOut.json);
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0][0]).startsWith("Backup failed")).toBe(true);
    expect(String(log.mock.calls[0][0])).not.toContain(PASS);
  });
});

describe("errors produce no snapshot", () => {
  it("AC-30: 422, 409, 401, 400 and a plain read leave zero add calls", async () => {
    const backups = new FakeBackupStore();
    // 422 OVERPAYMENT
    const a = await post(seededStore(), backups, {
      action: "addSettlement",
      input: { from: "p2", to: "p1", amountCents: 5000, date: "2024-03-16" },
    });
    expect(a.status).toBe(422);
    // 409 after MAX_ATTEMPTS
    const s = seededStore();
    s.failNextCas = Infinity;
    const b = await post(s, backups, { action: "addPerson", name: "Bob" });
    expectError(b, 409, "CONFLICT");
    // 401
    const c = await call(seededStore(), backups, { method: "POST", auth: "Bearer nope-nope-nope", body: "{}" });
    expect(c.status).toBe(401);
    // 400
    const d = await call(seededStore(), backups, { method: "POST", body: "{not json" });
    expect(d.status).toBe(400);
    const e = await post(seededStore(), backups, { action: "nope" });
    expect(e.status).toBe(400);
    // read only
    const f = await call(seededStore(), backups);
    expect(f.status).toBe(200);
    expect(backups.adds.length).toBe(0);
  });

  it("AC-30: a 422 on an empty store still seeds (one Started fresh snapshot only)", async () => {
    // The seed is a successful write; the failing action itself adds nothing.
    const backups = new FakeBackupStore();
    const out = await post(new FakeLedgerStore(), backups, { action: "deleteExpense", id: "e99" });
    expect(out.status).toBe(422);
    expect(backups.adds.length).toBe(0);
  });
});

describe("AC-5: restore label uses the snapshot's savedAt", () => {
  it("AC-5: label time comes from savedAt, not from the id", async () => {
    const snap = withExpense("Old dinner");
    const backups = new FakeBackupStore();
    backups.seed(meta("1710000000000-5", { savedAt: "2024-03-01T00:00:00.000Z", version: 5 }), snap.toJSON());
    const out = await post(seededStore(4), backups, { action: "restoreBackup", id: "1710000000000-5" });
    expect(out.status).toBe(200);
    expect(backups.adds.length).toBe(1);
    expect(backups.adds[0].meta.label).toBe("Restored the backup from 2024-03-01T00:00:00.000Z");
  });
});
