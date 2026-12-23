/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useState } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TDocumentLook } from "@plane/types";
// services
import { DocumentService } from "@/services/document.service";

const documentService = new DocumentService();

const TYPING_PAUSE_MS = 600;

type TPreview = {
  /** The look, language and try this answer belongs to. */
  key: string;
  url?: string;
  error?: { message: string | undefined };
};

/** The sample document with this look. The last one stays until the next is there. */
export const useDocumentPreview = (workspaceSlug: string, look: TDocumentLook) => {
  const { accent_color, font, page_size, footer } = look;
  // states
  const [preview, setPreview] = useState<TPreview | undefined>();
  const [attempt, setAttempt] = useState(0);
  // plane hooks
  const { currentLocale } = useTranslation();
  // derived values
  const key = JSON.stringify([workspaceSlug, accent_color, font, page_size, footer, currentLocale, attempt]);
  const [firstKey] = useState(key);
  const url = preview?.url;

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const file = await documentService.preview(
          workspaceSlug,
          { accent_color, font, page_size, footer, language: currentLocale },
          controller.signal
        );
        if (!controller.signal.aborted) setPreview({ key, url: URL.createObjectURL(file) });
      } catch (error) {
        if (controller.signal.aborted) return;
        setPreview({ key, error: { message: (error as { error?: string } | undefined)?.error } });
      }
    };
    const timer = setTimeout(() => void load(), key === firstKey ? 0 : TYPING_PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // `key` holds everything the request sends
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // The browser keeps each file in memory until its address is given back
  useEffect(() => {
    if (!url) return;
    return () => URL.revokeObjectURL(url);
  }, [url]);

  return {
    url,
    error: preview?.error,
    isLoading: preview?.key !== key,
    retry: () => setAttempt((current) => current + 1),
  };
};
