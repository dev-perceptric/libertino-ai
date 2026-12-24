/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TCurrencyTotals, TInvoiceAge } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { useMoney } from "@/components/budgets/helper";

export const AGES: TInvoiceAge[] = ["not_due", "up_to_30", "up_to_60", "older"];

// One hue that gets stronger with the days, in both themes. The names next to it say the same
const COLORS: Record<TInvoiceAge, string> = {
  not_due: "bg-[#ff8e3d] dark:bg-[#a34400]",
  up_to_30: "bg-[#eb6200] dark:bg-[#c25100]",
  up_to_60: "bg-[#a34400] dark:bg-[#ff7614]",
  older: "bg-[#702f00] dark:bg-[#ffa666]",
};

type Props = {
  totals: Pick<TCurrencyTotals, "currency" | "ages">;
  picked: TInvoiceAge | undefined;
  /** The same one again takes it off */
  onPick: (age: TInvoiceAge) => void;
};

/** What clients still have to pay, by how late it is. Each part shows its invoices. */
export function AgesBar({ totals, picked, onPick }: Props) {
  const { currency, ages } = totals;
  // hooks
  const { t } = useTranslation();
  const formatMoney = useMoney();
  // derived values
  const filled = AGES.filter((age) => Number(ages[age]) > 0);
  // With nothing late, the totals above it say it all
  if (!filled.some((age) => age !== "not_due")) return null;

  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-caption-md-medium text-tertiary">{t("who_owes.ages")}</h3>
      {/* The buttons under it say the same */}
      <div aria-hidden="true" className="flex h-3 gap-0.5">
        {filled.map((age) => (
          // oxlint-disable-next-line jsx_a11y/click-events-have-key-events jsx_a11y/no-static-element-interactions -- the buttons do this for a keyboard
          <span
            key={age}
            title={`${t(`who_owes.age.${age}`)}: ${formatMoney(ages[age], currency)}`}
            className={cn(
              "min-w-1 cursor-pointer rounded-xs transition-opacity first:rounded-s-sm last:rounded-e-sm motion-reduce:transition-none",
              COLORS[age],
              picked && picked !== age && "opacity-30"
            )}
            style={{ flexGrow: Number(ages[age]), flexBasis: 0 }}
            onClick={() => onPick(age)}
          />
        ))}
      </div>
      <ul className="grid gap-x-4 gap-y-1 sm:grid-cols-2 lg:grid-cols-4">
        {AGES.map((age) => {
          const amount = formatMoney(ages[age], currency);
          const name = t(`who_owes.age.${age}`);
          return (
            <li key={age} className={cn("min-w-0", !Number(ages[age]) && "hidden sm:block")}>
              <button
                type="button"
                aria-label={t("who_owes.show_age", { name, amount })}
                aria-pressed={picked === age}
                disabled={!Number(ages[age])}
                className={cn(
                  "flex w-full items-start gap-2 rounded-md p-2 text-start outline-none hover:bg-layer-transparent-hover focus-visible:ring-2 focus-visible:ring-accent-strong disabled:pointer-events-none",
                  picked === age && "bg-layer-transparent-selected"
                )}
                onClick={() => onPick(age)}
              >
                <span className={cn("mt-1 size-2.5 shrink-0 rounded-xs", COLORS[age])} />
                <span className="flex min-w-0 flex-1 flex-wrap justify-between gap-x-2 sm:flex-col">
                  <span className="text-caption-md-regular text-tertiary">{name}</span>
                  <span className="text-body-xs-medium text-primary tabular-nums">{amount}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
