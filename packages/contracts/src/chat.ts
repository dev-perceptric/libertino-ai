import { z } from 'zod';

export type ModelTier = 'fast' | 'smart';
export type ChatMessage = { role: 'user' | 'assistant'; content: string };

export const ChatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1).max(32_000),
});

export const ChatRequestSchema = z.object({
  messages: z
    .array(ChatMessageSchema)
    .min(1)
    .max(200)
    .refine((m) => m.at(-1)?.role === 'user', { message: 'last message must be from the user' }),
  model: z.enum(['fast', 'smart']).default('fast'),
});

export type ChatRequest = z.infer<typeof ChatRequestSchema>;
