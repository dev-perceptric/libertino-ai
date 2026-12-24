/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TAmount } from "@plane/types";
// components
import { useAmounts } from "@/components/time-tracking/helper";

type Props = {
  others?: TAmount[];
  /** Look behind one of them. Each amount becomes a button. */
  onPick?: (amount: TAmount) => void;
};

/** A loss has a sign of its own */
const getSign = ({ amount }: TAmount) => (Number(amount) < 0 ? "" : "+ ");

/** What clients pay in other currencies. It's never added to the total, so it has its own line. */
export function OtherCurrencies({ others = [], onPick }: Props) {
  // hooks
  const { t } = useTranslation();
  const formatAmounts = useAmounts();

  if (!others.length) return null;
  if (!onPick)
    return (
      <p className="text-body-xs-regular text-tertiary tabular-nums">{getSign(others[0]) + formatAmounts(others)}</p>
    );
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 text-body-xs-regular text-tertiary tabular-nums">
      {others.map((amount) => {
        const text = formatAmounts([amount]);
        return (
          <button
            key={amount.currency}
            type="button"
            aria-label={t("dashboards.behind", { name: amount.currency, value: text })}
            onClick={() => onPick(amount)}
            className="min-h-6 rounded-xs outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
          >
            {getSign(amount) + text}
          </button>
        );
      })}
    </p>
  );
}
