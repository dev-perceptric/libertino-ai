/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TTimeOffSettings } from "@plane/types";
// components
import { useDates } from "@/components/project-overview/helper";
import { showErrorToast } from "@/components/client-portal/team/helper";
// services
import { TimeOffService } from "@/services/time-off.service";
// local imports
import { useReloadAll } from "../use-reload";
import { getYearEnd } from "./month-day";
import { MonthDayField } from "./month-day-field";

const timeOffService = new TimeOffService();

/** The day everyone gets new days. */
export function YearStart(props: { workspaceSlug: string; settings: TTimeOffSettings }) {
  const { workspaceSlug, settings } = props;
  // states
  const [starts, setStarts] = useState(settings.year_starts);
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const reload = useReloadAll(workspaceSlug);
  const { formatDate } = useDates();
  const { t } = useTranslation();
  // derived values
  const hasChanged = starts !== settings.year_starts;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      await timeOffService.updateSettings(workspaceSlug, { year_starts: starts });
      setToast({ type: "success", title: t("time_off.saved") });
      await reload();
    } catch (error) {
      showErrorToast(t("time_off.not_saved"), error, t("client_portal.common.try_again"));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form
      noValidate
      onSubmit={(e) => void handleSubmit(e)}
      className="flex flex-col gap-4 rounded-lg border border-subtle p-4"
    >
      <div className="sm:max-w-80">
        <MonthDayField label={t("time_off.year.starts")} value={starts} onChange={setStarts} />
      </div>
      <p aria-live="polite" className="text-body-xs-regular text-secondary">
        {t(hasChanged ? "time_off.year.will_run" : "time_off.year.runs", {
          first: formatDate(settings.year.first_day),
          last: formatDate(hasChanged ? getYearEnd(starts) : settings.year.last_day),
        })}
      </p>
      {hasChanged && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="lg"
            stretch="auto"
            label={t("client_portal.common.cancel")}
            onClick={() => setStarts(settings.year_starts)}
          />
          <Button
            type="submit"
            variant="primary"
            size="lg"
            stretch="auto"
            label={t("client_portal.common.save")}
            loading={isSaving}
          />
        </div>
      )}
    </form>
  );
}
