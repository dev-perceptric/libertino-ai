/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useFilter } from "@makeplane/propel/components/combobox";
import { ComboboxField } from "@makeplane/propel/components/combobox-field";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { CalendarOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TStandIn } from "@plane/types";
// components
import { getErrorMessage } from "@/components/client-portal/team/helper";
import { parseDay, today, toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
import { useReloadApprovals } from "@/hooks/use-approvals";
// services
import { ApprovalsService } from "@/services/approvals.service";

const approvalsService = new ApprovalsService();

type TPerson = { id: string; name: string };

type Props = {
  workspaceSlug: string;
  /** Who's away. Without it, the reader is. */
  person?: TPerson;
  /** Everyone who can step in. */
  options: TPerson[];
  standIn: TStandIn | null;
  onClose: () => void;
};

const StandInForm = observer(function StandInForm(props: Props) {
  const { workspaceSlug, person, options, standIn, onClose } = props;
  // states
  const [standInId, setStandInId] = useState<string | null>(standIn?.stand_in_id ?? null);
  const [firstDay, setFirstDay] = useState(standIn?.first_day ?? today());
  const [lastDay, setLastDay] = useState(standIn?.last_day ?? today());
  const [personError, setPersonError] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState<"save" | "remove" | undefined>();
  // hooks
  const { contains } = useFilter();
  const { data: userProfile } = useUserProfile();
  const reload = useReloadApprovals();
  const { t } = useTranslation();

  const run = async (name: "save" | "remove", request: () => Promise<string>) => {
    setBusy(name);
    setError(undefined);
    try {
      const title = await request();
      await reload();
      setToast({ type: "success", title });
      onClose();
    } catch (requestError) {
      setError(getErrorMessage(requestError, t("client_portal.common.try_again")));
    } finally {
      setBusy(undefined);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!standInId) {
      setPersonError(t("approvals.away.person_required"));
      return;
    }
    if (lastDay < firstDay) {
      setError(t("approvals.away.wrong_order"));
      return;
    }
    void run("save", async () => {
      const saved = await approvalsService.saveStandIn(workspaceSlug, {
        stand_in_id: standInId,
        first_day: firstDay,
        last_day: lastDay,
        person_id: person?.id,
      });
      return t("approvals.away.saved", { name: saved.name });
    });
  };

  const handleRemove = () =>
    run("remove", async () => {
      await approvalsService.removeStandIn(workspaceSlug, person?.id);
      return t("approvals.away.removed");
    });

  const renderDay = (label: string, value: string, onChange: (day: string) => void, minDate?: Date) => (
    <fieldset className="flex min-w-0 flex-col">
      <legend className="mb-1.5 text-body-sm-medium text-primary">{label}</legend>
      <DateSelect
        variant="select-md"
        className="w-full max-w-none"
        value={parseDay(value)}
        onChange={(day) => {
          if (!day) return;
          onChange(toPayloadDate(day));
          setError(undefined);
        }}
        minDate={minDate}
        weekStartsOn={userProfile?.start_of_the_week}
        icon={<CalendarOutline />}
      />
    </fieldset>
  );

  return (
    <form noValidate onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>
              {person ? t("approvals.away.title_person", { name: person.name }) : t("approvals.away.title")}
            </DialogTitle>
            <DialogDescription>
              {person ? t("approvals.away.description_person", { name: person.name }) : t("approvals.away.description")}
            </DialogDescription>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5 pb-1">
            <ComboboxField<string, TPerson>
              size="lg"
              label={t("approvals.away.person")}
              items={options}
              value={standInId}
              onValueChange={(value) => {
                setStandInId(value);
                setPersonError(undefined);
              }}
              getItemValue={(option) => option.id}
              getItemLabel={(option) => option.name}
              filter={(option, query) => contains(option.name, query)}
              empty={t("common.search.no_matches_found")}
              searchLabel={t("approvals.away.find")}
              placeholder={t("approvals.away.find")}
              error={personError}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              {renderDay(t("approvals.away.from"), firstDay, (day) => {
                setFirstDay(day);
                if (lastDay < day) setLastDay(day);
              })}
              {renderDay(t("approvals.away.until"), lastDay, setLastDay, parseDay(firstDay))}
            </div>
            {error && (
              <p role="alert" className="text-body-xs-regular text-danger-primary">
                {error}
              </p>
            )}
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        {standIn && (
          <span className="mr-auto">
            <Button
              variant="danger-outline"
              size="lg"
              stretch="auto"
              label={t("remove")}
              loading={busy === "remove"}
              disabled={busy === "save"}
              onClick={() => void handleRemove()}
            />
          </span>
        )}
        <Button
          variant="secondary"
          size="lg"
          stretch="auto"
          label={t("client_portal.common.cancel")}
          onClick={onClose}
        />
        <Button
          type="submit"
          variant="primary"
          size="lg"
          stretch="auto"
          label={t("client_portal.common.save")}
          loading={busy === "save"}
          disabled={busy === "remove"}
        />
      </DialogActions>
    </form>
  );
});

/** Someone else decides for a while, such as during a holiday. */
export function StandInDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
    >
      <DialogContent size="sm">
        <StandInForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
