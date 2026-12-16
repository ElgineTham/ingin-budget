// @vitest-environment happy-dom
// @vitest-environment-options {"url": "http://localhost:3000/"}
// Two sync-mode apps wired to one in-memory store through handleRequest (AC-37 .. AC-41).
// The tests share one server and run in order, exactly as the spec's story does.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { Ledger } from "../../src/ledger";
import { handleRequest } from "../../server/handler";
import { createApi } from "../../src/ui/api";
import { mountApp } from "../../src/ui/app";
import { MemoryStore, PASSCODE } from "./memory-store";
import { memStore, NOW, go, scope, track, cleanup } from "./dom";

const server = new MemoryStore();

function makePhone() {
  const storage = memStore(); // acts as this phone's localStorage (passcode + cache)
  const fetchFn = ((url: string, init: any) =>
    handleRequest(new Request("https://example.test" + url, init), { store: server, passcode: PASSCODE })) as any;
  const api = createApi({ fetch: fetchFn, passcodeStore: storage as any });
  const root = document.createElement("div");
  document.body.appendChild(root);
  const app = mountApp(root, { store: storage as any, now: NOW, api });
  track(root, app);
  return { root, ui: scope(root), api, storage };
}
type Phone = ReturnType<typeof makePhone>;

async function unlock(p: Phone) {
  p.ui.set("passcode-input", PASSCODE);
  p.ui.click("passcode-submit");
  await vi.waitFor(() => expect(p.ui.q("person-balance-p1")).not.toBeNull());
}

function balances(p: Phone) {
  return [p.ui.text("person-balance-p1"), p.ui.text("person-balance-p2")];
}
async function waitBalances(p: Phone, e: string, c: string) {
  await vi.waitFor(() => expect(balances(p)).toEqual([e, c]));
}
function fillExpense(p: Phone, o: { description: string; amount: string; paidBy?: string; receipt?: string }) {
  p.ui.set("field-description", o.description);
  p.ui.set("field-amount", o.amount);
  if (o.paidBy) p.ui.select("field-paid-by", o.paidBy);
  if (o.receipt !== undefined) p.ui.set("field-receipt", o.receipt);
}
function stateOnServer(): Ledger {
  return Ledger.fromJSON(server.doc!.data);
}
function fireVisible() {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  document.dispatchEvent(new Event("visibilitychange"));
}

let A: Phone;
let B: Phone;

beforeAll(async () => {
  window.location.hash = "#/";
  A = makePhone();
  B = makePhone();
});
afterAll(() => {
  delete (document as any).visibilityState;
  cleanup();
});

describe("two phones, one server", () => {
  it("AC-37 both phones start at $0.00 for Elgine and Celine", async () => {
    expect(A.ui.q("passcode-screen")).not.toBeNull();
    await unlock(A);
    await unlock(B);
    expect(balances(A)).toEqual(["$0.00", "$0.00"]);
    expect(balances(B)).toEqual(["$0.00", "$0.00"]);
  });

  it("AC-38 phone A adds Groceries; A shows +$45.00 / -$45.00 while B still shows $0.00", async () => {
    go("#/expense/new");
    fillExpense(A, { description: "Groceries", amount: "90.01", receipt: "https://example.com/g" });
    A.ui.setChecked("field-participant-p1", true);
    A.ui.setChecked("field-participant-p2", true);
    A.ui.click("form-submit");
    await vi.waitFor(() => expect(window.location.hash).toBe("#/"));
    await waitBalances(A, "+$45.00", "-$45.00");
    const L = stateOnServer();
    expect(L.getExpense("e1").shares).toEqual({ p1: 4501, p2: 4500 });
    expect(L.amountOwed("p2", "p1")).toBe(4500);
    expect(balances(B)).toEqual(["$0.00", "$0.00"]);
  });

  it("AC-39 phone B refreshes and sees the balances and the receipt link", async () => {
    B.ui.click("sync-refresh");
    await waitBalances(B, "+$45.00", "-$45.00");
    go("#/breakdown/p2/p1");
    expect(B.ui.text("breakdown-total")).toBe("$45.00");
    expect(B.ui.ids("breakdown-item-")).toEqual(["breakdown-item-e1"]);
    expect(B.ui.child("breakdown-item-e1", "item-receipt")!.getAttribute("href")).toBe("https://example.com/g");
    expect(B.ui.childText("breakdown-item-e1", "item-label")).toBe("Groceries");
    go("#/");
  });

  it("AC-40 phone B records a payment; phone A shows the same after a visibility refresh", async () => {
    go("#/payment/new");
    B.ui.set("field-amount", "20.00");
    B.ui.set("field-note", "cash");
    B.ui.click("form-submit");
    await vi.waitFor(() => expect(window.location.hash).toBe("#/"));
    await waitBalances(B, "+$25.00", "-$25.00");
    fireVisible();
    await waitBalances(A, "+$25.00", "-$25.00");
    const L = stateOnServer();
    expect(L.listSettlements()).toEqual([{ id: "s1", from: "p2", to: "p1", amountCents: 2000, date: "2024-03-15", note: "cash" }]);
    expect(L.amountOwed("p2", "p1")).toBe(2500);
  });

  it("AC-41 no lost update: both phones submit before either response is awaited", async () => {
    // make sure both phones hold the same data
    fireVisible();
    await waitBalances(A, "+$25.00", "-$25.00");
    await waitBalances(B, "+$25.00", "-$25.00");

    go("#/expense/new");
    fillExpense(A, { description: "Taxi", amount: "10.00", paidBy: "p2" });
    fillExpense(B, { description: "Coffee", amount: "6.00", paidBy: "p1" });
    for (const p of [A, B]) {
      p.ui.setChecked("field-participant-p1", true);
      p.ui.setChecked("field-participant-p2", true);
    }
    // both clicks happen synchronously, before any response can be processed
    A.ui.click("form-submit");
    B.ui.click("form-submit");
    expect((A.ui.must("form-submit") as HTMLButtonElement).disabled).toBe(true);
    expect((B.ui.must("form-submit") as HTMLButtonElement).disabled).toBe(true);

    await vi.waitFor(() => {
      const L = stateOnServer();
      expect(L.listExpenses().map((e) => e.description).sort()).toEqual(["Coffee", "Groceries", "Taxi"]);
    });
    await vi.waitFor(() => expect(window.location.hash).toBe("#/"));
    go("#/");
    fireVisible();
    B.ui.click("sync-refresh");
    await waitBalances(A, "+$23.00", "-$23.00");
    await waitBalances(B, "+$23.00", "-$23.00");

    const L = stateOnServer();
    const taxi = L.listExpenses().filter((e) => e.description === "Taxi");
    const coffee = L.listExpenses().filter((e) => e.description === "Coffee");
    expect(taxi).toHaveLength(1);
    expect(coffee).toHaveLength(1);
    // netted: Celine owes Elgine 2800, Elgine owes Celine 500 -> Celine owes Elgine 2300
    expect(L.amountOwed("p2", "p1")).toBe(2300);
    expect(L.amountOwed("p1", "p2")).toBe(0);
    for (const p of [A, B]) {
      p.ui.click("person-toggle-p1");
      expect(p.ui.childText("request-row-p1-p2", "row-amount")).toBe("$23.00");
      expect(p.ui.q("pay-row-p1-p2")).toBeNull();
    }
  });
});
