import { describe, it, expect, vi, afterEach } from "vitest";
import { Ledger } from "../src/ledger";
import { createApi, isValidPasscode, PASSCODE_KEY, CACHE_KEY } from "../src/ui/api";
import { memStore } from "./ui-store";

const PASS = "correct-horse-battery";

function ledger(): Ledger {
  const L = new Ledger();
  L.addPerson("Elgine");
  L.addPerson("Celine");
  L.addExpense({
    description: "Dinner",
    amountCents: 4550,
    paidBy: "p1",
    date: "2024-03-15",
    split: { type: "equal", participants: ["p1", "p2"] },
  });
  return L;
}
const plain = (x: unknown): any => JSON.parse(JSON.stringify(x));

function jsonRes(status: number, body: unknown): Response {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
function okRes(version: number, L: Ledger = ledger()): Response {
  return jsonRes(200, { version, data: L.toJSON() });
}

function make(handler: (...a: any[]) => any, opts: { passcode?: string | null; baseUrl?: string } = {}) {
  const fetchMock = vi.fn(handler);
  const passcodeStore = memStore();
  const api = createApi({ fetch: fetchMock as any, passcodeStore: passcodeStore as any, baseUrl: opts.baseUrl });
  if (opts.passcode !== null) api.setPasscode(opts.passcode ?? PASS);
  return { api, fetchMock, passcodeStore };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("constants", () => {
  it("storage keys", () => {
    expect(PASSCODE_KEY).toBe("ingin-budget:passcode");
    expect(CACHE_KEY).toBe("ingin-budget:cache:v1");
  });
});

describe("client api: passcode storage", () => {
  it("AC-31: hasPasscode / setPasscode / clearPasscode", () => {
    const passcodeStore = memStore();
    const api = createApi({ fetch: vi.fn() as any, passcodeStore: passcodeStore as any });
    expect(api.hasPasscode()).toBe(false);
    api.setPasscode(PASS);
    expect(api.hasPasscode()).toBe(true);
    expect(passcodeStore.getItem("ingin-budget:passcode")).toBe(PASS);
    api.clearPasscode();
    expect(api.hasPasscode()).toBe(false);
    expect(passcodeStore.getItem("ingin-budget:passcode")).toBeNull();
    expect(passcodeStore.map.has("ingin-budget:passcode")).toBe(false);
  });

  it("AC-31: setPasscode does not validate; empty stored string is not a passcode", () => {
    const passcodeStore = memStore();
    const api = createApi({ fetch: vi.fn() as any, passcodeStore: passcodeStore as any });
    api.setPasscode("x");
    expect(api.hasPasscode()).toBe(true);
    expect(passcodeStore.getItem(PASSCODE_KEY)).toBe("x");
    api.setPasscode("");
    expect(api.hasPasscode()).toBe(false);
  });

  it("AC-31: a passcode already in the store is seen by a new api", () => {
    const passcodeStore = memStore();
    passcodeStore.setItem(PASSCODE_KEY, PASS);
    const api = createApi({ fetch: vi.fn() as any, passcodeStore: passcodeStore as any });
    expect(api.hasPasscode()).toBe(true);
  });
});

describe("isValidPasscode", () => {
  it("AC-32: length and character boundaries", () => {
    expect(isValidPasscode(PASS)).toBe(true);
    expect(isValidPasscode("a".repeat(12))).toBe(true);
    expect(isValidPasscode("a".repeat(100))).toBe(true);
    expect(isValidPasscode("a".repeat(11))).toBe(false);
    expect(isValidPasscode("a".repeat(101))).toBe(false);
    expect(isValidPasscode("")).toBe(false);
    expect(isValidPasscode("abcdefghijk" + "é")).toBe(false);
    expect(isValidPasscode("abcdefghijk" + "💕")).toBe(false);
    expect(isValidPasscode("abcdefghijk\t")).toBe(false);
    expect(isValidPasscode("abcdefghijk\n")).toBe(false);
    expect(isValidPasscode("a b c d e f g h")).toBe(true);
    expect(isValidPasscode(" ".repeat(12))).toBe(true);
    expect(isValidPasscode("~".repeat(12))).toBe(true);
    expect(isValidPasscode("abcdefghijk\x7f")).toBe(false);
    expect(isValidPasscode("abcdefghijk\x1f")).toBe(false);
  });
});

describe("client api: requests", () => {
  it("AC-33: load() issues one GET with bearer header and an AbortSignal; maps a 200", async () => {
    const L = ledger();
    const { api, fetchMock } = make(async () => okRes(3, L));
    const r = await api.load();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, any];
    expect(url).toBe("/api/ledger");
    expect(init.method).toBe("GET");
    expect(init.headers).toEqual({ Authorization: "Bearer " + PASS });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.signal.aborted).toBe(false);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.version).toBe(3);
      expect(r.ledger).toBeInstanceOf(Ledger);
      expect(plain(r.ledger.toJSON())).toEqual(plain(L.toJSON()));
    }
  });

  it("AC-34: act() issues one POST with JSON body", async () => {
    const L = ledger();
    const action = { action: "addPerson", name: "Bob" } as const;
    const { api, fetchMock } = make(async () => okRes(4, L));
    const r = await api.act(action);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, any];
    expect(url).toBe("/api/ledger");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ Authorization: "Bearer " + PASS, "Content-Type": "application/json" });
    expect(init.headers["Content-Type"]).toBe("application/json");
    expect(init.body).toBe(JSON.stringify(action));
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(r).toMatchObject({ ok: true, version: 4 });
    if (r.ok) expect(plain(r.ledger.toJSON())).toEqual(plain(L.toJSON()));
  });

  it("AC-34: act body is the exact JSON of a complex action", async () => {
    const action = {
      action: "addExpense",
      input: {
        description: "Dinner 💕",
        amountCents: 4550,
        paidBy: "p1",
        date: "2024-03-15",
        split: { type: "exact", shares: { p1: 1, p2: 4549 } },
        receiptUrl: "",
      },
    } as const;
    const { api, fetchMock } = make(async () => okRes(2));
    await api.act(action as any);
    expect((fetchMock.mock.calls[0][1] as any).body).toBe(JSON.stringify(action));
  });

  it("AC-35: baseUrl is prepended", async () => {
    const { api, fetchMock } = make(async () => okRes(1), { baseUrl: "https://x.test" });
    await api.load();
    await api.act({ action: "deleteExpense", id: "e1" });
    expect(fetchMock.mock.calls[0][0]).toBe("https://x.test/api/ledger");
    expect(fetchMock.mock.calls[1][0]).toBe("https://x.test/api/ledger");
  });
});

describe("client api: result mapping", () => {
  const LEDGER_CODES = [
    "INVALID_NAME", "DUPLICATE_NAME", "UNKNOWN_PERSON", "SAME_PERSON", "INVALID_DESCRIPTION", "INVALID_AMOUNT",
    "INVALID_DATE", "INVALID_URL", "INVALID_SPLIT", "INVALID_NOTE", "OVERPAYMENT", "UNKNOWN_EXPENSE",
    "UNKNOWN_SETTLEMENT", "INVALID_DATA", "MISSING_MEMBERS",
  ];

  it("AC-36: 401 -> UNAUTHORIZED", async () => {
    const { api } = make(async () => jsonRes(401, { error: { code: "UNAUTHORIZED" } }));
    expect(await api.load()).toEqual({ ok: false, code: "UNAUTHORIZED" });
    expect(await api.act({ action: "deleteExpense", id: "e1" })).toEqual({ ok: false, code: "UNAUTHORIZED" });
  });

  it("AC-36: 422 with a known code maps to that code (load and act)", async () => {
    for (const code of LEDGER_CODES) {
      const { api } = make(async () => jsonRes(422, { error: { code } }));
      expect(await api.act({ action: "deleteExpense", id: "e1" }), code).toEqual({ ok: false, code });
      expect(await api.load(), code).toEqual({ ok: false, code });
    }
  });

  it("AC-36: 422 with unknown code or non-JSON body -> SERVER_ERROR", async () => {
    for (const body of [{ error: { code: "WAT" } }, "not json at all", {}, { error: {} }, { error: "OVERPAYMENT" }]) {
      const { api } = make(async () => jsonRes(422, body as any));
      expect(await api.act({ action: "deleteExpense", id: "e1" })).toEqual({ ok: false, code: "SERVER_ERROR" });
    }
  });

  it("AC-36: other statuses -> SERVER_ERROR", async () => {
    for (const status of [400, 404, 405, 409, 413, 500, 503]) {
      const { api } = make(async () => jsonRes(status, { error: { code: "OVERPAYMENT" } }));
      expect(await api.load(), String(status)).toEqual({ ok: false, code: "SERVER_ERROR" });
      expect(await api.act({ action: "deleteExpense", id: "e1" }), String(status)).toEqual({
        ok: false,
        code: "SERVER_ERROR",
      });
    }
  });

  it("AC-37: malformed 200 responses -> SERVER_ERROR", async () => {
    const noCeline = new Ledger();
    noCeline.addPerson("Elgine");
    noCeline.addPerson("Bob");
    const bodies: unknown[] = [
      "not json",
      "",
      { data: ledger().toJSON() },
      { version: "3", data: ledger().toJSON() },
      { version: null, data: ledger().toJSON() },
      { version: 3, data: { nope: true } },
      { version: 3 },
      { version: 3, data: noCeline.toJSON() },
    ];
    for (const b of bodies) {
      const { api } = make(async () => jsonRes(200, b as any));
      expect(await api.load(), JSON.stringify(b)).toEqual({ ok: false, code: "SERVER_ERROR" });
      expect(await api.act({ action: "deleteExpense", id: "e1" })).toEqual({ ok: false, code: "SERVER_ERROR" });
    }
  });

  it("AC-37: version 0 is a valid number", async () => {
    const { api } = make(async () => okRes(0));
    const r = await api.load();
    expect(r).toMatchObject({ ok: true, version: 0 });
  });

  it("AC-38: fetch throwing synchronously or rejecting -> NETWORK, never rejects", async () => {
    const sync = make(() => {
      throw new TypeError("boom");
    });
    expect(await sync.api.load()).toEqual({ ok: false, code: "NETWORK" });
    expect(await sync.api.act({ action: "deleteExpense", id: "e1" })).toEqual({ ok: false, code: "NETWORK" });
    const rej = make(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await rej.api.load()).toEqual({ ok: false, code: "NETWORK" });
    expect(await rej.api.act({ action: "deleteExpense", id: "e1" })).toEqual({ ok: false, code: "NETWORK" });
  });

  it("AC-40: no passcode -> UNAUTHORIZED without calling fetch", async () => {
    const { api, fetchMock } = make(async () => okRes(1), { passcode: null });
    expect(await api.load()).toEqual({ ok: false, code: "UNAUTHORIZED" });
    expect(await api.act({ action: "deleteExpense", id: "e1" })).toEqual({ ok: false, code: "UNAUTHORIZED" });
    expect(fetchMock).not.toHaveBeenCalled();
    const { api: api2, fetchMock: f2 } = make(async () => okRes(1));
    api2.clearPasscode();
    expect(await api2.load()).toEqual({ ok: false, code: "UNAUTHORIZED" });
    expect(f2).not.toHaveBeenCalled();
  });

  it("passcode is never logged", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const { api, passcodeStore } = make(async () => {
      throw new TypeError("x");
    });
    await api.load();
    await api.act({ action: "deleteExpense", id: "e1" });
    for (const s of spies) expect(JSON.stringify(s.mock.calls)).not.toContain(PASS);
    // the only place it lives is the passcode store
    const keys = [...passcodeStore.map.entries()].filter(([, v]) => v.includes(PASS)).map(([k]) => k);
    expect(keys).toEqual([PASSCODE_KEY]);
  });
});

describe("client api: timeout", () => {
  async function pendingProbe<T>(p: Promise<T>) {
    const state = { settled: false, value: undefined as T | undefined };
    p.then((v) => {
      state.settled = true;
      state.value = v;
    });
    for (let i = 0; i < 10; i++) await Promise.resolve();
    return state;
  }

  for (const kind of ["load", "act"] as const) {
    it(`AC-39: ${kind} with a never-settling fetch is pending at 14999 ms and NETWORK at 15000 ms`, async () => {
      vi.useFakeTimers();
      let signal: AbortSignal | undefined;
      const { api } = make((_u: string, init: any) => {
        signal = init.signal;
        return new Promise(() => {});
      });
      const p = kind === "load" ? api.load() : api.act({ action: "deleteExpense", id: "e1" });
      const st = await pendingProbe(p);
      await vi.advanceTimersByTimeAsync(14999);
      for (let i = 0; i < 10; i++) await Promise.resolve();
      expect(st.settled).toBe(false);
      expect(signal!.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await p).toEqual({ ok: false, code: "NETWORK" });
      expect(signal!.aborted).toBe(true);
    });

    it(`AC-39: ${kind} where fetch rejects on abort also resolves NETWORK at 15000 ms`, async () => {
      vi.useFakeTimers();
      let signal: AbortSignal | undefined;
      const { api } = make(
        (_u: string, init: any) =>
          new Promise((_res, rej) => {
            signal = init.signal;
            init.signal.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")));
          }),
      );
      const p = kind === "load" ? api.load() : api.act({ action: "deleteExpense", id: "e1" });
      const st = await pendingProbe(p);
      await vi.advanceTimersByTimeAsync(14999);
      expect(st.settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await p).toEqual({ ok: false, code: "NETWORK" });
      expect(signal!.aborted).toBe(true);
    });
  }
});
