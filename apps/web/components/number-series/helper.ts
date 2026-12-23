/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TNumberSeriesValues } from "@plane/types";

const DIGITS = 4;

// One to eight capital letters and digits: "INV" and "RE26" match, "" and "RE-26" don't
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Z0-9%5D%7B1%2C8%7D%24&flags=gm&testString=INV%0ARE26%0ARE-26
export const PREFIX = /^[A-Z0-9]{1,8}$/;
// A whole number from 1 up: "42" matches, "0", "4.2" and "-1" don't
// https://regex101.com/?flavor=javascript&regex=%5E%5B1-9%5D%5Cd*%24&flags=gm&testString=42%0A0%0A4.2%0A-1
export const WHOLE_NUMBER = /^[1-9]\d*$/;

/** The same as on the server, so the example can follow what's being typed. */
export const getNumberExample = (
  values: Pick<TNumberSeriesValues, "prefix" | "has_year">,
  nextNumber: string,
  year: number
) => [values.prefix, ...(values.has_year ? [year] : []), nextNumber.padStart(DIGITS, "0")].join("-");
