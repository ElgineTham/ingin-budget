// Scenario A (fixed worked example) as plain data, shared by the ledger, server and UI tests.
import { Ledger } from "../../src/ledger";

export type ScenarioAction =
  | { action: "addPerson"; name: string }
  | { action: "addExpense"; input: any }
  | { action: "addSettlement"; input: any };

export const E1 = {
  description: "Groceries",
  amountCents: 9001,
  paidBy: "p1",
  date: "2024-03-01",
  split: { type: "equal", participants: ["p1", "p2", "p3"] },
  receiptUrl: "https://example.com/r1",
};
export const E2 = {
  description: "Concert",
  amountCents: 12000,
  paidBy: "p2",
  date: "2024-03-02",
  split: { type: "exact", shares: { p1: 7000, p2: 5000 } },
};
export const E3 = {
  description: "Taxi",
  amountCents: 1001,
  paidBy: "p3",
  date: "2024-03-03",
  split: { type: "equal", participants: ["p2", "p1"] },
  receiptUrl: "https://example.com/r3",
};
export const E4 = {
  description: "Gift",
  amountCents: 10000,
  paidBy: "p1",
  date: "2024-03-04",
  split: { type: "equal", participants: ["p2", "p3", "p4"] },
  receiptUrl: "  https://example.com/r4  ",
};
export const E5 = {
  description: "Rent",
  amountCents: 100000,
  paidBy: "p2",
  date: "2024-03-05",
  split: { type: "equal", participants: ["p1", "p2"] },
};
export const S1 = { from: "p2", to: "p1", amountCents: 2000, date: "2024-03-06", note: "venmo" };
export const S2 = { from: "p1", to: "p2", amountCents: 10000, date: "2024-03-07" };

export const PEOPLE = ["Elgine", "Celine", "Bob", "Dana"];

export const SCENARIO_ACTIONS: ScenarioAction[] = [
  ...PEOPLE.map((name) => ({ action: "addPerson" as const, name })),
  // Pairwise netting: s1 (Celine pays Elgine 2000) is only valid while Celine still owes Elgine on net,
  // so it must be recorded right after e1 (before e2/e5 flip the pair). Ids and dates are unchanged;
  // all dates are distinct, so creation order does not affect any ordering.
  { action: "addExpense", input: E1 },
  { action: "addSettlement", input: S1 },
  { action: "addExpense", input: E2 },
  { action: "addExpense", input: E3 },
  { action: "addExpense", input: E4 },
  { action: "addExpense", input: E5 },
  { action: "addSettlement", input: S2 },
];

export function apply(L: Ledger, a: ScenarioAction): void {
  const c = JSON.parse(JSON.stringify(a));
  if (c.action === "addPerson") L.addPerson(c.name);
  else if (c.action === "addExpense") L.addExpense(c.input);
  else L.addSettlement(c.input);
}

export function buildScenarioA(): Ledger {
  const L = new Ledger();
  for (const a of SCENARIO_ACTIONS) apply(L, a);
  return L;
}

export function snapshot(L: Ledger): string {
  return JSON.stringify(L.toJSON());
}

export function owedMatrix(L: Ledger, ids = ["p1", "p2", "p3", "p4"]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of ids) for (const c of ids) if (d !== c) out[`${d}>${c}`] = L.amountOwed(d, c);
  return out;
}

/**
 * Expected AC-14 matrix under pairwise netting (specs/pairwise-netting.md): every ordered pair,
 * 0 unless listed. Gross values were p1>p2 47000, p2>p1 4334, p1>p3 500, p3>p1 6333.
 */
export const AC14: Record<string, number> = {
  "p1>p2": 42666,
  "p3>p1": 5833,
  "p2>p3": 501,
  "p4>p1": 3333,
};
export function expectedMatrix(over: Record<string, number> = AC14, ids = ["p1", "p2", "p3", "p4"]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of ids) for (const c of ids) if (d !== c) out[`${d}>${c}`] = over[`${d}>${c}`] ?? 0;
  return out;
}
