/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Collapsible } from "@makeplane/propel/components/collapsible";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@makeplane/propel/components/menu";
import { CheckDoneOutline, DeleteOutline, EditOutline, MoreHorizontalOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { THolidayCalendar } from "@plane/types";
// components
import { getErrorMessage, showErrorToast } from "@/components/client-portal/team/helper";
import { today } from "@/components/time-tracking/helper";
// services
import { WorkingHoursService } from "@/services/working-hours.service";
// local imports
import { CalendarDays } from "./calendar-days";
import { useCountryNames } from "./use-country-names";

const workingHoursService = new WorkingHoursService();

type Props = {
  workspaceSlug: string;
  calendar: THolidayCalendar;
  startsOpen: boolean;
  onEdit: () => void;
  onChanged: () => Promise<unknown>;
};

/** One calendar: where it's for, how many people follow it, and its days. */
export function CalendarCard(props: Props) {
  const { workspaceSlug, calendar, startsOpen, onEdit, onChanged } = props;
  // states
  const [isOpen, setIsOpen] = useState(startsOpen);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | undefined>();
  // hooks
  const { t } = useTranslation();
  const getCountryName = useCountryNames();
  // derived values
  const year = today().slice(0, 4);
  const days = calendar.days.filter((day) => day.date.startsWith(year) && !day.is_removed);
  const place = [getCountryName(calendar.country), calendar.region_name].filter(
    // The name often says it already
    (part) => part && !calendar.name.includes(part)
  );

  const makeDefault = async () => {
    try {
      await workingHoursService.updateCalendar(workspaceSlug, calendar.id, { is_default: true });
      setToast({ type: "success", title: t("working_hours.holidays.is_default", { name: calendar.name }) });
      await onChanged();
    } catch (error) {
      showErrorToast(t("working_hours.form.not_saved"), error, t("client_portal.common.try_again"));
    }
  };

  const handleDelete = async () => {
    setIsDeleting(true);
    try {
      await workingHoursService.deleteCalendar(workspaceSlug, calendar.id);
      setIsDeleteOpen(false);
      await onChanged();
    } catch (error) {
      setDeleteError(getErrorMessage(error, t("client_portal.common.try_again")));
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <section aria-label={calendar.name} className="flex flex-col gap-2 rounded-lg border border-subtle p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h4 className="flex flex-wrap items-center gap-2 text-body-sm-semibold break-words text-primary">
            <span className="min-w-0 break-words">{calendar.name}</span>
            {calendar.is_default && <Badge variant="neutral" size="sm" label={t("working_hours.holidays.default")} />}
          </h4>
          <p className="text-body-xs-regular text-tertiary">
            {[...place, t("working_hours.holidays.people", { count: calendar.people ?? 0 })].join(", ")}
          </p>
        </div>
        <Menu>
          <MenuTrigger
            render={
              <IconButton
                variant="ghost"
                size="lg"
                aria-label={`${t("aria_labels.common.more_actions")}: ${calendar.name}`}
                icon={<Icon icon={MoreHorizontalOutline} />}
              />
            }
          />
          <MenuContent align="end">
            <MenuItem icon={<Icon icon={EditOutline} />} label={t("common.actions.edit")} onClick={onEdit} />
            {!calendar.is_default && (
              <MenuItem
                icon={<Icon icon={CheckDoneOutline} />}
                label={t("working_hours.holidays.make_default")}
                onClick={() => void makeDefault()}
              />
            )}
            <MenuSeparator />
            <MenuItem
              variant="danger"
              icon={<Icon icon={DeleteOutline} />}
              label={t("common.actions.delete")}
              onClick={() => {
                setDeleteError(undefined);
                setIsDeleteOpen(true);
              }}
            />
          </MenuContent>
        </Menu>
      </div>
      <Collapsible
        hug
        open={isOpen}
        onOpenChange={setIsOpen}
        trigger={
          <>
            <span aria-hidden="true">{t("working_hours.holidays.days", { count: days.length, year })}</span>
            <span className="sr-only">{t("working_hours.holidays.show_days", { name: calendar.name })}</span>
          </>
        }
      >
        <CalendarDays workspaceSlug={workspaceSlug} calendar={calendar} onChanged={onChanged} />
      </Collapsible>
      <ConfirmDialog
        isOpen={isDeleteOpen}
        title={t("working_hours.holidays.delete_title", { name: calendar.name })}
        content={t("working_hours.holidays.delete_description")}
        isSubmitting={isDeleting}
        handleClose={() => setIsDeleteOpen(false)}
        handleSubmit={handleDelete}
      >
        {deleteError && (
          <p role="alert" className="text-body-xs-regular text-danger-primary">
            {deleteError}
          </p>
        )}
      </ConfirmDialog>
    </section>
  );
}
