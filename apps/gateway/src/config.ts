import { z } from 'zod';

export type Config = {
  port: number;
  databaseUrl: string;
  redisUrl: string;
  supabaseJwtSecret: string;
  deepinfraApiKey: string;
  openrouterApiKey: string;
  modelFast: string;
  modelSmart: string;
  fallbackModelFast: string;
  fallbackModelSmart: string;
  guardModel: string;
  outputCheckChars: number;
  allowedOrigin: string;
};

const required = z.string().min(1);

const EnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(8080),
  DATABASE_URL: required,
  REDIS_URL: required,
  SUPABASE_JWT_SECRET: required,
  DEEPINFRA_API_KEY: required,
  OPENROUTER_API_KEY: required,
  MODEL_FAST: required.default('deepseek-ai/DeepSeek-V4-Flash-0731'),
  MODEL_SMART: required.default('deepseek-ai/DeepSeek-V4-Pro'),
  FALLBACK_MODEL_FAST: required,
  FALLBACK_MODEL_SMART: required,
  GUARD_MODEL: required.default('meta-llama/Llama-Guard-4-12B'),
  OUTPUT_CHECK_CHARS: z.coerce.number().int().positive().default(600),
  ALLOWED_ORIGIN: required.default('https://libertino.chat'),
});

const withoutEmpty = (env: Record<string, string | undefined>) =>
  Object.fromEntries(Object.entries(env).filter(([, value]) => value !== undefined && value !== ''));

export const loadConfig = (env: Record<string, string | undefined>): Config => {
  const parsed = EnvSchema.safeParse(withoutEmpty(env));
  if (!parsed.success) {
    const names = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
    throw new Error(`Missing or invalid environment variables: ${names}`);
  }
  const e = parsed.data;
  return {
    port: e.PORT,
    databaseUrl: e.DATABASE_URL,
    redisUrl: e.REDIS_URL,
    supabaseJwtSecret: e.SUPABASE_JWT_SECRET,
    deepinfraApiKey: e.DEEPINFRA_API_KEY,
    openrouterApiKey: e.OPENROUTER_API_KEY,
    modelFast: e.MODEL_FAST,
    modelSmart: e.MODEL_SMART,
    fallbackModelFast: e.FALLBACK_MODEL_FAST,
    fallbackModelSmart: e.FALLBACK_MODEL_SMART,
    guardModel: e.GUARD_MODEL,
    outputCheckChars: e.OUTPUT_CHECK_CHARS,
    allowedOrigin: e.ALLOWED_ORIGIN,
  };
};
