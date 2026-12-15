import { describe, it, expect, beforeEach, afterEach } from "vitest";
import backupsFn from "../api/backups";
import ledgerFn from "../api/ledger";

const PASS = "correct-horse-battery";
const VARS = [
  "APP_PASSCODE",
  "BACKUP_UPSTASH_REDIS_REST_URL",
  "BACKUP_UPSTASH_REDIS_REST_TOKEN",
  "BACKUP_KV_REST_API_URL",
  "BACKUP_KV_REST_API_TOKEN",
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
  "KV_REST_API_URL",
  "KV_REST_API_TOKEN",
];
let saved: Record<string, string | undefined>;

beforeEach(() => {
  saved = {};
  for (const v of VARS) {
    saved[v] = process.env[v];
    delete process.env[v];
  }
  process.env.APP_PASSCODE = PASS;
});
afterEach(() => {
  for (const v of VARS) {
    if (saved[v] === undefined) delete process.env[v];
    else process.env[v] = saved[v];
  }
});

const req = (path: string) =>
  new Request("https://example.test" + path, { headers: { Authorization: "Bearer " + PASS } });

async function getBackups() {
  const res = await (backupsFn as any).fetch(req("/api/backups"));
  return { status: res.status, json: await res.json().catch(() => undefined) };
}

describe("contract: env wiring for api/backups.ts", () => {
  it("default exports have a fetch function", () => {
    expect(typeof (backupsFn as any).fetch).toBe("function");
    expect(typeof (ledgerFn as any).fetch).toBe("function");
  });

  const notConfigured: [string, Record<string, string>][] = [
    ["no backup vars", {}],
    ["URL only (upstash naming)", { BACKUP_UPSTASH_REDIS_REST_URL: "https://x.example" }],
    ["token only (upstash naming)", { BACKUP_UPSTASH_REDIS_REST_TOKEN: "tok" }],
    ["URL only (kv naming)", { BACKUP_KV_REST_API_URL: "https://x.example" }],
    ["token only (kv naming)", { BACKUP_KV_REST_API_TOKEN: "tok" }],
    [
      "mixed halves",
      { BACKUP_UPSTASH_REDIS_REST_URL: "https://x.example", BACKUP_KV_REST_API_TOKEN: "tok" },
    ],
    [
      "only the main-database vars",
      {
        UPSTASH_REDIS_REST_URL: "https://main.example",
        UPSTASH_REDIS_REST_TOKEN: "tok",
        KV_REST_API_URL: "https://main.example",
        KV_REST_API_TOKEN: "tok",
      },
    ],
    [
      "complete pair with URL redis://bad (upstash naming)",
      { BACKUP_UPSTASH_REDIS_REST_URL: "redis://bad", BACKUP_UPSTASH_REDIS_REST_TOKEN: "tok" },
    ],
    [
      "complete pair with URL redis://bad (kv naming)",
      { BACKUP_KV_REST_API_URL: "redis://bad", BACKUP_KV_REST_API_TOKEN: "tok" },
    ],
  ];
  for (const [name, env] of notConfigured) {
    it(`${name}: 503 BACKUP_NOT_CONFIGURED`, async () => {
      Object.assign(process.env, env);
      const out = await getBackups();
      expect(out.status).toBe(503);
      expect(out.json).toEqual({ error: { code: "BACKUP_NOT_CONFIGURED" } });
    });
  }

  it("complete upstash-named pair at unreachable https://127.0.0.1:9: 503 BACKUP_UNAVAILABLE", async () => {
    process.env.BACKUP_UPSTASH_REDIS_REST_URL = "https://127.0.0.1:9";
    process.env.BACKUP_UPSTASH_REDIS_REST_TOKEN = "tok";
    const out = await getBackups();
    expect(out.status).toBe(503);
    expect(out.json).toEqual({ error: { code: "BACKUP_UNAVAILABLE" } });
  }, 30000);

  it("complete kv-named pair at unreachable https://127.0.0.1:9: 503 BACKUP_UNAVAILABLE", async () => {
    process.env.BACKUP_KV_REST_API_URL = "https://127.0.0.1:9";
    process.env.BACKUP_KV_REST_API_TOKEN = "tok";
    const out = await getBackups();
    expect(out.status).toBe(503);
    expect(out.json).toEqual({ error: { code: "BACKUP_UNAVAILABLE" } });
  }, 30000);

  it("GET /api/ledger with a malformed backup URL is not a 500 SERVER_ERROR", async () => {
    process.env.BACKUP_UPSTASH_REDIS_REST_URL = "redis://bad";
    process.env.BACKUP_UPSTASH_REDIS_REST_TOKEN = "tok";
    const res = await (ledgerFn as any).fetch(req("/api/ledger"));
    const json: any = await res.json().catch(() => undefined);
    expect(res.status).not.toBe(500);
    expect(json?.error?.code).not.toBe("SERVER_ERROR");
    expect([200, 503]).toContain(res.status);
    if (res.status === 503) expect(json).toEqual({ error: { code: "STORE_UNAVAILABLE" } });
  });
});
