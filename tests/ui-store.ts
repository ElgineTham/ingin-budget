import { Ledger } from "../src/ledger";

// Spec: STORAGE_KEY = "ingin-budget:ledger:v1" (module location is not contracted, so literal here).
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

export function throwingStore(initial: Ledger): FakeStore {
  const s = memStore(initial);
  s.setItem = () => {
    throw new Error("quota exceeded");
  };
  return s;
}
