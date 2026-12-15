import type { CasResult, LedgerStore, StoredLedger } from "../../server/handler";

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

/** In-memory LedgerStore with atomic compareAndSet. get/compareAndSet yield so concurrent requests interleave. */
export class MemoryStore implements LedgerStore {
  doc: StoredLedger | null = null;
  async get(): Promise<StoredLedger | null> {
    await Promise.resolve();
    return this.doc ? clone(this.doc) : null;
  }
  async compareAndSet(expectedVersion: number | null, data: unknown): Promise<CasResult> {
    await Promise.resolve();
    const current = this.doc ? this.doc.version : null;
    if (current !== expectedVersion) return { ok: false };
    const version = (expectedVersion ?? 0) + 1;
    this.doc = { version, data: clone(data) };
    return { ok: true, version };
  }
}

export const PASSCODE = "correct-horse-battery";
