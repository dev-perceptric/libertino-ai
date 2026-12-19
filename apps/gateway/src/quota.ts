import type { Redis } from 'ioredis';
import { PLAN_LIMITS, BURST_LIMIT_PER_MINUTE, IMAGE_BURST_PER_MINUTE, IMAGE_LIMITS, type Plan } from '@libertino/contracts';

export type QuotaResult =
  | { ok: true; remainingToday: number }
  | { ok: false; code: 'quota_exceeded' | 'rate_limited'; resetAt: string };

export type QuotaGate = {
  consume(userId: string, plan: Plan): Promise<QuotaResult>;
  release(userId: string): Promise<void>;
  remaining(userId: string, plan: Plan): Promise<number>;
};

const DAY_TTL_SECONDS = 48 * 3600;
const MINUTE_TTL_SECONDS = 120;

// Read both counters, refuse without counting, or count both. One script, so it is atomic.
const CONSUME_SCRIPT = `
local day = tonumber(redis.call('GET', KEYS[1]) or '0')
local minute = tonumber(redis.call('GET', KEYS[2]) or '0')
if day >= tonumber(ARGV[1]) then return {0, 'quota_exceeded', day} end
if minute >= tonumber(ARGV[2]) then return {0, 'rate_limited', day} end
day = redis.call('INCR', KEYS[1])
redis.call('EXPIRE', KEYS[1], ARGV[3])
redis.call('INCR', KEYS[2])
redis.call('EXPIRE', KEYS[2], ARGV[4])
return {1, 'ok', day}
`;

const RELEASE_SCRIPT = `
for i = 1, #KEYS do
  local value = tonumber(redis.call('GET', KEYS[i]) or '0')
  if value > 0 then redis.call('DECR', KEYS[i]) end
end
return 1
`;

type QuotaRedis = Redis & {
  libertinoConsume(day: string, minute: string, dayLimit: number, minuteLimit: number, dayTtl: number, minuteTtl: number): Promise<[number, string, number]>;
  libertinoRelease(day: string, minute: string): Promise<number>;
};

const pad = (n: number) => String(n).padStart(2, '0');
const dayStamp = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const minuteStamp = (d: Date) => `${dayStamp(d).replaceAll('-', '')}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`;

const nextUtcMidnight = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)).toISOString();
const nextMinute = (d: Date) => new Date(Math.floor(d.getTime() / 60_000) * 60_000 + 60_000).toISOString();

// What one gate counts: its key prefix, its daily limit by plan and its per-minute limit.
export type QuotaKind = { prefix: string; perDay(plan: Plan): number; perMinute: number };

const MESSAGES: QuotaKind = { prefix: 'q', perDay: (plan) => PLAN_LIMITS[plan].messagesPerDay, perMinute: BURST_LIMIT_PER_MINUTE };
const IMAGES: QuotaKind = { prefix: 'i', perDay: (plan) => IMAGE_LIMITS[plan].perDay, perMinute: IMAGE_BURST_PER_MINUTE };

export const createQuotaGate = (redis: Redis, now: () => Date, kind: QuotaKind = MESSAGES): QuotaGate => {
  if (!('libertinoConsume' in redis)) {
    redis.defineCommand('libertinoConsume', { numberOfKeys: 2, lua: CONSUME_SCRIPT });
    redis.defineCommand('libertinoRelease', { numberOfKeys: 2, lua: RELEASE_SCRIPT });
  }
  const r = redis as QuotaRedis;

  const keys = (userId: string, at: Date) => ({
    day: `${kind.prefix}:d:${userId}:${dayStamp(at)}`,
    minute: `${kind.prefix}:m:${userId}:${minuteStamp(at)}`,
  });

  return {
    async consume(userId, plan) {
      const at = now();
      const { day, minute } = keys(userId, at);
      const limit = kind.perDay(plan);
      const [ok, code, count] = await r.libertinoConsume(day, minute, limit, kind.perMinute, DAY_TTL_SECONDS, MINUTE_TTL_SECONDS);
      if (ok === 1) return { ok: true, remainingToday: Math.max(0, limit - count) };
      return code === 'quota_exceeded'
        ? { ok: false, code: 'quota_exceeded', resetAt: nextUtcMidnight(at) }
        : { ok: false, code: 'rate_limited', resetAt: nextMinute(at) };
    },

    async release(userId) {
      const { day, minute } = keys(userId, now());
      await r.libertinoRelease(day, minute);
    },

    async remaining(userId, plan) {
      const used = Number((await redis.get(keys(userId, now()).day)) ?? 0);
      return Math.max(0, kind.perDay(plan) - used);
    },
  };
};

// Image prompts have their own daily and per-minute counters, apart from messages.
export const createImageQuota = (redis: Redis, now: () => Date): QuotaGate => createQuotaGate(redis, now, IMAGES);

export const VOICE_NOTES_PER_MINUTE = 10;

export const createVoiceLimiter = (redis: Redis, now: () => Date) => ({
  async take(userId: string): Promise<boolean> {
    const key = `v:m:${userId}:${minuteStamp(now())}`;
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, MINUTE_TTL_SECONDS);
    return count <= VOICE_NOTES_PER_MINUTE;
  },
});

// Recorded parts of a scribe visit. One part is about 30 seconds, so this allows two at once with room to retry,
// and six hours of recording a day.
export const SEGMENTS_PER_MINUTE = 8;
export const SEGMENTS_PER_DAY = 720;
const SEGMENT_DAY_TTL_SECONDS = DAY_TTL_SECONDS;

export const createSegmentLimiter = (redis: Redis, now: () => Date) => ({
  async take(userId: string): Promise<boolean> {
    const at = now();
    const minuteKey = `sv:m:${userId}:${minuteStamp(at)}`;
    const dayKey = `sv:d:${userId}:${dayStamp(at)}`;
    const [minuteCount, dayCount] = await Promise.all([redis.incr(minuteKey), redis.incr(dayKey)]);
    await Promise.all([redis.expire(minuteKey, MINUTE_TTL_SECONDS), redis.expire(dayKey, SEGMENT_DAY_TTL_SECONDS)]);
    return minuteCount <= SEGMENTS_PER_MINUTE && dayCount <= SEGMENTS_PER_DAY;
  },
});
