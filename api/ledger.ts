import { Redis } from "@upstash/redis";
import { handleRequest } from "../server/handler.js";
import type { LedgerStore } from "../server/handler.js";
import { backupsFromEnv } from "../server/backup-env.js";
import { createRedisStore } from "../server/redis-store.js";

function makeStore(): LedgerStore {
  const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
  if (!url || !token) {
    const unavailable = async (): Promise<never> => {
      throw new Error("Redis is not configured");
    };
    return { get: unavailable, compareAndSet: unavailable };
  }
  return createRedisStore(new Redis({ url, token }));
}

export default {
  fetch(request: Request): Promise<Response> {
    return handleRequest(request, {
      store: makeStore(), passcode: process.env.APP_PASSCODE,
      backups: backupsFromEnv(process.env),
    });
  },
};
