import { Ledger, LedgerError } from "../src/ledger.js";

export interface StoredLedger {
  version: number;
  data: unknown;
}
export type CasResult = { ok: true; version: number } | { ok: false };
export interface LedgerStore {
  // Writes `data` only if the stored version equals expectedVersion (null = nothing stored yet).
  // On success the new stored version is (expectedVersion ?? 0) + 1 and is returned.
  get(): Promise<StoredLedger | null>;
  compareAndSet(expectedVersion: number | null, data: unknown): Promise<CasResult>;
}
export interface ServerDeps {
  store: LedgerStore;
  passcode: string | undefined;
}

export const MAX_BODY_BYTES = 2_000_000;
export const MAX_ATTEMPTS = 5;

const API_PATH = "/api/ledger";

const ACTION_PROPS: Record<string, string[]> = {
  addPerson: ["name"],
  addExpense: ["input"],
  updateExpense: ["id", "input"],
  deleteExpense: ["id"],
  addSettlement: ["input"],
  deleteSettlement: ["id"],
  replace: ["data"],
};

class StoreFailure extends Error {}

function respond(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extra,
    },
  });
}

function fail(status: number, code: string, extra: Record<string, string> = {}): Response {
  return respond(status, { error: { code } }, extra);
}

function validPasscodeConfig(p: unknown): p is string {
  if (typeof p !== "string" || p.length < 12 || p.length > 100) return false;
  for (let i = 0; i < p.length; i++) {
    const c = p.charCodeAt(i);
    if (c < 0x20 || c > 0x7e) return false;
  }
  return true;
}

function constantTimeEqual(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (i < a.length ? a.charCodeAt(i) : 0) ^ (i < b.length ? b.charCodeAt(i) : 0);
  }
  return diff === 0;
}

function hasMembers(ledger: Ledger): boolean {
  return ledger.findPersonByName("Elgine") !== null && ledger.findPersonByName("Celine") !== null;
}

function seedLedger(): Ledger {
  const l = new Ledger();
  l.addPerson("Elgine");
  l.addPerson("Celine");
  return l;
}

function has(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

async function storeGet(store: LedgerStore): Promise<StoredLedger | null> {
  try {
    return await store.get();
  } catch {
    throw new StoreFailure();
  }
}

async function storeCas(store: LedgerStore, expected: number | null, data: unknown): Promise<CasResult> {
  try {
    return await store.compareAndSet(expected, data);
  } catch {
    throw new StoreFailure();
  }
}

function success(version: number, data: unknown): Response {
  return respond(200, { version, data });
}

function parseStored(stored: StoredLedger): Ledger | null {
  try {
    const l = Ledger.fromJSON(stored.data);
    return hasMembers(l) ? l : null;
  } catch {
    return null;
  }
}

function applyAction(ledger: Ledger, body: Record<string, unknown>): void {
  const a = body.action as string;
  switch (a) {
    case "addPerson":
      ledger.addPerson(body.name as string);
      return;
    case "addExpense":
      ledger.addExpense(body.input as never);
      return;
    case "updateExpense":
      ledger.updateExpense(body.id as string, body.input as never);
      return;
    case "deleteExpense":
      ledger.deleteExpense(body.id as string);
      return;
    case "addSettlement":
      ledger.addSettlement(body.input as never);
      return;
    case "deleteSettlement":
      ledger.deleteSettlement(body.id as string);
      return;
  }
}

async function storeAccess(
  store: LedgerStore,
  method: string,
  body: Record<string, unknown> | null,
): Promise<Response> {
  let replaceLedger: Ledger | null = null;
  if (method === "POST" && body!.action === "replace") {
    try {
      replaceLedger = Ledger.fromJSON(body!.data);
    } catch (err) {
      if (err instanceof LedgerError) return fail(422, err.code);
      return fail(422, "INVALID_DATA");
    }
    if (!hasMembers(replaceLedger)) return fail(422, "MISSING_MEMBERS");
  }

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const stored = await storeGet(store);

    if (method === "GET") {
      if (stored) {
        if (!parseStored(stored)) return fail(500, "STORED_DATA_INVALID");
        return success(stored.version, stored.data);
      }
      const seed = seedLedger().toJSON();
      const r = await storeCas(store, null, seed);
      if (r.ok) return success(r.version, seed);
      continue;
    }

    if (replaceLedger) {
      const data = replaceLedger.toJSON();
      const r = await storeCas(store, stored ? stored.version : null, data);
      if (r.ok) return success(r.version, data);
      continue;
    }

    let ledger: Ledger;
    let version: number;
    if (!stored) {
      const seed = seedLedger();
      const r = await storeCas(store, null, seed.toJSON());
      if (!r.ok) continue;
      ledger = seed;
      version = r.version;
    } else {
      const parsed = parseStored(stored);
      if (!parsed) return fail(500, "STORED_DATA_INVALID");
      ledger = parsed;
      version = stored.version;
    }
    try {
      applyAction(ledger, body!);
    } catch (err) {
      if (err instanceof LedgerError) return fail(422, err.code);
      throw err;
    }
    const data = ledger.toJSON();
    const r = await storeCas(store, version, data);
    if (r.ok) return success(r.version, data);
  }
  return fail(409, "CONFLICT");
}

async function process(request: Request, deps: ServerDeps): Promise<Response> {
  let pathname: string;
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    return fail(404, "NOT_FOUND");
  }
  if (pathname !== API_PATH) return fail(404, "NOT_FOUND");

  const passcode: unknown = deps.passcode;
  if (!validPasscodeConfig(passcode)) return fail(500, "SERVER_MISCONFIGURED");

  const header = request.headers.get("Authorization");
  const authOk = constantTimeEqual(header ?? "", "Bearer " + passcode) && header !== null;
  if (!authOk) return fail(401, "UNAUTHORIZED", { "WWW-Authenticate": "Bearer" });

  const method = request.method;
  if (method !== "GET" && method !== "POST") return fail(405, "METHOD_NOT_ALLOWED", { Allow: "GET, POST" });

  let body: Record<string, unknown> | null = null;
  if (method === "POST") {
    const text = await request.text();
    if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return fail(413, "PAYLOAD_TOO_LARGE");
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return fail(400, "BAD_REQUEST");
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return fail(400, "BAD_REQUEST");
    }
    const obj = parsed as Record<string, unknown>;
    const action = obj.action;
    if (typeof action !== "string" || !has(ACTION_PROPS, action)) return fail(400, "BAD_REQUEST");
    for (const prop of ACTION_PROPS[action]) {
      if (!has(obj, prop)) return fail(400, "BAD_REQUEST");
    }
    body = obj;
  }

  return storeAccess(deps.store, method, body);
}

export async function handleRequest(request: Request, deps: ServerDeps): Promise<Response> {
  try {
    return await process(request, deps);
  } catch (err) {
    if (err instanceof StoreFailure) return fail(503, "STORE_UNAVAILABLE");
    return fail(500, "SERVER_ERROR");
  }
}
