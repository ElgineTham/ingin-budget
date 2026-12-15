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
export interface BackupMeta {
  id: string;
  savedAt: string;
  version: number;
  label: string;
  expenseCount: number;
  paymentCount: number;
}
export interface BackupStore {
  add(meta: BackupMeta, data: unknown): Promise<void>;
  list(): Promise<BackupMeta[]>;
  get(id: string): Promise<unknown | null>;
}
export interface ServerDeps {
  store: LedgerStore;
  passcode: string | undefined;
  backups?: BackupStore;
  now?: () => Date;
  log?: (message: string) => void;
}

export const MAX_BACKUPS = 100;
export const BACKUP_TIMEOUT_MS = 3000;

export const MAX_BODY_BYTES = 2_000_000;
export const MAX_ATTEMPTS = 5;

const API_PATH = "/api/ledger";
const BACKUPS_PATH = "/api/backups";
const BACKUP_ID = /^\d{1,16}-\d{1,16}$/;

const ACTION_PROPS: Record<string, string[]> = {
  addPerson: ["name"],
  addExpense: ["input"],
  updateExpense: ["id", "input"],
  deleteExpense: ["id"],
  addSettlement: ["input"],
  deleteSettlement: ["id"],
  replace: ["data"],
  restoreBackup: ["id"],
};

class StoreFailure extends Error {}

interface Ctx {
  store: LedgerStore;
  backups: BackupStore | undefined;
  now: () => Date;
  log: (message: string) => void;
}

function withTimeout<T>(p: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), BACKUP_TIMEOUT_MS);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

async function snapshot(ctx: Ctx, version: number, data: unknown, label: string): Promise<void> {
  const backups = ctx.backups;
  if (!backups) return;
  try {
    const at = ctx.now();
    const counts = Ledger.fromJSON(data);
    const meta: BackupMeta = {
      id: `${at.getTime()}-${version}`,
      savedAt: at.toISOString(),
      version,
      label,
      expenseCount: counts.listExpenses().length,
      paymentCount: counts.listSettlements().length,
    };
    await withTimeout(Promise.resolve().then(() => backups.add(meta, data)));
  } catch {
    try {
      ctx.log("Backup failed: the snapshot could not be saved");
    } catch {
      // ignore logger failures
    }
  }
}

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

function applyAction(ledger: Ledger, body: Record<string, unknown>): string {
  const a = body.action as string;
  switch (a) {
    case "addPerson":
      return "Added " + ledger.addPerson(body.name as string).name;
    case "addExpense":
      return `Added "${ledger.addExpense(body.input as never).description}"`;
    case "updateExpense":
      return `Edited "${ledger.updateExpense(body.id as string, body.input as never).description}"`;
    case "deleteExpense": {
      const description = ledger.getExpense(body.id as string).description;
      ledger.deleteExpense(body.id as string);
      return `Deleted "${description}"`;
    }
    case "addSettlement": {
      const s = ledger.addSettlement(body.input as never);
      return `Recorded a payment from ${ledger.getPerson(s.from).name} to ${ledger.getPerson(s.to).name}`;
    }
    case "deleteSettlement": {
      const s = ledger.listSettlements().find((x) => x.id === body.id);
      ledger.deleteSettlement(body.id as string);
      return `Deleted a payment from ${ledger.getPerson(s!.from).name} to ${ledger.getPerson(s!.to).name}`;
    }
  }
  return "";
}

async function storeAccess(
  ctx: Ctx,
  method: string,
  body: Record<string, unknown> | null,
): Promise<Response> {
  const store = ctx.store;
  let replaceLedger: Ledger | null = null;
  let replaceLabel = "Replaced all data";
  if (method === "POST" && body!.action === "replace") {
    try {
      replaceLedger = Ledger.fromJSON(body!.data);
    } catch (err) {
      if (err instanceof LedgerError) return fail(422, err.code);
      return fail(422, "INVALID_DATA");
    }
    if (!hasMembers(replaceLedger)) return fail(422, "MISSING_MEMBERS");
  } else if (method === "POST" && body!.action === "restoreBackup") {
    const backups = ctx.backups;
    if (!backups) return fail(503, "BACKUP_NOT_CONFIGURED");
    const id = body!.id as string;
    let raw: unknown;
    try {
      raw = await backups.get(id);
    } catch {
      return fail(503, "BACKUP_UNAVAILABLE");
    }
    if (raw === null || raw === undefined) return fail(422, "UNKNOWN_BACKUP");
    try {
      replaceLedger = Ledger.fromJSON(raw);
    } catch {
      return fail(422, "INVALID_DATA");
    }
    if (!hasMembers(replaceLedger)) return fail(422, "MISSING_MEMBERS");
    let savedAt: string | null = null;
    try {
      const metas = await withTimeout(Promise.resolve().then(() => backups.list()));
      const m = Array.isArray(metas) ? metas.find((x) => x && x.id === id) : undefined;
      if (m && typeof m.savedAt === "string") savedAt = m.savedAt;
    } catch {
      // fall back to the time encoded in the id
    }
    if (savedAt === null) {
      const d = new Date(Number(id.split("-")[0]));
      savedAt = Number.isNaN(d.getTime()) ? id : d.toISOString();
    }
    replaceLabel = "Restored the backup from " + savedAt;
  }

  let pendingSeed: { version: number; data: unknown } | null = null;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const stored = await storeGet(store);

    if (method === "GET") {
      if (stored) {
        if (!parseStored(stored)) return fail(500, "STORED_DATA_INVALID");
        return success(stored.version, stored.data);
      }
      const seed = seedLedger().toJSON();
      const r = await storeCas(store, null, seed);
      if (r.ok) {
        await snapshot(ctx, r.version, seed, "Started fresh");
        return success(r.version, seed);
      }
      continue;
    }

    if (replaceLedger) {
      const data = replaceLedger.toJSON();
      const r = await storeCas(store, stored ? stored.version : null, data);
      if (r.ok) {
        await snapshot(ctx, r.version, data, replaceLabel);
        return success(r.version, data);
      }
      continue;
    }

    let ledger: Ledger;
    let version: number;
    if (!stored) {
      const seed = seedLedger();
      const seedData = seed.toJSON();
      const r = await storeCas(store, null, seedData);
      if (!r.ok) continue;
      ledger = seed;
      version = r.version;
      pendingSeed = { version: r.version, data: seedData };
    } else {
      const parsed = parseStored(stored);
      if (!parsed) return fail(500, "STORED_DATA_INVALID");
      ledger = parsed;
      version = stored.version;
    }
    let label: string;
    try {
      label = applyAction(ledger, body!);
    } catch (err) {
      if (err instanceof LedgerError) return fail(422, err.code);
      throw err;
    }
    const data = ledger.toJSON();
    const r = await storeCas(store, version, data);
    if (r.ok) {
      if (pendingSeed) await snapshot(ctx, pendingSeed.version, pendingSeed.data, "Started fresh");
      await snapshot(ctx, r.version, data, label);
      return success(r.version, data);
    }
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
  if (pathname !== API_PATH && pathname !== BACKUPS_PATH) return fail(404, "NOT_FOUND");

  const passcode: unknown = deps.passcode;
  if (!validPasscodeConfig(passcode)) return fail(500, "SERVER_MISCONFIGURED");

  const header = request.headers.get("Authorization");
  const authOk = constantTimeEqual(header ?? "", "Bearer " + passcode) && header !== null;
  if (!authOk) return fail(401, "UNAUTHORIZED", { "WWW-Authenticate": "Bearer" });

  const method = request.method;
  if (pathname === BACKUPS_PATH) {
    if (method !== "GET") return fail(405, "METHOD_NOT_ALLOWED", { Allow: "GET" });
    if (!deps.backups) return fail(503, "BACKUP_NOT_CONFIGURED");
    let list: BackupMeta[];
    try {
      list = await deps.backups.list();
    } catch {
      return fail(503, "BACKUP_UNAVAILABLE");
    }
    return respond(200, { backups: list });
  }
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
    if (action === "restoreBackup" && (typeof obj.id !== "string" || !BACKUP_ID.test(obj.id))) {
      return fail(400, "BAD_REQUEST");
    }
    body = obj;
  }

  const ctx: Ctx = {
    store: deps.store,
    backups: deps.backups,
    now: deps.now ?? (() => new Date()),
    log: deps.log ?? ((m: string) => console.error(m)),
  };
  return storeAccess(ctx, method, body);
}

export async function handleRequest(request: Request, deps: ServerDeps): Promise<Response> {
  try {
    return await process(request, deps);
  } catch (err) {
    if (err instanceof StoreFailure) return fail(503, "STORE_UNAVAILABLE");
    return fail(500, "SERVER_ERROR");
  }
}
