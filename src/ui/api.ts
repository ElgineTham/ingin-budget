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
  | { action: "replace"; data: unknown };

export type ApiErrorCode =
  | "UNAUTHORIZED"
  | "NETWORK"
  | "SERVER_ERROR"
  | LedgerErrorCode
  | "MISSING_MEMBERS";

export type ApiResult =
  | { ok: true; version: number; ledger: Ledger }
  | { ok: false; code: ApiErrorCode };

export interface Api {
  hasPasscode(): boolean;
  setPasscode(passcode: string): void;
  clearPasscode(): void;
  load(): Promise<ApiResult>;
  act(action: ApiAction): Promise<ApiResult>;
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
  if (status === 422) {
    try {
      const body = (await res.json()) as { error?: { code?: unknown } } | null;
      const code = body?.error?.code;
      if (typeof code === "string" && LEDGER_CODES.has(code)) {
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

  async function request(
    build: (pc: string, signal: AbortSignal) => RequestInit,
  ): Promise<ApiResult> {
    const pc = passcode();
    if (pc === null) return { ok: false, code: "UNAUTHORIZED" };
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<ApiResult>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(NETWORK);
      }, TIMEOUT_MS);
    });
    const run = async (): Promise<ApiResult> => {
      let res: Response;
      try {
        res = await opts.fetch(baseUrl + "/api/ledger", build(pc, controller.signal));
      } catch {
        return NETWORK;
      }
      return mapResponse(res);
    };
    try {
      return await Promise.race([run(), timeout]);
    } catch {
      return NETWORK;
    } finally {
      clearTimeout(timer);
    }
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
