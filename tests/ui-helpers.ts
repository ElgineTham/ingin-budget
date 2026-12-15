import { expect } from "vitest";
import { Ledger } from "../src/ledger";
import { mountApp } from "../src/ui/app";

export * from "./ui-store";
import { KEY, NOW } from "./ui-store";
import type { FakeStore } from "./ui-store";

export function stored(store: FakeStore): Ledger {
  const raw = store.map.get(KEY);
  expect(raw, "nothing stored under STORAGE_KEY").toBeDefined();
  return Ledger.fromJSON(JSON.parse(raw!));
}

export function base(withBob = false): Ledger {
  const L = new Ledger();
  L.addPerson("Elgine");
  L.addPerson("Celine");
  if (withBob) L.addPerson("Bob");
  return L;
}

export function eq(over: Record<string, any> = {}): any {
  return {
    description: "Groceries",
    amountCents: 9000,
    paidBy: "p1",
    date: "2024-03-05",
    split: { type: "equal", participants: ["p1", "p2", "p3"] },
    ...over,
  };
}

/** AC-15 data. */
export function seed15(): Ledger {
  const L = base(true);
  L.addExpense(eq());
  L.addExpense({
    description: "Concert",
    amountCents: 12000,
    paidBy: "p2",
    date: "2024-03-06",
    split: { type: "exact", shares: { p1: 7000, p2: 5000 } },
  });
  return L;
}

/** AC-17 data. */
export function seed17(): Ledger {
  const L = base(true);
  L.addExpense(eq({ receiptUrl: "https://example.com/r1" }));
  L.addExpense({
    description: "Loan",
    amountCents: 5000,
    paidBy: "p1",
    date: "2024-03-01",
    split: { type: "exact", shares: { p2: 5000 } },
  });
  L.addSettlement({ from: "p2", to: "p1", amountCents: 2000, date: "2024-03-10", note: "venmo" });
  return L;
}

const live: { root: HTMLElement; app: { unmount(): void } }[] = [];

export function mount(store: FakeStore, hash = "", now: () => Date = NOW) {
  window.location.hash = hash;
  const root = document.createElement("div");
  document.body.appendChild(root);
  const app = mountApp(root, { store: store as any, now });
  live.push({ root, app });
  return { root, app };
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

export function q(id: string): Element | null {
  return document.querySelector(`[data-testid="${id}"]`);
}
export function must(id: string): HTMLElement {
  const el = q(id);
  if (!el) throw new Error(`missing element data-testid="${id}"`);
  return el as HTMLElement;
}
export function text(id: string): string {
  return must(id).textContent!.trim();
}
export function val(id: string): string {
  return (must(id) as HTMLInputElement).value;
}
export function checked(id: string): boolean {
  return (must(id) as HTMLInputElement).checked;
}
export function attr(id: string, name: string): string | null {
  return must(id).getAttribute(name);
}
export function ids(prefix: string, within: ParentNode = document): string[] {
  return Array.from(within.querySelectorAll(`[data-testid^="${prefix}"]`)).map(
    (e) => e.getAttribute("data-testid")!,
  );
}
export function inRow(rowId: string, child: string): HTMLElement | null {
  return must(rowId).querySelector(`[data-testid="${child}"]`);
}
export function rowText(rowId: string, child: string): string {
  const el = inRow(rowId, child);
  if (!el) throw new Error(`missing ${child} inside ${rowId}`);
  return el.textContent!.trim();
}

export function click(id: string): void {
  must(id).dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
}
export function set(id: string, v: string): void {
  (must(id) as HTMLInputElement).value = v;
}
export function setChecked(id: string, v: boolean): void {
  (must(id) as HTMLInputElement).checked = v;
}
export function select(id: string, v: string): void {
  const el = must(id) as HTMLSelectElement;
  el.value = v;
  el.dispatchEvent(new window.Event("change", { bubbles: true }));
}
export function go(hash: string): void {
  window.location.hash = hash;
  window.dispatchEvent(new window.HashChangeEvent("hashchange"));
}
export function hash(): string {
  return window.location.hash;
}
export function optionList(id: string): { value: string; text: string }[] {
  return Array.from(must(id).querySelectorAll("option")).map((o) => ({
    value: (o as HTMLOptionElement).value,
    text: o.textContent!.trim(),
  }));
}

export function fillExpense(o: { description?: string; amount?: string; receipt?: string }): void {
  if (o.description !== undefined) set("field-description", o.description);
  if (o.amount !== undefined) set("field-amount", o.amount);
  if (o.receipt !== undefined) set("field-receipt", o.receipt);
}

export function state(store: FakeStore) {
  return { value: store.map.get(KEY), writes: store.writes.length };
}
export function expectUnsaved(store: FakeStore, baseline: ReturnType<typeof state>): void {
  expect(state(store)).toEqual(baseline);
}
