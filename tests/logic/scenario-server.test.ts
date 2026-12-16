// AC-27 (Scenario A through the server) and the server part of AC-48.
import { describe, it, expect } from "vitest";
import { Ledger } from "../../src/ledger";
import { handleRequest } from "../../server/handler";
import { MemoryStore, PASSCODE } from "./memory-store";
import { buildScenarioA, SCENARIO_ACTIONS, E4 } from "./scenario";

async function call(store: MemoryStore, method: "GET" | "POST", body?: unknown) {
  const res = await handleRequest(
    new Request("https://example.test/api/ledger", {
      method,
      headers: { Authorization: "Bearer " + PASSCODE, ...(method === "POST" ? { "Content-Type": "application/json" } : {}) },
      body: method === "POST" ? JSON.stringify(body) : undefined,
    }),
    { store, passcode: PASSCODE },
  );
  return { status: res.status, json: (await res.json()) as any };
}

describe("Scenario A through handleRequest", () => {
  it("AC-27 replaying Scenario A yields the same data as the local ledger, versions +1 per call, trimmed receipt, bad URL is 422", async () => {
    const store = new MemoryStore();
    const first = await call(store, "GET");
    expect(first.status).toBe(200);
    expect(first.json.version).toBe(1);

    // the server seeds Elgine (p1) and Celine (p2), so replay from the third person on
    let version = 1;
    for (const a of SCENARIO_ACTIONS.slice(2)) {
      const r = await call(store, "POST", a);
      expect(r.status, JSON.stringify(a)).toBe(200);
      expect(r.json.version, JSON.stringify(a)).toBe(version + 1);
      version = r.json.version;
    }
    expect(version).toBe(10);

    const local = buildScenarioA();
    expect(store.doc!.version).toBe(version);
    expect(store.doc!.data).toEqual(JSON.parse(JSON.stringify(local.toJSON())));
    const g = await call(store, "GET");
    expect(g.json.version).toBe(version);
    expect(g.json.data).toEqual(JSON.parse(JSON.stringify(local.toJSON())));

    const served = Ledger.fromJSON(g.json.data);
    expect(served.getExpense("e4").receiptUrl).toBe("https://example.com/r4");
    expect(served.amountOwed("p2", "p1")).toBe(0); // netted: Elgine owes Celine 42666
    expect(served.amountOwed("p1", "p2")).toBe(42666);
    expect(served.getSummary("p1").balanceCents).toBe(-33500);

    const bad = await call(store, "POST", { action: "addExpense", input: { ...E4, receiptUrl: "javascript:alert(1)" } });
    expect(bad.status).toBe(422);
    expect(bad.json).toEqual({ error: { code: "INVALID_URL" } });
    expect(store.doc!.version).toBe(version);
  });

  it("AC-48 unicode names, descriptions and receipts round-trip through the server unchanged", async () => {
    const store = new MemoryStore();
    const url = "https://bücher.example/%E6%94%B6%E6%8D%AE?id=1&x=%20";
    const p = await call(store, "POST", { action: "addPerson", name: "Céline 💕" });
    expect(p.status).toBe(200);
    const e = await call(store, "POST", {
      action: "addExpense",
      input: {
        description: "Bánh mì 🍜",
        amountCents: 1001,
        paidBy: "p1",
        date: "2024-03-01",
        split: { type: "equal", participants: ["p1", "p3"] },
        receiptUrl: `  ${url}  `,
      },
    });
    expect(e.status).toBe(200);
    const g = await call(store, "GET");
    const L = Ledger.fromJSON(g.json.data);
    expect(L.getPerson("p3").name).toBe("Céline 💕");
    expect(L.getExpense("e1").description).toBe("Bánh mì 🍜");
    expect(L.getExpense("e1").receiptUrl).toBe(url);
    expect(L.getExpense("e1").shares).toEqual({ p1: 501, p3: 500 });
    expect((L.getBreakdown("p3", "p1").items[0] as any).receiptUrl).toBe(url);
  });
});
