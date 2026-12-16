import { z } from 'zod';

export type Config = {
  port: number;
  databaseUrl: string;
  redisUrl: string;
  // Clerk's Frontend API URL, e.g. https://example.clerk.accounts.dev. Session tokens are checked against its keys.
  clerkIssuer: string;
  deepinfraApiKey: string;
  modelFast: string;
  modelSmart: string;
  // The OpenRouter backup. Null means DeepInfra runs alone.
  openrouter: { apiKey: string; modelFast: string; modelSmart: string } | null;
  guardModel: string;
  outputCheckChars: number;
  allowedOrigin: string;
};

const required = z.string().min(1);

const EnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(8080),
  DATABASE_URL: required,
  REDIS_URL: required,
  CLERK_ISSUER: z.string().url(),
  DEEPINFRA_API_KEY: required,
  OPENROUTER_API_KEY: required.optional(),
  MODEL_FAST: required.default('deepseek-ai/DeepSeek-V4-Flash-0731'),
  MODEL_SMART: required.default('deepseek-ai/DeepSeek-V4-Pro'),
  FALLBACK_MODEL_FAST: required.optional(),
  FALLBACK_MODEL_SMART: required.optional(),
  GUARD_MODEL: required.default('meta-llama/Llama-Guard-4-12B'),
  OUTPUT_CHECK_CHARS: z.coerce.number().int().positive().default(600),
  ALLOWED_ORIGIN: required.default('https://libertino.chat'),
}).superRefine((env, ctx) => {
  if (!env.OPENROUTER_API_KEY) return;
  for (const name of ['FALLBACK_MODEL_FAST', 'FALLBACK_MODEL_SMART'] as const) {
    if (!env[name]) ctx.addIssue({ code: 'custom', path: [name], message: 'needed when OPENROUTER_API_KEY is set' });
  }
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
    clerkIssuer: e.CLERK_ISSUER.replace(/\/+$/, ''),
    deepinfraApiKey: e.DEEPINFRA_API_KEY,
    modelFast: e.MODEL_FAST,
    modelSmart: e.MODEL_SMART,
    openrouter: e.OPENROUTER_API_KEY && e.FALLBACK_MODEL_FAST && e.FALLBACK_MODEL_SMART
      ? { apiKey: e.OPENROUTER_API_KEY, modelFast: e.FALLBACK_MODEL_FAST, modelSmart: e.FALLBACK_MODEL_SMART }
      : null,
    guardModel: e.GUARD_MODEL,
    outputCheckChars: e.OUTPUT_CHECK_CHARS,
    allowedOrigin: e.ALLOWED_ORIGIN,
  };
};
