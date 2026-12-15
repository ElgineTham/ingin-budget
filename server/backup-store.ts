import type { BackupMeta, BackupStore } from "./handler.js";
import { MAX_BACKUPS } from "./handler.js";
import type { RedisLike } from "./redis-store.js";

const DEFAULT_PREFIX = "ingin-budget:backup";
const TAG = "j:";

// KEYS[1] = index list, KEYS[2] = data key of this snapshot
// ARGV[1] = meta text, ARGV[2] = data text, ARGV[3] = id, ARGV[4] = data key prefix, ARGV[5] = max
const ADD_SCRIPT = `
redis.call('SET', KEYS[2], ARGV[2])
local entries = redis.call('LRANGE', KEYS[1], 0, -1)
for _, e in ipairs(entries) do
  local ok, m = pcall(cjson.decode, string.sub(e, 3))
  if ok and type(m) == 'table' and m['id'] == ARGV[3] then
    redis.call('LREM', KEYS[1], 0, e)
  end
end
redis.call('LPUSH', KEYS[1], ARGV[1])
local max = tonumber(ARGV[5])
if redis.call('LLEN', KEYS[1]) > max then
  local evicted = redis.call('LRANGE', KEYS[1], max, -1)
  for _, e in ipairs(evicted) do
    local ok, m = pcall(cjson.decode, string.sub(e, 3))
    if ok and type(m) == 'table' and m['id'] then
      redis.call('DEL', ARGV[4] .. m['id'])
    end
  end
  redis.call('LTRIM', KEYS[1], 0, max - 1)
end
return 1
`;

const LIST_SCRIPT = `
return redis.call('LRANGE', KEYS[1], 0, tonumber(ARGV[1]) - 1)
`;

const GET_SCRIPT = `
return redis.call('GET', KEYS[1])
`;

function decode(raw: unknown): unknown {
  if (typeof raw !== "string" || !raw.startsWith(TAG)) throw new Error("Stored value is malformed");
  return JSON.parse(raw.slice(TAG.length));
}

export function createRedisBackupStore(redis: RedisLike, prefix: string = DEFAULT_PREFIX): BackupStore {
  const indexKey = prefix + ":index";
  const dataPrefix = prefix + ":data:";
  return {
    async add(meta: BackupMeta, data: unknown): Promise<void> {
      await redis.eval(
        ADD_SCRIPT,
        [indexKey, dataPrefix + meta.id],
        [
          TAG + JSON.stringify(meta),
          TAG + JSON.stringify(data),
          meta.id,
          dataPrefix,
          String(MAX_BACKUPS),
        ],
      );
    },
    async list(): Promise<BackupMeta[]> {
      const res = await redis.eval(LIST_SCRIPT, [indexKey], [String(MAX_BACKUPS)]);
      if (res === null || res === undefined) return [];
      if (!Array.isArray(res)) throw new Error("Stored value is malformed");
      return res.slice(0, MAX_BACKUPS).map((r) => decode(r) as BackupMeta);
    },
    async get(id: string): Promise<unknown | null> {
      const res = await redis.eval(GET_SCRIPT, [dataPrefix + id], []);
      if (res === null || res === undefined) return null;
      return decode(res);
    },
  };
}
