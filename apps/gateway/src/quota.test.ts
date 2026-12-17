import { beforeEach, afterAll, it, expect } from 'vitest';
import { createImageQuota, createQuotaGate, createVoiceLimiter, type QuotaResult } from './quota.js';
import { connectTestRedis } from '../test/valkey.js';

const redis = connectTestRedis();
const fixed = () => new Date('2026-12-16T10:00:30Z');

beforeEach(async () => { await redis.flushdb(); });
afterAll(async () => { await redis.quit(); });

it('free user: 10 per minute then rate_limited with next-minute resetAt', async () => {
  const q = createQuotaGate(redis, fixed);
  for (let i = 0; i < 10; i++) expect((await q.consume('u', 'free')).ok).toBe(true);
  expect(await q.consume('u', 'free')).toEqual({ ok: false, code: 'rate_limited', resetAt: '2026-12-16T10:01:00.000Z' });
});

it('daily limit: exactly one of two parallel requests wins at 24/25', async () => {
  await redis.set('q:d:u:2026-12-16', '24');
  const q = createQuotaGate(redis, fixed);
  const [a, b] = await Promise.all([q.consume('u', 'free'), q.consume('u', 'free')]);
  expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
  const lost = (a.ok ? b : a) as Extract<QuotaResult, { ok: false }>;
  expect(lost).toEqual({ ok: false, code: 'quota_exceeded', resetAt: '2026-12-17T00:00:00.000Z' });
});

it('failed attempts do not count; release gives one back; pro has 500', async () => {
  await redis.set('q:d:u:2026-12-16', '25');
  const q = createQuotaGate(redis, fixed);
  await q.consume('u', 'free');
  expect(await redis.get('q:d:u:2026-12-16')).toBe('25');
  await q.release('u');
  expect(await q.remaining('u', 'free')).toBe(1);
  expect(await q.remaining('p', 'pro')).toBe(500);
});

it('ok result reports remainingToday and sets TTLs', async () => {
  const q = createQuotaGate(redis, fixed);
  expect(await q.consume('u', 'free')).toEqual({ ok: true, remainingToday: 24 });
  expect(await redis.ttl('q:d:u:2026-12-16')).toBeGreaterThan(47 * 3600);
  expect(await redis.ttl('q:m:u:202612161000')).toBeGreaterThan(60);
});

it('release never goes below zero', async () => {
  const q = createQuotaGate(redis, fixed);
  await q.release('u');
  expect(await redis.get('q:d:u:2026-12-16')).toBeNull();
  expect(await q.remaining('u', 'free')).toBe(25);
});

it('voice notes: 10 per minute per person, then refused until the next minute', async () => {
  const v = createVoiceLimiter(redis, fixed);
  for (let i = 0; i < 10; i++) expect(await v.take('u')).toBe(true);
  expect(await v.take('u')).toBe(false);
  expect(await v.take('someone-else')).toBe(true);
  expect(await createVoiceLimiter(redis, () => new Date('2026-12-16T10:01:05Z')).take('u')).toBe(true);
});

it('images: own counters, 15 a day on Free and 1,000 on Pro, separate from messages', async () => {
  await redis.set('i:d:u:2026-12-16', '14');
  const images = createImageQuota(redis, fixed);
  expect(await images.consume('u', 'free')).toEqual({ ok: true, remainingToday: 0 });
  expect(await images.consume('u', 'free')).toEqual({ ok: false, code: 'quota_exceeded', resetAt: '2026-12-17T00:00:00.000Z' });
  expect(await redis.get('q:d:u:2026-12-16')).toBeNull();
  expect(await createQuotaGate(redis, fixed).remaining('u', 'free')).toBe(25);
  expect(await images.remaining('p', 'pro')).toBe(1000);
  await images.release('u');
  expect(await images.remaining('u', 'free')).toBe(1);
});

it('images: 6 a minute, then rate_limited', async () => {
  const images = createImageQuota(redis, fixed);
  for (let i = 0; i < 6; i++) expect((await images.consume('p', 'pro')).ok).toBe(true);
  expect(await images.consume('p', 'pro')).toEqual({ ok: false, code: 'rate_limited', resetAt: '2026-12-16T10:01:00.000Z' });
});
