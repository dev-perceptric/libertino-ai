/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { WarningTriangleOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TTimeOffPreview } from "@plane/types";
// local imports
import { AwayToo } from "./away-too";
import { BookedInDays } from "./booked-in-days";
import { useAmount, useDays } from "./helper";
import { WorkInDays } from "./work-in-days";

type Props = {
  workspaceSlug: string;
  preview: TTimeOffPreview | undefined;
  isWaiting: boolean;
  hasFailed: boolean;
  /** The days are picked, and only the hours are missing. */
  needsHours: boolean;
  /** Whose days they are, when it isn't the reader. */
  personName?: string;
  personId: string | undefined;
};

export function Warning({ text }: { text: string }) {
  return (
    <p className="flex gap-1.5 text-body-xs-regular text-warning-primary">
      <WarningTriangleOutline aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 break-words">{text}</span>
    </p>
  );
}

/** What the picked days take, and what's good to know before sending them. */
export function PreviewLines(props: Props) {
  const { workspaceSlug, preview, isWaiting, hasFailed, needsHours, personName, personId } = props;
  // hooks
  const { t } = useTranslation();
  const getAmount = useAmount();
  const { formatDay, formatDays } = useDays();

  const renderText = () => {
    if (isWaiting) return <p className="text-body-xs-regular text-tertiary">{t("time_off.preview.counting")}</p>;
    if (hasFailed) return <p className="text-body-xs-regular text-secondary">{t("time_off.preview.failed")}</p>;
    if (!preview)
      return (
        <p className="text-body-xs-regular text-tertiary">
          {t(needsHours ? "time_off.preview.pick_hours" : "time_off.preview.pick")}
        </p>
      );

    const { amount, unit, years, skipped, problem, is_past } = preview;
    // Days over new year come out of both years
    const isOneYear = years.length === 1;
    return (
      <>
        {amount > 0 && (
          <p className="text-body-sm-medium text-primary">
            {t("time_off.preview.takes", { amount: getAmount(amount, unit) })}
            {/* Below zero, the warning says it */}
            {isOneYear &&
              years
                .filter(({ left_after }) => left_after >= 0)
                .map((year) => (
                  <span key={year.first_day}>
                    {" "}
                    {personName
                      ? t("time_off.preview.left_person", {
                          name: personName,
                          amount: getAmount(year.left_after, unit),
                        })
                      : t("time_off.preview.left", { amount: getAmount(year.left_after, unit) })}
                  </span>
                ))}
          </p>
        )}
        {!isOneYear &&
          years.map((year) => (
            <p key={year.first_day} className="text-body-xs-regular text-secondary">
              {t("time_off.preview.in_year", {
                days: formatDays(year),
                amount: getAmount(year.amount, unit),
                left: getAmount(Math.max(year.left_after, 0), unit),
              })}
            </p>
          ))}
        {skipped.length > 0 && (
          <p className="text-body-xs-regular text-secondary">
            {t("time_off.preview.skipped", {
              days: skipped.map(({ date, name }) => `${name} (${formatDay(date)})`).join(", "),
            })}
          </p>
        )}
        {/* Why it can't be sent stands next to the button */}
        {!problem && (
          <>
            {years
              .filter((year) => year.over > 0)
              .map((year) => (
                <Warning
                  key={year.first_day}
                  text={t(personName ? "time_off.preview.over_person" : "time_off.preview.over", {
                    name: personName,
                    amount: getAmount(year.over, unit),
                  })}
                />
              ))}
            {is_past && !personName && <Warning text={t("time_off.preview.past")} />}
          </>
        )}
      </>
    );
  };

  return (
    <div className="flex flex-col gap-3 rounded-lg bg-layer-1 p-3 has-[>:only-child:empty]:hidden">
      <div aria-live="polite" className="flex flex-col gap-1.5">
        {renderText()}
      </div>
      {preview && <BookedInDays workspaceSlug={workspaceSlug} personId={personId} booked={preview.booked} />}
      {preview && <WorkInDays workspaceSlug={workspaceSlug} work={preview.work} />}
      {preview && <AwayToo people={preview.away_too} />}
    </div>
  );
}
