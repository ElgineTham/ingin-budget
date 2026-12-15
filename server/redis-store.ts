import type { CasResult, LedgerStore, StoredLedger } from "./handler.js";

// The subset of @upstash/redis used here (the real Redis client satisfies it).
export interface RedisLike {
  eval(script: string, keys: string[], args: string[]): Promise<unknown>;
}

const DEFAULT_KEY = "ingin-budget:ledger";

// Data is stored as "j:" + JSON text so the Upstash client's automatic
// deserialization can never turn it into something else.
const PREFIX = "j:";

const GET_SCRIPT = `
local v = redis.call('HGET', KEYS[1], 'version')
if not v then return {} end
local d = redis.call('HGET', KEYS[1], 'data')
return {v, d}
`;

const CAS_SCRIPT = `
local cur = redis.call('HGET', KEYS[1], 'version')
local nextVersion
if ARGV[1] == '' then
  if cur then return -1 end
  nextVersion = 1
else
  if (not cur) or tonumber(cur) ~= tonumber(ARGV[1]) then return -1 end
  nextVersion = tonumber(cur) + 1
end
redis.call('HSET', KEYS[1], 'version', tostring(nextVersion), 'data', ARGV[2])
return nextVersion
`;

export function createRedisStore(redis: RedisLike, key: string = DEFAULT_KEY): LedgerStore {
  return {
    async get(): Promise<StoredLedger | null> {
      const res = await redis.eval(GET_SCRIPT, [key], []);
      if (!Array.isArray(res) || res.length < 2) return null;
      const version = Number(res[0]);
      const raw = String(res[1]);
      if (!Number.isFinite(version) || !raw.startsWith(PREFIX)) {
        throw new Error("Stored value is malformed");
      }
      return { version, data: JSON.parse(raw.slice(PREFIX.length)) };
    },
    async compareAndSet(expectedVersion: number | null, data: unknown): Promise<CasResult> {
      const text = PREFIX + JSON.stringify(data);
      const res = await redis.eval(
        CAS_SCRIPT,
        [key],
        [expectedVersion === null ? "" : String(expectedVersion), text],
      );
      const n = Number(res);
      if (!Number.isFinite(n) || n < 0) return { ok: false };
      return { ok: true, version: n };
    },
  };
}
