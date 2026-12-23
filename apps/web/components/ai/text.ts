/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TAIRecordType } from "@plane/types";
// services
import { AIService } from "@/services/ai.service";

const aiService = new AIService();

const parse = (html: string): HTMLElement => new DOMParser().parseFromString(html, "text/html").body;

/** Whether there are words to work on. A picture alone has none. */
export const hasWords = (html: string): boolean => !!parse(html).textContent?.trim();

/** Plain text as paragraphs, split at empty lines. */
export const textToHtml = (text: string): string => {
  const body = parse("");
  text.split("\n\n").forEach((part) => {
    const paragraph = body.ownerDocument.createElement("p");
    part.split("\n").forEach((line, index) => {
      if (index) paragraph.append(body.ownerDocument.createElement("br"));
      paragraph.append(line);
    });
    body.append(paragraph);
  });
  return body.innerHTML;
};

/** The way back from `textToHtml`. */
export const htmlToText = (html: string): string => {
  const body = parse(html);
  body.querySelectorAll("br").forEach((line) => line.replaceWith("\n"));
  const paragraphs = [...body.children].map((block) => block.textContent ?? "");
  return (paragraphs.length ? paragraphs.join("\n\n") : (body.textContent ?? "")).trim();
};

/**
 * Says that a text AI wrote is saved, so the history can show it. The text itself is safe by then, so a failure
 * here is nothing the person can or has to act on: it only answers `false`.
 */
export const markAsTaken = async (
  workspaceSlug: string,
  actionId: string,
  recordType: TAIRecordType,
  recordId: string
): Promise<boolean> => {
  try {
    await aiService.accept(workspaceSlug, actionId, recordType, recordId);
    return true;
  } catch {
    return false;
  }
};
