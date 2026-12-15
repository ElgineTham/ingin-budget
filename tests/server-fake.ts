import type { CasResult, LedgerStore, StoredLedger } from "../server/handler";

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

/** In-memory LedgerStore with atomic compareAndSet, call counters and fault hooks. */
export class FakeLedgerStore implements LedgerStore {
  doc: StoredLedger | null;
  getCalls = 0;
  casCalls = 0;
  casSuccesses = 0;
  /** Number of upcoming compareAndSet calls forced to return {ok:false} without writing (Infinity allowed). */
  failNextCas = 0;
  /** Runs before each compareAndSet decides (1-based call number). May mutate `doc` to simulate another writer. */
  beforeCas?: (callNumber: number) => void;

  constructor(initial: StoredLedger | null = null) {
    this.doc = initial ? clone(initial) : null;
  }

  async get(): Promise<StoredLedger | null> {
    this.getCalls++;
    await Promise.resolve();
    return this.doc ? clone(this.doc) : null;
  }

  async compareAndSet(expectedVersion: number | null, data: unknown): Promise<CasResult> {
    const n = ++this.casCalls;
    await Promise.resolve();
    // From here on everything is synchronous: atomic.
    this.beforeCas?.(n);
    if (this.failNextCas > 0) {
      this.failNextCas--;
      return { ok: false };
    }
    const current = this.doc ? this.doc.version : null;
    if (current !== expectedVersion) return { ok: false };
    const version = (expectedVersion ?? 0) + 1;
    this.doc = { version, data: clone(data) };
    this.casSuccesses++;
    return { ok: true, version };
  }
}
