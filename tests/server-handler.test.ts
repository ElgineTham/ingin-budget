import { describe, it, expect } from "vitest";
import { Ledger } from "../src/ledger";
import { handleRequest, MAX_BODY_BYTES, MAX_ATTEMPTS } from "../server/handler";
import { FakeLedgerStore } from "./server-fake";

const PASS = "correct-horse-battery";
const BASE_URL = "https://example.test";
const VALID = {
  description: "Dinner",
  amountCents: 4550,
  paidBy: "p1",
  date: "2024-03-15",
  split: { type: "equal", participants: ["p1", "p2"] },
};

const plain = <T>(x: T): any => JSON.parse(JSON.stringify(x));

function seed(): Ledger {
  const L = new Ledger();
  L.addPerson("Elgine");
  L.addPerson("Celine");
  return L;
}
function seededStore(version = 1, ledger: Ledger = seed()): FakeLedgerStore {
  return new FakeLedgerStore({ version, data: ledger.toJSON() });
}

interface Init {
  method?: string;
  body?: string;
  auth?: string | null; // null = no header; default Bearer PASS
  path?: string;
  headers?: Record<string, string>;
}
interface Out {
  status: number;
  json: any;
  text: string;
  res: Response;
}

async function send(store: FakeLedgerStore, init: Init = {}, ...rest: [passcode?: string | undefined]): Promise<Out> {
  const passcode: string | undefined = rest.length ? rest[0] : PASS;
  const method = init.method ?? "GET";
  const headers: Record<string, string> = { ...(init.headers ?? {}) };
  const auth = init.auth === undefined ? "Bearer " + PASS : init.auth;
  if (auth !== null) headers["Authorization"] = auth;
  const req = new Request(BASE_URL + (init.path ?? "/api/ledger"), {
    method,
    headers,
    body: init.body,
  });
  const res = await handleRequest(req, { store, passcode });
  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  // AC-22: no response body ever contains the passcode.
  expect(text).not.toContain(PASS);
  if (typeof passcode === "string" && passcode.length >= 8) expect(text).not.toContain(passcode);
  return { status: res.status, json, text, res };
}

function post(store: FakeLedgerStore, body: unknown, extra: Init = {}) {
  return send(store, { ...extra, method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
}

function expectJsonHeaders(res: Response) {
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  expect(res.headers.get("Content-Type")).toMatch(/^application\/json/);
}
function expectError(out: Out, status: number, code: string) {
  expect(out.status).toBe(status);
  expect(out.json).toEqual({ error: { code } });
  expectJsonHeaders(out.res);
}
function expectUntouched(store: FakeLedgerStore) {
  expect(store.getCalls).toBe(0);
  expect(store.casCalls).toBe(0);
}

describe("contract constants", () => {
  it("MAX_BODY_BYTES and MAX_ATTEMPTS", () => {
    expect(MAX_BODY_BYTES).toBe(2_000_000);
    expect(MAX_ATTEMPTS).toBe(5);
  });
  it("handleRequest returns a Promise<Response>", async () => {
    const p = handleRequest(new Request(BASE_URL + "/api/ledger", { headers: { Authorization: "Bearer " + PASS } }), {
      store: new FakeLedgerStore(),
      passcode: PASS,
    });
    expect(p).toBeInstanceOf(Promise);
    expect(await p).toBeInstanceOf(Response);
  });
});

describe("server correct behavior", () => {
  it("AC-1: GET on empty store seeds and returns version 1", async () => {
    const store = new FakeLedgerStore();
    const out = await send(store);
    expect(out.status).toBe(200);
    expect(Object.keys(out.json).sort()).toEqual(["data", "version"]);
    expect(out.json.version).toBe(1);
    expect(Ledger.fromJSON(out.json.data).listPeople()).toEqual([
      { id: "p1", name: "Elgine" },
      { id: "p2", name: "Celine" },
    ]);
    expect(store.doc!.version).toBe(1);
    expect(store.doc!.data).toEqual(out.json.data);
    expect(store.casSuccesses).toBe(1);
  });

  it("AC-2: second GET returns the same body; only one write ever", async () => {
    const store = new FakeLedgerStore();
    const a = await send(store);
    const b = await send(store);
    expect(b.status).toBe(200);
    expect(b.json).toEqual(a.json);
    expect(store.doc!.version).toBe(1);
    expect(store.casSuccesses).toBe(1);
    expect(store.casCalls).toBe(1);
  });

  it("AC-3: POST addExpense after seed gives version 2 and equal shares; GET is identical", async () => {
    const store = new FakeLedgerStore();
    await send(store);
    const out = await post(store, { action: "addExpense", input: VALID });
    expect(out.status).toBe(200);
    expect(out.json.version).toBe(2);
    expect(Ledger.fromJSON(out.json.data).getExpense("e1").shares).toEqual({ p1: 2275, p2: 2275 });
    const g = await send(store);
    expect(g.status).toBe(200);
    expect(g.json).toEqual(out.json);
    expect(store.doc!.version).toBe(2);
  });

  it("AC-4: POST on a completely empty store seeds (v1) then applies (v2)", async () => {
    const store = new FakeLedgerStore();
    const out = await post(store, { action: "addExpense", input: VALID });
    expect(out.status).toBe(200);
    expect(out.json.version).toBe(2);
    const L = Ledger.fromJSON(out.json.data);
    expect(L.listPeople()).toEqual([
      { id: "p1", name: "Elgine" },
      { id: "p2", name: "Celine" },
    ]);
    expect(L.listExpenses().map((e) => e.id)).toEqual(["e1"]);
    expect(store.doc!.version).toBe(2);
    expect(store.casSuccesses).toBe(2);
  });

  it("AC-5: all seven actions, model-based, versions 2..8", async () => {
    const store = new FakeLedgerStore();
    const E2 = {
      description: "Hotel",
      amountCents: 5000,
      paidBy: "p1",
      date: "2024-03-15",
      split: { type: "exact", shares: { p3: 5000 } },
    };
    const S = { from: "p2", to: "p1", amountCents: 1000, date: "2024-03-16" };
    const local = seed();
    local.addPerson("Bob");
    local.addExpense(VALID as any);
    local.addExpense(E2 as any);
    local.updateExpense("e1", { ...VALID, amountCents: 6000 } as any);
    local.addSettlement(S);
    local.deleteSettlement("s1");
    local.deleteExpense("e2");

    const bodies: any[] = [
      { action: "addPerson", name: "Bob" },
      { action: "addExpense", input: VALID },
      { action: "addExpense", input: E2 },
      { action: "updateExpense", id: "e1", input: { ...VALID, amountCents: 6000 } },
      { action: "addSettlement", input: S },
      { action: "deleteSettlement", id: "s1" },
      { action: "deleteExpense", id: "e2" },
    ];
    let last: Out | undefined;
    for (let i = 0; i < bodies.length; i++) {
      last = await post(store, bodies[i]);
      expect(last.status, JSON.stringify(last.json)).toBe(200);
      expect(last.json.version).toBe(i + 2);
      expect(plain(last.json.data)).toEqual(plain(Ledger.fromJSON(last.json.data).toJSON()));
    }
    expect(plain(last!.json.data)).toEqual(plain(local.toJSON()));
    expect(plain(store.doc!.data)).toEqual(plain(local.toJSON()));
    expect(store.doc!.version).toBe(8);
  });

  it("AC-6: replace stores the data, bumps version; later ids continue D's counter", async () => {
    const D = seed();
    D.addPerson("Bob");
    D.addExpense({ ...VALID, split: { type: "equal", participants: ["p1", "p2", "p3"] }, amountCents: 9000 } as any);
    const store = new FakeLedgerStore();
    const g = await send(store);
    const out = await post(store, { action: "replace", data: D.toJSON() });
    expect(out.status).toBe(200);
    expect(out.json.version).toBe(g.json.version + 1);
    expect(plain(out.json.data)).toEqual(plain(Ledger.fromJSON(plain(D.toJSON())).toJSON()));
    const g2 = await send(store);
    expect(g2.json).toEqual(out.json);
    const z = await post(store, { action: "addPerson", name: "Zed" });
    expect(z.status).toBe(200);
    expect(Ledger.fromJSON(z.json.data).findPersonByName("Zed")!.id).toBe("p4");
  });

  it("AC-6: replace on an empty store works (expected version null) and gives version 1", async () => {
    const D = seed();
    D.addPerson("Bob");
    const store = new FakeLedgerStore();
    const out = await post(store, { action: "replace", data: D.toJSON() });
    expect(out.status).toBe(200);
    expect(out.json.version).toBe(1);
    expect(store.doc!.version).toBe(1);
  });

  it("AC-7: a lost write race is retried on fresh data", async () => {
    const store = seededStore(1);
    store.beforeCas = (n) => {
      if (n !== 1) return;
      const other = Ledger.fromJSON(store.doc!.data);
      other.addExpense({ ...VALID, description: "Other" } as any);
      store.doc = { version: store.doc!.version + 1, data: other.toJSON() };
    };
    const out = await post(store, { action: "addExpense", input: VALID });
    expect(out.status).toBe(200);
    expect(out.json.version).toBe(3);
    expect(store.doc!.version).toBe(3);
    const L = Ledger.fromJSON(out.json.data);
    expect(L.listExpenses().map((e) => [e.id, e.description])).toEqual([
      ["e1", "Other"],
      ["e2", "Dinner"],
    ]);
    expect(plain(store.doc!.data)).toEqual(plain(out.json.data));
    expect(store.casCalls).toBe(2);
  });

  it("AC-8: ledger errors become 422 with the ledger code and leave the version alone", async () => {
    const cases: [string, any, string][] = [
      ["amount 0", { action: "addExpense", input: { ...VALID, amountCents: 0 } }, "INVALID_AMOUNT"],
      ["delete e99", { action: "deleteExpense", id: "e99" }, "UNKNOWN_EXPENSE"],
      ["dup name", { action: "addPerson", name: "elgine" }, "DUPLICATE_NAME"],
      [
        "overpayment",
        { action: "addSettlement", input: { from: "p2", to: "p1", amountCents: 5000, date: "2024-03-16" } },
        "OVERPAYMENT",
      ],
    ];
    for (const [label, body, code] of cases) {
      const store = seededStore(1);
      const before = plain(store.doc);
      const out = await post(store, body);
      expectError(out, 422, code);
      expect(plain(store.doc), label).toEqual(before);
      expect(store.casCalls, label).toBe(0);
    }
  });

  it("AC-9: query string ignored; unicode names round-trip", async () => {
    const store = new FakeLedgerStore();
    const g = await send(store, { path: "/api/ledger?x=1" });
    expect(g.status).toBe(200);
    const out = await post(store, { action: "addPerson", name: "Céline 💕" }, { path: "/api/ledger?x=1&y=2" });
    expect(out.status).toBe(200);
    expect(Ledger.fromJSON(out.json.data).findPersonByName("Céline 💕")!.name).toBe("Céline 💕");
    const g2 = await send(store);
    expect(Ledger.fromJSON(g2.json.data).listPeople().map((p) => p.name)).toEqual(["Elgine", "Celine", "Céline 💕"]);
  });

  it("AC-10: Cache-Control and Content-Type on 200 and 422 responses", async () => {
    const store = new FakeLedgerStore();
    const ok = await send(store);
    expect(ok.status).toBe(200);
    expectJsonHeaders(ok.res);
    const ok2 = await post(store, { action: "addExpense", input: VALID });
    expectJsonHeaders(ok2.res);
    const bad = await post(store, { action: "deleteExpense", id: "e99" });
    expect(bad.status).toBe(422);
    expectJsonHeaders(bad.res);
  });

  it("AC-10: headers also on error responses (401, 404, 405, 400, 500, 503)", async () => {
    const s = seededStore();
    expectJsonHeaders((await send(s, { auth: null })).res);
    expectJsonHeaders((await send(s, { path: "/nope" })).res);
    expectJsonHeaders((await send(s, { method: "PUT", body: "{}" })).res);
    expectJsonHeaders((await post(s, "garbage")).res);
    expectJsonHeaders((await send(s, {}, undefined)).res);
    const broken = seededStore();
    broken.get = async () => {
      throw new Error("x");
    };
    expectJsonHeaders((await send(broken)).res);
  });

  it("success: extra properties in the POST body are ignored", async () => {
    const store = seededStore();
    const out = await post(store, { action: "addPerson", name: "Bob", extra: 1, input: null });
    expect(out.status).toBe(200);
    expect(out.json.version).toBe(2);
  });
});

describe("server invalid input", () => {
  it("AC-11: bad auth -> 401 with WWW-Authenticate, store untouched", async () => {
    const headers: [string, string | null, string?][] = [
      ["no header", null],
      ["wrong passcode", "Bearer wrong-passcode-123"],
      ["Basic scheme", "Basic correct-horse-battery"],
      ["lowercase scheme", "bearer correct-horse-battery"],
      ["bare Bearer", "Bearer"],
    ];
    for (const method of ["GET", "POST"]) {
      for (const [label, auth] of headers) {
        const store = seededStore();
        const out = await send(store, { method, auth, body: method === "POST" ? '{"action":"addPerson","name":"Bob"}' : undefined });
        expectError(out, 401, "UNAUTHORIZED");
        expect(out.res.headers.get("WWW-Authenticate"), label).toBe("Bearer");
        expectUntouched(store);
      }
      // wrong case passcode on the server side
      const store = seededStore();
      const out = await send(
        store,
        { method, auth: "Bearer correct-horse-battery", body: method === "POST" ? '{"action":"addPerson","name":"Bob"}' : undefined },
        "Correct-horse-battery",
      );
      expectError(out, 401, "UNAUTHORIZED");
      expect(out.res.headers.get("WWW-Authenticate")).toBe("Bearer");
      expectUntouched(store);
    }
  });

  it("AC-11: trailing space after the passcode is rejected (header read raw)", async () => {
    // Headers() trims whitespace, so hand the handler a request whose header value keeps the trailing space.
    const store = seededStore();
    const fake = {
      url: BASE_URL + "/api/ledger",
      method: "GET",
      headers: {
        get: (n: string) => (n.toLowerCase() === "authorization" ? "Bearer " + PASS + " " : null),
        has: (n: string) => n.toLowerCase() === "authorization",
      },
      text: async () => "",
    } as unknown as Request;
    const res = await handleRequest(fake, { store, passcode: PASS });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: { code: "UNAUTHORIZED" } });
    expect(res.headers.get("WWW-Authenticate")).toBe("Bearer");
    expectUntouched(store);
  });

  it("AC-12: misconfigured passcode -> 500 SERVER_MISCONFIGURED for every request", async () => {
    const bad: (string | undefined)[] = [undefined, "", "a1b2c3d4e5f", "Zq7!".repeat(25) + "x", "pässcode-long-enough"];
    expect(bad[2]!.length).toBe(11);
    expect(bad[3]!.length).toBe(101);
    for (const passcode of bad) {
      const auth = "Bearer " + (passcode ?? "");
      const variants: Init[] = [
        { method: "GET", auth },
        { method: "GET", auth: null },
        { method: "POST", auth, body: '{"action":"addPerson","name":"Bob"}' },
        { method: "DELETE", auth },
        { method: "GET", auth: "Bearer something-else-entirely" },
      ];
      for (const v of variants) {
        const store = seededStore();
        // Skip only variants whose Authorization header cannot be built into a Request.
        let encodable = true;
        try {
          new Headers({ Authorization: v.auth ?? "x" });
        } catch {
          encodable = false;
        }
        if (!encodable) continue;
        const out: Out = await send(store, v, passcode);
        expect(out.status, `${JSON.stringify(passcode)} ${JSON.stringify(v)}`).toBe(500);
        expectError(out, 500, "SERVER_MISCONFIGURED");
        expectUntouched(store);
      }
    }
  });

  it("AC-12: step order, wrong path is 404 even with a misconfigured passcode", async () => {
    const store = seededStore();
    expectError(await send(store, { path: "/api/other" }, undefined), 404, "NOT_FOUND");
    expectUntouched(store);
  });

  it("AC-13: wrong paths -> 404 NOT_FOUND", async () => {
    for (const path of ["/api/other", "/api/ledger/x", "/api/ledger/", "/"]) {
      for (const method of ["GET", "POST"]) {
        const store = seededStore();
        const out = await send(store, { path, method, body: method === "POST" ? "{}" : undefined });
        expectError(out, 404, "NOT_FOUND");
        expectUntouched(store);
      }
    }
    // 404 comes before auth
    const store = seededStore();
    expectError(await send(store, { path: "/x", auth: null }), 404, "NOT_FOUND");
  });

  it("AC-14: other methods -> 405 with Allow header; auth is checked first", async () => {
    for (const method of ["PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"]) {
      const store = seededStore();
      const body = method === "PUT" || method === "PATCH" || method === "DELETE" ? "{}" : undefined;
      const out = await send(store, { method, body });
      expect(out.status, method).toBe(405);
      expect(out.res.headers.get("Allow"), method).toBe("GET, POST");
      if (method !== "HEAD") expect(out.json).toEqual({ error: { code: "METHOD_NOT_ALLOWED" } });
      expectJsonHeaders(out.res);
      expectUntouched(store);
      const un = await send(store, { method, body, auth: null });
      expect(un.status, method + " unauthenticated").toBe(401);
      expectUntouched(store);
    }
  });

  it("AC-15: bad POST bodies -> 400 BAD_REQUEST, store never called", async () => {
    const bodies = [
      "",
      "not json",
      "[]",
      "null",
      '"x"',
      "{}",
      '{"action":5}',
      '{"action":"nope"}',
      '{"action":"addPerson"}',
      '{"action":"addExpense"}',
      '{"action":"updateExpense","id":"e1"}',
      '{"action":"updateExpense","input":{}}',
      '{"action":"deleteExpense"}',
      '{"action":"addSettlement"}',
      '{"action":"deleteSettlement"}',
      '{"action":"replace"}',
    ];
    for (const b of bodies) {
      const store = seededStore();
      const out = await post(store, b);
      expectError(out, 400, "BAD_REQUEST");
      expectUntouched(store);
    }
  });

  it("AC-16: present-but-wrong values reach the ledger (422 with the ledger's code)", async () => {
    const cases: [any, string][] = [
      [{ action: "addPerson", name: null }, "INVALID_NAME"],
      [{ action: "addExpense", input: null }, "INVALID_DESCRIPTION"],
      [{ action: "deleteExpense", id: 5 }, "UNKNOWN_EXPENSE"],
    ];
    for (const [body, code] of cases) {
      const store = seededStore();
      const out = await post(store, body);
      expectError(out, 422, code);
      expect(store.doc!.version).toBe(1);
    }
  });

  it("AC-17: invalid replace data -> 422 and the store is not touched", async () => {
    const bobOnly = new Ledger();
    bobOnly.addPerson("Bob");
    const cases: [any, string][] = [
      [{}, "INVALID_DATA"],
      [{ version: 2 }, "INVALID_DATA"],
      [null, "INVALID_DATA"],
      [bobOnly.toJSON(), "MISSING_MEMBERS"],
    ];
    for (const [data, code] of cases) {
      const store = seededStore(3);
      const before = plain(store.doc);
      const out = await post(store, { action: "replace", data });
      expectError(out, 422, code);
      expect(plain(store.doc)).toEqual(before);
      expectUntouched(store);
    }
  });

  it("AC-17: replace data with Elgine and Celine in other case is accepted", async () => {
    const L = new Ledger();
    L.addPerson("ELGINE");
    L.addPerson("celine");
    const out = await post(seededStore(), { action: "replace", data: L.toJSON() });
    expect(out.status).toBe(200);
    expect(out.json.version).toBe(2);
  });

  it("AC-18: invalid stored data -> 500 STORED_DATA_INVALID; replace repairs it", async () => {
    const onlyElgine = new Ledger();
    onlyElgine.addPerson("Elgine");
    const stores: [string, () => FakeLedgerStore][] = [
      ["garbage object", () => new FakeLedgerStore({ version: 5, data: { garbage: true } })],
      ["garbage string", () => new FakeLedgerStore({ version: 5, data: "xx" })],
      ["only Elgine", () => new FakeLedgerStore({ version: 5, data: onlyElgine.toJSON() })],
    ];
    const posts: any[] = [
      { action: "addPerson", name: "Bob" },
      { action: "addExpense", input: VALID },
      { action: "updateExpense", id: "e1", input: VALID },
      { action: "deleteExpense", id: "e1" },
      { action: "addSettlement", input: { from: "p2", to: "p1", amountCents: 100, date: "2024-03-16" } },
      { action: "deleteSettlement", id: "s1" },
    ];
    for (const [label, mk] of stores) {
      const store = mk();
      const before = plain(store.doc);
      expectError(await send(store), 500, "STORED_DATA_INVALID");
      for (const b of posts) {
        expectError(await post(store, b), 500, "STORED_DATA_INVALID");
        expect(plain(store.doc), label).toEqual(before);
      }
      expect(store.casCalls).toBe(0);
      const rep = await post(store, { action: "replace", data: seed().toJSON() });
      expect(rep.status, label).toBe(200);
      expect(rep.json.version).toBe(6);
      expect(store.doc!.version).toBe(6);
    }
  });

  it("AC-19: store failures -> 503 STORE_UNAVAILABLE with nothing else", async () => {
    const secret = "boom-secret-detail";
    const variants: [string, () => FakeLedgerStore][] = [
      [
        "get throws sync",
        () => {
          const s = seededStore();
          (s as any).get = () => {
            throw new Error(secret);
          };
          return s;
        },
      ],
      [
        "get rejects",
        () => {
          const s = seededStore();
          s.get = async () => {
            throw new Error(secret);
          };
          return s;
        },
      ],
      [
        "get throws non-Error",
        () => {
          const s = seededStore();
          s.get = async () => {
            throw secret;
          };
          return s;
        },
      ],
      [
        "cas rejects (empty store)",
        () => {
          const s = new FakeLedgerStore();
          s.compareAndSet = async () => {
            throw new Error(secret);
          };
          return s;
        },
      ],
    ];
    for (const [label, mk] of variants) {
      for (const run of [(s: FakeLedgerStore) => send(s), (s: FakeLedgerStore) => post(s, { action: "addExpense", input: VALID })]) {
        const out = await run(mk());
        expectError(out, 503, "STORE_UNAVAILABLE");
        expect(out.text, label).not.toContain(secret);
      }
    }
    // cas rejecting on existing data (POST)
    const s = seededStore();
    s.compareAndSet = async () => {
      throw new Error(secret);
    };
    const out = await post(s, { action: "addExpense", input: VALID });
    expectError(out, 503, "STORE_UNAVAILABLE");
    expect(out.text).not.toContain(secret);
    expect(s.doc!.version).toBe(1);
  });

  it("AC-20: every attempt loses the race -> 409 CONFLICT after exactly 5 attempts", async () => {
    const store = seededStore();
    store.failNextCas = Infinity;
    const before = plain(store.doc);
    const out = await post(store, { action: "addExpense", input: VALID });
    expectError(out, 409, "CONFLICT");
    expect(store.getCalls).toBe(5);
    expect(store.casCalls).toBe(5);
    expect(plain(store.doc)).toEqual(before);
  });

  it("AC-20: 4 failures then success -> 200 (boundary), 5 failures -> 409", async () => {
    const s4 = seededStore();
    s4.failNextCas = 4;
    const ok = await post(s4, { action: "addExpense", input: VALID });
    expect(ok.status).toBe(200);
    expect(ok.json.version).toBe(2);
    expect(s4.getCalls).toBe(5);
    expect(s4.casCalls).toBe(5);

    const s3 = seededStore();
    s3.failNextCas = 3;
    expect((await post(s3, { action: "addExpense", input: VALID })).status).toBe(200);
    expect(s3.getCalls).toBe(4);

    const s5 = seededStore();
    s5.failNextCas = 5;
    expectError(await post(s5, { action: "addExpense", input: VALID }), 409, "CONFLICT");
    expect(s5.casCalls).toBe(5);
  });

  it("AC-20: replace also gives up with 409 after 5 attempts", async () => {
    const store = seededStore();
    store.failNextCas = Infinity;
    const out = await post(store, { action: "replace", data: seed().toJSON() });
    expectError(out, 409, "CONFLICT");
    expect(store.casCalls).toBe(5);
    expect(store.getCalls).toBe(5);
  });

  it("AC-20: GET on an empty store that keeps losing the seed race -> 409 after 5 attempts", async () => {
    const store = new FakeLedgerStore();
    store.failNextCas = Infinity;
    const out = await send(store);
    expectError(out, 409, "CONFLICT");
    expect(store.getCalls).toBe(5);
    expect(store.casCalls).toBe(5);
    expect(store.doc).toBeNull();
  });

  it("AC-21: invalid action on an empty store still persists the seed at version 1", async () => {
    const store = new FakeLedgerStore();
    const out = await post(store, { action: "addExpense", input: { ...VALID, amountCents: 0 } });
    expectError(out, 422, "INVALID_AMOUNT");
    expect(store.doc!.version).toBe(1);
    expect(plain(store.doc!.data)).toEqual(plain(seed().toJSON()));
    expect(store.casCalls).toBe(1);
  });

  it("AC-21: GET on existing data never writes", async () => {
    const store = seededStore(7);
    const out = await send(store);
    expect(out.status).toBe(200);
    expect(out.json.version).toBe(7);
    expect(store.casCalls).toBe(0);
    expect(store.getCalls).toBe(1);
  });

  it("AC-22: passcode never appears in error bodies", async () => {
    // `send` asserts this for every call; exercise a spread of error paths explicitly.
    const s = seededStore();
    await send(s, { auth: "Bearer " + PASS + "x" });
    await post(s, "garbage");
    await post(s, { action: "deleteExpense", id: "e99" });
    await send(s, { path: "/x" });
    await send(s, { method: "PUT" });
    await send(s, {}, undefined);
    await send(s, { auth: "Bearer short" }, "short");
  });
});

describe("server edge cases", () => {
  it("AC-23: 12 and 100 character passcodes are accepted, 11 and 101 are rejected", async () => {
    const mk = (n: number) => "Zq7!".repeat(30).slice(0, n);
    for (const n of [12, 100]) {
      const p = mk(n);
      expect(p.length).toBe(n);
      const out = await send(seededStore(), { auth: "Bearer " + p }, p);
      expect(out.status, "len " + n).toBe(200);
      const outp = await send(seededStore(), { auth: "Bearer " + p, method: "POST", body: '{"action":"addPerson","name":"Bob"}' }, p);
      expect(outp.status, "len " + n).toBe(200);
    }
    for (const n of [11, 101]) {
      const p = mk(n);
      expect(p.length).toBe(n);
      const store = seededStore();
      expectError(await send(store, { auth: "Bearer " + p }, p), 500, "SERVER_MISCONFIGURED");
      expectUntouched(store);
    }
  });

  it("AC-23: passcode with spaces and symbols must match exactly", async () => {
    const p = "my pass phrase! #1";
    expect((await send(seededStore(), { auth: "Bearer " + p }, p)).status).toBe(200);
    expectError(await send(seededStore(), { auth: "Bearer my pass phrase! #2" }, p), 401, "UNAUTHORIZED");
    expectError(await send(seededStore(), { auth: "Bearer my  pass phrase! #1" }, p), 401, "UNAUTHORIZED");
  });

  it("AC-23: boundary printable ASCII characters (space and ~) are valid; DEL and tab are not", async () => {
    const ok = " ".repeat(6) + "~".repeat(6);
    expect((await send(seededStore(), { auth: "Bearer " + ok }, ok)).status).toBe(200);
    const del = "abcdefghijk\x7f";
    const out = await send(seededStore(), { auth: "Bearer abcdefghijk" }, del);
    expectError(out, 500, "SERVER_MISCONFIGURED");
    const tab = "abcdefghijk\t";
    expectError(await send(seededStore(), { auth: "Bearer abcdefghijk" }, tab), 500, "SERVER_MISCONFIGURED");
  });

  function padded(total: number, mode: "ascii" | "accent"): string {
    const pre = '{"action":"deleteExpense","id":"';
    const suf = '"}';
    const enc = new TextEncoder();
    const pad = total - enc.encode(pre + suf).length;
    let id: string;
    if (mode === "ascii") id = "a".repeat(pad);
    else id = (pad % 2 ? "a" : "") + "é".repeat(Math.floor(pad / 2));
    const body = pre + id + suf;
    expect(enc.encode(body).length).toBe(total);
    return body;
  }

  it("AC-24: body of exactly 2,000,000 bytes is processed; 2,000,001 is rejected with 413", async () => {
    const store = seededStore();
    const a = await post(store, padded(2_000_000, "ascii"));
    expectError(a, 422, "UNKNOWN_EXPENSE");

    const store2 = seededStore();
    const before = plain(store2.doc);
    const b = await post(store2, padded(2_000_001, "ascii"));
    expectError(b, 413, "PAYLOAD_TOO_LARGE");
    expectUntouched(store2);
    expect(plain(store2.doc)).toEqual(before);
  });

  it("AC-24: size is counted in UTF-8 bytes, not characters", async () => {
    const store = seededStore();
    expectError(await post(store, "é".repeat(1_000_001)), 413, "PAYLOAD_TOO_LARGE");
    expectUntouched(store);
    // 1,000,000 é = exactly 2,000,000 bytes: accepted for processing (not JSON -> 400)
    const s2 = seededStore();
    expectError(await post(s2, "é".repeat(1_000_000)), 400, "BAD_REQUEST");
    // valid JSON with multi-byte padding at exactly the limit is processed
    expectError(await post(seededStore(), padded(2_000_000, "accent")), 422, "UNKNOWN_EXPENSE");
    expectError(await post(seededStore(), padded(2_000_001, "accent")), 413, "PAYLOAD_TOO_LARGE");
  });

  it("AC-25: versions continue from an existing high version", async () => {
    const store = seededStore(41);
    const a = await post(store, { action: "addExpense", input: VALID });
    expect(a.status).toBe(200);
    expect(a.json.version).toBe(42);
    const bad = await post(store, { action: "addExpense", input: { ...VALID, amountCents: 0 } });
    expectError(bad, 422, "INVALID_AMOUNT");
    expect(store.doc!.version).toBe(42);
    const g = await send(store);
    expect(g.json.version).toBe(42);
    expect(g.json).toEqual(a.json);
  });
});
