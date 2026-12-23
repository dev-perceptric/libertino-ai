/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useId, useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { setToast } from "@plane/blocks/toast";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { THoursChange, THoursPayload, TWorkingHours } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { WorkspaceSettingsPageFrame } from "@/components/settings/workspace/page-frame";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useReloadHours, useWorkingHours } from "@/hooks/use-working-hours";
// services
import { WorkingHoursService } from "@/services/working-hours.service";
// local imports
import { ComingHours } from "./coming-hours";
import type { THoursTarget } from "./hours-dialog";
import { HoursDialog } from "./hours-dialog";
import { HoursSummary } from "./hours-summary";
import { HoursTable } from "./hours-table";
import { OwnHours } from "./own-hours";
import { HoursSuggestions } from "./suggestions";

const workingHoursService = new WorkingHoursService();

/** Whose hours the dialog is about: everyone's, someone's, or the reader's own. */
type TOpenHours = { of: "workspace" } | { of: "self" } | { of: "person"; userId: string };

/** Admins set everyone's normal week. Members see theirs and can suggest another one. */
export const WorkingHoursPage = observer(function WorkingHoursPage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [open, setOpen] = useState<TOpenHours | undefined>();
  // hooks
  const { allowPermissions } = useUserPermissions();
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const isMember = allowPermissions([EUserPermissions.MEMBER], EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const { data, error, mutate } = useWorkingHours(workspaceSlug, isAdmin || isMember);
  const reload = useReloadHours();
  const { t } = useTranslation();
  const everyoneId = useId();

  // Comes from the latest data, so removing coming hours shows in the open dialog
  const getTarget = ({ workspace, people }: TWorkingHours): THoursTarget | undefined => {
    if (!open) return undefined;
    if (open.of === "workspace")
      return { title: t("working_hours.everyone"), userId: null, hours: workspace, changes: workspace.changes };
    if (open.of === "self") {
      const own = people[0];
      return (
        own && {
          title: t("working_hours.suggestion.suggest"),
          hours: own.suggestion ?? own,
          everyone: workspace,
          changes: own.changes,
        }
      );
    }
    const person = people.find(({ user_id }) => user_id === open.userId);
    return (
      person && {
        title: t("working_hours.form.title", { name: person.name }),
        userId: person.user_id,
        hours: person.is_own ? person : { ...person, minutes: null },
        everyone: workspace,
        changes: person.changes,
      }
    );
  };

  const handleSave = async (payload: THoursPayload) => {
    const saved = await workingHoursService.save(workspaceSlug, payload);
    setToast(
      saved.state === "suggested"
        ? {
            type: "success",
            title: t("working_hours.suggestion.sent"),
            message: t("working_hours.suggestion.sent_description"),
          }
        : { type: "success", title: t("working_hours.form.saved") }
    );
    await reload();
  };

  const handleRemove = async (change: THoursChange) => {
    await workingHoursService.remove(workspaceSlug, change.id);
    await reload();
  };

  const renderHours = () => {
    if (!data) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    const { can_edit: canEdit, workspace, people, calendars } = data;
    const own = people[0];

    return (
      <>
        {!canEdit && own && (
          <OwnHours
            workspaceSlug={workspaceSlug}
            person={own}
            calendars={calendars}
            onSuggest={() => setOpen({ of: "self" })}
            onChanged={reload}
          />
        )}
        {canEdit && (
          <>
            <HoursSuggestions
              workspaceSlug={workspaceSlug}
              people={people}
              calendars={calendars}
              nextHeadingId={everyoneId}
              onChanged={reload}
            />
            <section className="flex flex-col gap-3 rounded-lg border border-subtle p-4 md:flex-row md:items-center md:justify-between">
              <div className="flex min-w-0 flex-col gap-2">
                <div className="flex flex-col gap-0.5">
                  <h4 id={everyoneId} tabIndex={-1} className="text-body-sm-semibold text-primary outline-none">
                    {t("working_hours.everyone")}
                  </h4>
                  <p className="text-body-xs-regular text-tertiary">{t("working_hours.everyone_description")}</p>
                </div>
                <HoursSummary hours={workspace} />
                <ComingHours changes={workspace.changes} calendars={calendars} />
              </div>
              <span className="shrink-0">
                <Button
                  variant="secondary"
                  size="lg"
                  stretch="auto"
                  label={t("working_hours.change")}
                  aria-label={`${t("working_hours.change")}: ${t("working_hours.everyone")}`}
                  onClick={() => setOpen({ of: "workspace" })}
                />
              </span>
            </section>
            <section className="flex flex-col gap-3">
              <h4 className="text-body-sm-semibold text-primary">{t("working_hours.people")}</h4>
              <HoursTable
                people={people}
                calendars={calendars}
                onChange={(userId) => setOpen({ of: "person", userId })}
              />
            </section>
          </>
        )}
        <HoursDialog
          workspaceSlug={workspaceSlug}
          target={getTarget(data)}
          calendars={calendars}
          countsAtOnce={canEdit}
          onClose={() => setOpen(undefined)}
          onSave={handleSave}
          onRemove={handleRemove}
        />
      </>
    );
  };

  return (
    <WorkspaceSettingsPageFrame
      settingsKey="working-hours"
      description={t(isAdmin ? "working_hours.description" : "working_hours.description_own")}
    >
      {renderHours()}
    </WorkspaceSettingsPageFrame>
  );
});
