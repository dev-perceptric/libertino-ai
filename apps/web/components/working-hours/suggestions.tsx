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
import type { THoursChange, TPersonHours } from "@plane/types";
// components
import { showErrorToast } from "@/components/client-portal/team/helper";
import { useDates } from "@/components/project-overview/helper";
// services
import { WorkingHoursService } from "@/services/working-hours.service";
// local imports
import { HoursSummary } from "./hours-summary";

const workingHoursService = new WorkingHoursService();

type Props = {
  workspaceSlug: string;
  people: TPersonHours[];
  onChanged: () => Promise<unknown>;
};

function SuggestionRow(props: Omit<Props, "people"> & { person: TPersonHours; suggestion: THoursChange }) {
  const { workspaceSlug, person, suggestion, onChanged } = props;
  // states
  const [busy, setBusy] = useState<"confirm" | "decline" | undefined>();
  // hooks
  const { t } = useTranslation();
  const { formatDate } = useDates();
  // derived values
  const { name } = person;
  const date = formatDate(suggestion.starts_on);

  const answer = async (choice: "confirm" | "decline") => {
    setBusy(choice);
    try {
      if (choice === "confirm") await workingHoursService.confirm(workspaceSlug, suggestion.id);
      else await workingHoursService.remove(workspaceSlug, suggestion.id);
      setToast({
        type: "success",
        title:
          choice === "confirm"
            ? t("working_hours.suggestion.confirmed", { name, date })
            : t("working_hours.suggestion.declined", { name }),
      });
    } catch (error) {
      showErrorToast(t("working_hours.form.not_saved"), error, t("client_portal.common.try_again"));
    } finally {
      // Someone else may have been faster, so the list has the last word either way
      await onChanged();
      setBusy(undefined);
    }
  };

  return (
    <li className="flex flex-col gap-3 p-4 md:flex-row md:items-center md:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-body-xs-medium break-words text-primary">
          {t("working_hours.suggestion.suggests", { name, date })}
        </p>
        <HoursSummary hours={suggestion} />
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <Button
          variant="secondary"
          size="lg"
          stretch="auto"
          label={t("working_hours.suggestion.decline")}
          loading={busy === "decline"}
          disabled={busy === "confirm"}
          onClick={() => void answer("decline")}
        />
        <Button
          variant="primary"
          size="lg"
          stretch="auto"
          label={t("working_hours.suggestion.confirm")}
          loading={busy === "confirm"}
          disabled={busy === "decline"}
          onClick={() => void answer("confirm")}
        />
      </div>
    </li>
  );
}

/** Hours people suggested for themselves. An admin confirms them or keeps the old ones. */
export function HoursSuggestions(props: Props) {
  const { workspaceSlug, people, onChanged } = props;
  const { t } = useTranslation();
  const waiting = people.filter((person) => person.suggestion);
  if (waiting.length === 0) return null;

  return (
    <section className="flex flex-col gap-3">
      <h4 className="text-body-sm-semibold text-primary">{t("working_hours.suggestion.title")}</h4>
      <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle bg-layer-1">
        {waiting.map(
          (person) =>
            person.suggestion && (
              <SuggestionRow
                key={person.suggestion.id}
                workspaceSlug={workspaceSlug}
                person={person}
                suggestion={person.suggestion}
                onChanged={onChanged}
              />
            )
        )}
      </ul>
    </section>
  );
}
