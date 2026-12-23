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
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { CalendarOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TTimeOffRequest } from "@plane/types";
// components
import { getErrorMessage } from "@/components/client-portal/team/helper";
import { parseDay, toPayloadDate, today } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
// services
import { TimeOffService } from "@/services/time-off.service";
// local imports
import { addDays } from "./helper";
import { useReloadAll } from "./use-reload";

const timeOffService = new TimeOffService();

type Props = { workspaceSlug: string; request: TTimeOffRequest; onClose: () => void };

const SickEndForm = observer(function SickEndForm(props: Props) {
  const { workspaceSlug, request, onClose } = props;
  // derived values
  const { first_day } = request;
  const yesterday = addDays(today(), -1);
  // states
  const [lastDay, setLastDay] = useState(request.last_day ?? (yesterday < first_day ? first_day : yesterday));
  const [isHalf, setIsHalf] = useState(request.last_is_half);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState<"save" | "undo" | undefined>();
  // hooks
  const { data: userProfile } = useUserProfile();
  const reload = useReloadAll(workspaceSlug);
  const { t } = useTranslation();

  const save = async (name: "save" | "undo", day: string, isHalfDay: boolean, title: string) => {
    setBusy(name);
    setError(undefined);
    try {
      await timeOffService.endSick(workspaceSlug, day, isHalfDay);
      setToast({ type: "success", title });
      await reload();
      onClose();
    } catch (saveError) {
      setError(getErrorMessage(saveError, t("client_portal.common.try_again")));
      setBusy(undefined);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void save("save", lastDay, isHalf, t("time_off.sick.saved"));
  };

  return (
    <form noValidate onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("time_off.sick.question")}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-4 pb-1">
            <fieldset className="flex flex-col gap-1.5">
              <legend className="sr-only">{t("time_off.sick.question")}</legend>
              <DateSelect
                variant="select-md"
                className="w-full max-w-none"
                value={parseDay(lastDay)}
                onChange={(picked) => picked && setLastDay(toPayloadDate(picked))}
                minDate={parseDay(first_day)}
                weekStartsOn={userProfile?.start_of_the_week}
                icon={<CalendarOutline />}
              />
              <p className="text-body-xs-regular text-tertiary">{t("time_off.sick.question_hint")}</p>
            </fieldset>
            <CheckboxField size="lg" label={t("time_off.sick.half")} checked={isHalf} onCheckedChange={setIsHalf} />
            {error && (
              <p role="alert" className="text-body-xs-regular text-danger-primary">
                {error}
              </p>
            )}
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <span className="mr-auto">
          <Button
            variant="ghost"
            size="lg"
            stretch="auto"
            label={t("time_off.sick.mistake")}
            loading={busy === "undo"}
            disabled={busy === "save"}
            onClick={() => void save("undo", addDays(first_day, -1), false, t("time_off.sick.undone"))}
          />
        </span>
        <Button
          type="submit"
          variant="primary"
          size="lg"
          stretch="auto"
          label={t("client_portal.common.save")}
          loading={busy === "save"}
          disabled={busy === "undo"}
        />
      </DialogActions>
    </form>
  );
});

/** Asks for the last sick day. It can lie ahead, as on a doctor's note. */
export function SickEndDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
    >
      <DialogContent size="xs">
        <SickEndForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
