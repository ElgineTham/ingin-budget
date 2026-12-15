import { describe } from "vitest";
import { runStoreContract } from "./store-contract";
import { FakeLedgerStore } from "./server-fake";

runStoreContract("in-memory fake", () => ({ store: new FakeLedgerStore(), cleanup() {} }));

const env = process.env;
const url = env.UPSTASH_REDIS_REST_URL ?? env.KV_REST_API_URL;
const token = env.UPSTASH_REDIS_REST_TOKEN ?? env.KV_REST_API_TOKEN;
const redisEnabled = env.RUN_REDIS_TESTS === "1" && !!url && !!token;

describe.skipIf(!redisEnabled)("redis store (RUN_REDIS_TESTS=1)", () => {
  runStoreContract("upstash redis", async () => {
    const { Redis } = await import("@upstash/redis");
    const { createRedisStore } = await import("../server/redis-store");
    const redis = new Redis({ url: url!, token: token! });
    const key = `ingin-budget-test:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    return {
      store: createRedisStore(redis, key),
      cleanup: async () => {
        await redis.del(key);
      },
    };
  });
});
