/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// components
import { looksLikeEmail } from "@/components/client-portal/team/helper";

export const MOST_ADDRESSES = 10;

/** The addresses someone typed with commas, spaces or lines between them, and the first one that isn't right. */
export const readEmails = (text: string): { emails: string[]; wrong: string | undefined } => {
  // Commas, semicolons and white space: "a@x.test, b@x.test" becomes two, "a@x.test" stays one
  // https://regex101.com/?flavor=javascript&regex=%5B%2C%3B%5Cs%5D%2B&flags=g&testString=a%40x.test%2C%20b%40x.test%0Aa%40x.test
  const typed = text.split(/[,;\s]+/).filter(Boolean);
  return { emails: typed.filter(looksLikeEmail), wrong: typed.find((email) => !looksLikeEmail(email)) };
};
