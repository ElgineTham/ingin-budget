import { Redis } from "@upstash/redis";
import type { BackupStore } from "./handler.js";
import { createRedisBackupStore } from "./backup-store.js";

// Read per call (never cached). Any construction error (e.g. a malformed URL)
// yields undefined so the rest of the API keeps working; nothing is logged.
export function backupsFromEnv(env: Record<string, string | undefined>): BackupStore | undefined {
  try {
    const url = env.BACKUP_UPSTASH_REDIS_REST_URL;
    const token = env.BACKUP_UPSTASH_REDIS_REST_TOKEN;
    if (url && token) return createRedisBackupStore(new Redis({ url, token }));
    const url2 = env.BACKUP_KV_REST_API_URL;
    const token2 = env.BACKUP_KV_REST_API_TOKEN;
    if (url2 && token2) return createRedisBackupStore(new Redis({ url: url2, token: token2 }));
  } catch {
    return undefined;
  }
  return undefined;
}
