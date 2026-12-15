import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { LedgerStore } from "../server/handler";

export interface StoreHandle {
  store: LedgerStore;
  cleanup(): Promise<void> | void;
}

/** Reusable LedgerStore contract suite (AC-26..30). */
export function runStoreContract(name: string, make: () => Promise<StoreHandle> | StoreHandle) {
  describe(`store contract: ${name}`, () => {
    let h: StoreHandle;
    let s: LedgerStore;
    beforeEach(async () => {
      h = await make();
      s = h.store;
    });
    afterEach(async () => {
      await h.cleanup();
    });

    const d1 = { a: 1, list: [1, 2, 3] };
    const d2 = { b: 2 };
    const d3 = { c: 3 };

    it("AC-26: empty get is null; first compareAndSet(null) -> version 1; get returns it", async () => {
      expect(await s.get()).toBeNull();
      expect(await s.compareAndSet(null, d1)).toEqual({ ok: true, version: 1 });
      expect(await s.get()).toEqual({ version: 1, data: d1 });
    });

    it("AC-27: compareAndSet(null) again fails and leaves the document unchanged", async () => {
      await s.compareAndSet(null, d1);
      expect(await s.compareAndSet(null, d2)).toEqual({ ok: false });
      expect(await s.get()).toEqual({ version: 1, data: d1 });
    });

    it("AC-28: version arithmetic and stale expected versions", async () => {
      await s.compareAndSet(null, d1);
      expect(await s.compareAndSet(1, d2)).toEqual({ ok: true, version: 2 });
      expect(await s.compareAndSet(1, d3)).toEqual({ ok: false });
      expect(await s.get()).toEqual({ version: 2, data: d2 });
      expect(await s.compareAndSet(2, d3)).toEqual({ ok: true, version: 3 });
      expect(await s.get()).toEqual({ version: 3, data: d3 });
    });

    it("AC-28: compareAndSet with a non-null expected version on an empty store fails", async () => {
      expect(await s.compareAndSet(1, d1)).toEqual({ ok: false });
      expect(await s.get()).toBeNull();
    });

    it("AC-29: data round-trips deep-equal including unicode and nesting", async () => {
      const data = {
        people: [{ id: "p1", name: "Céline 💕" }, { id: "p2", name: "Bánh mì 🍜" }],
        nested: { a: [1, [2, { b: null }], "x"], c: { d: { e: true, f: 0, g: "" } } },
        n: -5.5,
      };
      await s.compareAndSet(null, data);
      expect(await s.get()).toEqual({ version: 1, data });
    });

    it("AC-30: ten simultaneous compareAndSet(null) -> exactly one wins", async () => {
      const results = await Promise.all(
        Array.from({ length: 10 }, (_, i) => s.compareAndSet(null, { writer: i })),
      );
      const wins = results.filter((r) => r.ok);
      expect(wins.length).toBe(1);
      expect(results.filter((r) => !r.ok).length).toBe(9);
      const got = await s.get();
      expect(got!.version).toBe(1);
      expect((wins[0] as { ok: true; version: number }).version).toBe(1);
      const winner = results.findIndex((r) => r.ok);
      expect(got!.data).toEqual({ writer: winner });
    });
  });
}
