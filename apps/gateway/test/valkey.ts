import { Redis } from 'ioredis';

export const connectTestRedis = (): Redis => {
  const url = process.env.TEST_REDIS_URL;
  if (!url) throw new Error('TEST_REDIS_URL is not set');
  return new Redis(url, { maxRetriesPerRequest: 1 });
};
