/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TTimeOffPersonSum, TTimeOffPersonSums } from "@plane/types";
// components
import { showErrorToast } from "@/components/client-portal/team/helper";
import { PeopleList } from "@/components/common/people-list";
import { PersonLabel } from "@/components/common/person-label";
// services
import { TimeOffService } from "@/services/time-off.service";
// local imports
import { useAmount, useDays, useKindName } from "../helper";
import { useReloadAll } from "../use-reload";
import { CorrectDialog } from "./correct-dialog";

const timeOffService = new TimeOffService();

type Props = {
  workspaceSlug: string;
  people: (TTimeOffPersonSums & { user_id: string; name: string })[];
  /** The first day of the running year. */
  yearStart: string;
};

/** Someone who joined this year and doesn't have the share for that. An admin's own number stays. */
const missesShare = ({ suggested, given, is_by_hand }: TTimeOffPersonSum) =>
  suggested !== null && suggested !== given && !is_by_hand;

/** Everyone's days of this year, and the way to correct them. */
export function PeopleDays(props: Props) {
  const { workspaceSlug, people, yearStart } = props;
  // states
  const [corrected, setCorrected] = useState<TTimeOffPersonSums | undefined>();
  const [busy, setBusy] = useState<string | undefined>();
  // hooks
  const reload = useReloadAll(workspaceSlug);
  const getName = useKindName();
  const getAmount = useAmount();
  const { formatDay } = useDays();
  const { t } = useTranslation();

  const handleShare = async (row: TTimeOffPersonSums, sum: TTimeOffPersonSum) => {
    if (sum.suggested === null) return;
    setBusy(`${row.person.id}-${sum.kind.id}`);
    try {
      await timeOffService.correct(workspaceSlug, {
        person_id: row.person.id,
        kind_id: sum.kind.id,
        year_start: yearStart,
        amount: sum.suggested,
        note: t("time_off.people.share_note", { day: formatDay(row.joined_on) }),
      });
      setToast({ type: "success", title: t("time_off.saved"), message: row.person.name });
      await reload();
    } catch (error) {
      showErrorToast(t("time_off.not_saved"), error, t("client_portal.common.try_again"));
    } finally {
      setBusy(undefined);
    }
  };

  const renderSum = (row: TTimeOffPersonSums, sum: TTimeOffPersonSum) => {
    const { unit } = sum.kind;
    return (
      <div key={sum.kind.id} className="flex min-w-0 flex-col gap-1">
        <p className="text-body-xs-regular break-words text-primary first-letter:uppercase">
          <span className="text-body-xs-medium">
            {sum.over > 0
              ? t("time_off.sums.over", { amount: getAmount(sum.over, unit) })
              : t("time_off.sums.left", { amount: getAmount(sum.left, unit) })}
          </span>
          {row.sums.length > 1 && <span className="text-tertiary"> · {getName(sum.kind)}</span>}
        </p>
        <p className="text-caption-md-regular break-words text-tertiary">
          {[
            `${t("time_off.sums.given")}: ${getAmount(sum.given, unit)}`,
            ...(sum.carried_over > 0 ? [`${t("time_off.sums.carried")}: ${getAmount(sum.carried_over, unit)}`] : []),
            ...(sum.own_per_year === null
              ? []
              : [`${t("time_off.people.every_year")}: ${getAmount(sum.own_per_year, unit)}`]),
          ].join(" · ")}
        </p>
        {missesShare(sum) && sum.suggested !== null && (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-caption-md-regular text-secondary">
              {t("time_off.people.share", { day: formatDay(row.joined_on), amount: getAmount(sum.suggested, unit) })}
            </p>
            <Button
              variant="secondary"
              size="sm"
              stretch="auto"
              label={t("time_off.people.use_share", { amount: getAmount(sum.suggested, unit) })}
              aria-label={`${row.person.name}: ${t("time_off.people.use_share", { amount: getAmount(sum.suggested, unit) })}`}
              loading={busy === `${row.person.id}-${sum.kind.id}`}
              onClick={() => void handleShare(row, sum)}
            />
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      {people.length === 1 && <p className="text-body-xs-regular text-secondary">{t("time_off.people.alone")}</p>}
      <PeopleList people={people} searchLabel={t("approvals.away.find")}>
        {(row) => (
          <div className="flex flex-col gap-3 p-4 md:flex-row md:items-center">
            <div className="min-w-0 md:w-48 md:shrink-0">
              <PersonLabel name={row.person.name} avatarUrl={row.person.avatar_url} />
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-3">{row.sums.map((sum) => renderSum(row, sum))}</div>
            <span className="shrink-0">
              <Button
                variant="secondary"
                size="lg"
                stretch="auto"
                label={t("time_off.people.correct")}
                aria-label={t("time_off.people.correct_person", { name: row.person.name })}
                onClick={() => setCorrected(row)}
              />
            </span>
          </div>
        )}
      </PeopleList>
      <CorrectDialog
        workspaceSlug={workspaceSlug}
        row={corrected}
        yearStart={yearStart}
        onClose={() => setCorrected(undefined)}
      />
    </>
  );
}
