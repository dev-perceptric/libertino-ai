import { z } from 'zod';
import type { HotlineLine } from './hotlines.ts';
import type { Plan } from './plans.ts';

// Pictures made from a prompt. The same safety rules as chat apply on every plan.

export const IMAGE_MODEL_IDS = ['flux-schnell', 'flux-dev'] as const;
export type ImageModelId = (typeof IMAGE_MODEL_IDS)[number];

export type ImageModelInfo = { label: string; hint: string; provider: string; pro: boolean };

export const IMAGE_MODELS: Record<ImageModelId, ImageModelInfo> = {
  'flux-schnell': { label: 'Flux Fast', hint: 'Quick pictures', provider: 'black-forest-labs/FLUX-1-schnell', pro: false },
  'flux-dev': { label: 'Flux Detail', hint: 'Sharper and more detailed', provider: 'black-forest-labs/FLUX-2-dev', pro: true },
};

export const IMAGE_SIZE_IDS = ['square', 'portrait', 'landscape', 'tall', 'wide'] as const;
export type ImageSizeId = (typeof IMAGE_SIZE_IDS)[number];

export type ImageSizeInfo = { label: string; width: number; height: number };

const SIDE_LONG = 1024;
const SIDE_SHORT = 768;
const SIDE_XL = 1344;

export const IMAGE_SIZES: Record<ImageSizeId, ImageSizeInfo> = {
  square: { label: 'Square', width: SIDE_LONG, height: SIDE_LONG },
  portrait: { label: 'Portrait', width: SIDE_SHORT, height: SIDE_LONG },
  landscape: { label: 'Landscape', width: SIDE_LONG, height: SIDE_SHORT },
  tall: { label: 'Tall', width: SIDE_SHORT, height: SIDE_XL },
  wide: { label: 'Wide', width: SIDE_XL, height: SIDE_SHORT },
};

export type ImageLimits = { perDay: number; models: ImageModelId[]; sizes: ImageSizeId[] };

const FREE_IMAGES_PER_DAY = 15;
const PRO_IMAGES_PER_DAY = 1000;

export const IMAGE_LIMITS: Record<Plan, ImageLimits> = {
  free: { perDay: FREE_IMAGES_PER_DAY, models: ['flux-schnell'], sizes: ['square', 'portrait', 'landscape'] },
  pro: { perDay: PRO_IMAGES_PER_DAY, models: [...IMAGE_MODEL_IDS], sizes: [...IMAGE_SIZE_IDS] },
};

export const IMAGE_BURST_PER_MINUTE = 6;
export const MAX_IMAGE_PROMPT_CHARS = 2000;

export const ImageRequestSchema = z.object({
  prompt: z.string().trim().min(1).max(MAX_IMAGE_PROMPT_CHARS),
  model: z.enum(IMAGE_MODEL_IDS),
  size: z.enum(IMAGE_SIZE_IDS),
});
export type ImageRequest = z.infer<typeof ImageRequestSchema>;

export type ImageResponse = { image: string; remainingToday: number };

export type ImageBlocked =
  | { error: 'blocked'; reason: 'policy' }
  | { error: 'blocked'; reason: 'self_harm'; country: string | null; lines: HotlineLine[] };
