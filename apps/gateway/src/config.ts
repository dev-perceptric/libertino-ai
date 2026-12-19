import type { ModelTier } from '@libertino/contracts';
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
  // The DeepInfra model behind each choice in the model picker.
  models: Record<ModelTier, string>;
  // Used whenever a request carries images.
  visionModel: string;
  // Turns voice notes into text.
  transcribeModel: string;
  // The OpenRouter backup. Null means DeepInfra runs alone.
  openrouter: { apiKey: string; modelFast: string; modelSmart: string } | null;
  guardModel: string;
  outputCheckChars: number;
  allowedOrigin: string;
  // Payments. Each provider is null until its keys are set; its routes then answer 503.
  billing: {
    stripe: { secretKey: string; webhookSecret: string } | null;
    nowpayments: { apiKey: string; ipnSecret: string } | null;
    // Where people land after paying, and the public address of this gateway for webhooks.
    siteUrl: string;
    apiUrl: string;
  };
  // Scribe accounts (Better Auth). Null until BETTER_AUTH_SECRET is set; the /api/auth routes then answer 503.
  scribe: { authSecret: string; resendApiKey: string | null } | null;
};

const required = z.string().min(1);
// Better Auth signs cookies with this secret. apply.sh makes a 64-character one.
const MIN_AUTH_SECRET_LENGTH = 32;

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
  VISION_MODEL: required.default('Qwen/Qwen3-VL-235B-A22B-Instruct'),
  TRANSCRIBE_MODEL: required.default('openai/whisper-large-v3-turbo'),
  GUARD_MODEL: required.default('meta-llama/Llama-Guard-4-12B'),
  OUTPUT_CHECK_CHARS: z.coerce.number().int().positive().default(600),
  ALLOWED_ORIGIN: required.default('https://libertino.chat'),
  PUBLIC_API_URL: required.default('https://api.libertino.chat'),
  STRIPE_SECRET_KEY: required.optional(),
  STRIPE_WEBHOOK_SECRET: required.optional(),
  NOWPAYMENTS_API_KEY: required.optional(),
  NOWPAYMENTS_IPN_SECRET: required.optional(),
  BETTER_AUTH_SECRET: z.string().min(MIN_AUTH_SECRET_LENGTH).optional(),
  RESEND_API_KEY: required.optional(),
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
    models: {
      open: 'mistralai/Mistral-Small-3.2-24B-Instruct-2506',
      fast: e.MODEL_FAST,
      'glm-flash': 'zai-org/GLM-5.3-Flash',
      'gpt-oss': 'openai/gpt-oss-120b',
      smart: e.MODEL_SMART,
      glm: 'zai-org/GLM-5.3',
      kimi: 'moonshotai/Kimi-K3.1-Pro',
    },
    visionModel: e.VISION_MODEL,
    transcribeModel: e.TRANSCRIBE_MODEL,
    openrouter: e.OPENROUTER_API_KEY && e.FALLBACK_MODEL_FAST && e.FALLBACK_MODEL_SMART
      ? { apiKey: e.OPENROUTER_API_KEY, modelFast: e.FALLBACK_MODEL_FAST, modelSmart: e.FALLBACK_MODEL_SMART }
      : null,
    guardModel: e.GUARD_MODEL,
    outputCheckChars: e.OUTPUT_CHECK_CHARS,
    allowedOrigin: e.ALLOWED_ORIGIN,
    billing: {
      stripe: e.STRIPE_SECRET_KEY && e.STRIPE_WEBHOOK_SECRET
        ? { secretKey: e.STRIPE_SECRET_KEY, webhookSecret: e.STRIPE_WEBHOOK_SECRET }
        : null,
      nowpayments: e.NOWPAYMENTS_API_KEY && e.NOWPAYMENTS_IPN_SECRET
        ? { apiKey: e.NOWPAYMENTS_API_KEY, ipnSecret: e.NOWPAYMENTS_IPN_SECRET }
        : null,
      siteUrl: e.ALLOWED_ORIGIN.replace(/\/+$/, ''),
      apiUrl: e.PUBLIC_API_URL.replace(/\/+$/, ''),
    },
    scribe: e.BETTER_AUTH_SECRET ? { authSecret: e.BETTER_AUTH_SECRET, resendApiKey: e.RESEND_API_KEY ?? null } : null,
  };
};
