import { Ledger } from "../ledger";
import { todayLocal } from "./dates";

export const MEMBERS = ["Elgine", "Celine"] as const;
export const STORAGE_KEY = "ingin-budget:ledger:v1";

export type KeyValueStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function hasMembers(ledger: Ledger): boolean {
  return MEMBERS.every((n) => ledger.findPersonByName(n) !== null);
}

export function saveLedger(store: KeyValueStore, ledger: Ledger): boolean {
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(ledger.toJSON()));
    return true;
  } catch {
    return false;
  }
}

export function loadLedger(
  store: KeyValueStore,
): { status: "ok"; ledger: Ledger; seeded: boolean } | { status: "corrupt"; raw: string } {
  const raw = store.getItem(STORAGE_KEY);
  if (raw === null) {
    const ledger = new Ledger();
    ledger.addPerson("Elgine");
    ledger.addPerson("Celine");
    saveLedger(store, ledger);
    return { status: "ok", ledger, seeded: true };
  }
  try {
    const ledger = Ledger.fromJSON(JSON.parse(raw));
    if (hasMembers(ledger)) return { status: "ok", ledger, seeded: false };
  } catch {
    // fall through to corrupt
  }
  return { status: "corrupt", raw };
}

export function parseBackup(
  text: string,
): { ok: true; ledger: Ledger } | { ok: false; code: "INVALID_JSON" | "INVALID_DATA" | "MISSING_MEMBERS" } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, code: "INVALID_JSON" };
  }
  let ledger: Ledger;
  try {
    ledger = Ledger.fromJSON(data);
  } catch {
    return { ok: false, code: "INVALID_DATA" };
  }
  if (!hasMembers(ledger)) return { ok: false, code: "MISSING_MEMBERS" };
  return { ok: true, ledger };
}

export function exportText(ledger: Ledger): string {
  return JSON.stringify(ledger.toJSON(), null, 2);
}

export function exportFilename(now: Date): string {
  return "ingin-budget-backup-" + todayLocal(now) + ".json";
}
