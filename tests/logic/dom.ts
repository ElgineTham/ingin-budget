// Small DOM helpers for the logic tests (copied/trimmed so this folder is self-contained).
// All lookups are by data-testid and can be scoped to one root (two-phones tests).
import { Ledger } from "../../src/ledger";
import { mountApp } from "../../src/ui/app";

export const KEY = "ingin-budget:ledger:v1";
export const NOW = () => new Date(2024, 2, 15, 10, 0);

export interface FakeStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
  map: Map<string, string>;
  writes: string[];
}

export function memStore(initial?: string | Ledger): FakeStore {
  const map = new Map<string, string>();
  if (typeof initial === "string") map.set(KEY, initial);
  else if (initial) map.set(KEY, JSON.stringify(initial.toJSON()));
  const writes: string[] = [];
  return {
    map,
    writes,
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      writes.push(k);
      map.set(k, String(v));
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

export function stored(store: FakeStore): Ledger {
  const raw = store.map.get(KEY);
  if (raw === undefined) throw new Error("nothing stored under the ledger key");
  return Ledger.fromJSON(JSON.parse(raw));
}

export function fmt(cents: number): string {
  const neg = cents < 0;
  const abs = Math.abs(cents);
  const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = String(abs % 100).padStart(2, "0");
  return `${neg ? "-" : ""}$${whole}.${frac}`;
}

export function go(hash: string): void {
  window.location.hash = hash;
  window.dispatchEvent(new window.HashChangeEvent("hashchange"));
}
export const hash = () => window.location.hash;

export function scope(root: ParentNode) {
  const q = (id: string): HTMLElement | null => root.querySelector(`[data-testid="${id}"]`);
  const must = (id: string): HTMLElement => {
    const el = q(id);
    if (!el) throw new Error(`missing element data-testid="${id}"`);
    return el;
  };
  const text = (id: string) => must(id).textContent!.trim();
  const val = (id: string) => (must(id) as HTMLInputElement).value;
  const ids = (prefix: string, within: ParentNode = root) =>
    Array.from(within.querySelectorAll(`[data-testid^="${prefix}"]`)).map((e) => e.getAttribute("data-testid")!);
  const child = (rowId: string, childId: string): HTMLElement | null => must(rowId).querySelector(`[data-testid="${childId}"]`);
  const childText = (rowId: string, childId: string) => {
    const el = child(rowId, childId);
    if (!el) throw new Error(`missing ${childId} inside ${rowId}`);
    return el.textContent!.trim();
  };
  const click = (id: string) => {
    must(id).dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
  };
  const set = (id: string, v: string) => {
    (must(id) as HTMLInputElement).value = v;
  };
  const setChecked = (id: string, v: boolean) => {
    (must(id) as HTMLInputElement).checked = v;
  };
  const select = (id: string, v: string) => {
    const el = must(id) as HTMLSelectElement;
    el.value = v;
    el.dispatchEvent(new window.Event("change", { bubbles: true }));
  };
  const attr = (id: string, name: string) => must(id).getAttribute(name);
  return { q, must, text, val, ids, child, childText, click, set, setChecked, select, attr };
}

const live: { root: HTMLElement; app: { unmount(): void } }[] = [];

export function mountLocal(store: FakeStore, h = "") {
  window.location.hash = h;
  const root = document.createElement("div");
  document.body.appendChild(root);
  const app = mountApp(root, { store: store as any, now: NOW });
  live.push({ root, app });
  return { root, app, ui: scope(root) };
}

export function track(root: HTMLElement, app: { unmount(): void }): void {
  live.push({ root, app });
}

export function cleanup(): void {
  for (const { root, app } of live.splice(0)) {
    try {
      app.unmount();
    } catch {
      /* ignore */
    }
    root.remove();
  }
  document.body.innerHTML = "";
  window.location.hash = "";
}
