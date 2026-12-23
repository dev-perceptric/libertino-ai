/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TAmount } from "@plane/types";
// components
import { useAmounts } from "@/components/time-tracking/helper";

/** What clients pay in other currencies. It's never added to the total, so it has its own line. */
export function OtherCurrencies(props: { others?: TAmount[] }) {
  const formatAmounts = useAmounts();
  const others = formatAmounts(props.others ?? []);
  return others ? <p className="text-body-xs-regular text-tertiary tabular-nums">+ {others}</p> : null;
}
