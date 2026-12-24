/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { PortalProposalService } from "@/services/client-portal/portal-proposal.service";

/** For the pages of a client: by link and in the portal. */
export const portalProposalService = new PortalProposalService();

export const NOT_FOUND = 404;

/** What was typed. It stays when a dialog closes, or when the page has to load again. */
export type TWords = { name: string; email: string; agreed: boolean; signature: string; note: string };

export type TWordErrors = Partial<Record<keyof TWords | "code" | "form", string>>;

export const NO_WORDS: TWords = { name: "", email: "", agreed: false, signature: "", note: "" };

/** Two names are the same without looking at capitals and extra spaces, like the server does it. */
export const isSameName = (one: string, two: string): boolean => {
  // One or more spaces: matches the two in "Cleo  Park", and nothing in "Cleo".
  // https://regex101.com/?flavor=javascript&regex=%5Cs%2B&flags=g&testString=Cleo%20%20Park%0ACleo
  const [first, second] = [one, two].map((name) => name.trim().split(/\s+/).join(" ").toLowerCase());
  return first === second;
};
