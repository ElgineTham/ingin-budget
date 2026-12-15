import { describe, it, expect, vi, afterEach } from "vitest";
import { Ledger } from "../src/ledger";
import { createApi } from "../src/ui/api";
import type { BackupMeta } from "../src/ui/api";
import { messageFor } from "../src/ui/messages";
import { memStore } from "./ui-store";

const PASS = "correct-horse-battery";

const META_A: BackupMeta = {
  id: "1710511620000-2",
  savedAt: "2024-03-15T14:07:00.000Z",
  version: 2,
  label: 'Added "Groceries"',
  expenseCount: 1,
  paymentCount: 0,
};
const META_B: BackupMeta = {
  id: "1710400000000-1",
  savedAt: "2024-03-14T07:06:40.000Z",
  version: 1,
  label: "Started fresh",
  expenseCount: 0,
  paymentCount: 0,
};

function jsonRes(status: number, body: unknown): Response {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
function ledger(): Ledger {
  const L = new Ledger();
  L.addPerson("Elgine");
  L.addPerson("Celine");
  return L;
}
function make(handler: (...a: any[]) => any, opts: { passcode?: string | null } = {}) {
  const fetchMock = vi.fn(handler);
  const api = createApi({ fetch: fetchMock as any, passcodeStore: memStore() as any });
  if (opts.passcode !== null) api.setPasscode(opts.passcode ?? PASS);
  return { api, fetchMock };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("listBackups", () => {
  it("AC-10: GET /api/backups with bearer header and an abort signal; ok with backups in the same order", async () => {
    const { api, fetchMock } = make(async () => jsonRes(200, { backups: [META_A, META_B] }));
    const r = await api.listBackups();
    expect(r).toEqual({ ok: true, backups: [META_A, META_B] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, any];
    expect(url).toBe("/api/backups");
    expect(init.method).toBe("GET");
    expect(init.headers).toEqual({ Authorization: "Bearer " + PASS });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("AC-10: an empty list is ok", async () => {
    const { api } = make(async () => jsonRes(200, { backups: [] }));
    expect(await api.listBackups()).toEqual({ ok: true, backups: [] });
  });

  it("AC-10: baseUrl is prepended", async () => {
    const fetchMock = vi.fn(async () => jsonRes(200, { backups: [] }));
    const api = createApi({ fetch: fetchMock as any, passcodeStore: memStore() as any, baseUrl: "https://x.test" });
    api.setPasscode(PASS);
    await api.listBackups();
    expect((fetchMock.mock.calls[0] as any[])[0]).toBe("https://x.test/api/backups");
  });

  it("AC-10: without a stored passcode -> UNAUTHORIZED and no fetch", async () => {
    const { api, fetchMock } = make(async () => jsonRes(200, { backups: [] }), { passcode: null });
    expect(await api.listBackups()).toEqual({ ok: false, code: "UNAUTHORIZED" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("AC-31: 401 -> UNAUTHORIZED", async () => {
    const { api } = make(async () => jsonRes(401, { error: { code: "UNAUTHORIZED" } }));
    expect(await api.listBackups()).toEqual({ ok: false, code: "UNAUTHORIZED" });
  });

  it("AC-31: 503 with a backup code maps to that code; other 503 and 500 -> SERVER_ERROR", async () => {
    for (const code of ["BACKUP_NOT_CONFIGURED", "BACKUP_UNAVAILABLE"]) {
      const { api } = make(async () => jsonRes(503, { error: { code } }));
      expect(await api.listBackups()).toEqual({ ok: false, code });
    }
    for (const [status, body] of [
      [503, { error: { code: "STORE_UNAVAILABLE" } }],
      [503, "not json"],
      [500, { error: { code: "SERVER_MISCONFIGURED" } }],
      [404, {}],
    ] as [number, unknown][]) {
      const { api } = make(async () => jsonRes(status, body));
      expect(await api.listBackups(), `${status} ${JSON.stringify(body)}`).toEqual({ ok: false, code: "SERVER_ERROR" });
    }
  });

  it("AC-31: a thrown fetch -> NETWORK", async () => {
    const { api } = make(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await api.listBackups()).toEqual({ ok: false, code: "NETWORK" });
  });

  it("AC-31: a never-settling fetch is pending at 14999 ms and NETWORK at 15000 ms", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const { api } = make((_u: string, init: any) => {
      signal = init.signal;
      return new Promise(() => {});
    });
    const p = api.listBackups();
    let settled = false;
    p.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(14999);
    expect(settled).toBe(false);
    expect(signal!.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toEqual({ ok: false, code: "NETWORK" });
    expect(signal!.aborted).toBe(true);
  });

  it("AC-31: malformed 200 bodies -> SERVER_ERROR", async () => {
    const bad: unknown[] = [
      "not json at all",
      null,
      [],
      {},
      { backups: null },
      { backups: "x" },
      { backups: {} },
      { backups: [null] },
      { backups: ["x"] },
      { backups: [{}] },
      { data: [META_A] },
      { backups: [META_A, { ...META_B, id: undefined }] },
      { backups: [{ ...META_A, id: 5 }] },
      { backups: [{ ...META_A, savedAt: 5 }] },
      { backups: [{ ...META_A, version: "2" }] },
      { backups: [{ ...META_A, label: null }] },
      { backups: [{ ...META_A, expenseCount: "1" }] },
      { backups: [{ ...META_A, paymentCount: undefined }] },
    ];
    for (const body of bad) {
      const { api } = make(async () => jsonRes(200, body as any));
      expect(await api.listBackups(), JSON.stringify(body)).toEqual({ ok: false, code: "SERVER_ERROR" });
    }
  });
});

describe("act restoreBackup", () => {
  it("AC-11: sends the exact JSON body and maps 200", async () => {
    const L = ledger();
    const action = { action: "restoreBackup", id: "1710511620000-2" } as const;
    const { api, fetchMock } = make(async () => jsonRes(200, { version: 5, data: L.toJSON() }));
    const r = await api.act(action);
    const [url, init] = fetchMock.mock.calls[0] as [string, any];
    expect(url).toBe("/api/ledger");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify(action));
    expect(init.headers).toEqual({ Authorization: "Bearer " + PASS, "Content-Type": "application/json" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.version).toBe(5);
      expect(r.ledger).toBeInstanceOf(Ledger);
      expect(JSON.parse(JSON.stringify(r.ledger.toJSON()))).toEqual(JSON.parse(JSON.stringify(L.toJSON())));
    }
  });

  it("response mapping: 422 UNKNOWN_BACKUP; 503 backup codes; other 503 -> SERVER_ERROR", async () => {
    const act = { action: "restoreBackup", id: "1-1" } as const;
    const cases: [number, string, string][] = [
      [422, "UNKNOWN_BACKUP", "UNKNOWN_BACKUP"],
      [503, "BACKUP_UNAVAILABLE", "BACKUP_UNAVAILABLE"],
      [503, "BACKUP_NOT_CONFIGURED", "BACKUP_NOT_CONFIGURED"],
      [503, "STORE_UNAVAILABLE", "SERVER_ERROR"],
      [422, "INVALID_DATA", "INVALID_DATA"],
      [422, "MISSING_MEMBERS", "MISSING_MEMBERS"],
    ];
    for (const [status, code, want] of cases) {
      const { api } = make(async () => jsonRes(status, { error: { code } }));
      expect(await api.act(act), `${status} ${code}`).toEqual({ ok: false, code: want });
    }
  });
});

describe("messages", () => {
  it("new message texts", () => {
    expect(messageFor("UNKNOWN_BACKUP" as any)).toBe("That backup no longer exists.");
    expect(messageFor("BACKUP_UNAVAILABLE" as any)).toBe("Can't reach the backup database. Try again.");
    expect(messageFor("BACKUP_NOT_CONFIGURED" as any)).toBe("Backups aren't set up on the server yet.");
    expect(messageFor("SAVE_FAILED" as any)).toBe("Couldn't save on this device.");
  });
});
