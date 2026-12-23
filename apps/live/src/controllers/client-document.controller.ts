/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { Request, Response } from "express";
import { Controller, Middleware, Post } from "@plane/decorators";
import { logger } from "@plane/logger";
import { requireSecretKey } from "@/lib/auth-middleware";
import { DocumentError } from "@/lib/documents/errors";
import type { TDocumentErrorCode } from "@/lib/documents/errors";
import { smallLogo } from "@/lib/documents/logo";
import { renderInWorker } from "@/lib/documents/render-in-worker";

const STATUS: Record<TDocumentErrorCode, number> = {
  invalid_document: 400,
  invalid_logo: 400,
  unknown_template: 404,
  unsupported_characters: 422,
  too_long: 422,
  busy: 503,
  failed: 500,
};

const refuse = (res: Response, error: unknown): void => {
  const { code, characters } = error instanceof DocumentError ? error : new DocumentError("failed");
  res.status(STATUS[code]).json({ error: code, ...(characters ? { characters } : {}) });
};

/** Documents for clients, such as invoices. Only the API asks for them. */
@Controller("/documents")
export class ClientDocumentController {
  @Post("/")
  @Middleware(requireSecretKey)
  async draw(req: Request, res: Response) {
    const start = Date.now();
    const { template } = (req.body ?? {}) as { template?: unknown };
    // Nothing else of a document belongs in the log
    const log = { template: typeof template === "string" ? template.slice(0, 40) : undefined };
    try {
      const file = await renderInWorker(req.body);
      logger.info("DOCUMENTS: Drawn", { ...log, bytes: file.length, ms: Date.now() - start });
      res.type("application/pdf").send(file);
    } catch (error) {
      const code = error instanceof DocumentError ? error.code : "failed";
      logger.warn("DOCUMENTS: Not drawn", { ...log, code, ms: Date.now() - start });
      refuse(res, error);
    }
  }

  @Post("/logo/")
  @Middleware(requireSecretKey)
  async logo(req: Request, res: Response) {
    try {
      res.json({ logo: await smallLogo(req.body) });
    } catch (error) {
      refuse(res, error);
    }
  }
}
