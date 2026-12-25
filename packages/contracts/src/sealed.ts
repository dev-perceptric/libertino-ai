import type { Plan } from './plans.ts';

// Sealed chat: the browser encrypts each request to a verified Tinfoil enclave. Libertino's gateway checks the login
// and the limits and adds the API key, but it only ever holds sealed bytes. The rules both sides share live here.

export const SEALED_MODEL_IDS = ['gemma', 'deepseek', 'oss', 'glm', 'kimi'] as const;
export type SealedModelId = (typeof SEALED_MODEL_IDS)[number];
// `provider` is the model's name at Tinfoil. `images`: it can read pictures.
export type SealedModelInfo = { id: SealedModelId; name: string; hint: string; pro: boolean; provider: string; images: boolean };

export const SEALED_MODELS: SealedModelInfo[] = [
  { id: 'gemma', name: 'Gemma 4 31B', hint: 'Good all-rounder, reads pictures', pro: false, provider: 'gemma4-31b', images: true },
  { id: 'deepseek', name: 'DeepSeek V4.1 Flash', hint: 'Quick, sharp answers', pro: false, provider: 'deepseek-v4-1-flash', images: false },
  { id: 'oss', name: 'GPT-OSS 120B', hint: 'Open model from OpenAI', pro: false, provider: 'gpt-oss-120b', images: false },
  { id: 'glm', name: 'GLM 5.3', hint: 'Strong at code and long tasks', pro: true, provider: 'glm-5-3', images: false },
  { id: 'kimi', name: 'Kimi K3.1 Pro', hint: 'For the toughest questions', pro: true, provider: 'kimi-k3-1-pro', images: true },
];

// The safety check: one model for words, and one that can see for messages with pictures.
export const SEALED_CHECK_MODEL = 'gpt-oss-safeguard-120b';
export const SEALED_PICTURE_CHECK_MODEL = 'gemma4-31b';
export const SEALED_CHECK_MODELS: string[] = [SEALED_CHECK_MODEL, SEALED_PICTURE_CHECK_MODEL];
export const SEALED_VOICE_MODEL = 'whisper-large-v3-turbo';

export const SEALED_CHECK_MAX_TOKENS = 1024;
// Checks run on the message, then every so many new characters of the reply, then on the whole reply.
export const SEALED_CHECK_EVERY_CHARS = 2000;
export const SEALED_CHECKS_PER_MESSAGE = 15;
export const SEALED_CHECKS_PER_MINUTE = 90;

// A ceiling on what one person can cost in a day, in US dollars. The gateway can't see how long a sealed message is
// until Tinfoil reports its tokens, so this is what stops a modified page from running up the bill.
export const SEALED_SPEND_PER_DAY: Record<Plan, number> = { free: 0.25, pro: 3 };

// Marks a request as a safety check, so it counts against checks and not messages.
export const SEALED_CHECK_HEADER = 'X-Libertino-Check';
export const SEALED_REMAINING_HEADER = 'X-Libertino-Remaining';

export type SealedStatus = { enabled: boolean; country: string | null };
