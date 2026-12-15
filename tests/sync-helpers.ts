import { Ledger } from "../src/ledger";
import { mountApp } from "../src/ui/app";
import { CACHE_KEY } from "../src/ui/api";
import type { Api, ApiAction, ApiResult, ApiErrorCode } from "../src/ui/api";
import { cleanup, memStore, NOW, must } from "./ui-helpers";
import type { FakeStore } from "./ui-helpers";

export * from "./ui-helpers";
export { CACHE_KEY };

export const PASS = "correct-horse-battery";

export interface Deferred<T> {
  promise: Promise<T>;
  resolve(v: T): void;
}
export function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** Scripted Api: every load/act returns a controllable promise and is recorded. */
export class FakeApi implements Api {
  passcode: string | null;
  log: unknown[][] = [];
  loads: Deferred<ApiResult>[] = [];
  acts: { action: ApiAction; d: Deferred<ApiResult> }[] = [];
  lists: Deferred<any>[] = [];
  constructor(passcode: string | null = PASS) {
    this.passcode = passcode;
  }
  hasPasscode(): boolean {
    return !!this.passcode;
  }
  setPasscode(p: string): void {
    this.log.push(["setPasscode", p]);
    this.passcode = p;
  }
  clearPasscode(): void {
    this.log.push(["clearPasscode"]);
    this.passcode = null;
  }
  load(): Promise<ApiResult> {
    this.log.push(["load"]);
    const d = deferred<ApiResult>();
    this.loads.push(d);
    return d.promise;
  }
  act(action: ApiAction): Promise<ApiResult> {
    this.log.push(["act", action]);
    const d = deferred<ApiResult>();
    this.acts.push({ action, d });
    return d.promise;
  }
  listBackups(): Promise<any> {
    this.log.push(["listBackups"]);
    const d = deferred<any>();
    this.lists.push(d);
    return d.promise;
  }
  resolveList(r: any, i = this.lists.length - 1): void {
    this.lists[i].resolve(r);
  }
  get listCount(): number {
    return this.lists.length;
  }
  resolveLoad(r: ApiResult, i = this.loads.length - 1): void {
    this.loads[i].resolve(r);
  }
  resolveAct(r: ApiResult, i = this.acts.length - 1): void {
    this.acts[i].d.resolve(r);
  }
  get loadCount(): number {
    return this.loads.length;
  }
  get actCount(): number {
    return this.acts.length;
  }
  count(name: string): number {
    return this.log.filter((e) => e[0] === name).length;
  }
}

export const ok = (version: number, ledger: Ledger): ApiResult => ({ ok: true, version, ledger });
export const fail = (code: ApiErrorCode): ApiResult => ({ ok: false, code });

export const settle = () => new Promise<void>((r) => setTimeout(r, 0));

export function plain(x: unknown): any {
  return JSON.parse(JSON.stringify(x));
}
export function cloneL(L: Ledger): Ledger {
  return Ledger.fromJSON(plain(L.toJSON()));
}

export const DINNER = {
  description: "Dinner",
  amountCents: 4550,
  paidBy: "p1",
  date: "2024-03-10",
  split: { type: "equal", participants: ["p1", "p2"] },
} as const;

/** Elgine (p1) + Celine (p2). */
export function A(): Ledger {
  const L = new Ledger();
  L.addPerson("Elgine");
  L.addPerson("Celine");
  return L;
}
/** A + e1 Dinner (p2 owes p1 $22.75). */
export function A1(): Ledger {
  const L = A();
  L.addExpense({ ...DINNER, split: { ...DINNER.split, participants: [...DINNER.split.participants] } } as any);
  return L;
}
/** The "other phone" adds an expense. */
export function withOther(L: Ledger, description = "Rent"): Ledger {
  const c = cloneL(L);
  c.addExpense({
    description,
    amountCents: 10000,
    paidBy: "p2",
    date: "2024-03-12",
    split: { type: "equal", participants: ["p1", "p2"] },
  } as any);
  return c;
}

export function putCache(store: FakeStore, ledger: Ledger, version: number): void {
  store.map.set(CACHE_KEY, JSON.stringify({ version, data: ledger.toJSON() }));
}
export function readCache(store: FakeStore): { version: number; ledger: Ledger } | null {
  const raw = store.map.get(CACHE_KEY);
  if (raw === undefined) return null;
  const o = JSON.parse(raw);
  return { version: o.version, ledger: Ledger.fromJSON(o.data) };
}
export function cacheWrites(store: FakeStore): number {
  return store.writes.filter((k) => k === CACHE_KEY).length;
}

const live: { root: HTMLElement; app: { unmount(): void } }[] = [];

export function mountSync(api: Api, opts: { store?: FakeStore; hash?: string; now?: () => Date } = {}) {
  const store = opts.store ?? memStore();
  window.location.hash = opts.hash ?? "";
  const root = document.createElement("div");
  document.body.appendChild(root);
  const app = mountApp(root, { store: store as any, now: opts.now ?? NOW, api });
  live.push({ root, app });
  return { root, app, store };
}

/** Cache a ledger, mount at `hash`, and resolve the startup load with the same data. */
export async function boot(api: FakeApi, ledger: Ledger, hash = "", version = 1, store: FakeStore = memStore()) {
  putCache(store, ledger, version);
  const m = mountSync(api, { store, hash });
  api.resolveLoad(ok(version, ledger));
  await settle();
  return m;
}

export function cleanupSync(): void {
  for (const { root, app } of live.splice(0)) {
    try {
      app.unmount();
    } catch {
      /* ignore */
    }
    root.remove();
  }
  delete (document as any).visibilityState;
  cleanup();
}

export function setVisibility(v: "visible" | "hidden"): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => v });
}
export function fireVisibility(v: "visible" | "hidden"): void {
  setVisibility(v);
  document.dispatchEvent(new Event("visibilitychange"));
}

export function pressKey(
  id: string | HTMLElement,
  key: string,
  init: { isComposing?: boolean } = {},
): KeyboardEvent {
  const el = typeof id === "string" ? must(id) : id;
  const ev = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    isComposing: init.isComposing ?? false,
  });
  el.dispatchEvent(ev);
  return ev;
}

export function isDisabled(id: string): boolean {
  return (must(id) as HTMLButtonElement).disabled;
}
