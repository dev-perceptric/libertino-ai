/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TTimeOffSum } from "@plane/types";
import { cn } from "@plane/utils";
// local imports
import { useAmount, useDays, useKindName } from "./helper";
import { KindIcon } from "./kind-icon";

function SumCard({ sum }: { sum: TTimeOffSum }) {
  const { kind, given, carried_over, carried_until, lapsed, taken, planned, waiting, left, over, next_year } = sum;
  // hooks
  const { t } = useTranslation();
  const getName = useKindName();
  const getAmount = useAmount();
  const { formatDay } = useDays();
  // derived values
  const nextBooked = next_year.planned + next_year.waiting;
  const lines = [
    { label: t("time_off.sums.given"), value: given, isShown: true },
    {
      label: carried_until
        ? t("time_off.sums.carried_until", { day: formatDay(carried_until) })
        : t("time_off.sums.carried"),
      value: carried_over,
      isShown: carried_over > 0,
    },
    { label: t("time_off.sums.lapsed"), value: -lapsed, isShown: lapsed > 0 },
    { label: t("time_off.sums.taken"), value: taken, isShown: true },
    { label: t("time_off.sums.planned"), value: planned, isShown: planned > 0 },
    { label: t("time_off.sums.waiting"), value: waiting, isShown: waiting > 0 },
    {
      label: t("time_off.sums.next_year", { day: formatDay(next_year.first_day) }),
      value: next_year.given + next_year.carried_over,
      isShown: true,
    },
    { label: t("time_off.sums.next_booked"), value: nextBooked, isShown: nextBooked > 0 },
  ];

  return (
    <li className="flex flex-col gap-3 rounded-lg border border-subtle bg-layer-1 p-4">
      <div className="flex items-center gap-2">
        <KindIcon kind={kind} size="sm" />
        <h3 className="min-w-0 text-body-sm-medium break-words text-primary">{getName(kind)}</h3>
      </div>
      {over > 0 ? (
        <p className="text-h4-semibold text-warning-primary first-letter:uppercase">
          {t("time_off.sums.over", { amount: getAmount(over, kind.unit) })}
        </p>
      ) : (
        <p className="text-h4-semibold text-primary first-letter:uppercase">
          {t("time_off.sums.left", { amount: getAmount(left, kind.unit) })}
        </p>
      )}
      <dl className="flex flex-col gap-1 text-body-xs-regular">
        {lines
          .filter(({ isShown }) => isShown)
          .map(({ label, value }) => (
            <div key={label} className="flex justify-between gap-4">
              <dt className="min-w-0 break-words text-secondary">{label}</dt>
              <dd className="shrink-0 text-primary tabular-nums">{getAmount(value, kind.unit)}</dd>
            </div>
          ))}
        {nextBooked > 0 && (
          <div className="flex justify-between gap-4 text-body-xs-medium">
            <dt className="min-w-0 break-words text-secondary">{t("time_off.sums.next_left")}</dt>
            <dd className={cn("shrink-0 tabular-nums", next_year.over > 0 ? "text-warning-primary" : "text-primary")}>
              {next_year.over > 0
                ? t("time_off.sums.over", { amount: getAmount(next_year.over, kind.unit) })
                : getAmount(next_year.left, kind.unit)}
            </dd>
          </div>
        )}
      </dl>
      {sum.note && (
        <p className="border-t border-subtle pt-3 text-body-xs-regular break-words text-secondary">
          {sum.changed_by ? t("time_off.sums.changed_by", { name: sum.changed_by, note: sum.note }) : sum.note}
        </p>
      )}
    </li>
  );
}

/** How many days are left this year, a card for each kind that has a number. */
export function Sums({ sums }: { sums: TTimeOffSum[] }) {
  if (sums.length === 0) return null;
  return (
    <ul className="grid gap-4 sm:grid-cols-2">
      {sums.map((sum) => (
        <SumCard key={sum.kind.id} sum={sum} />
      ))}
    </ul>
  );
}
