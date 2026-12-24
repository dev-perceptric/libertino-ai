/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { THolidayCalendar } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { WorkspaceSettingsPageFrame } from "@/components/settings/workspace/page-frame";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useHolidayCalendars, useReloadHours } from "@/hooks/use-working-hours";
// local imports
import { CalendarCard } from "./calendar-card";
import { CalendarDialog } from "./calendar-dialog";

/** The calendars with the days nobody has to work, one per country or region. */
export const HolidaysPage = observer(function HolidaysPage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [edited, setEdited] = useState<THolidayCalendar | undefined>();
  // hooks
  const { allowPermissions } = useUserPermissions();
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const { data, error, mutate } = useHolidayCalendars(workspaceSlug, isAdmin);
  const reload = useReloadHours();
  const { t } = useTranslation();
  // derived values
  const calendars = data?.calendars;

  const openDialog = (calendar?: THolidayCalendar) => {
    setEdited(calendar);
    setIsDialogOpen(true);
  };

  const renderCalendars = () => {
    if (!calendars) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    if (calendars.length === 0)
      return (
        <EmptyStateCompact
          assetKey="calendar"
          title={t("working_hours.holidays.empty_title")}
          description={t("working_hours.holidays.empty_description")}
          actions={[{ label: t("working_hours.holidays.add"), variant: "primary", onClick: () => openDialog() }]}
          rootClassName="py-10"
        />
      );
    return calendars.map((calendar) => (
      <CalendarCard
        key={calendar.id}
        workspaceSlug={workspaceSlug}
        calendar={calendar}
        startsOpen={calendars.length === 1}
        onEdit={() => openDialog(calendar)}
        onChanged={reload}
      />
    ));
  };

  return (
    <WorkspaceSettingsPageFrame
      settingsKey="holidays"
      description={t("working_hours.holidays.description")}
      control={
        Boolean(calendars?.length) && (
          <Button
            variant="primary"
            size="lg"
            stretch="auto"
            label={t("working_hours.holidays.add")}
            onClick={() => openDialog()}
          />
        )
      }
    >
      {renderCalendars()}
      <CalendarDialog
        workspaceSlug={workspaceSlug}
        isOpen={isDialogOpen}
        calendar={edited}
        onClose={() => setIsDialogOpen(false)}
        onSaved={reload}
      />
    </WorkspaceSettingsPageFrame>
  );
});
