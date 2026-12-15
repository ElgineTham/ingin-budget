import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import net from "node:net";
import type { BackupMeta, BackupStore } from "../server/handler";

/*
 * A Lua-capable Redis is required to test the store faithfully (no fake can run its scripts).
 * Two variants run the same contract:
 *   1. local: spawns `redis-server` on a free port if the binary is on PATH (skipped otherwise),
 *      talking RESP through a tiny client below that exposes the `eval(script, keys, args)` shape
 *      of @upstash/redis;
 *   2. upstash: RUN_REDIS_TESTS=1 with the BACKUP_ or default Upstash env vars set.
 */

// ---------------- minimal RESP client ----------------
type Reply = string | number | null | Reply[] | Error;

class RespClient {
  private sock!: net.Socket;
  private buf = Buffer.alloc(0);
  private waiters: { resolve(v: Reply): void; reject(e: Error): void }[] = [];

  static async connect(port: number): Promise<RespClient> {
    const c = new RespClient();
    await new Promise<void>((resolve, reject) => {
      c.sock = net.connect(port, "127.0.0.1", () => resolve());
      c.sock.once("error", reject);
    });
    c.sock.on("data", (d) => {
      c.buf = Buffer.concat([c.buf, d]);
      c.drain();
    });
    return c;
  }

  private parse(b: Buffer, pos: number): { v: Reply; next: number } | null {
    if (pos >= b.length) return null;
    const type = String.fromCharCode(b[pos]);
    const eol = b.indexOf("\r\n", pos);
    if (eol < 0) return null;
    const line = b.toString("utf8", pos + 1, eol);
    const after = eol + 2;
    switch (type) {
      case "+":
        return { v: line, next: after };
      case "-":
        return { v: new Error(line), next: after };
      case ":":
        return { v: Number(line), next: after };
      case "$": {
        const n = Number(line);
        if (n < 0) return { v: null, next: after };
        if (b.length < after + n + 2) return null;
        return { v: b.toString("utf8", after, after + n), next: after + n + 2 };
      }
      case "*": {
        const n = Number(line);
        if (n < 0) return { v: null, next: after };
        const out: Reply[] = [];
        let p = after;
        for (let i = 0; i < n; i++) {
          const r = this.parse(b, p);
          if (!r) return null;
          out.push(r.v);
          p = r.next;
        }
        return { v: out, next: p };
      }
      default:
        throw new Error("bad RESP type " + type);
    }
  }

  private drain(): void {
    for (;;) {
      const r = this.parse(this.buf, 0);
      if (!r) return;
      this.buf = this.buf.subarray(r.next);
      const w = this.waiters.shift();
      if (!w) return;
      if (r.v instanceof Error) w.reject(r.v);
      else w.resolve(r.v);
    }
  }

  cmd(...args: (string | number)[]): Promise<Reply> {
    const parts = args.map((a) => {
      const s = String(a);
      return `$${Buffer.byteLength(s)}\r\n${s}\r\n`;
    });
    const msg = `*${args.length}\r\n${parts.join("")}`;
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject });
      this.sock.write(msg);
    });
  }

  /** Same shape as @upstash/redis `eval`. */
  eval(script: string, keys: string[], args: (string | number)[]): Promise<any> {
    return this.cmd("EVAL", script, keys.length, ...keys, ...args.map(String));
  }

  close(): void {
    this.sock.destroy();
  }
}

// ---------------- contract suite ----------------
interface Handle {
  store: BackupStore;
  /** raw access for corruption tests and layout checks */
  raw: { set(k: string, v: string): Promise<unknown>; lpush(k: string, v: string): Promise<unknown>; get(k: string): Promise<string | null>; lrange(k: string): Promise<string[]>; keys(p: string): Promise<string[]> };
  prefix: string;
  cleanup(): Promise<void> | void;
}

const mk = (i: number, over: Partial<BackupMeta> = {}): BackupMeta => ({
  id: `${1710000000000 + i}-${i + 1}`,
  savedAt: new Date(1710000000000 + i).toISOString(),
  version: i + 1,
  label: `Added "Item ${i}"`,
  expenseCount: i,
  paymentCount: 0,
  ...over,
});
const dataFor = (i: number) => ({ n: i, people: [{ id: "p1", name: "Elgine" }], list: [i, [i, { x: null }]] });

function runBackupStoreContract(name: string, make: () => Promise<Handle> | Handle) {
  describe(`backup store contract: ${name}`, () => {
    let h: Handle;
    let s: BackupStore;
    beforeEach(async () => {
      h = await make();
      s = h.store;
    });
    // each handle's cleanup is run in afterEach via vitest's onTestFinished-style wrapper below
    const done = async () => h.cleanup();

    it("empty store: list is [] and get is null", async () => {
      try {
        expect(await s.list()).toEqual([]);
        expect(await s.get("1-1")).toBeNull();
      } finally {
        await done();
      }
    });

    it("AC-7: add 3 then list newest first; get returns each data deep-equal", async () => {
      try {
        for (let i = 0; i < 3; i++) await s.add(mk(i), dataFor(i));
        const l = await s.list();
        expect(l).toEqual([mk(2), mk(1), mk(0)]);
        for (let i = 0; i < 3; i++) expect(await s.get(mk(i).id)).toEqual(dataFor(i));
        expect(await s.get("999-999")).toBeNull();
      } finally {
        await done();
      }
    });

    it("AC-7: storage layout is <prefix>:data:<id> = 'j:'+JSON and <prefix>:index list with newest at head", async () => {
      try {
        await s.add(mk(0), dataFor(0));
        await s.add(mk(1), dataFor(1));
        expect(await h.raw.get(`${h.prefix}:data:${mk(0).id}`)).toBe("j:" + JSON.stringify(dataFor(0)));
        const idx = await h.raw.lrange(`${h.prefix}:index`);
        expect(idx.length).toBe(2);
        expect(idx.every((v) => v.startsWith("j:"))).toBe(true);
        expect(JSON.parse(idx[0].slice(2))).toEqual(mk(1));
        expect(JSON.parse(idx[1].slice(2))).toEqual(mk(0));
      } finally {
        await done();
      }
    });

    it("AC-8: 101 adds keep exactly 100; the first is gone from list and get; order newest first", async () => {
      try {
        for (let i = 0; i < 101; i++) await s.add(mk(i), dataFor(i));
        const l = await s.list();
        expect(l.length).toBe(100);
        expect(l.map((m) => m.id)).toEqual(Array.from({ length: 100 }, (_, k) => mk(100 - k).id));
        expect(l.find((m) => m.id === mk(0).id)).toBeUndefined();
        expect(await s.get(mk(0).id)).toBeNull();
        expect(await s.get(mk(1).id)).toEqual(dataFor(1));
        expect(await s.get(mk(100).id)).toEqual(dataFor(100));
        // evicted data keys are really deleted, not left behind
        const dataKeys = await h.raw.keys(`${h.prefix}:data:*`);
        expect(dataKeys.length).toBe(100);
        // the raw index list is trimmed to exactly 100 rows too
        expect((await h.raw.lrange(`${h.prefix}:index`)).length).toBe(100);
      } finally {
        await done();
      }
    });

    it("AC-36: exactly 100 snapshots evicts nothing; the 101st evicts exactly one", async () => {
      try {
        for (let i = 0; i < 100; i++) await s.add(mk(i), dataFor(i));
        expect((await s.list()).length).toBe(100);
        expect(await s.get(mk(0).id)).toEqual(dataFor(0));
        await s.add(mk(100), dataFor(100));
        const l = await s.list();
        expect(l.length).toBe(100);
        expect(l[0].id).toBe(mk(100).id);
        expect(l[99].id).toBe(mk(1).id);
        expect(await s.get(mk(0).id)).toBeNull();
        expect(await s.get(mk(1).id)).toEqual(dataFor(1));
      } finally {
        await done();
      }
    });

    it("AC-9: adding an existing id leaves one entry with the newer meta and data, at the head", async () => {
      try {
        await s.add(mk(0), dataFor(0));
        await s.add(mk(1), dataFor(1));
        await s.add(mk(2), dataFor(2));
        const again = mk(0, { label: "Edited again", version: 77, expenseCount: 9 });
        await s.add(again, { replaced: true });
        const l = await s.list();
        expect(l.map((m) => m.id)).toEqual([mk(0).id, mk(2).id, mk(1).id]);
        expect(l[0]).toEqual(again);
        expect(await s.get(mk(0).id)).toEqual({ replaced: true });
        expect((await h.raw.lrange(`${h.prefix}:index`)).length).toBe(3);
      } finally {
        await done();
      }
    });

    it("AC-9/AC-36: re-adding an id at full capacity does not evict anything", async () => {
      try {
        for (let i = 0; i < 100; i++) await s.add(mk(i), dataFor(i));
        await s.add(mk(50, { label: "again" }), { again: 1 });
        const l = await s.list();
        expect(l.length).toBe(100);
        expect(l[0].label).toBe("again");
        expect(await s.get(mk(0).id)).toEqual(dataFor(0));
      } finally {
        await done();
      }
    });

    it("AC-38: unicode labels, names and data survive the round trip", async () => {
      try {
        const m = mk(5, { label: 'Added "Café ☕" for Élodie 💕' });
        const d = { people: [{ id: "p1", name: "Élodie" }], note: "Café ☕ 日本語" };
        await s.add(m, d);
        expect(await s.list()).toEqual([m]);
        expect(await s.get(m.id)).toEqual(d);
      } finally {
        await done();
      }
    });

    it("stored data values that do not start with 'j:' or do not parse make get reject", async () => {
      try {
        await h.raw.set(`${h.prefix}:data:1-1`, "plain text");
        await h.raw.set(`${h.prefix}:data:2-2`, "j:{not json");
        await expect(s.get("1-1")).rejects.toBeDefined();
        await expect(s.get("2-2")).rejects.toBeDefined();
      } finally {
        await done();
      }
    });

    it("stored index values that do not start with 'j:' or do not parse make list reject", async () => {
      try {
        await h.raw.lpush(`${h.prefix}:index`, "no prefix");
        await expect(s.list()).rejects.toBeDefined();
      } finally {
        await done();
      }
      h = await make();
      s = h.store;
      try {
        await h.raw.lpush(`${h.prefix}:index`, "j:{broken");
        await expect(s.list()).rejects.toBeDefined();
      } finally {
        await done();
      }
    });
  });
}

// ---------------- variant 1: local redis-server ----------------
const hasLocalRedis = spawnSync("redis-server", ["--version"]).status === 0;

describe.skipIf(!hasLocalRedis)("local redis-server", () => {
  let proc: ChildProcess;
  let port: number;
  let client: RespClient;

  beforeAll(async () => {
    port = 20000 + Math.floor(Math.random() * 20000);
    proc = spawn("redis-server", ["--port", String(port), "--save", "", "--appendonly", "no", "--bind", "127.0.0.1"], {
      stdio: "ignore",
    });
    let lastErr: unknown;
    for (let i = 0; i < 100; i++) {
      try {
        client = await RespClient.connect(port);
        await client.cmd("PING");
        return;
      } catch (e) {
        lastErr = e;
        await new Promise((r) => setTimeout(r, 50));
      }
    }
    throw lastErr;
  }, 15000);

  afterAll(() => {
    client?.close();
    proc?.kill();
  });

  runBackupStoreContract("redis-server (Lua)", async () => {
    const { createRedisBackupStore } = await import("../server/backup-store");
    await client.cmd("FLUSHALL");
    const prefix = "ingin-budget:backup";
    return {
      store: createRedisBackupStore(client as any),
      prefix,
      raw: {
        set: (k, v) => client.cmd("SET", k, v),
        lpush: (k, v) => client.cmd("LPUSH", k, v),
        get: async (k) => (await client.cmd("GET", k)) as string | null,
        lrange: async (k) => (await client.cmd("LRANGE", k, 0, -1)) as string[],
        keys: async (p) => (await client.cmd("KEYS", p)) as string[],
      },
      cleanup: async () => {
        await client.cmd("FLUSHALL");
      },
    };
  });

  it("a custom prefix is honored and the default prefix is ingin-budget:backup", async () => {
    const { createRedisBackupStore } = await import("../server/backup-store");
    await client.cmd("FLUSHALL");
    const custom = createRedisBackupStore(client as any, "tprefix");
    await custom.add(mk(0), dataFor(0));
    expect(await client.cmd("GET", `tprefix:data:${mk(0).id}`)).toBe("j:" + JSON.stringify(dataFor(0)));
    expect(((await client.cmd("KEYS", "ingin-budget:backup*")) as string[]).length).toBe(0);
    const def = createRedisBackupStore(client as any);
    await def.add(mk(1), dataFor(1));
    expect(await client.cmd("GET", `ingin-budget:backup:data:${mk(1).id}`)).toBe("j:" + JSON.stringify(dataFor(1)));
    expect(await def.list()).toEqual([mk(1)]);
    expect(await custom.list()).toEqual([mk(0)]);
    await client.cmd("FLUSHALL");
  });

  it("uses only redis.eval", async () => {
    const { createRedisBackupStore } = await import("../server/backup-store");
    await client.cmd("FLUSHALL");
    const calls: string[] = [];
    const spy = new Proxy(
      {},
      {
        get(_t, prop) {
          calls.push(String(prop));
          if (prop === "eval") return (...a: any[]) => (client as any).eval(...a);
          return undefined;
        },
      },
    );
    const st = createRedisBackupStore(spy as any, "spyprefix");
    await st.add(mk(0), dataFor(0));
    await st.list();
    await st.get(mk(0).id);
    expect(new Set(calls)).toEqual(new Set(["eval"]));
    await client.cmd("FLUSHALL");
  });

  it("a failed add (eval rejecting) leaves no partial snapshot", async () => {
    const { createRedisBackupStore } = await import("../server/backup-store");
    await client.cmd("FLUSHALL");
    const broken = { eval: async () => { throw new Error("network"); } };
    await expect(createRedisBackupStore(broken as any, "bp").add(mk(0), dataFor(0))).rejects.toBeDefined();
    expect(((await client.cmd("KEYS", "bp*")) as string[]).length).toBe(0);
  });
});

// ---------------- variant 2: real Upstash (gated) ----------------
const env = process.env;
const url = env.BACKUP_UPSTASH_REDIS_REST_URL ?? env.BACKUP_KV_REST_API_URL ?? env.UPSTASH_REDIS_REST_URL ?? env.KV_REST_API_URL;
const token = env.BACKUP_UPSTASH_REDIS_REST_TOKEN ?? env.BACKUP_KV_REST_API_TOKEN ?? env.UPSTASH_REDIS_REST_TOKEN ?? env.KV_REST_API_TOKEN;
const upstashEnabled = env.RUN_REDIS_TESTS === "1" && !!url && !!token;

describe.skipIf(!upstashEnabled)("upstash redis (RUN_REDIS_TESTS=1)", () => {
  runBackupStoreContract("upstash redis", async () => {
    const { Redis } = await import("@upstash/redis");
    const { createRedisBackupStore } = await import("../server/backup-store");
    const redis = new Redis({ url: url!, token: token! });
    const prefix = `ingin-budget-test:backup:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    return {
      store: createRedisBackupStore(redis as any, prefix),
      prefix,
      raw: {
        set: (k, v) => redis.set(k, v),
        lpush: (k, v) => redis.lpush(k, v),
        get: async (k) => (await redis.get<string>(k)) ?? null,
        lrange: async (k) => (await redis.lrange(k, 0, -1)) as string[],
        keys: async (p) => (await redis.keys(p)) as string[],
      },
      cleanup: async () => {
        const keys = await redis.keys(`${prefix}*`);
        if (keys.length) await redis.del(...keys);
      },
    };
  });
});
