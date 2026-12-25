import { z } from 'zod';

// The models people can pick. Free ones come first; Pro unlocks the rest.
export const MODEL_IDS = ['glm-flash', 'open', 'fast', 'gpt-oss', 'smart', 'glm', 'kimi'] as const;
export type ModelTier = (typeof MODEL_IDS)[number];
export type ModelInfo = { id: ModelTier; name: string; hint: string; pro: boolean };

// The first one is what a new chat starts with.
export const MODELS: ModelInfo[] = [
  { id: 'glm-flash', name: 'GLM 5.3 Flash', hint: 'Fast and good at writing', pro: false },
  { id: 'open', name: 'Mistral Small 3.2', hint: 'Relaxed and open-minded, lovely for fiction', pro: false },
  { id: 'fast', name: 'DeepSeek V4 Flash', hint: 'Quick, sharp answers', pro: false },
  { id: 'gpt-oss', name: 'GPT-OSS 120B', hint: 'Open model from OpenAI', pro: false },
  { id: 'smart', name: 'DeepSeek V4 Pro', hint: 'Deeper thinking, longer replies', pro: true },
  { id: 'glm', name: 'GLM 5.3', hint: 'Strong at code and long tasks', pro: true },
  { id: 'kimi', name: 'Kimi K3.1 Pro', hint: 'For the toughest questions', pro: true },
];

export const MAX_MESSAGE_CHARS = 120_000;
export const MAX_IMAGES_PER_MESSAGE = 4;
export const MAX_IMAGES_PER_REQUEST = 8;
// A base64 data URL. The browser shrinks photos to about 1600px before sending.
export const MAX_IMAGE_CHARS = 3_000_000;
// Voice notes for transcription.
export const MAX_AUDIO_BYTES = 10 * 1024 * 1024;

export type ChatMessage = { role: 'user' | 'assistant'; content: string; images?: string[] };

const ImageSchema = z
  .string()
  .max(MAX_IMAGE_CHARS)
  .regex(/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/);

export const ChatMessageSchema = z
  .object({
    role: z.enum(['user', 'assistant']),
    content: z.string().max(MAX_MESSAGE_CHARS),
    images: z.array(ImageSchema).min(1).max(MAX_IMAGES_PER_MESSAGE).optional(),
  })
  .refine((m) => m.content.trim().length > 0 || (m.images?.length ?? 0) > 0, { message: 'message is empty' })
  .refine((m) => m.role === 'user' || !m.images, { message: 'only user messages carry images' });

export const ChatRequestSchema = z.object({
  messages: z
    .array(ChatMessageSchema)
    .min(1)
    .max(200)
    .refine((m) => m.at(-1)?.role === 'user', { message: 'last message must be from the user' })
    .refine((m) => m.reduce((n, x) => n + (x.images?.length ?? 0), 0) <= MAX_IMAGES_PER_REQUEST, { message: 'too many images' }),
  model: z.enum(MODEL_IDS).default('fast'),
});

export type ChatRequest = z.infer<typeof ChatRequestSchema>;
export type TranscribeResponse = { text: string };
