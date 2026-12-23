/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import express, { Router } from "express";
import { requireSecretKey } from "@/lib/auth-middleware";

/**
 * Goes before the server's own body parser: documents are bigger than the 100 kB it takes. The key is checked
 * first, so nobody else can make the server read that much.
 */
export const documentRequests = (): Router => {
  const router = Router();
  router.use(requireSecretKey);
  router.use("/logo", express.raw({ type: () => true, limit: "10mb" }));
  router.use(express.json({ limit: "2mb" }));
  return router;
};
