/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
// plane imports
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
import type { TBookingLine, TBookingLines, TLineRoom } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { useDay } from "@/components/budgets/helper";
import { useSpanName } from "@/components/reports/span-name";
import { useDuration } from "@/components/time-tracking/helper";

/** What the select gives for a booking without a line. */
const NO_LINE = "none";

/** The line someone picked, or else the one the server takes. Null: none. */
export const getLineId = (picked: string | null | undefined, data: TBookingLines | undefined): string | null => {
  if (picked === null) return null;
  const isThere = picked && data?.lines.some(({ id }) => id === picked);
  return isThere ? picked : (data?.picked_id ?? null);
};

type Props = {
  data: TBookingLines | undefined;
  /** Undefined: nobody picked one, so it's the server's. */
  value: string | null | undefined;
  /** The one the booking is on now. It can be closed, or of a budget the reader can't open. */
  saved?: string | null;
  isRepeating: boolean;
  last: string;
  onChange: (lineId: string | null) => void;
};

/** What's left of all months a line is shown for. Null when nobody said how many hours it has. */
const getLeft = ({ rooms }: TBookingLine): number | null =>
  rooms.reduce<number | null>(
    (sum, { left_minutes: left }) => (sum === null || left === null ? null : sum + left),
    rooms.length ? 0 : null
  );

/** Which budget line a booking takes hours of, and what's left of it. Not there when there are no lines. */
export function LineField(props: Props) {
  const { data, value, saved, isRepeating, last, onChange } = props;
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const formatDay = useDay();
  const getSpanName = useSpanName();
  // derived values
  const lines = useMemo(() => data?.lines ?? [], [data]);
  // It's still on a line that nobody can pick here anymore
  const isOnOther = Boolean(saved && value === saved && !lines.some(({ id }) => id === saved));
  const lineId = isOnOther ? (saved ?? null) : getLineId(value, data);
  const line = lines.find(({ id }) => id === lineId);

  const getLeftText = (left: number | null) => {
    if (left === null) return undefined;
    if (left === 0) return t("left_to_plan.line.all_planned");
    return left > 0
      ? t("left_to_plan.line.left", { hours: formatDuration(left) })
      : t("left_to_plan.line.over", { hours: formatDuration(-left) });
  };

  const options = useMemo(() => lines.map((one) => ({ line: one, left: getLeft(one) })), [lines]);
  if (!lines.length && !isOnOther) return null;

  const isInMonths = Boolean(line && line.rooms.length > 1);
  const describe = ({ first, last: end, left_minutes: left, asked_minutes: asked }: TLineRoom) => {
    const period = isInMonths && first && end ? getSpanName(first, end) : "";
    const uses = formatDuration(asked);
    if (!asked) return undefined;
    if (left !== null && asked > left) {
      const hours = formatDuration(asked - left);
      return {
        isOver: true,
        text: period
          ? t("left_to_plan.line.too_much_in", { period, hours })
          : t("left_to_plan.line.too_much", { hours }),
      };
    }
    if (isRepeating) return { isOver: false, text: t("left_to_plan.line.uses_each", { uses }) };
    if (left === null)
      return {
        isOver: false,
        text: period
          ? t("left_to_plan.line.uses_only_in", { period, uses })
          : t("left_to_plan.line.uses_only", { uses }),
      };
    const after = formatDuration(left - asked);
    return {
      isOver: false,
      text: period
        ? t("left_to_plan.line.uses_in", { period, uses, left: after })
        : t("left_to_plan.line.uses", { uses, left: after }),
    };
  };
  const getOutside = ({ is_outside: isOutside, ends_on: endsOn }: TBookingLine) => {
    if (!isOutside) return undefined;
    return endsOn && last > endsOn
      ? t("left_to_plan.line.runs_until", { date: formatDay(endsOn) })
      : t("left_to_plan.line.not_started");
  };
  const outside = line && getOutside(line);

  return (
    <div className="flex flex-col gap-1.5">
      <SelectField
        size="lg"
        label={t("left_to_plan.line.label")}
        options={[
          ...options.map(({ line: one, left }) => ({
            value: one.id,
            label: `${one.name} · ${one.budget_name}`,
            description: getLeftText(left),
          })),
          ...(isOnOther && saved ? [{ value: saved, label: t("left_to_plan.line.other") }] : []),
          { value: NO_LINE, label: t("left_to_plan.line.none") },
        ]}
        value={lineId ?? NO_LINE}
        onValueChange={(next) => onChange(!next || next === NO_LINE ? null : next)}
      />
      <div aria-live="polite" className="flex flex-col gap-0.5">
        {line?.rooms.map((room) => {
          const about = describe(room);
          return (
            about && (
              <p
                key={room.first ?? line.id}
                className={cn("text-body-xs-regular", about.isOver ? "text-warning-primary" : "text-secondary")}
              >
                {about.text}
              </p>
            )
          );
        })}
        {line && !line.rooms.some((room) => room.asked_minutes) && getLeftText(getLeft(line)) && (
          <p className="text-body-xs-regular text-secondary">{getLeftText(getLeft(line))}</p>
        )}
        {outside && <p className="text-body-xs-regular text-warning-primary">{outside}</p>}
      </div>
    </div>
  );
}
