/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TAIProvider } from "@plane/types";

type TProviderDetails = { name: string; keyUrl: string; priceUrl: string };

export const AI_PROVIDERS: Record<TAIProvider, TProviderDetails> = {
  claude: {
    name: "Claude",
    keyUrl: "https://platform.claude.com/settings/keys",
    priceUrl: "https://claude.com/pricing#api",
  },
  openai: {
    name: "OpenAI",
    keyUrl: "https://platform.openai.com/api-keys",
    priceUrl: "https://openai.com/api/pricing/",
  },
  google: {
    name: "Google",
    keyUrl: "https://aistudio.google.com/apikey",
    priceUrl: "https://ai.google.dev/gemini-api/docs/pricing",
  },
};

export const AI_PROVIDER_IDS = Object.keys(AI_PROVIDERS) as TAIProvider[];
