import { Ledger } from "../ledger";
import type { ExpenseInput, LedgerErrorCode, SettlementInput } from "../ledger";
import type { KeyValueStore } from "./storage";

export const PASSCODE_KEY = "ingin-budget:passcode";
export const CACHE_KEY = "ingin-budget:cache:v1";

export type ApiAction =
  | { action: "addPerson"; name: string }
  | { action: "addExpense"; input: ExpenseInput }
  | { action: "updateExpense"; id: string; input: ExpenseInput }
  | { action: "deleteExpense"; id: string }
  | { action: "addSettlement"; input: SettlementInput }
  | { action: "deleteSettlement"; id: string }
  | { action: "replace"; data: unknown }
  | { action: "restoreBackup"; id: string };

export interface BackupMeta {
  id: string;
  savedAt: string;
  version: number;
  label: string;
  expenseCount: number;
  paymentCount: number;
}

export type ListBackupsResult =
  | { ok: true; backups: BackupMeta[] }
  | {
      ok: false;
      code: "UNAUTHORIZED" | "NETWORK" | "SERVER_ERROR" | "BACKUP_UNAVAILABLE" | "BACKUP_NOT_CONFIGURED";
    };

export type ApiErrorCode =
  | "UNAUTHORIZED"
  | "NETWORK"
  | "SERVER_ERROR"
  | LedgerErrorCode
  | "MISSING_MEMBERS"
  | "UNKNOWN_BACKUP"
  | "BACKUP_UNAVAILABLE"
  | "BACKUP_NOT_CONFIGURED";

export type ApiResult =
  | { ok: true; version: number; ledger: Ledger }
  | { ok: false; code: ApiErrorCode };

export interface Api {
  hasPasscode(): boolean;
  setPasscode(passcode: string): void;
  clearPasscode(): void;
  load(): Promise<ApiResult>;
  act(action: ApiAction): Promise<ApiResult>;
  listBackups(): Promise<ListBackupsResult>;
}

const TIMEOUT_MS = 15000;

const LEDGER_CODES: ReadonlySet<string> = new Set([
  "INVALID_NAME", "DUPLICATE_NAME", "UNKNOWN_PERSON", "SAME_PERSON",
  "INVALID_DESCRIPTION", "INVALID_AMOUNT", "INVALID_DATE", "INVALID_URL",
  "INVALID_SPLIT", "INVALID_NOTE", "OVERPAYMENT",
  "UNKNOWN_EXPENSE", "UNKNOWN_SETTLEMENT", "INVALID_DATA", "MISSING_MEMBERS",
]);

export function isValidPasscode(passcode: string): boolean {
  if (typeof passcode !== "string" || passcode.length < 12 || passcode.length > 100) return false;
  for (let i = 0; i < passcode.length; i++) {
    const c = passcode.charCodeAt(i);
    if (c < 0x20 || c > 0x7e) return false;
  }
  return true;
}

const SERVER_ERROR: ApiResult = { ok: false, code: "SERVER_ERROR" };
const NETWORK: ApiResult = { ok: false, code: "NETWORK" };

async function errorCode(res: Response): Promise<string | null> {
  try {
    const body = (await res.json()) as { error?: { code?: unknown } } | null;
    const code = body?.error?.code;
    return typeof code === "string" ? code : null;
  } catch {
    return null;
  }
}

function isMeta(m: unknown): m is BackupMeta {
  if (m === null || typeof m !== "object") return false;
  const o = m as Record<string, unknown>;
  return (
    typeof o.id === "string" &&
    typeof o.savedAt === "string" &&
    typeof o.version === "number" &&
    typeof o.label === "string" &&
    typeof o.expenseCount === "number" &&
    typeof o.paymentCount === "number"
  );
}

async function mapBackups(res: Response): Promise<ListBackupsResult> {
  const status = res.status;
  if (status === 200) {
    try {
      const body = (await res.json()) as { backups?: unknown } | null;
      if (body === null || typeof body !== "object" || !Array.isArray(body.backups)) {
        return { ok: false, code: "SERVER_ERROR" };
      }
      if (!body.backups.every(isMeta)) return { ok: false, code: "SERVER_ERROR" };
      return {
        ok: true,
        backups: body.backups.map((m: BackupMeta) => ({
          id: m.id,
          savedAt: m.savedAt,
          version: m.version,
          label: m.label,
          expenseCount: m.expenseCount,
          paymentCount: m.paymentCount,
        })),
      };
    } catch {
      return { ok: false, code: "SERVER_ERROR" };
    }
  }
  if (status === 401) return { ok: false, code: "UNAUTHORIZED" };
  if (status === 503) {
    const code = await errorCode(res);
    if (code === "BACKUP_UNAVAILABLE" || code === "BACKUP_NOT_CONFIGURED") return { ok: false, code };
  }
  return { ok: false, code: "SERVER_ERROR" };
}

async function mapResponse(res: Response): Promise<ApiResult> {
  const status = res.status;
  if (status === 200) {
    try {
      const body = (await res.json()) as { version?: unknown; data?: unknown } | null;
      if (body === null || typeof body !== "object" || typeof body.version !== "number") return SERVER_ERROR;
      const ledger = Ledger.fromJSON(body.data);
      if (ledger.findPersonByName("Elgine") === null || ledger.findPersonByName("Celine") === null) {
        return SERVER_ERROR;
      }
      return { ok: true, version: body.version, ledger };
    } catch {
      return SERVER_ERROR;
    }
  }
  if (status === 401) return { ok: false, code: "UNAUTHORIZED" };
  if (status === 503) {
    const code = await errorCode(res);
    if (code === "BACKUP_UNAVAILABLE" || code === "BACKUP_NOT_CONFIGURED") return { ok: false, code };
    return SERVER_ERROR;
  }
  if (status === 422) {
    try {
      const body = (await res.json()) as { error?: { code?: unknown } } | null;
      const code = body?.error?.code;
      if (typeof code === "string" && (LEDGER_CODES.has(code) || code === "UNKNOWN_BACKUP")) {
        return { ok: false, code: code as ApiErrorCode };
      }
    } catch {
      // fall through
    }
    return SERVER_ERROR;
  }
  return SERVER_ERROR;
}

export function createApi(opts: {
  fetch: typeof fetch;
  passcodeStore: KeyValueStore;
  baseUrl?: string;
}): Api {
  const baseUrl = opts.baseUrl ?? "";

  function passcode(): string | null {
    try {
      const v = opts.passcodeStore.getItem(PASSCODE_KEY);
      return typeof v === "string" && v !== "" ? v : null;
    } catch {
      return null;
    }
  }

  async function requestTo<T>(
    path: string,
    build: (pc: string, signal: AbortSignal) => RequestInit,
    map: (res: Response) => Promise<T>,
    unauthorized: T,
    network: T,
  ): Promise<T> {
    const pc = passcode();
    if (pc === null) return unauthorized;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<T>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(network);
      }, TIMEOUT_MS);
    });
    const run = async (): Promise<T> => {
      let res: Response;
      try {
        res = await opts.fetch(baseUrl + path, build(pc, controller.signal));
      } catch {
        return network;
      }
      return map(res);
    };
    try {
      return await Promise.race([run(), timeout]);
    } catch {
      return network;
    } finally {
      clearTimeout(timer);
    }
  }

  function request(build: (pc: string, signal: AbortSignal) => RequestInit): Promise<ApiResult> {
    return requestTo("/api/ledger", build, mapResponse, { ok: false, code: "UNAUTHORIZED" }, NETWORK);
  }

  return {
    hasPasscode: () => passcode() !== null,
    setPasscode(p: string) {
      opts.passcodeStore.setItem(PASSCODE_KEY, p);
    },
    clearPasscode() {
      opts.passcodeStore.removeItem(PASSCODE_KEY);
    },
    load() {
      return request((pc, signal) => ({
        method: "GET",
        headers: { Authorization: "Bearer " + pc },
        signal,
      }));
    },
    listBackups() {
      return requestTo<ListBackupsResult>(
        "/api/backups",
        (pc, signal) => ({ method: "GET", headers: { Authorization: "Bearer " + pc }, signal }),
        mapBackups,
        { ok: false, code: "UNAUTHORIZED" },
        { ok: false, code: "NETWORK" },
      );
    },
    act(action: ApiAction) {
      return request((pc, signal) => ({
        method: "POST",
        headers: { Authorization: "Bearer " + pc, "Content-Type": "application/json" },
        body: JSON.stringify(action),
        signal,
      }));
    },
  };
}
