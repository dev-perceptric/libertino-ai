import pino from 'pino';

export type LogFields = { method?: string; path?: string; status?: number; ms?: number; code?: string; msg: string };

export type Logger = { info(fields: LogFields): void; error(fields: LogFields): void };

const ALLOWED_KEYS = ['method', 'path', 'status', 'ms', 'code'] as const;

// Builds a fresh object from the allow-listed keys only, so nothing else can reach the log.
const pick = (fields: LogFields): Record<string, unknown> => {
  const picked: Record<string, unknown> = {};
  for (const key of ALLOWED_KEYS) {
    const value = fields[key];
    if (typeof value === 'string' || typeof value === 'number') picked[key] = value;
  }
  return picked;
};

export const createLogger = (dest: NodeJS.WritableStream = process.stdout): Logger => {
  const base = pino({ base: undefined, timestamp: pino.stdTimeFunctions.isoTime }, dest);
  return {
    info: (fields) => base.info(pick(fields), String(fields.msg)),
    error: (fields) => base.error(pick(fields), String(fields.msg)),
  };
};
