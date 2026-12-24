/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

const FROM_SETUP = "billing_setup_went_to_stripe";

/** The question after the one about online payments. */
export const AFTER_ONLINE = "numbers";

/** Someone leaves the first questions for Stripe. They go on with the next question once they're back. */
export const rememberSetup = (workspaceSlug: string) => sessionStorage.setItem(FROM_SETUP, workspaceSlug);

/** Did they come from the questions? It's true once. */
export const cameFromSetup = (workspaceSlug: string): boolean => {
  const isFromSetup = sessionStorage.getItem(FROM_SETUP) === workspaceSlug;
  sessionStorage.removeItem(FROM_SETUP);
  return isFromSetup;
};
